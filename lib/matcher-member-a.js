// lib/matcher-member-a.js — Member A: Rule-Based Financing & Insurance Matching Engine (Bangladesh Context)
// Deterministic server-side scoring, EMI calculation, and configurable insurance premium engine.
// All recommendations are algorithmic estimates only and never constitute lender or insurer approval.

const { clampNumber, sanitize } = require('./validate');

const EMPLOYMENT_TYPES = [
  'salaried',
  'govt_service',
  'business_owner',
  'self_employed',
  'freelancer',
  'retired',
  'student',
  'unemployed',
];

const CREDIT_CATEGORIES = [
  'excellent',
  'good',
  'fair',
  'building',
  'limited',
  'not_assessed',
];

const VEHICLE_CATEGORIES = [
  'sedan',
  'suv',
  'hatchback',
  'microbus',
  'pickup',
  'motorcycle',
  'commercial_van',
  'hybrid_ev',
];

const VEHICLE_CONDITIONS = ['new', 'reconditioned', 'used'];
const REGISTRATION_STATUSES = ['registered', 'unregistered', 'brta_pending'];
const VEHICLE_USAGES = ['personal', 'commercial'];

const FINANCING_DISCLAIMER =
  'Algorithmic eligibility estimate based on configurable sample lender guidelines. This is NOT an official credit score, pre-approval, or binding loan offer. Final underwriting is performed by the licensed financial institution.';

const INSURANCE_DISCLAIMER =
  'Algorithmic insurance estimate using configurable sample tariff rules (including 15% Bangladesh VAT and ৳500 stamp duty). This is NOT a binding policy quotation; final underwriting is performed by a licensed insurer.';

// Sample Bangladesh Financing Products (clearly marked isSampleData: true)
const SAMPLE_FINANCING_PRODUCTS = [
  {
    code: 'FIN-BD-PRIME-AUTO',
    institutionName: 'Delta Auto Finance Bangladesh (Sample)',
    productName: 'PrimeDrive Personal Auto Loan (Sample)',
    minAmount: 500000,
    maxAmount: 6500000,
    minMonthlyIncome: 65000,
    minDownPaymentPct: 20,
    minVehicleAge: 0,
    maxVehicleAge: 8,
    supportedCategories: ['sedan', 'suv', 'hatchback', 'hybrid_ev'],
    supportedConditions: ['new', 'reconditioned', 'used'],
    supportedUsages: ['personal'],
    interestRatePct: 11.25,
    processingFeePct: 1.0,
    availableTenures: [12, 24, 36, 48, 60],
    allowedEmploymentTypes: ['salaried', 'govt_service', 'business_owner', 'self_employed'],
    minEmploymentYears: 1.5,
    maxDtiRatio: 0.5,
    requiredDocuments: [
      'National ID (NID) Copy & Passport-Size Photos',
      'Latest 6 Months Bank Statement',
      'Salary Certificate / Pay Slips (or Trade License for Business)',
      'TIN Certificate & Latest Tax Return Acknowledgement',
      'Dealer Quotation or BRTA Registration Certificate (Blue Book)',
    ],
    active: true,
    isSampleData: true,
    notes: 'Sample personal auto loan product tailored for Dhaka & metropolitan private car buyers.',
  },
  {
    code: 'FIN-BD-GREEN-HYBRID',
    institutionName: 'Padma Green Mobility Finance (Sample)',
    productName: 'GreenMobility Hybrid & EV Loan (Sample)',
    minAmount: 800000,
    maxAmount: 8500000,
    minMonthlyIncome: 85000,
    minDownPaymentPct: 15,
    minVehicleAge: 0,
    maxVehicleAge: 6,
    supportedCategories: ['hybrid_ev', 'sedan', 'suv'],
    supportedConditions: ['new', 'reconditioned'],
    supportedUsages: ['personal'],
    interestRatePct: 10.25,
    processingFeePct: 0.75,
    availableTenures: [24, 36, 48, 60, 72],
    allowedEmploymentTypes: ['salaried', 'govt_service', 'business_owner', 'self_employed', 'freelancer'],
    minEmploymentYears: 1,
    maxDtiRatio: 0.52,
    requiredDocuments: [
      'National ID (NID) & Utility Bill Proof of Address',
      'Latest 6–12 Months Bank Statement',
      'Income Proof (Salary Letter / Trade License / Remittance Statement)',
      'TIN Certificate',
      'Proforma Invoice & Japanese Auction / Grade Sheet (for Reconditioned)',
    ],
    active: true,
    isSampleData: true,
    notes: 'Preferential sample rate for hybrid and electric personal vehicles in Bangladesh.',
  },
  {
    code: 'FIN-BD-RECON-FLEX',
    institutionName: 'Meridian Mobility Bank (Sample)',
    productName: 'UrbanCommute Reconditioned Car Plan (Sample)',
    minAmount: 400000,
    maxAmount: 4500000,
    minMonthlyIncome: 50000,
    minDownPaymentPct: 25,
    minVehicleAge: 0,
    maxVehicleAge: 10,
    supportedCategories: ['sedan', 'hatchback', 'suv', 'microbus', 'hybrid_ev'],
    supportedConditions: ['reconditioned', 'used'],
    supportedUsages: ['personal'],
    interestRatePct: 12.1,
    processingFeePct: 1.25,
    availableTenures: [12, 24, 36, 48, 60],
    allowedEmploymentTypes: ['salaried', 'govt_service', 'business_owner', 'self_employed', 'freelancer'],
    minEmploymentYears: 1,
    maxDtiRatio: 0.5,
    requiredDocuments: [
      'National ID (NID) Copy',
      'Latest 6 Months Bank Statement',
      'Employment Verification / Trade License',
      'BRTA Registration, Tax Token & Fitness Certificate Copy',
      'Pre-Purchase Vehicle Valuation / Inspection Report',
    ],
    active: true,
    isSampleData: true,
    notes: 'Sample financing plan accepting older used and reconditioned vehicles up to 10 years old.',
  },
  {
    code: 'FIN-BD-EXEC-PREMIUM',
    institutionName: 'Bengal Premier Auto Capital (Sample)',
    productName: 'Executive Premier Auto Finance (Sample)',
    minAmount: 2000000,
    maxAmount: 15000000,
    minMonthlyIncome: 150000,
    minDownPaymentPct: 20,
    minVehicleAge: 0,
    maxVehicleAge: 5,
    supportedCategories: ['sedan', 'suv', 'hybrid_ev'],
    supportedConditions: ['new', 'reconditioned'],
    supportedUsages: ['personal'],
    interestRatePct: 10.75,
    processingFeePct: 0.5,
    availableTenures: [24, 36, 48, 60, 72],
    allowedEmploymentTypes: ['salaried', 'govt_service', 'business_owner'],
    minEmploymentYears: 2,
    maxDtiRatio: 0.5,
    requiredDocuments: [
      'National ID (NID) & Passport Copy',
      'Latest 12 Months Bank Statement',
      'TIN & Last 2 Years Income Tax Assessment',
      'Audited Financials or Senior Executive Employment Contract',
      'Dealer Quotation / BRTA Papers',
    ],
    active: true,
    isSampleData: true,
    notes: 'High-ticket sample auto finance product for executive sedans and luxury SUVs.',
  },
  {
    code: 'FIN-BD-COMMERCIAL',
    institutionName: 'Surma Commercial Transport Finance (Sample)',
    productName: 'Commercial Fleet & Microbus Credit (Sample)',
    minAmount: 600000,
    maxAmount: 9000000,
    minMonthlyIncome: 75000,
    minDownPaymentPct: 25,
    minVehicleAge: 0,
    maxVehicleAge: 9,
    supportedCategories: ['microbus', 'pickup', 'commercial_van', 'suv'],
    supportedConditions: ['new', 'reconditioned', 'used'],
    supportedUsages: ['commercial', 'personal'],
    interestRatePct: 12.75,
    processingFeePct: 1.5,
    availableTenures: [12, 24, 36, 48],
    allowedEmploymentTypes: ['business_owner', 'self_employed'],
    minEmploymentYears: 2,
    maxDtiRatio: 0.55,
    requiredDocuments: [
      'NID & Valid Trade License (minimum 2 years)',
      '12 Months Business Bank Statement',
      'TIN Certificate & Business Cashflow Summary',
      'BRTA Commercial Route Permit / Fitness Documents',
      'Personal Guarantor NID & Income Proof',
    ],
    active: true,
    isSampleData: true,
    notes: 'Sample commercial vehicle credit for logistics pickups, vans, and rent-a-car microbuses.',
  },
  {
    code: 'FIN-BD-MOTO-EXPRESS',
    institutionName: 'Delta Auto Finance Bangladesh (Sample)',
    productName: 'Two-Wheeler Commuter Express (Sample)',
    minAmount: 80000,
    maxAmount: 550000,
    minMonthlyIncome: 25000,
    minDownPaymentPct: 20,
    minVehicleAge: 0,
    maxVehicleAge: 5,
    supportedCategories: ['motorcycle'],
    supportedConditions: ['new', 'used'],
    supportedUsages: ['personal', 'commercial'],
    interestRatePct: 13.0,
    processingFeePct: 1.0,
    availableTenures: [12, 18, 24, 36],
    allowedEmploymentTypes: ['salaried', 'govt_service', 'business_owner', 'self_employed', 'freelancer'],
    minEmploymentYears: 0.5,
    maxDtiRatio: 0.45,
    requiredDocuments: [
      'National ID (NID) Copy',
      'Valid Driving License (or Learner Permit)',
      'Latest 3 Months Bank / MFS Statement',
      'Employment ID or Trade License',
    ],
    active: true,
    isSampleData: true,
    notes: 'Accessible sample two-wheeler installment plan for daily commuters.',
  },
];

