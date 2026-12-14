// test/matcher-member-a.test.js — Automated tests for Member A: Financing & Insurance Matcher
const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  SAMPLE_FINANCING_PRODUCTS,
  SAMPLE_INSURANCE_POLICIES,
  calculateEmi,
  matchFinancingProducts,
  matchInsurancePolicies,
  calculatePolicyPremium,
} = require('../lib/matcher-member-a');

test('calculates deterministic reducing-balance EMI accurately', () => {
  const res = calculateEmi(1000000, 12, 12, 1.0);
  // Standard EMI for 1,000,000 at 12% p.a. (1%/mo) for 12 months is ~88,849
  assert.equal(res.monthlyEmi, 88849);
  assert.equal(res.processingFee, 10000);
  assert.ok(res.totalInterest > 65000 && res.totalInterest < 67000);

  const zeroRate = calculateEmi(120000, 0, 12, 0);
  assert.equal(zeroRate.monthlyEmi, 10000);
  assert.equal(zeroRate.totalInterest, 0);
});

test('ranks eligible financing products with 100-point transparent breakdown and disclaimer', () => {
  const profile = {
    monthlyIncome: 180000,
    employmentType: 'salaried',
    employmentYears: 4,
    existingMonthlyObligations: 10000,
    availableDownPayment: 1200000,
    preferredTenureMonths: 60,
    creditCategory: 'good',
  };
  const vehicle = {
    title: '2022 Toyota Corolla Cross Hybrid Z',
    price: 4480000,
    manufacturingYear: 2022,
    category: 'hybrid_ev',
    condition: 'reconditioned',
    engineCc: 1800,
    usage: 'personal',
  };

  const out = matchFinancingProducts(profile, vehicle, SAMPLE_FINANCING_PRODUCTS);
  assert.equal(out.validationErrors.length, 0);
  assert.ok(out.summary.eligibleCount >= 1);
  const top = out.results[0];
  assert.equal(top.eligibilityStatus, 'Eligible');
  assert.ok(top.matchScore >= 70 && top.matchScore <= 100);
  const maxSum =
    top.scoreBreakdown.incomeEligibility.max +
    top.scoreBreakdown.downPaymentEligibility.max +
    top.scoreBreakdown.vehicleEligibility.max +
    top.scoreBreakdown.debtAffordability.max +
    top.scoreBreakdown.tenureCompatibility.max;
  assert.equal(maxSum, 100);
  assert.match(top.disclaimer, /NOT an official credit score/i);
});

test('enforces vehicle age, category, and high-DTI rejections with clear explanations', () => {
  const profile = {
    monthlyIncome: 40000,
    employmentType: 'student',
    employmentYears: 0,
    existingMonthlyObligations: 25000,
    availableDownPayment: 200000,
    preferredTenureMonths: 48,
  };
  const oldVehicle = {
    title: '2008 Old Sedan',
    price: 2500000,
    manufacturingYear: 2008,
    category: 'sedan',
    condition: 'used',
    engineCc: 1500,
    usage: 'personal',
  };

  const out = matchFinancingProducts(profile, oldVehicle, SAMPLE_FINANCING_PRODUCTS);
  assert.equal(out.summary.eligibleCount, 0);
  assert.ok(out.results.every((r) => r.eligibilityStatus === 'Not Eligible'));
  assert.ok(out.results[0].rejectionReasons.length >= 2);
});

test('handles missing financial profile income gracefully without crashing', () => {
  const out = matchFinancingProducts(
    { monthlyIncome: 0 },
    { price: 3000000, manufacturingYear: 2022, category: 'sedan' },
    SAMPLE_FINANCING_PRODUCTS
  );
  assert.ok(out.validationErrors.length > 0);
  assert.equal(out.results.length, 0);
});

test('calculates configurable insurance premium with NCB, 15% VAT, and ৳500 stamp duty', () => {
  const compPolicy = SAMPLE_INSURANCE_POLICIES.find((p) => p.code === 'INS-BD-COMP-SHIELD');
  const vehicle = {
    title: '2022 Toyota Sedan',
    price: 4000000,
    manufacturingYear: 2022,
    vehicleAge: 4,
    category: 'sedan',
    engineCc: 1800,
    usage: 'personal',
  };

  const p0 = calculatePolicyPremium(vehicle, compPolicy, 0);
  const p3 = calculatePolicyPremium(vehicle, compPolicy, 3);
  assert.equal(p0.vatPct, 15);
  assert.equal(p0.stampDuty, 500);
  assert.ok(p3.estimatedAnnualPremium < p0.estimatedAnnualPremium);
  assert.equal(p3.ncbDiscountPct, 15);
});

test('matches insurance policies and rejects unsupported vehicle age or usage', () => {
  const oldCommercialVan = {
    title: '2010 Commercial Van',
    price: 1800000,
    manufacturingYear: 2010,
    category: 'commercial_van',
    engineCc: 2400,
    usage: 'commercial',
  };

  const out = matchInsurancePolicies(
    oldCommercialVan,
    { coverageType: 'comprehensive', claimFreeYears: 2 },
    SAMPLE_INSURANCE_POLICIES
  );
  const zeroDep = out.results.find((r) => r.code === 'INS-BD-ZERO-DEP');
  assert.equal(zeroDep.eligibilityStatus, 'Not Eligible');
  assert.ok(zeroDep.rejectionReasons.length >= 1);

  const thirdParty = out.results.find((r) => r.code === 'INS-BD-THIRD-PARTY');
  assert.notEqual(thirdParty.eligibilityStatus, 'Not Eligible');
});
