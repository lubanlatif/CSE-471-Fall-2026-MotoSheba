// api/subscriptions.js — Car Wash & Care Subscription Engine (Monthly Recurring vs On-Demand)
const { col, toObjectId } = require('../lib/db');
const { requireAuth, writeAuditLog } = require('../lib/auth');
const { readJsonBody, sanitize } = require('../lib/validate');

const PLANS = [
  {
    code: 'on_demand_wash',
    name: 'On-Demand Single Doorstep Wash',
    billingCycle: 'one_time',
    priceBdt: 950,
    washesIncluded: 1,
    features: ['Exterior foam wash & wax', 'Interior vacuum & dashboard wipe', 'Tire dressing at your doorstep'],
  },
  {
    code: 'monthly_essential',
    name: 'Monthly Essential Care',
    billingCycle: 'monthly',
    priceBdt: 2800,
    washesIncluded: 4,
    features: ['4 doorstep foam washes / month', 'Interior sanitization twice monthly', 'Priority Google Calendar slot booking'],
  },
  {
    code: 'monthly_executive',
    name: 'Monthly Executive Care + Fluids',
    billingCycle: 'monthly',
    priceBdt: 4900,
    washesIncluded: 8,
    features: ['8 doorstep washes / month', 'Monthly OBD-II scan & tire pressure check', 'Windshield washer & coolant top-up included'],
  },
];

module.exports = async function handler(req, res) {
  if (req.method === 'GET') {
    const user = await requireAuth(req, res).catch(() => null);
    // Allow unauthenticated viewing of available plans if ?plansOnly=true
    if (req.query && req.query.plansOnly === 'true') {
      return res.status(200).json({ plans: PLANS });
    }
    if (!user) return;
    const subs = await col('subscriptions');
    const filter = user.role === 'admin' ? {} : { userId: user.id };
    const items = await subs.find(filter).sort({ createdAt: -1 }).toArray();
    return res.status(200).json({ plans: PLANS, items });
  }

  const user = await requireAuth(req, res);
  if (!user) return;
  const subs = await col('subscriptions');

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const plan = PLANS.find((p) => p.code === body.planCode);
      if (!plan) return res.status(400).json({ error: 'Invalid subscription plan selected.' });

      const now = new Date();
      const nextBillingDate = plan.billingCycle === 'monthly'
        ? new Date(now.getTime() + 30 * 86400000).toISOString().split('T')[0]
        : null;

      const doc = {
        userId: user.id,
        userName: user.name,
        planCode: plan.code,
        planName: plan.name,
        billingCycle: plan.billingCycle,
        priceBdt: plan.priceBdt,
        washesRemaining: plan.washesIncluded,
        vehicleLabel: sanitize(body.vehicleLabel || 'Primary Vehicle', 100),
        address: sanitize(body.address || 'Dhaka', 200),
        preferredDay: sanitize(body.preferredDay || 'Saturday 10:00 AM', 60),
        status: 'active',
        paymentStatus: 'pending',
        nextBillingDate,
        createdAt: now,
        updatedAt: now,
      };
      const result = await subs.insertOne(doc);
      doc._id = result.insertedId;

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'subscription.create',
        targetId: result.insertedId,
        targetType: 'subscription',
        details: { planCode: plan.code, priceBdt: plan.priceBdt },
      });

      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const oid = toObjectId(body.id);
      if (!oid) return res.status(400).json({ error: 'Invalid subscription ID.' });
      const existing = await subs.findOne({ _id: oid });
      if (!existing) return res.status(404).json({ error: 'Subscription not found.' });
      if (user.role !== 'admin' && existing.userId !== user.id) {
        return res.status(403).json({ error: 'Not authorized.' });
      }
      const status = ['active', 'paused', 'cancelled'].includes(body.status) ? body.status : existing.status;
      await subs.updateOne({ _id: oid }, { $set: { status, updatedAt: new Date() } });
      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: `subscription.${status}`,
        targetId: oid,
        targetType: 'subscription',
      });
      return res.status(200).json({ ok: true, status });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
