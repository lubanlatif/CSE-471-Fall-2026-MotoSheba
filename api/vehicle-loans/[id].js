// api/vehicle-loans/[id].js — GET (with Lender Handoff Summary) & PATCH (ownership verification, document verification, lender review)
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');
const { validateAttachment } = require('../../lib/fileValidation');
const { dispatchNotification } = require('../../lib/notifications/engine');
const { VEHICLE_LOAN_STATUSES } = require('./index');

function buildLenderHandoffSummary(loan, verification) {
  const verifiedVal = verification?.independentValuationBdt || loan.verifiedVehicleInfo?.independentValuationBdt || null;
  const ltvPct = verifiedVal && verifiedVal > 0 ? Number(((loan.requestedAmount / verifiedVal) * 100).toFixed(1)) : null;
  return {
    applicationRef: loan.applicationRef,
    status: loan.status,
    applicant: { name: loan.ownerName, email: loan.ownerEmail, phone: loan.ownerPhone },
    requestedFinancing: { amountBdt: loan.requestedAmount, tenureMonths: loan.tenureMonths, purpose: loan.loanPurpose },
    applicantSubmittedVehicle: loan.submittedVehicleInfo,
    independentVerification: {
      ownershipVerified: Boolean(verification?.status === 'verified'),
      brtaRegistryChecked: Boolean(verification?.brtaRegistryChecked),
      nidMatched: Boolean(verification?.nidMatched),
      encumbranceVerifiedClear: Boolean(verification?.encumbranceVerifiedClear),
      independentValuationBdt: verifiedVal,
      computedLtvOnVerifiedValuationPct: ltvPct,
      verifiedBy: verification?.verifiedBy || null,
      verifiedAt: verification?.verifiedAt || null,
    },
    encumbranceFlags: loan.encumbranceChecklist,
    documentsCount: (loan.documents || []).length,
    verifiedDocumentsCount: (loan.documents || []).filter((d) => d.verificationStatus === 'verified').length,
  };
}

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = toObjectId(req.query && req.query.id);
  if (!id) return res.status(400).json({ error: 'Invalid vehicle loan ID.' });

  const loansCol = await col('vehicleLoanApplications');
  const verificationsCol = await col('vehicleOwnershipVerifications');
  const loan = await loansCol.findOne({ _id: id });
  if (!loan) return res.status(404).json({ error: 'Vehicle loan application not found.' });

  const isReviewer = ['admin', 'provider'].includes(user.role);
  if (!isReviewer && loan.ownerId !== user.id) {
    return res.status(403).json({ error: 'You are not authorized to access this vehicle loan application.' });
  }

  const loanIdStr = String(loan._id);
  const verification = await verificationsCol.findOne({ loanApplicationId: loanIdStr });

  if (req.method === 'GET') {
    return res.status(200).json({
      item: loan,
      ownershipVerification: verification,
      lenderHandoffSummary: buildLenderHandoffSummary(loan, verification),
      statuses: VEHICLE_LOAN_STATUSES,
    });
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const action = sanitize(body.action || 'review_status', 40);
      const now = new Date();

      if (action === 'upload_document') {
        if (loan.ownerId !== user.id && !isReviewer) {
          return res.status(403).json({ error: 'Not authorized to upload documents.' });
        }
        const check = validateAttachment(body.document);
        if (!check.ok) return res.status(400).json({ error: check.error });
        await loansCol.updateOne(
          { _id: id },
          {
            $push: { documents: { ...check.normalized, verificationStatus: 'pending_verification' } },
            $set: { updatedAt: now },
          }
        );
        const updated = await loansCol.findOne({ _id: id });
        return res.status(200).json({ item: updated });
      }

      if (action === 'submit') {
        if (loan.ownerId !== user.id && user.role !== 'admin') {
          return res.status(403).json({ error: 'Only the applicant can submit this loan draft.' });
        }
        await loansCol.updateOne(
          { _id: id },
          {
            $set: { status: 'Submitted', updatedAt: now },
            $push: { statusHistory: { status: 'Submitted', note: 'Submitted for ownership & document verification.', by: user.name, at: now } },
          }
        );
        const updated = await loansCol.findOne({ _id: id });
        return res.status(200).json({ item: updated });
      }

      if (action === 'verify_ownership') {
        if (!isReviewer) {
          return res.status(403).json({ error: 'Only administrators or authorized lenders can perform independent ownership verification.' });
        }
        const brtaRegistryChecked = Boolean(body.brtaRegistryChecked);
        const nidMatched = Boolean(body.nidMatched);
        const encumbranceVerifiedClear = Boolean(body.encumbranceVerifiedClear);
        const independentValuationBdt = body.independentValuationBdt
          ? Math.round(clampNumber(body.independentValuationBdt, 50000, 200000000, 0))
          : null;
        const verStatus = brtaRegistryChecked && nidMatched && encumbranceVerifiedClear ? 'verified' : (body.status === 'failed' ? 'failed' : 'in_progress');
        const verifierNotes = sanitize(body.verifierNotes || '', 500);

        await verificationsCol.updateOne(
          { loanApplicationId: loanIdStr },
          {
            $set: {
              status: verStatus,
              brtaRegistryChecked,
              nidMatched,
              encumbranceVerifiedClear,
              independentValuationBdt,
              verifierNotes,
              verifiedBy: user.name,
              verifiedAt: now,
              updatedAt: now,
            },
          },
          { upsert: true }
        );

        await loansCol.updateOne(
          { _id: id },
          {
            $set: {
              verifiedVehicleInfo: {
                ownershipVerified: verStatus === 'verified',
                brtaMatchStatus: verStatus,
                independentValuationBdt,
                valuationSource: sanitize(body.valuationSource || 'Independent Partner Inspection', 120),
                encumbranceCleared: encumbranceVerifiedClear,
                verifiedBy: user.name,
                verifiedAt: now,
              },
              updatedAt: now,
            },
            $push: {
              statusHistory: {
                status: loan.status,
                note: `Ownership verification updated (${verStatus})${independentValuationBdt ? ` · Verified Valuation: ৳${independentValuationBdt.toLocaleString()}` : ''}`,
                by: user.name,
                at: now,
              },
            },
          }
        );

        await writeAuditLog({
          actorId: user.id,
          actorRole: user.role,
          action: 'vehicle_loan.verify_ownership',
          targetId: id,
          targetType: 'vehicleLoanApplication',
          details: { verStatus, independentValuationBdt, encumbranceVerifiedClear },
        });

        const updatedLoan = await loansCol.findOne({ _id: id });
        const updatedVer = await verificationsCol.findOne({ loanApplicationId: loanIdStr });
        return res.status(200).json({
          item: updatedLoan,
          ownershipVerification: updatedVer,
          lenderHandoffSummary: buildLenderHandoffSummary(updatedLoan, updatedVer),
        });
      }

      if (action === 'review_status') {
        if (!isReviewer) {
          return res.status(403).json({ error: 'Only administrators or authorized lenders can update loan status.' });
        }
        const nextStatus = sanitize(body.status, 50);
        if (!VEHICLE_LOAN_STATUSES.includes(nextStatus)) {
          return res.status(400).json({ error: `Invalid status. Allowed: ${VEHICLE_LOAN_STATUSES.join(', ')}` });
        }
        if (nextStatus === 'Approved' && !loan.verifiedVehicleInfo?.ownershipVerified) {
          return res.status(409).json({ error: 'Cannot approve loan before independent vehicle ownership verification is completed.' });
        }
        const remarks = sanitize(body.remarks || '', 500);
        await loansCol.updateOne(
          { _id: id },
          {
            $set: { status: nextStatus, reviewerRemarks: remarks, updatedAt: now },
            $push: { statusHistory: { status: nextStatus, note: remarks || `Moved to ${nextStatus}`, by: user.name, at: now } },
          }
        );

        const sv = loan.submittedVehicleInfo || {};
        await dispatchNotification({
          eventKey: 'vehicle_loan.status_changed',
          eventId: `${loanIdStr}:${nextStatus}:${now.getTime()}`,
          userId: loan.ownerId,
          phone: loan.ownerPhone,
          email: loan.ownerEmail,
          data: {
            applicantName: loan.ownerName,
            applicationRef: loan.applicationRef,
            vehicleLabel: `${sv.year || ''} ${sv.make || ''} ${sv.model || ''} (${sv.registrationNumber || ''})`.trim(),
            status: nextStatus,
            remarks: remarks || 'Status updated.',
          },
        });

        await writeAuditLog({
          actorId: user.id,
          actorRole: user.role,
          action: `vehicle_loan.status.${nextStatus}`,
          targetId: id,
          targetType: 'vehicleLoanApplication',
          details: { from: loan.status, to: nextStatus, remarks },
        });

        const updated = await loansCol.findOne({ _id: id });
        return res.status(200).json({ item: updated, lenderHandoffSummary: buildLenderHandoffSummary(updated, verification) });
      }

      return res.status(400).json({ error: 'Unknown action.' });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
