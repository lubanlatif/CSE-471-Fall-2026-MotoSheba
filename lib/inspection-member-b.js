// lib/inspection-member-b.js — Member B: Standardized 150-Point Digital Inspection & History Service
// Pure inspection template, deterministic summary computation, history compiler, and comparison engine.

const crypto = require('node:crypto');
const { sanitize, clampNumber } = require('./validate');

const INSPECTION_STATUSES = [
  'Passed',
  'Minor Issue',
  'Major Issue',
  'Not Applicable',
  'Not Inspected',
];

const TEMPLATE_VERSION = '2026.1-BD-150';

const REPORT_DISCLAIMER =
  'This MotoSheba Digital Inspection & History Report reflects only the recorded visual, mechanical, and documentary observations captured on the stated inspection date and available platform records. It is NOT a mechanical warranty, roadworthiness certificate, or guarantee of future vehicle performance. Uninspected items are explicitly marked "Not Inspected" and are never assumed to have passed.';

const CATEGORY_CATALOG = [
  {
    key: 'exterior_body_paint',
    name: 'Exterior Body & Paint',
    prefix: 'EXT',
    items: [
      { name: 'Front bumper alignment & paint condition', isCritical: false },
      { name: 'Rear bumper alignment & paint condition', isCritical: false },
      { name: 'Hood / bonnet panel alignment & paint thickness', isCritical: false },
      { name: 'Roof panel condition & hail/dent check', isCritical: false },
      { name: 'Trunk / tailgate lid alignment & seal', isCritical: false },
      { name: 'Front left fender & wheel arch condition', isCritical: false },
      { name: 'Front right fender & wheel arch condition', isCritical: false },
      { name: 'Rear left quarter panel & paint consistency', isCritical: false },
      { name: 'Rear right quarter panel & paint consistency', isCritical: false },
      { name: 'Left front & rear door panels, hinges & gaps', isCritical: false },
      { name: 'Right front & rear door panels, hinges & gaps', isCritical: false },
      { name: 'Windshield glass clarity & chip/crack inspection', isCritical: true },
      { name: 'Rear & side window glass, tint & weatherstrips', isCritical: false },
      { name: 'Side mirrors, folding mechanism & indicator lenses', isCritical: false },
      { name: 'Exterior rust, corrosion & flood-line evidence check', isCritical: true },
    ],
  },
  {
    key: 'interior_cabin',
    name: 'Interior & Cabin',
    prefix: 'INT',
    items: [
      { name: 'Driver seat upholstery, frame & adjustment controls', isCritical: false },
      { name: 'Front passenger seat upholstery & adjustment controls', isCritical: false },
      { name: 'Rear seats, folding latch & upholstery condition', isCritical: false },
      { name: 'Dashboard surface, cracks & glovebox latch', isCritical: false },
      { name: 'Steering wheel wear, trim & tilt/telescopic lock', isCritical: false },
      { name: 'Center console, armrest & storage compartments', isCritical: false },
      { name: 'Headliner cleanliness, sagging & sun visors', isCritical: false },
      { name: 'Carpet, floor mats & cabin moisture / flood odor check', isCritical: true },
      { name: 'Door trim panels, handles & window switches', isCritical: false },
      { name: 'Cabin AC cooling performance & blower airflow', isCritical: false },
      { name: 'Cabin heater & windshield defogger operation', isCritical: false },
      { name: 'Trunk interior trim, spare well & water-intrusion check', isCritical: false },
      { name: 'Interior dome lights, map lights & ambient illumination', isCritical: false },
      { name: 'Odometer display integrity & pedal rubber wear consistency', isCritical: true },
    ],
  },
  {
    key: 'engine_mechanical',
    name: 'Engine & Mechanical Components',
    prefix: 'ENG',
    items: [
      { name: 'Cold start cranking & ignition responsiveness', isCritical: true },
      { name: 'Engine idle smoothness & RPM stability', isCritical: false },
      { name: 'Engine acceleration response & power delivery', isCritical: false },
      { name: 'Abnormal engine knocking, ticking or tapping noises', isCritical: true },
      { name: 'Engine oil level, color & sludge/milky contamination check', isCritical: true },
      { name: 'Valve cover gasket & cylinder head oil seepage check', isCritical: false },
      { name: 'Lower oil pan & crank seal leak inspection', isCritical: true },
      { name: 'Drive belts / serpentine belt wear & tension', isCritical: false },
      { name: 'Timing chain / belt noise & service interval verification', isCritical: true },
      { name: 'Engine air filter & intake ducting condition', isCritical: false },
      { name: 'Fuel rail, injectors & fuel odor / leak check', isCritical: true },
      { name: 'Turbocharger / supercharger boost & oil seal check', isCritical: false },
      { name: 'Engine mounts vibration & cracking inspection', isCritical: false },
      { name: 'Hybrid inverter & high-voltage battery SOH / cooling fan check', isCritical: true },
      { name: 'OBD-II diagnostic scan for active & pending fault codes', isCritical: true },
      { name: 'Spark plugs / ignition coils misfire check', isCritical: false },
    ],
  },
  {
    key: 'transmission_drivetrain',
    name: 'Transmission & Drivetrain',
    prefix: 'TRN',
    items: [
      { name: 'Transmission fluid level, color & burnt-odor check', isCritical: true },
      { name: 'Transmission casing & cooler line leak inspection', isCritical: true },
      { name: 'Automatic / CVT upshift & downshift smoothness', isCritical: true },
      { name: 'Manual clutch engagement, bite point & slip test', isCritical: false },
      { name: 'Reverse gear engagement delay or clunk check', isCritical: false },
      { name: 'Gear selector / shift linkage play & indicator accuracy', isCritical: false },
      { name: 'CV joints & front axle boots tear/grease leak check', isCritical: false },
      { name: 'Driveshaft / propeller shaft balance & U-joints', isCritical: false },
      { name: 'Differential housing oil leaks & noise under load', isCritical: false },
      { name: 'AWD / 4WD transfer case engagement & noise check', isCritical: false },
      { name: 'Transmission mount wear & shifting jolt inspection', isCritical: false },
      { name: 'Wheel hub bearings humming or play check', isCritical: true },
    ],
  },
  {
    key: 'braking_system',
    name: 'Braking System',
    prefix: 'BRK',
    items: [
      { name: 'Front brake pad remaining thickness', isCritical: true },
      { name: 'Rear brake pad / shoe remaining thickness', isCritical: true },
      { name: 'Front brake rotor / disc wear, scoring & runout', isCritical: true },
      { name: 'Rear brake rotor / drum wear & scoring', isCritical: false },
      { name: 'Brake fluid level, clarity & moisture condition', isCritical: true },
      { name: 'Brake master cylinder & booster vacuum assist test', isCritical: true },
      { name: 'Brake lines, hoses & calipers leak inspection', isCritical: true },
      { name: 'ABS warning light self-test & sensor operation', isCritical: true },
      { name: 'Parking / handbrake / electronic brake hold test', isCritical: true },
      { name: 'Brake pedal feel, travel & sponginess check', isCritical: true },
      { name: 'Straight-line braking stability (no pull or judder)', isCritical: true },
      { name: 'Regenerative braking transition (Hybrid / EV)', isCritical: false },
    ],
  },
  {
    key: 'suspension_steering',
    name: 'Suspension & Steering',
    prefix: 'SUS',
    items: [
      { name: 'Front shock absorbers / struts oil leak & rebound test', isCritical: false },
      { name: 'Rear shock absorbers / struts oil leak & rebound test', isCritical: false },
      { name: 'Coil springs / leaf springs sag or fracture inspection', isCritical: true },
      { name: 'Front control arms, bushings & ball joints play', isCritical: true },
      { name: 'Rear suspension arms, trailing links & bushings', isCritical: false },
      { name: 'Sway bar / stabilizer links & bushings condition', isCritical: false },
      { name: 'Steering rack & pinion leaks or excessive play', isCritical: true },
      { name: 'Power steering pump / EPS motor noise & assist feel', isCritical: true },
      { name: 'Tie rod ends & steering linkage looseness check', isCritical: true },
      { name: 'Straight-line steering tracking & wheel alignment feel', isCritical: false },
      { name: 'Steering column universal joint clunking check', isCritical: false },
      { name: 'Ride height symmetry across all four corners', isCritical: false },
    ],
  },
  {
    key: 'electrical_electronics',
    name: 'Electrical & Electronics',
    prefix: 'ELC',
    items: [
      { name: '12V auxiliary battery voltage, CCA health & terminal corrosion', isCritical: false },
      { name: 'Alternator / DC-DC converter charging voltage test', isCritical: true },
      { name: 'Starter motor engagement & cranking draw', isCritical: false },
      { name: 'Headlights low/high beam, leveling & lens clarity', isCritical: true },
      { name: 'Taillights, brake lights & third stop lamp operation', isCritical: true },
      { name: 'Turn signals, hazard flashers & fog lamps operation', isCritical: false },
      { name: 'Instrument cluster warning lamps & gauge accuracy', isCritical: true },
      { name: 'Infotainment screen, Bluetooth, USB & audio speakers', isCritical: false },
      { name: 'Reverse camera, 360-degree view & parking sensors', isCritical: false },
      { name: 'Power windows, auto-up/down & child window lock', isCritical: false },
      { name: 'Central locking, smart key / push-start & immobilizer', isCritical: false },
      { name: 'Windshield wipers, blades & washer spray pump', isCritical: false },
      { name: 'Horn audibility & steering control buttons', isCritical: false },
      { name: 'Fuse box integrity & aftermarket wiring safety check', isCritical: true },
    ],
  },
  {
    key: 'tires_wheels',
    name: 'Tires & Wheels',
    prefix: 'TIR',
    items: [
      { name: 'Front left tire tread depth & evenness', isCritical: true },
      { name: 'Front right tire tread depth & evenness', isCritical: true },
      { name: 'Rear left tire tread depth & evenness', isCritical: true },
      { name: 'Rear right tire tread depth & evenness', isCritical: true },
      { name: 'Tire manufacturing date codes (DOT age check)', isCritical: false },
      { name: 'Tire sidewall cracks, bulges or puncture repairs', isCritical: true },
      { name: 'Matching tire sizes & load/speed ratings per axle', isCritical: false },
      { name: 'Alloy / steel wheel rims bends, cracks or curb rash', isCritical: false },
      { name: 'Wheel lug nuts / bolts completeness & torque condition', isCritical: true },
      { name: 'Spare tire / repair kit, jack & lug wrench presence', isCritical: false },
    ],
  },
  {
    key: 'safety_equipment',
    name: 'Safety Equipment',
    prefix: 'SAF',
    items: [
      { name: 'Driver & front passenger airbags SRS light check', isCritical: true },
      { name: 'Side curtain & knee airbag indicators / trim integrity', isCritical: true },
      { name: 'Front seatbelts retraction, locking & webbing condition', isCritical: true },
      { name: 'Rear seatbelts buckles, locking & ISOFIX anchors', isCritical: true },
      { name: 'Child safety rear door locks operation', isCritical: false },
      { name: 'ADAS / lane keep / pre-collision radar sensor status', isCritical: false },
      { name: 'Blind-spot monitoring & rear cross-traffic alerts', isCritical: false },
      { name: 'Emergency warning triangle & reflective vest presence', isCritical: false },
      { name: 'First-aid kit & portable fire extinguisher presence', isCritical: false },
      { name: 'Door impact beams & hood secondary safety latch', isCritical: true },
    ],
  },
  {
    key: 'documents_registration',
    name: 'Documents & Registration',
    prefix: 'DOC',
    items: [
      { name: 'BRTA Registration Certificate (Blue Book / Smart Card) verified', isCritical: true },
      { name: 'BRTA Tax Token validity & expiry date verified', isCritical: true },
      { name: 'BRTA Fitness Certificate validity & expiry date verified', isCritical: true },
      { name: 'Motor Insurance Policy active status verified', isCritical: false },
      { name: 'Chassis / VIN plate matches BRTA registration documents', isCritical: true },
      { name: 'Engine number stamped matches BRTA registration documents', isCritical: true },
      { name: 'Digital Number Plate (retro-reflective) & RFID tag present', isCritical: false },
      { name: 'Ownership transfer history & seller NID consistency', isCritical: true },
      { name: 'Bank lien / hypothecation NOC clearance (if financed)', isCritical: true },
      { name: 'Commercial Route Permit validity (if applicable)', isCritical: false },
      { name: 'Import customs / Japanese auction sheet verification (if reconditioned)', isCritical: false },
    ],
  },
  {
    key: 'chassis_structural',
    name: 'Chassis & Structural Condition',
    prefix: 'CHS',
    items: [
      { name: 'Front longitudinal frame rails straightness & weld check', isCritical: true },
      { name: 'Rear frame rails & trunk floor pan structural integrity', isCritical: true },
      { name: 'Radiator core support & front apron original factory welds', isCritical: true },
      { name: 'A-pillars structural alignment & paint-thickness consistency', isCritical: true },
      { name: 'B-pillars & side sill rocker panels structural integrity', isCritical: true },
      { name: 'C-pillars & rear roof joint factory weld verification', isCritical: true },
      { name: 'Front strut towers & firewall distortion / repair check', isCritical: true },
      { name: 'Underbody floor pan rust, perforation or scrape damage', isCritical: true },
      { name: 'Subframe mounting points & crossmember condition', isCritical: true },
      { name: 'Jacking points & pinch welds deformation check', isCritical: false },
      { name: 'Underbody protective shields & splash guards intact', isCritical: false },
      { name: 'Evidence of cut-and-shut, major collision or structural re-welding', isCritical: true },
    ],
  },
  {
    key: 'cooling_exhaust',
    name: 'Cooling & Exhaust Systems',
    prefix: 'CLX',
    items: [
      { name: 'Radiator core fins, tanks & coolant leak inspection', isCritical: true },
      { name: 'Coolant reservoir level, color & oil-in-coolant check', isCritical: true },
      { name: 'Upper & lower radiator hoses swelling, cracks & clamps', isCritical: false },
      { name: 'Water pump bearing noise & weep-hole leak check', isCritical: true },
      { name: 'Cooling fan / electric radiator fans operation at temp', isCritical: true },
      { name: 'Thermostat operating temperature stability under road test', isCritical: true },
      { name: 'Exhaust manifold & gasket leak / ticking check', isCritical: false },
      { name: 'Catalytic converter presence, O2 sensors & rattle check', isCritical: true },
      { name: 'Exhaust piping & flex joint rust or hole inspection', isCritical: false },
      { name: 'Muffler / silencer condition & mounting hangers', isCritical: false },
      { name: 'Tailpipe smoke color check (blue/white/black smoke)', isCritical: true },
      { name: 'AC condenser fins & refrigerant line leak inspection', isCritical: false },
    ],
  },
];

