// api/notifications/preferences.js — GET & PATCH /api/notifications/preferences
const { col } = require('../../lib/db');
const { requireAuth } = require('../../lib/auth');
const { readJsonBody } = require('../../lib/validate');
const { getUserPreferences } = require('../../lib/notifications/engine');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  if (req.method === 'GET') {
    const prefs = await getUserPreferences(user.id);
    return res.status(200).json({ preferences: prefs });
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const current = await getUserPreferences(user.id);
      const next = {
        userId: user.id,
        smsEnabled: typeof body.smsEnabled === 'boolean' ? body.smsEnabled : current.smsEnabled,
        emailEnabled: typeof body.emailEnabled === 'boolean' ? body.emailEnabled : current.emailEnabled,
        inAppEnabled: typeof body.inAppEnabled === 'boolean' ? body.inAppEnabled : current.inAppEnabled,
        categories: {
          ...current.categories,
          ...(body.categories && typeof body.categories === 'object' ? body.categories : {}),
        },
        updatedAt: new Date(),
      };
      const prefsCol = await col('notificationPreferences');
      await prefsCol.updateOne({ userId: user.id }, { $set: next }, { upsert: true });
      return res.status(200).json({ ok: true, preferences: next });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
