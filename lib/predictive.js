// lib/predictive.js — Manufacturer Vehicle Specs, Predictive Maintenance Algorithm & Smart Product Recommender

const VEHICLE_SPECS = [
  {
    key: 'toyota-crown',
    make: 'Toyota',
    modelMatch: 'crown',
    oilGrade: '0W-20 Full Synthetic (ILSAC GF-6A)',
    oilCapacityL: 4.5,
    intervalsKm: { engineOil: 7500, oilFilter: 7500, airFilter: 15000, brakePads: 35000, brakeFluid: 30000, coolant: 60000, transmissionFluid: 50000 },
    batteryMonths: 36,
  },
  {
    key: 'toyota-harrier',
    make: 'Toyota',
    modelMatch: 'harrier',
    oilGrade: '0W-20 Full Synthetic',
    oilCapacityL: 4.6,
    intervalsKm: { engineOil: 7500, oilFilter: 7500, airFilter: 15000, brakePads: 35000, brakeFluid: 30000, coolant: 60000, transmissionFluid: 50000 },
    batteryMonths: 36,
  },
  {
    key: 'toyota-corolla',
    make: 'Toyota',
    modelMatch: 'corolla',
    oilGrade: '0W-20 Full Synthetic',
    oilCapacityL: 4.2,
    intervalsKm: { engineOil: 7500, oilFilter: 7500, airFilter: 15000, brakePads: 35000, brakeFluid: 30000, coolant: 60000, transmissionFluid: 45000 },
    batteryMonths: 36,
  },
  {
    key: 'honda-civic',
    make: 'Honda',
    modelMatch: 'civic',
    oilGrade: '0W-20 / 5W-30 Full Synthetic (Turbo Spec)',
    oilCapacityL: 3.7,
    intervalsKm: { engineOil: 6000, oilFilter: 6000, airFilter: 15000, brakePads: 32000, brakeFluid: 28000, coolant: 50000, transmissionFluid: 40000 },
    batteryMonths: 30,
  },
  {
    key: 'honda-accord',
    make: 'Honda',
    modelMatch: 'accord',
    oilGrade: '0W-20 Full Synthetic',
    oilCapacityL: 4.0,
    intervalsKm: { engineOil: 7500, oilFilter: 7500, airFilter: 15000, brakePads: 35000, brakeFluid: 30000, coolant: 60000, transmissionFluid: 45000 },
    batteryMonths: 36,
  },
  {
    key: 'mazda-cx5',
    make: 'Mazda',
    modelMatch: 'cx-5',
    oilGrade: '5W-30 Full Synthetic (SkyActiv)',
    oilCapacityL: 4.5,
    intervalsKm: { engineOil: 7000, oilFilter: 7000, airFilter: 15000, brakePads: 32000, brakeFluid: 30000, coolant: 60000, transmissionFluid: 50000 },
    batteryMonths: 30,
  },
];

const DEFAULT_SPEC = {
  key: 'standard-sedan',
  make: 'Standard',
  modelMatch: '',
  oilGrade: '5W-30 Full Synthetic',
  oilCapacityL: 4.2,
  intervalsKm: { engineOil: 6500, oilFilter: 6500, airFilter: 15000, brakePads: 32000, brakeFluid: 30000, coolant: 55000, transmissionFluid: 45000 },
  batteryMonths: 30,
};

