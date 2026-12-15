// api/appointments/[id].js — GET / PATCH (modify, confirm, cancel, resync calendar) /api/appointments/:id
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize } = require('../../lib/validate');
const { createCalendarEvent, updateCalendarEvent, deleteCalendarEvent } = require('../../lib/googleCalendar');
const { dispatchNotification } = require('../../lib/notifications/engine');
const { createRepairOrderForAppointment } = require('./index');

module.exports = async function handler(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = toObjectId(req.query && req.query.id);
  if (!id) return res.status(400).json({ error: 'Invalid appointment ID.' });

  const appointments = await col('appointments');
  const existing = await appointments.findOne({ _id: id });
  if (!existing) return res.status(404).json({ error: 'Appointment not found.' });

  const isOwner = existing.customerId === user.id;
  const isGarageStaff = ['garage', 'mechanic'].includes(user.role);
  const isAdmin = user.role === 'admin';
  if (!isOwner && !isGarageStaff && !isAdmin) {
    return res.status(403).json({ error: 'You are not authorized to access this appointment.' });
  }

  if (req.method === 'GET') {
    const calendarEvents = await col('calendarEvents');
    const calEvent = await calendarEvents.findOne({ appointmentId: String(existing._id) });
    return res.status(200).json({ item: existing, calendarEvent: calEvent });
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const action = sanitize(body.action || 'modify', 30);
      const garages = await col('garages');
      const garage = await garages.findOne({ _id: toObjectId(existing.garageId) });
      const calendarId = garage?.calendarConfig?.calendarId;
      const calendarEvents = await col('calendarEvents');
      const now = new Date();

      if (action === 'cancel') {
        const calRes = await deleteCalendarEvent(existing.calendarSync?.externalEventId, calendarId);
        await appointments.updateOne(
          { _id: id },
          {
            $set: {
              status: 'cancelled',
              'calendarSync.status': calRes.syncStatus,
              'calendarSync.lastSyncedAt': now,
              'calendarSync.error': calRes.error || null,
              updatedAt: now,
            },
            $push: { statusHistory: { status: 'cancelled', note: sanitize(body.reason || 'Cancelled by user.', 240), by: user.name, at: now } },
          }
        );
        await calendarEvents.updateOne(
          { appointmentId: String(id) },
          { $set: { syncStatus: calRes.syncStatus, lastError: calRes.error || null, updatedAt: now } }
        );
        await dispatchNotification({
          eventKey: 'appointment.cancelled',
          eventId: `${id}:cancelled:${now.getTime()}`,
          userId: existing.customerId,
          phone: existing.customerPhone,
          email: existing.customerEmail,
          data: {
            customerName: existing.customerName,
            garageName: existing.garageName,
            date: existing.date,
            startTime: existing.startTime,
          },
        });
        await writeAuditLog({ actorId: user.id, actorRole: user.role, action: 'appointment.cancel', targetId: id, targetType: 'appointment' });
        const updated = await appointments.findOne({ _id: id });
        return res.status(200).json({ item: updated });
      }

      if (action === 'resync') {
        const calRes = existing.calendarSync?.externalEventId
          ? await updateCalendarEvent(existing.calendarSync.externalEventId, existing, calendarId)
          : await createCalendarEvent(existing, calendarId);
        await appointments.updateOne(
          { _id: id },
          {
            $set: {
              calendarSync: {
                status: calRes.syncStatus,
                mode: calRes.mode,
                externalEventId: calRes.externalEventId || existing.calendarSync?.externalEventId || null,
                htmlLink: calRes.htmlLink || existing.calendarSync?.htmlLink || null,
                lastSyncedAt: now,
                error: calRes.error || null,
              },
              updatedAt: now,
            },
          }
        );
        const updated = await appointments.findOne({ _id: id });
        return res.status(200).json({ item: updated, syncResult: calRes });
      }

      // Modify / Reschedule / Confirm
      const newDate = sanitize(body.date || existing.date, 20);
      const newStart = sanitize(body.startTime || existing.startTime, 10);
      const newEnd = sanitize(body.endTime || existing.endTime, 10);
      const newBayId = sanitize(body.bayId || existing.bayId, 60);
      const newMechId = sanitize(body.mechanicId || existing.mechanicId, 60);
      const newStatus = ['requested', 'confirmed', 'completed', 'cancelled'].includes(body.status) ? body.status : existing.status;

      // Double-booking check if date/time/bay/mechanic changed
      if (newDate !== existing.date || newStart !== existing.startTime || newBayId !== existing.bayId || newMechId !== existing.mechanicId) {
        const conflict = await appointments.findOne({
          _id: { $ne: id },
          garageId: existing.garageId,
          date: newDate,
          startTime: newStart,
          status: { $nin: ['cancelled'] },
          $or: [{ bayId: newBayId }, { mechanicId: newMechId }],
        });
        if (conflict) {
          return res.status(409).json({ error: 'Double-booking conflict: selected bay or mechanic is already booked for that slot.' });
        }
      }

      const nextDoc = {
        ...existing,
        date: newDate,
        startTime: newStart,
        endTime: newEnd,
        bayId: newBayId,
        mechanicId: newMechId,
        notes: body.notes !== undefined ? sanitize(body.notes, 600) : existing.notes,
        status: newStatus,
      };

      let calRes = null;
      if (newStatus === 'confirmed') {
        calRes = existing.calendarSync?.externalEventId
          ? await updateCalendarEvent(existing.calendarSync.externalEventId, nextDoc, calendarId)
          : await createCalendarEvent(nextDoc, calendarId);
      }

      let repairOrderId = existing.repairOrderId;
      if (newStatus === 'confirmed' && !repairOrderId) {
        const ro = await createRepairOrderForAppointment(nextDoc);
        repairOrderId = String(ro._id);
      }

      const setFields = {
        date: newDate,
        startTime: newStart,
        endTime: newEnd,
        bayId: newBayId,
        mechanicId: newMechId,
        notes: nextDoc.notes,
        status: newStatus,
        repairOrderId,
        updatedAt: now,
      };
      if (calRes) {
        setFields.calendarSync = {
          status: calRes.syncStatus,
          mode: calRes.mode,
          externalEventId: calRes.externalEventId || existing.calendarSync?.externalEventId || null,
          htmlLink: calRes.htmlLink || existing.calendarSync?.htmlLink || null,
          lastSyncedAt: now,
          error: calRes.error || null,
        };
      }

      await appointments.updateOne(
        { _id: id },
        {
          $set: setFields,
          $push: { statusHistory: { status: newStatus, note: sanitize(body.note || 'Appointment updated.', 240), by: user.name, at: now } },
        }
      );

      await dispatchNotification({
        eventKey: newStatus === 'confirmed' && existing.status !== 'confirmed' ? 'appointment.confirmed' : 'appointment.modified',
        eventId: `${id}:mod:${now.getTime()}`,
        userId: existing.customerId,
        phone: existing.customerPhone,
        email: existing.customerEmail,
        data: {
          customerName: existing.customerName,
          garageName: existing.garageName,
          serviceName: existing.serviceName,
          vehicleInfo: existing.vehicleInfo || 'your vehicle',
          date: newDate,
          startTime: newStart,
          bayName: existing.bayName,
          mechanicName: existing.mechanicName,
          status: newStatus,
        },
      });

      await writeAuditLog({ actorId: user.id, actorRole: user.role, action: 'appointment.update', targetId: id, targetType: 'appointment', details: { newDate, newStart, newStatus } });
      const updated = await appointments.findOne({ _id: id });
      return res.status(200).json({ item: updated });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
