// lib/auth.js — JWT httpOnly cookie auth, bcrypt password hashing, RBAC, and audit logging
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { col, toObjectId } = require('./db');

const COOKIE_NAME = 'ms_token';
const VALID_ROLES = ['buyer', 'seller', 'dealer', 'garage', 'mechanic', 'provider', 'admin'];

function getJwtSecret() {
  return process.env.JWT_SECRET || process.env.AUTH_SECRET || 'motosheba_dev_jwt_secret_2026';
}

async function hashPassword(plain) {
  return bcrypt.hash(String(plain), 10);
}

async function verifyPassword(plain, hash) {
  return bcrypt.compare(String(plain), String(hash || ''));
}

function signToken(user) {
  return jwt.sign(
    {
      sub: String(user._id),
      email: user.email,
      name: user.name || '',
      role: user.role,
    },
    getJwtSecret(),
    { expiresIn: '7d' }
  );
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function setAuthCookie(res, token) {
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${7 * 24 * 60 * 60}`,
  ];
  if (isProd) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearAuthCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
}

function getSessionUser(req) {
  try {
    const cookies = parseCookies(req.headers && req.headers.cookie);
    let token = cookies[COOKIE_NAME];
    if (!token && req.headers && req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      token = req.headers.authorization.slice(7).trim();
    }
    if (!token) return null;
    const decoded = jwt.verify(token, getJwtSecret());
    return {
      id: decoded.sub,
      email: decoded.email,
      name: decoded.name,
      role: decoded.role,
    };
  } catch {
    return null;
  }
}

async function requireAuth(req, res, allowedRoles = null) {
  const session = getSessionUser(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return null;
  }
  const users = await col('users');
  const dbUser = await users.findOne({ _id: toObjectId(session.id) }, { projection: { passwordHash: 0 } });
  if (!dbUser || dbUser.status === 'suspended') {
    res.status(403).json({ error: 'Account is inactive or suspended.' });
    return null;
  }
  if (Array.isArray(allowedRoles) && allowedRoles.length > 0 && !allowedRoles.includes(dbUser.role)) {
    res.status(403).json({ error: `Access restricted. Required role: ${allowedRoles.join(' or ')}.` });
    return null;
  }
  return {
    id: String(dbUser._id),
    _id: dbUser._id,
    email: dbUser.email,
    name: dbUser.name,
    phone: dbUser.phone || '',
    role: dbUser.role,
    verified: Boolean(dbUser.verified),
    status: dbUser.status || 'active',
  };
}

async function writeAuditLog({ actorId, actorRole, action, targetId, targetType, details }) {
  try {
    const logs = await col('auditLogs');
    await logs.insertOne({
      actorId: actorId ? String(actorId) : 'system',
      actorRole: actorRole || 'system',
      action: String(action),
      targetId: targetId ? String(targetId) : null,
      targetType: targetType || null,
      details: details || {},
      at: new Date(),
    });
  } catch (err) {
    console.error('[auditLog] failed:', err.message);
  }
}

module.exports = {
  COOKIE_NAME,
  VALID_ROLES,
  hashPassword,
  verifyPassword,
  signToken,
  setAuthCookie,
  clearAuthCookie,
  getSessionUser,
  requireAuth,
  writeAuditLog,
};
