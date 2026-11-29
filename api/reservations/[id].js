// api/reservations/[id].js — PATCH /api/reservations/:id
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');

const ALLOWED_STATUSES = ['requested', 'confirmed', 'inspection_scheduled', 'completed', 'cancelled'];

module.exports = async function handler(req, res) {
  if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res, ['buyer', 'seller', 'dealer', 'admin']);
  if (!user) return;

  const id = toObjectId(req.query && req.query.id);
  if (!id) return res.status(400).json({ error: 'Invalid reservation ID.' });

  const reservations = await col('reservations');
  const existing = await reservations.findOne({ _id: id });
  if (!existing) return res.status(404).json({ error: 'Reservation not found.' });

  if (user.role !== 'admin' && existing.buyerId !== user.id && existing.sellerId !== user.id) {
    return res.status(403).json({ error: 'Not authorized to update this reservation.' });
  }

  try {
    const body = await readJsonBody(req);
    const status = sanitize(body.status, 30);
    if (!ALLOWED_STATUSES.includes(status)) {
      return res.status(400).json({ error: `Invalid status. Allowed: ${ALLOWED_STATUSES.join(', ')}` });
    }
    const note = sanitize(body.note || `Status updated to ${status}.`, 300);
    const entry = { status, note, by: user.name, at: new Date() };

    await reservations.updateOne(
      { _id: id },
      { $set: { status, updatedAt: new Date() }, $push: { timeline: entry } }
    );

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'reservation.status',
      targetId: id,
      targetType: 'reservation',
      details: { status, note },
    });

    const updated = await reservations.findOne({ _id: id });
    return res.status(200).json({ item: updated });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
