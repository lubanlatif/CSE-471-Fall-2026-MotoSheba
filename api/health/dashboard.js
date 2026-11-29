// api/health/dashboard.js — Dynamic Digital Garage Specs, Maintenance Baseline, Predictive Health & Smart Recommender
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, clampNumber } = require('../../lib/validate');
const { computeVehicleHealth } = require('../../lib/predictive');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const vehiclesCol = await col('vehicles');
  const baselinesCol = await col('maintenanceBaselines');
  const serviceRecordsCol = await col('serviceRecords');

  if (req.method === 'GET') {
    try {
      const filter = user.role === 'admin' ? {} : { ownerId: user.id };
      const vehicles = await vehiclesCol.find(filter).sort({ createdAt: -1 }).toArray();
      if (vehicles.length === 0) {
        return res.status(200).json({ vehicles: [], selected: null, health: null, logbook: [] });
      }

      const requestedId = req.query && req.query.vehicleId ? String(req.query.vehicleId) : String(vehicles[0]._id);
      const selected = vehicles.find((v) => String(v._id) === requestedId) || vehicles[0];
      const vid = String(selected._id);

      const [baseline, logbook] = await Promise.all([
        baselinesCol.findOne({ vehicleId: vid }),
        serviceRecordsCol.find({ vehicleId: vid }).sort({ serviceDate: -1 }).toArray(),
      ]);

      const health = computeVehicleHealth(selected, baseline);
      return res.status(200).json({ vehicles, selected, baseline: baseline || null, health, logbook });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const oid = toObjectId(body.vehicleId);
      if (!oid) return res.status(400).json({ error: 'Valid vehicleId is required.' });

      const query = user.role === 'admin' ? { _id: oid } : { _id: oid, ownerId: user.id };
      const vehicle = await vehiclesCol.findOne(query);
      if (!vehicle) return res.status(404).json({ error: 'Vehicle not found.' });

      const vid = String(vehicle._id);
      const currentKm = body.currentKm !== undefined
        ? Math.round(clampNumber(body.currentKm, 0, 1000000, vehicle.mileageKm))
        : vehicle.mileageKm;

      if (currentKm !== vehicle.mileageKm) {
        await vehiclesCol.updateOne({ _id: oid }, { $set: { mileageKm: currentKm, updatedAt: new Date() } });
        vehicle.mileageKm = currentKm;
      }

      const baselineDoc = {
        vehicleId: vid,
        ownerId: user.id,
        dailyAvgKm: Math.round(clampNumber(body.dailyAvgKm, 5, 400, 35)),
        dhakaTraffic: body.dhakaTraffic !== false,
        lastOilChangeKm: Math.round(clampNumber(body.lastOilChangeKm, 0, currentKm, Math.max(0, currentKm - 4000))),
        lastAirFilterKm: Math.round(clampNumber(body.lastAirFilterKm, 0, currentKm, Math.max(0, currentKm - 10000))),
        lastBrakePadsKm: Math.round(clampNumber(body.lastBrakePadsKm, 0, currentKm, Math.max(0, currentKm - 15000))),
        lastBrakeFluidKm: Math.round(clampNumber(body.lastBrakeFluidKm, 0, currentKm, Math.max(0, currentKm - 18000))),
        lastCoolantKm: Math.round(clampNumber(body.lastCoolantKm, 0, currentKm, Math.max(0, currentKm - 20000))),
        lastTransmissionKm: Math.round(clampNumber(body.lastTransmissionKm, 0, currentKm, Math.max(0, currentKm - 20000))),
        batteryAgeMonths: Math.round(clampNumber(body.batteryAgeMonths, 0, 120, 18)),
        updatedAt: new Date(),
      };

      await baselinesCol.updateOne(
        { vehicleId: vid },
        { $set: baselineDoc, $setOnInsert: { createdAt: new Date() } },
        { upsert: true }
      );

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'health.baseline.update',
        targetId: oid,
        targetType: 'vehicle',
        details: { currentKm, dhakaTraffic: baselineDoc.dhakaTraffic },
      });

      const health = computeVehicleHealth(vehicle, baselineDoc);
      return res.status(200).json({ ok: true, baseline: baselineDoc, health });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
