// lib/notifications/engine.js — Centralized Event-Driven Notification & Status Dispatch Engine
// Uses BulkBDSMS (lib/smsHelper.js) + SMTP Email Adapter (lib/notifications/emailAdapter.js)
const { col, toObjectId } = require('../db');
const { sendSMS } = require('../smsHelper');
const { sendEmail } = require('./emailAdapter');

const DEFAULT_TEMPLATES = {
  'appointment.confirmed': {
    category: 'appointments',
    subject: 'Appointment Confirmed — {{garageName}}',
    sms: 'MotoSheba: Your {{serviceName}} at {{garageName}} on {{date}} at {{startTime}} (Bay: {{bayName}}) is confirmed.',
    email: 'Hello {{customerName}},\n\nYour service appointment for {{vehicleInfo}} at {{garageName}} is confirmed for {{date}} at {{startTime}} (Bay: {{bayName}}, Mechanic: {{mechanicName}}).\n\nThank you for using MotoSheba.',
  },
  'appointment.modified': {
    category: 'appointments',
    subject: 'Appointment Rescheduled — {{garageName}}',
    sms: 'MotoSheba: Your appointment at {{garageName}} was updated to {{date}} {{startTime}} (Status: {{status}}).',
    email: 'Hello {{customerName}},\n\nYour appointment at {{garageName}} has been updated to {{date}} at {{startTime}}. Current status: {{status}}.',
  },
  'appointment.cancelled': {
    category: 'appointments',
    subject: 'Appointment Cancelled — {{garageName}}',
    sms: 'MotoSheba: Your appointment at {{garageName}} on {{date}} {{startTime}} has been cancelled.',
    email: 'Hello {{customerName}},\n\nYour appointment at {{garageName}} scheduled for {{date}} at {{startTime}} has been cancelled.',
  },
  'appointment.incoming_garage': {
    category: 'garage_ops',
    subject: 'New Incoming Appointment — {{serviceName}}',
    sms: 'MotoSheba Workshop: New booking by {{customerName}} for {{serviceName}} on {{date}} {{startTime}}.',
    email: 'New incoming appointment at {{garageName}}:\nCustomer: {{customerName}}\nVehicle: {{vehicleInfo}}\nService: {{serviceName}}\nSlot: {{date}} {{startTime}}',
  },
  'repair_order.status_changed': {
    category: 'repairs',
    subject: 'Repair Order Update: {{status}} — {{vehicleInfo}}',
    sms: 'MotoSheba Repair Update: Your {{vehicleInfo}} at {{garageName}} is now "{{status}}".',
    email: 'Hello {{customerName}},\n\nYour repair order ({{orderNumber}}) for {{vehicleInfo}} at {{garageName}} has moved to status: {{status}}.\n\nTrack live progress in your MotoSheba Customer Dashboard.',
  },
  'garage_financing.status_changed': {
    category: 'financing',
    subject: 'Garage Financing Update: {{status}}',
    sms: 'MotoSheba Finance: Your garage financing application ({{applicationRef}}) status is now {{status}}.',
    email: 'Hello {{applicantName}},\n\nYour garage financing application ({{applicationRef}}) for BDT {{requestedAmount}} is now "{{status}}".\nRemarks: {{remarks}}',
  },
  'vehicle_loan.status_changed': {
    category: 'financing',
    subject: 'Vehicle-Backed Loan Update: {{status}}',
    sms: 'MotoSheba Loan: Your vehicle loan ({{applicationRef}}) status updated to {{status}}.',
    email: 'Hello {{applicantName}},\n\nYour vehicle-backed loan application ({{applicationRef}}) for {{vehicleLabel}} is now "{{status}}".\nRemarks: {{remarks}}',
  },
  'insurance.renewal_reminder': {
    category: 'insurance',
    subject: 'Insurance Policy Renewal Reminder — {{policyNumber}}',
    sms: 'MotoSheba Insurance: Policy {{policyNumber}} for {{vehicleLabel}} renews on {{renewalDate}}. Renew on MotoSheba.',
    email: 'Hello {{customerName}},\n\nYour motor insurance policy {{policyNumber}} for {{vehicleLabel}} is due for renewal on {{renewalDate}}.',
  },
  'insurance.claim_status_changed': {
    category: 'insurance',
    subject: 'Insurance Claim {{claimNumber}} — {{status}}',
    sms: 'MotoSheba Claim {{claimNumber}}: Status updated to {{status}}. {{remarks}}',
    email: 'Hello {{customerName}},\n\nYour insurance claim {{claimNumber}} status has been updated to "{{status}}".\nReviewer Remarks: {{remarks}}',
  },
  'payment.verified': {
    category: 'payments',
    subject: 'Payment Receipt — {{invoiceNumber}}',
    sms: 'MotoSheba Payment: BDT {{amount}} verified via PayStation (Invoice: {{invoiceNumber}}).',
    email: 'Hello {{customerName}},\n\nYour payment of BDT {{amount}} for {{title}} has been verified.\nInvoice: {{invoiceNumber}}\nTrx ID: {{trxId}}',
  },
};

