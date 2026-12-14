// api/appointments/slots.js — GET /api/appointments/slots?garageId=...&date=YYYY-MM-DD
const { col, toObjectId } = require('../../lib/db');
const { sanitize } = require('../../lib/validate');

const DEFAULT_SLOTS = [
  { startTime: '09:00', endTime: '10:00' },
  { startTime: '10:00', endTime: '11:00' },
  { startTime: '11:00', endTime: '12:00' },
  { startTime: '12:00', endTime: '13:00' },
  { startTime: '14:00', endTime: '15:00' },
  { startTime: '15:00', endTime: '16:00' },
  { startTime: '16:00', endTime: '17:00' },
  { startTime: '17:00', endTime: '18:00' },
];

async function ensureGarageResources(garageId) {
  const baysCol = await col('serviceBays');
  const mechanicsCol = await col('mechanics');

  let bays = await baysCol.find({ garageId, active: { $ne: false } }).sort({ code: 1 }).toArray();
  if (bays.length === 0) {
    const now = new Date();
    const defaults = [
      { garageId, code: 'BAY-1', name: 'Bay 1 — General & Diagnostics', specialty: 'Diagnostics & Periodic Service', active: true, createdAt: now },
      { garageId, code: 'BAY-2', name: 'Bay 2 — Mechanical & Brakes', specialty: 'Engine, Brakes & Suspension', active: true, createdAt: now },
      { garageId, code: 'BAY-3', name: 'Bay 3 — Hybrid & Inspection', specialty: 'Hybrid Battery & 150-Pt Inspection', active: true, createdAt: now },
    ];
    for (const b of defaults) {
      await baysCol.updateOne({ garageId, code: b.code }, { $setOnInsert: b }, { upsert: true });
    }
    bays = await baysCol.find({ garageId, active: { $ne: false } }).sort({ code: 1 }).toArray();
  }

  let mechanics = await mechanicsCol.find({ garageId, active: { $ne: false } }).sort({ name: 1 }).toArray();
  if (mechanics.length === 0) {
    const now = new Date();
    const defaultMechs = [
      { garageId, userId: null, name: 'Kamrul Hasan', specialty: 'Hybrid & OBD-II Specialist', hourlyRate: 1200, active: true, createdAt: now },
      { garageId, userId: null, name: 'Rafiqul Islam', specialty: 'Engine & Brake Master Tech', hourlyRate: 1000, active: true, createdAt: now },
    ];
    await mechanicsCol.insertMany(defaultMechs);
    mechanics = await mechanicsCol.find({ garageId, active: { $ne: false } }).sort({ name: 1 }).toArray();
  }

  return { bays, mechanics };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const q = req.query || {};
    const garageOid = toObjectId(q.garageId);
    if (!garageOid) return res.status(400).json({ error: 'Valid garageId is required.' });

    const garagesCol = await col('garages');
    const garage = await garagesCol.findOne({ _id: garageOid });
    if (!garage) return res.status(404).json({ error: 'Garage not found.' });

    const dateStr = sanitize(q.date || new Date().toISOString().split('T')[0], 20);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return res.status(400).json({ error: 'date must be formatted as YYYY-MM-DD.' });
    }

    const gid = String(garage._id);
    const { bays, mechanics } = await ensureGarageResources(gid);

    const appointmentsCol = await col('appointments');
    const existing = await appointmentsCol
      .find({ garageId: gid, date: dateStr, status: { $nin: ['cancelled'] } })
      .toArray();

    const slots = DEFAULT_SLOTS.map((s) => {
      const conflicting = existing.filter((a) => a.startTime === s.startTime);
      const busyBayIds = new Set(conflicting.map((a) => String(a.bayId || '')));
      const busyMechIds = new Set(conflicting.map((a) => String(a.mechanicId || '')));

      const availableBays = bays.filter((b) => !busyBayIds.has(String(b._id)));
      const availableMechanics = mechanics.filter((m) => !busyMechIds.has(String(m._id)));

      return {
        startTime: s.startTime,
        endTime: s.endTime,
        available: availableBays.length > 0 && availableMechanics.length > 0,
        availableBays: availableBays.map((b) => ({ _id: String(b._id), code: b.code, name: b.name, specialty: b.specialty })),
        availableMechanics: availableMechanics.map((m) => ({ _id: String(m._id), name: m.name, specialty: m.specialty })),
        bookedCount: conflicting.length,
      };
    });

    return res.status(200).json({
      garage: { _id: gid, name: garage.name, city: garage.city, address: garage.address, verified: Boolean(garage.verified), services: garage.services || [] },
      date: dateStr,
      bays,
      mechanics,
      slots,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};

module.exports.ensureGarageResources = ensureGarageResources;
