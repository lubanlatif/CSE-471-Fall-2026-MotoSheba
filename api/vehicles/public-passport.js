// api/vehicles/public-passport.js — Unauthenticated Read-Only Digital Passport (Strictly Strips Owner PII)
const { col, toObjectId } = require('../../lib/db');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const rawId = String((req.query && req.query.id) || '').trim();
    if (!rawId) return res.status(400).json({ error: 'Vehicle ID is required.' });

    const vehicles = await col('vehicles');
    const serviceRecords = await col('serviceRecords');
    const inspections = await col('vehicleInspections');

    let vehicle = null;
    const oid = toObjectId(rawId);
    if (oid) {
      vehicle = await vehicles.findOne({ _id: oid });
    } else {
      vehicle = await vehicles.findOne({
        $or: [
          { registrationNumber: rawId.toUpperCase() },
          { chassisNo: rawId.toUpperCase() },
        ],
      });
    }

    if (!vehicle) return res.status(404).json({ error: 'Vehicle Digital Passport not found.' });
    if (vehicle.publicPassportEnabled !== true) {
      return res.status(403).json({ error: 'This vehicle owner has disabled public passport sharing.' });
    }

    const vid = String(vehicle._id);
    const digitalInspectionsCol = await col('digitalInspections');
    const [verifiedRecords, inspectionList, digitalInspectionList] = await Promise.all([
      serviceRecords
        .find(
          { vehicleId: vid, provenanceStatus: 'verified' },
          { projection: { _id: 1, garageName: 1, workCompleted: 1, partsUsed: 1, invoiceTotal: 1, serviceDate: 1, provenanceStatus: 1 } }
        )
        .sort({ serviceDate: -1 })
        .toArray(),
      inspections
        .find(
          { vehicleId: vid },
          { projection: { _id: 1, score: 1, summary: 1, checklistItems: 1, inspectionDate: 1 } }
        )
        .sort({ inspectionDate: -1 })
        .toArray(),
      digitalInspectionsCol
        .find(
          { vehicleId: vid, status: 'submitted' },
          { projection: { _id: 1, referenceCode: 1, inspectionDate: 1, inspectorName: 1, mileageKm: 1, summary: 1 } }
        )
        .sort({ inspectionDate: -1 })
        .limit(10)
        .toArray(),
    ]);

    // Strictly construct PII-free public payload (zero ownerId, ownerName, phone, email, address)
    const sanitizedVehicle = {
      id: vid,
      registrationNumber: vehicle.registrationNumber || 'Not Disclosed',
      chassisNo: vehicle.chassisNo || '—',
      make: vehicle.make,
      model: vehicle.model,
      year: vehicle.year,
      mileageKm: vehicle.mileageKm,
      brtaExpiries: {
        taxTokenExpiry: vehicle.brtaExpiries?.taxTokenExpiry || null,
        fitnessExpiry: vehicle.brtaExpiries?.fitnessExpiry || null,
        insuranceExpiry: vehicle.brtaExpiries?.insuranceExpiry || null,
      },
    };

    return res.status(200).json({
      publicMode: true,
      privacyNotice: 'Owner personal details (name, phone, email, address) are strictly stripped from public passports.',
      vehicle: sanitizedVehicle,
      serviceRecords: verifiedRecords,
      inspections: inspectionList,
      digitalInspections: digitalInspectionList,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
