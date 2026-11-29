// api/providers.js — GET /api/providers (simulated lenders & insurers, always visibly labeled)
const { col } = require('../lib/db');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const filter = {};
    if (req.query && req.query.type) filter.type = String(req.query.type);
    const providers = await col('providers');
    const items = await providers.find(filter).sort({ name: 1 }).toArray();
    return res.status(200).json({ items });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