// Sample Bangladesh Insurance Policies (clearly marked isSampleData: true)
const SAMPLE_INSURANCE_POLICIES = [
  {
    code: 'INS-BD-COMP-SHIELD',
    providerName: 'Green Shield Motor Assurance (Sample)',
    policyName: 'Comprehensive Motor Shield (Sample)',
    coverageType: 'comprehensive',
    supportedCategories: ['sedan', 'suv', 'hatchback', 'hybrid_ev', 'microbus'],
    supportedUsages: ['personal'],
    maxVehicleAge: 12,
    minYear: 2014,
    coverageAmountPct: 100,
    deductibleAmount: 15000,
    policyDurationMonths: 12,
    premiumRules: {
      baseRatePct: 2.05,
      ageLoadingPerYearPct: 0.05,
      maxAgeLoadingPct: 0.55,
      ccTiers: [
        { maxCc: 1500, surcharge: 1200 },
        { maxCc: 2000, surcharge: 2400 },
        { maxCc: 9999, surcharge: 4500 },
      ],
      commercialLoadingPct: 0.5,
      minPremium: 8500,
      vatPct: 15,
      stampDuty: 500,
      ncbMaxPct: 25,
    },
    exclusions: [
      'Normal mechanical wear, tear, or electrical breakdown',
      'Driving under the influence or without a valid BRTA driving license',
      'Commercial ride-sharing use under a personal policy',
      'Consequential loss or depreciation of replacement parts',
    ],
    requiredDocuments: [
      'BRTA Registration Certificate (Blue Book)',
      'Valid Tax Token & Fitness Certificate',
      'Owner National ID (NID)',
      'Vehicle Inspection Photos (4 sides + chassis plate)',
    ],
    cashlessGarages: 24,
    claimSlaDays: 4,
    active: true,
    isSampleData: true,
  },
  {
    code: 'INS-BD-ZERO-DEP',
    providerName: 'Green Shield Motor Assurance (Sample)',
    policyName: 'Zero-Depreciation Executive Cover (Sample)',
    coverageType: 'zero_depreciation',
    supportedCategories: ['sedan', 'suv', 'hybrid_ev'],
    supportedUsages: ['personal'],
    maxVehicleAge: 6,
    minYear: 2020,
    coverageAmountPct: 100,
    deductibleAmount: 10000,
    policyDurationMonths: 12,
    premiumRules: {
      baseRatePct: 2.65,
      ageLoadingPerYearPct: 0.06,
      maxAgeLoadingPct: 0.4,
      ccTiers: [
        { maxCc: 1500, surcharge: 1500 },
        { maxCc: 2000, surcharge: 2800 },
        { maxCc: 9999, surcharge: 5200 },
      ],
      commercialLoadingPct: 0.65,
      minPremium: 14000,
      vatPct: 15,
      stampDuty: 500,
      ncbMaxPct: 25,
    },
    exclusions: [
      'Consumables such as engine oil, coolant, and brake pads',
      'Unauthorized aftermarket performance modifications',
      'Driving without valid BRTA fitness or license',
      'Claims exceeding 2 zero-dep panel replacements per policy year',
    ],
    requiredDocuments: [
      'BRTA Registration Certificate & Smart Card',
      'Valid Fitness & Tax Token',
      'NID & Previous Policy Copy (for NCB verification)',
      'Pre-Policy 150-Point Digital Inspection Report',
    ],
    cashlessGarages: 28,
    claimSlaDays: 3,
    active: true,
    isSampleData: true,
  },
  {
    code: 'INS-BD-HYBRID-PLUS',
    providerName: 'Bengal Horizon General Insurance (Sample)',
    policyName: 'Hybrid & EV Battery Plus Cover (Sample)',
    coverageType: 'comprehensive',
    supportedCategories: ['hybrid_ev', 'sedan', 'suv'],
    supportedUsages: ['personal'],
    maxVehicleAge: 8,
    minYear: 2018,
    coverageAmountPct: 100,
    deductibleAmount: 12000,
    policyDurationMonths: 12,
    premiumRules: {
      baseRatePct: 2.3,
      ageLoadingPerYearPct: 0.05,
      maxAgeLoadingPct: 0.45,
      ccTiers: [
        { maxCc: 1800, surcharge: 1600 },
        { maxCc: 2500, surcharge: 3200 },
        { maxCc: 9999, surcharge: 5000 },
      ],
      commercialLoadingPct: 0.5,
      minPremium: 12000,
      vatPct: 15,
      stampDuty: 500,
      ncbMaxPct: 25,
    },
    exclusions: [
      'Gradual HV battery capacity degradation below normal lifecycle',
      'Water ingress from intentionally driving through deep floodwaters',
      'Unapproved third-party battery tampering',
    ],
    requiredDocuments: [
      'BRTA Registration & Tax Token',
      'Hybrid/EV Diagnostic Health Check Report',
      'Owner NID Copy',
    ],
    cashlessGarages: 18,
    claimSlaDays: 4,
    active: true,
    isSampleData: true,
  },
  {
    code: 'INS-BD-THIRD-PARTY',
    providerName: 'Pioneer General Assurance (Sample)',
    policyName: 'Third-Party Statutory Act Cover (Sample)',
    coverageType: 'third_party',
    supportedCategories: ['sedan', 'suv', 'hatchback', 'microbus', 'pickup', 'commercial_van', 'motorcycle', 'hybrid_ev'],
    supportedUsages: ['personal', 'commercial'],
    maxVehicleAge: 25,
    minYear: 2000,
    coverageAmountPct: 20,
    deductibleAmount: 5000,
    policyDurationMonths: 12,
    premiumRules: {
      baseRatePct: 0.35,
      ageLoadingPerYearPct: 0.01,
      maxAgeLoadingPct: 0.15,
      ccTiers: [
        { maxCc: 250, surcharge: 500 },
        { maxCc: 1500, surcharge: 1200 },
        { maxCc: 2500, surcharge: 2000 },
        { maxCc: 9999, surcharge: 3200 },
      ],
      commercialLoadingPct: 0.25,
      minPremium: 2800,
      vatPct: 15,
      stampDuty: 500,
      ncbMaxPct: 15,
    },
    exclusions: [
      'No coverage for own-vehicle accident damage or theft',
      'No coverage for fire, flood, or natural disaster damage to own vehicle',
      'Covers third-party bodily injury and property liability only',
    ],
    requiredDocuments: [
      'BRTA Registration Certificate Copy',
      'Owner NID Copy',
      'Previous Policy Copy (if renewal)',
    ],
    cashlessGarages: 0,
    claimSlaDays: 7,
    active: true,
    isSampleData: true,
  },
  {
    code: 'INS-BD-COMMERCIAL-COMP',
    providerName: 'Pioneer General Assurance (Sample)',
    policyName: 'Commercial Fleet Comprehensive (Sample)',
    coverageType: 'comprehensive',
    supportedCategories: ['microbus', 'pickup', 'commercial_van', 'suv'],
    supportedUsages: ['commercial', 'personal'],
    maxVehicleAge: 12,
    minYear: 2014,
    coverageAmountPct: 95,
    deductibleAmount: 25000,
    policyDurationMonths: 12,
    premiumRules: {
      baseRatePct: 2.35,
      ageLoadingPerYearPct: 0.06,
      maxAgeLoadingPct: 0.6,
      ccTiers: [
        { maxCc: 2000, surcharge: 2800 },
        { maxCc: 3000, surcharge: 4800 },
        { maxCc: 9999, surcharge: 6500 },
      ],
      commercialLoadingPct: 0.55,
      minPremium: 16000,
      vatPct: 15,
      stampDuty: 500,
      ncbMaxPct: 20,
    },
    exclusions: [
      'Overloading beyond BRTA permitted gross vehicle weight',
      'Unlicensed commercial drivers or expired route permit',
      'Goods/cargo carried inside the vehicle (requires separate transit cover)',
    ],
    requiredDocuments: [
      'BRTA Commercial Registration, Fitness & Route Permit',
      'Trade License & Owner NID',
      'Driver Commercial License Copy',
    ],
    cashlessGarages: 16,
    claimSlaDays: 5,
    active: true,
    isSampleData: true,
  },
  {
    code: 'INS-BD-MOTO-COMP',
    providerName: 'Bengal Horizon General Insurance (Sample)',
    policyName: 'Two-Wheeler Theft & Accident Shield (Sample)',
    coverageType: 'comprehensive',
    supportedCategories: ['motorcycle'],
    supportedUsages: ['personal', 'commercial'],
    maxVehicleAge: 8,
    minYear: 2018,
    coverageAmountPct: 90,
    deductibleAmount: 3000,
    policyDurationMonths: 12,
    premiumRules: {
      baseRatePct: 2.2,
      ageLoadingPerYearPct: 0.08,
      maxAgeLoadingPct: 0.5,
      ccTiers: [
        { maxCc: 150, surcharge: 600 },
        { maxCc: 250, surcharge: 1200 },
        { maxCc: 9999, surcharge: 2000 },
      ],
      commercialLoadingPct: 0.4,
      minPremium: 3200,
      vatPct: 15,
      stampDuty: 500,
      ncbMaxPct: 20,
    },
    exclusions: [
      'Theft when left unlocked without immobilizer/disc lock',
      'Racing, stunt riding, or riding without a helmet',
      'Minor cosmetic scratches under deductible threshold',
    ],
    requiredDocuments: [
      'BRTA Registration & Tax Token',
      'Valid Motorcycle Driving License',
      'Owner NID Copy',
    ],
    cashlessGarages: 12,
    claimSlaDays: 4,
    active: true,
    isSampleData: true,
  },
];

