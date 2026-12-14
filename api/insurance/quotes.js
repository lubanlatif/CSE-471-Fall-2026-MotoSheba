// api/insurance/quotes.js — GET (paginated), POST (request quote reusing vehicle), PATCH (partner submits quotation / customer accepts -> creates policy)
const crypto = require('crypto');
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber, calculateInsuranceQuote } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const quotesCol = await col('insuranceQuotes');
  const vehiclesCol = await col('vehicles');
  const userPolCol = await col('userInsurancePolicies');
  const isPartnerOrAdmin = ['admin', 'provider'].includes(user.role);

  if (req.method === 'GET') {
    const q = req.query || {};
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const filter = isPartnerOrAdmin ? {} : { customerId: user.id };
    if (q.status) filter.status = sanitize(q.status, 30);

    const [items, total] = await Promise.all([
      quotesCol.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      quotesCol.countDocuments(filter),
    ]);
    return res.status(200).json({
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  }

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      let vehicle = null;
      if (body.vehicleId && toObjectId(body.vehicleId)) {
        vehicle = await vehiclesCol.findOne({ _id: toObjectId(body.vehicleId), ownerId: user.id });
      }

      const vehicleLabel = sanitize(
        body.vehicleLabel || (vehicle ? `${vehicle.year} ${vehicle.make} ${vehicle.model} (${vehicle.registrationNumber || 'No Reg'})` : ''),
        160
      );
      if (!vehicleLabel) return res.status(400).json({ error: 'Vehicle information is required.' });

      const vehicleValue = Math.round(clampNumber(body.vehicleValue, 100000, 200000000, 2500000));
      const vehicleYear = Math.round(clampNumber(body.vehicleYear ?? vehicle?.year, 1995, 2027, 2022));
      const coverageType = ['comprehensive', 'zero-dep', 'third-party'].includes(body.coverageType) ? body.coverageType : 'comprehensive';
      const engineCc = Math.round(clampNumber(body.engineCc, 600, 6500, 1500));
      const claimFreeYears = Math.round(clampNumber(body.claimFreeYears, 0, 5, 0));

      const estimate = calculateInsuranceQuote({ vehicleValue, vehicleYear, coverageType, engineCc, claimFreeYears });
      const now = new Date();
      const quoteRef = `QTE-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      // Seed initial baseline partner quotes alongside partner-editable quotation list
      const initialQuotations = [
        {
          quotationId: `OFF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
          providerName: 'Green Shield Motor Insurance',
          planName: coverageType === 'zero-dep' ? 'Zero-Depreciation Executive Cover' : 'Comprehensive Plus Shield',
          annualPremiumBdt: estimate.breakdown.annualTotal,
          deductibleBdt: coverageType === 'zero-dep' ? 3500 : 5000,
          durationMonths: 12,
          coverageSummary: 'Collision, fire, theft, flood, third-party liability, and 24+ cashless workshops.',
          exclusionsSummary: 'Unlicensed driving, wear & tear, unendorsed commercial use.',
          offeredBy: 'Baseline Deterministic Rate',
          offeredAt: now,
        },
      ];

      const doc = {
        quoteRef,
        customerId: user.id,
        customerName: user.name,
        customerEmail: user.email,
        customerPhone: sanitize(body.phone || user.phone || '', 30),
        vehicleId: vehicle ? String(vehicle._id) : null,
        vehicleLabel,
        registrationNumber: sanitize(body.registrationNumber || vehicle?.registrationNumber || '', 50).toUpperCase(),
        vehicleValue,
        vehicleYear,
        engineCc,
        coverageType,
        claimFreeYears,
        baselineEstimate: estimate,
        quotations: initialQuotations,
        selectedQuotationId: null,
        issuedPolicyNumber: null,
        status: 'requested',
        createdAt: now,
        updatedAt: now,
      };

      const ins = await quotesCol.insertOne(doc);
      doc._id = ins.insertedId;

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'insurance_quote.create',
        targetId: doc._id,
        targetType: 'insuranceQuote',
        details: { quoteRef, coverageType, vehicleValue },
      });

      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const id = toObjectId(body.id || body.quoteId);
      if (!id) return res.status(400).json({ error: 'Valid quoteId is required.' });

      const quote = await quotesCol.findOne({ _id: id });
      if (!quote) return res.status(404).json({ error: 'Insurance quote request not found.' });

      const action = sanitize(body.action, 30);
      const now = new Date();

      if (action === 'add_quotation') {
        if (!isPartnerOrAdmin) {
          return res.status(403).json({ error: 'Only authorized insurance partners or admins can submit quotations.' });
        }
        const annualPremiumBdt = Math.round(clampNumber(body.annualPremiumBdt, 1000, 10000000, 0));
        if (!annualPremiumBdt) return res.status(400).json({ error: 'Valid annualPremiumBdt is required.' });

        const offer = {
          quotationId: `OFF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
          providerName: sanitize(body.providerName || user.name, 120),
          planName: sanitize(body.planName || 'Partner Tailored Motor Policy', 120),
          annualPremiumBdt,
          deductibleBdt: Math.round(clampNumber(body.deductibleBdt, 0, 500000, 5000)),
          durationMonths: Math.round(clampNumber(body.durationMonths, 6, 36, 12)),
          coverageSummary: sanitize(body.coverageSummary || 'Comprehensive motor cover.', 500),
          exclusionsSummary: sanitize(body.exclusionsSummary || 'Standard statutory exclusions apply.', 400),
          offeredBy: user.name,
          offeredAt: now,
        };

        await quotesCol.updateOne(
          { _id: id },
          { $push: { quotations: offer }, $set: { status: 'quoted', updatedAt: now } }
        );
        await writeAuditLog({ actorId: user.id, actorRole: user.role, action: 'insurance_quote.offer', targetId: id, targetType: 'insuranceQuote', details: { annualPremiumBdt } });
        const updated = await quotesCol.findOne({ _id: id });
        return res.status(200).json({ item: updated });
      }

      if (action === 'accept_quotation') {
        if (quote.customerId !== user.id && user.role !== 'admin') {
          return res.status(403).json({ error: 'Only the quote requester can accept a quotation.' });
        }
        const quotationId = sanitize(body.quotationId, 60);
        const chosen = (quote.quotations || []).find((o) => o.quotationId === quotationId);
        if (!chosen) return res.status(404).json({ error: 'Selected quotation not found.' });

        const policyNumber = `POL-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const renewalDate = new Date(now.getTime() + (chosen.durationMonths || 12) * 30 * 86400000).toISOString().split('T')[0];

        const policyDoc = {
          policyNumber,
          quoteId: String(quote._id),
          holderId: quote.customerId,
          holderName: quote.customerName,
          holderEmail: quote.customerEmail,
          holderPhone: quote.customerPhone,
          vehicleId: quote.vehicleId,
          vehicleLabel: quote.vehicleLabel,
          registrationNumber: quote.registrationNumber,
          providerName: chosen.providerName,
          planName: chosen.planName,
          coverageType: quote.coverageType,
          annualPremiumBdt: chosen.annualPremiumBdt,
          deductibleBdt: chosen.deductibleBdt,
          durationMonths: chosen.durationMonths || 12,
          coverageSummary: chosen.coverageSummary,
          exclusionsSummary: chosen.exclusionsSummary,
          startDate: now.toISOString().split('T')[0],
          renewalDate,
          status: 'active',
          createdAt: now,
          updatedAt: now,
        };
        const polIns = await userPolCol.insertOne(policyDoc);
        policyDoc._id = polIns.insertedId;

        await quotesCol.updateOne(
          { _id: id },
          { $set: { status: 'accepted', selectedQuotationId: quotationId, issuedPolicyNumber: policyNumber, updatedAt: now } }
        );

        await writeAuditLog({ actorId: user.id, actorRole: user.role, action: 'insurance_policy.issue', targetId: policyDoc._id, targetType: 'insurancePolicy', details: { policyNumber } });
        const updated = await quotesCol.findOne({ _id: id });
        return res.status(200).json({ item: updated, policy: policyDoc });
      }

      return res.status(400).json({ error: 'Unknown action. Use "add_quotation" or "accept_quotation".' });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
