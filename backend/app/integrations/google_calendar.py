from __future__ import annotations

import secrets
from typing import Any
from urllib.parse import quote

import httpx

from app.core.config import settings
from app.core.logging import logger
from app.core.serializers import format_iso, utc_now

GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_CALENDAR_BASE = "https://www.googleapis.com/calendar/v3"


def get_google_calendar_config() -> dict[str, Any]:
    client_id = (settings.GOOGLE_CALENDAR_CLIENT_ID or "").strip()
    client_secret = (settings.GOOGLE_CALENDAR_CLIENT_SECRET or "").strip()
    refresh_token = (settings.GOOGLE_CALENDAR_REFRESH_TOKEN or "").strip()
    calendar_id = (settings.GOOGLE_CALENDAR_ID or "primary").strip()
    has_live = bool(client_id and client_secret and refresh_token)
    return {
        "clientId": client_id,
        "clientSecret": client_secret,
        "refreshToken": refresh_token,
        "calendarId": calendar_id,
        "hasLiveConfig": has_live,
        "mode": "google_calendar_v3" if has_live else "mock_sandbox_adapter",
    }


def build_event_payload(appointment: dict[str, Any], garage: dict[str, Any] | None = None) -> dict[str, Any]:
    date_str = appointment.get("date", "")
    start_time = appointment.get("startTime", "10:00")
    end_time = appointment.get("endTime", "11:00")
    garage_name = (garage or {}).get("name") or appointment.get("garageName") or "MotoSheba Workshop"
    location = (garage or {}).get("address") or (garage or {}).get("city") or "Dhaka, Bangladesh"
    service_name = appointment.get("serviceName") or "Vehicle Service"
    vehicle_info = appointment.get("vehicleInfo") or "Vehicle"
    summary = f"MotoSheba: {service_name} — {vehicle_info}"
    description = "\n".join(
        [
            f"Appointment Ref: {appointment.get('referenceCode', '')}",
            f"Workshop: {garage_name}",
            f"Customer: {appointment.get('customerName', '')} ({appointment.get('customerPhone', '')})",
            f"Vehicle: {vehicle_info}",
            f"Bay: {appointment.get('bayName', 'Standard Bay')} | Mechanic: {appointment.get('mechanicName', 'Assigned Technician')}",
            f"Notes: {appointment.get('notes') or 'None'}",
        ]
    )
    return {
        "summary": summary,
        "location": location,
        "description": description,
        "start": {"dateTime": f"{date_str}T{start_time}:00+06:00", "timeZone": "Asia/Dhaka"},
        "end": {"dateTime": f"{date_str}T{end_time}:00+06:00", "timeZone": "Asia/Dhaka"},
    }


async def _get_access_token(cfg: dict[str, Any]) -> dict[str, Any]:
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            res = await client.post(
                GOOGLE_TOKEN_URL,
                data={
                    "client_id": cfg["clientId"],
                    "client_secret": cfg["clientSecret"],
                    "refresh_token": cfg["refreshToken"],
                    "grant_type": "refresh_token",
                },
            )
        data = res.json() if res.content else {}
        if res.status_code == 200 and data.get("access_token"):
            return {"ok": True, "accessToken": data["access_token"]}
        err = data.get("error_description") or data.get("error") or f"OAuth refresh failed ({res.status_code})"
        return {"ok": False, "error": err, "authExpired": data.get("error") == "invalid_grant" or res.status_code == 401}
    except Exception as exc:
        return {"ok": False, "error": str(exc), "authExpired": False}


async def create_calendar_event(appointment: dict[str, Any], garage: dict[str, Any] | None = None) -> dict[str, Any]:
    cfg = get_google_calendar_config()
    payload = build_event_payload(appointment, garage)
    if not cfg["hasLiveConfig"]:
        return {
            "ok": True,
            "mode": "mock_sandbox_adapter",
            "syncStatus": "mock_synced",
            "externalEventId": f"gcal_mock_{secrets.token_hex(6)}",
            "calendarId": cfg["calendarId"],
            "htmlLink": None,
            "syncedAt": format_iso(utc_now()),
            "payload": payload,
            "message": "Synced with local Mock Calendar Adapter (configure GOOGLE_CALENDAR_* env vars for live Google Calendar v3).",
        }

    tok = await _get_access_token(cfg)
    if not tok["ok"]:
        return {
            "ok": False,
            "mode": "google_calendar_v3",
            "syncStatus": "auth_expired" if tok.get("authExpired") else "failed",
            "error": tok.get("error"),
        }

    try:
        url = f"{GOOGLE_CALENDAR_BASE}/calendars/{quote(cfg['calendarId'])}/events"
        async with httpx.AsyncClient(timeout=12.0) as client:
            res = await client.post(
                url,
                json=payload,
                headers={"Authorization": f"Bearer {tok['accessToken']}"},
            )
        data = res.json() if res.content else {}
        if res.status_code in (200, 201):
            return {
                "ok": True,
                "mode": "google_calendar_v3",
                "syncStatus": "synced",
                "externalEventId": data.get("id"),
                "calendarId": cfg["calendarId"],
                "htmlLink": data.get("htmlLink"),
                "syncedAt": format_iso(utc_now()),
            }
        sync_status = "auth_expired" if res.status_code == 401 else ("conflict" if res.status_code == 409 else "failed")
        return {
            "ok": False,
            "mode": "google_calendar_v3",
            "syncStatus": sync_status,
            "error": (data.get("error") or {}).get("message") or f"Google Calendar API error ({res.status_code})",
        }
    except Exception as exc:
        logger.error("Google Calendar create error: %s", exc)
        return {"ok": False, "mode": "google_calendar_v3", "syncStatus": "failed", "error": str(exc)}