function inferVehicleCategory(raw = {}) {
  const explicit = String(raw.category || '').toLowerCase().trim();
  if (VEHICLE_CATEGORIES.includes(explicit)) return explicit;

  const fuel = String(raw.fuelType || '').toLowerCase();
  const body = String(raw.bodyType || raw.vehicleType || '').toLowerCase();
  const title = String(raw.title || `${raw.make || ''} ${raw.model || ''}`).toLowerCase();

  if (body.includes('motor') || body.includes('bike') || title.includes('bike')) return 'motorcycle';
  if (body.includes('pickup') || body.includes('truck')) return 'pickup';
  if (body.includes('microbus') || body.includes('hiace') || body.includes('noah')) return 'microbus';
  if (body.includes('van') || body.includes('commercial')) return 'commercial_van';
  if (fuel.includes('hybrid') || fuel.includes('electric') || fuel.includes('ev') || title.includes('hybrid') || title.includes('e:hev')) {
    return 'hybrid_ev';
  }
  if (body.includes('suv') || body.includes('crossover')) return 'suv';
  if (body.includes('hatch')) return 'hatchback';
  return 'sedan';
}

function normalizeFinancialProfile(input = {}) {
  const monthlyIncome = Math.round(clampNumber(input.monthlyIncome, 0, 50000000, 0));
  const employmentType = EMPLOYMENT_TYPES.includes(String(input.employmentType || '').toLowerCase())
    ? String(input.employmentType).toLowerCase()
    : 'salaried';
  const employmentYears = Number(clampNumber(input.employmentYears, 0, 60, 0).toFixed(1));
  const existingMonthlyObligations = Math.round(clampNumber(input.existingMonthlyObligations, 0, 50000000, 0));
  const availableDownPayment = Math.round(clampNumber(input.availableDownPayment, 0, 500000000, 0));
  const preferredTenureMonths = Math.round(clampNumber(input.preferredTenureMonths, 6, 120, 48));
  const creditCategory = CREDIT_CATEGORIES.includes(String(input.creditCategory || '').toLowerCase())
    ? String(input.creditCategory).toLowerCase()
    : 'not_assessed';
  const creditScore =
    input.creditScore !== undefined && input.creditScore !== null && input.creditScore !== ''
      ? Math.round(clampNumber(input.creditScore, 300, 900, 0))
      : null;

  return {
    monthlyIncome,
    employmentType,
    employmentYears,
    existingMonthlyObligations,
    availableDownPayment,
    preferredTenureMonths,
    creditCategory,
    creditScore,
  };
}

