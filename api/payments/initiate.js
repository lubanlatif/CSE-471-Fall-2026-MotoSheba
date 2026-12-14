// api/payments/initiate.js — POST /api/payments/initiate (PayStation Sandbox Checkout)
const crypto = require('crypto');
const { col } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');
const { initiatePayStationPayment } = require('../../lib/paystation');
const { enforceRateLimit } = require('../../lib/rateLimit');

const ALLOWED_PURPOSES = [
  'reservation_deposit',
  'appointment_deposit',
  'garage_booking',
  'service_invoice',
  'spare_parts',
  'insurance_premium',
  'finance_fee',
];

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!enforceRateLimit(req, res, 'payment_initiate', { windowMs: 60000, max: 20 })) return;
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const body = await readJsonBody(req);
    const purpose = ALLOWED_PURPOSES.includes(body.purpose)
      ? body.purpose
      : 'reservation_deposit';
    const amount = Math.round(clampNumber(body.amount, 10, 50000000, 0));
    if (!amount) return res.status(400).json({ error: 'Valid payment amount (BDT) is required.' });

    const title = sanitize(body.title || `MotoSheba ${purpose.replace(/_/g, ' ')}`, 140);
    const targetId = sanitize(body.targetId || '', 60);
    const custPhone = sanitize(body.phone || user.phone || '01700000000', 30);
    const custAddress = sanitize(body.address || 'Dhaka, Bangladesh', 200);

    // Duplicate payment prevention
    const payments = await col('payments');
    if (targetId) {
      const alreadyPaid = await payments.findOne({ targetId, purpose, status: 'paid' });
      if (alreadyPaid) {
        return res.status(409).json({
          error: `Duplicate payment prevented: this ${purpose.replace(/_/g, ' ')} is already paid (Invoice: ${alreadyPaid.invoiceNumber}).`,
          existingPayment: alreadyPaid,
        });
      }
    }

    const invoiceNumber = `MS-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const origin = (req.headers && req.headers.origin) || process.env.APP_URL || 'http://localhost:4321';
    const callbackUrl = `${origin.replace(/\/+$/, '')}/payment-callback`;

    const ps = await initiatePayStationPayment({
      invoiceNumber,
      amount,
      currency: 'BDT',
      custName: user.name,
      custPhone,
      custEmail: user.email,
      custAddress,
      reference: title,
      checkoutItems: `${purpose}:${targetId || 'direct'}`,
      callbackUrl,
    });

    const now = new Date();
    const doc = {
      invoiceNumber: ps.invoiceNumber,
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      userPhone: custPhone,
      purpose,
      targetId: targetId || null,
      title,
      amount,
      currency: 'BDT',
      gateway: 'paystation',
      environment: ps.environment,
      mode: ps.mode,
      status: 'initiated',
      trxId: null,
      paymentMethod: null,
      paymentUrl: ps.paymentUrl,
      createdAt: now,
      updatedAt: now,
    };

    const result = await payments.insertOne(doc);
    doc._id = result.insertedId;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'payment.initiate',
      targetId: result.insertedId,
      targetType: 'payment',
      details: { invoiceNumber: doc.invoiceNumber, amount, purpose, mode: ps.mode },
    });

    return res.status(201).json({
      payment: doc,
      paymentUrl: ps.paymentUrl,
      mode: ps.mode,
      message: ps.message,
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
