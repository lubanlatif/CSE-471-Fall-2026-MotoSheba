// api/matcher/financing-products.js — Member A: GET/POST/PATCH /api/matcher/financing-products
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, getSessionUser, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');
const {
  SAMPLE_FINANCING_PRODUCTS,
  VEHICLE_CATEGORIES,
  EMPLOYMENT_TYPES,
} = require('../../lib/matcher-member-a');

async function ensureSampleFinancingProducts(collection) {
  const count = await collection.countDocuments();
  if (count === 0) {
    const now = new Date();
    for (const p of SAMPLE_FINANCING_PRODUCTS) {
      await collection.updateOne(
        { code: p.code },
        { $setOnInsert: { ...p, createdAt: now, updatedAt: now } },
        { upsert: true }
      );
    }
  }
}

module.exports = async function handler(req, res) {
  const products = await col('financingProducts');
  await ensureSampleFinancingProducts(products);

  if (req.method === 'GET') {
    const session = getSessionUser(req);
    const includeInactive =
      req.query && req.query.includeInactive === 'true' && session && ['admin', 'provider'].includes(session.role);
    const filter = includeInactive ? {} : { active: { $ne: false } };
    const items = await products.find(filter).sort({ interestRatePct: 1, createdAt: -1 }).toArray();
    return res.status(200).json({ items });
  }

  if (req.method === 'POST') {
    const actor = await requireAuth(req, res, ['provider', 'admin']);
    if (!actor) return;

    try {
      const body = await readJsonBody(req);
      const institutionName = sanitize(body.institutionName, 120);
      const productName = sanitize(body.productName, 120);
      if (!institutionName || !productName) {
        return res.status(400).json({ error: 'Institution name and product name are required.' });
      }

      const minAmount = Math.round(clampNumber(body.minAmount, 10000, 200000000, 300000));
      const maxAmount = Math.round(clampNumber(body.maxAmount, minAmount, 500000000, 5000000));
      const minMonthlyIncome = Math.round(clampNumber(body.minMonthlyIncome, 0, 50000000, 50000));
      const minDownPaymentPct = Number(clampNumber(body.minDownPaymentPct, 0, 80, 20).toFixed(1));
      const minVehicleAge = Math.round(clampNumber(body.minVehicleAge, 0, 25, 0));
      const maxVehicleAge = Math.round(clampNumber(body.maxVehicleAge, minVehicleAge, 30, 8));
      const interestRatePct = Number(clampNumber(body.interestRatePct, 0, 40, 11.5).toFixed(2));
      const processingFeePct = Number(clampNumber(body.processingFeePct, 0, 10, 1.0).toFixed(2));
      const minEmploymentYears = Number(clampNumber(body.minEmploymentYears, 0, 30, 1).toFixed(1));
      const maxDtiRatio = Number(clampNumber(body.maxDtiRatio, 0.2, 0.8, 0.5).toFixed(2));

      const supportedCategories = Array.isArray(body.supportedCategories)
        ? body.supportedCategories.filter((c) => VEHICLE_CATEGORIES.includes(c))
        : ['sedan', 'suv', 'hatchback'];
      const allowedEmploymentTypes = Array.isArray(body.allowedEmploymentTypes)
        ? body.allowedEmploymentTypes.filter((e) => EMPLOYMENT_TYPES.includes(e))
        : ['salaried', 'govt_service', 'business_owner', 'self_employed'];
      const availableTenures = Array.isArray(body.availableTenures) && body.availableTenures.length > 0
        ? body.availableTenures.map((t) => Math.round(clampNumber(t, 6, 120, 36))).sort((a, b) => a - b)
        : [12, 24, 36, 48, 60];
      const requiredDocuments = Array.isArray(body.requiredDocuments)
        ? body.requiredDocuments.map((d) => sanitize(d, 160)).filter(Boolean)
        : ['National ID (NID)', '6 Months Bank Statement', 'Income Proof', 'BRTA Papers'];

      const now = new Date();
      const doc = {
        code: sanitize(body.code || `FIN-${Date.now()}`, 40).toUpperCase(),
        institutionName,
        productName,
        minAmount,
        maxAmount,
        minMonthlyIncome,
        minDownPaymentPct,
        minVehicleAge,
        maxVehicleAge,
        supportedCategories: supportedCategories.length ? supportedCategories : ['sedan'],
        supportedConditions: Array.isArray(body.supportedConditions) && body.supportedConditions.length
          ? body.supportedConditions
          : ['new', 'reconditioned', 'used'],
        supportedUsages: Array.isArray(body.supportedUsages) && body.supportedUsages.length
          ? body.supportedUsages
          : ['personal'],
        interestRatePct,
        processingFeePct,
        availableTenures,
        allowedEmploymentTypes,
        minEmploymentYears,
        maxDtiRatio,
        requiredDocuments,
        active: body.active !== false,
        isSampleData: Boolean(body.isSampleData),
        notes: sanitize(body.notes || '', 400),
        createdBy: actor.id,
        createdAt: now,
        updatedAt: now,
      };

      const result = await products.insertOne(doc);
      doc._id = result.insertedId;

      await writeAuditLog({
        actorId: actor.id,
        actorRole: actor.role,
        action: 'matcher.financing_product.create',
        targetId: result.insertedId,
        targetType: 'financingProduct',
        details: { institutionName, productName },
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
      const oid = toObjectId(body.id || body.productId);
      if (!oid) return res.status(400).json({ error: 'Valid product id is required.' });

      const updates = { updatedAt: new Date() };
      if (typeof body.active === 'boolean') updates.active = body.active;
      if (body.interestRatePct !== undefined) updates.interestRatePct = Number(clampNumber(body.interestRatePct, 0, 40, 11.5).toFixed(2));
      if (body.minMonthlyIncome !== undefined) updates.minMonthlyIncome = Math.round(clampNumber(body.minMonthlyIncome, 0, 50000000, 50000));
      if (body.minDownPaymentPct !== undefined) updates.minDownPaymentPct = Number(clampNumber(body.minDownPaymentPct, 0, 80, 20).toFixed(1));
      if (body.maxVehicleAge !== undefined) updates.maxVehicleAge = Math.round(clampNumber(body.maxVehicleAge, 0, 30, 8));

      const result = await products.updateOne({ _id: oid }, { $set: updates });
      if (!result.matchedCount) return res.status(404).json({ error: 'Financing product not found.' });

      await writeAuditLog({
        actorId: actor.id,
        actorRole: actor.role,
        action: 'matcher.financing_product.update',
        targetId: oid,
        targetType: 'financingProduct',
        details: updates,
      });

      const updated = await products.findOne({ _id: oid });
      return res.status(200).json({ item: updated });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
