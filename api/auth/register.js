// api/auth/register.js — POST /api/auth/register
const { col } = require('../../lib/db');
const { VALID_ROLES, hashPassword, signToken, setAuthCookie, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, isValidEmail, sanitize } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const body = await readJsonBody(req);
    const email = sanitize(body.email, 120).toLowerCase();
    const password = String(body.password || '');
    const name = sanitize(body.name, 80);
    const phone = sanitize(body.phone, 30);
    const requestedRole = sanitize(body.role || 'buyer', 20).toLowerCase();
    // Self-registration cannot grant admin directly
    const role = VALID_ROLES.includes(requestedRole) && requestedRole !== 'admin' ? requestedRole : 'buyer';

    if (!isValidEmail(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    if (!name) return res.status(400).json({ error: 'Full name is required.' });

    const users = await col('users');
    const existing = await users.findOne({ email });
    if (existing) return res.status(409).json({ error: 'An account with this email already exists.' });

    const passwordHash = await hashPassword(password);
    const now = new Date();
    const userDoc = {
      email,
      passwordHash,
      name,
      phone,
      role,
      status: 'active',
      verified: role === 'buyer',
      createdAt: now,
      updatedAt: now,
    };

    const result = await users.insertOne(userDoc);
    userDoc._id = result.insertedId;

    // Create profile record for dealer/seller/garage/provider
    const profiles = await col('profiles');
    await profiles.insertOne({
      userId: String(result.insertedId),
      businessName: sanitize(body.businessName || name, 120),
      licenseNo: sanitize(body.licenseNo || '', 60),
      city: sanitize(body.city || 'Dhaka', 60),
      bio: sanitize(body.bio || '', 400),
      verificationStatus: role === 'buyer' ? 'verified' : 'pending',
      createdAt: now,
      updatedAt: now,
    });

    await writeAuditLog({
      actorId: result.insertedId,
      actorRole: role,
      action: 'auth.register',
      targetId: result.insertedId,
      targetType: 'user',
      details: { email, role },
    });

    const token = signToken(userDoc);
    setAuthCookie(res, token);
    return res.status(201).json({
      user: { id: String(userDoc._id), email, name, phone, role, verified: userDoc.verified },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
