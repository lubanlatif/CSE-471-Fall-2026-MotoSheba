// api/matcher/profile.js — Member A: GET & POST/PUT /api/matcher/profile (Private User Financial Profile)
const { col } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody } = require('../../lib/validate');
const {
  normalizeFinancialProfile,
  validateFinancialProfile,
} = require('../../lib/matcher-member-a');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const profiles = await col('financialProfiles');

  if (req.method === 'GET') {
    const doc = await profiles.findOne({ userId: user.id });
    return res.status(200).json({ profile: doc || null });
  }

  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const normalized = normalizeFinancialProfile(body);
      const errors = validateFinancialProfile(normalized);
      if (errors.length > 0) {
        return res.status(400).json({ error: errors[0], validationErrors: errors });
      }

      const now = new Date();
      await profiles.updateOne(
        { userId: user.id },
        {
          $set: {
            ...normalized,
            userId: user.id,
            updatedAt: now,
          },
          $setOnInsert: {
            createdAt: now,
          },
        },
        { upsert: true }
      );

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'matcher.profile.save',
        targetId: user.id,
        targetType: 'financialProfile',
        details: {
          employmentType: normalized.employmentType,
          preferredTenureMonths: normalized.preferredTenureMonths,
          creditCategory: normalized.creditCategory,
        },
      });

      const saved = await profiles.findOne({ userId: user.id });
      return res.status(200).json({ ok: true, profile: saved });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
