const { notifyStatus } = require('../../lib/notifications');
// api/bookings/index.js — GET /api/bookings & POST /api/bookings
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res, ['buyer', 'seller', 'garage', 'admin']);
  if (!user) return;

  const bookings = await col('bookings');

  if (req.method === 'GET') {
    let filter = {};
    let ids = [];
    if (user.role === 'garage') {
      const garages = await col('garages');
      const owned = await garages.find({ ownerId: user.id }).toArray();
      ids = owned.map((g) => String(g._id));
      filter = { $or: [{ garageId: { $in: ids } }, { buyerId: user.id }] };
    } else if (user.role !== 'admin') {
      filter = { buyerId: user.id };
    }
    const items = await bookings.find(filter, { projection: { 'quotation.approvalCodeHash': 0 } }).sort({ createdAt: -1 }).limit(100).toArray();
    for (const item of items) item.canManage = user.role === 'admin' || ids.includes(item.garageId);
    return res.status(200).json({ items });
  }

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const garageId = toObjectId(body.garageId);
      if (!garageId) return res.status(400).json({ error: 'Valid garageId is required.' });

      const garages = await col('garages');
      const garage = await garages.findOne({ _id: garageId });
      if (!garage) return res.status(404).json({ error: 'Garage not found.' });

      if (body.vehicleId) {
        const vehicle = await (await col('vehicles')).findOne({ _id: toObjectId(body.vehicleId), ownerId: user.id });
        if (!vehicle) return res.status(403).json({ error: 'Choose a vehicle registered to your account.' });
      }
      const doc = {
        garageId: String(garage._id),
        garageName: garage.name,
        buyerId: user.id,
        buyerName: user.name,
        buyerPhone: sanitize(body.phone || user.phone || '', 30),
        vehicleId: body.vehicleId ? String(body.vehicleId).trim() : null,
        vehicleInfo: sanitize(body.vehicleInfo || '', 120),
        serviceName: sanitize(body.serviceName || 'General Inspection', 100),
        price: Number(body.price) || 0,
        slot: sanitize(body.slot || '', 50),
        notes: sanitize(body.notes || '', 500),
        status: 'scheduled',
        quotation: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const result = await bookings.insertOne(doc);
      doc._id = result.insertedId;
      await notifyStatus(doc);

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'booking.create',
        targetId: result.insertedId,
        targetType: 'booking',
      });
      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
