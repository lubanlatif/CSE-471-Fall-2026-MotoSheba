// api/admin/users.js — GET /api/admin/users & PATCH /api/admin/users
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, VALID_ROLES, writeAuditLog } = require('../../lib/auth');
const { readJsonBody } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  const admin = await requireAuth(req, res, ['admin']);
  if (!admin) return;

  const users = await col('users');

  if (req.method === 'GET') {
    const items = await users.find({}, { projection: { passwordHash: 0 } }).sort({ createdAt: -1 }).limit(100).toArray();
    return res.status(200).json({ items });
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const id = toObjectId(body.id);
      if (!id) return res.status(400).json({ error: 'Invalid user ID.' });

      const updates = { updatedAt: new Date() };
      if (body.role && VALID_ROLES.includes(body.role)) updates.role = body.role;
      if (body.status && ['active', 'suspended'].includes(body.status)) updates.status = body.status;
      if (typeof body.verified === 'boolean') updates.verified = body.verified;

      await users.updateOne({ _id: id }, { $set: updates });
      await writeAuditLog({
        actorId: admin.id,
        actorRole: admin.role,
        action: 'admin.user.update',
        targetId: id,
        targetType: 'user',
        details: updates,
      });
      return res.status(200).json({ ok: true });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
