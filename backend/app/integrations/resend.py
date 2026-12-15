from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import html as html_lib
import time
from typing import Any

import resend

from app.core.config import settings
from app.core.logging import logger
from app.utils.validation import is_valid_email


def get_resend_config() -> dict[str, Any]:
    api_key = (settings.RESEND_API_KEY or "").strip()
    from_email = (settings.RESEND_FROM_EMAIL or "MotoSheba <no-reply@motosheba.com>").strip()
    has_live = bool(api_key)
    return {
        "provider": "resend",
        "fromEmail": from_email,
        "hasLiveConfig": has_live,
        "mode": "live_resend" if has_live else "resend_local_simulation",
    }


def _normalize_recipients(recipients: str | list[str] | None) -> list[str]:
    if not recipients:
        return []
    if isinstance(recipients, str):
        items = [r.strip() for r in recipients.split(",") if r.strip()]
    else:
        items = [str(r).strip() for r in recipients if str(r).strip()]
    return [r for r in items if is_valid_email(r)]


def _build_default_html(subject: str, text: str) -> str:
    safe_subject = html_lib.escape(subject)
    paragraphs = "".join(
        f"<p style='margin:0 0 12px;line-height:1.55;color:#1e293b'>{html_lib.escape(line)}</p>"
        for line in (text or "").splitlines()
        if line.strip()
    )
    return (
        "<!doctype html><html><body style='font-family:Arial,sans-serif;background:#f8fafc;padding:24px'>"
        "<div style='max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;"
        "border-radius:10px;overflow:hidden'>"
        "<div style='background:#0f172a;color:#ffffff;padding:16px 24px'>"
        f"<strong style='font-size:18px'>MotoSheba</strong>"
        f"<div style='font-size:13px;color:#cbd5e1;margin-top:4px'>{safe_subject}</div>"
        "</div>"
        f"<div style='padding:24px'>{paragraphs}</div>"
        "<div style='padding:12px 24px;background:#f1f5f9;font-size:12px;color:#64748b'>"
        "MotoSheba Automotive Ecosystem &bull; Bangladesh"
        "</div></div></body></html>"
    )


async def send_email(
    *,
    to: str | list[str],
    subject: str,
    text: str = "",
    html: str | None = None,
    cc: str | list[str] | None = None,
    bcc: str | list[str] | None = None,
    reply_to: str | list[str] | None = None,
    tags: list[dict[str, str]] | None = None,
    max_retries: int = 2,
) -> dict[str, Any]:
    """Send an email via the official Resend Python SDK with retries and local simulation fallback."""
    cfg = get_resend_config()
    to_list = _normalize_recipients(to)
    if not to_list:
        return {
            "ok": False,
            "simulated": False,
            "provider": "resend",
            "status": "failed",
            "error": "Valid recipient email is required",
        }

    clean_subject = (subject or "MotoSheba Notification").strip()[:200]
    clean_text = (text or "").strip()
    clean_html = html if html else _build_default_html(clean_subject, clean_text)

    if not cfg["hasLiveConfig"]:
        if settings.is_production:
            logger.error("RESEND_API_KEY is missing in production; refusing to simulate email delivery.")
            return {
                "ok": False,
                "simulated": False,
                "provider": "resend",
                "status": "failed",
                "error": "RESEND_API_KEY is not configured in production",
            }
        logger.info(
            "[Resend Simulation] to=%s subject=%r (RESEND_API_KEY not set)",
            to_list,
            clean_subject,
        )
        return {
            "ok": True,
            "simulated": True,
            "provider": "resend_local_simulation",
            "status": "simulated",
            "to": to_list,
            "subject": clean_subject,
            "previewText": clean_text[:280],
            "providerMessageId": None,
            "message": "Email logged in local simulation mode (configure RESEND_API_KEY for live delivery).",
        }

    params: dict[str, Any] = {
        "from": cfg["fromEmail"],
        "to": to_list,
        "subject": clean_subject,
        "text": clean_text,
        "html": clean_html,
    }
    cc_list = _normalize_recipients(cc)
    if cc_list:
        params["cc"] = cc_list
    bcc_list = _normalize_recipients(bcc)
    if bcc_list:
        params["bcc"] = bcc_list
    reply_to_list = _normalize_recipients(reply_to)
    if reply_to_list:
        params["reply_to"] = reply_to_list if len(reply_to_list) > 1 else reply_to_list[0]
    if tags:
        params["tags"] = tags

    resend.api_key = settings.RESEND_API_KEY.strip()
    last_error = "Unknown Resend error"

    for attempt in range(max_retries + 1):
        try:
            response = await asyncio.to_thread(resend.Emails.send, params)
            msg_id = response.get("id") if isinstance(response, dict) else getattr(response, "id", None)
            logger.info("Resend email accepted: id=%s to=%s", msg_id, to_list)
            return {
                "ok": True,
                "simulated": False,
                "provider": "resend",
                "status": "sent",
                "deliveryState": "accepted",
                "providerMessageId": msg_id,
                "to": to_list,
                "subject": clean_subject,
                "message": "Email accepted by Resend API",
            }
        except Exception as exc:
            last_error = str(exc)
            status_code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
            is_transient = status_code in (429, 500, 502, 503, 504) or "timeout" in last_error.lower()
            logger.warning(
                "Resend send attempt %d/%d failed: %s",
                attempt + 1,
                max_retries + 1,
                last_error,
            )
            if is_transient and attempt < max_retries:
                await asyncio.sleep(0.5 * (2**attempt))
                continue
            break

    return {
        "ok": False,
        "simulated": False,
        "provider": "resend",
        "status": "failed",
        "error": last_error,
        "to": to_list,
        "subject": clean_subject,
    }


def verify_resend_webhook_signature(
    payload_bytes: bytes,
    svix_id: str | None,
    svix_timestamp: str | None,
    svix_signature: str | None,
    secret: str | None = None,
    tolerance_seconds: int = 300,
) -> bool:
    """Verify Resend/Svix webhook HMAC-SHA256 signature."""
    wh_secret = (secret if secret is not None else settings.RESEND_WEBHOOK_SECRET or "").strip()
    if not wh_secret or not svix_id or not svix_timestamp or not svix_signature:
        return False
    try:
        ts = int(svix_timestamp)
        if abs(int(time.time()) - ts) > tolerance_seconds:
            return False
    except ValueError:
        return False

    secret_body = wh_secret[6:] if wh_secret.startswith("whsec_") else wh_secret
    try:
        key_bytes = base64.b64decode(secret_body)
    except Exception:
        return False

    signed_content = f"{svix_id}.{svix_timestamp}.".encode("utf-8") + payload_bytes
    expected_sig = base64.b64encode(
        hmac.new(key_bytes, signed_content, hashlib.sha256).digest()
    ).decode("utf-8")

    for part in svix_signature.split(" "):
        if "," not in part:
            continue
        version, sig = part.split(",", 1)
        if version == "v1" and hmac.compare_digest(sig, expected_sig):
            return True
    return False
