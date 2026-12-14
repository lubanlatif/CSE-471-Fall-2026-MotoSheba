// api/insurance/claims.js — GET (paginated), POST (FNOL + claim ref), PATCH (7-stage lifecycle + audit + notifications)
const crypto = require('crypto');
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');
const { validateAttachmentList, validateAttachment } = require('../../lib/fileValidation');
const { dispatchNotification } = require('../../lib/notifications/engine');

const CLAIM_STAGES = [
  'Submitted',
  'Initial Review',
  'Documents Required',
  'Under Assessment',
  'Approved',
  'Rejected',
  'Settlement Processing',
  'Closed',
];

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const claimsCol = await col('insuranceClaims');
  const vehiclesCol = await col('vehicles');
  const userPolCol = await col('userInsurancePolicies');
  const isReviewer = ['admin', 'provider'].includes(user.role);

  if (req.method === 'GET') {
    const q = req.query || {};
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const filter = isReviewer ? {} : { customerId: user.id };
    if (q.status && CLAIM_STAGES.includes(q.status)) filter.status = q.status;

    const [items, total] = await Promise.all([
      claimsCol.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      claimsCol.countDocuments(filter),
    ]);

    return res.status(200).json({
      stages: CLAIM_STAGES,
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  }

  // POST: Initiate First Notice of Loss (FNOL)
  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      let vehicle = null;
      if (body.vehicleId && toObjectId(body.vehicleId)) {
        vehicle = await vehiclesCol.findOne({ _id: toObjectId(body.vehicleId), ownerId: user.id });
      }
      let policy = null;
      if (body.policyNumber) {
        policy = await userPolCol.findOne({ policyNumber: sanitize(body.policyNumber, 60) });
      }

      const policyNumber = sanitize(body.policyNumber || policy?.policyNumber || '', 60);
      const incidentDate = sanitize(body.incidentDate, 30);
      const incidentLocation = sanitize(body.incidentLocation, 200);
      const incidentDescription = sanitize(body.incidentDescription, 1500);
      if (!policyNumber || !incidentDate || !incidentDescription) {
        return res.status(400).json({ error: 'Policy number, incident date, and incident description are required for FNOL.' });
      }

      const attachmentsCheck = validateAttachmentList(body.documents || [], 10);
      if (!attachmentsCheck.ok) return res.status(400).json({ error: attachmentsCheck.error });

      const now = new Date();
      const claimNumber = `CLM-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const doc = {
        claimNumber,
        customerId: user.id,
        customerName: user.name,
        customerEmail: user.email,
        customerPhone: sanitize(body.phone || user.phone || '', 30),
        policyNumber,
        providerName: policy?.providerName || sanitize(body.providerName || 'Green Shield Motor Insurance', 120),
        vehicleId: vehicle ? String(vehicle._id) : (policy?.vehicleId || null),
        vehicleLabel: sanitize(body.vehicleLabel || (vehicle ? `${vehicle.year} ${vehicle.make} ${vehicle.model} (${vehicle.registrationNumber || ''})` : policy?.vehicleLabel || ''), 160),
        incidentType: sanitize(body.incidentType || 'Collision', 60),
        incidentDate,
        incidentLocation,
        incidentDescription,
        policeGdNumber: sanitize(body.policeGdNumber || '', 80),
        estimatedDamageBdt: Math.round(clampNumber(body.estimatedDamageBdt, 0, 100000000, 0)),
        approvedSettlementBdt: null,
        documents: attachmentsCheck.items,
        status: 'Submitted',
        reviewerRemarks: '',
        statusHistory: [
          { status: 'Submitted', note: `FNOL initiated (Ref: ${claimNumber}).`, by: user.name, at: now },
        ],
        createdAt: now,
        updatedAt: now,
      };

      const ins = await claimsCol.insertOne(doc);
      doc._id = ins.insertedId;

      await dispatchNotification({
        eventKey: 'insurance.claim_status_changed',
        eventId: `${claimNumber}:Submitted`,
        userId: user.id,
        phone: doc.customerPhone,
        email: doc.customerEmail,
        data: {
          customerName: user.name,
          claimNumber,
          status: 'Submitted',
          remarks: 'Your First Notice of Loss (FNOL) has been registered and queued for initial review.',
        },
      });

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'insurance_claim.fnol',
        targetId: doc._id,
        targetType: 'insuranceClaim',
        details: { claimNumber, policyNumber, estimatedDamageBdt: doc.estimatedDamageBdt },
      });

      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  // PATCH: Upload supporting photos/docs OR Insurance Admin/Partner updates status & settlement
  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const id = toObjectId(body.id || body.claimId);
      if (!id) return res.status(400).json({ error: 'Valid claimId is required.' });

      const claim = await claimsCol.findOne({ _id: id });
      if (!claim) return res.status(404).json({ error: 'Insurance claim not found.' });

      if (!isReviewer && claim.customerId !== user.id) {
        return res.status(403).json({ error: 'You are not authorized to access this insurance claim.' });
      }

      const action = sanitize(body.action || 'update_status', 40);
      const now = new Date();

      if (action === 'upload_document') {
        const check = validateAttachment(body.document);
        if (!check.ok) return res.status(400).json({ error: check.error });
        await claimsCol.updateOne(
          { _id: id },
          {
            $push: { documents: check.normalized },
            $set: { updatedAt: now },
          }
        );
        await writeAuditLog({ actorId: user.id, actorRole: user.role, action: 'insurance_claim.upload_doc', targetId: id, targetType: 'insuranceClaim', details: { fileName: check.normalized.fileName } });
        const updated = await claimsCol.findOne({ _id: id });
        return res.status(200).json({ item: updated });
      }

      if (action === 'update_status') {
        if (!isReviewer) {
          return res.status(403).json({ error: 'Only insurance administrators or partners can update claim review status.' });
        }
        const nextStatus = sanitize(body.status, 40);
        if (!CLAIM_STAGES.includes(nextStatus)) {
          return res.status(400).json({ error: `Invalid claim status. Allowed: ${CLAIM_STAGES.join(', ')}` });
        }
        const remarks = sanitize(body.remarks || '', 600);
        const setFields = { status: nextStatus, reviewerRemarks: remarks, updatedAt: now };
        if (body.approvedSettlementBdt !== undefined && body.approvedSettlementBdt !== '') {
          setFields.approvedSettlementBdt = Math.round(clampNumber(body.approvedSettlementBdt, 0, 100000000, 0));
        }

        await claimsCol.updateOne(
          { _id: id },
          {
            $set: setFields,
            $push: { statusHistory: { status: nextStatus, note: remarks || `Moved to ${nextStatus}`, by: user.name, at: now } },
          }
        );

        await dispatchNotification({
          eventKey: 'insurance.claim_status_changed',
          eventId: `${claim.claimNumber}:${nextStatus}:${now.getTime()}`,
          userId: claim.customerId,
          phone: claim.customerPhone,
          email: claim.customerEmail,
          data: {
            customerName: claim.customerName,
            claimNumber: claim.claimNumber,
            status: nextStatus,
            remarks: remarks || 'Claim status updated.',
          },
        });

        await writeAuditLog({
          actorId: user.id,
          actorRole: user.role,
          action: `insurance_claim.status.${nextStatus}`,
          targetId: id,
          targetType: 'insuranceClaim',
          details: { claimNumber: claim.claimNumber, from: claim.status, to: nextStatus, approvedSettlementBdt: setFields.approvedSettlementBdt },
        });

        const updated = await claimsCol.findOne({ _id: id });
        return res.status(200).json({ item: updated });
      }

      return res.status(400).json({ error: 'Unknown action.' });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

module.exports.CLAIM_STAGES = CLAIM_STAGES;
