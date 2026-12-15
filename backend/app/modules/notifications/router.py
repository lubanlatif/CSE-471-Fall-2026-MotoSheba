from __future__ import annotations

import math
from typing import Any

from fastapi import APIRouter, Body, Depends, Query, Request
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import require_auth, require_roles
from app.core.exceptions import AppError
from app.core.security import write_audit_log
from app.core.serializers import serialize_doc, to_object_id, utc_now
from app.integrations.bulksmsbd import get_sms_config
from app.integrations.resend import get_resend_config, verify_resend_webhook_signature
from app.modules.notifications.service import (
    DEFAULT_TEMPLATES,
    get_user_preferences,
    retry_notification,
)
from app.utils.validation import clamp_number, sanitize

router = APIRouter(prefix="/api/notifications", tags=["Notifications"])


@router.get("")
async def list_notifications(
    page: int = Query(default=1),
    limit: int = Query(default=25),
    all_items: str | None = Query(default=None, alias="all"),
    channel: str | None = Query(default=None),
    status: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    page_num = int(clamp_number(page, 1, 500, 1))
    limit_num = int(clamp_number(limit, 1, 100, 25))
    filt: dict[str, Any] = {}
    if not (user["role"] == "admin" and all_items == "true"):
        filt["userId"] = user["id"]
    if channel:
        filt["channel"] = sanitize(channel, 20)
    if status:
        filt["status"] = sanitize(status, 30)

    total = await db["notifications"].count_documents(filt)
    items = (
        await db["notifications"]
        .find(filt)
        .sort("createdAt", -1)
        .skip((page_num - 1) * limit_num)
        .limit(limit_num)
        .to_list(length=limit_num)
    )
    unread_count = await db["notifications"].count_documents(
        {"userId": user["id"], "channel": "in_app", "read": {"$ne": True}}
    )

    return serialize_doc(
        {
            "items": items,
            "unreadCount": unread_count,
            "providers": {
                "sms": get_sms_config(),
                "email": get_resend_config(),
            },
            "pagination": {
                "page": page_num,
                "limit": limit_num,
                "total": total,
                "pages": max(1, math.ceil(total / limit_num)),
            },
        }
    )


@router.patch("")
async def mark_notifications_read(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    now = utc_now()
    if body.get("markAllRead"):
        await db["notifications"].update_many(
            {"userId": user["id"], "read": {"$ne": True}},
            {"$set": {"read": True, "updatedAt": now}},
        )
        return {"ok": True}

    nid = to_object_id(body.get("id"))
    if nid is None:
        raise AppError(400, "Valid notification id or markAllRead is required")
    filt: dict[str, Any] = {"_id": nid}
    if user["role"] != "admin":
        filt["userId"] = user["id"]
    await db["notifications"].update_one(filt, {"$set": {"read": True, "updatedAt": now}})
    return {"ok": True}


@router.get("/preferences")
async def get_preferences(
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    prefs = await get_user_preferences(db, user["id"])
    return serialize_doc({"preferences": prefs})


@router.patch("/preferences")
async def update_preferences(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    current = await get_user_preferences(db, user["id"])
    cats = dict(current.get("categories") or {})
    if isinstance(body.get("categories"), dict):
        for k, v in body["categories"].items():
            cats[sanitize(k, 40)] = bool(v)

    now = utc_now()
    update_doc = {
        "userId": user["id"],
        "smsEnabled": bool(body.get("smsEnabled")) if "smsEnabled" in body else bool(current.get("smsEnabled", True)),
        "emailEnabled": bool(body.get("emailEnabled")) if "emailEnabled" in body else bool(current.get("emailEnabled", True)),
        "inAppEnabled": bool(body.get("inAppEnabled")) if "inAppEnabled" in body else bool(current.get("inAppEnabled", True)),
        "categories": cats,
        "updatedAt": now,
    }
    await db["notificationPreferences"].update_one(
        {"userId": user["id"]},
        {"$set": update_doc, "$setOnInsert": {"createdAt": now}},
        upsert=True,
    )
    prefs = await get_user_preferences(db, user["id"])
    return serialize_doc({"ok": True, "preferences": prefs})


@router.post("/retry")
async def retry_failed_notification(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    notif_id = body.get("id") or body.get("notificationId")
    if not notif_id:
        raise AppError(400, "Notification id is required")
    updated = await retry_notification(db, str(notif_id))
    if not updated:
        raise AppError(404, "Notification not found")
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="notification.retry",
        target_id=str(updated["_id"]),
        target_type="notification",
        details={"status": updated.get("status")},
    )
    return serialize_doc({"ok": True, "item": updated})


@router.get("/templates")
async def list_templates(
    _user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    custom_docs = await db["notificationTemplates"].find({}).to_list(length=200)
    merged: dict[str, dict[str, Any]] = {
        k: {"eventKey": k, **v, "active": True, "isDefault": True}
        for k, v in DEFAULT_TEMPLATES.items()
    }
    for doc in custom_docs:
        ek = doc.get("eventKey")
        if ek:
            merged[ek] = {**merged.get(ek, {}), **doc, "isDefault": False}
    items = sorted(merged.values(), key=lambda x: str(x.get("eventKey", "")))
    return serialize_doc({"items": items})


@router.post("/templates")
@router.patch("/templates")
async def upsert_template(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    event_key = sanitize(body.get("eventKey"), 80)
    if not event_key:
        raise AppError(400, "eventKey is required")
    now = utc_now()
    update_doc = {
        "eventKey": event_key,
        "category": sanitize(body.get("category"), 40) or "general",
        "subject": sanitize(body.get("subject"), 200) or "MotoSheba Notification",
        "sms": sanitize(body.get("sms"), 480),
        "email": sanitize(body.get("email"), 2000),
        "active": body.get("active", True) is not False,
        "updatedAt": now,
    }
    await db["notificationTemplates"].update_one(
        {"eventKey": event_key},
        {"$set": update_doc, "$setOnInsert": {"createdAt": now}},
        upsert=True,
    )
    item = await db["notificationTemplates"].find_one({"eventKey": event_key})
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="notification.template_upsert",
        target_id=event_key,
        target_type="notificationTemplate",
    )
    return serialize_doc({"ok": True, "item": item})


@router.post("/webhooks/resend")
async def resend_webhook(
    request: Request,
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    """Handle Resend delivery/bounce/complaint webhook events with Svix signature verification."""
    raw_body = await request.body()
    verified = verify_resend_webhook_signature(
        raw_body,
        request.headers.get("svix-id"),
        request.headers.get("svix-timestamp"),
        request.headers.get("svix-signature"),
    )
    if not verified:
        raise AppError(401, "Invalid Resend webhook signature")

    payload = await request.json()
    event_type = str(payload.get("type") or "")
    data = payload.get("data") or {}
    email_id = data.get("email_id")
    if email_id:
        status_map = {
            "email.delivered": "delivered",
            "email.bounced": "bounced",
            "email.complained": "complained",
            "email.delivery_delayed": "delayed",
        }
        new_state = status_map.get(event_type)
        if new_state:
            await db["notifications"].update_one(
                {"providerMessageId": email_id},
                {
                    "$set": {
                        "deliveryState": new_state,
                        "webhookEventType": event_type,
                        "updatedAt": utc_now(),
                    }
                },
            )
    return {"ok": True, "eventType": event_type}
