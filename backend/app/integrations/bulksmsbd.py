from __future__ import annotations

import asyncio
import re
from typing import Any

import httpx

from app.core.config import settings
from app.core.logging import logger

BULKSMSBD_ENDPOINT = "https://bulksmsbd.net/api/smsapi"

BULKSMSBD_ERROR_CODES: dict[int, str] = {
    202: "SMS Submitted Successfully",
    1001: "Invalid Number",
    1002: "Sender ID not correct / disabled",
    1003: "Required fields missing",
    1005: "Internal Error",
    1006: "Balance Validity Not Available",
    1007: "Balance Insufficient",
    1011: "User ID not found",
    1012: "Masking SMS must be sent in Bengali",
    1031: "Account Not Verified",
    1032: "IP Not Whitelisted",
}


def get_sms_config() -> dict[str, Any]:
    api_key = (settings.BULKBDSMS_API_KEY or "").strip()
    sender_id = (settings.BULKBDSMS_SENDER_ID or "").strip()
    has_live = bool(api_key and sender_id)
    return {
        "provider": "bulkbdsms",
        "hasLiveConfig": has_live,
        "mode": "live_bulkbdsms" if has_live else "local_simulation",
    }


def normalize_bd_phone(raw: Any) -> str | None:
    if not raw:
        return None
    digits = re.sub(r"\D", "", str(raw))
    if re.match(r"^8801[3-9]\d{8}$", digits):
        return digits
    if re.match(r"^01[3-9]\d{8}$", digits):
        return f"88{digits}"
    if re.match(r"^1[3-9]\d{8}$", digits):
        return f"880{digits}"
    return None


async def send_sms(number: Any, message: str, max_retries: int = 1) -> dict[str, Any]:
    normalized = normalize_bd_phone(number)
    if not normalized:
        return {
            "ok": False,
            "simulated": False,
            "code": 1001,
            "message": "Invalid Bangladesh phone number (expected 01XXXXXXXXX or 8801XXXXXXXXX)",
        }

    text = str(message or "").strip()[:480]
    if not text:
        return {
            "ok": False,
            "simulated": False,
            "code": 1003,
            "message": "SMS message text is required",
        }

    api_key = (settings.BULKBDSMS_API_KEY or "").strip()
    sender_id = (settings.BULKBDSMS_SENDER_ID or "").strip()

    if not api_key or not sender_id:
        if settings.is_production:
            logger.error("BulkBDSMS credentials missing in production.")
            return {
                "ok": False,
                "simulated": False,
                "code": 1003,
                "message": "BulkBDSMS credentials not configured in production",
            }
        logger.info("[BulkBDSMS Simulation] to=%s len=%d", normalized, len(text))
        return {
            "ok": True,
            "simulated": True,
            "code": 202,
            "number": normalized,
            "previewText": text,
            "message": "SMS logged in local simulation mode (configure BULKBDSMS_API_KEY & BULKBDSMS_SENDER_ID for live delivery)",
        }

    form_data = {
        "api_key": api_key,
        "type": "text",
        "number": normalized,
        "senderid": sender_id,
        "message": text,
    }

    last_err = "Network error contacting BulkBDSMS"
    for attempt in range(max_retries + 1):
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                res = await client.post(BULKSMSBD_ENDPOINT, data=form_data)
            try:
                data = res.json()
            except Exception:
                data = {"raw": res.text}
            raw_code = data.get("response_code")
            try:
                code = int(raw_code) if raw_code is not None else res.status_code
            except (TypeError, ValueError):
                code = res.status_code
            ok = code == 202
            return {
                "ok": ok,
                "simulated": False,
                "code": code,
                "number": normalized,
                "message": BULKSMSBD_ERROR_CODES.get(code)
                or data.get("error_message")
                or data.get("success_message")
                or f"Gateway response {code}",
                "raw": data,
            }
        except Exception as exc:
            last_err = str(exc)
            logger.warning("BulkBDSMS attempt %d failed: %s", attempt + 1, last_err)
            if attempt < max_retries:
                await asyncio.sleep(0.5)
                continue

    return {
        "ok": False,
        "simulated": False,
        "code": 1005,
        "number": normalized,
        "message": last_err,
    }
