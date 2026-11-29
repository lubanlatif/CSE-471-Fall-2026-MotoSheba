// api/auth/login.js — POST /api/auth/login
const { col } = require('../../lib/db');
const { verifyPassword, signToken, setAuthCookie, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const body = await readJsonBody(req);
    const email = sanitize(body.email, 120).toLowerCase();
    const password = String(body.password || '');

    const users = await col('users');
    const user = await users.findOne({ email });
    if (!user) return res.status(401).json({ error: 'Invalid email or password.' });
    if (user.status === 'suspended') return res.status(403).json({ error: 'This account has been suspended.' });

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) return res.status(401).json({ error: 'Invalid email or password.' });

    const token = signToken(user);
    setAuthCookie(res, token);

    await writeAuditLog({
      actorId: user._id,
      actorRole: user.role,
      action: 'auth.login',
      targetId: user._id,
      targetType: 'user',
    });

    return res.status(200).json({
      user: {
        id: String(user._id),
        email: user.email,
        name: user.name,
        phone: user.phone || '',
        role: user.role,
        verified: Boolean(user.verified),
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