function validateFinancialProfile(profile) {
  const errors = [];
  if (!profile || profile.monthlyIncome <= 0) {
    errors.push('Monthly income must be greater than ৳0 to evaluate financing eligibility.');
  }
  if (!EMPLOYMENT_TYPES.includes(profile.employmentType)) {
    errors.push('Please select a valid employment type.');
  }
  if (profile.availableDownPayment < 0) {
    errors.push('Available down payment cannot be negative.');
  }
  if (profile.preferredTenureMonths < 6 || profile.preferredTenureMonths > 120) {
    errors.push('Preferred loan tenure must be between 6 and 120 months.');
  }
  return errors;
}

function normalizeVehicleInput(input = {}, currentYear = new Date().getFullYear()) {
  const manufacturingYear = Math.round(
    clampNumber(input.manufacturingYear ?? input.year, 1990, currentYear + 1, currentYear - 3)
  );
  const vehicleAge = Math.max(0, currentYear - manufacturingYear);
  const price = Math.round(clampNumber(input.price ?? input.vehiclePrice ?? input.marketValue, 50000, 500000000, 0));
  const category = inferVehicleCategory(input);
  const condition = VEHICLE_CONDITIONS.includes(String(input.condition || '').toLowerCase())
    ? String(input.condition).toLowerCase()
    : 'reconditioned';
  const registrationStatus = REGISTRATION_STATUSES.includes(String(input.registrationStatus || '').toLowerCase())
    ? String(input.registrationStatus).toLowerCase()
    : input.registrationNumber
      ? 'registered'
      : 'unregistered';
  const engineCc = Math.round(clampNumber(input.engineCc, 50, 8000, 1500));
  const usage = VEHICLE_USAGES.includes(String(input.usage || '').toLowerCase())
    ? String(input.usage).toLowerCase()
    : 'personal';

  return {
    sourceType: sanitize(input.sourceType || 'custom', 20),
    sourceId: input.sourceId ? String(input.sourceId) : null,
    title: sanitize(
      input.title || `${manufacturingYear} ${input.make || ''} ${input.model || ''}`.trim() || 'Selected Vehicle',
      140
    ),
    make: sanitize(input.make || '', 60),
    model: sanitize(input.model || '', 80),
    price,
    manufacturingYear,
    vehicleAge,
    category,
    vehicleType: sanitize(input.vehicleType || input.bodyType || category, 50),
    condition,
    registrationStatus,
    engineCc,
    usage,
    fuelType: sanitize(input.fuelType || 'Petrol', 30),
  };
}

/**
 * Standard reducing-balance EMI calculation (server-side only).
 */
function calculateEmi(principal, annualRatePct, tenureMonths, processingFeePct = 1.0) {
  const P = Math.max(0, Number(principal) || 0);
  const n = Math.max(1, Math.round(Number(tenureMonths) || 12));
  const rate = Math.max(0, Number(annualRatePct) || 0);
  const r = rate / 100 / 12;

  let emi = 0;
  if (P > 0) {
    if (r === 0) {
      emi = P / n;
    } else {
      const factor = Math.pow(1 + r, n);
      emi = (P * r * factor) / (factor - 1);
    }
  }

  const monthlyEmi = Math.round(emi);
  const totalRepayment = Math.round(emi * n);
  const totalInterest = Math.max(0, totalRepayment - Math.round(P));
  const processingFee = Math.round((P * Math.max(0, Number(processingFeePct) || 0)) / 100);

  return {
    principal: Math.round(P),
    annualRatePct: rate,
    tenureMonths: n,
    monthlyEmi,
    totalInterest,
    totalRepayment,
    processingFee,
  };
}

