// api/quotations.js — Driver-Proof Garage Quotation Approval (4-Digit bcrypt-hashed SMS Code)
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { col, toObjectId } = require('../lib/db');
const { requireAuth, writeAuditLog } = require('../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../lib/validate');
const { sendSMS } = require('../lib/smsHelper');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res, ['buyer', 'seller', 'garage', 'admin']);
  if (!user) return;

  const bookings = await col('bookings');
  const users = await col('users');

  // POST: Garage submits itemized quotation -> generates 4-digit code (bcrypt-hashed) + sends SMS to vehicle owner
  if (req.method === 'POST') {
    if (!['garage', 'admin'].includes(user.role)) {
      return res.status(403).json({ error: 'Only garage operators or admins can submit quotations.' });
    }
    try {
      const body = await readJsonBody(req);
      const oid = toObjectId(body.bookingId);
      const amount = Math.round(clampNumber(body.amount, 100, 10000000, 0));
      const notes = sanitize(body.notes, 500);
      if (!oid || !amount || !notes) {
        return res.status(400).json({ error: 'Valid bookingId, positive amount (BDT), and itemized notes are required.' });
      }

      const booking = await bookings.findOne({ _id: oid });
      if (!booking) return res.status(404).json({ error: 'Booking not found.' });

      const owner = await users.findOne({ _id: toObjectId(booking.buyerId) });
      const ownerPhone = booking.buyerPhone || owner?.phone || '01711000004';

      const approvalCode = String(crypto.randomInt(1000, 10000));
      const approvalCodeHash = await bcrypt.hash(approvalCode, 10);

      const smsText = `MotoSheba Alert: ${booking.garageName} quoted BDT ${amount.toLocaleString()} for ${booking.vehicleInfo || 'your vehicle'}. Share approval code ${approvalCode} ONLY if you authorize this work.`;
      const smsResult = await sendSMS(ownerPhone, smsText);

      const quotation = {
        amount,
        notes,
        approvalCodeHash,
        approvalSmsSent: smsResult.ok,
        smsSimulated: Boolean(smsResult.simulated),
        approvedByCustomer: false,
        approvedAt: null,
        approvedVia: null,
        quotedAt: new Date(),
      };

      await bookings.updateOne(
        { _id: oid },
        { $set: { status: 'quoted', price: amount, quotation, updatedAt: new Date() } }
      );

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'quotation.submit',
        targetId: oid,
        targetType: 'booking',
        details: { amount, approvalSmsSent: smsResult.ok, simulated: Boolean(smsResult.simulated) },
      });

      return res.status(200).json({
        ok: true,
        status: 'quoted',
        smsStatus: smsResult.message,
        // Only reveal demo code when running in local SMS simulation mode so testers can verify the flow
        ...(smsResult.simulated ? { demoApprovalCode: approvalCode } : {}),
      });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  // PATCH: Owner approves directly in dashboard OR Garage verifies 4-digit SMS approval code
  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const oid = toObjectId(body.bookingId);
      const action = sanitize(body.action, 30);
      if (!oid) return res.status(400).json({ error: 'Valid bookingId is required.' });

      const booking = await bookings.findOne({ _id: oid });
      if (!booking || !booking.quotation) {
        return res.status(404).json({ error: 'Booking or quotation not found.' });
      }
      if (booking.quotation.approvedByCustomer) {
        return res.status(200).json({ ok: true, alreadyApproved: true, status: booking.status });
      }

      if (action === 'approve') {
        if (booking.buyerId !== user.id && user.role !== 'admin') {
          return res.status(403).json({ error: 'Only the vehicle owner can directly approve this quotation.' });
        }
        await bookings.updateOne(
          { _id: oid },
          {
            $set: {
              status: 'approved',
              'quotation.approvedByCustomer': true,
              'quotation.approvedAt': new Date(),
              'quotation.approvedVia': 'owner_dashboard',
              updatedAt: new Date(),
            },
          }
        );
        await writeAuditLog({
          actorId: user.id,
          actorRole: user.role,
          action: 'quotation.approve.dashboard',
          targetId: oid,
          targetType: 'booking',
          details: { amount: booking.quotation.amount },
        });
        return res.status(200).json({ ok: true, approved: true, status: 'approved' });
      }

      if (action === 'verify_code') {
        if (!['garage', 'admin'].includes(user.role)) {
          return res.status(403).json({ error: 'Only garage operators can verify the 4-digit owner code.' });
        }
        const code = String(body.code || '').trim();
        if (!/^\d{4}$/.test(code)) {
          return res.status(400).json({ error: 'Enter the 4-digit approval code provided by the vehicle owner.' });
        }
        const ok = await bcrypt.compare(code, booking.quotation.approvalCodeHash || '');
        if (!ok) {
          return res.status(400).json({ error: 'Invalid 4-digit approval code. Confirm directly with the vehicle owner.' });
        }
        await bookings.updateOne(
          { _id: oid },
          {
            $set: {
              status: 'approved',
              'quotation.approvedByCustomer': true,
              'quotation.approvedAt': new Date(),
              'quotation.approvedVia': 'sms_4digit_code',
              updatedAt: new Date(),
            },
          }
        );
        await writeAuditLog({
          actorId: user.id,
          actorRole: user.role,
          action: 'quotation.approve.sms_code',
          targetId: oid,
          targetType: 'booking',
          details: { amount: booking.quotation.amount },
        });
        return res.status(200).json({ ok: true, approved: true, status: 'approved' });
      }

      return res.status(400).json({ error: 'Invalid action. Use "approve" or "verify_code".' });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
