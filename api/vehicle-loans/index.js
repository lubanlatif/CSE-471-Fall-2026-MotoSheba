// api/vehicle-loans/index.js — GET (paginated) & POST /api/vehicle-loans (Vehicle-Backed Loan Origination Protocol)
const crypto = require('crypto');
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');
const { validateAttachmentList } = require('../../lib/fileValidation');
const { dispatchNotification } = require('../../lib/notifications/engine');

const VEHICLE_LOAN_STATUSES = [
  'Draft',
  'Submitted',
  'Ownership Verification',
  'Document Verification',
  'Lender Review',
  'Approved',
  'Rejected',
  'Completed',
];

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const loansCol = await col('vehicleLoanApplications');
  const verificationsCol = await col('vehicleOwnershipVerifications');
  const vehiclesCol = await col('vehicles');

  if (req.method === 'GET') {
    const q = req.query || {};
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const isLenderOrAdmin = ['admin', 'provider'].includes(user.role);
    const filter = isLenderOrAdmin ? {} : { ownerId: user.id };
    if (q.status && VEHICLE_LOAN_STATUSES.includes(q.status)) filter.status = q.status;

    const [items, total] = await Promise.all([
      loansCol.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      loansCol.countDocuments(filter),
    ]);

    return res.status(200).json({
      statuses: VEHICLE_LOAN_STATUSES,
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  }

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      let vehicle = null;
      if (body.vehicleId && toObjectId(body.vehicleId)) {
        vehicle = await vehiclesCol.findOne({ _id: toObjectId(body.vehicleId), ownerId: user.id });
        if (!vehicle) return res.status(404).json({ error: 'Selected vehicle not found in your registered vehicles.' });
      }

      const registrationNumber = sanitize(body.registrationNumber || vehicle?.registrationNumber || '', 60).toUpperCase();
      const chassisNo = sanitize(body.chassisNo || vehicle?.chassisNo || '', 60).toUpperCase();
      const make = sanitize(body.make || vehicle?.make || '', 60);
      const model = sanitize(body.model || vehicle?.model || '', 60);
      const year = Math.round(clampNumber(body.year ?? vehicle?.year, 1990, 2027, 2020));
      const requestedAmount = Math.round(clampNumber(body.requestedAmount, 50000, 100000000, 0));

      if (!registrationNumber || !requestedAmount) {
        return res.status(400).json({ error: 'Vehicle registration number and requested financing amount (min ৳50,000) are required.' });
      }

      const attachmentsCheck = validateAttachmentList(body.documents || [], 10);
      if (!attachmentsCheck.ok) {
        return res.status(400).json({ error: attachmentsCheck.error });
      }

      const enc = body.encumbranceChecklist || {};
      const encumbranceChecklist = {
        hasExistingBankLoan: Boolean(enc.hasExistingBankLoan),
        hasHypothecationOnBrta: Boolean(enc.hasHypothecationOnBrta),
        hasPendingLegalDispute: Boolean(enc.hasPendingLegalDispute),
        hasUnpaidTaxOrFitnessDues: Boolean(enc.hasUnpaidTaxOrFitnessDues),
        coOwnerConsentRequired: Boolean(enc.coOwnerConsentRequired),
        applicantDeclarationConfirmed: Boolean(enc.applicantDeclarationConfirmed),
        declarationNote: sanitize(enc.declarationNote || '', 400),
      };

      const initialStatus = body.saveAsDraft ? 'Draft' : 'Submitted';
      const now = new Date();
      const applicationRef = `VLOAN-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const loanDoc = {
        applicationRef,
        ownerId: user.id,
        ownerName: user.name,
        ownerEmail: user.email,
        ownerPhone: sanitize(body.phone || user.phone || '', 30),
        vehicleId: vehicle ? String(vehicle._id) : null,
        // Clearly separate APPLICANT-SUBMITTED data from INDEPENDENTLY VERIFIED data
        submittedVehicleInfo: {
          registrationNumber,
          chassisNo,
          make,
          model,
          year,
          declaredOwnerName: sanitize(body.declaredOwnerName || user.name, 100),
          declaredNidNumber: sanitize(body.declaredNidNumber || '', 40),
          declaredEstimatedValueBdt: Math.round(clampNumber(body.declaredEstimatedValueBdt, 0, 200000000, 0)),
          provenance: 'applicant_submitted_unverified',
        },
        verifiedVehicleInfo: {
          ownershipVerified: false,
          brtaMatchStatus: 'pending',
          independentValuationBdt: null,
          valuationSource: null,
          encumbranceCleared: false,
          verifiedBy: null,
          verifiedAt: null,
        },
        requestedAmount,
        tenureMonths: Math.round(clampNumber(body.tenureMonths, 6, 84, 36)),
        loanPurpose: sanitize(body.loanPurpose || 'Personal / Business Liquidity', 300),
        encumbranceChecklist,
        documents: attachmentsCheck.items,
        assignedLenderName: sanitize(body.lenderName || 'Delta Auto Finance (Simulated)', 120),
        status: initialStatus,
        reviewerRemarks: '',
        statusHistory: [
          {
            status: initialStatus,
            note: initialStatus === 'Draft' ? 'Loan draft saved.' : 'Vehicle-backed loan application submitted (ownership & valuation pending independent verification).',
            by: user.name,
            at: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };

      const ins = await loansCol.insertOne(loanDoc);
      loanDoc._id = ins.insertedId;

      await verificationsCol.insertOne({
        loanApplicationId: String(loanDoc._id),
        vehicleId: loanDoc.vehicleId,
        registrationNumber,
        chassisNo,
        status: 'pending',
        brtaRegistryChecked: false,
        nidMatched: false,
        encumbranceVerifiedClear: false,
        independentValuationBdt: null,
        verifierNotes: '',
        verifiedBy: null,
        verifiedAt: null,
        createdAt: now,
        updatedAt: now,
      });

      if (initialStatus === 'Submitted') {
        await dispatchNotification({
          eventKey: 'vehicle_loan.status_changed',
          eventId: `${loanDoc._id}:Submitted`,
          userId: user.id,
          phone: loanDoc.ownerPhone,
          email: loanDoc.ownerEmail,
          data: {
            applicantName: user.name,
            applicationRef,
            vehicleLabel: `${year} ${make} ${model} (${registrationNumber})`,
            status: 'Submitted',
            remarks: 'Queued for independent ownership and encumbrance verification.',
          },
        });
      }

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'vehicle_loan.create',
        targetId: loanDoc._id,
        targetType: 'vehicleLoanApplication',
        details: { applicationRef, registrationNumber, requestedAmount, status: initialStatus },
      });

      return res.status(201).json({ item: loanDoc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

module.exports.VEHICLE_LOAN_STATUSES = VEHICLE_LOAN_STATUSES;
