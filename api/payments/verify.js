// api/payments/verify.js — GET /api/payments/verify?invoice=MS-...
const { col, toObjectId } = require('../../lib/db');
const { writeAuditLog } = require('../../lib/auth');
const { verifyPayStationTransaction } = require('../../lib/paystation');
const { dispatchNotification } = require('../../lib/notifications/engine');

async function propagatePaidStatus(payment) {
  const now = new Date();
  if (payment.targetId) {
    const oid = toObjectId(payment.targetId);
    if (oid) {
      if (payment.purpose === 'reservation_deposit') {
        const reservations = await col('reservations');
        await reservations.updateOne(
          { _id: oid },
          {
            $set: { paymentStatus: 'paid', paymentInvoice: payment.invoiceNumber, updatedAt: now },
            $push: {
              timeline: {
                status: 'deposit_paid',
                note: `PayStation deposit ৳${payment.amount.toLocaleString()} paid (Trx: ${payment.trxId || payment.invoiceNumber}).`,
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
      } else if (payment.purpose === 'appointment_deposit') {
        const appointments = await col('appointments');
        await appointments.updateOne(
          { _id: oid },
          { $set: { depositStatus: 'paid', depositInvoice: payment.invoiceNumber, updatedAt: now } }
        );
      } else if (payment.purpose === 'service_invoice') {
        const invoices = await col('invoices');
        const inv = await invoices.findOne({ _id: oid });
        await invoices.updateOne(
          { _id: oid },
          { $set: { status: 'paid', paymentTransactionId: String(payment._id), paymentInvoice: payment.invoiceNumber, paidAt: now, updatedAt: now } }
        );
        if (inv && inv.repairOrderId && toObjectId(inv.repairOrderId)) {
          const repairOrders = await col('repairOrders');
          await repairOrders.updateOne(
            { _id: toObjectId(inv.repairOrderId) },
            { $set: { paymentStatus: 'paid', updatedAt: now } }
          );
        }
      } else if (payment.purpose === 'spare_parts') {
        const parts = await col('usedParts');
        await parts.updateOne(
          { _id: oid },
          { $set: { paymentStatus: 'paid', paymentInvoice: payment.invoiceNumber, status: 'sold', updatedAt: now } }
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
                note: `PayStation payment ৳${payment.amount.toLocaleString()} verified (Trx: ${payment.trxId || payment.invoiceNumber}).`,
                by: 'PayStation',
                at: now,
              },
            },
          }
        );
      }
    }
  }

  // Centralized notification (deduplicated per invoice)
  await dispatchNotification({
    eventKey: 'payment.verified',
    eventId: `pay:${payment.invoiceNumber}`,
    userId: payment.userId,
    phone: payment.userPhone,
    email: payment.userEmail,
    data: {
      customerName: payment.userName,
      amount: Number(payment.amount || 0).toLocaleString(),
      title: payment.title,
      invoiceNumber: payment.invoiceNumber,
      trxId: payment.trxId || payment.invoiceNumber,
    },
  });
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

module.exports.propagatePaidStatus = propagatePaidStatus;
