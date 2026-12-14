// lib/smsHelper.js — BulkSMSBD SMS wrapper with BD phone normalization & graceful local simulation
const BULKSMSBD_ENDPOINT = 'https://bulksmsbd.net/api/smsapi';

const BULKSMSBD_ERROR_CODES = {
  202: 'SMS Submitted Successfully',
  1001: 'Invalid Number',
  1002: 'Sender ID invalid or disabled',
  1003: 'Missing required fields',
  1005: 'Internal Error',
  1006: 'Balance validity expired',
  1007: 'Balance insufficient',
  1011: 'API Key not found',
  1012: 'Masking SMS requires Bengali',
  1031: 'Account not verified',
  1032: 'IP not whitelisted (disable IP whitelisting in BulkSMSBD for serverless IPs)',
};

function normalizeBDPhone(input) {
  if (!input) return null;
  const digits = String(input).replace(/[^\d]/g, '');
  if (/^8801[3-9]\d{8}$/.test(digits)) return digits;
  if (/^01[3-9]\d{8}$/.test(digits)) return `88${digits}`;
  if (/^1[3-9]\d{8}$/.test(digits)) return `880${digits}`;
  return null;
}

async function sendSMS(rawNumber, message) {
  const number = normalizeBDPhone(rawNumber);
  if (!number) {
    return {
      ok: false,
      simulated: false,
      code: 1001,
      message: 'Invalid Bangladesh phone number. Expected 01XXXXXXXXX or +8801XXXXXXXXX.',
    };
  }

  const text = String(message || '').trim();
  if (!text) {
    return { ok: false, simulated: false, code: 1003, message: 'SMS message cannot be empty.' };
  }

  const apiKey = (process.env.BULKSMSBD_API_KEY || '').trim();
  const senderId = (process.env.BULKSMSBD_SENDER_ID || '').trim();

  if (!apiKey || !senderId) {
    // Graceful local simulation mode when BulkSMSBD credentials are not configured
    return {
      ok: true,
      simulated: true,
      code: 202,
      number,
      message: 'SMS logged in local simulation mode (add BULKSMSBD_API_KEY & BULKSMSBD_SENDER_ID in .env for live SMS).',
      previewText: text,
    };
  }

  try {
    const form = new URLSearchParams({
      api_key: apiKey,
      type: 'text',
      number,
      senderid: senderId,
      message: text,
    });
    const res = await fetch(BULKSMSBD_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(6000),
    });
    const raw = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch { parsed = { raw }; }
    const code = Number(parsed?.response_code ?? parsed?.code ?? (res.ok ? 202 : 1005));
    const ok = code === 202;
    return {
      ok,
      simulated: false,
      code,
      number,
      message: BULKSMSBD_ERROR_CODES[code] || parsed?.error_message || parsed?.success_message || `BulkSMSBD code ${code}`,
    };
  } catch (err) {
    return { ok: false, simulated: false, code: 1005, number, message: err.message || 'SMS network error' };
  }
}

module.exports = { normalizeBDPhone, sendSMS, BULKSMSBD_ERROR_CODES };
