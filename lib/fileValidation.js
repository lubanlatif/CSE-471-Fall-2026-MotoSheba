// lib/fileValidation.js — Server-side document & image attachment validator (never auto-verifies authenticity)
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp']);
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

function validateAttachment(doc) {
  if (!doc || typeof doc !== 'object') {
    return { ok: false, error: 'Document payload must be an object.' };
  }
  const fileName = String(doc.fileName || doc.name || '').trim().slice(0, 180);
  if (!fileName) {
    return { ok: false, error: 'Document fileName is required.' };
  }

  const extMatch = fileName.toLowerCase().match(/(\.[a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : '';
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return { ok: false, error: `Unsupported file extension "${ext || 'none'}". Allowed: PDF, JPG, PNG, WEBP.` };
  }

  const mimeType = String(doc.mimeType || doc.type || '').toLowerCase().trim();
  if (mimeType && !ALLOWED_MIME_TYPES.has(mimeType)) {
    return { ok: false, error: `Unsupported MIME type "${mimeType}". Allowed: PDF, JPEG, PNG, WEBP.` };
  }

  let sizeBytes = Number(doc.sizeBytes || doc.size || 0);
  const urlOrData = String(doc.url || doc.dataUrl || '').trim();
  if (!urlOrData) {
    return { ok: false, error: 'Document URL or base64 dataUrl is required.' };
  }

  if (urlOrData.startsWith('data:')) {
    const match = urlOrData.match(/^data:([^;]+);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      return { ok: false, error: 'Invalid base64 dataUrl format.' };
    }
    const dataMime = match[1].toLowerCase();
    if (!ALLOWED_MIME_TYPES.has(dataMime)) {
      return { ok: false, error: `Disallowed dataUrl MIME type "${dataMime}".` };
    }
    sizeBytes = Math.floor((match[2].length * 3) / 4);
  } else if (!/^https?:\/\//i.test(urlOrData) && !urlOrData.startsWith('/uploads/')) {
    return { ok: false, error: 'Document URL must be http(s)://, /uploads/..., or a valid base64 dataUrl.' };
  }

  if (sizeBytes > MAX_FILE_BYTES) {
    return { ok: false, error: `File "${fileName}" exceeds the 5 MB limit (${(sizeBytes / 1048576).toFixed(2)} MB).` };
  }

  return {
    ok: true,
    normalized: {
      fileName,
      mimeType: mimeType || (ext === '.pdf' ? 'application/pdf' : 'image/jpeg'),
      sizeBytes: Math.max(0, Math.round(sizeBytes)),
      category: String(doc.category || doc.docType || 'supporting_document').trim().slice(0, 60),
      url: urlOrData.slice(0, 200000),
      verificationStatus: 'pending_verification', // NEVER auto-verified on upload
      verifiedBy: null,
      verifiedAt: null,
      verifierRemarks: '',
      uploadedAt: new Date(),
    },
  };
}

function validateAttachmentList(list, maxCount = 10) {
  if (!Array.isArray(list)) return { ok: true, items: [] };
  if (list.length > maxCount) {
    return { ok: false, error: `Maximum ${maxCount} documents allowed per submission.` };
  }
  const items = [];
  for (const raw of list) {
    const v = validateAttachment(raw);
    if (!v.ok) return v;
    items.push(v.normalized);
  }
  return { ok: true, items };
}

module.exports = {
  ALLOWED_MIME_TYPES,
  ALLOWED_EXTENSIONS,
  MAX_FILE_BYTES,
  validateAttachment,
  validateAttachmentList,
};
