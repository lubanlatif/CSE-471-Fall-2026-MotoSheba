// api/inquiries.js — GET /api/inquiries, POST /api/inquiries, PATCH /api/inquiries
const { col, toObjectId } = require('../lib/db');
const { requireAuth, writeAuditLog } = require('../lib/auth');
const { readJsonBody, sanitize } = require('../lib/validate');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res, ['buyer', 'seller', 'dealer', 'admin']);
  if (!user) return;

  const inquiries = await col('inquiries');

  if (req.method === 'GET') {
    const filter = user.role === 'admin'
      ? {}
      : { $or: [{ buyerId: user.id }, { sellerId: user.id }] };
    const items = await inquiries.find(filter).sort({ createdAt: -1 }).limit(100).toArray();
    return res.status(200).json({ items });
  }

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const listingId = toObjectId(body.listingId);
      const message = sanitize(body.message, 1000);
      if (!listingId || !message) {
        return res.status(400).json({ error: 'Listing ID and message are required.' });
      }
      const listings = await col('listings');
      const listing = await listings.findOne({ _id: listingId });
      if (!listing) return res.status(404).json({ error: 'Listing not found.' });

      const doc = {
        listingId: String(listing._id),
        listingTitle: listing.title,
        listingPrice: listing.price,
        sellerId: listing.sellerId,
        sellerName: listing.sellerName,
        buyerId: user.id,
        buyerName: user.name,
        buyerEmail: user.email,
        message,
        reply: '',
        status: 'open',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const result = await inquiries.insertOne(doc);
      doc._id = result.insertedId;

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'inquiry.create',
        targetId: result.insertedId,
        targetType: 'inquiry',
      });
      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const id = toObjectId(body.id);
      if (!id) return res.status(400).json({ error: 'Invalid inquiry ID.' });
      const existing = await inquiries.findOne({ _id: id });
      if (!existing) return res.status(404).json({ error: 'Inquiry not found.' });
      if (user.role !== 'admin' && existing.sellerId !== user.id && existing.buyerId !== user.id) {
        return res.status(403).json({ error: 'Not authorized to update this inquiry.' });
      }

      const updates = { updatedAt: new Date() };
      if (body.reply !== undefined) {
        updates.reply = sanitize(body.reply, 1000);
        updates.status = 'replied';
      }
      if (body.status && ['open', 'replied', 'closed'].includes(body.status)) {
        updates.status = body.status;
      }
      await inquiries.updateOne({ _id: id }, { $set: updates });
      return res.status(200).json({ ok: true });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