/**
 * Deterministic Rule-Based Financing Matching Algorithm.
 * Scoring Weights (Total = 100):
 *  - Income eligibility: 25
 *  - Down payment eligibility: 20
 *  - Vehicle eligibility: 20
 *  - Debt affordability: 20
 *  - Tenure compatibility: 15
 */
function evaluateFinancingProduct(profile, vehicle, product) {
  const reasons = [];
  const warnings = [];
  const rejectionReasons = [];

  const requiredFinancing = Math.max(0, vehicle.price - profile.availableDownPayment);
  const downPaymentPct = vehicle.price > 0 ? (profile.availableDownPayment / vehicle.price) * 100 : 0;
  const availableTenures = Array.isArray(product.availableTenures) && product.availableTenures.length > 0
    ? [...product.availableTenures].sort((a, b) => a - b)
    : [12, 24, 36, 48, 60];

  // Choose exact tenure if available, else nearest available tenure
  let chosenTenure = availableTenures[0];
  let exactTenureMatch = false;
  if (availableTenures.includes(profile.preferredTenureMonths)) {
    chosenTenure = profile.preferredTenureMonths;
    exactTenureMatch = true;
  } else {
    chosenTenure = availableTenures.reduce((best, t) =>
      Math.abs(t - profile.preferredTenureMonths) < Math.abs(best - profile.preferredTenureMonths) ? t : best
    );
  }

  const emiSummary = calculateEmi(
    requiredFinancing,
    product.interestRatePct,
    chosenTenure,
    product.processingFeePct ?? 1.0
  );

  // 1. Mandatory structural checks
  let hardFail = false;
  let softFlags = 0;

  if (product.active === false) {
    hardFail = true;
    rejectionReasons.push('Product is currently inactive.');
  }

  if (requiredFinancing <= 0) {
    warnings.push('Available down payment covers 100% of the vehicle price; financing may not be required.');
  } else {
    if (requiredFinancing < product.minAmount) {
      hardFail = true;
      rejectionReasons.push(
        `Required financing (৳${requiredFinancing.toLocaleString('en-US')}) is below minimum loan amount (৳${product.minAmount.toLocaleString('en-US')}).`
      );
    } else if (requiredFinancing > product.maxAmount) {
      hardFail = true;
      rejectionReasons.push(
        `Required financing (৳${requiredFinancing.toLocaleString('en-US')}) exceeds maximum financing limit (৳${product.maxAmount.toLocaleString('en-US')}).`
      );
    } else {
      reasons.push(
        `Loan amount (৳${requiredFinancing.toLocaleString('en-US')}) is within product bounds (৳${product.minAmount.toLocaleString('en-US')}–৳${product.maxAmount.toLocaleString('en-US')}).`
      );
    }
  }

  // Employment eligibility
  const allowedEmp = Array.isArray(product.allowedEmploymentTypes) ? product.allowedEmploymentTypes : [];
  if (allowedEmp.length > 0 && !allowedEmp.includes(profile.employmentType)) {
    hardFail = true;
    rejectionReasons.push(
      `Employment type "${profile.employmentType.replace('_', ' ')}" is not eligible for this product (requires: ${allowedEmp.join(', ')}).`
    );
  } else {
    reasons.push(`Employment type (${profile.employmentType.replace('_', ' ')}) meets lender guidelines.`);
  }

  const minEmpYears = Number(product.minEmploymentYears || 0);
  if (profile.employmentYears < minEmpYears) {
    if (profile.employmentYears >= minEmpYears * 0.6) {
      softFlags += 1;
      warnings.push(
        `Employment stability (${profile.employmentYears} yrs) is slightly below preferred ${minEmpYears} yrs; additional guarantor or bank history may be requested.`
      );
    } else {
      hardFail = true;
      rejectionReasons.push(
        `Employment experience (${profile.employmentYears} yrs) is below minimum required ${minEmpYears} yrs.`
      );
    }
  }

  // --- CRITERION 1: Income Eligibility (25 pts) ---
  let incomeScore = 0;
  const minIncome = Math.max(1, Number(product.minMonthlyIncome || 1));
  const incomeRatio = profile.monthlyIncome / minIncome;
  if (incomeRatio >= 1.5) {
    incomeScore = 25;
    reasons.push(`Monthly income (৳${profile.monthlyIncome.toLocaleString('en-US')}) comfortably exceeds minimum (৳${minIncome.toLocaleString('en-US')}).`);
  } else if (incomeRatio >= 1.2) {
    incomeScore = 22;
    reasons.push(`Monthly income meets and exceeds minimum threshold (৳${minIncome.toLocaleString('en-US')}).`);
  } else if (incomeRatio >= 1.0) {
    incomeScore = 18;
    reasons.push(`Monthly income satisfies the minimum requirement (৳${minIncome.toLocaleString('en-US')}).`);
  } else if (incomeRatio >= 0.85) {
    incomeScore = 10;
    softFlags += 1;
    warnings.push(
      `Monthly income (৳${profile.monthlyIncome.toLocaleString('en-US')}) is within 15% of the minimum (৳${minIncome.toLocaleString('en-US')}); co-applicant income may be required.`
    );
  } else {
    incomeScore = 0;
    hardFail = true;
    rejectionReasons.push(
      `Monthly income (৳${profile.monthlyIncome.toLocaleString('en-US')}) is below the mandatory minimum (৳${minIncome.toLocaleString('en-US')}).`
    );
  }

  // --- CRITERION 2: Down Payment Eligibility (20 pts) ---
  let downPaymentScore = 0;
  const minDpPct = Number(product.minDownPaymentPct || 20);
  const minDpAmount = Math.round((vehicle.price * minDpPct) / 100);
  if (downPaymentPct >= minDpPct + 10) {
    downPaymentScore = 20;
    reasons.push(`Strong down payment of ${downPaymentPct.toFixed(1)}% (minimum ${minDpPct}%).`);
  } else if (downPaymentPct >= minDpPct) {
    downPaymentScore = 16;
    reasons.push(`Down payment of ${downPaymentPct.toFixed(1)}% meets minimum ${minDpPct}% (৳${minDpAmount.toLocaleString('en-US')}).`);
  } else if (downPaymentPct >= minDpPct - 5 && downPaymentPct > 0) {
    downPaymentScore = 9;
    softFlags += 1;
    warnings.push(
      `Down payment (${downPaymentPct.toFixed(1)}%) is slightly below the ${minDpPct}% requirement (shortfall ৳${Math.max(0, minDpAmount - profile.availableDownPayment).toLocaleString('en-US')}).`
    );
  } else {
    downPaymentScore = 0;
    hardFail = true;
    rejectionReasons.push(
      `Down payment (${downPaymentPct.toFixed(1)}%) does not meet mandatory ${minDpPct}% minimum (৳${minDpAmount.toLocaleString('en-US')}).`
    );
  }

  // --- CRITERION 3: Vehicle Eligibility (20 pts) ---
  let vehicleScore = 0;
  const supportedCats = Array.isArray(product.supportedCategories) ? product.supportedCategories : [];
  const supportedConds = Array.isArray(product.supportedConditions) ? product.supportedConditions : VEHICLE_CONDITIONS;
  const supportedUsages = Array.isArray(product.supportedUsages) ? product.supportedUsages : ['personal'];
  const minAge = Number(product.minVehicleAge ?? 0);
  const maxAge = Number(product.maxVehicleAge ?? 10);

  let vehicleCategoryOk = supportedCats.length === 0 || supportedCats.includes(vehicle.category);
  // Allow sedan/suv hybrid_ev cross-compatibility if vehicleType matches
  if (!vehicleCategoryOk && vehicle.category === 'hybrid_ev' && supportedCats.includes(vehicle.vehicleType.toLowerCase())) {
    vehicleCategoryOk = true;
  }

  if (!vehicleCategoryOk) {
    hardFail = true;
    rejectionReasons.push(`Vehicle category "${vehicle.category}" is not supported by this product.`);
  } else {
    vehicleScore += 8;
  }

  if (vehicle.vehicleAge < minAge || vehicle.vehicleAge > maxAge) {
    if (vehicle.vehicleAge <= maxAge + 1 && vehicle.vehicleAge >= minAge) {
      vehicleScore += 3;
      softFlags += 1;
      warnings.push(`Vehicle age (${vehicle.vehicleAge} yrs) slightly exceeds standard limit (${maxAge} yrs); subject to valuation.`);
    } else {
      hardFail = true;
      rejectionReasons.push(`Vehicle age (${vehicle.vehicleAge} yrs) is outside allowed range (${minAge}–${maxAge} yrs).`);
    }
  } else {
    vehicleScore += 7;
    reasons.push(`Vehicle age (${vehicle.vehicleAge} yrs) is within allowed limit (${minAge}–${maxAge} yrs).`);
  }

  if (!supportedConds.includes(vehicle.condition)) {
    hardFail = true;
    rejectionReasons.push(`Vehicle condition "${vehicle.condition}" is not eligible for this product.`);
  } else {
    vehicleScore += 3;
  }

  if (!supportedUsages.includes(vehicle.usage)) {
    hardFail = true;
    rejectionReasons.push(`Vehicle usage "${vehicle.usage}" is not supported (requires: ${supportedUsages.join(', ')}).`);
  } else {
    vehicleScore += 2;
  }

  // --- CRITERION 4: Debt Affordability / DTI (20 pts) ---
  let debtScore = 0;
  const totalMonthlyDebt = profile.existingMonthlyObligations + emiSummary.monthlyEmi;
  const dtiRatio = profile.monthlyIncome > 0 ? totalMonthlyDebt / profile.monthlyIncome : 1;
  const maxDti = Number(product.maxDtiRatio || 0.5);

  if (dtiRatio <= 0.35) {
    debtScore = 20;
    reasons.push(`Healthy post-loan debt-to-income ratio (${(dtiRatio * 100).toFixed(1)}%, limit ${(maxDti * 100).toFixed(0)}%).`);
  } else if (dtiRatio <= maxDti) {
    debtScore = 15;
    reasons.push(`Post-loan debt-to-income ratio (${(dtiRatio * 100).toFixed(1)}%) is within ${(maxDti * 100).toFixed(0)}% affordability ceiling.`);
  } else if (dtiRatio <= maxDti + 0.1) {
    debtScore = 8;
    softFlags += 1;
    warnings.push(
      `Post-loan DTI (${(dtiRatio * 100).toFixed(1)}%) slightly exceeds ${(maxDti * 100).toFixed(0)}%. Increasing down payment or tenure improves affordability.`
    );
  } else {
    debtScore = 0;
    hardFail = true;
    rejectionReasons.push(
      `Post-loan debt-to-income ratio (${(dtiRatio * 100).toFixed(1)}%) exceeds maximum affordability limit (${(maxDti * 100).toFixed(0)}%).`
    );
  }

  // --- CRITERION 5: Tenure Compatibility (15 pts) ---
  let tenureScore = 0;
  if (exactTenureMatch) {
    tenureScore = 15;
    reasons.push(`Preferred tenure (${profile.preferredTenureMonths} months) is directly supported.`);
  } else {
    const diff = Math.abs(chosenTenure - profile.preferredTenureMonths);
    if (diff <= 12) {
      tenureScore = 11;
      warnings.push(`Preferred tenure (${profile.preferredTenureMonths}m) adjusted to nearest available ${chosenTenure}m.`);
    } else if (diff <= 24) {
      tenureScore = 7;
      softFlags += 1;
      warnings.push(`Preferred tenure (${profile.preferredTenureMonths}m) is not offered; evaluated using ${chosenTenure}m.`);
    } else {
      tenureScore = 3;
      softFlags += 1;
      warnings.push(`Product tenures (${availableTenures.join(', ')}m) differ significantly from preferred ${profile.preferredTenureMonths}m.`);
    }
  }

  const totalScore = Math.min(100, Math.max(0, incomeScore + downPaymentScore + vehicleScore + debtScore + tenureScore));

  let eligibilityStatus = 'Eligible';
  if (hardFail) {
    eligibilityStatus = 'Not Eligible';
  } else if (softFlags > 0 || totalScore < 70) {
    eligibilityStatus = 'Potentially Eligible';
  }

  return {
    productId: product._id ? String(product._id) : product.code,
    code: product.code,
    institutionName: product.institutionName,
    productName: product.productName,
    isSampleData: product.isSampleData !== false,
    eligibilityStatus,
    matchScore: totalScore,
    scoreBreakdown: {
      incomeEligibility: { score: incomeScore, max: 25 },
      downPaymentEligibility: { score: downPaymentScore, max: 20 },
      vehicleEligibility: { score: vehicleScore, max: 20 },
      debtAffordability: { score: debtScore, max: 20 },
      tenureCompatibility: { score: tenureScore, max: 15 },
    },
    financingSummary: {
      vehiclePrice: vehicle.price,
      downPayment: profile.availableDownPayment,
      downPaymentPct: Number(downPaymentPct.toFixed(1)),
      requiredFinancing,
      interestRatePct: product.interestRatePct,
      processingFeePct: product.processingFeePct ?? 1.0,
      chosenTenureMonths: chosenTenure,
      availableTenures,
      ...emiSummary,
      upfrontCashNeeded: profile.availableDownPayment + emiSummary.processingFee,
      dtiBeforePct: profile.monthlyIncome > 0 ? Number(((profile.existingMonthlyObligations / profile.monthlyIncome) * 100).toFixed(1)) : 0,
      dtiAfterPct: Number((dtiRatio * 100).toFixed(1)),
    },
    rulesSummary: {
      minAmount: product.minAmount,
      maxAmount: product.maxAmount,
      minMonthlyIncome: product.minMonthlyIncome,
      minDownPaymentPct: product.minDownPaymentPct,
      minVehicleAge: minAge,
      maxVehicleAge: maxAge,
      supportedCategories: supportedCats,
      allowedEmploymentTypes: allowedEmp,
      minEmploymentYears: minEmpYears,
    },
    requiredDocuments: product.requiredDocuments || [],
    reasons,
    warnings,
    rejectionReasons,
    disclaimer: FINANCING_DISCLAIMER,
  };
}

