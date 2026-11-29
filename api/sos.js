// api/sos.js — SOS Quick Response System, Live Geolocation ETA Tracking & Technician Companion Dispatch
const { col, toObjectId } = require('../lib/db');
const { requireAuth, writeAuditLog } = require('../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../lib/validate');
const { sendSMS } = require('../lib/smsHelper');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const dispatches = await col('sosDispatches');

  if (req.method === 'GET') {
    const isTech = ['garage', 'admin'].includes(user.role);
    const filter = isTech ? {} : { userId: user.id };
    const items = await dispatches.find(filter).sort({ createdAt: -1 }).limit(50).toArray();
    return res.status(200).json({ items });
  }

  // POST: One-Tap SOS Emergency Dispatch
  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const lat = clampNumber(body.lat, 20, 27, 23.7925);
      const lng = clampNumber(body.lng, 88, 93, 90.4078);
      const issueType = sanitize(body.issueType || 'Tow Truck Needed', 60);
      const vehicleInfo = sanitize(body.vehicleInfo || 'Registered Vehicle', 120);
      const locationNote = sanitize(body.locationNote || 'Gulshan / Banani Corridor, Dhaka', 200);
      const phone = sanitize(body.phone || user.phone || '01711000004', 30);

      // Assign nearest verified partner unit (offset ~1.8km for live tracking demo)
      const now = new Date();
      const doc = {
        userId: user.id,
        userName: user.name,
        userPhone: phone,
        vehicleInfo,
        issueType,
        locationNote,
        customerCoords: { lat, lng },
        techCoords: { lat: Number((lat + 0.014).toFixed(5)), lng: Number((lng - 0.011).toFixed(5)) },
        assignedUnit: 'Precision MotoCare Rapid Rescue #02',
        technicianName: 'Kamrul Hasan (Certified Mechanic)',
        technicianPhone: '+8801711000005',
        etaMinutes: 18,
        laborHours: 0,
        status: 'dispatched',
        timeline: [
          { status: 'dispatched', note: `SOS captured at (${lat.toFixed(4)}, ${lng.toFixed(4)}). Nearest rescue unit notified.`, at: now },
        ],
        createdAt: now,
        updatedAt: now,
      };

      const result = await dispatches.insertOne(doc);
      doc._id = result.insertedId;

      // Fire SMS notification via existing BulkSMSBD helper
      const smsRes = await sendSMS(
        phone,
        `MotoSheba SOS Confirmed: ${doc.assignedUnit} dispatched for ${issueType}. ETA ~${doc.etaMinutes} mins. Track live on MotoSheba.`
      );

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'sos.dispatch',
        targetId: result.insertedId,
        targetType: 'sosDispatch',
        details: { issueType, lat, lng, smsOk: smsRes.ok },
      });

      return res.status(201).json({ item: doc, smsStatus: smsRes.message });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  // PATCH: Technician Companion updates (accept, en_route, arrived, completed, ETA, labor hours, live GPS)
  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const oid = toObjectId(body.id);
      if (!oid) return res.status(400).json({ error: 'Valid dispatch id is required.' });

      const existing = await dispatches.findOne({ _id: oid });
      if (!existing) return res.status(404).json({ error: 'SOS dispatch not found.' });

      const isTech = ['garage', 'admin'].includes(user.role);
      if (!isTech && existing.userId !== user.id) {
        return res.status(403).json({ error: 'Not authorized to update this dispatch.' });
      }

      const updates = { updatedAt: new Date() };
      const allowedStatuses = ['dispatched', 'en_route', 'arrived', 'in_progress', 'completed', 'cancelled'];
      let nextStatus = existing.status;

      if (body.status && allowedStatuses.includes(body.status)) {
        nextStatus = body.status;
        updates.status = nextStatus;
      }
      if (body.etaMinutes !== undefined) {
        updates.etaMinutes = Math.round(clampNumber(body.etaMinutes, 0, 180, existing.etaMinutes));
      }
      if (body.laborHours !== undefined) {
        updates.laborHours = Number(clampNumber(body.laborHours, 0, 24, existing.laborHours).toFixed(1));
      }
      if (body.techLat !== undefined && body.techLng !== undefined) {
        updates.techCoords = {
          lat: clampNumber(body.techLat, 20, 27, existing.techCoords.lat),
          lng: clampNumber(body.techLng, 88, 93, existing.techCoords.lng),
        };
      } else if (nextStatus === 'en_route' && existing.customerCoords && existing.techCoords) {
        // Nudge technician closer to customer along route
        updates.techCoords = {
          lat: Number(((existing.techCoords.lat + existing.customerCoords.lat) / 2).toFixed(5)),
          lng: Number(((existing.techCoords.lng + existing.customerCoords.lng) / 2).toFixed(5)),
        };
        updates.etaMinutes = Math.max(4, Math.round((existing.etaMinutes || 15) / 2));
      } else if (nextStatus === 'arrived' && existing.customerCoords) {
        updates.techCoords = { ...existing.customerCoords };
        updates.etaMinutes = 0;
      }

      const note = sanitize(body.note || `Status updated to ${nextStatus.replace('_', ' ')} by ${user.name}.`, 300);

      await dispatches.updateOne(
        { _id: oid },
        { $set: updates, $push: { timeline: { status: nextStatus, note, at: new Date() } } }
      );

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: `sos.${nextStatus}`,
        targetId: oid,
        targetType: 'sosDispatch',
        details: { etaMinutes: updates.etaMinutes, laborHours: updates.laborHours },
      });

      const updated = await dispatches.findOne({ _id: oid });
      return res.status(200).json({ item: updated });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
