// api/matcher/insurance-policies.js — Member A: GET/POST/PATCH /api/matcher/insurance-policies
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, getSessionUser, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');
const {
  SAMPLE_INSURANCE_POLICIES,
  VEHICLE_CATEGORIES,
} = require('../../lib/matcher-member-a');

async function ensureSampleInsurancePolicies(collection) {
  const count = await collection.countDocuments();
  if (count === 0) {
    const now = new Date();
    for (const p of SAMPLE_INSURANCE_POLICIES) {
      await collection.updateOne(
        { code: p.code },
        { $setOnInsert: { ...p, createdAt: now, updatedAt: now } },
        { upsert: true }
      );
    }
  }
}

module.exports = async function handler(req, res) {
  const policies = await col('insurancePolicies');
  await ensureSampleInsurancePolicies(policies);

  if (req.method === 'GET') {
    const session = getSessionUser(req);
    const includeInactive =
      req.query && req.query.includeInactive === 'true' && session && ['admin', 'provider'].includes(session.role);
    const filter = includeInactive ? {} : { active: { $ne: false } };
    const items = await policies.find(filter).sort({ createdAt: -1 }).toArray();
    return res.status(200).json({ items });
  }

  if (req.method === 'POST') {
    const actor = await requireAuth(req, res, ['provider', 'admin']);
    if (!actor) return;

    try {
      const body = await readJsonBody(req);
      const providerName = sanitize(body.providerName, 120);
      const policyName = sanitize(body.policyName, 120);
      if (!providerName || !policyName) {
        return res.status(400).json({ error: 'Insurance provider name and policy name are required.' });
      }

      const coverageType = ['comprehensive', 'zero_depreciation', 'third_party'].includes(body.coverageType)
        ? body.coverageType
        : 'comprehensive';
      const supportedCategories = Array.isArray(body.supportedCategories)
        ? body.supportedCategories.filter((c) => VEHICLE_CATEGORIES.includes(c))
        : ['sedan', 'suv', 'hatchback'];
      const rules = body.premiumRules || {};
      const now = new Date();

      const doc = {
        code: sanitize(body.code || `INS-${Date.now()}`, 40).toUpperCase(),
        providerName,
        policyName,
        coverageType,
        supportedCategories: supportedCategories.length ? supportedCategories : ['sedan'],
        supportedUsages: Array.isArray(body.supportedUsages) && body.supportedUsages.length
          ? body.supportedUsages
          : ['personal'],
        maxVehicleAge: Math.round(clampNumber(body.maxVehicleAge, 1, 30, 12)),
        minYear: Math.round(clampNumber(body.minYear, 1995, 2027, 2014)),
        coverageAmountPct: Number(clampNumber(body.coverageAmountPct, 10, 100, 100).toFixed(1)),
        deductibleAmount: Math.round(clampNumber(body.deductibleAmount, 0, 500000, 15000)),
        policyDurationMonths: Math.round(clampNumber(body.policyDurationMonths, 6, 36, 12)),
        premiumRules: {
          baseRatePct: Number(clampNumber(rules.baseRatePct, 0.1, 15, 2.0).toFixed(2)),
          ageLoadingPerYearPct: Number(clampNumber(rules.ageLoadingPerYearPct, 0, 2, 0.05).toFixed(2)),
          maxAgeLoadingPct: Number(clampNumber(rules.maxAgeLoadingPct, 0, 5, 0.55).toFixed(2)),
          ccTiers: Array.isArray(rules.ccTiers) && rules.ccTiers.length > 0
            ? rules.ccTiers
            : [
                { maxCc: 1500, surcharge: 1200 },
                { maxCc: 2000, surcharge: 2400 },
                { maxCc: 9999, surcharge: 4500 },
              ],
          commercialLoadingPct: Number(clampNumber(rules.commercialLoadingPct, 0, 5, 0.5).toFixed(2)),
          minPremium: Math.round(clampNumber(rules.minPremium, 1000, 200000, 8000)),
          vatPct: 15,
          stampDuty: 500,
          ncbMaxPct: Math.round(clampNumber(rules.ncbMaxPct, 0, 50, 25)),
        },
        exclusions: Array.isArray(body.exclusions)
          ? body.exclusions.map((x) => sanitize(x, 200)).filter(Boolean)
          : ['Normal wear and tear', 'Unlicensed driving'],
        requiredDocuments: Array.isArray(body.requiredDocuments)
          ? body.requiredDocuments.map((d) => sanitize(d, 160)).filter(Boolean)
          : ['BRTA Registration Certificate', 'Tax Token & Fitness', 'Owner NID'],
        cashlessGarages: Math.round(clampNumber(body.cashlessGarages, 0, 500, 15)),
        claimSlaDays: Math.round(clampNumber(body.claimSlaDays, 1, 30, 5)),
        active: body.active !== false,
        isSampleData: Boolean(body.isSampleData),
        createdBy: actor.id,
        createdAt: now,
        updatedAt: now,
      };

      const result = await policies.insertOne(doc);
      doc._id = result.insertedId;

      await writeAuditLog({
        actorId: actor.id,
        actorRole: actor.role,
        action: 'matcher.insurance_policy.create',
        targetId: result.insertedId,
        targetType: 'insurancePolicy',
        details: { providerName, policyName, coverageType },
      });

      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  if (req.method === 'PATCH') {
    const actor = await requireAuth(req, res, ['provider', 'admin']);
    if (!actor) return;

    try {
      const body = await readJsonBody(req);
      const oid = toObjectId(body.id || body.policyId);
      if (!oid) return res.status(400).json({ error: 'Valid policy id is required.' });

      const updates = { updatedAt: new Date() };
      if (typeof body.active === 'boolean') updates.active = body.active;
      if (body.deductibleAmount !== undefined) updates.deductibleAmount = Math.round(clampNumber(body.deductibleAmount, 0, 500000, 15000));
      if (body.maxVehicleAge !== undefined) updates.maxVehicleAge = Math.round(clampNumber(body.maxVehicleAge, 1, 30, 12));

      const result = await policies.updateOne({ _id: oid }, { $set: updates });
      if (!result.matchedCount) return res.status(404).json({ error: 'Insurance policy not found.' });

      await writeAuditLog({
        actorId: actor.id,
        actorRole: actor.role,
        action: 'matcher.insurance_policy.update',
        targetId: oid,
        targetType: 'insurancePolicy',
        details: updates,
      });

      const updated = await policies.findOne({ _id: oid });
      return res.status(200).json({ item: updated });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
