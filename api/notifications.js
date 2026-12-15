const { col } = require('../lib/db');
const { requireAuth } = require('../lib/auth');
const { notifyRenewal, deliver, dhakaDate } = require('../lib/notifications');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const cron = process.env.CRON_SECRET && req.headers.authorization === 'Bearer ' + process.env.CRON_SECRET;
  if (req.method === 'GET' && !cron) {
    const user = await requireAuth(req, res);
    if (!user) return;
    const queue = await col('notifications');
    const items = await queue.find({ userId: user.id }, { projection: { phone: 0 } })
      .sort({ createdAt: -1 }).limit(50).toArray();
    return res.status(200).json({ items });
  }
  if (req.method === 'POST') {
    if (!await requireAuth(req, res, ['admin'])) return;
  } else if (req.method !== 'GET' || !cron) {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const today = dhakaDate();
  const end = dhakaDate(new Date(Date.now() + 7 * 86400000));
  const applications = await col('applications');
  const policies = applications.find({ type: 'insurance', status: 'active', renewalDate: { $gte: today, $lte: end } });
  let due = 0;
  for await (const policy of policies) {
    await notifyRenewal(policy, today);
    due++;
  }
  const queue = await col('notifications');
  const pending = queue.find({ nextAttempt: { $lte: new Date() }, attempts: { $lt: 4 } }).limit(100);
  for await (const job of pending) await deliver(queue, job._id);
  return res.status(200).json({ due });
};
