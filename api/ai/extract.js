// api/ai/extract.js — POST /api/ai/extract (Phase 3 AI Assistance: extracts fields -> aiFlags, labeled "For human review")
const { col } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const body = await readJsonBody(req);
    const rawText = sanitize(body.documentText || '', 4000);
    const documentId = sanitize(body.documentId || `doc-${Date.now()}`, 80);

    // Deterministic pattern extraction (prototype OCR/field extractor)
    const nameMatch = rawText.match(/(?:name|applicant|owner)\s*[:\-]\s*([^\n,;]+)/i);
    const chassisMatch = rawText.match(/(?:chassis|vin)\s*(?:no\.?|number|#)?\s*[:\-]\s*([A-Z0-9\-]{6,25})/i);
    const amountMatch = rawText.match(/(?:amount|price|total|bdt|৳)\s*[:\-]?\s*([0-9,]{4,15})/i);
    const nidMatch = rawText.match(/(?:nid|national id)\s*[:\-]?\s*([0-9]{10,17})/i);

    const extracted = {
      applicantName: nameMatch ? nameMatch[1].trim() : null,
      chassisNo: chassisMatch ? chassisMatch[1].trim().toUpperCase() : null,
      amount: amountMatch ? Number(amountMatch[1].replace(/,/g, '')) : null,
      nidNumber: nidMatch ? nidMatch[1].trim() : null,
    };

    const flags = [];
    if (!extracted.applicantName) {
      flags.push({ code: 'MISSING_NAME', severity: 'medium', label: 'For human review', message: 'Applicant or owner name could not be extracted clearly.' });
    }
    if (!extracted.chassisNo) {
      flags.push({ code: 'MISSING_CHASSIS', severity: 'medium', label: 'For human review', message: 'Chassis/VIN number not detected in uploaded document text.' });
    }
    if (!extracted.amount) {
      flags.push({ code: 'MISSING_AMOUNT', severity: 'low', label: 'For human review', message: 'No monetary amount detected in document text.' });
    }

    const aiFlags = await col('aiFlags');
    const doc = {
      documentId,
      targetType: 'document',
      ownerId: user.id,
      ownerName: user.name,
      extracted,
      flags,
      disclaimer: 'AI extraction prompt for human review only. Not a verified ownership proof, credit score, or approval.',
      reviewStatus: 'pending',
      reviewedBy: null,
      createdAt: new Date(),
    };

    const result = await aiFlags.insertOne(doc);
    doc._id = result.insertedId;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'ai.extract',
      targetId: result.insertedId,
      targetType: 'aiFlag',
      details: { flagCount: flags.length },
    });

    return res.status(201).json({ item: doc });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
