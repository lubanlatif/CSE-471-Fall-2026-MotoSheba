// api/insurance/policies.js — GET (available plans + user active policies) & POST (renewal reminder dispatch)
const { col } = require('../../lib/db');
const { getSessionUser, requireAuth } = require('../../lib/auth');
const { readJsonBody } = require('../../lib/validate');
const { dispatchNotification } = require('../../lib/notifications/engine');

const DEFAULT_POLICY_CATALOG = [
  {
    code: 'GS-COMP-PLUS',
    providerName: 'Green Shield Motor Insurance',
    planName: 'Comprehensive Plus Shield',
    coverageType: 'comprehensive',
    durationMonths: 12,
    baseRatePct: 2.1,
    deductibleBdt: 5000,
    coverageDetails: [
      'Own damage from collision, fire, lightning, and explosion',
      'Theft and total loss protection up to Insured Declared Value (IDV)',
      'Flood, cyclone, and riot/strike coverage across Bangladesh',
      'Third-party bodily injury and property damage liability',
      'Cashless repair at 24+ MotoSheba Certified Partner Workshops',
    ],
    exclusions: [
      'Driving without a valid BRTA driving license or under influence',
      'Normal mechanical wear, tire punctures, or routine consumables',
      'Consequential engine hydro-lock damage after driving through deep floodwater without add-on',
      'Commercial ride-sharing use unless endorsed on policy',
    ],
  },
  {
    code: 'GS-ZERO-DEP',
    providerName: 'Green Shield Motor Insurance',
    planName: 'Zero-Depreciation Executive Cover',
    coverageType: 'zero-dep',
    durationMonths: 12,
    baseRatePct: 2.65,
    deductibleBdt: 3500,
    coverageDetails: [
      '100% parts replacement value with zero depreciation deduction on fiber, glass, and metal',
      'Hybrid battery & electronic control module surge protection',
      '24/7 roadside towing and SOS dispatch included',
      'All Comprehensive Plus perils + Third-party liability',
    ],
    exclusions: [
      'Vehicles older than 7 years from manufacture',
      'Pre-existing unrecorded body or chassis damage prior to inspection',
      'Intentional damage or unauthorized street racing',
    ],
  },
  {
    code: 'PG-THIRD-PARTY',
    providerName: 'Pioneer General Assurance',
    planName: 'Statutory Third-Party Liability',
    coverageType: 'third-party',
    durationMonths: 12,
    baseRatePct: 0.45,
    deductibleBdt: 0,
    coverageDetails: [
      'Mandatory statutory third-party bodily injury and death liability',
      'Third-party property damage liability up to statutory limit',
      'Instant digital policy certificate for BRTA compliance',
    ],
    exclusions: [
      'Does NOT cover own-vehicle accident damage, theft, or flood loss',
      'No personal accident or passenger cover unless added separately',
    ],
  },
];

module.exports = async function handler(req, res) {
  if (req.method === 'GET') {
    const session = getSessionUser(req);
    let userPolicies = [];
    if (session) {
      const userPolCol = await col('userInsurancePolicies');
      const filter = ['admin', 'provider'].includes(session.role) && req.query?.all === 'true'
        ? {}
        : { holderId: session.id };
      userPolicies = await userPolCol.find(filter).sort({ renewalDate: 1 }).limit(50).toArray();
    }

    return res.status(200).json({
      catalog: DEFAULT_POLICY_CATALOG,
      userPolicies,
    });
  }

  // POST: Scan upcoming renewals (within 30 days) and dispatch renewal notifications via Notification Engine
  if (req.method === 'POST') {
    const user = await requireAuth(req, res);
    if (!user) return;
    try {
      const body = await readJsonBody(req);
      const userPolCol = await col('userInsurancePolicies');
      const filter = ['admin', 'provider'].includes(user.role) && body.scanAll
        ? { status: 'active' }
        : { holderId: user.id, status: 'active' };
      const policies = await userPolCol.find(filter).toArray();
      const now = Date.now();
      const cutoff = now + 30 * 86400000;
      const notified = [];

      for (const pol of policies) {
        const renewTs = new Date(pol.renewalDate).getTime();
        if (Number.isFinite(renewTs) && renewTs <= cutoff) {
          const resDispatch = await dispatchNotification({
            eventKey: 'insurance.renewal_reminder',
            eventId: `renew:${pol.policyNumber}:${new Date().toISOString().slice(0, 7)}`,
            userId: pol.holderId,
            phone: pol.holderPhone,
            email: pol.holderEmail,
            data: {
              customerName: pol.holderName,
              policyNumber: pol.policyNumber,
              vehicleLabel: pol.vehicleLabel,
              renewalDate: String(pol.renewalDate).slice(0, 10),
            },
          });
          notified.push({ policyNumber: pol.policyNumber, renewalDate: pol.renewalDate, results: resDispatch });
        }
      }

      return res.status(200).json({ ok: true, scanned: policies.length, notifiedCount: notified.length, notified });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

module.exports.DEFAULT_POLICY_CATALOG = DEFAULT_POLICY_CATALOG;
