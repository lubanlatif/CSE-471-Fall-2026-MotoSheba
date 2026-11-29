// api/insurance/compare.js — GET /api/insurance/compare
const { col } = require('../../lib/db');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const providers = await col('providers');
    const insurers = await providers.find({ type: 'insurer' }).sort({ name: 1 }).toArray();
    return res.status(200).json({ items: insurers });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
