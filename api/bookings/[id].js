// api/bookings/[id].js — PATCH /api/bookings/:id (with Driver-Proof Quotation Gate & Verified Job Card -> Service Record)
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res, ['buyer', 'seller', 'garage', 'admin']);
  if (!user) return;

  const id = toObjectId(req.query && req.query.id);
  if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });

  const bookings = await col('bookings');
  const existing = await bookings.findOne({ _id: id });
  if (!existing) return res.status(404).json({ error: 'Booking not found.' });

  try {
    const body = await readJsonBody(req);
    const status = ['scheduled', 'quoted', 'approved', 'in_progress', 'completed', 'cancelled'].includes(body.status)
      ? body.status
      : null;
    if (!status) return res.status(400).json({ error: 'Invalid booking status.' });

    // Driver-Proof Gate: block starting work if a quotation exists and is not yet approved by the owner
    if (status === 'in_progress' && existing.quotation && !existing.quotation.approvedByCustomer) {
      return res.status(409).json({
        error: 'Driver-Proof Gate: Quotation must be approved by the vehicle owner (in dashboard or via 4-digit SMS code) before work can begin.',
      });
    }

    const updates = { status, updatedAt: new Date() };
    let createdServiceRecord = null;

    // Completing a job card appends an immutable Verified Service Record to the Vehicle Digital Passport
    if (status === 'completed' && existing.status !== 'completed') {
      const workCompleted = sanitize(body.workCompleted || existing.serviceName || 'Scheduled Service Completed', 500);
      const partsUsed = sanitize(body.partsUsed || '', 300);
      const invoiceTotal = Math.round(clampNumber(body.invoiceTotal ?? existing.price, 0, 10000000, existing.price || 0));
      updates.jobCard = { workCompleted, partsUsed, invoiceTotal, completedBy: user.name, completedAt: new Date() };

      if (existing.vehicleId) {
        const serviceRecords = await col('serviceRecords');
        const rec = {
          bookingId: String(existing._id),
          vehicleId: String(existing.vehicleId),
          garageId: existing.garageId,
          garageName: existing.garageName,
          workCompleted,
          partsUsed,
          invoiceTotal,
          serviceDate: new Date(),
          provenanceStatus: 'verified',
          submittedBy: user.id,
          createdAt: new Date(),
        };
        const ins = await serviceRecords.insertOne(rec);
        rec._id = ins.insertedId;
        createdServiceRecord = rec;
      }
    }

    await bookings.updateOne({ _id: id }, { $set: updates });
    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: `booking.${status}`,
      targetId: id,
      targetType: 'booking',
      details: { verifiedRecordCreated: Boolean(createdServiceRecord) },
    });

    return res.status(200).json({ ok: true, status, serviceRecord: createdServiceRecord });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
