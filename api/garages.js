// api/garages.js — GET /api/garages & POST /api/garages
const { col, toObjectId } = require('../lib/db');
const { requireAuth, writeAuditLog } = require('../lib/auth');
const { readJsonBody, sanitize } = require('../lib/validate');

module.exports = async function handler(req, res) {
  const garages = await col('garages');

  if (req.method === 'GET') {
    const q = req.query || {};
    if (q.id) {
      const item = await garages.findOne({ _id: toObjectId(q.id) });
      if (!item) return res.status(404).json({ error: 'Garage not found.' });
      return res.status(200).json({ item });
    }
    const filter = {};
    if (q.city) filter.city = new RegExp(sanitize(q.city, 40), 'i');
    if (q.mine === 'true') {
      const user = await requireAuth(req, res, ['garage', 'admin']);
      if (!user) return;
      if (user.role !== 'admin') filter.ownerId = user.id;
    }
    const items = await garages.find(filter).sort({ rating: -1 }).toArray();
    return res.status(200).json({ items });
  }

  if (req.method === 'POST') {
    const user = await requireAuth(req, res, ['garage', 'admin']);
    if (!user) return;
    try {
      const body = await readJsonBody(req);
      const doc = {
        ownerId: user.id,
        name: sanitize(body.name, 100),
        city: sanitize(body.city || 'Dhaka', 50),
        address: sanitize(body.address || '', 200),
        phone: sanitize(body.phone || '', 30),
        verified: user.verified,
        rating: 4.8,
        services: Array.isArray(body.services) && body.services.length > 0
          ? body.services
          : [{ name: 'Full 60-Point Inspection', price: 2500, durationMin: 60 }],
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      if (!doc.name) return res.status(400).json({ error: 'Garage name is required.' });
      const result = await garages.insertOne(doc);
      doc._id = result.insertedId;

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'garage.create',
        targetId: result.insertedId,
        targetType: 'garage',
      });
      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
