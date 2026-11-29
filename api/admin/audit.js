// api/admin/audit.js — GET /api/admin/audit
const { col } = require('../../lib/db');
const { requireAuth } = require('../../lib/auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const admin = await requireAuth(req, res, ['admin']);
  if (!admin) return;

  const logs = await col('auditLogs');
  const items = await logs.find({}).sort({ at: -1 }).limit(150).toArray();
  return res.status(200).json({ items });
};
