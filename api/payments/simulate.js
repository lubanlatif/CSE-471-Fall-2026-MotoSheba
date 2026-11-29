// api/payments/simulate.js — POST /api/payments/simulate (Local PayStation Sandbox Simulator)
const crypto = require('crypto');
const { col } = require('../../lib/db');
const { writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const body = await readJsonBody(req);
    const invoiceNumber = sanitize(body.invoiceNumber, 80);
    const outcome = ['paid', 'failed', 'cancelled'].includes(body.outcome) ? body.outcome : 'paid';
    const paymentMethod = sanitize(body.paymentMethod || 'bKash (Sandbox)', 60);

    const payments = await col('payments');
    const payment = await payments.findOne({ invoiceNumber });
    if (!payment) return res.status(404).json({ error: 'Invoice not found.' });

    const trxId = outcome === 'paid'
      ? `PSSIM${crypto.randomBytes(4).toString('hex').toUpperCase()}`
      : null;

    await payments.updateOne(
      { _id: payment._id },
      { $set: { status: outcome, trxId, paymentMethod, updatedAt: new Date() } }
    );

    await writeAuditLog({
      actorId: payment.userId,
      actorRole: 'system',
      action: `payment.sandbox_simulate.${outcome}`,
      targetId: payment._id,
      targetType: 'payment',
      details: { invoiceNumber, trxId, paymentMethod },
    });

    const callbackStatus = outcome === 'paid' ? 'Successful' : (outcome === 'failed' ? 'Failed' : 'Canceled');
    const redirectUrl = `/payment-callback?status=${callbackStatus}&invoice_number=${encodeURIComponent(invoiceNumber)}${trxId ? `&trx_id=${encodeURIComponent(trxId)}` : ''}`;

    return res.status(200).json({ ok: true, redirectUrl, trxId, status: outcome });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
