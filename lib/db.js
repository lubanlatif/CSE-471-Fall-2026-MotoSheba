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
  ]);
}

module.exports = { getClient, getDb, col, toObjectId, ObjectId, ensureIndexes };
