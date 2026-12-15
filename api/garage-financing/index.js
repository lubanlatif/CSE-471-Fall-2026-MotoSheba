// api/garage-financing/index.js — GET (paginated) & POST /api/garage-financing
const crypto = require('crypto');
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');
const { validateAttachmentList } = require('../../lib/fileValidation');
const { computeGarageEvidence } = require('./evidence');
const { dispatchNotification } = require('../../lib/notifications/engine');

const GARAGE_FINANCING_STATUSES = [
  'Draft',
  'Submitted',
  'Under Review',
  'Additional Information Required',
  'Approved',
  'Rejected',
  'Disbursed',
];

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res, ['garage', 'provider', 'admin']);
  if (!user) return;

  const appsCol = await col('garageFinancingApplications');
  const docsCol = await col('financingDocuments');
  const garagesCol = await col('garages');

  if (req.method === 'GET') {
    const q = req.query || {};
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const filter = {};
    if (user.role === 'garage') filter.applicantId = user.id;
    if (q.status && GARAGE_FINANCING_STATUSES.includes(q.status)) filter.status = q.status;

    const [items, total] = await Promise.all([
      appsCol.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      appsCol.countDocuments(filter),
    ]);

    return res.status(200).json({
      statuses: GARAGE_FINANCING_STATUSES,
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  }

  if (req.method === 'POST') {
    if (!['garage', 'admin'].includes(user.role)) {
      return res.status(403).json({ error: 'Only registered garages or admins can create garage financing applications.' });
    }
    try {
      const body = await readJsonBody(req);
      let garage = null;
      if (body.garageId && toObjectId(body.garageId)) {
        garage = await garagesCol.findOne({ _id: toObjectId(body.garageId) });
      } else {
        garage = await garagesCol.findOne({ ownerId: user.id });
      }
      if (!garage) return res.status(404).json({ error: 'Registered garage not found for your account.' });
      if (user.role === 'garage' && garage.ownerId !== user.id) {
        return res.status(403).json({ error: 'You can only apply for your own registered garage.' });
      }

      const financingType = ['equipment_financing', 'working_capital'].includes(body.financingType)
        ? body.financingType
        : 'equipment_financing';
      const requestedAmount = Math.round(clampNumber(body.requestedAmount, 50000, 100000000, 0));
      const purpose = sanitize(body.purpose, 800);
      if (!requestedAmount || !purpose) {
        return res.status(400).json({ error: 'Requested financing amount (min ৳50,000) and purpose are required.' });
      }

      const attachmentsCheck = validateAttachmentList(body.documents || [], 10);
      if (!attachmentsCheck.ok) {
        return res.status(400).json({ error: attachmentsCheck.error });
      }

      const initialStatus = body.saveAsDraft ? 'Draft' : 'Submitted';
      const evidence = await computeGarageEvidence(String(garage._id));
      const now = new Date();
      const applicationRef = `GFIN-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const appDoc = {
        applicationRef,
        garageId: String(garage._id),
        garageName: garage.name,
        applicantId: user.id,
        applicantName: user.name,
        applicantEmail: user.email,
        businessInfo: {
          tradeLicenseNo: sanitize(body.tradeLicenseNo || '', 80),
          tinNumber: sanitize(body.tinNumber || '', 60),
          yearsInOperation: Math.round(clampNumber(body.yearsInOperation, 0, 100, 1)),
          monthlyRevenueDeclaredBdt: Math.round(clampNumber(body.monthlyRevenueDeclaredBdt, 0, 500000000, 0)),
          employeeCount: Math.round(clampNumber(body.employeeCount, 1, 500, 5)),
          bankAccountTitle: sanitize(body.bankAccountTitle || garage.name, 120),
          declarationStatus: 'applicant_declared_unverified',
        },
        financingType,
        requestedAmount,
        tenureMonths: Math.round(clampNumber(body.tenureMonths, 6, 60, 24)),
        purpose,
        platformActivityEvidence: evidence,
        invoiceVerificationSummary: {
          totalUploaded: attachmentsCheck.items.length,
          verifiedCount: 0,
          pendingCount: attachmentsCheck.items.length,
          rejectedCount: 0,
        },
        status: initialStatus,
        reviewerRemarks: '',
        statusHistory: [
          {
            status: initialStatus,
            note: initialStatus === 'Draft' ? 'Draft created.' : 'Application submitted with supporting documents (pending verification).',
            by: user.name,
            at: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };

      const ins = await appsCol.insertOne(appDoc);
      appDoc._id = ins.insertedId;

      if (attachmentsCheck.items.length > 0) {
        await docsCol.insertMany(
          attachmentsCheck.items.map((d) => ({
            ...d,
            applicationId: String(appDoc._id),
            garageId: String(garage._id),
            uploadedBy: user.id,
          }))
        );
      }

      if (initialStatus === 'Submitted') {
        await dispatchNotification({
          eventKey: 'garage_financing.status_changed',
          eventId: `${appDoc._id}:Submitted`,
          userId: user.id,
          phone: user.phone,
          email: user.email,
          data: {
            applicantName: user.name,
            applicationRef,
            requestedAmount: requestedAmount.toLocaleString(),
            status: 'Submitted',
            remarks: 'Your application and attached invoices are queued for verification.',
          },
        });
      }

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'garage_financing.create',
        targetId: appDoc._id,
        targetType: 'garageFinancingApplication',
        details: { applicationRef, financingType, requestedAmount, status: initialStatus },
      });

      return res.status(201).json({ item: appDoc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

module.exports.GARAGE_FINANCING_STATUSES = GARAGE_FINANCING_STATUSES;
