const { notifyStatus } = require('../../lib/notifications');
// api/applications/index.js — GET /api/applications & POST /api/applications
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');
const { getProviderAdapter } = require('../../lib/providerAdapter');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const applications = await col('applications');

  if (req.method === 'GET') {
    const filter = {};
    if (req.query?.mine !== 'true' && (user.role === 'admin' || user.role === 'provider')) {
      // Provider & admin can view all or filtered by type
    } else {
      filter.applicantId = user.id;
    }
    if (req.query && req.query.type) filter.type = String(req.query.type);
    const items = await applications.find(filter).sort({ createdAt: -1 }).limit(100).toArray();
    return res.status(200).json({ items });
  }

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const type = ['finance', 'insurance', 'claim', 'garage_finance'].includes(body.type) ? body.type : 'finance';
      const providerId = body.providerId ? String(body.providerId) : '';
      const providersCol = await col('providers');
      const provider = providerId ? await providersCol.findOne({ _id: toObjectId(providerId) }) : null;

      const defaultChecklist = type === 'insurance'
        ? [
            { item: 'National ID (NID)', required: true, completed: false },
            { item: 'BRTA Registration Certificate', required: true, completed: false },
            { item: 'Vehicle Four-Side Photos', required: true, completed: false },
          ]
        : type === 'claim'
          ? [
              { item: 'Policy Document Copy', required: true, completed: false },
              { item: 'Incident Photos & Estimate', required: true, completed: false },
              { item: 'GD / Police Report (if applicable)', required: false, completed: false },
            ]
          : [
              { item: 'National ID (NID)', required: true, completed: false },
              { item: 'Last 6 Months Bank Statement', required: true, completed: false },
              { item: 'Salary Slip / Trade License', required: true, completed: false },
              { item: 'Vehicle Quotation / Proforma Invoice', required: true, completed: false },
            ];

      const now = new Date();
      let adapterResult = null;
      if (provider) {
        const adapter = getProviderAdapter(provider);
        adapterResult = await adapter.submitApplication(body);
      }

      const doc = {
        type,
        applicantId: user.id,
        applicantName: user.name,
        applicantEmail: user.email,
        applicantRole: user.role,
        providerId: provider ? String(provider._id) : null,
        providerName: provider ? provider.name : sanitize(body.providerName || 'Simulated Provider', 100),
        isSimulated: true,
        externalRef: adapterResult ? adapterResult.externalRef : `SIM-${Date.now().toString(36).toUpperCase()}`,
        vehicleTitle: sanitize(body.vehicleTitle || '', 120),
        chassisNo: sanitize(body.chassisNo || '', 60).toUpperCase(),
        requestedAmount: Math.round(clampNumber(body.requestedAmount, 0, 500000000, 0)),
        downPayment: Math.round(clampNumber(body.downPayment, 0, 500000000, 0)),
        termMonths: Math.round(clampNumber(body.termMonths, 6, 120, 60)),
        monthlyIncome: Math.round(clampNumber(body.monthlyIncome, 0, 100000000, 0)),
        notes: sanitize(body.notes || '', 800),
        checklist: Array.isArray(body.checklist) && body.checklist.length > 0 ? body.checklist : defaultChecklist,
        status: 'submitted',
        statusHistory: [
          {
            status: 'submitted',
            note: 'Application submitted to simulated provider queue.',
            by: user.name,
            at: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };

      const result = await applications.insertOne(doc);
      doc._id = result.insertedId;
      await notifyStatus(doc);

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: `application.create.${type}`,
        targetId: result.insertedId,
        targetType: 'application',
        details: { providerName: doc.providerName, requestedAmount: doc.requestedAmount },
      });

      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
