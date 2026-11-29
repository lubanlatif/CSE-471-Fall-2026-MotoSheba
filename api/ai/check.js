// api/ai/check.js — POST /api/ai/check (Cross-document mismatch + duplicate check -> flags only, never verdicts)
const { col } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const body = await readJsonBody(req);
    const appName = sanitize(body.applicationName || '', 100);
    const docName = sanitize(body.documentName || '', 100);
    const appChassis = sanitize(body.applicationChassis || '', 50).toUpperCase();
    const docChassis = sanitize(body.documentChassis || '', 50).toUpperCase();
    const appAmount = Number(body.applicationAmount || 0);
    const docAmount = Number(body.documentAmount || 0);

    const flags = [];
    if (appName && docName && appName.toLowerCase() !== docName.toLowerCase()) {
      flags.push({
        code: 'NAME_MISMATCH',
        severity: 'high',
        label: 'For human review',
        message: `Application name ("${appName}") differs from document name ("${docName}").`,
      });
    }
    if (appChassis && docChassis && appChassis !== docChassis) {
      flags.push({
        code: 'CHASSIS_MISMATCH',
        severity: 'high',
        label: 'For human review',
        message: `Application chassis ("${appChassis}") differs from document chassis ("${docChassis}").`,
      });
    }
    if (appAmount > 0 && docAmount > 0 && Math.abs(appAmount - docAmount) > 50000) {
      flags.push({
        code: 'AMOUNT_VARIANCE',
        severity: 'medium',
        label: 'For human review',
        message: `Declared amount (৳${appAmount.toLocaleString()}) differs from document amount (৳${docAmount.toLocaleString()}) by more than ৳50,000.`,
      });
    }

    // Duplicate chassis check against listings collection
    if (docChassis) {
      const listings = await col('listings');
      const matches = await listings.find({ chassisNo: docChassis }).limit(3).toArray();
      if (matches.length > 1) {
        flags.push({
          code: 'DUPLICATE_LISTING_CHASSIS',
          severity: 'high',
          label: 'For human review',
          message: `Chassis ${docChassis} appears on ${matches.length} listings.`,
        });
      }
    }

    const aiFlags = await col('aiFlags');
    const record = {
      documentId: sanitize(body.documentId || `check-${Date.now()}`, 80),
      targetType: 'cross_check',
      ownerId: user.id,
      ownerName: user.name,
      extracted: { appName, docName, appChassis, docChassis, appAmount, docAmount },
      flags,
      disclaimer: 'Automated cross-document check prompts for human review only. Does not constitute an approval, rejection, or legal verdict.',
      reviewStatus: flags.length > 0 ? 'pending' : 'clear',
      reviewedBy: null,
      createdAt: new Date(),
    };

    const result = await aiFlags.insertOne(record);
    record._id = result.insertedId;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'ai.cross_check',
      targetId: result.insertedId,
      targetType: 'aiFlag',
      details: { flagCount: flags.length },
    });

    return res.status(201).json({ item: record });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
