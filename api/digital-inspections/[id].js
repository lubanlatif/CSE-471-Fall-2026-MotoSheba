// api/digital-inspections/[id].js — Member B: GET & PATCH /api/digital-inspections/:id
const { getDb, col, toObjectId } = require('../../lib/db');
const { requireAuth, getSessionUser, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');
const {
  mergeResponses,
  computeInspectionSummary,
  compileVehicleHistory,
  validateImageRef,
} = require('../../lib/inspection-member-b');

module.exports = async function handler(req, res) {
  const oid = toObjectId(req.query && req.query.id);
  if (!oid) return res.status(400).json({ error: 'Invalid inspection ID.' });

  const db = await getDb();
  const inspections = db.collection('digitalInspections');
  const vehicles = db.collection('vehicles');

  const inspection = await inspections.findOne({ _id: oid });
  if (!inspection) return res.status(404).json({ error: 'Inspection record not found.' });

  const vehicleOid = toObjectId(inspection.vehicleId);
  const vehicle = vehicleOid ? await vehicles.findOne({ _id: vehicleOid }) : null;
  if (!vehicle) return res.status(404).json({ error: 'Associated vehicle record not found.' });

  if (req.method === 'GET') {
    const session = getSessionUser(req);
    const isAdminOrGarage = session && ['admin', 'garage'].includes(session.role);
    const isOwner = session && vehicle.ownerId === session.id;
    const isPublicAllowed = vehicle.publicPassportEnabled === true && inspection.status === 'submitted';

    if (!isAdminOrGarage && !isOwner && !isPublicAllowed) {
      return res.status(403).json({ error: 'You do not have permission to view this inspection report.' });
    }

    const summary = computeInspectionSummary(inspection.responses);
    const history = await compileVehicleHistory(db, vehicle, {
      includeOwnerPii: Boolean(isAdminOrGarage || isOwner),
      excludeInspectionId: oid,
    });

    const reports = await db
      .collection('inspectionReports')
      .find({ inspectionId: String(oid) })
      .sort({ generatedAt: -1 })
      .limit(10)
      .toArray();

    const safeVehicle = isAdminOrGarage || isOwner
      ? vehicle
      : {
          _id: vehicle._id,
          make: vehicle.make,
          model: vehicle.model,
          year: vehicle.year,
          mileageKm: vehicle.mileageKm,
          registrationNumber: vehicle.registrationNumber || 'Not Disclosed',
          chassisNo: vehicle.chassisNo || '—',
          brtaExpiries: vehicle.brtaExpiries || {},
          publicPassportEnabled: true,
        };

    return res.status(200).json({
      inspection: { ...inspection, summary },
      vehicle: safeVehicle,
      history,
      reports,
    });
  }

  if (req.method === 'PATCH') {
    const actor = await requireAuth(req, res, ['garage', 'admin']);
    if (!actor) return;

    // Prevent unauthorized modification of submitted reports
    if (inspection.status === 'submitted') {
      return res.status(409).json({
        error: 'Submitted inspection reports are locked and cannot be modified. Create a new inspection instead.',
      });
    }

    if (actor.role !== 'admin' && inspection.inspectorId !== actor.id) {
      return res.status(403).json({ error: 'Only the assigned inspector or an administrator can update this draft.' });
    }

    try {
      const body = await readJsonBody(req);
      const updates = { updatedAt: new Date() };

      if (body.mileageKm !== undefined) {
        updates.mileageKm = Math.round(clampNumber(body.mileageKm, 0, 2000000, inspection.mileageKm || 0));
      }
      if (body.notes !== undefined) {
        updates.notes = sanitize(body.notes, 2000);
      }
      if (body.inspectionDate) {
        const dt = new Date(body.inspectionDate);
        if (!Number.isNaN(dt.getTime())) updates.inspectionDate = dt;
      }
      if (Array.isArray(body.supportingImages)) {
        const validated = [];
        for (const img of body.supportingImages.slice(0, 6)) {
          const check = validateImageRef(img);
          if (!check.valid) return res.status(400).json({ error: check.error });
          if (check.value) validated.push(check.value);
        }
        updates.supportingImages = validated;
        if (!inspection.vehicleImageUrl && validated[0]) {
          updates.vehicleImageUrl = validated[0];
        }
      }
      if (body.vehicleImageUrl !== undefined) {
        const check = validateImageRef(body.vehicleImageUrl);
        if (!check.valid) return res.status(400).json({ error: check.error });
        updates.vehicleImageUrl = check.value;
      }

      const { responses, errors } = mergeResponses(inspection.responses, body.responses);
      if (errors.length > 0) return res.status(400).json({ error: errors[0], validationErrors: errors });

      const summary = computeInspectionSummary(responses);
      updates.responses = responses;
      updates.summary = summary;

      let action = 'digital_inspection.save_draft';
      if (body.submit === true || body.status === 'submitted') {
        updates.status = 'submitted';
        updates.submittedAt = new Date();
        action = 'digital_inspection.submit';
      }

      await inspections.updateOne({ _id: oid }, { $set: updates });

      if (updates.mileageKm && updates.mileageKm > Number(vehicle.mileageKm || 0)) {
        await vehicles.updateOne({ _id: vehicleOid }, { $set: { mileageKm: updates.mileageKm, updatedAt: new Date() } });
      }

      await writeAuditLog({
        actorId: actor.id,
        actorRole: actor.role,
        action,
        targetId: oid,
        targetType: 'digitalInspection',
        details: {
          vehicleId: inspection.vehicleId,
          status: updates.status || inspection.status,
          completionPercentage: summary.completionPercentage,
          majorIssues: summary.majorIssues,
        },
      });

      const updated = await inspections.findOne({ _id: oid });
      return res.status(200).json({ ok: true, item: updated });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
