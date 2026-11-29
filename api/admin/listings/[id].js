// api/admin/listings/[id].js — PATCH /api/admin/listings/:id
const { col, toObjectId } = require('../../../lib/db');
const { requireAuth, writeAuditLog } = require('../../../lib/auth');
const { readJsonBody, sanitize } = require('../../../lib/validate');

module.exports = async function handler(req, res) {
  if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' });
  const admin = await requireAuth(req, res, ['admin']);
  if (!admin) return;

  const id = toObjectId(req.query && req.query.id);
  if (!id) return res.status(400).json({ error: 'Invalid listing ID.' });

  try {
    const body = await readJsonBody(req);
    const status = ['approved', 'rejected', 'flagged', 'pending_review'].includes(body.status) ? body.status : null;
    if (!status) return res.status(400).json({ error: 'Invalid moderation status.' });

    const listings = await col('listings');
    const existing = await listings.findOne({ _id: id });
    if (!existing) return res.status(404).json({ error: 'Listing not found.' });

    const note = sanitize(body.note || '', 300);
    await listings.updateOne(
      { _id: id },
      { $set: { status, moderationNote: note, updatedAt: new Date() } }
    );

    await writeAuditLog({
      actorId: admin.id,
      actorRole: admin.role,
      action: `admin.listing.${status}`,
      targetId: id,
      targetType: 'listing',
      details: { title: existing.title, note },
    });

    return res.status(200).json({ ok: true, status });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