function matchFinancingProducts(rawProfile, rawVehicle, products = SAMPLE_FINANCING_PRODUCTS) {
  const profile = normalizeFinancialProfile(rawProfile);
  const vehicle = normalizeVehicleInput(rawVehicle);
  const profileErrors = validateFinancialProfile(profile);

  if (profileErrors.length > 0) {
    return {
      profile,
      vehicle,
      validationErrors: profileErrors,
      results: [],
      summary: { totalEvaluated: 0, eligibleCount: 0, potentiallyEligibleCount: 0, notEligibleCount: 0 },
      disclaimer: FINANCING_DISCLAIMER,
    };
  }

  const statusOrder = { Eligible: 0, 'Potentially Eligible': 1, 'Not Eligible': 2 };
  const evaluated = (products || [])
    .filter((p) => p && p.active !== false)
    .map((p) => evaluateFinancingProduct(profile, vehicle, p))
    .sort((a, b) => {
      if (statusOrder[a.eligibilityStatus] !== statusOrder[b.eligibilityStatus]) {
        return statusOrder[a.eligibilityStatus] - statusOrder[b.eligibilityStatus];
      }
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      return a.financingSummary.monthlyEmi - b.financingSummary.monthlyEmi;
    });

  return {
    profile,
    vehicle,
    validationErrors: [],
    results: evaluated,
    summary: {
      totalEvaluated: evaluated.length,
      eligibleCount: evaluated.filter((r) => r.eligibilityStatus === 'Eligible').length,
      potentiallyEligibleCount: evaluated.filter((r) => r.eligibilityStatus === 'Potentially Eligible').length,
      notEligibleCount: evaluated.filter((r) => r.eligibilityStatus === 'Not Eligible').length,
    },
    disclaimer: FINANCING_DISCLAIMER,
  };
}

