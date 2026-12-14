// api/digital-inspections/template.js — Member B: GET /api/digital-inspections/template
const { col } = require('../../lib/db');
const { INSPECTION_TEMPLATE_150 } = require('../../lib/inspection-member-b');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const templates = await col('inspectionTemplates');
    let active = await templates.findOne({ version: INSPECTION_TEMPLATE_150.version });
    if (!active) {
      const now = new Date();
      await templates.updateOne(
        { version: INSPECTION_TEMPLATE_150.version },
        { $setOnInsert: { ...INSPECTION_TEMPLATE_150, active: true, createdAt: now } },
        { upsert: true }
      );
      active = await templates.findOne({ version: INSPECTION_TEMPLATE_150.version });
    }
    return res.status(200).json({ template: active });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
