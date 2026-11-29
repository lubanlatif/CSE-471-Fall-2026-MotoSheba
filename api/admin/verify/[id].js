// api/admin/verify/[id].js — PATCH /api/admin/verify/:id
const { col, toObjectId } = require('../../../lib/db');
const { requireAuth, writeAuditLog } = require('../../../lib/auth');
const { readJsonBody, sanitize } = require('../../../lib/validate');

module.exports = async function handler(req, res) {
  if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' });
  const admin = await requireAuth(req, res, ['admin']);
  if (!admin) return;

  const profileId = toObjectId(req.query && req.query.id);
  if (!profileId) return res.status(400).json({ error: 'Invalid profile ID.' });

  try {
    const body = await readJsonBody(req);
    const decision = ['verified', 'rejected', 'pending'].includes(body.status) ? body.status : null;
    if (!decision) return res.status(400).json({ error: 'Status must be verified, rejected, or pending.' });

    const profiles = await col('profiles');
    const profile = await profiles.findOne({ _id: profileId });
    if (!profile) return res.status(404).json({ error: 'Profile not found.' });

    await profiles.updateOne(
      { _id: profileId },
      { $set: { verificationStatus: decision, reviewNote: sanitize(body.note || '', 300), updatedAt: new Date() } }
    );

    const users = await col('users');
    await users.updateOne(
      { _id: toObjectId(profile.userId) },
      { $set: { verified: decision === 'verified', updatedAt: new Date() } }
    );

    await writeAuditLog({
      actorId: admin.id,
      actorRole: admin.role,
      action: `admin.verify.${decision}`,
      targetId: profileId,
      targetType: 'profile',
      details: { userId: profile.userId, businessName: profile.businessName, note: body.note || '' },
    });

    return res.status(200).json({ ok: true, status: decision });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