function renderTemplate(str, data = {}) {
  return String(str || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const val = data[key];
    return val === undefined || val === null ? '' : String(val);
  });
}

async function getTemplate(eventKey) {
  try {
    const templates = await col('notificationTemplates');
    const custom = await templates.findOne({ eventKey, active: { $ne: false } });
    if (custom) return custom;
  } catch {}
  const fallback = DEFAULT_TEMPLATES[eventKey];
  if (fallback) return { eventKey, ...fallback, active: true };
  return {
    eventKey,
    category: 'general',
    subject: 'MotoSheba Notification',
    sms: 'MotoSheba update: {{message}}',
    email: 'MotoSheba update:\n\n{{message}}',
    active: true,
  };
}

async function getUserPreferences(userId) {
  const defaults = {
    userId: String(userId),
    smsEnabled: true,
    emailEnabled: true,
    inAppEnabled: true,
    categories: {
      appointments: true,
      repairs: true,
      financing: true,
      insurance: true,
      payments: true,
      garage_ops: true,
      general: true,
    },
  };
  if (!userId) return defaults;
  try {
    const prefsCol = await col('notificationPreferences');
    const doc = await prefsCol.findOne({ userId: String(userId) });
    if (!doc) return defaults;
    return {
      ...defaults,
      ...doc,
      categories: { ...defaults.categories, ...(doc.categories || {}) },
    };
  } catch {
    return defaults;
  }
}

/**
 * Centralized event-driven dispatcher.
 * Automatically deduplicates by (eventKey, eventId, userId, channel), checks preferences,
 * dispatches via BulkBDSMS & SMTP, and logs delivery status to `notifications`.
 */