async def update_calendar_event(
    external_event_id: str | None, appointment: dict[str, Any], garage: dict[str, Any] | None = None
) -> dict[str, Any]:
    cfg = get_google_calendar_config()
    if not external_event_id or str(external_event_id).startswith("gcal_mock_") or not cfg["hasLiveConfig"]:
        return {
            "ok": True,
            "mode": "mock_sandbox_adapter",
            "syncStatus": "mock_synced",
            "externalEventId": external_event_id or f"gcal_mock_{secrets.token_hex(6)}",
            "calendarId": cfg["calendarId"],
            "syncedAt": format_iso(utc_now()),
        }

    tok = await _get_access_token(cfg)
    if not tok["ok"]:
        return {
            "ok": False,
            "mode": "google_calendar_v3",
            "syncStatus": "auth_expired" if tok.get("authExpired") else "failed",
            "error": tok.get("error"),
        }

    payload = build_event_payload(appointment, garage)
    try:
        url = f"{GOOGLE_CALENDAR_BASE}/calendars/{quote(cfg['calendarId'])}/events/{quote(external_event_id)}"
        async with httpx.AsyncClient(timeout=12.0) as client:
            res = await client.patch(
                url,
                json=payload,
                headers={"Authorization": f"Bearer {tok['accessToken']}"},
            )
        data = res.json() if res.content else {}
        if res.status_code == 200:
            return {
                "ok": True,
                "mode": "google_calendar_v3",
                "syncStatus": "synced",
                "externalEventId": data.get("id") or external_event_id,
                "calendarId": cfg["calendarId"],
                "htmlLink": data.get("htmlLink"),
                "syncedAt": format_iso(utc_now()),
            }
        sync_status = "auth_expired" if res.status_code == 401 else ("conflict" if res.status_code == 409 else "failed")
        return {
            "ok": False,
            "mode": "google_calendar_v3",
            "syncStatus": sync_status,
            "error": (data.get("error") or {}).get("message") or f"Google Calendar update failed ({res.status_code})",
        }
    except Exception as exc:
        return {"ok": False, "mode": "google_calendar_v3", "syncStatus": "failed", "error": str(exc)}


async def delete_calendar_event(external_event_id: str | None) -> dict[str, Any]:
    cfg = get_google_calendar_config()
    if not external_event_id or str(external_event_id).startswith("gcal_mock_") or not cfg["hasLiveConfig"]:
        return {
            "ok": True,
            "mode": "mock_sandbox_adapter",
            "syncStatus": "cancelled_synced",
            "externalEventId": external_event_id,
            "syncedAt": format_iso(utc_now()),
        }

    tok = await _get_access_token(cfg)
    if not tok["ok"]:
        return {
            "ok": False,
            "mode": "google_calendar_v3",
            "syncStatus": "auth_expired" if tok.get("authExpired") else "failed",
            "error": tok.get("error"),
        }

    try:
        url = f"{GOOGLE_CALENDAR_BASE}/calendars/{quote(cfg['calendarId'])}/events/{quote(external_event_id)}"
        async with httpx.AsyncClient(timeout=12.0) as client:
            res = await client.delete(url, headers={"Authorization": f"Bearer {tok['accessToken']}"})
        if res.status_code in (200, 204, 404, 410):
            return {
                "ok": True,
                "mode": "google_calendar_v3",
                "syncStatus": "cancelled_synced",
                "externalEventId": external_event_id,
                "syncedAt": format_iso(utc_now()),
            }
        return {
            "ok": False,
            "mode": "google_calendar_v3",
            "syncStatus": "failed",
            "error": f"Google Calendar delete failed ({res.status_code})",
        }
    except Exception as exc:
        return {"ok": False, "mode": "google_calendar_v3", "syncStatus": "failed", "error": str(exc)}
