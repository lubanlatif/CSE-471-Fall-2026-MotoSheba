// api/workshop/invoices/index.js — GET (paginated) & POST (generate invoice from repair order -> PayStation & Vehicle Passport)
const crypto = require('crypto');
const { col, toObjectId } = require('../../../lib/db');
const { requireAuth, writeAuditLog } = require('../../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../../lib/validate');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const invoicesCol = await col('invoices');
  const garagesCol = await col('garages');

  if (req.method === 'GET') {
    const q = req.query || {};
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 20));
    const skip = (page - 1) * limit;

    let filter = {};
    if (user.role === 'admin') {
      // all
    } else if (user.role === 'garage' || user.role === 'mechanic') {
      const owned = await garagesCol.find(user.role === 'garage' ? { ownerId: user.id } : {}).toArray();
      filter = { garageId: { $in: owned.map((g) => String(g._id)) } };
    } else {
      filter = { customerId: user.id };
    }

    const [items, total] = await Promise.all([
      invoicesCol.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      invoicesCol.countDocuments(filter),
    ]);

    return res.status(200).json({
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  }

  if (req.method === 'POST') {
    if (!['garage', 'admin'].includes(user.role)) {
      return res.status(403).json({ error: 'Only workshop managers or admins can generate service invoices.' });
    }
    try {
      const body = await readJsonBody(req);
      const roId = toObjectId(body.repairOrderId);
      if (!roId) return res.status(400).json({ error: 'Valid repairOrderId is required.' });

      const repairOrders = await col('repairOrders');
      const order = await repairOrders.findOne({ _id: roId });
      if (!order) return res.status(404).json({ error: 'Repair order not found.' });

      const existingInv = await invoicesCol.findOne({ repairOrderId: String(order._id) });
      if (existingInv) {
        return res.status(200).json({ item: existingInv, alreadyGenerated: true });
      }

      const [laborRecords, partsUsage, jobCard] = await Promise.all([
        (await col('laborRecords')).find({ repairOrderId: String(order._id) }).toArray(),
        (await col('partsUsage')).find({ repairOrderId: String(order._id) }).toArray(),
        (await col('vehicleJobCards')).findOne({ repairOrderId: String(order._id) }),
      ]);

      const laborTotal = laborRecords.reduce((s, r) => s + (Number(r.totalCost) || 0), 0);
      const partsTotal = partsUsage.reduce((s, p) => s + (Number(p.totalCost) || 0), 0);
      const baseServiceFee = laborTotal === 0 && partsTotal === 0 ? Math.round(clampNumber(body.baseServiceFee ?? order.estimatedTotal, 0, 5000000, 2500)) : 0;
      const subtotal = laborTotal + partsTotal + baseServiceFee;
      const vatPct = clampNumber(body.vatPct ?? 5, 0, 25, 5);
      const vatAmount = Math.round((subtotal * vatPct) / 100);
      const grandTotal = subtotal + vatAmount;

      const now = new Date();
      const invoiceNumber = `INV-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const invoiceDoc = {
        invoiceNumber,
        repairOrderId: String(order._id),
        orderNumber: order.orderNumber,
        garageId: order.garageId,
        garageName: order.garageName,
        customerId: order.customerId,
        customerName: order.customerName,
        vehicleId: order.vehicleId,
        vehicleInfo: order.vehicleInfo,
        serviceSummary: sanitize(body.serviceSummary || jobCard?.workPerformed || order.serviceName, 1000),
        lineItems: [
          ...(baseServiceFee > 0 ? [{ type: 'service', description: order.serviceName, qty: 1, unitPrice: baseServiceFee, total: baseServiceFee }] : []),
          ...laborRecords.map((l) => ({ type: 'labor', description: l.description, qty: l.hours, unitPrice: l.hourlyRate, total: l.totalCost })),
          ...partsUsage.map((p) => ({ type: 'part', description: p.partName, qty: p.quantity, unitPrice: p.unitPrice, total: p.totalCost })),
        ],
        laborTotal,
        partsTotal,
        subtotal,
        vatPct,
        vatAmount,
        grandTotal,
        currency: 'BDT',
        status: 'unpaid',
        paymentTransactionId: null,
        paidAt: null,
        issuedBy: user.name,
        createdAt: now,
        updatedAt: now,
      };

      const ins = await invoicesCol.insertOne(invoiceDoc);
      invoiceDoc._id = ins.insertedId;

      await repairOrders.updateOne(
        { _id: roId },
        {
          $set: { invoiceId: String(invoiceDoc._id), invoiceNumber, finalTotal: grandTotal, updatedAt: now },
        }
      );

      // Cross-module: Append Verified Service Record to Vehicle Digital Passport if linked
      if (order.vehicleId) {
        const serviceRecords = await col('serviceRecords');
        await serviceRecords.insertOne({
          bookingId: order.appointmentId || null,
          repairOrderId: String(order._id),
          invoiceNumber,
          vehicleId: String(order.vehicleId),
          garageId: order.garageId,
          garageName: order.garageName,
          workCompleted: invoiceDoc.serviceSummary,
          partsUsed: partsUsage.map((p) => `${p.partName} (x${p.quantity})`).join(', '),
          invoiceTotal: grandTotal,
          serviceDate: now,
          provenanceStatus: 'verified',
          submittedBy: user.id,
          createdAt: now,
        });
      }

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'invoice.generate',
        targetId: invoiceDoc._id,
        targetType: 'invoice',
        details: { invoiceNumber, repairOrderId: String(order._id), grandTotal },
      });

      return res.status(201).json({ item: invoiceDoc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
