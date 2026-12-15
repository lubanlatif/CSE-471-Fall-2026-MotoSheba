// api/payments/receipt.js — GET /api/payments/receipt?invoice=MS-...
const { col } = require('../../lib/db');
const { requireAuth } = require('../../lib/auth');
const { sanitize } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res);
  if (!user) return;

  const invoiceNumber = sanitize(req.query?.invoice || req.query?.invoiceNumber || '', 80);
  if (!invoiceNumber) return res.status(400).json({ error: 'invoice parameter is required.' });

  const payments = await col('payments');
  const payment = await payments.findOne({ invoiceNumber });
  if (!payment) return res.status(404).json({ error: 'Payment transaction not found.' });

  if (payment.userId !== user.id && user.role !== 'admin') {
    return res.status(403).json({ error: 'You are not authorized to view this receipt.' });
  }

  return res.status(200).json({
    receipt: {
      receiptNumber: `RCPT-${payment.invoiceNumber}`,
      invoiceNumber: payment.invoiceNumber,
      trxId: payment.trxId || 'PENDING',
      gateway: 'PayStation Bangladesh',
      environment: payment.environment,
      mode: payment.mode,
      status: payment.status,
      purpose: payment.purpose,
      title: payment.title,
      amount: payment.amount,
      currency: payment.currency || 'BDT',
      paymentMethod: payment.paymentMethod || 'PayStation Checkout',
      payer: { name: payment.userName, email: payment.userEmail, phone: payment.userPhone },
      refund: payment.refund || null,
      issuedAt: payment.updatedAt || payment.createdAt,
    },
  });
};
