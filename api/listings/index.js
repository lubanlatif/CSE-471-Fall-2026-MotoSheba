// api/listings/index.js — GET /api/listings & POST /api/listings
const crypto = require('crypto');
const { col } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  const listings = await col('listings');

  if (req.method === 'GET') {
    try {
      const q = req.query || {};
      const filter = {};

      if (q.mine === 'true') {
        const user = await requireAuth(req, res, ['seller', 'dealer', 'admin']);
        if (!user) return;
        if (user.role !== 'admin') filter.sellerId = user.id;
      } else if (q.sellerId) {
        filter.sellerId = String(q.sellerId);
        if (!q.includeAll) filter.status = 'approved';
      } else if (q.status) {
        filter.status = String(q.status);
      } else {
        filter.status = 'approved';
      }

      if (q.make) filter.make = new RegExp(`^${sanitize(q.make, 40)}$`, 'i');
      if (q.condition) filter.condition = sanitize(q.condition, 30);
      if (q.bodyType) filter.bodyType = sanitize(q.bodyType, 30);
      if (q.city) filter.city = new RegExp(sanitize(q.city, 40), 'i');

      if (q.minPrice || q.maxPrice) {
        filter.price = {};
        if (q.minPrice) filter.price.$gte = Number(q.minPrice) || 0;
        if (q.maxPrice) filter.price.$lte = Number(q.maxPrice) || 999999999;
      }

      if (q.search) {
        const rx = new RegExp(sanitize(q.search, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        filter.$or = [{ title: rx }, { make: rx }, { model: rx }, { description: rx }, { city: rx }];
      }

      const page = Math.max(1, parseInt(q.page || '1', 10));
      const limit = Math.min(50, Math.max(1, parseInt(q.limit || '12', 10)));
      const skip = (page - 1) * limit;

      let sort = { createdAt: -1 };
      if (q.sort === 'price_asc') sort = { price: 1 };
      if (q.sort === 'price_desc') sort = { price: -1 };
      if (q.sort === 'year_desc') sort = { year: -1 };

      const [items, total] = await Promise.all([
        listings.find(filter).sort(sort).skip(skip).limit(limit).toArray(),
        listings.countDocuments(filter),
      ]);

      return res.status(200).json({
        items,
        total,
        page,
        pages: Math.max(1, Math.ceil(total / limit)),
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  if (req.method === 'POST') {
    const user = await requireAuth(req, res, ['seller', 'dealer', 'admin']);
    if (!user) return;

    try {
      const body = await readJsonBody(req);
      const title = sanitize(body.title, 120);
      const make = sanitize(body.make, 50);
      const model = sanitize(body.model, 60);
      const year = Math.round(clampNumber(body.year, 1985, 2027, 2022));
      const price = Math.round(clampNumber(body.price, 50000, 500000000, 0));
      const condition = ['new', 'reconditioned', 'used'].includes(body.condition) ? body.condition : 'reconditioned';

      if (!title || !make || !model || !price) {
        return res.status(400).json({ error: 'Title, make, model, and price are required.' });
      }

      const imageUrl = sanitize(body.imageUrl || '/images/car-sedan.jpg', 300);
      const chassisNo = sanitize(body.chassisNo || '', 60).toUpperCase();
      const imageHash = crypto.createHash('sha256').update(`${imageUrl}|${chassisNo || title.toLowerCase()}`).digest('hex').slice(0, 16);

      // Phase 3 duplicate check (hash match first)
      const duplicate = chassisNo
        ? await listings.findOne({ chassisNo, status: { $ne: 'rejected' } })
        : null;

      const doc = {
        sellerId: user.id,
        sellerName: user.name,
        sellerRole: user.role,
        sellerVerified: user.verified,
        title,
        make,
        model,
        year,
        price,
        condition,
        bodyType: sanitize(body.bodyType || 'Sedan', 30),
        fuelType: sanitize(body.fuelType || 'Hybrid', 30),
        transmission: sanitize(body.transmission || 'Automatic', 30),
        engineCc: Math.round(clampNumber(body.engineCc, 600, 6500, 1500)),
        mileageKm: Math.round(clampNumber(body.mileageKm, 0, 500000, 18000)),
        city: sanitize(body.city || 'Dhaka', 50),
        chassisNo,
        imageUrl,
        imageHash,
        description: sanitize(body.description || '', 1500),
        status: user.role === 'admin' ? 'approved' : 'pending_review',
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await listings.insertOne(doc);
      doc._id = result.insertedId;

      if (duplicate) {
        const aiFlags = await col('aiFlags');
        await aiFlags.insertOne({
          documentId: String(result.insertedId),
          targetType: 'listing',
          ownerId: user.id,
          extracted: { chassisNo, title, make, model, price },
          flags: [
            {
              code: 'DUPLICATE_CHASSIS',
              severity: 'high',
              label: 'For human review',
              message: `Chassis number ${chassisNo} matches existing listing ${duplicate._id} (${duplicate.title}).`,
            },
          ],
          reviewStatus: 'pending',
          reviewedBy: null,
          createdAt: new Date(),
        });
      }

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'listing.create',
        targetId: result.insertedId,
        targetType: 'listing',
        details: { title, price, duplicateFlagged: Boolean(duplicate) },
      });

      return res.status(201).json({ item: doc, duplicateFlagged: Boolean(duplicate) });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
