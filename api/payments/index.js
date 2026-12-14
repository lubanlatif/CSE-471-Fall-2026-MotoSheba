// api/payments/index.js — GET /api/payments
const { col } = require('../../lib/db');
const { requireAuth } = require('../../lib/auth');
const { getPayStationConfig } = require('../../lib/paystation');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const q = req.query || {};
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const payments = await col('payments');
    const filter = user.role === 'admin' ? {} : { userId: user.id };
    if (q.status) filter.status = String(q.status);
    if (q.purpose) filter.purpose = String(q.purpose);

    const [items, total] = await Promise.all([
      payments.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      payments.countDocuments(filter),
    ]);
    const cfg = getPayStationConfig();
    return res.status(200).json({
      gateway: 'paystation',
      environment: cfg.env,
      mode: cfg.hasLiveSandboxCreds ? 'paystation_sandbox_api' : 'local_sandbox_simulator',
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