async function dispatchNotification({
  eventKey,
  eventId,
  userId,
  phone = '',
  email = '',
  channels = ['in_app', 'sms', 'email'],
  data = {},
}) {
  const notifications = await col('notifications');
  const template = await getTemplate(eventKey);
  const prefs = await getUserPreferences(userId);

  let resolvedPhone = phone;
  let resolvedEmail = email;
  if (userId && (!resolvedPhone || !resolvedEmail)) {
    try {
      const users = await col('users');
      const u = await users.findOne({ _id: toObjectId(userId) }, { projection: { phone: 1, email: 1, name: 1 } });
      if (u) {
        if (!resolvedPhone) resolvedPhone = u.phone || '';
        if (!resolvedEmail) resolvedEmail = u.email || '';
        if (!data.customerName && u.name) data = { ...data, customerName: u.name };
      }
    } catch {}
  }

  const subject = renderTemplate(template.subject, data);
  const smsBody = renderTemplate(template.sms, data);
  const emailBody = renderTemplate(template.email, data);
  const category = template.category || 'general';
  const categoryEnabled = prefs.categories?.[category] !== false;

  const results = [];
  for (const channel of channels) {
    const dedupeKey = eventId ? `${eventKey}:${eventId}:${userId || resolvedEmail || resolvedPhone}:${channel}` : null;
    if (dedupeKey) {
      const existing = await notifications.findOne({ dedupeKey });
      if (existing) {
        results.push({ channel, skipped: true, reason: 'duplicate_event', notificationId: existing._id });
        continue;
      }
    }

    const now = new Date();
    const channelAllowed =
      categoryEnabled &&
      ((channel === 'sms' && prefs.smsEnabled) ||
        (channel === 'email' && prefs.emailEnabled) ||
        (channel === 'in_app' && prefs.inAppEnabled));

    let status = 'sent';
    let provider = 'in_app';
    let providerResponse = null;
    let error = null;
    let attempts = 1;

    if (!channelAllowed) {
      status = 'skipped_preference';
      provider = channel;
      attempts = 0;
    } else if (channel === 'sms') {
      provider = 'bulkbdsms';
      if (!resolvedPhone) {
        status = 'failed';
        error = 'No recipient phone number on file.';
      } else {
        const res = await sendSMS(resolvedPhone, smsBody);
        providerResponse = res;
        status = res.ok ? (res.simulated ? 'simulated' : 'sent') : 'failed';
        error = res.ok ? null : res.message;
      }
    } else if (channel === 'email') {
      provider = 'smtp';
      if (!resolvedEmail) {
        status = 'failed';
        error = 'No recipient email address on file.';
      } else {
        const res = await sendEmail({ to: resolvedEmail, subject, text: emailBody });
        providerResponse = res;
        provider = res.provider || 'smtp';
        status = res.ok ? (res.simulated ? 'simulated' : 'sent') : 'failed';
        error = res.ok ? null : res.error;
      }
    } else {
      status = 'delivered';
      provider = 'in_app';
    }

    const doc = {
      eventKey,
      eventId: eventId ? String(eventId) : null,
      dedupeKey: dedupeKey || undefined,
      userId: userId ? String(userId) : null,
      category,
      channel,
      recipient: channel === 'sms' ? resolvedPhone : channel === 'email' ? resolvedEmail : String(userId || ''),
      subject,
      body: channel === 'sms' ? smsBody : emailBody,
      provider,
      status,
      attempts,
      error,
      providerResponse,
      read: false,
      createdAt: now,
      updatedAt: now,
    };

    try {
      const ins = await notifications.insertOne(doc);
      doc._id = ins.insertedId;
      results.push({ channel, status, provider, notificationId: doc._id, error });
    } catch (err) {
      if (err && err.code === 11000) {
        results.push({ channel, skipped: true, reason: 'duplicate_event' });
      } else {
        results.push({ channel, status: 'failed', error: err.message });
      }
    }
  }

  return results;
}

async function retryNotification(notificationId) {
  const notifications = await col('notifications');
  const oid = toObjectId(notificationId);
  if (!oid) throw new Error('Invalid notification ID.');
  const doc = await notifications.findOne({ _id: oid });
  if (!doc) throw new Error('Notification not found.');

  let res;
  let status = 'failed';
  let error = null;
  if (doc.channel === 'sms') {
    res = await sendSMS(doc.recipient, doc.body);
    status = res.ok ? (res.simulated ? 'simulated' : 'sent') : 'failed';
    error = res.ok ? null : res.message;
  } else if (doc.channel === 'email') {
    res = await sendEmail({ to: doc.recipient, subject: doc.subject, text: doc.body });
    status = res.ok ? (res.simulated ? 'simulated' : 'sent') : 'failed';
    error = res.ok ? null : res.error;
  } else {
    status = 'delivered';
  }

  await notifications.updateOne(
    { _id: oid },
    {
      $set: { status, error, providerResponse: res || null, updatedAt: new Date() },
      $inc: { attempts: 1 },
    }
  );
  return notifications.findOne({ _id: oid });
}

module.exports = {
  DEFAULT_TEMPLATES,
  renderTemplate,
  getTemplate,
  getUserPreferences,
  dispatchNotification,
  retryNotification,
};
