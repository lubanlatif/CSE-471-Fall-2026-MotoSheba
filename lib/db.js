// lib/db.js — Cached MongoClient singleton + 13-collection index manager for MotoSheba
const { MongoClient, ObjectId } = require('mongodb');

let cachedClient = global._msMongoClient || null;
let cachedPromise = global._msMongoPromise || null;
let indexesEnsured = global._msIndexesEnsured || false;

function getConfig() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI environment variable is required.');
  const dbName = process.env.MONGODB_DB || 'motosheba';
  return { uri, dbName };
}

async function getClient() {
  if (cachedClient) return cachedClient;
  if (cachedPromise) return cachedPromise;

  const { uri } = getConfig();
  const client = new MongoClient(uri, {
    maxPoolSize: 5,
    maxIdleTimeMS: 20000,
    serverSelectionTimeoutMS: 8000,
    connectTimeoutMS: 8000,
  });

  client.on('close', () => {
    cachedClient = null;
    cachedPromise = null;
    global._msMongoClient = null;
    global._msMongoPromise = null;
  });

  cachedPromise = client.connect().then((c) => {
    cachedClient = c;
    global._msMongoClient = c;
    return c;
  }).catch((err) => {
    cachedClient = null;
    cachedPromise = null;
    global._msMongoClient = null;
    global._msMongoPromise = null;
    throw err;
  });
  global._msMongoPromise = cachedPromise;
  return cachedPromise;
}

async function getDb() {
  const { dbName } = getConfig();
  const client = await getClient();
  const db = client.db(dbName);
  if (!indexesEnsured) {
    indexesEnsured = true;
    global._msIndexesEnsured = true;
    ensureIndexes(db).catch(() => {});
  }
  return db;
}

async function col(name) {
  const db = await getDb();
  return db.collection(name);
}

function toObjectId(id) {
  if (!id) return null;
  if (id instanceof ObjectId) return id;
  if (typeof id === 'string' && ObjectId.isValid(id)) return new ObjectId(id);
  return null;
}

