// api/garage-financing/evidence.js — GET /api/garage-financing/evidence (Platform-generated verified business activity evidence)
const { col, toObjectId } = require('../../lib/db');
const { requireAuth } = require('../../lib/auth');

async function computeGarageEvidence(garageId) {
  const [repairOrders, invoices, bookings, serviceRecords] = await Promise.all([
    (await col('repairOrders')).find({ garageId }).toArray(),
    (await col('invoices')).find({ garageId }).toArray(),
    (await col('bookings')).find({ garageId }).toArray(),
    (await col('serviceRecords')).find({ garageId, provenanceStatus: 'verified' }).toArray(),
  ]);

  const completedOrders = repairOrders.filter((r) => ['Completed', 'Delivered'].includes(r.status)).length;
  const paidInvoices = invoices.filter((i) => i.status === 'paid');
  const paidInvoiceVolume = paidInvoices.reduce((s, i) => s + (Number(i.grandTotal) || 0), 0);
  const completedBookings = bookings.filter((b) => b.status === 'completed').length;
  const verifiedServiceVolume = serviceRecords.reduce((s, r) => s + (Number(r.invoiceTotal) || 0), 0);

  return {
    generatedAt: new Date(),
    garageId,
    source: 'motosheba_platform_verified_records',
    metrics: {
      totalRepairOrders: repairOrders.length,
      completedRepairOrders: completedOrders,
      totalInvoicesIssued: invoices.length,
      paidInvoicesCount: paidInvoices.length,
      paidInvoiceVolumeBdt: paidInvoiceVolume,
      completedLegacyBookings: completedBookings,
      verifiedServiceRecordsCount: serviceRecords.length,
      verifiedServiceVolumeBdt: verifiedServiceVolume,
      combinedVerifiedRevenueBdt: paidInvoiceVolume + verifiedServiceVolume,
    },
    recentPaidInvoices: paidInvoices.slice(0, 10).map((i) => ({
      invoiceNumber: i.invoiceNumber,
      grandTotal: i.grandTotal,
      paidAt: i.paidAt || i.updatedAt,
      vehicleInfo: i.vehicleInfo,
    })),
  };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res, ['garage', 'provider', 'admin']);
  if (!user) return;

  const garagesCol = await col('garages');
  let garage = null;
  if (req.query?.garageId && toObjectId(req.query.garageId)) {
    garage = await garagesCol.findOne({ _id: toObjectId(req.query.garageId) });
  } else if (user.role === 'garage') {
    garage = await garagesCol.findOne({ ownerId: user.id });
  }
  if (!garage) return res.status(404).json({ error: 'Registered garage not found.' });
  if (user.role === 'garage' && garage.ownerId !== user.id) {
    return res.status(403).json({ error: 'Not authorized to view another garage evidence.' });
  }

  const evidence = await computeGarageEvidence(String(garage._id));
  return res.status(200).json({ garage: { _id: garage._id, name: garage.name, verified: garage.verified }, evidence });
};

module.exports.computeGarageEvidence = computeGarageEvidence;
