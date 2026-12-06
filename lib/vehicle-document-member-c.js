const maxOcrTextLength = 50_000;

const documentTypes = {
  registration_certificate: ['registrationNo', 'chassisNo', 'ownerName'],
  tax_token: ['registrationNo', 'expiryDate'],
  fitness_certificate: ['registrationNo', 'expiryDate'],
};

const fields = {
  ownerName: [/^(?:name of (?:the )?(?:registered )?owner|(?:registered )?owner(?:[’']s)?(?: name)?|মালিকের নাম|মালিকের পূর্ণ নাম)(?=[\s:：]|$)/iu, 'Owner name', parseName],
  chassisNo: [/^(?:chassis(?:\s*(?:no\.?|number))?|vin(?:\s*(?:no\.?|number))?|(?:চ্যাসিস|চেসিস|চেসিসের)\s*(?:নং|নম্বর)?)(?=[\s:：]|$)/iu, 'Chassis or VIN', parseChassis],
  registrationNo: [/^(?:(?:vehicle\s+)?(?:reg(?:istration)?\.?)(?:\s*(?:no\.?|number))?|রেজিস্ট্রেশন\s*(?:নং|নম্বর)|নিবন্ধন\s*(?:নং|নম্বর)|গাড়ির নম্বর)(?=[\s:：]|$)/iu, 'Registration number', parseRegistration],
  issueDate: [/^(?:date of issu(?:e|ance)|issu(?:e|ance) date|issued(?: on)?|ইস্যুর? তারিখ)(?=[\s:：]|$)/iu, 'Issue date', parseDate],
  expiryDate: [/^(?:date of expir[ey]|expir[ey] date|expir(?:es|y)|valid\s*(?:up\s*to|until|till|through)|validity up\s*to|মেয়াদ(?: উত্তীর্ণের তারিখ| শেষের তারিখ| শেষ| পর্যন্ত)?)(?=[\s:：]|$)/iu, 'Expiry date', parseDate],
};

class DocumentInputError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function parseName(raw) {
  return /^(?:[\p{L}\p{M}][\p{L}\p{M} .’'()-]{1,99})$/u.test(raw) ? raw : null;
}

function parseChassis(raw) {
  const clean = raw.replace(/\s/g, '').toUpperCase();
  return /^(?=.*\d)[A-Z0-9][A-Z0-9-]{5,24}$/.test(clean) ? clean : null;
}

function parseRegistration(raw) {
  const clean = raw.toUpperCase();
  return /^(?=.*\d)[\p{L}\p{M}\d][\p{L}\p{M}\d -]{3,39}$/u.test(clean) ? clean : null;
}

function parseDate(raw) {
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(raw);
  const local = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(raw);
  if (!iso && !local) return null;

  const [year, month, day] = (iso ? iso.slice(1) : local.slice(1).reverse()).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function parseVehicleDocument(text, documentType) {
  const lines = text.normalize('NFKC').replace(/[‐‑‒–—−]/g, '-')
    .split(/\r\n|\r|\n/).map(line => line.trim()).filter(Boolean);
  const labels = Object.values(fields).map(([label]) => label);
  const extracted = {};
  const evidence = {};
  const flags = [];

  for (const [field, [pattern, label, parse]] of Object.entries(fields)) {
    const candidates = new Map();
    let seenLabel = false;

    for (const [index, line] of lines.entries()) {
      const match = line.match(pattern);
      if (!match) continue;
      seenLabel = true;

      let raw = line.slice(match[0].length).replace(/^\s*[:：.-]?\s*/, '').trim();
      const next = lines[index + 1];
      if (!raw && next && !labels.some(other => other.test(next))) raw = next;
      if (!raw || labels.some(other => other.test(raw))) continue;

      const normalized = raw.replace(/[০-৯]/g, digit => String(digit.charCodeAt(0) - 0x09e6)).replace(/\s+/g, ' ');
      const value = parse(normalized);
      if (value) candidates.set(value, raw.slice(0, 140));
    }

    const entry = candidates.size === 1 ? candidates.entries().next().value : null;
    extracted[field] = entry?.[0] ?? null;
    if (entry) {
      evidence[field] = entry[1];
    } else if (seenLabel || documentTypes[documentType].includes(field)) {
      flags.push({
        code: candidates.size > 1 ? `AMBIGUOUS_${field}` : `UNREADABLE_${field}`,
        severity: 'medium',
        label: 'For human review',
        message: candidates.size > 1 ? `${label} has conflicting readings.` : `${label} could not be extracted clearly.`,
      });
    }
  }

  return { extracted, evidence, flags };
}

function extractScannedDocument(body) {
  const { documentType, ocrText, consent } = body;
  if (typeof documentType !== 'string' || !Object.hasOwn(documentTypes, documentType)) {
    throw new DocumentInputError(400, 'Select a registration certificate, tax token, or fitness certificate.');
  }
  if (consent !== true) {
    throw new DocumentInputError(400, 'Consent is required to save the extracted fields for review.');
  }
  if (typeof ocrText !== 'string') {
    throw new DocumentInputError(400, 'OCR text is required. Refresh the page and scan the document again.');
  }
  if (ocrText.length > maxOcrTextLength) {
    throw new DocumentInputError(413, 'The scan produced too much text. Try scanning fewer pages at a time.');
  }
  if (!/[\p{L}\p{N}]/u.test(ocrText)) {
    throw new DocumentInputError(422, 'No text was detected. Try a sharper scan with the whole document visible.');
  }
  return { documentType, source: 'tesseract_browser', ...parseVehicleDocument(ocrText, documentType) };
}

module.exports = { extractScannedDocument, parseVehicleDocument, DocumentInputError };