/**
 * Configurable Rule-Based Insurance Premium Calculator & Matching Algorithm.
 */
function calculatePolicyPremium(vehicle, policy, claimFreeYears = 0) {
  const rules = policy.premiumRules || {};
  const baseRatePct = Number(rules.baseRatePct ?? 2.0);
  const ageLoadingPerYearPct = Number(rules.ageLoadingPerYearPct ?? 0.05);
  const maxAgeLoadingPct = Number(rules.maxAgeLoadingPct ?? 0.55);
  const ageLoadingPct = Math.min(maxAgeLoadingPct, vehicle.vehicleAge * ageLoadingPerYearPct);
  const commercialLoadingPct = vehicle.usage === 'commercial' ? Number(rules.commercialLoadingPct ?? 0.5) : 0;

  let ccSurcharge = 1200;
  if (Array.isArray(rules.ccTiers) && rules.ccTiers.length > 0) {
    const sorted = [...rules.ccTiers].sort((a, b) => a.maxCc - b.maxCc);
    const tier = sorted.find((t) => vehicle.engineCc <= t.maxCc) || sorted[sorted.length - 1];
    ccSurcharge = Number(tier.surcharge || 0);
  }

  const coveragePct = Number(policy.coverageAmountPct ?? 100);
  const coverageAmount = Math.round((vehicle.price * coveragePct) / 100);

  const effectiveRatePct = baseRatePct + ageLoadingPct + commercialLoadingPct;
  const grossPremium = Math.round((vehicle.price * effectiveRatePct) / 100 + ccSurcharge);

  const ncbYears = Math.round(clampNumber(claimFreeYears, 0, 5, 0));
  const ncbMaxPct = Number(rules.ncbMaxPct ?? 25);
  const ncbDiscountPct = Math.min(ncbMaxPct, ncbYears * 5);
  const ncbDiscount = Math.round((grossPremium * ncbDiscountPct) / 100);

  const minPremium = Number(rules.minPremium ?? 3000);
  const netBeforeVat = Math.max(minPremium, grossPremium - ncbDiscount);
  const vatPct = Number(rules.vatPct ?? 15);
  const vatAmount = Math.round((netBeforeVat * vatPct) / 100);
  const stampDuty = Number(rules.stampDuty ?? 500);
  const estimatedAnnualPremium = netBeforeVat + vatAmount + stampDuty;

  return {
    coverageAmount,
    baseRatePct,
    ageLoadingPct: Number(ageLoadingPct.toFixed(2)),
    commercialLoadingPct,
    ccSurcharge,
    grossPremium,
    ncbYears,
    ncbDiscountPct,
    ncbDiscount,
    netBeforeVat,
    vatPct,
    vatAmount,
    stampDuty,
    estimatedAnnualPremium,
  };
}

