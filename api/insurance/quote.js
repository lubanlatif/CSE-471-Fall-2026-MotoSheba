// api/insurance/quote.js — POST /api/insurance/quote
const { col } = require('../../lib/db');
const { readJsonBody, calculateInsuranceQuote } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const body = await readJsonBody(req);
    const baseQuote = calculateInsuranceQuote({
      vehicleValue: body.vehicleValue,
      vehicleYear: body.vehicleYear,
      coverageType: body.coverageType,
      engineCc: body.engineCc,
      claimFreeYears: body.claimFreeYears,
    });

    const providersCol = await col('providers');
    const insurers = await providersCol.find({ type: 'insurer' }).toArray();
    const offers = insurers.map((ins, idx) => {
      const factor = 1 + (idx - 1) * 0.04;
      return {
        providerId: String(ins._id),
        providerName: ins.name,
        isSimulated: true,
        annualPremium: Math.round(baseQuote.breakdown.annualTotal * factor),
        deductible: idx === 0 ? 5000 : idx === 1 ? 7500 : 10000,
        cashlessGarages: ins.rules?.cashlessGarages || 18,
        claimSlaDays: ins.rules?.claimSlaDays || 5,
        products: ins.products || [],
      };
    });

    return res.status(200).json({ quote: baseQuote, offers });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
