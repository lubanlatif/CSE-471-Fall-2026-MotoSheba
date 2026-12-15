// api/matcher/evaluate.js — Member A: POST /api/matcher/evaluate (Run Financing & Insurance Matcher)
const { col, toObjectId } = require('../../lib/db');
const { getSessionUser, writeAuditLog } = require('../../lib/auth');
const { readJsonBody } = require('../../lib/validate');
const {
  SAMPLE_FINANCING_PRODUCTS,
  SAMPLE_INSURANCE_POLICIES,
  matchFinancingProducts,
  matchInsurancePolicies,
  normalizeVehicleInput,
} = require('../../lib/matcher-member-a');

async function resolveVehicle(body, session) {
  // Reuse existing marketplace listing if listingId provided
  if (body.listingId) {
    const oid = toObjectId(body.listingId);
    if (!oid) throw new Error('Invalid listingId.');
    const listing = await (await col('listings')).findOne({ _id: oid });
    if (!listing) throw new Error('Selected marketplace listing was not found.');
    return normalizeVehicleInput({
      sourceType: 'listing',
      sourceId: String(listing._id),
      title: listing.title,
      make: listing.make,
      model: listing.model,
      price: body.vehicle?.price || listing.price,
      manufacturingYear: listing.year,
      bodyType: listing.bodyType,
      fuelType: listing.fuelType,
      condition: listing.condition,
      engineCc: listing.engineCc,
      registrationStatus: body.vehicle?.registrationStatus || (listing.condition === 'used' ? 'registered' : 'unregistered'),
      usage: body.vehicle?.usage || 'personal',
      category: body.vehicle?.category || undefined,
    });
  }

  // Reuse existing registered vehicle if vehicleId provided
  if (body.vehicleId) {
    const oid = toObjectId(body.vehicleId);
    if (!oid) throw new Error('Invalid vehicleId.');
    const v = await (await col('vehicles')).findOne({ _id: oid });
    if (!v) throw new Error('Selected registered vehicle was not found.');
    if (!v.publicPassportEnabled && (!session || (session.role !== 'admin' && v.ownerId !== session.id))) {
      throw new Error('You do not have permission to access this private vehicle record.');
    }
    return normalizeVehicleInput({
      sourceType: 'vehicle',
      sourceId: String(v._id),
      title: `${v.year} ${v.make} ${v.model}`,
      make: v.make,
      model: v.model,
      price: body.vehicle?.price || 3500000,
      manufacturingYear: v.year,
      registrationNumber: v.registrationNumber,
      registrationStatus: v.registrationNumber ? 'registered' : 'unregistered',
      condition: body.vehicle?.condition || 'used',
      engineCc: body.vehicle?.engineCc || 1500,
      usage: body.vehicle?.usage || 'personal',
      category: body.vehicle?.category || undefined,
    });
  }

  return normalizeVehicleInput(body.vehicle || {});
}

async function ensureSeeded(collection, samples) {
  const count = await collection.countDocuments();
  if (count === 0) {
    const now = new Date();
    for (const s of samples) {
      await collection.updateOne(
        { code: s.code },
        { $setOnInsert: { ...s, createdAt: now, updatedAt: now } },
        { upsert: true }
      );
    }
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const body = await readJsonBody(req);
    const session = getSessionUser(req);
    const mode = ['financing', 'insurance', 'both'].includes(body.mode) ? body.mode : 'both';

    const vehicle = await resolveVehicle(body, session);
    if (!vehicle.price || vehicle.price < 50000) {
      return res.status(400).json({ error: 'Vehicle price (minimum ৳50,000) is required for matching.' });
    }

    const finCol = await col('financingProducts');
    const insCol = await col('insurancePolicies');
    await Promise.all([
      ensureSeeded(finCol, SAMPLE_FINANCING_PRODUCTS),
      ensureSeeded(insCol, SAMPLE_INSURANCE_POLICIES),
    ]);

    let financingResult = null;
    let insuranceResult = null;

    if (mode === 'financing' || mode === 'both') {
      let profileInput = body.profile || null;
      if (!profileInput && session) {
        profileInput = await (await col('financialProfiles')).findOne({ userId: session.id });
      }
      const activeProducts = await finCol.find({ active: { $ne: false } }).toArray();
      financingResult = matchFinancingProducts(profileInput || {}, vehicle, activeProducts);
    }

    if (mode === 'insurance' || mode === 'both') {
      const activePolicies = await insCol.find({ active: { $ne: false } }).toArray();
      insuranceResult = matchInsurancePolicies(vehicle, body.insurancePreferences || {}, activePolicies);
    }

    let historyId = null;
    if (session && body.saveHistory !== false) {
      const historyCol = await col('matchingResults');
      const now = new Date();
      const topFinancing = financingResult?.results?.[0] || null;
      const topInsurance = insuranceResult?.results?.[0] || null;
      const historyDoc = {
        userId: session.id,
        userRole: session.role,
        mode,
        vehicleRefId: vehicle.sourceId,
        vehicleSourceType: vehicle.sourceType,
        vehicleSnapshot: vehicle,
        profileSnapshot: financingResult?.profile || null,
        insurancePreferences: insuranceResult?.preferences || null,
        financingSummary: financingResult?.summary || null,
        insuranceSummary: insuranceResult?.summary || null,
        topFinancingMatch: topFinancing
          ? {
              productName: topFinancing.productName,
              institutionName: topFinancing.institutionName,
              eligibilityStatus: topFinancing.eligibilityStatus,
              matchScore: topFinancing.matchScore,
              monthlyEmi: topFinancing.financingSummary.monthlyEmi,
            }
          : null,
        topInsuranceMatch: topInsurance
          ? {
              policyName: topInsurance.policyName,
              providerName: topInsurance.providerName,
              eligibilityStatus: topInsurance.eligibilityStatus,
              matchScore: topInsurance.matchScore,
              estimatedPremium: topInsurance.estimatedPremium,
            }
          : null,
        createdAt: now,
      };
      const ins = await historyCol.insertOne(historyDoc);
      historyId = String(ins.insertedId);

      await writeAuditLog({
        actorId: session.id,
        actorRole: session.role,
        action: 'matcher.evaluate',
        targetId: ins.insertedId,
        targetType: 'matchingResult',
        details: {
          mode,
          vehicleTitle: vehicle.title,
          eligibleFinancing: financingResult?.summary?.eligibleCount ?? 0,
          eligibleInsurance: insuranceResult?.summary?.eligibleCount ?? 0,
        },
      });
    }

    return res.status(200).json({
      evaluatedAt: new Date().toISOString(),
      historyId,
      vehicle,
      financing: financingResult,
      insurance: insuranceResult,
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
