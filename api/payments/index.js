// api/payments/index.js — GET /api/payments
const { col } = require('../../lib/db');
const { requireAuth } = require('../../lib/auth');
const { getPayStationConfig } = require('../../lib/paystation');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const payments = await col('payments');
    const filter = user.role === 'admin' ? {} : { userId: user.id };
    const items = await payments.find(filter).sort({ createdAt: -1 }).limit(100).toArray();
    const cfg = getPayStationConfig();
    return res.status(200).json({
      gateway: 'paystation',
      environment: cfg.env,
      mode: cfg.hasLiveSandboxCreds ? 'paystation_sandbox_api' : 'local_sandbox_simulator',
      items,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
