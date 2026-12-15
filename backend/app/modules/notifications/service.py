from __future__ import annotations

import re
from typing import Any

from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import DuplicateKeyError

from app.core.serializers import to_object_id, utc_now
from app.integrations.bulksmsbd import send_sms
from app.integrations.resend import send_email

DEFAULT_TEMPLATES: dict[str, dict[str, str]] = {
    "appointment.confirmed": {
        "category": "appointments",
        "subject": "Appointment Confirmed — {{garageName}} ({{date}} {{startTime}})",
        "sms": "MotoSheba: Your booking {{referenceCode}} at {{garageName}} is confirmed for {{date}} at {{startTime}} ({{serviceName}}).",
        "email": "Hello {{customerName}},\n\nYour service appointment {{referenceCode}} at {{garageName}} is confirmed.\nDate: {{date}}\nTime: {{startTime}} - {{endTime}}\nService: {{serviceName}}\nVehicle: {{vehicleInfo}}\n\nThank you for choosing MotoSheba.",
    },
    "appointment.modified": {
        "category": "appointments",
        "subject": "Appointment Updated — {{referenceCode}}",
        "sms": "MotoSheba: Booking {{referenceCode}} at {{garageName}} was updated to {{date}} {{startTime}}.",
        "email": "Hello {{customerName}},\n\nYour appointment {{referenceCode}} at {{garageName}} has been updated to {{date}} {{startTime}} - {{endTime}}.\nReason/Note: {{note}}",
    },
    "appointment.cancelled": {
        "category": "appointments",
        "subject": "Appointment Cancelled — {{referenceCode}}",
        "sms": "MotoSheba: Booking {{referenceCode}} at {{garageName}} on {{date}} has been cancelled.",
        "email": "Hello {{customerName}},\n\nYour appointment {{referenceCode}} at {{garageName}} on {{date}} has been cancelled.\nReason: {{note}}",
    },
    "appointment.incoming_garage": {
        "category": "garage_ops",
        "subject": "New Workshop Booking — {{referenceCode}}",
        "sms": "MotoSheba Workshop: New booking {{referenceCode}} from {{customerName}} on {{date}} {{startTime}} ({{serviceName}}).",
        "email": "New booking {{referenceCode}} received for {{garageName}}.\nCustomer: {{customerName}} ({{customerPhone}})\nDate: {{date}} {{startTime}}\nService: {{serviceName}}\nVehicle: {{vehicleInfo}}",
    },
    "repair_order.status_changed": {
        "category": "repairs",
        "subject": "Repair Update ({{status}}) — {{orderNumber}}",
        "sms": "MotoSheba: Repair order {{orderNumber}} for {{vehicleInfo}} is now '{{status}}'. {{note}}",
        "email": "Hello {{customerName}},\n\nYour vehicle repair order {{orderNumber}} ({{vehicleInfo}}) at {{garageName}} has moved to stage: {{status}}.\nUpdate note: {{note}}",
    },
    "garage_financing.status_changed": {
        "category": "financing",
        "subject": "Garage Financing Update — {{referenceCode}} ({{status}})",
        "sms": "MotoSheba Finance: Garage financing {{referenceCode}} status is now {{status}}.",
        "email": "Hello {{applicantName}},\n\nYour garage financing application {{referenceCode}} status has been updated to: {{status}}.\nRemarks: {{note}}",
    },
    "vehicle_loan.status_changed": {
        "category": "financing",
        "subject": "Vehicle Loan Application Update — {{referenceCode}} ({{status}})",
        "sms": "MotoSheba Loans: Application {{referenceCode}} status is now {{status}}.",
        "email": "Hello {{applicantName}},\n\nYour vehicle-backed loan application {{referenceCode}} is now: {{status}}.\nRemarks: {{note}}",
    },
    "insurance.renewal_reminder": {
        "category": "insurance",
        "subject": "Insurance Renewal Reminder — {{policyNumber}}",
        "sms": "MotoSheba Insurance: Policy {{policyNumber}} ({{vehicleLabel}}) expires on {{renewalDate}} ({{daysLeft}} days left).",
        "email": "Hello {{customerName}},\n\nYour motor insurance policy {{policyNumber}} for {{vehicleLabel}} is due for renewal on {{renewalDate}} ({{daysLeft}} days remaining).",
    },
    "insurance.claim_status_changed": {
        "category": "insurance",
        "subject": "Insurance Claim Update — {{claimNumber}} ({{status}})",
        "sms": "MotoSheba Claims: Claim {{claimNumber}} is now '{{status}}'. {{note}}",
        "email": "Hello {{customerName}},\n\nYour insurance claim {{claimNumber}} status has been updated to: {{status}}.\nRemarks: {{note}}",
    },
    "payment.verified": {
        "category": "payments",
        "subject": "Payment Receipt — {{invoiceNumber}} (BDT {{amount}})",
        "sms": "MotoSheba Pay: Payment of BDT {{amount}} for {{title}} (Inv {{invoiceNumber}}) verified. TrxID: {{trxId}}.",
        "email": "Hello {{customerName}},\n\nYour payment of BDT {{amount}} for {{title}} has been verified.\nInvoice: {{invoiceNumber}}\nTransaction ID: {{trxId}}\nMethod: {{paymentMethod}}\n\nThank you.",
    },
    "b2b_credit.due_soon_3d": {
        "category": "financing",
        "subject": "Trade Credit Due in 3 Days — {{poNumber}}",
        "sms": "MotoSheba B2B: Credit PO {{poNumber}} (BDT {{amount}}) is due on {{dueDate}} (3 days left).",
        "email": "Hello {{garageName}},\n\nYour B2B wholesale parts PO {{poNumber}} (BDT {{amount}}) is due on {{dueDate}}. Please settle on time to keep your credit line active.",
    },
    "b2b_credit.due_today": {
        "category": "financing",
        "subject": "Trade Credit Due Today — {{poNumber}}",
        "sms": "MotoSheba B2B: Credit PO {{poNumber}} (BDT {{amount}}) is due TODAY ({{dueDate}}).",
        "email": "Hello {{garageName}},\n\nReminder: Your B2B wholesale parts PO {{poNumber}} (BDT {{amount}}) is due today ({{dueDate}}).",
    },
    "b2b_credit.overdue": {
        "category": "financing",
        "subject": "Trade Credit Overdue — {{poNumber}} (Credit Line Frozen)",
        "sms": "MotoSheba B2B: PO {{poNumber}} (BDT {{amount}}) is OVERDUE. Your trade credit line is temporarily frozen until settled.",
        "email": "Hello {{garageName}},\n\nYour B2B wholesale parts PO {{poNumber}} (BDT {{amount}}) passed its due date ({{dueDate}}). Your trade credit line has been temporarily frozen until payment is completed.",
    },
}

