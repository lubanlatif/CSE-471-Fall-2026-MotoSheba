// lib/paystation.js — PayStation Bangladesh Payment Gateway Adapter (Sandbox & Live)
// Docs: https://www.paystation.com.bd/documentation

function getPayStationConfig() {
  const env = (process.env.PAYSTATION_ENV || 'sandbox').toLowerCase();
  const defaultBase = env === 'live'
    ? 'https://api.paystation.com.bd'
    : 'https://sandbox.paystation.com.bd';
  let baseUrl = (process.env.PAYSTATION_BASE_URL || defaultBase).replace(/\/+$/, '');
  // Safety guard: never send sandbox credentials to live endpoint
  if (env === 'sandbox' && !baseUrl.includes('sandbox')) {
    baseUrl = 'https://sandbox.paystation.com.bd';
  }
  const merchantId = (process.env.PAYSTATION_MERCHANT_ID || '').trim();
  const password = (process.env.PAYSTATION_PASSWORD || '').trim();
  const payWithCharge = Number(process.env.PAYSTATION_PAY_WITH_CHARGE || 0) === 1 ? 1 : 0;
  const appUrl = (process.env.APP_URL || process.env.SITE_URL || 'http://localhost:4321').replace(/\/+$/, '');

  return {
    env,
    baseUrl,
    merchantId,
    password,
    payWithCharge,
    appUrl,
    hasLiveSandboxCreds: Boolean(merchantId && password),
  };
}

/**
 * Initiates a PayStation checkout session.
 * - When PAYSTATION_MERCHANT_ID & PAYSTATION_PASSWORD are set, calls POST /initiate-payment on PayStation Sandbox.
 * - Otherwise, returns the built-in local PayStation Sandbox simulator URL so checkout can be tested immediately.
 */
async function initiatePayStationPayment({
  invoiceNumber,
  amount,
  currency = 'BDT',
  custName,
  custPhone,
  custEmail,
  custAddress = 'Dhaka, Bangladesh',
  reference = 'MotoSheba Payment',
  checkoutItems = '',
  callbackUrl,
}) {
  const cfg = getPayStationConfig();
  const resolvedCallback = callbackUrl || `${cfg.appUrl}/payment-callback`;

  if (!cfg.hasLiveSandboxCreds) {
    return {
      mode: 'local_sandbox_simulator',
      environment: cfg.env,
      invoiceNumber,
      paymentUrl: `/payment-sandbox?invoice=${encodeURIComponent(invoiceNumber)}`,
      message: 'PayStation local sandbox simulator session created. Set PAYSTATION_MERCHANT_ID and PAYSTATION_PASSWORD in .env to call PayStation Sandbox API directly.',
    };
  }

  const payload = {
    merchantId: cfg.merchantId,
    password: cfg.password,
    invoice_number: invoiceNumber,
    currency,
    payment_amount: Number(amount),
    pay_with_charge: cfg.payWithCharge,
    reference,
    cust_name: custName || 'MotoSheba Customer',
    cust_phone: custPhone || '01700000000',
    cust_email: custEmail || 'customer@motosheba.com',
    cust_address: custAddress,
    callback_url: resolvedCallback,
    checkout_items: checkoutItems || reference,
  };

  const response = await fetch(`${cfg.baseUrl}/initiate-payment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || String(data.status_code) !== '200' || !data.payment_url) {
    throw new Error(data.message || `PayStation initiate-payment failed (HTTP ${response.status})`);
  }

  return {
    mode: 'paystation_sandbox_api',
    environment: cfg.env,
    invoiceNumber: data.invoice_number || invoiceNumber,
    paymentUrl: data.payment_url,
    message: data.message || 'Payment link created.',
    raw: data,
  };
}

/**
 * Server-to-server transaction verification via PayStation POST /transaction-status.
 * PayStation requires `merchantId` in HTTP headers for status checks.
 */
async function verifyPayStationTransaction(invoiceNumber) {
  const cfg = getPayStationConfig();

  if (!cfg.hasLiveSandboxCreds) {
    return {
      mode: 'local_sandbox_simulator',
      verifiedRemotely: false,
      invoiceNumber,
    };
  }

  const response = await fetch(`${cfg.baseUrl}/transaction-status`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      merchantId: cfg.merchantId,
    },
    body: JSON.stringify({ invoice_number: invoiceNumber }),
  });

  const data = await response.json().catch(() => ({}));
  const trxData = data.data || {};
  const trxStatusRaw = String(trxData.trx_status || data.status || '').toLowerCase();

  let normalizedStatus = 'processing';
  if (trxStatusRaw === 'success' || trxStatusRaw === 'successful' || trxStatusRaw === 'paid') {
    normalizedStatus = 'paid';
  } else if (trxStatusRaw === 'failed' || trxStatusRaw === 'fail') {
    normalizedStatus = 'failed';
  } else if (trxStatusRaw === 'cancel' || trxStatusRaw === 'cancelled' || trxStatusRaw === 'canceled') {
    normalizedStatus = 'cancelled';
  }

  return {
    mode: 'paystation_sandbox_api',
    verifiedRemotely: true,
    status: normalizedStatus,
    trxId: trxData.trx_id || null,
    paymentAmount: trxData.payment_amount ? Number(trxData.payment_amount) : null,
    paymentMethod: trxData.payment_method || null,
    raw: data,
  };
}

/**
 * Initiates a PayStation refund (sandbox/live) or records a local sandbox refund when creds are not set.
 */
async function refundPayStationTransaction({ invoiceNumber, trxId, amount, reason = 'Customer refund request' }) {
  const cfg = getPayStationConfig();
  if (!cfg.hasLiveSandboxCreds) {
    return {
      ok: true,
      mode: 'local_sandbox_simulator',
      refundId: `REF-${Date.now().toString(36).toUpperCase()}`,
      status: 'refunded',
      message: 'Refund processed in PayStation local sandbox simulator.',
    };
  }

  try {
    const response = await fetch(`${cfg.baseUrl}/refund-transaction`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        merchantId: cfg.merchantId,
      },
      body: JSON.stringify({
        merchantId: cfg.merchantId,
        password: cfg.password,
        invoice_number: invoiceNumber,
        trx_id: trxId,
        refund_amount: Number(amount),
        reason,
      }),
    });
    const data = await response.json().catch(() => ({}));
    const ok = response.ok && (String(data.status_code) === '200' || String(data.status).toLowerCase() === 'success');
    return {
      ok,
      mode: 'paystation_sandbox_api',
      refundId: data.refund_id || `REF-${Date.now().toString(36).toUpperCase()}`,
      status: ok ? 'refunded' : 'refund_failed',
      message: data.message || (ok ? 'Refund submitted to PayStation.' : `PayStation refund HTTP ${response.status}`),
      raw: data,
    };
  } catch (err) {
    return { ok: false, mode: 'paystation_sandbox_api', status: 'refund_failed', message: err.message };
  }
}

module.exports = {
  getPayStationConfig,
  initiatePayStationPayment,
  verifyPayStationTransaction,
  refundPayStationTransaction,
};
