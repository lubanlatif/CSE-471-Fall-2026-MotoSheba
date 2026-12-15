// test/ecosystem-features.test.js — Automated verification for the 8 MotoSheba Ecosystem Features
const test = require('node:test');
const assert = require('node:assert/strict');

const { validateAttachment, validateAttachmentList, MAX_FILE_BYTES } = require('../lib/fileValidation');
const { checkRateLimit } = require('../lib/rateLimit');
const { haversineKm, geocodeLocation, buildDirectionsUrl } = require('../lib/googleMaps');
const { buildEventPayload, createCalendarEvent, deleteCalendarEvent } = require('../lib/googleCalendar');
const { renderTemplate, DEFAULT_TEMPLATES } = require('../lib/notifications/engine');
const { sendEmail } = require('../lib/notifications/emailAdapter');
const { normalizeBDPhone, sendSMS } = require('../lib/smsHelper');
const { getPayStationConfig, initiatePayStationPayment, refundPayStationTransaction } = require('../lib/paystation');
const { REPAIR_ORDER_STAGES, sanitizeForCustomer } = require('../api/workshop/orders/index');
const { GARAGE_FINANCING_STATUSES } = require('../api/garage-financing/index');
const { VEHICLE_LOAN_STATUSES } = require('../api/vehicle-loans/index');
const { CLAIM_STAGES } = require('../api/insurance/claims');
const { VALID_ROLES } = require('../lib/auth');

test('RBAC includes mechanic role alongside customer, garage, provider, and admin roles', () => {
  for (const r of ['buyer', 'seller', 'dealer', 'garage', 'mechanic', 'provider', 'admin']) {
    assert.ok(VALID_ROLES.includes(r), `Expected role ${r} in VALID_ROLES`);
  }
});

test('Feature 1: Google Calendar adapter builds Asia/Dhaka event payload and falls back cleanly to mock mode', async () => {
  const appt = {
    _id: '65f000000000000000000001',
    garageId: '65f000000000000000000002',
    garageName: 'Precision MotoCare — Gulshan',
    garageAddress: 'Road 113/A, Gulshan 2, Dhaka',
    customerName: 'Farhan Ahmed',
    customerPhone: '+8801711000004',
    vehicleInfo: '2023 Toyota Crown',
    serviceName: 'Hybrid Battery & OBD-II Diagnostics',
    date: '2026-12-20',
    startTime: '10:00',
    endTime: '11:00',
    bayName: 'Bay 1',
    mechanicName: 'Kamrul Hasan',
    status: 'confirmed',
  };
  const payload = buildEventPayload(appt);
  assert.equal(payload.start.dateTime, '2026-12-20T10:00:00+06:00');
  assert.equal(payload.end.dateTime, '2026-12-20T11:00:00+06:00');
  assert.equal(payload.start.timeZone, 'Asia/Dhaka');

  const created = await createCalendarEvent(appt);
  assert.equal(created.ok, true);
  assert.ok(created.externalEventId);

  const deleted = await deleteCalendarEvent(created.externalEventId);
  assert.equal(deleted.ok, true);
  assert.equal(deleted.syncStatus, 'cancelled_synced');
});

test('Feature 2 & 4: File validation rejects disallowed types/sizes and never auto-verifies uploads', () => {
  const badExt = validateAttachment({ fileName: 'malware.exe', url: 'https://example.com/a.exe' });
  assert.equal(badExt.ok, false);

  const tooBig = validateAttachment({ fileName: 'invoice.pdf', url: 'https://example.com/inv.pdf', sizeBytes: MAX_FILE_BYTES + 10 });
  assert.equal(tooBig.ok, false);

  const good = validateAttachment({
    fileName: 'supplier-invoice.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 120000,
    url: 'https://example.com/supplier-invoice.pdf',
    verificationStatus: 'verified', // attempt to spoof self-verification
  });
  assert.equal(good.ok, true);
  assert.equal(good.normalized.verificationStatus, 'pending_verification');

  const listCheck = validateAttachmentList([good.normalized]);
  assert.equal(listCheck.ok, true);
  assert.equal(listCheck.items.length, 1);
});

test('Feature 2 & 4: Garage financing and vehicle-backed loan lifecycles include all required statuses', () => {
  assert.deepEqual(GARAGE_FINANCING_STATUSES, [
    'Draft',
    'Submitted',
    'Under Review',
    'Additional Information Required',
    'Approved',
    'Rejected',
    'Disbursed',
  ]);
  assert.deepEqual(VEHICLE_LOAN_STATUSES, [
    'Draft',
    'Submitted',
    'Ownership Verification',
    'Document Verification',
    'Lender Review',
    'Approved',
    'Rejected',
    'Completed',
  ]);
});

