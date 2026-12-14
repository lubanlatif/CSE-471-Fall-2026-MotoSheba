// lib/rateLimit.js — Lightweight sliding-window rate limiter for sensitive API endpoints
const buckets = global._msRateBuckets || new Map();
global._msRateBuckets = buckets;

function checkRateLimit(key, { windowMs = 60000, max = 30 } = {}) {
  const now = Date.now();
  const cutoff = now - windowMs;
  const entry = (buckets.get(key) || []).filter((ts) => ts > cutoff);
  if (entry.length >= max) {
    buckets.set(key, entry);
    const retryAfterSec = Math.max(1, Math.ceil((entry[0] + windowMs - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSec };
  }
  entry.push(now);
  buckets.set(key, entry);
  return { allowed: true, remaining: Math.max(0, max - entry.length), retryAfterSec: 0 };
}

function enforceRateLimit(req, res, scope, opts = {}) {
  const ip = (req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip'])) || req.socket?.remoteAddress || 'local';
  const key = `${scope}:${String(ip).split(',')[0].trim()}`;
  const result = checkRateLimit(key, opts);
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
    res.status(429).json({
      error: `Too many requests. Please wait ${result.retryAfterSec}s before trying again.`,
      retryAfterSec: result.retryAfterSec,
    });
    return false;
  }
  return true;
}

module.exports = { checkRateLimit, enforceRateLimit };
