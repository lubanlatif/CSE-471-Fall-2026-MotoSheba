// api/health.js — GET /api/health
const { getDb } = require('../lib/db');

module.exports = async function handler(req, res) {
  try {
    const db = await getDb();
    await db.command({ ping: 1 });
    return res.status(200).json({
      ok: true,
      service: 'motosheba-api',
      database: db.databaseName,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(503).json({ ok: false, error: err.message });
  }
};
