// api/notifications/retry.js — POST /api/notifications/retry (Retry failed SMS/Email dispatch)
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody } = require('../../lib/validate');
const { retryNotification } = require('../../lib/notifications/engine');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res, ['admin']);
  if (!user) return;

  try {
    const body = await readJsonBody(req);
    const updated = await retryNotification(body.id || body.notificationId);
    await writeAuditLog({ actorId: user.id, actorRole: user.role, action: 'notification.retry', targetId: updated._id, targetType: 'notification', details: { status: updated.status } });
    return res.status(200).json({ ok: true, item: updated });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
