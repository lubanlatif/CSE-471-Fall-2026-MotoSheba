// api/inspections.js — GET /api/inspections & POST /api/inspections (Verified 0-100 Vehicle Inspection Reports)
const { col, toObjectId } = require('../lib/db');
const { requireAuth, writeAuditLog } = require('../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../lib/validate');

module.exports = async function handler(req, res) {
  const inspections = await col('vehicleInspections');
  const vehicles = await col('vehicles');

  if (req.method === 'GET') {
    const q = req.query || {};
    const filter = {};
    if (q.vehicleId) filter.vehicleId = String(q.vehicleId);
    const items = await inspections.find(filter).sort({ inspectionDate: -1 }).limit(50).toArray();
    return res.status(200).json({ items });
  }

  if (req.method === 'POST') {
    const actor = await requireAuth(req, res, ['admin', 'garage']);
    if (!actor) return;

    try {
      const body = await readJsonBody(req);
      const oid = toObjectId(body.vehicleId);
      if (!oid) return res.status(400).json({ error: 'Valid vehicleId is required.' });

      const vehicle = await vehicles.findOne({ _id: oid });
      if (!vehicle) return res.status(404).json({ error: 'Vehicle not found.' });

      const score = Math.round(clampNumber(body.score, 0, 100, -1));
      const summary = sanitize(body.summary, 600);
      if (score < 0 || !summary) {
        return res.status(400).json({ error: 'Score (0–100) and inspection summary are required.' });
      }

      const rawChecklist = Array.isArray(body.checklistItems) ? body.checklistItems : [];
      const checklistItems = rawChecklist.map((c) => ({
        category: sanitize(c.category || 'General', 60),
        status: ['Pass', 'Advisory', 'Fail'].includes(c.status) ? c.status : 'Pass',
        notes: sanitize(c.notes || '', 300),
      }));

      const now = new Date();
      const doc = {
        vehicleId: String(vehicle._id),
        vehicleLabel: `${vehicle.year} ${vehicle.make} ${vehicle.model} (${vehicle.registrationNumber || vehicle.chassisNo || 'Unregistered'})`,
        inspectorId: actor.id,
        inspectorName: actor.name,
        inspectorRole: actor.role,
        score,
        summary,
        checklistItems,
        inspectionDate: now,
        createdAt: now,
      };

      const result = await inspections.insertOne(doc);
      doc._id = result.insertedId;

      await writeAuditLog({
        actorId: actor.id,
        actorRole: actor.role,
        action: 'inspection.create',
        targetId: result.insertedId,
        targetType: 'vehicleInspection',
        details: { vehicleId: String(vehicle._id), score },
      });

      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
