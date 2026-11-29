// api/documents/sign.js — POST /api/documents/sign (consent-gated upload metadata + short TTL + auditLog)
const crypto = require('crypto');
const { col } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const body = await readJsonBody(req);
    if (!body.consent) {
      return res.status(400).json({ error: 'Explicit user consent is required before uploading sensitive documents.' });
    }
    const fileName = sanitize(body.fileName || 'document.pdf', 120);
    const docType = sanitize(body.docType || 'identity', 40);
    const applicationId = sanitize(body.applicationId || '', 60);
    const retentionDays = Math.min(30, Math.max(1, parseInt(body.retentionDays || '7', 10)));

    const token = crypto.randomBytes(12).toString('hex');
    const fileUrl = sanitize(body.fileUrl || `https://blob.motosheba.local/signed/${token}/${encodeURIComponent(fileName)}`, 300);
    const expiresAt = new Date(Date.now() + retentionDays * 24 * 60 * 60 * 1000);

    const documents = await col('documents');
    const doc = {
      ownerId: user.id,
      ownerName: user.name,
      applicationId: applicationId || null,
      docType,
      fileName,
      fileUrl,
      consent: true,
      consentAt: new Date(),
      expiresAt,
      createdAt: new Date(),
    };
    const result = await documents.insertOne(doc);
    doc._id = result.insertedId;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'document.sign_upload',
      targetId: result.insertedId,
      targetType: 'document',
      details: { docType, fileName, retentionDays, expiresAt },
    });

    return res.status(201).json({
      document: doc,
      signedUploadUrl: fileUrl,
      expiresAt,
      notice: `Stored with consent and automatic expiration in ${retentionDays} day(s).`,
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
