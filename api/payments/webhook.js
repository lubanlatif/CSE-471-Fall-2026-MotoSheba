// api/payments/webhook.js — POST /api/payments/webhook (Server-to-server PayStation IPN Callback)
// Never trusts incoming callback status alone; always re-verifies with PayStation server-side API.
const { col } = require('../../lib/db');
const { writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');
const { verifyPayStationTransaction } = require('../../lib/paystation');
const { propagatePaidStatus } = require('./verify');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const body = await readJsonBody(req);
    const invoiceNumber = sanitize(body.invoice_number || body.invoiceNumber || req.query?.invoice_number || '', 80);
    if (!invoiceNumber) {
      return res.status(400).json({ error: 'invoice_number is required.' });
    }

    const payments = await col('payments');
    const payment = await payments.findOne({ invoiceNumber });
    if (!payment) return res.status(404).json({ error: 'Payment record not found.' });

    // Always verify server-to-server with PayStation
    const remote = await verifyPayStationTransaction(invoiceNumber);
    if (!remote.verifiedRemotely) {
      return res.status(200).json({
        ok: true,
        verifiedRemotely: false,
        message: 'Local sandbox simulator mode active; server-side webhook ignored untrusted payload.',
        status: payment.status,
      });
    }

    const now = new Date();
    const updates = {
      status: remote.status,
      trxId: remote.trxId || payment.trxId,
      paymentMethod: remote.paymentMethod || payment.paymentMethod,
      webhookReceivedAt: now,
      updatedAt: now,
    };

    await payments.updateOne({ _id: payment._id }, { $set: updates });
    const updated = await payments.findOne({ _id: payment._id });

    if (updated.status === 'paid' && payment.status !== 'paid') {
      await propagatePaidStatus(updated);
    }

    await writeAuditLog({
      actorId: payment.userId,
      actorRole: 'system',
      action: `payment.webhook.${updated.status}`,
      targetId: payment._id,
      targetType: 'payment',
      details: { invoiceNumber, trxId: updated.trxId, verifiedRemotely: true },
    });

    return res.status(200).json({ ok: true, status: updated.status, verifiedRemotely: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