test('Feature 3: Geolocation Haversine distance, manual Bangladesh gazetteer fallback, and directions URL', async () => {
  const distKm = haversineKm(23.7925, 90.4078, 23.7638, 90.3995); // Gulshan to Tejgaon
  assert.ok(distKm > 2 && distKm < 5, `Expected ~3.3 km, got ${distKm}`);

  const geo = await geocodeLocation('Gulshan, Dhaka');
  assert.ok(geo && geo.lat && geo.lng);

  const dirUrl = buildDirectionsUrl(23.7925, 90.4078, 23.7638, 90.3995);
  assert.ok(dirUrl.includes('google.com/maps/dir'));
  assert.ok(dirUrl.includes('23.7925'));
});

test('Feature 5: Repair order 9-stage lifecycle and customer sanitization hides internal workshop notes', () => {
  assert.deepEqual(REPAIR_ORDER_STAGES, [
    'Pending',
    'Accepted',
    'Vehicle Received',
    'Diagnosis',
    'In Progress',
    'Awaiting Parts',
    'Quality Check',
    'Completed',
    'Delivered',
  ]);
  const rawOrder = {
    orderNumber: 'RO-2026-ABC123',
    status: 'Diagnosis',
    internalNotes: [{ text: 'Confidential technician note', by: 'Kamrul' }],
    serviceRecommendations: [{ text: 'Replace cabin filter', priority: 'low' }],
  };
  const customerView = sanitizeForCustomer(rawOrder);
  assert.equal(customerView.internalNotes, undefined);
  assert.equal(customerView.serviceRecommendations.length, 1);
});

test('Feature 6: Notification engine templates, BulkBDSMS BD phone normalization, and SMTP mock fallback', async () => {
  assert.equal(normalizeBDPhone('01711000004'), '8801711000004');
  assert.equal(normalizeBDPhone('+880 1711-000004'), '8801711000004');
  assert.equal(normalizeBDPhone('12345'), null);

  const rendered = renderTemplate(DEFAULT_TEMPLATES['repair_order.status_changed'].sms, {
    vehicleInfo: '2023 Toyota Crown',
    garageName: 'Precision MotoCare',
    status: 'Quality Check',
  });
  assert.ok(rendered.includes('2023 Toyota Crown'));
  assert.ok(rendered.includes('Quality Check'));

  const smsRes = await sendSMS('01711000004', rendered);
  assert.equal(smsRes.ok, true);

  const emailRes = await sendEmail({ to: 'buyer@motosheba.com', subject: 'Test', text: 'Hello MotoSheba' });
  assert.equal(emailRes.ok, true);
});

test('Feature 7: PayStation gateway sandbox safety guard, initiation, and refund workflow', async () => {
  const cfg = getPayStationConfig();
  assert.ok(cfg.baseUrl.includes('paystation.com.bd'));

  const init = await initiatePayStationPayment({
    invoiceNumber: 'MS-TEST-001',
    amount: 3500,
    custName: 'Farhan Ahmed',
    custPhone: '01711000004',
    custEmail: 'buyer@motosheba.com',
  });
  assert.ok(init.paymentUrl);

  const refund = await refundPayStationTransaction({
    invoiceNumber: 'MS-TEST-001',
    trxId: 'TRX-001',
    amount: 3500,
    reason: 'Unit test refund',
  });
  assert.equal(refund.ok, true);
  assert.equal(refund.status, 'refunded');
});

test('Feature 8: Insurance claim 7-stage lifecycle matches specification', () => {
  assert.deepEqual(CLAIM_STAGES, [
    'Submitted',
    'Initial Review',
    'Documents Required',
    'Under Assessment',
    'Approved',
    'Rejected',
    'Settlement Processing',
    'Closed',
  ]);
});

test('Security: Rate limiter enforces max threshold within window', () => {
  const key = 'test_scope:' + Date.now();
  const r1 = checkRateLimit(key, { windowMs: 60000, max: 2 });
  const r2 = checkRateLimit(key, { windowMs: 60000, max: 2 });
  const r3 = checkRateLimit(key, { windowMs: 60000, max: 2 });
  assert.equal(r1.allowed, true);
  assert.equal(r2.allowed, true);
  assert.equal(r3.allowed, false);
  assert.ok(r3.retryAfterSec >= 1);
});