function build150PointTemplate() {
  const items = [];
  let seq = 1;
  for (const cat of CATEGORY_CATALOG) {
    cat.items.forEach((it, idx) => {
      const code = `${cat.prefix}-${String(idx + 1).padStart(2, '0')}`;
      items.push({
        itemId: code,
        sequence: seq++,
        code,
        categoryKey: cat.key,
        category: cat.name,
        name: it.name,
        isCritical: Boolean(it.isCritical),
        defaultStatus: 'Not Inspected',
      });
    });
  }
  return {
    version: TEMPLATE_VERSION,
    title: 'MotoSheba Standardized 150-Point Vehicle Inspection Checklist',
    totalItems: items.length,
    categories: CATEGORY_CATALOG.map((c) => ({
      key: c.key,
      name: c.name,
      prefix: c.prefix,
      count: c.items.length,
    })),
    statuses: INSPECTION_STATUSES,
    items,
  };
}

const INSPECTION_TEMPLATE_150 = build150PointTemplate();

function createInitialResponses() {
  return INSPECTION_TEMPLATE_150.items.map((item) => ({
    itemId: item.itemId,
    sequence: item.sequence,
    code: item.code,
    categoryKey: item.categoryKey,
    category: item.category,
    name: item.name,
    isCritical: item.isCritical,
    status: 'Not Inspected',
    notes: '',
    imageUrl: '',
  }));
}

