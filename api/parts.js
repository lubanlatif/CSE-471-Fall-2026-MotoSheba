// api/parts.js — Community Used Parts Marketplace & Bidding
const { col, toObjectId } = require('../lib/db');
const { requireAuth, writeAuditLog } = require('../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../lib/validate');

module.exports = async function handler(req, res) {
  const parts = await col('usedParts');

  if (req.method === 'GET') {
    const q = req.query || {};
    const filter = {};
    if (q.category) filter.category = sanitize(q.category, 40);
    if (q.search) {
      const rx = new RegExp(sanitize(q.search, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ title: rx }, { compatibleModels: rx }, { city: rx }];
    }
    const items = await parts.find(filter).sort({ createdAt: -1 }).limit(60).toArray();
    return res.status(200).json({ items });
  }

  const user = await requireAuth(req, res);
  if (!user) return;

  // POST: List a second-hand verified car part for community bidding
  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const title = sanitize(body.title, 120);
      const askingPrice = Math.round(clampNumber(body.askingPrice, 200, 5000000, 0));
      if (!title || !askingPrice) {
        return res.status(400).json({ error: 'Part title and asking price (BDT) are required.' });
      }
      const now = new Date();
      const doc = {
        sellerId: user.id,
        sellerName: user.name,
        sellerVerified: user.verified,
        title,
        category: sanitize(body.category || 'Body & Lighting', 50),
        compatibleModels: sanitize(body.compatibleModels || 'Universal / Toyota / Honda', 120),
        conditionGrade: ['Grade A (Like New)', 'Grade B (Good)', 'Grade C (Fair)'].includes(body.conditionGrade)
          ? body.conditionGrade
          : 'Grade A (Like New)',
        city: sanitize(body.city || 'Dhaka', 50),
        askingPrice,
        highestBid: 0,
        highestBidderId: null,
        highestBidderName: null,
        bids: [],
        status: 'open',
        description: sanitize(body.description || '', 800),
        createdAt: now,
        updatedAt: now,
      };
      const result = await parts.insertOne(doc);
      doc._id = result.insertedId;

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'used_part.list',
        targetId: result.insertedId,
        targetType: 'usedPart',
        details: { title, askingPrice },
      });

      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  // PATCH: Place a community bid OR seller accepts winning bid
  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const oid = toObjectId(body.id);
      const action = sanitize(body.action, 30);
      if (!oid) return res.status(400).json({ error: 'Valid part ID is required.' });

      const item = await parts.findOne({ _id: oid });
      if (!item) return res.status(404).json({ error: 'Part listing not found.' });

      if (action === 'bid') {
        if (item.status !== 'open') return res.status(400).json({ error: 'Bidding is closed for this part.' });
        const amount = Math.round(clampNumber(body.amount, 100, 10000000, 0));
        const minBid = item.highestBid > 0 ? item.highestBid + 100 : Math.round(item.askingPrice * 0.5);
        if (amount < minBid) {
          return res.status(400).json({ error: `Bid must be at least ৳${minBid.toLocaleString()}.` });
        }
        const bid = { bidderId: user.id, bidderName: user.name, amount, at: new Date() };
        await parts.updateOne(
          { _id: oid },
          {
            $set: { highestBid: amount, highestBidderId: user.id, highestBidderName: user.name, updatedAt: new Date() },
            $push: { bids: bid },
          }
        );
        await writeAuditLog({
          actorId: user.id,
          actorRole: user.role,
          action: 'used_part.bid',
          targetId: oid,
          targetType: 'usedPart',
          details: { amount },
        });
        const updated = await parts.findOne({ _id: oid });
        return res.status(200).json({ item: updated });
      }

      if (action === 'accept_bid') {
        if (item.sellerId !== user.id && user.role !== 'admin') {
          return res.status(403).json({ error: 'Only the seller can accept the winning bid.' });
        }
        if (!item.highestBid) return res.status(400).json({ error: 'No bids placed yet.' });
        await parts.updateOne(
          { _id: oid },
          { $set: { status: 'accepted', finalPrice: item.highestBid, updatedAt: new Date() } }
        );
        await writeAuditLog({
          actorId: user.id,
          actorRole: user.role,
          action: 'used_part.accept_bid',
          targetId: oid,
          targetType: 'usedPart',
          details: { finalPrice: item.highestBid, winner: item.highestBidderName },
        });
        const updated = await parts.findOne({ _id: oid });
        return res.status(200).json({ item: updated });
      }

      return res.status(400).json({ error: 'Invalid action. Use "bid" or "accept_bid".' });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
