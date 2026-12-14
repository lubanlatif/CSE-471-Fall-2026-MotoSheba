// api/notifications/index.js — GET (paginated logs/inbox) & PATCH (mark read) /api/notifications
const { col, toObjectId } = require('../../lib/db');
const { requireAuth } = require('../../lib/auth');
const { readJsonBody } = require('../../lib/validate');
const { getSmtpConfig } = require('../../lib/notifications/emailAdapter');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const notifications = await col('notifications');

  if (req.method === 'GET') {
    const q = req.query || {};
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const filter = user.role === 'admin' && q.all === 'true' ? {} : { userId: user.id };
    if (q.channel) filter.channel = String(q.channel);
    if (q.status) filter.status = String(q.status);

    const [items, total, unreadCount] = await Promise.all([
      notifications.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      notifications.countDocuments(filter),
      notifications.countDocuments({ userId: user.id, channel: 'in_app', read: false }),
    ]);

    return res.status(200).json({
      items,
      unreadCount,
      providers: {
        sms: process.env.BULKSMSBD_API_KEY && process.env.BULKSMSBD_SENDER_ID ? 'bulkbdsms_live' : 'bulkbdsms_simulated',
        email: getSmtpConfig().mode,
      },
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      if (body.markAllRead) {
        await notifications.updateMany({ userId: user.id, read: false }, { $set: { read: true, updatedAt: new Date() } });
        return res.status(200).json({ ok: true });
      }
      const oid = toObjectId(body.id);
      if (!oid) return res.status(400).json({ error: 'Valid notification id is required.' });
      await notifications.updateOne({ _id: oid, userId: user.id }, { $set: { read: true, updatedAt: new Date() } });
      return res.status(200).json({ ok: true });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