function validateImageRef(url) {
  if (!url) return { valid: true, value: '' };
  const str = String(url).trim();
  if (!str) return { valid: true, value: '' };
  if (str.length > 350000) {
    return { valid: false, error: 'Supporting image payload is too large (max ~250 KB per image).' };
  }
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(str)) {
    return { valid: true, value: str };
  }
  if (/^(\/images\/|https?:\/\/)[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/i.test(str) && str.length <= 500) {
    return { valid: true, value: str };
  }
  return { valid: false, error: 'Supporting image must be a valid JPEG, PNG, or WebP image URL or upload.' };
}

function mergeResponses(existingResponses, incomingUpdates) {
  const base = Array.isArray(existingResponses) && existingResponses.length === INSPECTION_TEMPLATE_150.totalItems
    ? existingResponses.map((r) => ({ ...r }))
    : createInitialResponses();

  if (!Array.isArray(incomingUpdates) || incomingUpdates.length === 0) {
    return { responses: base, errors: [] };
  }

  const byId = new Map(base.map((item) => [item.itemId, item]));
  const errors = [];

  for (const upd of incomingUpdates) {
    if (!upd || !upd.itemId) continue;
    const target = byId.get(String(upd.itemId));
    if (!target) continue;

    if (upd.status !== undefined) {
      if (!INSPECTION_STATUSES.includes(upd.status)) {
        errors.push(`Invalid status "${upd.status}" for item ${target.itemId}.`);
      } else {
        target.status = upd.status;
      }
    }
    if (upd.notes !== undefined) {
      target.notes = sanitize(upd.notes, 400);
    }
    if (upd.imageUrl !== undefined) {
      const imgCheck = validateImageRef(upd.imageUrl);
      if (!imgCheck.valid) {
        errors.push(`${target.itemId}: ${imgCheck.error}`);
      } else {
        target.imageUrl = imgCheck.value;
      }
    }
  }

  return { responses: base, errors };
}

