// api/admin/queue.js — GET /api/admin/queue
const { col } = require('../../lib/db');
const { requireAuth } = require('../../lib/auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res, ['admin']);
  if (!user) return;

  try {
    const [profiles, listings, users, aiFlags, applications, complaints] = await Promise.all([
      (await col('profiles')).find({ verificationStatus: 'pending' }).sort({ updatedAt: -1 }).toArray(),
      (await col('listings')).find({ status: { $in: ['pending_review', 'flagged'] } }).sort({ createdAt: -1 }).toArray(),
      (await col('users')).countDocuments(),
      (await col('aiFlags')).find({}).toArray(),
      (await col('applications')).countDocuments(),
      (await col('complaints')).find({ status: 'open' }).toArray(),
    ]);

    const confirmedFlags = aiFlags.filter((f) => f.reviewStatus === 'confirmed').length;
    const dismissedFlags = aiFlags.filter((f) => f.reviewStatus === 'dismissed').length;
    const reviewedFlags = confirmedFlags + dismissedFlags;

    return res.status(200).json({
      pendingVerifications: profiles,
      pendingListings: listings,
      openComplaints: complaints,
      metrics: {
        totalUsers: users,
        totalApplications: applications,
        totalAiFlags: aiFlags.length,
        pendingAiFlags: aiFlags.filter((f) => f.reviewStatus === 'pending').length,
        extractionPrecisionPct: reviewedFlags > 0 ? Math.round((confirmedFlags / reviewedFlags) * 100) : null,
        falsePositiveRatePct: reviewedFlags > 0 ? Math.round((dismissedFlags / reviewedFlags) * 100) : null,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
