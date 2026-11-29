// api/payments/verify.js — GET /api/payments/verify?invoice=MS-...
const { col, toObjectId } = require('../../lib/db');
const { writeAuditLog } = require('../../lib/auth');
const { verifyPayStationTransaction } = require('../../lib/paystation');

async function propagatePaidStatus(payment) {
  if (!payment.targetId) return;
  const oid = toObjectId(payment.targetId);
  if (!oid) return;
  const now = new Date();

  if (payment.purpose === 'reservation_deposit') {
    const reservations = await col('reservations');
    await reservations.updateOne(
      { _id: oid },
      {
        $set: { paymentStatus: 'paid', paymentInvoice: payment.invoiceNumber, updatedAt: now },
        $push: {
          timeline: {
            status: 'deposit_paid',
            note: `PayStation Sandbox deposit ৳${payment.amount.toLocaleString()} paid (Trx: ${payment.trxId || payment.invoiceNumber}).`,
            by: payment.userName,
            at: now,
          },
        },
      }
    );
  } else if (payment.purpose === 'garage_booking') {
    const bookings = await col('bookings');
    await bookings.updateOne(
      { _id: oid },
      { $set: { paymentStatus: 'paid', paymentInvoice: payment.invoiceNumber, updatedAt: now } }
    );
  } else if (payment.purpose === 'insurance_premium' || payment.purpose === 'finance_fee') {
    const applications = await col('applications');
    await applications.updateOne(
      { _id: oid },
      {
        $set: { paymentStatus: 'paid', paymentInvoice: payment.invoiceNumber, updatedAt: now },
        $push: {
          statusHistory: {
            status: 'payment_received',
            note: `PayStation Sandbox payment ৳${payment.amount.toLocaleString()} verified (Trx: ${payment.trxId || payment.invoiceNumber}).`,
            by: 'PayStation Sandbox',
            at: now,
          },
        },
      }
    );
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const q = req.query || {};
  const invoiceNumber = String(q.invoice || q.invoice_number || '').trim();
  if (!invoiceNumber) return res.status(400).json({ error: 'invoice_number is required.' });

  try {
    const payments = await col('payments');
    const payment = await payments.findOne({ invoiceNumber });
    if (!payment) return res.status(404).json({ error: 'Payment invoice not found.' });

    const remote = await verifyPayStationTransaction(invoiceNumber);

    if (remote.verifiedRemotely) {
      const updates = {
        status: remote.status,
        trxId: remote.trxId || q.trx_id || payment.trxId,
        paymentMethod: remote.paymentMethod || payment.paymentMethod,
        updatedAt: new Date(),
      };
      await payments.updateOne({ _id: payment._id }, { $set: updates });
      const updated = await payments.findOne({ _id: payment._id });

      if (updated.status === 'paid' && payment.status !== 'paid') {
        await propagatePaidStatus(updated);
      }

      await writeAuditLog({
        actorId: payment.userId,
        actorRole: 'system',
        action: `payment.verify.${updated.status}`,
        targetId: payment._id,
        targetType: 'payment',
        details: { invoiceNumber, trxId: updated.trxId, verifiedRemotely: true },
      });

      return res.status(200).json({ payment: updated, verifiedRemotely: true });
    }

    // Local sandbox simulator mode: already updated by /api/payments/simulate
    if (payment.status === 'paid') {
      await propagatePaidStatus(payment);
    }
    return res.status(200).json({ payment, verifiedRemotely: false });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
