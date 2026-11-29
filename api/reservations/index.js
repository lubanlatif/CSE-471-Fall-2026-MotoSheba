// api/reservations/index.js — GET /api/reservations & POST /api/reservations
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res, ['buyer', 'seller', 'dealer', 'admin']);
  if (!user) return;

  const reservations = await col('reservations');

  if (req.method === 'GET') {
    const filter = user.role === 'admin'
      ? {}
      : { $or: [{ buyerId: user.id }, { sellerId: user.id }] };
    const items = await reservations.find(filter).sort({ createdAt: -1 }).limit(100).toArray();
    return res.status(200).json({ items });
  }

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const listingId = toObjectId(body.listingId);
      if (!listingId) return res.status(400).json({ error: 'Valid listingId is required.' });

      const listings = await col('listings');
      const listing = await listings.findOne({ _id: listingId });
      if (!listing) return res.status(404).json({ error: 'Listing not found.' });

      const now = new Date();
      const doc = {
        listingId: String(listing._id),
        listingTitle: listing.title,
        listingPrice: listing.price,
        listingImage: listing.imageUrl,
        sellerId: listing.sellerId,
        sellerName: listing.sellerName,
        buyerId: user.id,
        buyerName: user.name,
        preferredDate: sanitize(body.preferredDate || '', 30),
        notes: sanitize(body.notes || '', 500),
        status: 'requested',
        timeline: [
          {
            status: 'requested',
            note: 'Reservation requested by buyer.',
            by: user.name,
            at: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };
      const result = await reservations.insertOne(doc);
      doc._id = result.insertedId;

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'reservation.create',
        targetId: result.insertedId,
        targetType: 'reservation',
        details: { listingId: String(listing._id) },
      });

      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
