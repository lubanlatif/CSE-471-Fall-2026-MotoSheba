// api/digital-inspections/reports.js — Member B: GET (list or compare) & POST (generate versioned report snapshot)
const { getDb, col, toObjectId } = require('../../lib/db');
const { requireAuth, getSessionUser, writeAuditLog } = require('../../lib/auth');
const { readJsonBody } = require('../../lib/validate');
const {
  computeInspectionSummary,
  compileVehicleHistory,
  compareInspections,
  generateReferenceCode,
} = require('../../lib/inspection-member-b');

module.exports = async function handler(req, res) {
  const db = await getDb();
  const reports = db.collection('inspectionReports');
  const inspections = db.collection('digitalInspections');
  const vehicles = db.collection('vehicles');

  if (req.method === 'GET') {
    const q = req.query || {};
    const session = getSessionUser(req);

    // Side-by-side comparison of 2 historical inspections: ?compareIds=id1,id2
    if (q.compareIds) {
      const ids = String(q.compareIds).split(',').map((s) => s.trim()).filter(Boolean);
      if (ids.length !== 2) {
        return res.status(400).json({ error: 'Provide exactly two inspection IDs separated by a comma.' });
      }
      const oid1 = toObjectId(ids[0]);
      const oid2 = toObjectId(ids[1]);
      if (!oid1 || !oid2) return res.status(400).json({ error: 'Invalid inspection IDs.' });

      const [ins1, ins2] = await Promise.all([
        inspections.findOne({ _id: oid1 }),
        inspections.findOne({ _id: oid2 }),
      ]);
      if (!ins1 || !ins2) return res.status(404).json({ error: 'One or both inspection records were not found.' });

      // Access check on both vehicles
      for (const ins of [ins1, ins2]) {
        const v = await vehicles.findOne({ _id: toObjectId(ins.vehicleId) });
        const allowed =
          (session && (['admin', 'garage'].includes(session.role) || v?.ownerId === session.id)) ||
          (v?.publicPassportEnabled === true && ins.status === 'submitted');
        if (!allowed) return res.status(403).json({ error: 'Unauthorized to compare one or more inspection records.' });
      }

      const [older, newer] =
        new Date(ins1.inspectionDate) <= new Date(ins2.inspectionDate) ? [ins1, ins2] : [ins2, ins1];
      return res.status(200).json({ comparison: compareInspections(older, newer) });
    }

    const filter = {};
    if (q.vehicleId) {
      filter.vehicleId = String(q.vehicleId);
      const v = await vehicles.findOne({ _id: toObjectId(q.vehicleId) });
      if (!v) return res.status(404).json({ error: 'Vehicle not found.' });
      const allowed =
        (session && (['admin', 'garage'].includes(session.role) || v.ownerId === session.id)) ||
        v.publicPassportEnabled === true;
      if (!allowed) return res.status(403).json({ error: 'Unauthorized to view reports for this vehicle.' });
    } else if (q.inspectionId) {
      filter.inspectionId = String(q.inspectionId);
    } else {
      if (!session) return res.status(401).json({ error: 'Authentication required.' });
      if (!['admin', 'garage'].includes(session.role)) {
        const owned = await vehicles.find({ ownerId: session.id }, { projection: { _id: 1 } }).toArray();
        filter.vehicleId = { $in: owned.map((v) => String(v._id)) };
      }
    }

    const items = await reports.find(filter).sort({ generatedAt: -1 }).limit(50).toArray();
    return res.status(200).json({ items });
  }

  if (req.method === 'POST') {
    const actor = await requireAuth(req, res);
    if (!actor) return;

    try {
      const body = await readJsonBody(req);
      const insOid = toObjectId(body.inspectionId);
      if (!insOid) return res.status(400).json({ error: 'Valid inspectionId is required.' });

      const inspection = await inspections.findOne({ _id: insOid });
      if (!inspection) return res.status(404).json({ error: 'Inspection record not found.' });

      const vehicle = await vehicles.findOne({ _id: toObjectId(inspection.vehicleId) });
      if (!vehicle) return res.status(404).json({ error: 'Vehicle not found.' });

      const canGenerate =
        ['admin', 'garage'].includes(actor.role) ||
        vehicle.ownerId === actor.id ||
        (vehicle.publicPassportEnabled === true && inspection.status === 'submitted');
      if (!canGenerate) {
        return res.status(403).json({ error: 'You do not have permission to generate a report for this inspection.' });
      }

      const existingCount = await reports.countDocuments({ inspectionId: String(insOid) });
      const reportVersion = `${existingCount + 1}.0`;
      const reportId = generateReferenceCode('MSR');
      const verificationCode = inspection.referenceCode || generateReferenceCode('MS-INSP');
      const summary = computeInspectionSummary(inspection.responses);
      const history = await compileVehicleHistory(db, vehicle, {
        includeOwnerPii: ['admin', 'garage'].includes(actor.role) || vehicle.ownerId === actor.id,
        excludeInspectionId: insOid,
      });

      const now = new Date();
      const doc = {
        reportId,
        verificationCode,
        reportVersion,
        inspectionId: String(insOid),
        vehicleId: String(vehicle._id),
        vehicleLabel: inspection.vehicleLabel,
        inspectionStatus: inspection.status,
        generatedBy: actor.id,
        generatedByName: actor.name,
        generatedByRole: actor.role,
        generatedAt: now,
        summary,
        historySnapshot: {
          serviceRecordCount: history.garageServiceHistory.length,
          previousInspectionCount: history.previousInspections.length,
          documentMilestoneCount: history.documentVerificationMilestones.length,
          dataSources: history.dataSources,
        },
      };

      const resInsert = await reports.insertOne(doc);
      doc._id = resInsert.insertedId;

      await writeAuditLog({
        actorId: actor.id,
        actorRole: actor.role,
        action: 'inspection_report.generate',
        targetId: resInsert.insertedId,
        targetType: 'inspectionReport',
        details: { reportId, inspectionId: String(insOid), vehicleId: String(vehicle._id), reportVersion },
      });

      return res.status(201).json({
        report: doc,
        downloadUrl: `/api/digital-inspections/export-pdf?reportId=${encodeURIComponent(reportId)}`,
      });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
