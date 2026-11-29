// api/auth/me.js — GET /api/auth/me & PATCH /api/auth/me
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const profiles = await col('profiles');

  if (req.method === 'GET') {
    const profile = await profiles.findOne({ userId: user.id });
    return res.status(200).json({ user, profile: profile || null });
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const users = await col('users');
      const updates = { updatedAt: new Date() };
      if (body.name) updates.name = sanitize(body.name, 80);
      if (body.phone !== undefined) updates.phone = sanitize(body.phone, 30);
      await users.updateOne({ _id: toObjectId(user.id) }, { $set: updates });

      const profileUpdates = { updatedAt: new Date() };
      if (body.businessName !== undefined) profileUpdates.businessName = sanitize(body.businessName, 120);
      if (body.licenseNo !== undefined) profileUpdates.licenseNo = sanitize(body.licenseNo, 60);
      if (body.city !== undefined) profileUpdates.city = sanitize(body.city, 60);
      if (body.bio !== undefined) profileUpdates.bio = sanitize(body.bio, 400);
      if (body.requestVerification) profileUpdates.verificationStatus = 'pending';

      await profiles.updateOne(
        { userId: user.id },
        { $set: profileUpdates, $setOnInsert: { userId: user.id, createdAt: new Date() } },
        { upsert: true }
      );

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'profile.update',
        targetId: user.id,
        targetType: 'profile',
      });

      const updatedProfile = await profiles.findOne({ userId: user.id });
      return res.status(200).json({ ok: true, profile: updatedProfile });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
