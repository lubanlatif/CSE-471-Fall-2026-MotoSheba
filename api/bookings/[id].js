const { col, toObjectId, getClient } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody } = require('../../lib/validate');
const { managesBooking, jobCard } = require('../../lib/workshop');
const { notifyStatus } = require('../../lib/notifications');

module.exports = async function handler(req, res) {
  if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res, ['buyer', 'seller', 'garage', 'admin']);
  if (!user) return;
  const id = toObjectId(req.query.id);
  if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
  const bookings = await col('bookings');
  const booking = await bookings.findOne({ _id: id });
  if (!booking) return res.status(404).json({ error: 'Booking not found.' });
  const body = await readJsonBody(req);
  const { status } = body;
  if (booking.pendingCompletion && status !== 'completed') {
    return res.status(409).json({ error: 'Completion is pending. Retry Complete job.' });
  }
  const customerCancel = status === 'cancelled' && user.id === booking.buyerId;
  if (!customerCancel && !await managesBooking(user, booking)) {
    return res.status(403).json({ error: 'Only the assigned workshop can update this job.' });
  }
  const draft = status === 'in_progress' && booking.status === 'in_progress';
  const allowed = {
    scheduled: ['in_progress', 'cancelled'],
    quoted: ['cancelled'],
    approved: ['in_progress', 'cancelled'],
    in_progress: ['in_progress', 'completed'],
  };
  if (!allowed[booking.status]?.includes(status) ||
      (status !== 'cancelled' && booking.quotation && !booking.quotation.approvedByCustomer)) {
    return res.status(409).json({ error: 'Check the current approval and work status before continuing.' });
  }
  let updates = { status, updatedAt: new Date() };
  const filter = { _id: id, status: booking.status, updatedAt: booking.updatedAt };
  if (draft || status === 'completed') {
    if ((body.revision ?? 0) !== (booking.revision ?? 0)) {
      return res.status(409).json({ error: 'The job card changed. Reload to see the latest version.' });
    }
    try {
      updates.jobCard = jobCard(body, booking, user);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    updates.revision = (booking.revision ?? 0) + 1;
    filter.revision = booking.revision ?? null;
  }
  let serviceRecord = null;
  if (status === 'completed') {
    const card = updates.jobCard;
    card.completedBy = user.name;
    card.completedAt = updates.updatedAt;
    if (booking.vehicleId) {
      serviceRecord = {
        bookingId: String(id), vehicleId: booking.vehicleId, garageId: booking.garageId,
        garageName: booking.garageName, workCompleted: card.workCompleted, partsUsed: card.partsUsed,
        laborHours: card.laborHours, parts: card.parts, invoiceTotal: card.invoiceTotal,
        serviceDate: updates.updatedAt, provenanceStatus: 'verified', submittedBy: user.id, createdAt: updates.updatedAt,
      };
    }
  }
  let saved;
  if (serviceRecord) {
    const vehicles = await col('vehicles');
    const records = await col('serviceRecords');
    const client = await getClient();
    const topology = await client.db().admin().command({ hello: 1 });
    if (booking.pendingCompletion || (!topology.setName && topology.msg !== 'isdbgrid')) {
      // Freeze the card before publishing. A retry resumes the same snapshot and record ID.
      const vehicle = await vehicles.findOne({ _id: toObjectId(booking.vehicleId), ownerId: booking.buyerId });
      if (!vehicle) return res.status(409).json({ error: 'Check vehicle ownership before completing.' });
      if (booking.pendingCompletion) {
        ({ updates, serviceRecord } = booking.pendingCompletion);
      } else {
        serviceRecord._id = id;
        const claim = await bookings.updateOne({ ...filter, pendingCompletion: null },
          { $set: { pendingCompletion: { updates, serviceRecord } } });
        if (!claim.matchedCount) return res.status(409).json({ error: 'Booking changed. Reload the job.' });
      }
      await records.updateOne({ _id: id }, { $setOnInsert: serviceRecord }, { upsert: true });
      const result = await bookings.updateOne({ _id: id, 'pendingCompletion.serviceRecord._id': id },
        { $set: updates, $unset: { pendingCompletion: '' } });
      saved = result.matchedCount;
    } else {
      saved = await client.withSession(session => session.withTransaction(async () => {
        const vehicle = await vehicles.findOne({ _id: toObjectId(booking.vehicleId), ownerId: booking.buyerId }, { session });
        if (!vehicle) return false;
        const result = await bookings.updateOne(filter, { $set: updates }, { session });
        if (!result.matchedCount) return false;
        await records.insertOne(serviceRecord, { session });
        return true;
      }));
    }
  } else {
    saved = (await bookings.updateOne({ ...filter, pendingCompletion: null }, { $set: updates })).matchedCount;
  }
  if (!saved) return res.status(409).json({ error: 'Booking or vehicle ownership changed. Reload and check the job.' });
  await writeAuditLog({ actorId: user.id, actorRole: user.role, action: draft ? 'booking.job_card' : 'booking.' + status,
    targetId: id, targetType: 'booking', details: { verifiedRecordCreated: Boolean(serviceRecord) } });
  if (!draft) await notifyStatus({ ...booking, status });
  return res.status(200).json({ ok: true, status, serviceRecord, jobCard: updates.jobCard, revision: updates.revision });
};
