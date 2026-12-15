// api/digital-inspections/export-pdf.js — Member B: GET /api/digital-inspections/export-pdf?inspectionId=... | ?reportId=...
const { getDb, toObjectId } = require('../../lib/db');
const { getSessionUser, writeAuditLog } = require('../../lib/auth');
const {
  computeInspectionSummary,
  compileVehicleHistory,
  generateReferenceCode,
} = require('../../lib/inspection-member-b');
const { generateInspectionPdfBuffer } = require('../../lib/inspection-pdf-member-b');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const db = await getDb();
    const q = req.query || {};
    const session = getSessionUser(req);

    let reportDoc = null;
    let inspection = null;

    if (q.reportId) {
      reportDoc = await db.collection('inspectionReports').findOne({ reportId: String(q.reportId) });
      if (!reportDoc) return res.status(404).json({ error: 'Inspection report not found.' });
      inspection = await db.collection('digitalInspections').findOne({ _id: toObjectId(reportDoc.inspectionId) });
    } else if (q.inspectionId) {
      const insOid = toObjectId(q.inspectionId);
      if (!insOid) return res.status(400).json({ error: 'Valid inspectionId is required.' });
      inspection = await db.collection('digitalInspections').findOne({ _id: insOid });
      if (inspection) {
        reportDoc = await db
          .collection('inspectionReports')
          .findOne({ inspectionId: String(insOid) }, { sort: { generatedAt: -1 } });
      }
    } else {
      return res.status(400).json({ error: 'Provide inspectionId or reportId query parameter.' });
    }

    if (!inspection) return res.status(404).json({ error: 'Inspection record not found.' });

    const vehicle = await db.collection('vehicles').findOne({ _id: toObjectId(inspection.vehicleId) });
    if (!vehicle) return res.status(404).json({ error: 'Associated vehicle not found.' });

    const isAdminOrGarage = session && ['admin', 'garage'].includes(session.role);
    const isOwner = session && vehicle.ownerId === session.id;
    const isPublicAllowed = vehicle.publicPassportEnabled === true && inspection.status === 'submitted';

    if (!isAdminOrGarage && !isOwner && !isPublicAllowed) {
      return res.status(403).json({ error: 'Unauthorized to download this inspection PDF.' });
    }

    const summary = computeInspectionSummary(inspection.responses);
    const history = await compileVehicleHistory(db, vehicle, {
      includeOwnerPii: Boolean(isAdminOrGarage || isOwner),
      excludeInspectionId: inspection._id,
    });

    const reportMeta = {
      reportId: reportDoc?.reportId || generateReferenceCode('MSR'),
      verificationCode: reportDoc?.verificationCode || inspection.referenceCode || generateReferenceCode('MS-INSP'),
      reportVersion: reportDoc?.reportVersion || '1.0',
      generatedAt: reportDoc?.generatedAt || new Date(),
    };

    const pdfBuffer = await generateInspectionPdfBuffer({
      inspection: { ...inspection, summary },
      vehicle: isAdminOrGarage || isOwner
        ? vehicle
        : { ...vehicle, ownerName: 'Redacted' },
      history,
      reportMeta,
    });

    await writeAuditLog({
      actorId: session?.id || 'public',
      actorRole: session?.role || 'public',
      action: 'inspection_report.download_pdf',
      targetId: inspection._id,
      targetType: 'digitalInspection',
      details: { reportId: reportMeta.reportId, vehicleId: String(vehicle._id) },
    });

    const safeFileName = `MotoSheba-Inspection-${reportMeta.reportId.replace(/[^A-Za-z0-9_-]/g, '')}.pdf`;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.setHeader('Content-Length', String(pdfBuffer.length));
    res.end(pdfBuffer);
  } catch (err) {
    console.error('[export-pdf]', err);
    return res.status(500).json({ error: err.message || 'Failed to generate PDF report.' });
  }
};