function evaluateInsurancePolicy(vehicle, preferences, policy) {
  const reasons = [];
  const warnings = [];
  const rejectionReasons = [];

  const desiredCoverage = String(preferences.coverageType || 'any').toLowerCase();
  const claimFreeYears = clampNumber(preferences.claimFreeYears, 0, 5, 0);

  let hardFail = false;
  let softFlags = 0;
  let score = 0;

  if (policy.active === false) {
    hardFail = true;
    rejectionReasons.push('Policy is currently inactive.');
  }

  // Category check (30 pts)
  const supportedCats = Array.isArray(policy.supportedCategories) ? policy.supportedCategories : [];
  let catOk = supportedCats.length === 0 || supportedCats.includes(vehicle.category);
  if (!catOk && vehicle.category === 'hybrid_ev' && supportedCats.includes(vehicle.vehicleType.toLowerCase())) {
    catOk = true;
  }
  if (!catOk) {
    hardFail = true;
    rejectionReasons.push(`Vehicle category "${vehicle.category}" is not covered by this policy.`);
  } else {
    score += 30;
    reasons.push(`Covers ${vehicle.category.replace('_', '/')} vehicles.`);
  }

  // Usage check (20 pts)
  const supportedUsages = Array.isArray(policy.supportedUsages) ? policy.supportedUsages : ['personal'];
  if (!supportedUsages.includes(vehicle.usage)) {
    hardFail = true;
    rejectionReasons.push(`Policy does not cover "${vehicle.usage}" usage.`);
  } else {
    score += 20;
    reasons.push(`Supports ${vehicle.usage} vehicle usage.`);
  }

  // Vehicle age & year check (25 pts)
  const maxAge = Number(policy.maxVehicleAge ?? 12);
  const minYear = Number(policy.minYear ?? 2000);
  if (vehicle.vehicleAge > maxAge || vehicle.manufacturingYear < minYear) {
    if (vehicle.vehicleAge <= maxAge + 1) {
      score += 10;
      softFlags += 1;
      warnings.push(`Vehicle age (${vehicle.vehicleAge} yrs) is 1 year above standard limit (${maxAge} yrs); requires physical inspection.`);
    } else {
      hardFail = true;
      rejectionReasons.push(`Vehicle age (${vehicle.vehicleAge} yrs, model ${vehicle.manufacturingYear}) exceeds maximum policy age (${maxAge} yrs / min year ${minYear}).`);
    }
  } else {
    score += 25;
    reasons.push(`Vehicle model year ${vehicle.manufacturingYear} (${vehicle.vehicleAge} yrs old) meets underwriting age rules.`);
  }

  // Coverage preference match (25 pts)
  if (desiredCoverage === 'any' || policy.coverageType === desiredCoverage) {
    score += 25;
    reasons.push(`Matches selected coverage preference (${policy.coverageType.replace('_', ' ')}).`);
  } else if (
    (desiredCoverage === 'comprehensive' && policy.coverageType === 'zero_depreciation') ||
    (desiredCoverage === 'zero_depreciation' && policy.coverageType === 'comprehensive')
  ) {
    score += 15;
    softFlags += 1;
    warnings.push(`Offers ${policy.coverageType.replace('_', ' ')} coverage instead of ${desiredCoverage.replace('_', ' ')}.`);
  } else {
    score += 5;
    softFlags += 1;
    warnings.push(`Coverage type (${policy.coverageType.replace('_', ' ')}) differs from requested (${desiredCoverage.replace('_', ' ')}).`);
  }

  const premium = calculatePolicyPremium(vehicle, policy, claimFreeYears);

  let eligibilityStatus = 'Eligible';
  if (hardFail) {
    eligibilityStatus = 'Not Eligible';
  } else if (softFlags > 0 || score < 70) {
    eligibilityStatus = 'Potentially Eligible';
  }

  return {
    policyId: policy._id ? String(policy._id) : policy.code,
    code: policy.code,
    providerName: policy.providerName,
    policyName: policy.policyName,
    coverageType: policy.coverageType,
    isSampleData: policy.isSampleData !== false,
    eligibilityStatus,
    matchScore: Math.min(100, Math.max(0, score)),
    estimatedPremium: premium.estimatedAnnualPremium,
    coverageAmount: premium.coverageAmount,
    deductibleAmount: Number(policy.deductibleAmount || 0),
    policyDurationMonths: Number(policy.policyDurationMonths || 12),
    cashlessGarages: Number(policy.cashlessGarages || 0),
    claimSlaDays: Number(policy.claimSlaDays || 5),
    premiumBreakdown: premium,
    exclusions: policy.exclusions || [],
    requiredDocuments: policy.requiredDocuments || [],
    reasons,
    warnings,
    rejectionReasons,
    disclaimer: INSURANCE_DISCLAIMER,
  };
}

function matchInsurancePolicies(rawVehicle, preferences = {}, policies = SAMPLE_INSURANCE_POLICIES) {
  const vehicle = normalizeVehicleInput(rawVehicle);
  const statusOrder = { Eligible: 0, 'Potentially Eligible': 1, 'Not Eligible': 2 };

  const evaluated = (policies || [])
    .filter((p) => p && p.active !== false)
    .map((p) => evaluateInsurancePolicy(vehicle, preferences, p))
    .sort((a, b) => {
      if (statusOrder[a.eligibilityStatus] !== statusOrder[b.eligibilityStatus]) {
        return statusOrder[a.eligibilityStatus] - statusOrder[b.eligibilityStatus];
      }
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      return a.estimatedPremium - b.estimatedPremium;
    });

  return {
    vehicle,
    preferences: {
      coverageType: String(preferences.coverageType || 'any').toLowerCase(),
      claimFreeYears: Math.round(clampNumber(preferences.claimFreeYears, 0, 5, 0)),
    },
    results: evaluated,
    summary: {
      totalEvaluated: evaluated.length,
      eligibleCount: evaluated.filter((r) => r.eligibilityStatus === 'Eligible').length,
      potentiallyEligibleCount: evaluated.filter((r) => r.eligibilityStatus === 'Potentially Eligible').length,
      notEligibleCount: evaluated.filter((r) => r.eligibilityStatus === 'Not Eligible').length,
    },
    disclaimer: INSURANCE_DISCLAIMER,
  };
}

module.exports = {
  EMPLOYMENT_TYPES,
  CREDIT_CATEGORIES,
  VEHICLE_CATEGORIES,
  VEHICLE_CONDITIONS,
  REGISTRATION_STATUSES,
  VEHICLE_USAGES,
  FINANCING_DISCLAIMER,
  INSURANCE_DISCLAIMER,
  SAMPLE_FINANCING_PRODUCTS,
  SAMPLE_INSURANCE_POLICIES,
  inferVehicleCategory,
  normalizeFinancialProfile,
  validateFinancialProfile,
  normalizeVehicleInput,
  calculateEmi,
  evaluateFinancingProduct,
  matchFinancingProducts,
  calculatePolicyPremium,
  evaluateInsurancePolicy,
  matchInsurancePolicies,
};
