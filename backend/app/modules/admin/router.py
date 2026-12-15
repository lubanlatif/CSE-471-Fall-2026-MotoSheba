from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Body, Depends, Query
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import require_roles
from app.core.exceptions import AppError
from app.core.security import VALID_ROLES, write_audit_log
from app.core.serializers import serialize_doc, to_object_id, utc_now
from app.integrations.bulksmsbd import send_sms
from app.utils.validation import sanitize

router = APIRouter(prefix="/api/admin", tags=["Administration"])


@router.get("/audit")
async def get_audit_logs(
    _user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    items = await db["auditLogs"].find({}).sort("at", -1).limit(150).to_list(length=150)
    return serialize_doc({"items": items})


@router.get("/queue")
async def get_admin_queue(
    _user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    pending_verifications = (
        await db["profiles"].find({"verificationStatus": "pending"}).sort("updatedAt", -1).to_list(length=100)
    )
    pending_listings = (
        await db["listings"]
        .find({"status": {"$in": ["pending_review", "flagged"]}})
        .sort("createdAt", -1)
        .to_list(length=100)
    )
    open_complaints = await db["complaints"].find({"status": "open"}).sort("createdAt", -1).to_list(length=100)
    total_users = await db["users"].count_documents({})
    total_apps = await db["applications"].count_documents({})
    ai_flags = await db["aiFlags"].find({}).to_list(length=500)

    total_flags = len(ai_flags)
    pending_flags = sum(1 for f in ai_flags if f.get("reviewStatus") == "pending")
    confirmed_flags = sum(1 for f in ai_flags if f.get("reviewStatus") == "confirmed")
    dismissed_flags = sum(1 for f in ai_flags if f.get("reviewStatus") == "dismissed")
    reviewed = confirmed_flags + dismissed_flags
    precision_pct = round((confirmed_flags / reviewed) * 100, 1) if reviewed > 0 else 100.0
    false_pos_pct = round((dismissed_flags / reviewed) * 100, 1) if reviewed > 0 else 0.0

    return serialize_doc(
        {
            "pendingVerifications": pending_verifications,
            "pendingListings": pending_listings,
            "openComplaints": open_complaints,
            "metrics": {
                "totalUsers": total_users,
                "totalApplications": total_apps,
                "totalAiFlags": total_flags,
                "pendingAiFlags": pending_flags,
                "extractionPrecisionPct": precision_pct,
                "falsePositiveRatePct": false_pos_pct,
            },
        }
    )


@router.get("/users")
async def list_admin_users(
    _user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    items = (
        await db["users"]
        .find({}, {"passwordHash": 0})
        .sort("createdAt", -1)
        .limit(100)
        .to_list(length=100)
    )
    return serialize_doc({"items": items})


@router.patch("/users")
async def update_admin_user(
    body: dict[str, Any] = Body(default_factory=dict),
    admin_user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    uid = to_object_id(body.get("id"))
    if uid is None:
        raise AppError(400, "Valid user id is required")
    updates: dict[str, Any] = {"updatedAt": utc_now()}
    if body.get("role") in VALID_ROLES:
        updates["role"] = body["role"]
    if body.get("status") in ("active", "suspended"):
        updates["status"] = body["status"]
    if "verified" in body:
        updates["verified"] = bool(body["verified"])

    res = await db["users"].update_one({"_id": uid}, {"$set": updates})
    if res.matched_count == 0:
        raise AppError(404, "User not found")

    await write_audit_log(
        db,
        actor_id=admin_user["id"],
        actor_role=admin_user["role"],
        action="admin.user_update",
        target_id=str(uid),
        target_type="user",
        details={k: v for k, v in updates.items() if k != "updatedAt"},
    )
    return {"ok": True}


@router.patch("/listings/{id}")
async def moderate_listing(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    admin_user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    lid = to_object_id(id)
    new_status = sanitize(body.get("status"), 30)
    if lid is None or new_status not in ("approved", "rejected", "flagged", "pending_review"):
        raise AppError(400, "Valid listing id and status are required")

    res = await db["listings"].update_one(
        {"_id": lid},
        {
            "$set": {
                "status": new_status,
                "moderationNote": sanitize(body.get("note"), 400),
                "updatedAt": utc_now(),
            }
        },
    )
    if res.matched_count == 0:
        raise AppError(404, "Listing not found")

    await write_audit_log(
        db,
        actor_id=admin_user["id"],
        actor_role=admin_user["role"],
        action="admin.listing_moderate",
        target_id=str(lid),
        target_type="listing",
        details={"status": new_status},
    )
    return {"ok": True, "status": new_status}


@router.patch("/verify/{id}")
async def verify_profile(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    admin_user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    pid = to_object_id(id)
    new_status = sanitize(body.get("status"), 30)
    if pid is None or new_status not in ("verified", "rejected", "pending"):
        raise AppError(400, "Valid profile id and status are required")

    profile = await db["profiles"].find_one({"_id": pid})
    if not profile:
        raise AppError(404, "Profile not found")

    now = utc_now()
    await db["profiles"].update_one(
        {"_id": pid},
        {
            "$set": {
                "verificationStatus": new_status,
                "reviewNote": sanitize(body.get("note"), 400),
                "updatedAt": now,
            }
        },
    )
    u_oid = to_object_id(profile.get("userId"))
    if u_oid:
        await db["users"].update_one(
            {"_id": u_oid}, {"$set": {"verified": new_status == "verified", "updatedAt": now}}
        )

    await write_audit_log(
        db,
        actor_id=admin_user["id"],
        actor_role=admin_user["role"],
        action="admin.profile_verify",
        target_id=str(pid),
        target_type="profile",
        details={"status": new_status},
    )
    return {"ok": True, "status": new_status}


@router.post("/sms")
async def admin_sms(
    action: str | None = Query(default="manual"),
    body: dict[str, Any] = Body(default_factory=dict),
    admin_user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    now = utc_now()
    if action == "brta-alerts":
        cutoff_7d = now - timedelta(days=7)
        vehicles = await db["vehicles"].find(
            {
                "$or": [
                    {"lastExpiryAlertSentAt": None},
                    {"lastExpiryAlertSentAt": {"$exists": False}},
                    {"lastExpiryAlertSentAt": {"$lt": cutoff_7d}},
                ]
            }
        ).to_list(length=300)

        matched = 0
        sent = 0
        results: list[dict[str, Any]] = []
        for v in vehicles:
            expiries = v.get("brtaExpiries") or {}
            alerts: list[str] = []
            for label, key in (("Tax Token", "taxTokenExpiry"), ("Fitness", "fitnessExpiry"), ("Insurance", "insuranceExpiry")):
                raw_d = expiries.get(key)
                if not raw_d:
                    continue
                try:
                    dt = datetime.strptime(str(raw_d)[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
                    days = (dt - now).days
                    if -5 <= days <= 15:
                        alerts.append(f"{label} ({str(raw_d)[:10]})")
                except ValueError:
                    continue
            if not alerts:
                continue
            matched += 1
            owner_oid = to_object_id(v.get("ownerId"))
            owner = await db["users"].find_one({"_id": owner_oid}) if owner_oid else None
            phone = (owner or {}).get("phone")
            msg = f"MotoSheba BRTA Alert: {v.get('registrationNumber')} has expiring documents: {', '.join(alerts)}."
            sms_res = await send_sms(phone, msg)
            if sms_res.get("ok"):
                sent += 1
                await db["vehicles"].update_one({"_id": v["_id"]}, {"$set": {"lastExpiryAlertSentAt": now}})
            results.append({"registrationNumber": v.get("registrationNumber"), "ok": sms_res.get("ok"), "simulated": sms_res.get("simulated")})

        await write_audit_log(
            db,
            actor_id=admin_user["id"],
            actor_role=admin_user["role"],
            action="admin.brta_sms_alerts",
            target_type="vehicle",
            details={"scanned": len(vehicles), "matched": matched, "sent": sent},
        )
        return {"ok": True, "scanned": len(vehicles), "matched": matched, "sent": sent, "results": results}

    number = sanitize(body.get("number"), 30)
    message = sanitize(body.get("message"), 480)
    if not number or not message:
        raise AppError(400, "number and message are required")
    sms_res = await send_sms(number, message)
    await write_audit_log(
        db,
        actor_id=admin_user["id"],
        actor_role=admin_user["role"],
        action="admin.sms_manual",
        target_type="sms",
        details={"number": number, "ok": sms_res.get("ok"), "simulated": sms_res.get("simulated")},
    )
    if not sms_res.get("ok"):
        raise AppError(502, sms_res.get("message") or "SMS failed", extra={"code": sms_res.get("code")})
    return {
        "ok": True,
        "number": sms_res.get("number", number),
        "simulated": bool(sms_res.get("simulated")),
        "message": sms_res.get("message", "SMS sent"),
    }
