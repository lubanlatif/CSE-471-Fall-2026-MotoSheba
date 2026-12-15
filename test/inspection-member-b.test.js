// test/inspection-member-b.test.js — Automated tests for Member B: 150-Point Digital Inspection & PDF Exporter
const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  INSPECTION_TEMPLATE_150,
  createInitialResponses,
  mergeResponses,
  computeInspectionSummary,
  validateImageRef,
  compareInspections,
} = require('../lib/inspection-member-b');
const { generateInspectionPdfBuffer } = require('../lib/inspection-pdf-member-b');

test('150-point inspection checklist has exactly 150 unique items across 12 categories', () => {
  assert.equal(INSPECTION_TEMPLATE_150.totalItems, 150);
  assert.equal(INSPECTION_TEMPLATE_150.items.length, 150);
  assert.equal(INSPECTION_TEMPLATE_150.categories.length, 12);
  const uniqueIds = new Set(INSPECTION_TEMPLATE_150.items.map((i) => i.itemId));
  assert.equal(uniqueIds.size, 150);
});

test('initializes all 150 items as Not Inspected and never artificially marks them Passed', () => {
  const responses = createInitialResponses();
  assert.equal(responses.length, 150);
  assert.ok(responses.every((r) => r.status === 'Not Inspected'));

  const summary = computeInspectionSummary(responses);
  assert.equal(summary.totalPoints, 150);
  assert.equal(summary.passedPoints, 0);
  assert.equal(summary.notInspectedPoints, 150);
  assert.equal(summary.completionPercentage, 0);
});

test('distinguishes completion percentage from condition findings and captures critical issues', () => {
  const base = createInitialResponses();
  const { responses, errors } = mergeResponses(base, [
    { itemId: 'EXT-01', status: 'Passed', notes: 'Clean bumper' },
    { itemId: 'BRK-01', status: 'Major Issue', notes: 'Front pads worn below 2mm' },
    { itemId: 'ENG-05', status: 'Minor Issue', notes: 'Oil dark, change due' },
    { itemId: 'TRN-04', status: 'Not Applicable', notes: 'Automatic transmission' },
  ]);
  assert.equal(errors.length, 0);

  const summary = computeInspectionSummary(responses);
  assert.equal(summary.inspectedPoints, 4);
  assert.equal(summary.passedPoints, 1);
  assert.equal(summary.minorIssues, 1);
  assert.equal(summary.majorIssues, 1);
  assert.equal(summary.notApplicablePoints, 1);
  assert.equal(summary.notInspectedPoints, 146);
  assert.equal(summary.completionPercentage, 2.7);
  // Both BRK-01 (Major) and ENG-05 (critical Minor) appear in criticalFindings
  assert.equal(summary.criticalFindings.length, 2);
  assert.match(summary.assessmentNotice, /does not automatically classify/i);
});

test('validates supporting image references and rejects oversized or invalid formats', () => {
  assert.equal(validateImageRef('/images/car-sedan.jpg').valid, true);
  assert.equal(validateImageRef('data:image/png;base64,iVBORw0KGgo=').valid, true);
  assert.equal(validateImageRef('javascript:alert(1)').valid, false);
  assert.equal(validateImageRef('data:image/svg+xml;base64,PHN2Zz4=').valid, false);
  assert.equal(validateImageRef('data:image/jpeg;base64,' + 'A'.repeat(360000)).valid, false);
});

test('compares two historical inspections and detects status changes and mileage delta', () => {
  const r1 = createInitialResponses();
  const r2 = createInitialResponses();
  r1[0].status = 'Passed';
  r2[0].status = 'Minor Issue';

  const cmp = compareInspections(
    { _id: '1', referenceCode: 'MS-1', inspectionDate: '2026-01-01', mileageKm: 12000, responses: r1 },
    { _id: '2', referenceCode: 'MS-2', inspectionDate: '2026-06-01', mileageKm: 16500, responses: r2 }
  );
  assert.equal(cmp.mileageDeltaKm, 4500);
  assert.equal(cmp.totalChangedItems, 1);
  assert.equal(cmp.changes[0].previousStatus, 'Passed');
  assert.equal(cmp.changes[0].currentStatus, 'Minor Issue');
});

test('generates a valid multi-page PDF buffer for a 150-point inspection report', async () => {
  const responses = createInitialResponses();
  responses[0].status = 'Passed';
  responses[0].notes = 'Factory paint verified';
  responses[50].status = 'Major Issue';
  responses[50].notes = 'Brake pad replacement required';

  const summary = computeInspectionSummary(responses);
  const pdfBuf = await generateInspectionPdfBuffer({
    inspection: {
      vehicleLabel: '2023 Toyota Crown RS Advance (DHAKA METRO-GA-39-4821)',
      vehicleImageUrl: '/images/car-sedan.jpg',
      referenceCode: 'MS-INSP-TEST-001',
      inspectionDate: new Date('2026-10-01'),
      mileageKm: 14200,
      inspectorName: 'Precision MotoCare',
      inspectorRole: 'garage',
      inspectorOrganization: 'Precision MotoCare — Gulshan',
      notes: 'Test inspection PDF generation.',
      status: 'submitted',
      responses,
      summary,
    },
    vehicle: {
      make: 'Toyota',
      model: 'Crown RS Advance',
      year: 2023,
      registrationNumber: 'DHAKA METRO-GA-39-4821',
      chassisNo: 'AZSH20-1048291',
      mileageKm: 14200,
    },
    history: {
      dataSources: ['MotoSheba Vehicles Registry'],
      registrationInfo: {
        taxTokenExpiry: '2027-05-01',
        fitnessExpiry: '2027-07-01',
        insuranceExpiry: '2027-03-01',
      },
      documentVerificationMilestones: [],
      documentVerificationNotice: 'No recorded information available',
      garageServiceHistory: [],
      garageServiceNotice: 'No recorded information available',
      previousInspections: [],
      previousInspectionsNotice: 'No recorded information available',
      mileageHistory: [{ date: new Date('2026-10-01'), mileageKm: 14200, source: 'Digital Inspection' }],
    },
    reportMeta: {
      reportId: 'MSR-TEST-001',
      verificationCode: 'MS-INSP-TEST-001',
      reportVersion: '1.0',
      generatedAt: new Date(),
    },
  });

  assert.ok(Buffer.isBuffer(pdfBuf));
  assert.ok(pdfBuf.length > 5000, `Expected PDF > 5KB, got ${pdfBuf.length}`);
  assert.equal(pdfBuf.subarray(0, 5).toString('utf8'), '%PDF-');
});
