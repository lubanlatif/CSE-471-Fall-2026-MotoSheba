// api/workshop/orders/index.js — GET (paginated, RBAC) & POST /api/workshop/orders
const crypto = require('crypto');
const { col, toObjectId } = require('../../../lib/db');
const { requireAuth, writeAuditLog } = require('../../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../../lib/validate');

const REPAIR_ORDER_STAGES = [
  'Pending',
  'Accepted',
  'Vehicle Received',
  'Diagnosis',
  'In Progress',
  'Awaiting Parts',
  'Quality Check',
  'Completed',
  'Delivered',
];

function sanitizeForCustomer(order) {
  const copy = { ...order };
  delete copy.internalNotes; // Customers must never see internal workshop notes
  return copy;
}

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const repairOrders = await col('repairOrders');
  const garages = await col('garages');
  const isWorkshopRole = ['garage', 'mechanic', 'admin'].includes(user.role);

  if (req.method === 'GET') {
    const q = req.query || {};
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 20));
    const skip = (page - 1) * limit;

    let filter = {};
    if (user.role === 'admin') {
      // Admin sees all
    } else if (user.role === 'garage') {
      const owned = await garages.find({ ownerId: user.id }).toArray();
      const ids = owned.map((g) => String(g._id));
      filter = { garageId: { $in: ids } };
    } else if (user.role === 'mechanic') {
      const mechanicsCol = await col('mechanics');
      const mechRecords = await mechanicsCol.find({ userId: user.id }).toArray();
      const gIds = mechRecords.map((m) => m.garageId);
      const mIds = mechRecords.map((m) => String(m._id));
      filter = gIds.length > 0
        ? { $or: [{ assignedMechanicId: { $in: mIds } }, { garageId: { $in: gIds } }] }
        : {};
    } else {
      filter = { customerId: user.id };
    }

    if (q.status && REPAIR_ORDER_STAGES.includes(q.status)) filter.status = q.status;
    if (q.garageId && isWorkshopRole) filter.garageId = sanitize(q.garageId, 60);

    const [rawItems, total] = await Promise.all([
      repairOrders.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      repairOrders.countDocuments(filter),
    ]);

    const items = isWorkshopRole ? rawItems : rawItems.map(sanitizeForCustomer);

    return res.status(200).json({
      stages: REPAIR_ORDER_STAGES,
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  }

  if (req.method === 'POST') {
    if (!['garage', 'admin'].includes(user.role)) {
      return res.status(403).json({ error: 'Only garage managers or admins can create walk-in repair orders.' });
    }
    try {
      const body = await readJsonBody(req);
      let garage = null;
      if (body.garageId && toObjectId(body.garageId)) {
        garage = await garages.findOne({ _id: toObjectId(body.garageId) });
      } else {
        garage = await garages.findOne({ ownerId: user.id });
      }
      if (!garage) return res.status(404).json({ error: 'Garage not found.' });

      const now = new Date();
      const orderNumber = `RO-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const doc = {
        orderNumber,
        appointmentId: null,
        garageId: String(garage._id),
        garageName: garage.name,
        customerId: body.customerId ? sanitize(body.customerId, 60) : user.id,
        customerName: sanitize(body.customerName || 'Walk-in Customer', 100),
        customerPhone: sanitize(body.customerPhone || '', 30),
        customerEmail: sanitize(body.customerEmail || '', 120),
        vehicleId: body.vehicleId ? sanitize(body.vehicleId, 60) : null,
        vehicleInfo: sanitize(body.vehicleInfo || '', 140),
        serviceName: sanitize(body.serviceName || 'General Repair', 120),
        bayId: body.bayId ? sanitize(body.bayId, 60) : null,
        bayName: sanitize(body.bayName || '', 80),
        assignedMechanicId: body.assignedMechanicId ? sanitize(body.assignedMechanicId, 60) : null,
        assignedMechanicName: sanitize(body.assignedMechanicName || '', 80),
        estimatedTotal: Math.round(clampNumber(body.estimatedTotal, 0, 5000000, 0)),
        status: 'Pending',
        statusHistory: [{ status: 'Pending', note: 'Repair order created by workshop manager.', by: user.name, at: now }],
        internalNotes: [],
        serviceRecommendations: [],
        managerReviewed: false,
        invoiceId: null,
        paymentStatus: 'unpaid',
        createdAt: now,
        updatedAt: now,
      };
      const ins = await repairOrders.insertOne(doc);
      doc._id = ins.insertedId;

      const jobCards = await col('vehicleJobCards');
      await jobCards.insertOne({
        repairOrderId: String(doc._id),
        garageId: doc.garageId,
        vehicleId: doc.vehicleId,
        vehicleInfo: doc.vehicleInfo,
        assignedMechanicId: doc.assignedMechanicId,
        assignedMechanicName: doc.assignedMechanicName,
        customerComplaint: sanitize(body.notes || doc.serviceName, 600),
        diagnosisSummary: '',
        workPerformed: '',
        odometerKm: null,
        qualityCheckPassed: false,
        createdAt: now,
        updatedAt: now,
      });

      await writeAuditLog({ actorId: user.id, actorRole: user.role, action: 'repair_order.create', targetId: doc._id, targetType: 'repairOrder' });
      return res.status(201).json({ item: doc });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

module.exports.REPAIR_ORDER_STAGES = REPAIR_ORDER_STAGES;
module.exports.sanitizeForCustomer = sanitizeForCustomer;
