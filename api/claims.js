// api/claims.js — GET /api/claims & POST /api/claims
const { col } = require('../lib/db');
const { requireAuth, writeAuditLog } = require('../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../lib/validate');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const applications = await col('applications');

  if (req.method === 'GET') {
    const filter = ['admin', 'provider'].includes(user.role)
      ? { type: 'claim' }
      : { type: 'claim', applicantId: user.id };
    const items = await applications.find(filter).sort({ createdAt: -1 }).toArray();
    return res.status(200).json({ items });
  }

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const now = new Date();
      const doc = {
        type: 'claim',
        applicantId: user.id,
        applicantName: user.name,
        applicantEmail: user.email,
        providerName: sanitize(body.providerName || 'Green Shield Motor Insurance (Simulated)', 100),
        isSimulated: true,
        policyNumber: sanitize(body.policyNumber || '', 60),
        incidentDate: sanitize(body.incidentDate || '', 30),
        incidentType: sanitize(body.incidentType || 'Collision', 50),
        requestedAmount: Math.round(clampNumber(body.estimatedCost, 0, 50000000, 0)),
        notes: sanitize(body.notes || '', 1000),
        checklist: [
          { item: 'Active Policy Copy', required: true, completed: Boolean(body.policyNumber) },
          { item: 'Incident Damage Photos', required: true, completed: Boolean(body.hasPhotos) },
          { item: 'Workshop Repair Estimate', required: true, completed: Boolean(body.estimatedCost) },
          { item: 'General Diary (GD) Copy', required: false, completed: Boolean(body.hasGd) },
        ],
        status: 'submitted',
        statusHistory: [{ status: 'submitted', note: 'Claim packet prepared and submitted (simulated).', by: user.name, at: now }],
        createdAt: now,
        updatedAt: now,
      };
      const result = await applications.insertOne(doc);
      doc._id = result.insertedId;

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'claim.create',
        targetId: result.insertedId,
        targetType: 'application',
      });
      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