/**
 * Computes transparent inspection summary.
 * Strictly distinguishes Inspection Completion from Vehicle Condition,
 * never marks Not Inspected items as Passed, and never auto-classifies Safe/Unsafe.
 */
function computeInspectionSummary(responses = []) {
  const normalized = Array.isArray(responses) && responses.length > 0
    ? responses
    : createInitialResponses();

  const counts = {
    Passed: 0,
    'Minor Issue': 0,
    'Major Issue': 0,
    'Not Applicable': 0,
    'Not Inspected': 0,
  };

  const catMap = new Map();
  for (const cat of CATEGORY_CATALOG) {
    catMap.set(cat.key, {
      categoryKey: cat.key,
      category: cat.name,
      total: cat.items.length,
      passed: 0,
      minorIssue: 0,
      majorIssue: 0,
      notApplicable: 0,
      notInspected: 0,
      completionPct: 0,
    });
  }

  const criticalFindings = [];

  for (const r of normalized) {
    const status = INSPECTION_STATUSES.includes(r.status) ? r.status : 'Not Inspected';
    counts[status] += 1;

    const bucket = catMap.get(r.categoryKey);
    if (bucket) {
      if (status === 'Passed') bucket.passed += 1;
      else if (status === 'Minor Issue') bucket.minorIssue += 1;
      else if (status === 'Major Issue') bucket.majorIssue += 1;
      else if (status === 'Not Applicable') bucket.notApplicable += 1;
      else bucket.notInspected += 1;
    }

    if (status === 'Major Issue' || (status === 'Minor Issue' && r.isCritical)) {
      criticalFindings.push({
        itemId: r.itemId,
        code: r.code || r.itemId,
        category: r.category,
        name: r.name,
        status,
        isCriticalItem: Boolean(r.isCritical),
        notes: r.notes || 'No additional inspector comment recorded.',
      });
    }
  }

  const totalPoints = normalized.length;
  const inspectedPoints =
    counts.Passed + counts['Minor Issue'] + counts['Major Issue'] + counts['Not Applicable'];
  const applicableEvaluated = counts.Passed + counts['Minor Issue'] + counts['Major Issue'];
  const completionPercentage =
    totalPoints > 0 ? Number(((inspectedPoints / totalPoints) * 100).toFixed(1)) : 0;
  const passRateAmongInspected =
    applicableEvaluated > 0
      ? Number(((counts.Passed / applicableEvaluated) * 100).toFixed(1))
      : null;

  const categoryBreakdown = Array.from(catMap.values()).map((b) => {
    const done = b.passed + b.minorIssue + b.majorIssue + b.notApplicable;
    return {
      ...b,
      inspected: done,
      completionPct: b.total > 0 ? Number(((done / b.total) * 100).toFixed(1)) : 0,
    };
  });

  let completionLabel = 'Not Started';
  if (completionPercentage === 100) completionLabel = 'Fully Inspected (100%)';
  else if (completionPercentage >= 75) completionLabel = 'Substantially Inspected';
  else if (completionPercentage > 0) completionLabel = 'Partially Inspected (Incomplete)';

  let conditionObservation = 'Insufficient inspection data recorded to summarize vehicle condition.';
  if (applicableEvaluated > 0) {
    if (counts['Major Issue'] > 0) {
      conditionObservation = `${counts['Major Issue']} major issue(s) and ${counts['Minor Issue']} minor issue(s) recorded across ${applicableEvaluated} evaluated item(s). Professional mechanical review is recommended prior to transaction.`;
    } else if (counts['Minor Issue'] > 0) {
      conditionObservation = `No major issues recorded among ${applicableEvaluated} evaluated item(s); ${counts['Minor Issue']} minor issue(s) noted for attention.`;
    } else {
      conditionObservation = `All ${applicableEvaluated} evaluated applicable item(s) were recorded as Passed.`;
    }
    if (counts['Not Inspected'] > 0) {
      conditionObservation += ` Note: ${counts['Not Inspected']} item(s) remain Not Inspected and are excluded from condition findings.`;
    }
  }

  return {
    totalPoints,
    passedPoints: counts.Passed,
    minorIssues: counts['Minor Issue'],
    majorIssues: counts['Major Issue'],
    notApplicablePoints: counts['Not Applicable'],
    notInspectedPoints: counts['Not Inspected'],
    inspectedPoints,
    applicableEvaluated,
    completionPercentage,
    completionLabel,
    passRateAmongInspected,
    conditionObservation,
    assessmentNotice:
      'Inspection completion percentage and observed mechanical/cosmetic findings are reported separately. This summary does not automatically classify a vehicle as safe or unsafe.',
    criticalFindings,
    categoryBreakdown,
  };
}

