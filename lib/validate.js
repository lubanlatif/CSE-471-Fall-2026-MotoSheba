// lib/validate.js — Input validation + deterministic server-side finance & insurance formulas

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const maxBytes = 1024 * 1024;
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    req.on('data', (chunk) => {
      if (bytes > maxBytes) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > maxBytes) {
        chunks.length = 0;
        reject(new Error('Payload too large'));
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => {
      if (bytes > maxBytes) return;
      if (!bytes) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function sanitize(str, maxLen = 500) {
  return String(str ?? '').trim().slice(0, maxLen);
}

function clampNumber(val, min, max, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * Deterministic amortization formula (server-side only, never AI-generated).
 * M = P * [r(1+r)^n] / [(1+r)^n - 1]
 */
function calculateLoan({ vehiclePrice, downPayment = 0, annualRatePct = 11.5, termMonths = 60, processingFeePct = 1.0 }) {
  const price = clampNumber(vehiclePrice, 50000, 500000000, 0);
  const down = clampNumber(downPayment, 0, price, 0);
  const principal = Math.max(0, price - down);
  const rate = clampNumber(annualRatePct, 0, 40, 11.5);
  const n = Math.round(clampNumber(termMonths, 6, 120, 60));
  const feePct = clampNumber(processingFeePct, 0, 10, 1.0);

  const r = rate / 100 / 12;
  let monthlyPayment = 0;
  if (principal > 0) {
    if (r === 0) {
      monthlyPayment = principal / n;
    } else {
      const factor = Math.pow(1 + r, n);
      monthlyPayment = (principal * r * factor) / (factor - 1);
    }
  }

  const totalPayment = monthlyPayment * n;
  const totalInterest = Math.max(0, totalPayment - principal);
  const processingFee = Math.round((principal * feePct) / 100);
  const upfrontTotal = Math.round(down + processingFee);

  return {
    inputs: {
      vehiclePrice: Math.round(price),
      downPayment: Math.round(down),
      annualRatePct: rate,
      termMonths: n,
      processingFeePct: feePct,
    },
    result: {
      principal: Math.round(principal),
      monthlyPayment: Math.round(monthlyPayment),
      totalInterest: Math.round(totalInterest),
      totalRepayment: Math.round(totalPayment),
      processingFee,
      upfrontTotal,
    },
    formula: 'EMI = P × [r(1 + r)^n] / [(1 + r)^n - 1], where r = annualRate / 12 / 100',
    assumptions: [
      'Fixed monthly reducing-balance interest rate over the selected tenure.',
      'Processing fee is calculated as a flat percentage of the financed principal.',
      'Estimate only — does not constitute an official credit score, pre-approval, or binding lender offer.',
    ],
  };
}

/**
 * Deterministic annual motor insurance estimate (Bangladesh market baseline).
 */
function calculateInsuranceQuote({ vehicleValue, vehicleYear = 2022, coverageType = 'comprehensive', engineCc = 1500, claimFreeYears = 0 }) {
  const value = clampNumber(vehicleValue, 100000, 200000000, 2500000);
  const year = Math.round(clampNumber(vehicleYear, 1995, 2027, 2022));
  const cc = Math.round(clampNumber(engineCc, 600, 6500, 1500));
  const ncbYears = Math.round(clampNumber(claimFreeYears, 0, 5, 0));

  const age = Math.max(0, new Date().getFullYear() - year);
  const baseRatePct = coverageType === 'third-party' ? 0.45 : (coverageType === 'zero-dep' ? 2.65 : 2.1);
  const ageLoadingPct = Math.min(0.6, age * 0.05);
  const ccLoading = cc > 2000 ? 4500 : cc > 1500 ? 2200 : 1200;
  const ncbDiscountPct = Math.min(25, ncbYears * 5);

  const grossPremium = Math.round((value * (baseRatePct + ageLoadingPct)) / 100 + ccLoading);
  const ncbDiscount = Math.round((grossPremium * ncbDiscountPct) / 100);
  const netBeforeVat = Math.max(3500, grossPremium - ncbDiscount);
  const vat15 = Math.round(netBeforeVat * 0.15);
  const stampDuty = 500;
  const annualTotal = netBeforeVat + vat15 + stampDuty;

  return {
    inputs: { vehicleValue: value, vehicleYear: year, coverageType, engineCc: cc, claimFreeYears: ncbYears },
    breakdown: {
      baseRatePct,
      ageLoadingPct: Number(ageLoadingPct.toFixed(2)),
      ccLoading,
      grossPremium,
      ncbDiscountPct,
      ncbDiscount,
      netBeforeVat,
      vat15,
      stampDuty,
      annualTotal,
    },
    formula: 'Annual Total = ((Value × (BaseRate + AgeLoading) + CCLoading) × (1 - NCB%)) × 1.15 VAT + ৳500 Stamp Duty',
    assumptions: [
      'Deterministic baseline estimate using standard 15% VAT and ৳500 policy stamp duty.',
      'No-Claim Bonus (NCB) caps at 25% for 5+ consecutive claim-free years.',
      'Simulated quote for comparison only — final underwriting is performed by a licensed insurer.',
    ],
  };
}

module.exports = {
  readJsonBody,
  isValidEmail,
  sanitize,
  clampNumber,
  calculateLoan,
  calculateInsuranceQuote,
};