const CONSUMABLE_CATALOG = [
  { id: 'oil-0w20-toyota', name: 'Toyota Genuine 0W-20 Full Synthetic (4L)', category: 'engineOil', oilMatch: '0W-20', makes: ['Toyota', 'Honda'], price: 4850, unit: '4L Can' },
  { id: 'oil-5w30-mobil', name: 'Mobil 1 5W-30 Advanced Full Synthetic (4L)', category: 'engineOil', oilMatch: '5W-30', makes: ['Mazda', 'Honda', 'Standard', 'Toyota'], price: 5400, unit: '4L Can' },
  { id: 'filter-oil-oem', name: 'OEM Spin-On Oil Filter + Crush Washer', category: 'oilFilter', makes: ['Toyota', 'Honda', 'Mazda', 'Standard'], price: 950, unit: 'Piece' },
  { id: 'filter-air-hepa', name: 'High-Flow Dust Shield Engine Air Filter (Dhaka Spec)', category: 'airFilter', makes: ['Toyota', 'Honda', 'Mazda', 'Standard'], price: 1450, unit: 'Piece' },
  { id: 'brake-pads-ceramic', name: 'Akebono Ceramic Front Brake Pad Set', category: 'brakePads', makes: ['Toyota', 'Honda', 'Mazda', 'Standard'], price: 4600, unit: 'Front Set' },
  { id: 'brake-fluid-dot4', name: 'Bosch DOT-4 High-Temp Brake Fluid (1L)', category: 'brakeFluid', makes: ['Toyota', 'Honda', 'Mazda', 'Standard'], price: 1200, unit: '1L Bottle' },
  { id: 'coolant-llc', name: 'Super Long-Life Pre-Mixed Radiator Coolant (4L)', category: 'coolant', makes: ['Toyota', 'Honda', 'Mazda', 'Standard'], price: 2400, unit: '4L Jug' },
  { id: 'trans-fluid-atf', name: 'OEM CVT / Hybrid e-CVT Transmission Fluid (4L)', category: 'transmissionFluid', makes: ['Toyota', 'Honda', 'Mazda', 'Standard'], price: 5900, unit: '4L Tin' },
  { id: 'battery-agm', name: 'Yuasa AGM Maintenance-Free 12V Battery', category: 'battery', makes: ['Toyota', 'Honda', 'Mazda', 'Standard'], price: 11500, unit: 'Unit' },
];

function getVehicleSpec(make = '', model = '') {
  const mk = String(make).toLowerCase();
  const md = String(model).toLowerCase();
  const found = VEHICLE_SPECS.find((s) => mk.includes(s.make.toLowerCase()) && md.includes(s.modelMatch));
  return found || { ...DEFAULT_SPEC, make: make || 'Standard' };
}

/**
 * Deterministic Predictive Maintenance Algorithm.
 * Calculates due mileage, estimated due date (using dailyAvgKm), urgency, and overall Health Score (0-100).
 * Dhaka Severe Traffic Factor (0.82x) accounts for heavy stop-and-go idling & dust degradation.
 */
