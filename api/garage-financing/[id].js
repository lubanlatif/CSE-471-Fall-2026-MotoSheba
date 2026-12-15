// api/garage-financing/[id].js — GET & PATCH (edit draft, upload docs, invoice verification, reviewer status transitions)
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');
const { validateAttachment } = require('../../lib/fileValidation');
const { dispatchNotification } = require('../../lib/notifications/engine');
const { GARAGE_FINANCING_STATUSES } = require('./index');

async function refreshDocSummary(applicationId) {
  const docsCol = await col('financingDocuments');
  const docs = await docsCol.find({ applicationId }).toArray();
  const summary = {
    totalUploaded: docs.length,
    verifiedCount: docs.filter((d) => d.verificationStatus === 'verified').length,
    pendingCount: docs.filter((d) => d.verificationStatus === 'pending_verification').length,
    rejectedCount: docs.filter((d) => d.verificationStatus === 'rejected').length,
  };
  const appsCol = await col('garageFinancingApplications');
  await appsCol.updateOne({ _id: toObjectId(applicationId) }, { $set: { invoiceVerificationSummary: summary } });
  return { docs, summary };
}

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res, ['garage', 'provider', 'admin']);
  if (!user) return;

  const id = toObjectId(req.query && req.query.id);
  if (!id) return res.status(400).json({ error: 'Invalid application ID.' });

  const appsCol = await col('garageFinancingApplications');
  const docsCol = await col('financingDocuments');
  const app = await appsCol.findOne({ _id: id });
  if (!app) return res.status(404).json({ error: 'Financing application not found.' });

  const isReviewer = ['admin', 'provider'].includes(user.role);
  if (!isReviewer && app.applicantId !== user.id) {
    return res.status(403).json({ error: 'You are not authorized to access this financing application.' });
  }

  const appIdStr = String(app._id);

  if (req.method === 'GET') {
    const documents = await docsCol.find({ applicationId: appIdStr }).sort({ uploadedAt: -1 }).toArray();
    return res.status(200).json({ item: app, documents, statuses: GARAGE_FINANCING_STATUSES });
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const action = sanitize(body.action || 'review_status', 40);
      const now = new Date();

      if (action === 'upload_document') {
        if (app.applicantId !== user.id && !isReviewer) {
          return res.status(403).json({ error: 'Not authorized to upload documents.' });
        }
        const check = validateAttachment(body.document);
        if (!check.ok) return res.status(400).json({ error: check.error });

        // Explicitly force pending_verification — applicants can never self-verify
        const docRecord = {
          ...check.normalized,
          verificationStatus: 'pending_verification',
          applicationId: appIdStr,
          garageId: app.garageId,
          uploadedBy: user.id,
        };
        await docsCol.insertOne(docRecord);
        const { docs } = await refreshDocSummary(appIdStr);
        await writeAuditLog({ actorId: user.id, actorRole: user.role, action: 'garage_financing.upload_doc', targetId: id, targetType: 'garageFinancingApplication', details: { fileName: docRecord.fileName } });
        const updated = await appsCol.findOne({ _id: id });
        return res.status(200).json({ item: updated, documents: docs });
      }

      if (action === 'verify_document') {
        if (!isReviewer) {
          return res.status(403).json({ error: 'Only administrators or authorized financing partners can verify uploaded invoices/documents.' });
        }
        const docId = toObjectId(body.documentId);
        if (!docId) return res.status(400).json({ error: 'Valid documentId is required.' });
        const decision = ['verified', 'rejected', 'pending_verification'].includes(body.verificationStatus)
          ? body.verificationStatus
          : null;
        if (!decision) return res.status(400).json({ error: 'verificationStatus must be verified, rejected, or pending_verification.' });

        await docsCol.updateOne(
          { _id: docId, applicationId: appIdStr },
          {
            $set: {
              verificationStatus: decision,
              verifiedBy: user.name,
              verifiedAt: now,
              verifierRemarks: sanitize(body.remarks || '', 300),
            },
          }
        );
        const { docs } = await refreshDocSummary(appIdStr);
        await writeAuditLog({ actorId: user.id, actorRole: user.role, action: `garage_financing.doc.${decision}`, targetId: id, targetType: 'financingDocument', details: { documentId: String(docId) } });
        const updated = await appsCol.findOne({ _id: id });
        return res.status(200).json({ item: updated, documents: docs });
      }

      if (action === 'submit') {
        if (app.applicantId !== user.id && user.role !== 'admin') {
          return res.status(403).json({ error: 'Only the applicant can submit this draft.' });
        }
        if (!['Draft', 'Additional Information Required'].includes(app.status)) {
          return res.status(400).json({ error: 'Only Draft or Additional Information Required applications can be submitted.' });
        }
        await appsCol.updateOne(
          { _id: id },
          {
            $set: { status: 'Submitted', updatedAt: now },
            $push: { statusHistory: { status: 'Submitted', note: sanitize(body.note || 'Submitted for financing review.', 300), by: user.name, at: now } },
          }
        );
        await writeAuditLog({ actorId: user.id, actorRole: user.role, action: 'garage_financing.submit', targetId: id, targetType: 'garageFinancingApplication' });
        const updated = await appsCol.findOne({ _id: id });
        return res.status(200).json({ item: updated });
      }

      if (action === 'review_status') {
        if (!isReviewer) {
          return res.status(403).json({ error: 'Only administrators or authorized financing partners can update application review status.' });
        }
        const nextStatus = sanitize(body.status, 50);
        if (!GARAGE_FINANCING_STATUSES.includes(nextStatus)) {
          return res.status(400).json({ error: `Invalid status. Allowed: ${GARAGE_FINANCING_STATUSES.join(', ')}` });
        }
        const remarks = sanitize(body.remarks || '', 500);
        await appsCol.updateOne(
          { _id: id },
          {
            $set: { status: nextStatus, reviewerRemarks: remarks, reviewedBy: user.name, updatedAt: now },
            $push: { statusHistory: { status: nextStatus, note: remarks || `Status changed to ${nextStatus}`, by: user.name, at: now } },
          }
        );

        await dispatchNotification({
          eventKey: 'garage_financing.status_changed',
          eventId: `${appIdStr}:${nextStatus}:${now.getTime()}`,
          userId: app.applicantId,
          email: app.applicantEmail,
          data: {
            applicantName: app.applicantName,
            applicationRef: app.applicationRef,
            requestedAmount: Number(app.requestedAmount || 0).toLocaleString(),
            status: nextStatus,
            remarks: remarks || 'Review updated.',
          },
        });

        await writeAuditLog({
          actorId: user.id,
          actorRole: user.role,
          action: `garage_financing.status.${nextStatus}`,
          targetId: id,
          targetType: 'garageFinancingApplication',
          details: { from: app.status, to: nextStatus, remarks },
        });

        const updated = await appsCol.findOne({ _id: id });
        return res.status(200).json({ item: updated });
      }

      return res.status(400).json({ error: 'Unknown action.' });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
