// api/payments/refund.js — POST /api/payments/refund (Authorized Refund / Cancellation Workflow)
const { col } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');
const { refundPayStationTransaction } = require('../../lib/paystation');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res, ['admin', 'garage']);
  if (!user) return;

  try {
    const body = await readJsonBody(req);
    const invoiceNumber = sanitize(body.invoiceNumber || body.invoice || '', 80);
    const reason = sanitize(body.reason || 'Authorized refund', 300);
    if (!invoiceNumber) return res.status(400).json({ error: 'invoiceNumber is required.' });

    const payments = await col('payments');
    const payment = await payments.findOne({ invoiceNumber });
    if (!payment) return res.status(404).json({ error: 'Payment not found.' });
    if (payment.status !== 'paid') {
      return res.status(400).json({ error: `Only paid transactions can be refunded (current status: ${payment.status}).` });
    }

    const refRes = await refundPayStationTransaction({
      invoiceNumber: payment.invoiceNumber,
      trxId: payment.trxId,
      amount: payment.amount,
      reason,
    });

    if (!refRes.ok) {
      return res.status(502).json({ error: refRes.message || 'Gateway refund failed.' });
    }

    const now = new Date();
    await payments.updateOne(
      { _id: payment._id },
      {
        $set: {
          status: 'refunded',
          refund: { refundId: refRes.refundId, reason, mode: refRes.mode, refundedBy: user.name, at: now },
          updatedAt: now,
        },
      }
    );

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'payment.refund',
      targetId: payment._id,
      targetType: 'payment',
      details: { invoiceNumber, amount: payment.amount, refundId: refRes.refundId, reason },
    });

    const updated = await payments.findOne({ _id: payment._id });
    return res.status(200).json({ ok: true, payment: updated, message: refRes.message });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
