// api/matcher/history.js — Member A: GET & DELETE /api/matcher/history (User Matching History + Admin Review)
const { col, toObjectId } = require('../../lib/db');
const { requireAuth } = require('../../lib/auth');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const history = await col('matchingResults');

  if (req.method === 'GET') {
    const isAdminAll = user.role === 'admin' && req.query && req.query.all === 'true';
    const filter = isAdminAll ? {} : { userId: user.id };
    const items = await history.find(filter).sort({ createdAt: -1 }).limit(50).toArray();
    return res.status(200).json({ items });
  }

  if (req.method === 'DELETE') {
    const oid = toObjectId(req.query && req.query.id);
    if (!oid) return res.status(400).json({ error: 'Valid history id is required.' });
    const filter = user.role === 'admin' ? { _id: oid } : { _id: oid, userId: user.id };
    const del = await history.deleteOne(filter);
    if (!del.deletedCount) return res.status(404).json({ error: 'Matching history entry not found.' });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
