// api/finance/calculate.js — POST /api/finance/calculate (public, deterministic math)
const { readJsonBody, calculateLoan } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const body = await readJsonBody(req);
    const calc = calculateLoan({
      vehiclePrice: body.vehiclePrice,
      downPayment: body.downPayment,
      annualRatePct: body.annualRatePct,
      termMonths: body.termMonths,
      processingFeePct: body.processingFeePct,
    });
    return res.status(200).json(calc);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
