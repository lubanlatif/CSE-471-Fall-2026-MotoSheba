// lib/seed.js — Seeds MotoSheba MongoDB Atlas with fresh demo accounts, cars, simulated providers & garages
const fs = require('fs');
const path = require('path');

// Load .env
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq > 0 && !(t.slice(0, eq).trim() in process.env)) {
      process.env[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
    }
  }
}

const { getDb, getClient, ensureIndexes } = require('./db');
const { hashPassword } = require('./auth');
const { SAMPLE_FINANCING_PRODUCTS, SAMPLE_INSURANCE_POLICIES } = require('./matcher-member-a');
const {
  INSPECTION_TEMPLATE_150,
  createInitialResponses,
  computeInspectionSummary,
} = require('./inspection-member-b');

async function seed() {
  const db = await getDb();
  await ensureIndexes(db);

  const passwordHash = await hashPassword('demo1234');
  const now = new Date();

  const demoUsers = [
    { email: 'admin@motosheba.com', name: 'Nadia Rahman', role: 'admin', verified: true, phone: '+8801711000001' },
    { email: 'dealer@motosheba.com', name: 'Apex Auto Gallery', role: 'dealer', verified: true, phone: '+8801711000002', businessName: 'Apex Auto Gallery Ltd.', licenseNo: 'DHK-DLR-2026-041' },
    { email: 'seller@motosheba.com', name: 'Tariqul Islam', role: 'seller', verified: true, phone: '+8801711000003', businessName: 'Tariqul Private Seller', licenseNo: 'NID-1988451209' },
    { email: 'buyer@motosheba.com', name: 'Farhan Ahmed', role: 'buyer', verified: true, phone: '+8801711000004' },
    { email: 'garage@motosheba.com', name: 'Precision MotoCare', role: 'garage', verified: true, phone: '+8801711000005', businessName: 'Precision MotoCare Gulshan', licenseNo: 'GRG-DHK-2026-019' },
    { email: 'mechanic@motosheba.com', name: 'Kamrul Hasan', role: 'mechanic', verified: true, phone: '+8801711000007', businessName: 'Precision MotoCare Gulshan', licenseNo: 'MECH-DHK-2026-004' },
    { email: 'provider@motosheba.com', name: 'Simulated Underwriter', role: 'provider', verified: true, phone: '+8801711000006', businessName: 'Delta Auto Finance (Simulated)', licenseNo: 'SIM-PROV-001' },
  ];

  const userIds = {};
  for (const u of demoUsers) {
    const existing = await db.collection('users').findOne({ email: u.email });
    if (existing) {
      userIds[u.role] = String(existing._id);
    } else {
      const res = await db.collection('users').insertOne({
        email: u.email,
        passwordHash,
        name: u.name,
        phone: u.phone,
        role: u.role,
        status: 'active',
        verified: u.verified,
        createdAt: now,
        updatedAt: now,
      });
      userIds[u.role] = String(res.insertedId);
      await db.collection('profiles').updateOne(
        { userId: userIds[u.role] },
        {
          $setOnInsert: {
            userId: userIds[u.role],
            businessName: u.businessName || u.name,
            licenseNo: u.licenseNo || '',
            city: 'Dhaka',
            bio: `Verified ${u.role} account on MotoSheba.`,
            verificationStatus: 'verified',
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true }
      );
    }
  }

  // Seed fresh brand-new vehicle listings (idempotent by chassisNo)
  const sampleListings = [
    {
      title: '2023 Toyota Crown RS Advance Hybrid',
      make: 'Toyota',
      model: 'Crown RS Advance',
      year: 2023,
      price: 6850000,
      condition: 'reconditioned',
      bodyType: 'Sedan',
      fuelType: 'Hybrid',
      transmission: 'Automatic',
      engineCc: 2500,
      mileageKm: 14200,
      city: 'Dhaka',
      chassisNo: 'AZSH20-1048291',
      imageUrl: '/images/car-sedan.jpg',
      description: 'Auction grade 4.5 pearl-white executive hybrid sedan with adaptive suspension, radar cruise control, 360-degree camera, and full Japanese service history.',
      sellerId: userIds.dealer,
      sellerName: 'Apex Auto Gallery',
      sellerRole: 'dealer',
      sellerVerified: true,
      status: 'approved',
    },
    {
      title: '2022 Toyota Harrier Z Leather Package',
      make: 'Toyota',
      model: 'Harrier Z',
      year: 2022,
      price: 6400000,
      condition: 'reconditioned',
      bodyType: 'SUV',
      fuelType: 'Hybrid',
      transmission: 'Automatic',
      engineCc: 2500,
      mileageKm: 19800,
      city: 'Dhaka',
      chassisNo: 'AXUH80-2093412',
      imageUrl: '/images/car-suv.jpg',
      description: 'Metallic graphite SUV featuring panoramic electrochromic roof, JBL 9-speaker audio, ventilated leather seating, and Toyota Safety Sense.',
      sellerId: userIds.dealer,
      sellerName: 'Apex Auto Gallery',
      sellerRole: 'dealer',
      sellerVerified: true,
      status: 'approved',
    },
    {
      title: '2024 Honda Accord e:HEV Touring',
      make: 'Honda',
      model: 'Accord e:HEV',
      year: 2024,
      price: 5950000,
      condition: 'new',
      bodyType: 'Sedan',
      fuelType: 'Hybrid',
      transmission: 'e-CVT',
      engineCc: 2000,
      mileageKm: 850,
      city: 'Dhaka',
      chassisNo: 'CY2-8841203',
      imageUrl: '/images/hero-showroom.jpg',
      description: 'Brand-new eleventh-generation Accord hybrid with Google built-in infotainment, head-up display, and full Honda Sensing suite.',
      sellerId: userIds.dealer,
      sellerName: 'Apex Auto Gallery',
      sellerRole: 'dealer',
      sellerVerified: true,
      status: 'approved',
    },
    {
      title: '2021 Mazda CX-5 Signature AWD',
      make: 'Mazda',
      model: 'CX-5 Signature',
      year: 2021,
      price: 4650000,
      condition: 'used',
      bodyType: 'SUV',
      fuelType: 'Petrol',
      transmission: 'Automatic',
      engineCc: 2000,
      mileageKm: 31500,
      city: 'Chattogram',
      chassisNo: 'KFEP-4402198',
      imageUrl: '/images/car-suv.jpg',
      description: 'Single-owner local registration, maintained at authorized workshop. Nappa leather cabin, Bose sound system, and clean BRTA papers.',
      sellerId: userIds.seller,
      sellerName: 'Tariqul Islam',
      sellerRole: 'seller',
      sellerVerified: true,
      status: 'approved',
    },
    {
      title: '2022 Toyota Corolla Cross Hybrid Z',
      make: 'Toyota',
      model: 'Corolla Cross',
      year: 2022,
      price: 4480000,
      condition: 'reconditioned',
      bodyType: 'SUV',
      fuelType: 'Hybrid',
      transmission: 'Automatic',
      engineCc: 1800,
      mileageKm: 16400,
      city: 'Dhaka',
      chassisNo: 'ZVG11-7712045',
      imageUrl: '/images/car-suv.jpg',
      description: 'Compact hybrid crossover ideal for city & highway driving. Includes blind-spot monitor, power tailgate, and verified auction sheet.',
      sellerId: userIds.dealer,
      sellerName: 'Apex Auto Gallery',
      sellerRole: 'dealer',
      sellerVerified: true,
      status: 'approved',
    },
    {
      title: '2021 Honda Civic RS Turbo',
      make: 'Honda',
      model: 'Civic RS',
      year: 2021,
      price: 4120000,
      condition: 'used',
      bodyType: 'Sedan',
      fuelType: 'Petrol',
      transmission: 'CVT',
      engineCc: 1500,
      mileageKm: 28900,
      city: 'Sylhet',
      chassisNo: 'FE1-3309812',
      imageUrl: '/images/car-sedan.jpg',
      description: 'Sport-tuned 1.5L VTEC Turbo sedan in pristine condition with paddle shifters, LED headlights, and complete service log.',
      sellerId: userIds.seller,
      sellerName: 'Tariqul Islam',
      sellerRole: 'seller',
      sellerVerified: true,
      status: 'approved',
    },
  ];

  for (const l of sampleListings) {
    await db.collection('listings').updateOne(
      { chassisNo: l.chassisNo },
      { $setOnInsert: { ...l, createdAt: now, updatedAt: now } },
      { upsert: true }
    );
  }

  // Seed Simulated Lenders & Insurers (Phase 2)
  const sampleProviders = [
    {
      type: 'lender',
      name: 'Delta Auto Finance (Simulated)',
      isSimulated: true,
      products: [
        { name: 'Standard Auto Loan', ratePct: 11.25, maxTermMonths: 60, maxLtvPct: 80, processingFeePct: 1.0 },
        { name: 'Hybrid & EV Green Loan', ratePct: 10.5, maxTermMonths: 72, maxLtvPct: 85, processingFeePct: 0.75 },
      ],
      rules: { minIncome: 60000, turnaroundHours: 48 },
    },
    {
      type: 'lender',
      name: 'Meridian Mobility Bank (Simulated)',
      isSimulated: true,
      products: [
        { name: 'Executive Sedan Financing', ratePct: 11.75, maxTermMonths: 60, maxLtvPct: 75, processingFeePct: 1.0 },
        { name: 'Garage Equipment Credit', ratePct: 12.25, maxTermMonths: 48, maxLtvPct: 70, processingFeePct: 1.25 },
      ],
      rules: { minIncome: 80000, turnaroundHours: 72 },
    },
    {
      type: 'insurer',
      name: 'Green Shield Motor Insurance (Simulated)',
      isSimulated: true,
      products: [
        { name: 'Comprehensive Plus', coverage: 'Own Damage + Theft + Flood + Third Party', ratePct: 2.1 },
        { name: 'Zero-Depreciation Shield', coverage: 'Full parts replacement without depreciation', ratePct: 2.65 },
      ],
      rules: { cashlessGarages: 24, claimSlaDays: 4 },
    },
    {
      type: 'insurer',
      name: 'Pioneer General Assurance (Simulated)',
      isSimulated: true,
      products: [
        { name: 'Standard Comprehensive', coverage: 'Accident + Fire + Third Party Liability', ratePct: 2.0 },
        { name: 'Third-Party Statutory', coverage: 'Mandatory statutory liability coverage', ratePct: 0.45 },
      ],
      rules: { cashlessGarages: 16, claimSlaDays: 6 },
    },
  ];

  for (const p of sampleProviders) {
    await db.collection('providers').updateOne(
      { name: p.name },
      { $setOnInsert: { ...p, createdAt: now } },
      { upsert: true }
    );
  }

  // Seed Certified Garages (Phase 2)
  const sampleGarages = [
    {
      ownerId: userIds.garage,
      name: 'Precision MotoCare — Gulshan',
      city: 'Dhaka',
      address: 'Road 113/A, Gulshan 2, Dhaka 1212',
      location: { lat: 23.7925, lng: 90.4078, area: 'Gulshan 2, Dhaka' },
      phone: '+880 1711-000005',
      verified: true,
      rating: 4.9,
      services: [
        { name: 'Pre-Purchase 80-Point Inspection', price: 3500, durationMin: 90 },
        { name: 'Hybrid Battery & OBD-II Diagnostics', price: 2800, durationMin: 60 },
        { name: 'Synthetic Oil & Filter Service', price: 6500, durationMin: 45 },
        { name: '3D Wheel Alignment & Balancing', price: 2200, durationMin: 45 },
      ],
    },
    {
      ownerId: userIds.garage,
      name: 'Tejgaon Auto Diagnostics & Care',
      city: 'Dhaka',
      address: '214 Tejgaon I/A, Dhaka 1208',
      location: { lat: 23.7638, lng: 90.3995, area: 'Tejgaon I/A, Dhaka' },
      phone: '+880 1711-000012',
      verified: true,
      rating: 4.7,
      services: [
        { name: 'Full Body Paint Thickness & Chassis Scan', price: 3000, durationMin: 60 },
        { name: 'Brake Pad & Rotor Overhaul', price: 5500, durationMin: 90 },
        { name: 'AC Compressor & Cabin Cooling Service', price: 4200, durationMin: 75 },
      ],
    },
    {
      ownerId: userIds.garage,
      name: 'Port City Certified Workshop',
      city: 'Chattogram',
      address: 'Agrabad Access Road, Chattogram',
      location: { lat: 22.3237, lng: 91.8124, area: 'Agrabad, Chattogram' },
      phone: '+880 1711-000018',
      verified: true,
      rating: 4.8,
      services: [
        { name: 'Pre-Purchase 80-Point Inspection', price: 3200, durationMin: 90 },
        { name: 'Periodic Maintenance Package', price: 5800, durationMin: 60 },
      ],
    },
    {
      ownerId: userIds.garage,
      name: 'Mirpur Road Independent Auto Works',
      city: 'Dhaka',
      address: 'House 14, Mirpur Road, Dhanmondi, Dhaka 1205',
      location: { lat: 23.7461, lng: 90.3742, area: 'Dhanmondi, Dhaka' },
      phone: '+880 1711-000099',
      verified: false,
      rating: 4.2,
      services: [
        { name: 'General Oil & Filter Change', price: 3500, durationMin: 45 },
        { name: 'Basic Brake Inspection', price: 1500, durationMin: 45 },
      ],
    },
  ];

  for (const g of sampleGarages) {
    await db.collection('garages').updateOne(
      { name: g.name },
      { $setOnInsert: { ...g, createdAt: now, updatedAt: now } },
      { upsert: true }
    );
  }

  // Seed Demo Vehicle Digital Passports, Verified Service Records & Inspection Report
  const addDays = (d) => new Date(now.getTime() + d * 86400000).toISOString().split('T')[0];
  const sampleVehicles = [
    {
      ownerId: userIds.buyer,
      ownerName: 'Farhan Ahmed',
      registrationNumber: 'DHAKA METRO-GA-39-4821',
      chassisNo: 'AZSH20-1048291',
      make: 'Toyota',
      model: 'Crown RS Advance',
      year: 2023,
      mileageKm: 14200,
      brtaExpiries: {
        taxTokenExpiry: addDays(180),
        fitnessExpiry: addDays(240),
        insuranceExpiry: addDays(120),
      },
      lastExpiryAlertSentAt: null,
      publicPassportEnabled: true,
      documents: [],
    },
    {
      ownerId: userIds.buyer,
      ownerName: 'Farhan Ahmed',
      registrationNumber: 'DHAKA METRO-GA-41-2095',
      chassisNo: 'FE1-3309812',
      make: 'Honda',
      model: 'Civic RS',
      year: 2021,
      mileageKm: 28900,
      brtaExpiries: {
        taxTokenExpiry: addDays(95),
        fitnessExpiry: addDays(40),
        insuranceExpiry: addDays(9), // Expiring within 15 days for BRTA Alert Scanner demo
      },
      lastExpiryAlertSentAt: null,
      publicPassportEnabled: true,
      documents: [],
    },
  ];

  for (const v of sampleVehicles) {
    await db.collection('vehicles').updateOne(
      { registrationNumber: v.registrationNumber },
      { $setOnInsert: { ...v, createdAt: now, updatedAt: now } },
      { upsert: true }
    );
  }

  const crownVehicle = await db.collection('vehicles').findOne({ registrationNumber: 'DHAKA METRO-GA-39-4821' });
  const gulshanGarage = await db.collection('garages').findOne({ name: 'Precision MotoCare — Gulshan' });
  if (crownVehicle) {
    const vid = String(crownVehicle._id);
    const existingRec = await db.collection('serviceRecords').findOne({ vehicleId: vid });
    if (!existingRec) {
      await db.collection('serviceRecords').insertMany([
        {
          bookingId: null,
          vehicleId: vid,
          garageId: gulshanGarage ? String(gulshanGarage._id) : null,
          garageName: 'Precision MotoCare — Gulshan',
          workCompleted: 'Pre-Purchase 80-Point Inspection & Hybrid Battery Health Check',
          partsUsed: 'Cabin Air Filter (OEM Toyota)',
          invoiceTotal: 6300,
          serviceDate: new Date(now.getTime() - 21 * 86400000),
          provenanceStatus: 'verified',
          submittedBy: userIds.garage,
          createdAt: now,
        },
        {
          bookingId: null,
          vehicleId: vid,
          garageId: gulshanGarage ? String(gulshanGarage._id) : null,
          garageName: 'Precision MotoCare — Gulshan',
          workCompleted: 'Full Synthetic 0W-20 Oil Change & 3D Wheel Alignment',
          partsUsed: 'Toyota 0W-20 Synthetic Oil (5L), Oil Filter',
          invoiceTotal: 8700,
          serviceDate: new Date(now.getTime() - 65 * 86400000),
          provenanceStatus: 'verified',
          submittedBy: userIds.garage,
          createdAt: now,
        },
      ]);
    }

    const existingIns = await db.collection('vehicleInspections').findOne({ vehicleId: vid });
    if (!existingIns) {
      await db.collection('vehicleInspections').insertOne({
        vehicleId: vid,
        vehicleLabel: '2023 Toyota Crown RS Advance (DHAKA METRO-GA-39-4821)',
        inspectorId: userIds.admin,
        inspectorName: 'Nadia Rahman',
        inspectorRole: 'admin',
        score: 92,
        summary: 'Verified low-mileage hybrid sedan with original factory paint panels, healthy HV battery cells (96% SOH), and clean BRTA compliance papers.',
        checklistItems: [
          { category: 'Engine & Hybrid System', status: 'Pass', notes: 'HV battery SOH 96%, zero OBD-II fault codes' },
          { category: 'Transmission & Drivetrain', status: 'Pass', notes: 'Smooth e-CVT engagement across all modes' },
          { category: 'Chassis & Paint', status: 'Pass', notes: 'Original paint micrometer readings on all panels' },
          { category: 'Suspension & Brakes', status: 'Pass', notes: 'Front pads 82%, rear pads 85%' },
          { category: 'Interior & Electronics', status: 'Pass', notes: '360 camera, radar cruise, ventilated seats OK' },
          { category: 'BRTA & Documents', status: 'Pass', notes: 'Tax token, fitness, and insurance active' },
        ],
        inspectionDate: new Date(now.getTime() - 18 * 86400000),
        createdAt: now,
      });
    }
  }

  // Seed Demo Used Parts Marketplace items (Community Bidding)
  const sampleParts = [
    {
      sellerId: userIds.seller,
      sellerName: 'Tariqul Islam',
      sellerVerified: true,
      title: 'Toyota Crown S220 OEM Tri-Beam LED Headlight (Left)',
      category: 'Body & Lighting',
      compatibleModels: 'Toyota Crown RS / G 2019–2023',
      conditionGrade: 'Grade A (Like New)',
      city: 'Dhaka',
      askingPrice: 38000,
      highestBid: 33500,
      highestBidderId: userIds.buyer,
      highestBidderName: 'Farhan Ahmed',
      bids: [{ bidderId: userIds.buyer, bidderName: 'Farhan Ahmed', amount: 33500, at: new Date(now.getTime() - 3600000 * 6) }],
      status: 'open',
      description: 'Original Japanese Koito assembly removed from clean low-mileage unit. Zero lens scratches, all mounting tabs intact.',
    },
    {
      sellerId: userIds.dealer,
      sellerName: 'Apex Auto Gallery',
      sellerVerified: true,
      title: '18-Inch Enkei Alloy Wheel Set (4 Pieces, 5x114.3)',
      category: 'Wheels & Tires',
      compatibleModels: 'Honda Civic, Accord, Toyota Crown, Harrier, Mazda CX-5',
      conditionGrade: 'Grade A (Like New)',
      city: 'Dhaka',
      askingPrice: 64000,
      highestBid: 56000,
      highestBidderId: userIds.buyer,
      highestBidderName: 'Farhan Ahmed',
      bids: [{ bidderId: userIds.buyer, bidderName: 'Farhan Ahmed', amount: 56000, at: new Date(now.getTime() - 3600000 * 14) }],
      status: 'open',
      description: 'Genuine Japanese Enkei gunmetal alloys, balanced with zero curb rash or bends.',
    },
    {
      sellerId: userIds.garage,
      sellerName: 'Precision MotoCare',
      sellerVerified: true,
      title: 'Toyota Hybrid HV Cooling Blower Assembly (Tested)',
      category: 'Engine & Hybrid',
      compatibleModels: 'Toyota Harrier, Corolla Cross, Prius, Crown Hybrid',
      conditionGrade: 'Grade B (Good)',
      city: 'Dhaka',
      askingPrice: 14500,
      highestBid: 0,
      highestBidderId: null,
      highestBidderName: null,
      bids: [],
      status: 'open',
      description: 'Bench-tested OEM hybrid battery cooling fan assembly with 30-day workshop verification.',
    },
  ];

  for (const part of sampleParts) {
    await db.collection('usedParts').updateOne(
      { title: part.title },
      { $setOnInsert: { ...part, createdAt: now, updatedAt: now } },
      { upsert: true }
    );
  }

  // Module 2 — Member A: Seed Sample Financing Products & Insurance Policies
  for (const fp of SAMPLE_FINANCING_PRODUCTS) {
    await db.collection('financingProducts').updateOne(
      { code: fp.code },
      { $setOnInsert: { ...fp, createdAt: now, updatedAt: now } },
      { upsert: true }
    );
  }
  for (const ip of SAMPLE_INSURANCE_POLICIES) {
    await db.collection('insurancePolicies').updateOne(
      { code: ip.code },
      { $setOnInsert: { ...ip, createdAt: now, updatedAt: now } },
      { upsert: true }
    );
  }

  // Module 2 — Member B: Seed 150-Point Inspection Template & Sample Digital Inspection
  await db.collection('inspectionTemplates').updateOne(
    { version: INSPECTION_TEMPLATE_150.version },
    { $setOnInsert: { ...INSPECTION_TEMPLATE_150, active: true, createdAt: now } },
    { upsert: true }
  );

  if (crownVehicle) {
    const vid = String(crownVehicle._id);
    const existingDigital = await db.collection('digitalInspections').findOne({ referenceCode: 'MS-INSP-2026-CROWN01' });
    if (!existingDigital) {
      const responses = createInitialResponses().map((item, idx) => {
        if (item.code === 'EXT-01') {
          return { ...item, status: 'Minor Issue', notes: 'Light stone chip on lower front bumper lip.' };
        }
        if (item.code === 'TIR-01' || item.code === 'TIR-02') {
          return { ...item, status: 'Minor Issue', notes: 'Front tires at 5.2 mm tread; rotation advised at 20,000 km.' };
        }
        if (item.code === 'TRN-04' || item.code === 'DOC-10') {
          return { ...item, status: 'Not Applicable', notes: 'Automatic hybrid personal vehicle.' };
        }
        if (idx >= 145) {
          return { ...item, status: 'Not Inspected', notes: 'Exhaust undercarriage lift check deferred to next service.' };
        }
        return { ...item, status: 'Passed', notes: 'Verified within manufacturer tolerance.' };
      });
      const summary = computeInspectionSummary(responses);
      const insDoc = {
        vehicleId: vid,
        vehicleLabel: '2023 Toyota Crown RS Advance (DHAKA METRO-GA-39-4821)',
        vehicleImageUrl: '/images/car-sedan.jpg',
        templateVersion: INSPECTION_TEMPLATE_150.version,
        referenceCode: 'MS-INSP-2026-CROWN01',
        inspectionDate: new Date(now.getTime() - 10 * 86400000),
        mileageKm: 14200,
        inspectorId: userIds.garage,
        inspectorName: 'Precision MotoCare',
        inspectorRole: 'garage',
        inspectorOrganization: 'Precision MotoCare — Gulshan',
        notes: 'Comprehensive pre-purchase 150-point inspection conducted at Gulshan bay. Hybrid battery cells balanced at 96% SOH.',
        supportingImages: ['/images/car-sedan.jpg'],
        responses,
        summary,
        status: 'submitted',
        submittedAt: new Date(now.getTime() - 10 * 86400000),
        createdAt: new Date(now.getTime() - 10 * 86400000),
        updatedAt: new Date(now.getTime() - 10 * 86400000),
      };
      const insRes = await db.collection('digitalInspections').insertOne(insDoc);
      await db.collection('inspectionReports').updateOne(
        { reportId: 'MSR-2026-CROWN01' },
        {
          $setOnInsert: {
            reportId: 'MSR-2026-CROWN01',
            verificationCode: 'MS-INSP-2026-CROWN01',
            reportVersion: '1.0',
            inspectionId: String(insRes.insertedId),
            vehicleId: vid,
            vehicleLabel: insDoc.vehicleLabel,
            generatedBy: userIds.garage,
            generatedByName: 'Precision MotoCare',
            generatedAt: new Date(now.getTime() - 10 * 86400000),
            summary,
          },
        },
        { upsert: true }
      );
    }
  }

  // Seed Active Motor Insurance Policy for renewal & FNOL claim demo
  if (crownVehicle) {
    await db.collection('userInsurancePolicies').updateOne(
      { policyNumber: 'POL-2026-CROWN01' },
      {
        $setOnInsert: {
          policyNumber: 'POL-2026-CROWN01',
          holderId: userIds.buyer,
          holderName: 'Farhan Ahmed',
          holderEmail: 'buyer@motosheba.com',
          holderPhone: '+8801711000004',
          vehicleId: String(crownVehicle._id),
          vehicleLabel: '2023 Toyota Crown RS Advance (DHAKA METRO-GA-39-4821)',
          registrationNumber: 'DHAKA METRO-GA-39-4821',
          providerName: 'Green Shield Motor Insurance',
          planName: 'Comprehensive Plus Shield',
          coverageType: 'comprehensive',
          annualPremiumBdt: 168500,
          deductibleBdt: 5000,
          durationMonths: 12,
          coverageSummary: 'Collision, fire, theft, flood, third-party liability, and 24+ cashless workshops.',
          exclusionsSummary: 'Unlicensed driving, normal wear & tear, unendorsed commercial use.',
          startDate: new Date(now.getTime() - 345 * 86400000).toISOString().split('T')[0],
          renewalDate: new Date(now.getTime() + 20 * 86400000).toISOString().split('T')[0], // due in 20 days
          status: 'active',
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true }
    );
  }

  // Link seeded mechanic account to Gulshan garage
  if (gulshanGarage && userIds.mechanic) {
    await db.collection('mechanics').updateOne(
      { garageId: String(gulshanGarage._id), userId: userIds.mechanic },
      {
        $setOnInsert: {
          garageId: String(gulshanGarage._id),
          userId: userIds.mechanic,
          name: 'Kamrul Hasan',
          specialty: 'Hybrid & OBD-II Specialist',
          hourlyRate: 1200,
          active: true,
          createdAt: now,
        },
      },
      { upsert: true }
    );
  }

  console.log('[seed] MotoSheba database seeded successfully!');
  console.log('[seed] Demo login password for all roles: demo1234');
  console.log('[seed] Accounts: admin@motosheba.com | dealer@motosheba.com | seller@motosheba.com | buyer@motosheba.com | garage@motosheba.com | mechanic@motosheba.com | provider@motosheba.com');
  const client = await getClient();
  await client.close();
}

seed().catch((err) => {
  console.error('[seed] Failed:', err);
  process.exit(1);
});
