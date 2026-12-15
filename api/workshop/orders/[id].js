// api/workshop/orders/[id].js — GET (full order + job card + labor + parts) & PATCH (assign, status, job card, labor, parts, notes, review)
const { col, toObjectId } = require('../../../lib/db');
const { requireAuth, writeAuditLog } = require('../../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../../lib/validate');
const { dispatchNotification } = require('../../../lib/notifications/engine');
const { REPAIR_ORDER_STAGES, sanitizeForCustomer } = require('./index');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = toObjectId(req.query && req.query.id);
  if (!id) return res.status(400).json({ error: 'Invalid repair order ID.' });

  const repairOrders = await col('repairOrders');
  const order = await repairOrders.findOne({ _id: id });
  if (!order) return res.status(404).json({ error: 'Repair order not found.' });

  const isWorkshopRole = ['garage', 'mechanic', 'admin'].includes(user.role);
  if (!isWorkshopRole && order.customerId !== user.id) {
    return res.status(403).json({ error: 'You are not authorized to access this repair order.' });
  }

  const orderIdStr = String(order._id);
  const [jobCardsCol, laborCol, partsCol, invoicesCol] = await Promise.all([
    col('vehicleJobCards'),
    col('laborRecords'),
    col('partsUsage'),
    col('invoices'),
  ]);

  if (req.method === 'GET') {
    const [jobCard, laborRecords, partsUsage, invoice] = await Promise.all([
      jobCardsCol.findOne({ repairOrderId: orderIdStr }),
      laborCol.find({ repairOrderId: orderIdStr }).sort({ createdAt: -1 }).toArray(),
      partsCol.find({ repairOrderId: orderIdStr }).sort({ createdAt: -1 }).toArray(),
      order.invoiceId && toObjectId(order.invoiceId) ? invoicesCol.findOne({ _id: toObjectId(order.invoiceId) }) : invoicesCol.findOne({ repairOrderId: orderIdStr }),
    ]);

    return res.status(200).json({
      order: isWorkshopRole ? order : sanitizeForCustomer(order),
      jobCard,
      laborRecords,
      partsUsage,
      invoice,
      stages: REPAIR_ORDER_STAGES,
    });
  }

  if (req.method === 'PATCH') {
    if (!isWorkshopRole) {
      return res.status(403).json({ error: 'Only workshop managers, mechanics, or admins can update repair orders.' });
    }
    try {
      const body = await readJsonBody(req);
      const action = sanitize(body.action || 'update_status', 40);
      const now = new Date();

      if (action === 'assign') {
        if (!['garage', 'admin'].includes(user.role)) {
          return res.status(403).json({ error: 'Only workshop managers or admins can assign mechanics.' });
        }
        const assignedMechanicId = sanitize(body.assignedMechanicId || '', 60);
        const assignedMechanicName = sanitize(body.assignedMechanicName || '', 100);
        await repairOrders.updateOne(
          { _id: id },
          {
            $set: { assignedMechanicId, assignedMechanicName, updatedAt: now },
            $push: { statusHistory: { status: order.status, note: `Assigned to mechanic: ${assignedMechanicName || assignedMechanicId}`, by: user.name, at: now } },
          }
        );
        await jobCardsCol.updateOne(
          { repairOrderId: orderIdStr },
          { $set: { assignedMechanicId, assignedMechanicName, updatedAt: now } }
        );
        await writeAuditLog({ actorId: user.id, actorRole: user.role, action: 'repair_order.assign', targetId: id, targetType: 'repairOrder', details: { assignedMechanicName } });
      } else if (action === 'update_status') {
        const nextStatus = sanitize(body.status, 40);
        if (!REPAIR_ORDER_STAGES.includes(nextStatus)) {
          return res.status(400).json({ error: `Invalid status. Allowed: ${REPAIR_ORDER_STAGES.join(', ')}` });
        }
        const note = sanitize(body.note || `Moved to ${nextStatus}`, 300);
        await repairOrders.updateOne(
          { _id: id },
          {
            $set: { status: nextStatus, updatedAt: now },
            $push: { statusHistory: { status: nextStatus, note, by: user.name, at: now } },
          }
        );

        // Cross-module: trigger centralized Notification Engine for customer
        if (order.customerId) {
          await dispatchNotification({
            eventKey: 'repair_order.status_changed',
            eventId: `${orderIdStr}:${nextStatus}:${now.getTime()}`,
            userId: order.customerId,
            phone: order.customerPhone,
            email: order.customerEmail,
            data: {
              customerName: order.customerName,
              orderNumber: order.orderNumber,
              vehicleInfo: order.vehicleInfo || 'your vehicle',
              garageName: order.garageName,
              status: nextStatus,
            },
          });
        }

        await writeAuditLog({ actorId: user.id, actorRole: user.role, action: 'repair_order.status', targetId: id, targetType: 'repairOrder', details: { from: order.status, to: nextStatus } });
      } else if (action === 'update_job_card') {
        const updates = { updatedAt: now };
        if (body.diagnosisSummary !== undefined) updates.diagnosisSummary = sanitize(body.diagnosisSummary, 1000);
        if (body.workPerformed !== undefined) updates.workPerformed = sanitize(body.workPerformed, 1500);
        if (body.odometerKm !== undefined) updates.odometerKm = Math.round(clampNumber(body.odometerKm, 0, 1500000, 0));
        if (typeof body.qualityCheckPassed === 'boolean') updates.qualityCheckPassed = body.qualityCheckPassed;
        await jobCardsCol.updateOne({ repairOrderId: orderIdStr }, { $set: updates }, { upsert: true });
      } else if (action === 'add_labor') {
        const description = sanitize(body.description, 200);
        const hours = Number(clampNumber(body.hours, 0.25, 200, 1).toFixed(2));
        const hourlyRate = Math.round(clampNumber(body.hourlyRate, 100, 50000, 1000));
        if (!description) return res.status(400).json({ error: 'Labor description is required.' });
        await laborCol.insertOne({
          repairOrderId: orderIdStr,
          garageId: order.garageId,
          mechanicId: user.id,
          mechanicName: user.name,
          description,
          hours,
          hourlyRate,
          totalCost: Math.round(hours * hourlyRate),
          createdAt: now,
        });
      } else if (action === 'add_part') {
        const partName = sanitize(body.partName, 160);
        const partNumber = sanitize(body.partNumber || '', 60);
        const quantity = Math.round(clampNumber(body.quantity, 1, 100, 1));
        const unitPrice = Math.round(clampNumber(body.unitPrice, 0, 5000000, 0));
        if (!partName) return res.status(400).json({ error: 'Part name is required.' });
        await partsCol.insertOne({
          repairOrderId: orderIdStr,
          garageId: order.garageId,
          partName,
          partNumber,
          quantity,
          unitPrice,
          totalCost: quantity * unitPrice,
          addedBy: user.name,
          createdAt: now,
        });
      } else if (action === 'add_internal_note') {
        const text = sanitize(body.note, 600);
        if (!text) return res.status(400).json({ error: 'Internal note text is required.' });
        await repairOrders.updateOne(
          { _id: id },
          {
            $set: { updatedAt: now },
            $push: { internalNotes: { text, by: user.name, role: user.role, at: now } },
          }
        );
      } else if (action === 'add_recommendation') {
        const text = sanitize(body.recommendation, 500);
        const priority = ['low', 'medium', 'high'].includes(body.priority) ? body.priority : 'medium';
        if (!text) return res.status(400).json({ error: 'Recommendation text is required.' });
        await repairOrders.updateOne(
          { _id: id },
          {
            $set: { updatedAt: now },
            $push: { serviceRecommendations: { text, priority, by: user.name, at: now } },
          }
        );
      } else if (action === 'manager_review') {
        if (!['garage', 'admin'].includes(user.role)) {
          return res.status(403).json({ error: 'Only workshop managers or admins can approve completed work.' });
        }
        await repairOrders.updateOne(
          { _id: id },
          {
            $set: { managerReviewed: true, managerReviewNote: sanitize(body.note || 'Reviewed and approved for invoicing.', 300), managerReviewedBy: user.name, managerReviewedAt: now, updatedAt: now },
            $push: { statusHistory: { status: order.status, note: `Manager Review Approved by ${user.name}`, by: user.name, at: now } },
          }
        );
      } else {
        return res.status(400).json({ error: 'Unknown action.' });
      }

      const [updatedOrder, jobCard, laborRecords, partsUsage] = await Promise.all([
        repairOrders.findOne({ _id: id }),
        jobCardsCol.findOne({ repairOrderId: orderIdStr }),
        laborCol.find({ repairOrderId: orderIdStr }).sort({ createdAt: -1 }).toArray(),
        partsCol.find({ repairOrderId: orderIdStr }).sort({ createdAt: -1 }).toArray(),
      ]);

      return res.status(200).json({ order: updatedOrder, jobCard, laborRecords, partsUsage });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
