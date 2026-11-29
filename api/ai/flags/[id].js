// api/ai/flags/[id].js — GET /api/ai/flags/:id (use id='all' for queue) & PATCH /api/ai/flags/:id
const { col, toObjectId } = require('../../../lib/db');
const { requireAuth, writeAuditLog } = require('../../../lib/auth');
const { readJsonBody, sanitize } = require('../../../lib/validate');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const aiFlags = await col('aiFlags');
  const rawId = req.query && req.query.id;

  if (req.method === 'GET') {
    if (rawId === 'all') {
      const filter = user.role === 'admin' ? {} : { ownerId: user.id };
      const items = await aiFlags.find(filter).sort({ createdAt: -1 }).limit(100).toArray();
      return res.status(200).json({ items });
    }
    const oid = toObjectId(rawId);
    if (!oid) return res.status(400).json({ error: 'Invalid flag ID.' });
    const item = await aiFlags.findOne({ _id: oid });
    if (!item) return res.status(404).json({ error: 'AI flag record not found.' });
    if (user.role !== 'admin' && item.ownerId !== user.id) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    return res.status(200).json({ item });
  }

  if (req.method === 'PATCH') {
    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Only administrators can confirm or dismiss AI review flags.' });
    }
    const oid = toObjectId(rawId);
    if (!oid) return res.status(400).json({ error: 'Invalid flag ID.' });

    try {
      const body = await readJsonBody(req);
      const reviewStatus = ['confirmed', 'dismissed', 'pending'].includes(body.reviewStatus) ? body.reviewStatus : null;
      if (!reviewStatus) return res.status(400).json({ error: 'reviewStatus must be confirmed, dismissed, or pending.' });

      await aiFlags.updateOne(
        { _id: oid },
        {
          $set: {
            reviewStatus,
            reviewedBy: user.name,
            reviewNote: sanitize(body.note || '', 300),
            reviewedAt: new Date(),
          },
        }
      );

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: `ai.flag.${reviewStatus}`,
        targetId: oid,
        targetType: 'aiFlag',
        details: { note: body.note || '' },
      });

      const updated = await aiFlags.findOne({ _id: oid });
      return res.status(200).json({ item: updated });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
