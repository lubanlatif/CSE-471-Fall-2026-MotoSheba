// api/provider/queue.js — GET /api/provider/queue (Simulated Provider Console)
const { col } = require('../../lib/db');
const { requireAuth } = require('../../lib/auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res, ['provider', 'admin']);
  if (!user) return;

  const applications = await col('applications');
  const items = await applications.find({}).sort({ createdAt: -1 }).limit(100).toArray();
  return res.status(200).json({
    isSimulated: true,
    notice: 'Simulated provider console for prototype demonstration. Decisions do not represent real bank or insurer underwriting.',
    items,
  });
};