function generateReferenceCode(prefix = 'MS-INSP') {
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  return `${prefix}-${ym}-${rand}`;
}

/**
 * Compiles integrated vehicle history from existing MotoSheba collections.
 * Explicitly returns "No recorded information available" when a section has no data.
 */
async function compileVehicleHistory(db, vehicle, options = {}) {
  const { includeOwnerPii = false, excludeInspectionId = null } = options;
  const vid = String(vehicle._id);

  const [serviceRecords, legacyInspections, digitalInspections, bookings, aiFlags] = await Promise.all([
    db.collection('serviceRecords').find({ vehicleId: vid }).sort({ serviceDate: -1 }).toArray(),
    db.collection('vehicleInspections').find({ vehicleId: vid }).sort({ inspectionDate: -1 }).toArray(),
    db
      .collection('digitalInspections')
      .find({
        vehicleId: vid,
        ...(excludeInspectionId ? { _id: { $ne: excludeInspectionId } } : {}),
      })
      .sort({ inspectionDate: -1 })
      .toArray(),
    db.collection('bookings').find({ vehicleId: vid }).sort({ createdAt: -1 }).limit(30).toArray(),
    vehicle.chassisNo
      ? db
          .collection('aiFlags')
          .find({
            $or: [
              { 'extracted.chassisNo': vehicle.chassisNo },
              { 'extracted.registrationNo': vehicle.registrationNumber || '__none__' },
            ],
          })
          .sort({ createdAt: -1 })
          .limit(20)
          .toArray()
      : Promise.resolve([]),
  ]);

  // 1. Registration & BRTA milestones
  const brta = vehicle.brtaExpiries || {};
  const registrationInfo = {
    registrationNumber: vehicle.registrationNumber || 'No recorded information available',
    chassisNo: vehicle.chassisNo || 'No recorded information available',
    make: vehicle.make || 'No recorded information available',
    model: vehicle.model || 'No recorded information available',
    year: vehicle.year || null,
    taxTokenExpiry: brta.taxTokenExpiry || 'No recorded information available',
    fitnessExpiry: brta.fitnessExpiry || 'No recorded information available',
    insuranceExpiry: brta.insuranceExpiry || 'No recorded information available',
  };

  // 2. Document verification milestones
  const docMilestones = [];
  if (Array.isArray(vehicle.documents)) {
    for (const d of vehicle.documents) {
      docMilestones.push({
        source: 'Vehicle Passport',
        documentType: d.type || 'BRTA Document',
        status: d.verificationStatus || 'owner_reported',
        date: d.uploadedAt || null,
        notes: 'Recorded on Vehicle Digital Passport',
      });
    }
  }
  for (const flag of aiFlags) {
    docMilestones.push({
      source: 'Document OCR / Review Queue',
      documentType: flag.documentType || 'Vehicle Document',
      status: flag.reviewStatus || 'pending',
      date: flag.createdAt || null,
      notes: flag.reason || 'Human-reviewed document check record',
    });
  }

  // 3. Garage service history, repair records & parts replacement history
  const garageServiceHistory = serviceRecords.map((s) => ({
    id: String(s._id),
    date: s.serviceDate || s.createdAt,
    garageName: s.garageName || 'Recorded Workshop',
    workCompleted: s.workCompleted || 'General Service',
    partsUsed: s.partsUsed || '',
    invoiceTotal: Number(s.invoiceTotal || 0),
    provenanceStatus: s.provenanceStatus || 'owner_reported',
  }));

  const partsReplacementHistory = serviceRecords
    .filter((s) => s.partsUsed && String(s.partsUsed).trim().length > 0)
    .map((s) => ({
      date: s.serviceDate || s.createdAt,
      garageName: s.garageName || 'Recorded Workshop',
      partsReplaced: s.partsUsed,
      provenanceStatus: s.provenanceStatus || 'owner_reported',
    }));

  const repairBookings = bookings
    .filter((b) => b.status === 'completed' || b.jobCard)
    .map((b) => ({
      id: String(b._id),
      date: b.updatedAt || b.createdAt,
      serviceName: b.serviceName || 'Garage Repair',
      status: b.status,
      notes: b.jobCard?.workCompleted || b.notes || '',
    }));

  // 4. Previous inspection reports (combining digitalInspections & legacy vehicleInspections)
  const previousInspections = [
    ...digitalInspections.map((di) => ({
      id: String(di._id),
      type: '150-Point Digital Inspection',
      referenceCode: di.referenceCode || null,
      date: di.inspectionDate || di.createdAt,
      inspectorName: di.inspectorName || 'Certified Inspector',
      status: di.status || 'draft',
      completionPercentage: di.summary?.completionPercentage ?? null,
      majorIssues: di.summary?.majorIssues ?? null,
      minorIssues: di.summary?.minorIssues ?? null,
      mileageKm: di.mileageKm ?? null,
    })),
    ...legacyInspections.map((li) => ({
      id: String(li._id),
      type: 'Legacy Summary Inspection',
      referenceCode: null,
      date: li.inspectionDate || li.createdAt,
      inspectorName: li.inspectorName || 'Certified Inspector',
      status: 'submitted',
      legacyScore: li.score ?? null,
      notes: li.summary || '',
    })),
  ].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

  // 5. Recorded mileage history
  const mileageHistory = [];
  if (vehicle.mileageKm !== undefined && vehicle.mileageKm !== null) {
    mileageHistory.push({
      date: vehicle.updatedAt || vehicle.createdAt || new Date(),
      mileageKm: Number(vehicle.mileageKm),
      source: 'Vehicle Digital Passport',
    });
  }
  for (const di of digitalInspections) {
    if (di.mileageKm !== undefined && di.mileageKm !== null) {
      mileageHistory.push({
        date: di.inspectionDate || di.createdAt,
        mileageKm: Number(di.mileageKm),
        source: `Digital Inspection (${di.referenceCode || 'Record'})`,
      });
    }
  }
  mileageHistory.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

  // 6. Reported ownership information (respecting PII boundary)
  const ownershipInfo = includeOwnerPii
    ? {
        recordedOwner: vehicle.ownerName || 'No recorded information available',
        registeredOnPlatformAt: vehicle.createdAt || null,
        publicPassportEnabled: Boolean(vehicle.publicPassportEnabled),
      }
    : {
        recordedOwner: 'Redacted for privacy (Owner PII stripped)',
        registeredOnPlatformAt: vehicle.createdAt || null,
        publicPassportEnabled: Boolean(vehicle.publicPassportEnabled),
      };

  return {
    dataSources: [
      'MotoSheba Vehicles Registry (vehicles)',
      'Garage Verified & Owner-Reported Service Log (serviceRecords)',
      'MotoSheba Inspections Archive (digitalInspections, vehicleInspections)',
      'Document Verification Queue (aiFlags)',
    ],
    registrationInfo,
    documentVerificationMilestones: docMilestones,
    documentVerificationNotice:
      docMilestones.length === 0 ? 'No recorded information available' : null,
    garageServiceHistory,
    garageServiceNotice:
      garageServiceHistory.length === 0 ? 'No recorded information available' : null,
    repairRecords: repairBookings,
    repairRecordsNotice:
      repairBookings.length === 0 ? 'No recorded information available' : null,
    partsReplacementHistory,
    partsReplacementNotice:
      partsReplacementHistory.length === 0 ? 'No recorded information available' : null,
    previousInspections,
    previousInspectionsNotice:
      previousInspections.length === 0 ? 'No recorded information available' : null,
    mileageHistory,
    mileageHistoryNotice:
      mileageHistory.length === 0 ? 'No recorded information available' : null,
    ownershipInfo,
  };
}

