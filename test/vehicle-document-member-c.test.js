const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseVehicleDocument, extractScannedDocument } = require('../lib/vehicle-document-member-c');

test('extracts registration fields on the same line or the following line', () => {
  const result = parseVehicleDocument([
    'Name of Owner:', 'Sample Owner', 'Chassis No.: AZSH20–1048291',
    'Registration No: DHAKA METRO-GA-39-4821', 'Date of Issue: 2025-01-20',
  ].join('\n'), 'registration_certificate');

  assert.deepEqual(result.extracted, {
    ownerName: 'Sample Owner', chassisNo: 'AZSH20-1048291',
    registrationNo: 'DHAKA METRO-GA-39-4821', issueDate: '2025-01-20', expiryDate: null,
  });
  assert.deepEqual(result.flags, []);
});

test('normalizes Bangla digits for tax token fields and preserves the original reading', () => {
  const result = parseVehicleDocument('রেজিস্ট্রেশন নম্বর: ঢাকা মেট্রো-গ-১২-৩৪৫৬\nমেয়াদ পর্যন্ত: ৩১/১২/২০২৬', 'tax_token');
  assert.equal(result.extracted.registrationNo, 'ঢাকা মেট্রো-গ-12-3456');
  assert.equal(result.extracted.expiryDate, '2026-12-31');
  assert.equal(result.evidence.expiryDate, '৩১/১২/২০২৬');
  assert.deepEqual(result.flags, []);
});

test('flags conflicting readings and rejects invalid calendar dates', () => {
  const result = parseVehicleDocument([
    'Registration Number: DHAKA METRO-GA-11-2233',
    'Registration Number: DHAKA METRO-GA-22-3344',
    'Valid Until: 31/02/2026',
  ].join('\n'), 'fitness_certificate');
  assert.equal(result.extracted.registrationNo, null);
  assert.equal(result.extracted.expiryDate, null);
  assert.deepEqual(result.flags.map(flag => flag.code), ['AMBIGUOUS_registrationNo', 'UNREADABLE_expiryDate']);
});

test('requires a supported type, explicit consent, and bounded readable OCR text', () => {
  const body = { documentType: 'tax_token', ocrText: 'Valid Until: 12/03/2027', consent: true };
  assert.throws(() => extractScannedDocument({ ...body, documentType: 'unknown' }), { statusCode: 400 });
  assert.throws(() => extractScannedDocument({ ...body, consent: 'true' }), { statusCode: 400 });
  assert.throws(() => extractScannedDocument({ ...body, ocrText: null }), { statusCode: 400 });
  assert.throws(() => extractScannedDocument({ ...body, ocrText: ' … ' }), { statusCode: 422 });
  assert.throws(() => extractScannedDocument({ ...body, ocrText: 'A'.repeat(50_001) }), { statusCode: 413 });
});

test('converts browser OCR text into a review record without saving the input', () => {
  const result = extractScannedDocument({
    documentType: 'fitness_certificate',
    ocrText: 'Registration No: DHAKA METRO-GA-11-2233\n\nValid Until: 12/03/2027\nUnrelated text',
    consent: true,
  });
  assert.equal(result.source, 'tesseract_browser');
  assert.equal(result.extracted.registrationNo, 'DHAKA METRO-GA-11-2233');
  assert.equal(result.extracted.expiryDate, '2027-03-12');
  assert.equal(Object.hasOwn(result, 'ocrText'), false);
});
