// api/ai/extract.js — POST /api/ai/extract (browser OCR results or pasted text)
const { randomUUID } = require('node:crypto');
const { col } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');
const { extractScannedDocument, DocumentInputError } = require('../../lib/vehicle-document-member-c');

function extractPastedText(body) {
  const rawText = sanitize(body.documentText || '', 4000);
  const documentId = sanitize(body.documentId || `doc-${Date.now()}`, 80);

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

  return { documentId, extracted, flags };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res);
  if (!user) return;

  let body;
  try {
    body = await readJsonBody(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid JSON body');
  } catch (error) {
    const tooLarge = error.message === 'Payload too large';
    return res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? 'Submitted text is too large.' : 'Invalid JSON body.' });
  }

  const isScan = Object.hasOwn(body, 'documentType') || Object.hasOwn(body, 'ocrText');
  try {
    const extraction = isScan
      ? { documentId: randomUUID(), ...extractScannedDocument(body) }
      : extractPastedText(body);

    const aiFlags = await col('aiFlags');
    const doc = {
      ...extraction,
      targetType: 'document',
      ownerId: user.id,
      ownerName: user.name,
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
      details: {
        flagCount: extraction.flags.length,
        ...(isScan ? { documentType: extraction.documentType, source: extraction.source } : {}),
      },
    });

    return res.status(201).json({ item: doc });
  } catch (err) {
    if (err instanceof DocumentInputError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    return res.status(500).json({ error: 'Could not save the extraction. Try again shortly.' });
  }
};
