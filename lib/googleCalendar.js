// lib/googleCalendar.js — Google Calendar API v3 Adapter with OAuth2 Refresh Token + Mock Sandbox Fallback
// Official Docs: https://developers.google.com/calendar/api/v3/reference/events
const crypto = require('crypto');

function getGoogleCalendarConfig() {
  const clientId = (process.env.GOOGLE_CALENDAR_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CALENDAR_CLIENT_SECRET || '').trim();
  const refreshToken = (process.env.GOOGLE_CALENDAR_REFRESH_TOKEN || '').trim();
  const defaultCalendarId = (process.env.GOOGLE_CALENDAR_ID || 'primary').trim();
  const hasLiveCreds = Boolean(clientId && clientSecret && refreshToken);
  return {
    clientId,
    clientSecret,
    refreshToken,
    defaultCalendarId,
    hasLiveCreds,
    mode: hasLiveCreds ? 'google_calendar_api_v3' : 'mock_sandbox_adapter',
  };
}

async function fetchAccessToken(cfg) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const err = new Error(data.error_description || data.error || 'Google OAuth2 token refresh failed');
    err.code = data.error === 'invalid_grant' ? 'AUTH_EXPIRED' : 'API_FAILURE';
    throw err;
  }
  return data.access_token;
}

function buildEventPayload(appointment) {
  const startIso = `${appointment.date}T${appointment.startTime}:00+06:00`;
  const endIso = `${appointment.date}T${appointment.endTime}:00+06:00`;
  return {
    summary: `[MotoSheba] ${appointment.serviceName} — ${appointment.vehicleInfo || 'Vehicle'}`,
    location: appointment.garageAddress || appointment.garageName || 'MotoSheba Workshop',
    description: [
      `Appointment ID: ${appointment._id}`,
      `Customer: ${appointment.customerName} (${appointment.customerPhone || 'N/A'})`,
      `Service Bay: ${appointment.bayName || appointment.bayId || 'Unassigned'}`,
      `Mechanic: ${appointment.mechanicName || 'Unassigned'}`,
      `Status: ${appointment.status}`,
      appointment.notes ? `Notes: ${appointment.notes}` : '',
    ].filter(Boolean).join('\n'),
    start: { dateTime: startIso, timeZone: 'Asia/Dhaka' },
    end: { dateTime: endIso, timeZone: 'Asia/Dhaka' },
    extendedProperties: {
      private: {
        motoshebaAppointmentId: String(appointment._id),
        garageId: String(appointment.garageId),
        bayId: String(appointment.bayId || ''),
      },
    },
  };
}

async function createCalendarEvent(appointment, calendarIdOverride) {
  const cfg = getGoogleCalendarConfig();
  const calendarId = calendarIdOverride || cfg.defaultCalendarId;
  const payload = buildEventPayload(appointment);

  if (!cfg.hasLiveCreds) {
    const mockId = `gcal_mock_${crypto.randomBytes(6).toString('hex')}`;
    return {
      ok: true,
      mode: 'mock_sandbox_adapter',
      syncStatus: 'mock_synced',
      calendarId,
      externalEventId: mockId,
      htmlLink: `https://calendar.google.com/calendar/event?eid=${mockId}`,
      payload,
      message: 'Synced via Mock Calendar Adapter (configure GOOGLE_CALENDAR_CLIENT_ID, GOOGLE_CALENDAR_CLIENT_SECRET, GOOGLE_CALENDAR_REFRESH_TOKEN for live Google Calendar API).',
    };
  }

  try {
    const token = await fetchAccessToken(cfg);
    const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const syncStatus = res.status === 401 ? 'auth_expired' : res.status === 409 ? 'conflict' : 'failed';
      return {
        ok: false,
        mode: 'google_calendar_api_v3',
        syncStatus,
        calendarId,
        externalEventId: null,
        error: data.error?.message || `Google Calendar API HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      mode: 'google_calendar_api_v3',
      syncStatus: 'synced',
      calendarId,
      externalEventId: data.id,
      htmlLink: data.htmlLink || null,
      etag: data.etag || null,
      message: 'Synced to Google Calendar.',
    };
  } catch (err) {
    return {
      ok: false,
      mode: 'google_calendar_api_v3',
      syncStatus: err.code === 'AUTH_EXPIRED' ? 'auth_expired' : 'failed',
      calendarId,
      externalEventId: null,
      error: err.message || 'Calendar sync error',
    };
  }
}

async function updateCalendarEvent(externalEventId, appointment, calendarIdOverride) {
  const cfg = getGoogleCalendarConfig();
  const calendarId = calendarIdOverride || cfg.defaultCalendarId;
  const payload = buildEventPayload(appointment);

  if (!cfg.hasLiveCreds || !externalEventId || String(externalEventId).startsWith('gcal_mock_')) {
    return {
      ok: true,
      mode: cfg.mode,
      syncStatus: cfg.hasLiveCreds ? 'synced' : 'mock_synced',
      calendarId,
      externalEventId: externalEventId || `gcal_mock_${crypto.randomBytes(6).toString('hex')}`,
      payload,
      message: cfg.hasLiveCreds ? 'Updated in Google Calendar.' : 'Updated via Mock Calendar Adapter.',
    };
  }

  try {
    const token = await fetchAccessToken(cfg);
    const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(externalEventId)}`;
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const syncStatus = res.status === 401 ? 'auth_expired' : res.status === 409 ? 'conflict' : 'failed';
      return { ok: false, mode: 'google_calendar_api_v3', syncStatus, calendarId, externalEventId, error: data.error?.message || `HTTP ${res.status}` };
    }
    return { ok: true, mode: 'google_calendar_api_v3', syncStatus: 'synced', calendarId, externalEventId: data.id, htmlLink: data.htmlLink || null };
  } catch (err) {
    return { ok: false, mode: 'google_calendar_api_v3', syncStatus: err.code === 'AUTH_EXPIRED' ? 'auth_expired' : 'failed', calendarId, externalEventId, error: err.message };
  }
}

async function deleteCalendarEvent(externalEventId, calendarIdOverride) {
  const cfg = getGoogleCalendarConfig();
  const calendarId = calendarIdOverride || cfg.defaultCalendarId;

  if (!cfg.hasLiveCreds || !externalEventId || String(externalEventId).startsWith('gcal_mock_')) {
    return {
      ok: true,
      mode: cfg.mode,
      syncStatus: 'cancelled_synced',
      calendarId,
      externalEventId,
      message: 'Removed via Mock Calendar Adapter.',
    };
  }

  try {
    const token = await fetchAccessToken(cfg);
    const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(externalEventId)}`;
    const res = await fetch(url, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok && res.status !== 404 && res.status !== 410) {
      return { ok: false, mode: 'google_calendar_api_v3', syncStatus: res.status === 401 ? 'auth_expired' : 'failed', calendarId, externalEventId, error: `HTTP ${res.status}` };
    }
    return { ok: true, mode: 'google_calendar_api_v3', syncStatus: 'cancelled_synced', calendarId, externalEventId };
  } catch (err) {
    return { ok: false, mode: 'google_calendar_api_v3', syncStatus: err.code === 'AUTH_EXPIRED' ? 'auth_expired' : 'failed', calendarId, externalEventId, error: err.message };
  }
}

module.exports = {
  getGoogleCalendarConfig,
  createCalendarEvent,
  updateCalendarEvent,
  deleteCalendarEvent,
  buildEventPayload,
};
