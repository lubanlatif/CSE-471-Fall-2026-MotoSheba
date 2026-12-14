// api/appointments/index.js — GET (paginated) & POST /api/appointments
// Prevents double-booking of bay/mechanic, syncs with Google Calendar, auto-creates RepairOrder on confirm, dispatches notifications.
const crypto = require('crypto');
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');
const { createCalendarEvent, getGoogleCalendarConfig } = require('../../lib/googleCalendar');
const { dispatchNotification } = require('../../lib/notifications/engine');
const { ensureGarageResources } = require('./slots');

async function createRepairOrderForAppointment(appointment) {
  const repairOrders = await col('repairOrders');
  const existing = await repairOrders.findOne({ appointmentId: String(appointment._id) });
  if (existing) return existing;

  const now = new Date();
  const orderNumber = `RO-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const orderDoc = {
    orderNumber,
    appointmentId: String(appointment._id),
    garageId: appointment.garageId,
    garageName: appointment.garageName,
    customerId: appointment.customerId,
    customerName: appointment.customerName,
    customerPhone: appointment.customerPhone || '',
    customerEmail: appointment.customerEmail || '',
    vehicleId: appointment.vehicleId || null,
    vehicleInfo: appointment.vehicleInfo || '',
    serviceName: appointment.serviceName,
    bayId: appointment.bayId || null,
    bayName: appointment.bayName || '',
    assignedMechanicId: appointment.mechanicId || null,
    assignedMechanicName: appointment.mechanicName || '',
    estimatedTotal: appointment.price || 0,
    status: 'Pending',
    statusHistory: [
      { status: 'Pending', note: 'Automatically generated from confirmed service appointment.', by: 'System', at: now },
    ],
    internalNotes: [],
    serviceRecommendations: [],
    managerReviewed: false,
    invoiceId: null,
    paymentStatus: 'unpaid',
    createdAt: now,
    updatedAt: now,
  };

  const ins = await repairOrders.insertOne(orderDoc);
  orderDoc._id = ins.insertedId;

  const jobCards = await col('vehicleJobCards');
  await jobCards.insertOne({
    repairOrderId: String(orderDoc._id),
    garageId: appointment.garageId,
    vehicleId: appointment.vehicleId || null,
    vehicleInfo: appointment.vehicleInfo || '',
    assignedMechanicId: appointment.mechanicId || null,
    assignedMechanicName: appointment.mechanicName || '',
    customerComplaint: appointment.notes || appointment.serviceName,
    diagnosisSummary: '',
    workPerformed: '',
    odometerKm: null,
    qualityCheckPassed: false,
    createdAt: now,
    updatedAt: now,
  });

  return orderDoc;
}

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const appointments = await col('appointments');
  const garages = await col('garages');

  if (req.method === 'GET') {
    const q = req.query || {};
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 20));
    const skip = (page - 1) * limit;

    let filter = {};
    if (user.role === 'garage' || user.role === 'mechanic') {
      const owned = await garages.find(user.role === 'garage' ? { ownerId: user.id } : {}).toArray();
      const ids = owned.map((g) => String(g._id));
      filter = user.role === 'garage'
        ? { $or: [{ garageId: { $in: ids } }, { customerId: user.id }] }
        : { $or: [{ mechanicUserId: user.id }, { garageId: { $in: ids } }] };
    } else if (user.role !== 'admin') {
      filter = { customerId: user.id };
    }

    if (q.garageId) filter.garageId = sanitize(q.garageId, 60);
    if (q.date) filter.date = sanitize(q.date, 20);
    if (q.status) filter.status = sanitize(q.status, 30);

    const [items, total] = await Promise.all([
      appointments.find(filter).sort({ date: -1, startTime: -1, createdAt: -1 }).skip(skip).limit(limit).toArray(),
      appointments.countDocuments(filter),
    ]);

    return res.status(200).json({
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      calendarConfig: getGoogleCalendarConfig().mode,
    });
  }

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const garageOid = toObjectId(body.garageId);
      if (!garageOid) return res.status(400).json({ error: 'Valid garageId is required.' });

      const garage = await garages.findOne({ _id: garageOid });
      if (!garage) return res.status(404).json({ error: 'Garage not found.' });

      const date = sanitize(body.date, 20);
      const startTime = sanitize(body.startTime, 10);
      const endTime = sanitize(body.endTime || '', 10) || `${String(Number(startTime.split(':')[0] || 9) + 1).padStart(2, '0')}:00`;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(startTime)) {
        return res.status(400).json({ error: 'Valid date (YYYY-MM-DD) and startTime (HH:MM) are required.' });
      }

      const gid = String(garage._id);
      const { bays, mechanics } = await ensureGarageResources(gid);

      // Resolve selected or first available bay & mechanic
      const existingAtSlot = await appointments
        .find({ garageId: gid, date, startTime, status: { $nin: ['cancelled'] } })
        .toArray();

      let chosenBay = body.bayId ? bays.find((b) => String(b._id) === String(body.bayId)) : null;
      if (chosenBay) {
        if (existingAtSlot.some((a) => String(a.bayId) === String(chosenBay._id))) {
          return res.status(409).json({ error: `Double-booking prevented: ${chosenBay.name} is already booked for ${date} ${startTime}.` });
        }
      } else {
        chosenBay = bays.find((b) => !existingAtSlot.some((a) => String(a.bayId) === String(b._id)));
        if (!chosenBay) {
          return res.status(409).json({ error: `No service bays are available on ${date} at ${startTime}.` });
        }
      }

      let chosenMech = body.mechanicId ? mechanics.find((m) => String(m._id) === String(body.mechanicId)) : null;
      if (chosenMech) {
        if (existingAtSlot.some((a) => String(a.mechanicId) === String(chosenMech._id))) {
          return res.status(409).json({ error: `Double-booking prevented: Mechanic ${chosenMech.name} is already assigned for ${date} ${startTime}.` });
        }
      } else {
        chosenMech = mechanics.find((m) => !existingAtSlot.some((a) => String(a.mechanicId) === String(m._id)));
        if (!chosenMech) {
          return res.status(409).json({ error: `No mechanics are available on ${date} at ${startTime}.` });
        }
      }

      const serviceName = sanitize(body.serviceName || 'General Inspection', 120);
      const matchedSvc = (garage.services || []).find((s) => s.name === serviceName);
      const price = Math.round(clampNumber(body.price ?? matchedSvc?.price ?? 2500, 0, 5000000, 2500));
      const depositAmount = Math.round(clampNumber(body.depositAmount ?? Math.min(1000, Math.round(price * 0.2)), 0, price, 500));
      const confirmImmediately = body.confirmImmediately !== false;
      const status = confirmImmediately ? 'confirmed' : 'requested';

      const now = new Date();
      const doc = {
        garageId: gid,
        garageName: garage.name,
        garageAddress: garage.address || garage.city,
        garageOwnerId: garage.ownerId || null,
        customerId: user.id,
        customerName: user.name,
        customerPhone: sanitize(body.phone || user.phone || '', 30),
        customerEmail: user.email,
        vehicleId: body.vehicleId ? sanitize(body.vehicleId, 60) : null,
        vehicleInfo: sanitize(body.vehicleInfo || '', 140),
        serviceName,
        price,
        depositAmount,
        depositStatus: 'unpaid',
        date,
        startTime,
        endTime,
        bayId: String(chosenBay._id),
        bayName: chosenBay.name,
        mechanicId: String(chosenMech._id),
        mechanicUserId: chosenMech.userId || null,
        mechanicName: chosenMech.name,
        notes: sanitize(body.notes || '', 600),
        status,
        calendarSync: { status: 'pending', mode: null, externalEventId: null, htmlLink: null, lastSyncedAt: null, error: null },
        repairOrderId: null,
        statusHistory: [{ status, note: 'Appointment created.', by: user.name, at: now }],
        createdAt: now,
        updatedAt: now,
      };

      const ins = await appointments.insertOne(doc);
      doc._id = ins.insertedId;

      let repairOrder = null;
      if (status === 'confirmed') {
        const calRes = await createCalendarEvent(doc, garage.calendarConfig?.calendarId);
        const calendarEvents = await col('calendarEvents');
        await calendarEvents.updateOne(
          { appointmentId: String(doc._id) },
          {
            $set: {
              appointmentId: String(doc._id),
              garageId: gid,
              calendarId: calRes.calendarId,
              externalEventId: calRes.externalEventId || null,
              htmlLink: calRes.htmlLink || null,
              mode: calRes.mode,
              syncStatus: calRes.syncStatus,
              lastError: calRes.error || null,
              updatedAt: new Date(),
            },
            $setOnInsert: { createdAt: now },
          },
          { upsert: true }
        );

        repairOrder = await createRepairOrderForAppointment(doc);

        doc.calendarSync = {
          status: calRes.syncStatus,
          mode: calRes.mode,
          externalEventId: calRes.externalEventId || null,
          htmlLink: calRes.htmlLink || null,
          lastSyncedAt: new Date(),
          error: calRes.error || null,
        };
        doc.repairOrderId = String(repairOrder._id);

        await appointments.updateOne(
          { _id: doc._id },
          { $set: { calendarSync: doc.calendarSync, repairOrderId: doc.repairOrderId } }
        );

        // Centralized Notification Engine: customer + garage owner
        await dispatchNotification({
          eventKey: 'appointment.confirmed',
          eventId: `${doc._id}:confirmed`,
          userId: user.id,
          phone: doc.customerPhone,
          email: doc.customerEmail,
          data: {
            customerName: doc.customerName,
            garageName: doc.garageName,
            serviceName: doc.serviceName,
            vehicleInfo: doc.vehicleInfo || 'your vehicle',
            date: doc.date,
            startTime: doc.startTime,
            bayName: doc.bayName,
            mechanicName: doc.mechanicName,
          },
        });
        if (garage.ownerId) {
          await dispatchNotification({
            eventKey: 'appointment.incoming_garage',
            eventId: `${doc._id}:incoming`,
            userId: garage.ownerId,
            data: {
              customerName: doc.customerName,
              garageName: doc.garageName,
              serviceName: doc.serviceName,
              vehicleInfo: doc.vehicleInfo || 'Vehicle',
              date: doc.date,
              startTime: doc.startTime,
            },
          });
        }
      }

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: 'appointment.create',
        targetId: doc._id,
        targetType: 'appointment',
        details: { garageId: gid, date, startTime, bayName: doc.bayName, calendarSync: doc.calendarSync.status, repairOrderId: doc.repairOrderId },
      });

      return res.status(201).json({ item: doc, repairOrder });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

module.exports.createRepairOrderForAppointment = createRepairOrderForAppointment;
