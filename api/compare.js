// api/compare.js — GET /api/compare?ids=id1,id2,id3
const { col, toObjectId } = require('../lib/db');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const raw = String((req.query && req.query.ids) || '');
    const ids = raw.split(',').map((s) => toObjectId(s.trim())).filter(Boolean).slice(0, 3);
    const listings = await col('listings');
    const items = ids.length > 0
      ? await listings.find({ _id: { $in: ids } }).toArray()
      : await listings.find({ status: 'approved' }).sort({ createdAt: -1 }).limit(3).toArray();
    return res.status(200).json({ items });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