_VAR_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_]+)\s*\}\}")


def render_template(text: str, data: dict[str, Any] | None = None) -> str:
    payload = data or {}

    def _repl(match: re.Match[str]) -> str:
        key = match.group(1)
        val = payload.get(key)
        return "" if val is None else str(val)

    return _VAR_RE.sub(_repl, text or "")


async def get_template(db: AsyncDatabase, event_key: str) -> dict[str, Any]:
    custom = await db["notificationTemplates"].find_one({"eventKey": event_key, "active": {"$ne": False}})
    if custom:
        return custom
    base = DEFAULT_TEMPLATES.get(event_key)
    if base:
        return {"eventKey": event_key, **base, "active": True}
    return {
        "eventKey": event_key,
        "category": "general",
        "subject": "MotoSheba Notification",
        "sms": "{{message}}",
        "email": "{{message}}",
        "active": True,
    }


async def get_user_preferences(db: AsyncDatabase, user_id: str | None) -> dict[str, Any]:
    defaults = {
        "smsEnabled": True,
        "emailEnabled": True,
        "inAppEnabled": True,
        "categories": {
            "appointments": True,
            "repairs": True,
            "financing": True,
            "insurance": True,
            "payments": True,
            "garage_ops": True,
        },
    }
    if not user_id:
        return defaults
    doc = await db["notificationPreferences"].find_one({"userId": str(user_id)})
    if not doc:
        return {"userId": str(user_id), **defaults}
    merged_cats = {**defaults["categories"], **(doc.get("categories") or {})}
    return {
        **defaults,
        **doc,
        "categories": merged_cats,
    }


