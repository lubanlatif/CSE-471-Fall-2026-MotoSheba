// api/vehicles/index.js — GET/POST/PATCH /api/vehicles (Vehicle Digital Passport & BRTA Expiries)
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const vehicles = await col('vehicles');
  const serviceRecords = await col('serviceRecords');
  const inspections = await col('vehicleInspections');
  const isAdmin = user.role === 'admin';

  if (req.method === 'GET') {
    const id = req.query && req.query.id ? String(req.query.id).trim() : null;
    if (id) {
      const oid = toObjectId(id);
      if (!oid) return res.status(400).json({ error: 'Invalid vehicle ID.' });
      const query = isAdmin ? { _id: oid } : { _id: oid, ownerId: user.id };
      const vehicle = await vehicles.findOne(query);
      if (!vehicle) return res.status(404).json({ error: 'Vehicle not found.' });

      const [records, inspectionList] = await Promise.all([
        serviceRecords.find({ vehicleId: String(vehicle._id) }).sort({ serviceDate: -1 }).toArray(),
        inspections.find({ vehicleId: String(vehicle._id) }).sort({ inspectionDate: -1 }).toArray(),
      ]);
      return res.status(200).json({ vehicle, serviceRecords: records, inspections: inspectionList });
    }

    const canListAll = ['admin', 'garage'].includes(user.role);
    const filter = canListAll && req.query && req.query.all === 'true' ? {} : { ownerId: user.id };
    const projection = user.role === 'garage' && req.query && req.query.all === 'true'
      ? { ownerName: 0 }
      : undefined;
    const items = await vehicles.find(filter, projection ? { projection } : {}).sort({ createdAt: -1 }).limit(100).toArray();
    return res.status(200).json({ items });
  }

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const make = sanitize(body.make, 50);
      const model = sanitize(body.model, 60);
      const year = Math.round(clampNumber(body.year, 1985, 2027, 2022));
      const mileageKm = Math.round(clampNumber(body.mileageKm, 0, 1000000, 0));
      const registrationNumber = sanitize(body.registrationNumber || '', 50).toUpperCase();
      const chassisNo = sanitize(body.chassisNo || '', 60).toUpperCase();

      if (!make || !model) {
        return res.status(400).json({ error: 'Make and model are required.' });
      }
      if (registrationNumber) {
        const dup = await vehicles.findOne({ registrationNumber });
        if (dup) return res.status(409).json({ error: 'This registration number is already registered.' });
      }

      const brta = body.brtaExpiries || {};
      const now = new Date();
      const doc = {
        ownerId: user.id,
        ownerName: user.name,
        registrationNumber: registrationNumber || undefined,
        chassisNo,
        make,
        model,
        year,
        mileageKm,
        brtaExpiries: {
          taxTokenExpiry: sanitize(brta.taxTokenExpiry || '', 20) || null,
          fitnessExpiry: sanitize(brta.fitnessExpiry || '', 20) || null,
          insuranceExpiry: sanitize(brta.insuranceExpiry || '', 20) || null,
        },
        lastExpiryAlertSentAt: null,
        publicPassportEnabled: body.publicPassportEnabled !== false,
        documents: [],
        createdAt: now,
        updatedAt: now,
      };

      const result = await vehicles.insertOne(doc);
      doc._id = result.insertedId;

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'vehicle.register',
        targetId: result.insertedId,
        targetType: 'vehicle',
        details: { registrationNumber, make, model, year },
      });

      return res.status(201).json({ vehicle: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const oid = toObjectId(body.vehicleId);
      if (!oid) return res.status(400).json({ error: 'Valid vehicleId is required.' });

      const query = isAdmin ? { _id: oid } : { _id: oid, ownerId: user.id };
      const vehicle = await vehicles.findOne(query);
      if (!vehicle) return res.status(404).json({ error: 'Vehicle not found.' });

      const setFields = { updatedAt: new Date() };
      if (typeof body.publicPassportEnabled === 'boolean') {
        setFields.publicPassportEnabled = body.publicPassportEnabled;
      }
      if (body.mileageKm !== undefined) {
        setFields.mileageKm = Math.round(clampNumber(body.mileageKm, 0, 1000000, vehicle.mileageKm));
      }
      if (body.brtaExpiries && typeof body.brtaExpiries === 'object') {
        setFields.brtaExpiries = {
          taxTokenExpiry: sanitize(body.brtaExpiries.taxTokenExpiry || '', 20) || null,
          fitnessExpiry: sanitize(body.brtaExpiries.fitnessExpiry || '', 20) || null,
          insuranceExpiry: sanitize(body.brtaExpiries.insuranceExpiry || '', 20) || null,
        };
      }

      const updateOps = { $set: setFields };
      if (body.addDocument && body.addDocument.url) {
        updateOps.$push = {
          documents: {
            type: sanitize(body.addDocument.type || 'BRTA Document', 60),
            url: sanitize(body.addDocument.url, 300),
            verificationStatus: 'owner_reported',
            uploadedAt: new Date(),
          },
        };
      }

      await vehicles.updateOne({ _id: oid }, updateOps);

      // Optional owner-reported service entry (clearly tagged owner_reported)
      if (body.addOwnerRecord && body.addOwnerRecord.workCompleted) {
        await serviceRecords.insertOne({
          bookingId: null,
          vehicleId: String(oid),
          garageId: null,
          garageName: sanitize(body.addOwnerRecord.garageName || 'External / Self Service', 100),
          workCompleted: sanitize(body.addOwnerRecord.workCompleted, 500),
          partsUsed: sanitize(body.addOwnerRecord.partsUsed || '', 300),
          invoiceTotal: Math.round(clampNumber(body.addOwnerRecord.invoiceTotal, 0, 10000000, 0)),
          serviceDate: body.addOwnerRecord.serviceDate ? new Date(body.addOwnerRecord.serviceDate) : new Date(),
          provenanceStatus: 'owner_reported',
          submittedBy: user.id,
          createdAt: new Date(),
        });
      }

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'vehicle.update',
        targetId: oid,
        targetType: 'vehicle',
      });

      const updated = await vehicles.findOne({ _id: oid });
      return res.status(200).json({ ok: true, vehicle: updated });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
