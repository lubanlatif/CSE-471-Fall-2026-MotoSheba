// api/admin/sms.js — Admin Manual SMS & One-Click 15-Day BRTA Document Expiry Alert Scanner
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');
const { sendSMS } = require('../../lib/smsHelper');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const admin = await requireAuth(req, res, ['admin']);
  if (!admin) return;

  const action = String((req.query && req.query.action) || 'manual').toLowerCase();

  // One-click BRTA Document Expiry Scanner (Tax Token, Fitness, Insurance expiring within 15 days)
  if (action === 'brta-alerts') {
    try {
      const vehicles = await col('vehicles');
      const users = await col('users');
      const now = new Date();
      const fifteenDaysOut = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

      const candidates = await vehicles
        .find({
          $or: [
            { lastExpiryAlertSentAt: null },
            { lastExpiryAlertSentAt: { $exists: false } },
            { lastExpiryAlertSentAt: { $lt: sevenDaysAgo } },
          ],
        })
        .toArray();

      const results = [];
      let sent = 0;

      for (const v of candidates) {
        const exp = v.brtaExpiries || {};
        const checks = [
          { label: 'Tax Token', dateStr: exp.taxTokenExpiry },
          { label: 'Fitness', dateStr: exp.fitnessExpiry },
          { label: 'Insurance', dateStr: exp.insuranceExpiry },
        ];
        const expiring = [];
        for (const c of checks) {
          if (!c.dateStr) continue;
          const d = new Date(c.dateStr);
          if (!Number.isNaN(d.getTime()) && d <= fifteenDaysOut) {
            expiring.push(`${c.label} (${c.dateStr})`);
          }
        }
        if (expiring.length === 0) continue;

        const owner = await users.findOne({ _id: toObjectId(v.ownerId) });
        const phone = owner?.phone || '01711000004';
        const reg = v.registrationNumber || `${v.make} ${v.model}`;
        const msg = `MotoSheba BRTA Alert: ${reg} has expiring docs: ${expiring.join(', ')}. Renew on time at ${(process.env.SITE_URL || 'https://www.motosheba.com')}/insurance-quote`;

        const smsRes = await sendSMS(phone, msg);
        if (smsRes.ok) {
          sent += 1;
          await vehicles.updateOne({ _id: v._id }, { $set: { lastExpiryAlertSentAt: now } });
        }
        results.push({
          vehicleId: String(v._id),
          registration: reg,
          phone,
          expiring,
          ok: smsRes.ok,
          simulated: Boolean(smsRes.simulated),
          message: smsRes.message,
        });
      }

      await writeAuditLog({
        actorId: admin.id,
        actorRole: admin.role,
        action: 'admin.brta_alerts',
        targetType: 'vehicle',
        details: { scanned: candidates.length, matched: results.length, sent },
      });

      return res.status(200).json({ ok: true, scanned: candidates.length, matched: results.length, sent, results });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  // Manual Admin SMS
  try {
    const body = await readJsonBody(req);
    const number = sanitize(body.number, 30);
    const message = sanitize(body.message, 500);
    if (!number || !message) {
      return res.status(400).json({ error: 'Recipient phone number and message are required.' });
    }

    const smsRes = await sendSMS(number, message);
    await writeAuditLog({
      actorId: admin.id,
      actorRole: admin.role,
      action: 'admin.manual_sms',
      targetType: 'sms',
      details: { number: smsRes.number || number, ok: smsRes.ok, simulated: Boolean(smsRes.simulated) },
    });

    if (!smsRes.ok) return res.status(502).json({ error: smsRes.message, code: smsRes.code });
    return res.status(200).json({ ok: true, number: smsRes.number, simulated: Boolean(smsRes.simulated), message: smsRes.message });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