async def dispatch_notification(
    db: AsyncDatabase,
    *,
    event_key: str,
    event_id: str | None = None,
    user_id: str | None = None,
    phone: str | None = None,
    email: str | None = None,
    data: dict[str, Any] | None = None,
    channels: list[str] | None = None,
) -> list[dict[str, Any]]:
    template = await get_template(db, event_key)
    category = template.get("category", "general")
    target_channels = channels or ["in_app", "sms", "email"]

    resolved_phone = phone or ""
    resolved_email = email or ""
    payload = dict(data or {})

    if user_id and (not resolved_phone or not resolved_email or not payload.get("customerName")):
        oid = to_object_id(user_id)
        if oid is not None:
            u = await db["users"].find_one({"_id": oid}, {"passwordHash": 0})
            if u:
                resolved_phone = resolved_phone or u.get("phone", "")
                resolved_email = resolved_email or u.get("email", "")
                payload.setdefault("customerName", u.get("name", "Customer"))

    prefs = await get_user_preferences(db, user_id)
    cat_enabled = prefs.get("categories", {}).get(category, True) is not False

    subject = render_template(template.get("subject", "MotoSheba Notification"), payload)
    sms_body = render_template(template.get("sms", ""), payload)
    email_body = render_template(template.get("email", ""), payload)

    results: list[dict[str, Any]] = []
    recipient_key = str(user_id or resolved_email or resolved_phone or "anon")

    for ch in target_channels:
        dedupe_key = f"{event_key}:{event_id}:{recipient_key}:{ch}" if event_id else None
        if dedupe_key:
            existing = await db["notifications"].find_one({"dedupeKey": dedupe_key})
            if existing:
                results.append({"channel": ch, "status": "deduped", "id": str(existing["_id"])})
                continue

        channel_allowed = cat_enabled and (
            (ch == "in_app" and prefs.get("inAppEnabled", True))
            or (ch == "sms" and prefs.get("smsEnabled", True))
            or (ch == "email" and prefs.get("emailEnabled", True))
        )

        now = utc_now()
        doc: dict[str, Any] = {
            "userId": str(user_id) if user_id else None,
            "eventKey": event_key,
            "eventId": str(event_id) if event_id else None,
            "category": category,
            "channel": ch,
            "recipient": resolved_phone if ch == "sms" else (resolved_email if ch == "email" else str(user_id or "")),
            "subject": subject,
            "message": sms_body if ch == "sms" else email_body,
            "status": "pending",
            "read": False,
            "attempts": 1,
            "error": None,
            "provider": None,
            "providerMessageId": None,
            "providerResponse": None,
            "createdAt": now,
            "updatedAt": now,
        }
        if dedupe_key:
            doc["dedupeKey"] = dedupe_key

        if not channel_allowed:
            doc["status"] = "skipped_preference"
        elif ch == "in_app":
            doc["status"] = "delivered"
            doc["provider"] = "in_app"
        elif ch == "sms":
            if not resolved_phone:
                doc["status"] = "failed"
                doc["error"] = "No recipient phone number"
            else:
                res = await send_sms(resolved_phone, sms_body)
                doc["provider"] = "bulkbdsms"
                doc["providerResponse"] = res
                if res.get("ok"):
                    doc["status"] = "simulated" if res.get("simulated") else "sent"
                else:
                    doc["status"] = "failed"
                    doc["error"] = res.get("message") or "SMS send failed"
        elif ch == "email":
            if not resolved_email:
                doc["status"] = "failed"
                doc["error"] = "No recipient email address"
            else:
                res = await send_email(to=resolved_email, subject=subject, text=email_body)
                doc["provider"] = res.get("provider", "resend")
                doc["providerMessageId"] = res.get("providerMessageId")
                doc["providerResponse"] = res
                if res.get("ok"):
                    doc["status"] = "simulated" if res.get("simulated") else "sent"
                else:
                    doc["status"] = "failed"
                    doc["error"] = res.get("error") or "Email send failed"

        try:
            ins = await db["notifications"].insert_one(doc)
            doc["_id"] = ins.inserted_id
            results.append({"channel": ch, "status": doc["status"], "id": str(ins.inserted_id)})
        except DuplicateKeyError:
            results.append({"channel": ch, "status": "deduped"})

    return results


async def retry_notification(db: AsyncDatabase, notification_id: str) -> dict[str, Any] | None:
    oid = to_object_id(notification_id)
    if oid is None:
        return None
    doc = await db["notifications"].find_one({"_id": oid})
    if not doc:
        return None

    ch = doc.get("channel")
    status = doc.get("status")
    err = None
    prov_resp = None
    prov_msg_id = doc.get("providerMessageId")

    if ch == "sms":
        res = await send_sms(doc.get("recipient"), doc.get("message", ""))
        prov_resp = res
        if res.get("ok"):
            status = "simulated" if res.get("simulated") else "sent"
        else:
            status = "failed"
            err = res.get("message")
    elif ch == "email":
        res = await send_email(
            to=doc.get("recipient", ""),
            subject=doc.get("subject", "MotoSheba Notification"),
            text=doc.get("message", ""),
        )
        prov_resp = res
        prov_msg_id = res.get("providerMessageId") or prov_msg_id
        if res.get("ok"):
            status = "simulated" if res.get("simulated") else "sent"
        else:
            status = "failed"
            err = res.get("error")

    now = utc_now()
    await db["notifications"].update_one(
        {"_id": oid},
        {
            "$set": {
                "status": status,
                "error": err,
                "providerMessageId": prov_msg_id,
                "providerResponse": prov_resp,
                "updatedAt": now,
            },
            "$inc": {"attempts": 1},
        },
    )
    return await db["notifications"].find_one({"_id": oid})