function computeVehicleHealth(vehicle, baseline = null) {
  const spec = getVehicleSpec(vehicle.make, vehicle.model);
  const currentKm = Math.max(0, Number(vehicle.mileageKm || 0));
  const dailyAvgKm = Math.max(5, Math.min(400, Number(baseline?.dailyAvgKm || 35)));
  const dhakaTraffic = baseline?.dhakaTraffic !== false;
  const trafficFactor = dhakaTraffic ? 0.82 : 1.0;

  const base = {
    lastOilChangeKm: Number(baseline?.lastOilChangeKm ?? Math.max(0, currentKm - 4800)),
    lastAirFilterKm: Number(baseline?.lastAirFilterKm ?? Math.max(0, currentKm - 10500)),
    lastBrakePadsKm: Number(baseline?.lastBrakePadsKm ?? Math.max(0, currentKm - 18000)),
    lastBrakeFluidKm: Number(baseline?.lastBrakeFluidKm ?? Math.max(0, currentKm - 21000)),
    lastCoolantKm: Number(baseline?.lastCoolantKm ?? Math.max(0, currentKm - 25000)),
    lastTransmissionKm: Number(baseline?.lastTransmissionKm ?? Math.max(0, currentKm - 22000)),
    batteryAgeMonths: Number(baseline?.batteryAgeMonths ?? 18),
  };

  const now = Date.now();
  const defs = [
    { key: 'engineOil', label: 'Engine Oil & Filter Change', lastKm: base.lastOilChangeKm, interval: spec.intervalsKm.engineOil, weight: 28 },
    { key: 'airFilter', label: 'Engine Air Filter Replacement', lastKm: base.lastAirFilterKm, interval: spec.intervalsKm.airFilter, weight: 14 },
    { key: 'brakePads', label: 'Brake Pad Wear Inspection / Change', lastKm: base.lastBrakePadsKm, interval: spec.intervalsKm.brakePads, weight: 22 },
    { key: 'brakeFluid', label: 'Brake Fluid Flush (DOT-4)', lastKm: base.lastBrakeFluidKm, interval: spec.intervalsKm.brakeFluid, weight: 12 },
    { key: 'coolant', label: 'Radiator & Inverter Coolant', lastKm: base.lastCoolantKm, interval: spec.intervalsKm.coolant, weight: 12 },
    { key: 'transmissionFluid', label: 'Transmission / e-CVT Fluid', lastKm: base.lastTransmissionKm, interval: spec.intervalsKm.transmissionFluid, weight: 12 },
  ];

  let healthPenalty = 0;
  const tasks = defs.map((d) => {
    const adjustedInterval = Math.round(d.interval * trafficFactor);
    const drivenSince = Math.max(0, currentKm - d.lastKm);
    const remainingKm = adjustedInterval - drivenSince;
    const wearPct = Math.min(100, Math.max(0, Math.round((drivenSince / adjustedInterval) * 100)));
    const daysRemaining = Math.round(remainingKm / dailyAvgKm);
    const dueDate = new Date(now + daysRemaining * 86400000).toISOString().split('T')[0];

    let status = 'good';
    if (remainingKm <= 0) {
      status = 'overdue';
      healthPenalty += d.weight;
    } else if (wearPct >= 75 || daysRemaining <= 30) {
      status = 'due_soon';
      healthPenalty += Math.round(d.weight * 0.45);
    } else if (wearPct >= 50) {
      healthPenalty += Math.round(d.weight * 0.15);
    }

    return {
      key: d.key,
      label: d.label,
      dueAtKm: d.lastKm + adjustedInterval,
      remainingKm,
      wearPct,
      daysRemaining,
      dueDate,
      status,
    };
  });

  // Battery check
  const battRemainingMonths = spec.batteryMonths - base.batteryAgeMonths;
  if (battRemainingMonths <= 0) healthPenalty += 12;
  else if (battRemainingMonths <= 6) healthPenalty += 5;

  const healthScore = Math.max(15, Math.min(100, 100 - healthPenalty));

  // Smart Product Recommender: rank products matching vehicle oil grade, make, and urgent tasks
  const urgentKeys = new Set(tasks.filter((t) => t.status !== 'good').map((t) => t.key));
  if (battRemainingMonths <= 6) urgentKeys.add('battery');

  const recommendations = CONSUMABLE_CATALOG
    .filter((p) => {
      if (p.category === 'engineOil') return spec.oilGrade.includes(p.oilMatch);
      return true;
    })
    .map((p) => ({
      ...p,
      priority: urgentKeys.has(p.category) ? 'Recommended Now' : 'Compatible OEM Fit',
      urgent: urgentKeys.has(p.category),
      fitReason: p.category === 'engineOil'
        ? `Matches ${vehicle.make} ${vehicle.model} spec (${spec.oilGrade}, ${spec.oilCapacityL}L)`
        : `Compatible with ${vehicle.year} ${vehicle.make} ${vehicle.model}`,
    }))
    .sort((a, b) => Number(b.urgent) - Number(a.urgent))
    .slice(0, 6);

  return {
    spec,
    currentKm,
    dailyAvgKm,
    dhakaTraffic,
    trafficFactor,
    baseline: base,
    healthScore,
    tasks: tasks.sort((a, b) => a.remainingKm - b.remainingKm),
    recommendations,
    formula: 'AdjustedInterval = SpecIntervalKm × TrafficFactor (0.82 Dhaka / 1.00 Highway); DaysRemaining = (AdjustedInterval - DrivenSinceLast) / DailyAvgKm',
  };
}

module.exports = { getVehicleSpec, computeVehicleHealth, VEHICLE_SPECS, CONSUMABLE_CATALOG };
