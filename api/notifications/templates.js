// api/notifications/templates.js — GET / POST / PATCH /api/notifications/templates (Admin configurable templates)
const { col } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');
const { DEFAULT_TEMPLATES } = require('../../lib/notifications/engine');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res, ['admin']);
  if (!user) return;

  const templatesCol = await col('notificationTemplates');

  if (req.method === 'GET') {
    const custom = await templatesCol.find({}).sort({ eventKey: 1 }).toArray();
    const byKey = new Map();
    for (const [k, v] of Object.entries(DEFAULT_TEMPLATES)) {
      byKey.set(k, { eventKey: k, ...v, active: true, source: 'default' });
    }
    for (const c of custom) {
      byKey.set(c.eventKey, { ...c, source: 'custom' });
    }
    return res.status(200).json({ items: Array.from(byKey.values()) });
  }

  if (req.method === 'POST' || req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const eventKey = sanitize(body.eventKey, 80);
      if (!eventKey) return res.status(400).json({ error: 'eventKey is required.' });

      const doc = {
        eventKey,
        category: sanitize(body.category || 'general', 40),
        subject: sanitize(body.subject || 'MotoSheba Update', 180),
        sms: sanitize(body.sms || '', 480),
        email: sanitize(body.email || '', 2000),
        active: body.active !== false,
        updatedBy: user.name,
        updatedAt: new Date(),
      };
      await templatesCol.updateOne({ eventKey }, { $set: doc, $setOnInsert: { createdAt: new Date() } }, { upsert: true });
      await writeAuditLog({ actorId: user.id, actorRole: user.role, action: 'notification_template.upsert', targetId: eventKey, targetType: 'notificationTemplate' });
      return res.status(200).json({ ok: true, item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
