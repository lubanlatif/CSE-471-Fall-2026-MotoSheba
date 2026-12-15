// api/listings/[id].js — GET /api/listings/:id & PATCH /api/listings/:id
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  const id = toObjectId(req.query && req.query.id);
  if (!id) return res.status(400).json({ error: 'Invalid listing ID.' });

  const listings = await col('listings');
  const item = await listings.findOne({ _id: id });
  if (!item) return res.status(404).json({ error: 'Listing not found.' });

  if (req.method === 'GET') {
    const profiles = await col('profiles');
    const sellerProfile = await profiles.findOne({ userId: item.sellerId });
    let passportId = null;
    let digitalInspection = null;
    if (item.chassisNo) {
      const vehicles = await col('vehicles');
      const v = await vehicles.findOne({ chassisNo: item.chassisNo, publicPassportEnabled: true });
      if (v) {
        passportId = String(v._id);
        const latestIns = await (await col('digitalInspections')).findOne(
          { vehicleId: passportId, status: 'submitted' },
          {
            sort: { inspectionDate: -1 },
            projection: { _id: 1, referenceCode: 1, inspectionDate: 1, inspectorName: 1, summary: 1 },
          }
        );
        if (latestIns) digitalInspection = latestIns;
      }
    }
    return res.status(200).json({ item, sellerProfile: sellerProfile || null, passportId, digitalInspection });
  }

  if (req.method === 'PATCH') {
    const user = await requireAuth(req, res, ['seller', 'dealer', 'admin']);
    if (!user) return;
    if (user.role !== 'admin' && item.sellerId !== user.id) {
      return res.status(403).json({ error: 'You can only edit your own listings.' });
    }

    try {
      const body = await readJsonBody(req);
      const updates = { updatedAt: new Date() };
      if (body.title) updates.title = sanitize(body.title, 120);
      if (body.price !== undefined) updates.price = Math.round(clampNumber(body.price, 50000, 500000000, item.price));
      if (body.description !== undefined) updates.description = sanitize(body.description, 1500);
      if (body.city) updates.city = sanitize(body.city, 50);
      if (body.mileageKm !== undefined) updates.mileageKm = Math.round(clampNumber(body.mileageKm, 0, 500000, item.mileageKm));
      if (body.status && ['sold', 'paused', 'approved', 'pending_review'].includes(body.status)) {
        if (body.status === 'approved' && user.role !== 'admin') {
          updates.status = 'pending_review';
        } else {
          updates.status = body.status;
        }
      }

      await listings.updateOne({ _id: id }, { $set: updates });
      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'listing.update',
        targetId: id,
        targetType: 'listing',
        details: updates,
      });

      const updated = await listings.findOne({ _id: id });
      return res.status(200).json({ item: updated });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
