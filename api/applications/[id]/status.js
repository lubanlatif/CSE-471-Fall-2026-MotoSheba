// api/applications/[id]/status.js — PATCH /api/applications/:id/status
const { col, toObjectId } = require('../../../lib/db');
const { requireAuth, writeAuditLog } = require('../../../lib/auth');
const { readJsonBody, sanitize } = require('../../../lib/validate');

const ALLOWED = ['submitted', 'under_review', 'docs_requested', 'conditionally_approved', 'declined', 'active', 'closed'];

module.exports = async function handler(req, res) {
  if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res, ['provider', 'admin', 'buyer', 'seller', 'garage']);
  if (!user) return;

  const id = toObjectId(req.query && req.query.id);
  if (!id) return res.status(400).json({ error: 'Invalid application ID.' });

  const applications = await col('applications');
  const existing = await applications.findOne({ _id: id });
  if (!existing) return res.status(404).json({ error: 'Application not found.' });

  if (!['provider', 'admin'].includes(user.role) && existing.applicantId !== user.id) {
    return res.status(403).json({ error: 'Not authorized to update this application.' });
  }

  try {
    const body = await readJsonBody(req);
    const status = sanitize(body.status, 40);
    if (!ALLOWED.includes(status)) {
      return res.status(400).json({ error: `Invalid status. Allowed: ${ALLOWED.join(', ')}` });
    }
    const note = sanitize(body.note || `Status changed to ${status}.`, 400);
    const entry = { status, note, by: `${user.name} (${user.role})`, at: new Date() };

    await applications.updateOne(
      { _id: id },
      { $set: { status, updatedAt: new Date() }, $push: { statusHistory: entry } }
    );

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'application.status',
      targetId: id,
      targetType: 'application',
      details: { status, note },
    });

    const updated = await applications.findOne({ _id: id });
    return res.status(200).json({ item: updated });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
