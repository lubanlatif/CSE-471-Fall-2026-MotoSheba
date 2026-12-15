// api/digital-inspections/index.js — Member B: GET & POST /api/digital-inspections
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, getSessionUser, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');
const {
  INSPECTION_TEMPLATE_150,
  createInitialResponses,
  mergeResponses,
  computeInspectionSummary,
  generateReferenceCode,
  validateImageRef,
} = require('../../lib/inspection-member-b');

module.exports = async function handler(req, res) {
  const inspections = await col('digitalInspections');
  const vehicles = await col('vehicles');

  if (req.method === 'GET') {
    const session = getSessionUser(req);
    const q = req.query || {};
    const filter = {};

    if (q.vehicleId) {
      filter.vehicleId = String(q.vehicleId);
      const oid = toObjectId(q.vehicleId);
      const vehicle = oid ? await vehicles.findOne({ _id: oid }) : null;
      if (!vehicle) return res.status(404).json({ error: 'Vehicle not found.' });

      const isAuthorized =
        session && (['admin', 'garage'].includes(session.role) || vehicle.ownerId === session.id);
      if (!isAuthorized && !vehicle.publicPassportEnabled) {
        return res.status(403).json({ error: 'Access restricted. Vehicle inspection records are private.' });
      }
      if (!isAuthorized) {
        // Public viewers only see submitted inspections
        filter.status = 'submitted';
      }
    } else {
      if (!session) {
        return res.status(401).json({ error: 'Authentication required to list inspections.' });
      }
      if (session.role === 'admin') {
        // Admin can see all inspections
      } else if (session.role === 'garage') {
        if (q.mine === 'true') filter.inspectorId = session.id;
      } else {
        // Regular users see inspections for their own vehicles
        const ownedVehicles = await vehicles.find({ ownerId: session.id }, { projection: { _id: 1 } }).toArray();
        const ownedIds = ownedVehicles.map((v) => String(v._id));
        filter.vehicleId = { $in: ownedIds };
      }
    }

    if (q.status && ['draft', 'submitted'].includes(q.status)) {
      filter.status = q.status;
    }

    const items = await inspections
      .find(filter, { projection: { responses: 0 } })
      .sort({ inspectionDate: -1, createdAt: -1 })
      .limit(60)
      .toArray();
    return res.status(200).json({ items });
  }

  if (req.method === 'POST') {
    const actor = await requireAuth(req, res, ['garage', 'admin']);
    if (!actor) return;

    try {
      const body = await readJsonBody(req);
      const oid = toObjectId(body.vehicleId);
      if (!oid) return res.status(400).json({ error: 'A valid registered vehicleId is required.' });

      const vehicle = await vehicles.findOne({ _id: oid });
      if (!vehicle) return res.status(404).json({ error: 'Registered vehicle not found.' });

      const mileageKm = Math.round(clampNumber(body.mileageKm, 0, 2000000, vehicle.mileageKm || 0));
      const inspectionDate = body.inspectionDate ? new Date(body.inspectionDate) : new Date();
      if (Number.isNaN(inspectionDate.getTime())) {
        return res.status(400).json({ error: 'Invalid inspectionDate.' });
      }

      const rawImages = Array.isArray(body.supportingImages) ? body.supportingImages.slice(0, 6) : [];
      const supportingImages = [];
      for (const img of rawImages) {
        const check = validateImageRef(img);
        if (!check.valid) return res.status(400).json({ error: check.error });
        if (check.value) supportingImages.push(check.value);
      }

      const vehicleImgCheck = validateImageRef(body.vehicleImageUrl || supportingImages[0] || '');
      if (!vehicleImgCheck.valid) return res.status(400).json({ error: vehicleImgCheck.error });

      const initial = createInitialResponses();
      const { responses, errors } = mergeResponses(initial, body.responses);
      if (errors.length > 0) return res.status(400).json({ error: errors[0], validationErrors: errors });

      const summary = computeInspectionSummary(responses);
      const status = body.submit === true ? 'submitted' : 'draft';
      const now = new Date();
      const referenceCode = generateReferenceCode('MS-INSP');

      const profiles = await col('profiles');
      const actorProfile = await profiles.findOne({ userId: actor.id });

      const doc = {
        vehicleId: String(vehicle._id),
        vehicleLabel: `${vehicle.year} ${vehicle.make} ${vehicle.model} (${vehicle.registrationNumber || vehicle.chassisNo || 'Unregistered'})`,
        vehicleImageUrl: vehicleImgCheck.value || '',
        templateVersion: INSPECTION_TEMPLATE_150.version,
        referenceCode,
        inspectionDate,
        mileageKm,
        inspectorId: actor.id,
        inspectorName: sanitize(body.inspectorName || actor.name, 100),
        inspectorRole: actor.role,
        inspectorOrganization: sanitize(
          body.inspectorOrganization || actorProfile?.businessName || (actor.role === 'admin' ? 'MotoSheba Inspection Desk' : actor.name),
          140
        ),
        notes: sanitize(body.notes || '', 2000),
        supportingImages,
        responses,
        summary,
        status,
        submittedAt: status === 'submitted' ? now : null,
        createdAt: now,
        updatedAt: now,
      };

      const resInsert = await inspections.insertOne(doc);
      doc._id = resInsert.insertedId;

      // Update vehicle mileage if inspection records a higher reading
      if (mileageKm > Number(vehicle.mileageKm || 0)) {
        await vehicles.updateOne({ _id: oid }, { $set: { mileageKm, updatedAt: now } });
      }

      await writeAuditLog({
        actorId: actor.id,
        actorRole: actor.role,
        action: status === 'submitted' ? 'digital_inspection.submit' : 'digital_inspection.create',
        targetId: resInsert.insertedId,
        targetType: 'digitalInspection',
        details: {
          vehicleId: String(vehicle._id),
          referenceCode,
          status,
          completionPercentage: summary.completionPercentage,
        },
      });

      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