/**
 * Compares two historical digital inspection records for the same or different dates.
 */
function compareInspections(olderInspection, newerInspection) {
  const olderMap = new Map((olderInspection.responses || []).map((r) => [r.itemId, r]));
  const newerMap = new Map((newerInspection.responses || []).map((r) => [r.itemId, r]));

  const changes = [];
  for (const item of INSPECTION_TEMPLATE_150.items) {
    const prev = olderMap.get(item.itemId);
    const curr = newerMap.get(item.itemId);
    const prevStatus = prev ? prev.status : 'Not Inspected';
    const currStatus = curr ? curr.status : 'Not Inspected';
    if (prevStatus !== currStatus) {
      changes.push({
        itemId: item.itemId,
        category: item.category,
        name: item.name,
        previousStatus: prevStatus,
        currentStatus: currStatus,
        previousNotes: prev?.notes || '',
        currentNotes: curr?.notes || '',
      });
    }
  }

  return {
    older: {
      id: String(olderInspection._id || ''),
      referenceCode: olderInspection.referenceCode || null,
      inspectionDate: olderInspection.inspectionDate,
      mileageKm: olderInspection.mileageKm ?? null,
      summary: olderInspection.summary || computeInspectionSummary(olderInspection.responses),
    },
    newer: {
      id: String(newerInspection._id || ''),
      referenceCode: newerInspection.referenceCode || null,
      inspectionDate: newerInspection.inspectionDate,
      mileageKm: newerInspection.mileageKm ?? null,
      summary: newerInspection.summary || computeInspectionSummary(newerInspection.responses),
    },
    mileageDeltaKm:
      newerInspection.mileageKm != null && olderInspection.mileageKm != null
        ? Number(newerInspection.mileageKm) - Number(olderInspection.mileageKm)
        : null,
    totalChangedItems: changes.length,
    changes,
  };
}

module.exports = {
  INSPECTION_STATUSES,
  TEMPLATE_VERSION,
  REPORT_DISCLAIMER,
  CATEGORY_CATALOG,
  INSPECTION_TEMPLATE_150,
  build150PointTemplate,
  createInitialResponses,
  validateImageRef,
  mergeResponses,
  computeInspectionSummary,
  generateReferenceCode,
  compileVehicleHistory,
  compareInspections,
};
