const { col, toObjectId } = require('./db');
const { writeAuditLog } = require('./auth');
const { sendSMS, normalizeBDPhone } = require('./smsHelper');

function dhakaDate(now = new Date()) {
  return new Date(now.getTime() + 6 * 3600000).toISOString().slice(0, 10);
}

function reminderStage(date, today = dhakaDate()) {
  const days = (Date.parse(date) - Date.parse(today)) / 86400000;
  if (days === 0) return 'today';
  return days > 0 && days <= 7 ? 'upcoming' : null;
}

async function email(address, message, key) {
  const { RESEND_API_KEY, NOTIFICATION_FROM } = process.env;
  if (!RESEND_API_KEY && !NOTIFICATION_FROM) return 'simulated';
  if (!RESEND_API_KEY || !NOTIFICATION_FROM) return 'failed';
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + RESEND_API_KEY,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: JSON.stringify({ from: NOTIFICATION_FROM, to: [address], subject: 'MotoSheba update', text: message }),
    signal: AbortSignal.timeout(6000),
  });
  return response.ok ? 'submitted' : 'failed';
}

async function deliver(queue, key) {
  const now = new Date();
  const job = await queue.findOneAndUpdate(
    { _id: key, nextAttempt: { $lte: now }, attempts: { $lt: 4 } },
    { $inc: { attempts: 1 }, $set: { nextAttempt: new Date(now.getTime() + 120000) } },
    { returnDocument: 'after' }
  );
  if (!job) return;
  let status = 'failed';
  try {
    if (job.kind === 'renewal') {
      const policy = await (await col('applications')).findOne({ _id: toObjectId(job.targetId) });
      const stage = reminderStage(policy?.renewalDate);
      if (!stage || policy.status !== 'active' || !key.endsWith(policy.renewalDate + '-' + stage + '-' + job.channel)) {
        await queue.updateOne({ _id: key }, { $set: { status: 'superseded' }, $unset: { nextAttempt: '', phone: '' } });
        return;
      }
    }
    const account = await (await col('users')).findOne({ _id: toObjectId(job.userId) });
    if (job.channel === 'email' && account?.email) {
      status = await email(account.email, job.message, key);
    } else if (job.channel === 'sms' && normalizeBDPhone(account?.phone || job.phone)) {
      const result = await sendSMS(account?.phone || job.phone, job.message);
      if (result.ok) status = result.simulated ? 'simulated' : 'submitted';
    } else {
      status = 'unavailable';
    }
  } catch (error) {
    console.error('Notification gateway failed', error.name);
  }
  const retry = status === 'failed' && job.attempts < 4;
  const update = { $set: { status, updatedAt: new Date() } };
  if (retry) update.$set.nextAttempt = new Date(Date.now() + 600000);
  else update.$unset = { nextAttempt: '', phone: '' };
  await queue.updateOne({ _id: key, attempts: job.attempts }, update);
  await writeAuditLog({ actorRole: 'system', action: 'notification.' + job.channel + '.' + status,
    targetId: job.targetId, targetType: job.kind, details: { attempt: job.attempts } });
}

async function notify(record, kind, event, message, channels = ['sms', 'email']) {
  // A gateway outage must not undo a committed workshop or provider decision.
  try {
    const queue = await col('notifications');
    await Promise.all(channels.map(async channel => {
      const key = [kind, record._id, event, channel].join('-');
      const job = {
        kind, channel, message, targetId: String(record._id), userId: record.buyerId || record.applicantId,
        phone: record.buyerPhone || '', attempts: 0, status: 'queued', nextAttempt: new Date(), createdAt: new Date(),
      };
      await queue.updateOne({ _id: key }, { $setOnInsert: job }, { upsert: true });
      await deliver(queue, key);
    }));
  } catch (error) {
    console.error('Notification dispatch failed', error.name);
  }
}

async function notifyRenewal(policy, today = dhakaDate()) {
  const stage = reminderStage(policy.renewalDate, today);
  if (!stage || policy.status !== 'active') return;
  await notify(policy, 'renewal', policy.renewalDate + '-' + stage,
    'MotoSheba: Insurance policy #' + String(policy._id).slice(-6) + ' is due for renewal on ' + policy.renewalDate + '.');
}

async function notifyStatus(record) {
  const service = Boolean(record.buyerId);
  const label = service ? 'Service booking' : record.type.replaceAll('_', ' ') + ' application';
  const reference = String(record._id).slice(-6);
  const message = 'MotoSheba: ' + label + ' #' + reference + ' — ' + record.status.replaceAll('_', ' ') + '.';
  const event = service ? record.status : record.status + '-' + record.statusHistory.length;
  await notify(record, service ? 'booking' : 'application', event, message);
}

module.exports = { notify, notifyRenewal, notifyStatus, deliver, dhakaDate, reminderStage };