async function ensureIndexes(db) {
  await Promise.all([
    db.collection('notifications').createIndex({ userId: 1, createdAt: -1 }),
    db.collection('notifications').createIndex({ nextAttempt: 1 }),
    db.collection('applications').createIndex({ type: 1, status: 1, renewalDate: 1 }),
    db.collection('users').createIndex({ email: 1 }, { unique: true }),
    db.collection('profiles').createIndex({ userId: 1 }, { unique: true }),
    db.collection('listings').createIndex({ title: 'text', description: 'text', make: 'text', model: 'text' }),
    db.collection('listings').createIndex({ make: 1, model: 1, price: 1 }),
    db.collection('listings').createIndex({ sellerId: 1, status: 1 }),
    db.collection('inquiries').createIndex({ listingId: 1, buyerId: 1 }),
    db.collection('reservations').createIndex({ listingId: 1, buyerId: 1 }),
    db.collection('auditLogs').createIndex({ at: -1 }),
    db.collection('providers').createIndex({ type: 1 }),
    db.collection('applications').createIndex({ applicantId: 1, type: 1 }),
    db.collection('applications').createIndex({ providerId: 1, status: 1 }),
    db.collection('documents').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection('garages').createIndex({ city: 1 }),
    db.collection('bookings').createIndex({ garageId: 1, buyerId: 1 }),
    db.collection('complaints').createIndex({ raisedBy: 1, status: 1 }),
    db.collection('aiFlags').createIndex({ documentId: 1, reviewStatus: 1 }),
    db.collection('payments').createIndex({ invoiceNumber: 1 }, { unique: true }),
    db.collection('payments').createIndex({ userId: 1, createdAt: -1 }),
    db.collection('vehicles').createIndex({ ownerId: 1, createdAt: -1 }),
    db.collection('vehicles').createIndex({ registrationNumber: 1 }, { unique: true, sparse: true }),
    db.collection('serviceRecords').createIndex({ vehicleId: 1, serviceDate: -1 }),
    db.collection('vehicleInspections').createIndex({ vehicleId: 1, inspectionDate: -1 }),
    db.collection('maintenanceBaselines').createIndex({ vehicleId: 1 }, { unique: true }),
    db.collection('subscriptions').createIndex({ userId: 1, createdAt: -1 }),
    db.collection('sosDispatches').createIndex({ userId: 1, status: 1 }),
    db.collection('usedParts').createIndex({ status: 1, createdAt: -1 }),
    // Module 2 — Member A (Financing & Insurance Matcher)
    db.collection('financialProfiles').createIndex({ userId: 1 }, { unique: true }),
    db.collection('financingProducts').createIndex({ code: 1 }, { unique: true, sparse: true }),
    db.collection('financingProducts').createIndex({ active: 1, institutionName: 1 }),
    db.collection('insurancePolicies').createIndex({ code: 1 }, { unique: true, sparse: true }),
    db.collection('insurancePolicies').createIndex({ active: 1, providerName: 1 }),
    db.collection('matchingResults').createIndex({ userId: 1, createdAt: -1 }),
    db.collection('matchingResults').createIndex({ vehicleRefId: 1 }),
    // Module 2 — Member B (150-Point Digital Inspection & History Exporter)
    db.collection('inspectionTemplates').createIndex({ version: 1 }, { unique: true }),
    db.collection('digitalInspections').createIndex({ vehicleId: 1, inspectionDate: -1 }),
    db.collection('digitalInspections').createIndex({ inspectorId: 1, status: 1 }),
    db.collection('digitalInspections').createIndex({ referenceCode: 1 }, { unique: true, sparse: true }),
    db.collection('inspectionReports').createIndex({ reportId: 1 }, { unique: true }),
    db.collection('inspectionReports').createIndex({ inspectionId: 1, generatedAt: -1 }),
    db.collection('inspectionReports').createIndex({ vehicleId: 1, generatedAt: -1 }),
    // Ecosystem 8-Feature Collections
    db.collection('serviceBays').createIndex({ garageId: 1, code: 1 }, { unique: true }),
    db.collection('mechanics').createIndex({ garageId: 1, userId: 1 }),
    db.collection('appointments').createIndex({ garageId: 1, date: 1, startTime: 1 }),
    db.collection('appointments').createIndex({ customerId: 1, createdAt: -1 }),
    db.collection('calendarEvents').createIndex({ appointmentId: 1 }, { unique: true, sparse: true }),
    db.collection('repairOrders').createIndex({ garageId: 1, status: 1, createdAt: -1 }),
    db.collection('repairOrders').createIndex({ customerId: 1, createdAt: -1 }),
    db.collection('repairOrders').createIndex({ assignedMechanicId: 1, status: 1 }),
    db.collection('vehicleJobCards').createIndex({ repairOrderId: 1 }, { unique: true }),
    db.collection('laborRecords').createIndex({ repairOrderId: 1, createdAt: -1 }),
    db.collection('partsUsage').createIndex({ repairOrderId: 1, createdAt: -1 }),
    db.collection('invoices').createIndex({ invoiceNumber: 1 }, { unique: true }),
    db.collection('invoices').createIndex({ repairOrderId: 1 }),
    db.collection('invoices').createIndex({ customerId: 1, createdAt: -1 }),
    db.collection('garageFinancingApplications').createIndex({ garageId: 1, createdAt: -1 }),
    db.collection('garageFinancingApplications').createIndex({ status: 1, createdAt: -1 }),
    db.collection('financingDocuments').createIndex({ applicationId: 1, createdAt: -1 }),
    db.collection('vehicleLoanApplications').createIndex({ ownerId: 1, createdAt: -1 }),
    db.collection('vehicleLoanApplications').createIndex({ vehicleId: 1, status: 1 }),
    db.collection('vehicleOwnershipVerifications').createIndex({ loanApplicationId: 1 }, { unique: true }),
    db.collection('insuranceQuotes').createIndex({ customerId: 1, createdAt: -1 }),
    db.collection('insuranceClaims').createIndex({ claimNumber: 1 }, { unique: true }),
    db.collection('insuranceClaims').createIndex({ customerId: 1, createdAt: -1 }),
    db.collection('userInsurancePolicies').createIndex({ policyNumber: 1 }, { unique: true }),
    db.collection('userInsurancePolicies').createIndex({ holderId: 1, renewalDate: 1 }),
    db.collection('notifications').createIndex({ dedupeKey: 1 }, { unique: true, sparse: true }),
    db.collection('notifications').createIndex({ userId: 1, createdAt: -1 }),
    db.collection('notificationTemplates').createIndex({ eventKey: 1 }, { unique: true }),
    db.collection('notificationPreferences').createIndex({ userId: 1 }, { unique: true }),
  ]);
}

module.exports = { getClient, getDb, col, toObjectId, ObjectId, ensureIndexes };
