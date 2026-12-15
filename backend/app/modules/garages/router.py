from __future__ import annotations

import re
import secrets
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Body, Depends, Query
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import get_optional_user, require_auth, require_roles
from app.core.exceptions import AppError
from app.core.security import (
    assert_garage_access,
    get_accessible_garage_ids,
    hash_password,
    verify_password,
    write_audit_log,
)
from app.core.serializers import serialize_doc, to_object_id, utc_now
from app.integrations.bulksmsbd import send_sms
from app.integrations.google_maps import (
    BD_CITY_COORDS,
    build_directions_url,
    geocode_location,
    get_google_maps_config,
    haversine_km,
)
from app.modules.workshop.b2b_credit import recompute_garage_credit
from app.utils.validation import clamp_number, sanitize

router = APIRouter(tags=["Garages, Bookings & Community Services"])

SUBSCRIPTION_PLANS = [
    {
        "code": "BASIC_WASH",
        "name": "Essential Monthly Wash",
        "priceBdt": 1800,
        "washesPerMonth": 4,
        "features": ["4 exterior foam washes", "Interior vacuuming", "Dashboard polish"],
    },
    {
        "code": "PREMIUM_CARE",
        "name": "Executive Care & Detailing",
        "priceBdt": 3500,
        "washesPerMonth": 8,
        "features": ["8 full exterior & interior washes", "Wax protection", "Engine bay wipe", "Priority doorstep slot"],
    },
    {
        "code": "FLEET_PRO",
        "name": "Family / 2-Car Unlimited",
        "priceBdt": 5800,
        "washesPerMonth": 12,
        "features": ["Covers up to 2 vehicles", "12 washes/month", "Quarterly ceramic topper"],
    },
]


@router.get("/api/garages")
async def list_garages(
    id: str | None = Query(default=None),
    city: str | None = Query(default=None),
    mine: str | None = Query(default=None),
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    if id:
        oid = to_object_id(id)
        if oid is None:
            raise AppError(400, "Invalid garage ID")
        item = await db["garages"].find_one({"_id": oid})
        if not item:
            raise AppError(404, "Garage not found")
        return serialize_doc({"item": item})

    filt: dict[str, Any] = {}
    if mine == "true":
        if not user or user["role"] not in ("garage", "admin"):
            raise AppError(403, "Requires role: garage, admin")
        if user["role"] != "admin":
            filt["ownerId"] = user["id"]
    if city:
        filt["city"] = {"$regex": re.escape(sanitize(city, 60)), "$options": "i"}

    items = await db["garages"].find(filt).sort("rating", -1).limit(100).to_list(length=100)
    return serialize_doc({"items": items})


@router.post("/api/garages", status_code=201)
async def create_garage(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    name = sanitize(body.get("name"), 140)
    city = sanitize(body.get("city"), 60) or "Dhaka"
    if not name:
        raise AppError(400, "Garage name is required")

    city_coords = BD_CITY_COORDS.get(city.lower(), BD_CITY_COORDS["dhaka"])
    raw_loc = body.get("location") if isinstance(body.get("location"), dict) else {}
    lat = float(raw_loc.get("lat") or city_coords["lat"])
    lng = float(raw_loc.get("lng") or city_coords["lng"])

    services = body.get("services") if isinstance(body.get("services"), list) else []
    now = utc_now()
    doc = {
        "ownerId": user["id"],
        "name": name,
        "city": city,
        "address": sanitize(body.get("address"), 240),
        "location": {"lat": lat, "lng": lng, "area": sanitize(raw_loc.get("area"), 80) or city},
        "phone": sanitize(body.get("phone"), 30) or user.get("phone", ""),
        "verified": user["role"] == "admin",
        "rating": 4.5,
        "services": services,
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["garages"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="garage.create",
        target_id=str(ins.inserted_id),
        target_type="garage",
    )
    return serialize_doc({"item": doc})


@router.get("/api/garages/locator")
async def garage_locator(
    lat: float | None = Query(default=None),
    lng: float | None = Query(default=None),
    q: str | None = Query(default=None),
    city: str | None = Query(default=None),
    verifiedOnly: str | None = Query(default=None),
    service: str | None = Query(default=None),
    radiusKm: float | None = Query(default=None),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    origin: dict[str, Any] | None = None
    if lat is not None and lng is not None:
        origin = {"lat": float(lat), "lng": float(lng), "label": "Current GPS Location", "source": "browser_gps"}
    elif q:
        origin = await geocode_location(q)
    elif city:
        origin = await geocode_location(city)

    filt: dict[str, Any] = {}
    if city:
        filt["city"] = {"$regex": re.escape(sanitize(city, 60)), "$options": "i"}
    if verifiedOnly == "true":
        filt["verified"] = True
    if service:
        filt["services.name"] = {"$regex": re.escape(sanitize(service, 80)), "$options": "i"}

    garages = await db["garages"].find(filt).to_list(length=100)
    today_str = utc_now().strftime("%Y-%m-%d")

    results: list[dict[str, Any]] = []
    for g in garages:
        gid = str(g["_id"])
        loc = g.get("location") or {}
        g_lat = loc.get("lat")
        g_lng = loc.get("lng")
        if g_lat is None or g_lng is None:
            fallback = BD_CITY_COORDS.get(str(g.get("city", "dhaka")).lower(), BD_CITY_COORDS["dhaka"])
            g_lat, g_lng = fallback["lat"], fallback["lng"]

        dist_km = haversine_km(origin["lat"], origin["lng"], float(g_lat), float(g_lng)) if origin else None
        if radiusKm is not None and dist_km is not None and dist_km > float(radiusKm):
            continue

        bays_count = await db["serviceBays"].count_documents({"garageId": gid, "active": {"$ne": False}})
        total_bays = bays_count if bays_count > 0 else 3
        booked_today = await db["appointments"].count_documents(
            {"garageId": gid, "date": today_str, "status": {"$in": ["pending", "confirmed"]}}
        )
        open_slots_today = max(0, total_bays * 8 - booked_today)

        results.append(
            {
                **g,
                "location": {"lat": float(g_lat), "lng": float(g_lng), "area": loc.get("area") or g.get("city", "Dhaka")},
                "distanceKm": dist_km,
                "openSlotsToday": open_slots_today,
                "directionsUrl": build_directions_url(
                    float(g_lat),
                    float(g_lng),
                    origin["lat"] if origin else None,
                    origin["lng"] if origin else None,
                ),
            }
        )

    if origin:
        results.sort(key=lambda x: (x["distanceKm"] if x["distanceKm"] is not None else 99999, -(x.get("rating") or 0)))
    else:
        results.sort(key=lambda x: (0 if x.get("verified") else 1, -(x.get("rating") or 0)))

    return serialize_doc(
        {
            "mapsConfig": get_google_maps_config(),
            "origin": origin,
            "total": len(results),
            "items": results,
        }
    )


@router.get("/api/bookings")
async def list_bookings(
    user: dict[str, Any] = Depends(require_roles(["buyer", "seller", "garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {}
    if user["role"] == "garage":
        gids = await get_accessible_garage_ids(db, user)
        filt["garageId"] = {"$in": gids}
    elif user["role"] != "admin":
        filt["buyerId"] = user["id"]
    items = await db["bookings"].find(filt).sort("createdAt", -1).limit(100).to_list(length=100)
    return serialize_doc({"items": items})


@router.post("/api/bookings", status_code=201)
async def create_booking(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["buyer", "seller", "garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    gid = to_object_id(body.get("garageId"))
    if gid is None:
        raise AppError(400, "Valid garageId is required")
    garage = await db["garages"].find_one({"_id": gid})
    if not garage:
        raise AppError(404, "Garage not found")

    now = utc_now()
    doc = {
        "garageId": str(gid),
        "garageName": garage.get("name", ""),
        "buyerId": user["id"],
        "buyerName": user.get("name", ""),
        "buyerPhone": sanitize(body.get("phone"), 30) or user.get("phone", ""),
        "vehicleId": sanitize(body.get("vehicleId"), 60) or None,
        "vehicleInfo": sanitize(body.get("vehicleInfo"), 160),
        "serviceName": sanitize(body.get("serviceName"), 120) or "General Service",
        "price": round(clamp_number(body.get("price"), 0, 5_000_000, 0)),
        "slot": sanitize(body.get("slot"), 80),
        "notes": sanitize(body.get("notes"), 500),
        "status": "scheduled",
        "quotation": None,
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["bookings"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="booking.create",
        target_id=str(ins.inserted_id),
        target_type="booking",
    )
    return serialize_doc({"item": doc})


@router.patch("/api/bookings/{id}")
async def update_booking(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["buyer", "seller", "garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    bid = to_object_id(id)
    if bid is None:
        raise AppError(400, "Invalid booking ID")
    booking = await db["bookings"].find_one({"_id": bid})
    if not booking:
        raise AppError(404, "Booking not found")

    if user["role"] == "garage":
        if not await assert_garage_access(db, user, booking.get("garageId")):
            raise AppError(403, "Forbidden")
    elif user["role"] != "admin" and booking.get("buyerId") != user["id"]:
        raise AppError(403, "Forbidden")

    new_status = sanitize(body.get("status"), 30)
    if new_status not in ("scheduled", "quoted", "approved", "in_progress", "completed", "cancelled"):
        raise AppError(400, "Invalid booking status")

    # Driver-Proof Gate: require approved quotation before in_progress if a quotation exists
    quotation = booking.get("quotation")
    if new_status == "in_progress" and quotation and not quotation.get("approved"):
        raise AppError(400, "Owner must approve the quotation (or verify 4-digit code) before work can begin")

    now = utc_now()
    await db["bookings"].update_one({"_id": bid}, {"$set": {"status": new_status, "updatedAt": now}})

    service_record = None
    if new_status == "completed" and booking.get("vehicleId"):
        sr = {
            "bookingId": str(bid),
            "vehicleId": str(booking["vehicleId"]),
            "garageId": booking.get("garageId"),
            "garageName": booking.get("garageName", ""),
            "workCompleted": sanitize(body.get("workCompleted"), 500) or booking.get("serviceName", "Service completed"),
            "partsUsed": sanitize(body.get("partsUsed"), 300),
            "invoiceTotal": round(clamp_number(body.get("invoiceTotal", booking.get("price", 0)), 0, 5_000_000, 0)),
            "serviceDate": now.strftime("%Y-%m-%d"),
            "provenanceStatus": "verified",
            "submittedBy": user["id"],
            "createdAt": now,
        }
        sr_ins = await db["serviceRecords"].insert_one(sr)
        sr["_id"] = sr_ins.inserted_id
        service_record = sr

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="booking.update_status",
        target_id=str(bid),
        target_type="booking",
        details={"status": new_status},
    )
    return serialize_doc({"ok": True, "status": new_status, "serviceRecord": service_record})


@router.post("/api/quotations")
async def create_quotation(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    bid = to_object_id(body.get("bookingId"))
    amount = round(clamp_number(body.get("amount"), 100, 5_000_000, 0))
    if bid is None or amount <= 0:
        raise AppError(400, "Valid bookingId and amount are required")

    booking = await db["bookings"].find_one({"_id": bid})
    if not booking:
        raise AppError(404, "Booking not found")
    if not await assert_garage_access(db, user, booking.get("garageId")):
        raise AppError(403, "Forbidden")

    code = f"{secrets.randbelow(9000) + 1000}"
    now = utc_now()
    quotation = {
        "amount": amount,
        "notes": sanitize(body.get("notes"), 500),
        "approvalCodeHash": hash_password(code),
        "approved": False,
        "approvedAt": None,
        "issuedBy": user["id"],
        "issuedAt": now,
    }
    await db["bookings"].update_one(
        {"_id": bid}, {"$set": {"quotation": quotation, "status": "quoted", "updatedAt": now}}
    )

    phone = booking.get("buyerPhone")
    if not phone and booking.get("buyerId"):
        b_oid = to_object_id(booking["buyerId"])
        if b_oid:
            u = await db["users"].find_one({"_id": b_oid})
            if u:
                phone = u.get("phone")

    sms_res = await send_sms(
        phone,
        f"MotoSheba Quotation: {booking.get('garageName')} quoted BDT {amount}. Approval code: {code}",
    )
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="quotation.issue",
        target_id=str(bid),
        target_type="booking",
        details={"amount": amount},
    )
    resp: dict[str, Any] = {"ok": True, "status": "quoted", "smsStatus": sms_res}
    if sms_res.get("simulated"):
        resp["demoApprovalCode"] = code
    return resp


@router.patch("/api/quotations")
async def approve_quotation(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["buyer", "seller", "garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    bid = to_object_id(body.get("bookingId"))
    action = sanitize(body.get("action"), 30)
    if bid is None:
        raise AppError(400, "Valid bookingId is required")
    booking = await db["bookings"].find_one({"_id": bid})
    if not booking or not booking.get("quotation"):
        raise AppError(404, "Quotation not found")

    if booking["quotation"].get("approved"):
        return {"ok": True, "alreadyApproved": True, "status": booking.get("status")}

    if action == "approve":
        if booking.get("buyerId") != user["id"] and user["role"] != "admin":
            raise AppError(403, "Only the vehicle owner or admin can approve directly")
    elif action == "verify_code":
        if user["role"] not in ("garage", "admin") or not await assert_garage_access(db, user, booking.get("garageId")):
            raise AppError(403, "Forbidden")
        code = sanitize(body.get("code"), 10)
        if not verify_password(code, booking["quotation"].get("approvalCodeHash", "")):
            raise AppError(400, "Invalid 4-digit approval code")
    else:
        raise AppError(400, "Invalid action (expected 'approve' or 'verify_code')")

    now = utc_now()
    await db["bookings"].update_one(
        {"_id": bid},
        {
            "$set": {
                "quotation.approved": True,
                "quotation.approvedAt": now,
                "quotation.approvedBy": user["id"],
                "status": "approved",
                "updatedAt": now,
            }
        },
    )
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action=f"quotation.{action}",
        target_id=str(bid),
        target_type="booking",
    )
    return {"ok": True, "approved": True, "status": "approved"}


@router.get("/api/sos")
async def list_sos(
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt = {} if user["role"] in ("garage", "admin", "mechanic") else {"userId": user["id"]}
    items = await db["sosDispatches"].find(filt).sort("createdAt", -1).limit(50).to_list(length=50)
    return serialize_doc({"items": items})


@router.post("/api/sos", status_code=201)
async def create_sos(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    now = utc_now()
    phone = sanitize(body.get("phone"), 30) or user.get("phone", "")
    issue_type = sanitize(body.get("issueType"), 80) or "Breakdown"
    doc = {
        "userId": user["id"],
        "userName": user.get("name", ""),
        "phone": phone,
        "vehicleInfo": sanitize(body.get("vehicleInfo"), 160),
        "issueType": issue_type,
        "locationNote": sanitize(body.get("locationNote"), 240),
        "coords": {
            "lat": float(body.get("lat") or 23.8103),
            "lng": float(body.get("lng") or 90.4125),
        },
        "techCoords": None,
        "etaMinutes": 25,
        "laborHours": 0,
        "status": "dispatched",
        "timeline": [{"status": "dispatched", "note": f"SOS dispatched: {issue_type}", "at": now}],
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["sosDispatches"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    sms_status = await send_sms(
        phone,
        f"MotoSheba SOS received for {issue_type}. Nearest recovery technician has been notified (ETA ~25 min).",
    )
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="sos.dispatch",
        target_id=str(ins.inserted_id),
        target_type="sosDispatch",
    )
    return serialize_doc({"item": doc, "smsStatus": sms_status})


@router.patch("/api/sos")
async def update_sos(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    sid = to_object_id(body.get("id"))
    if sid is None:
        raise AppError(400, "Valid SOS id is required")
    doc = await db["sosDispatches"].find_one({"_id": sid})
    if not doc:
        raise AppError(404, "SOS dispatch not found")
    if user["role"] not in ("garage", "admin", "mechanic") and doc.get("userId") != user["id"]:
        raise AppError(403, "Forbidden")

    now = utc_now()
    updates: dict[str, Any] = {"updatedAt": now}
    new_status = sanitize(body.get("status"), 30) or doc.get("status")
    updates["status"] = new_status
    if "etaMinutes" in body:
        updates["etaMinutes"] = int(clamp_number(body["etaMinutes"], 0, 300, 20))
    if "laborHours" in body:
        updates["laborHours"] = round(clamp_number(body["laborHours"], 0, 48, 0), 2)
    if body.get("techLat") is not None and body.get("techLng") is not None:
        updates["techCoords"] = {"lat": float(body["techLat"]), "lng": float(body["techLng"])}

    note = sanitize(body.get("note"), 300) or f"Status updated to {new_status}"
    await db["sosDispatches"].update_one(
        {"_id": sid},
        {
            "$set": updates,
            "$push": {"timeline": {"status": new_status, "note": note, "at": now, "by": user["id"]}},
        },
    )
    updated = await db["sosDispatches"].find_one({"_id": sid})
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="sos.update",
        target_id=str(sid),
        target_type="sosDispatch",
        details={"status": new_status},
    )
    return serialize_doc({"item": updated})


@router.get("/api/subscriptions")
async def list_subscriptions(
    plansOnly: str | None = Query(default=None),
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    if plansOnly == "true":
        return {"plans": SUBSCRIPTION_PLANS}
    if not user:
        raise AppError(401, "Authentication required")
    filt = {} if user["role"] == "admin" else {"userId": user["id"]}
    items = await db["subscriptions"].find(filt).sort("createdAt", -1).to_list(length=50)
    return serialize_doc({"plans": SUBSCRIPTION_PLANS, "items": items})


@router.post("/api/subscriptions", status_code=201)
async def create_subscription(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    plan_code = sanitize(body.get("planCode"), 40)
    plan = next((p for p in SUBSCRIPTION_PLANS if p["code"] == plan_code), None)
    if not plan:
        raise AppError(400, "Invalid subscription planCode")
    now = utc_now()
    doc = {
        "userId": user["id"],
        "userName": user.get("name", ""),
        "planCode": plan["code"],
        "planName": plan["name"],
        "priceBdt": plan["priceBdt"],
        "washesPerMonth": plan["washesPerMonth"],
        "vehicleLabel": sanitize(body.get("vehicleLabel"), 120) or "My Vehicle",
        "address": sanitize(body.get("address"), 240),
        "preferredDay": sanitize(body.get("preferredDay"), 30) or "Friday",
        "status": "active",
        "nextBillingDate": (now + timedelta(days=30)).strftime("%Y-%m-%d"),
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["subscriptions"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="subscription.create",
        target_id=str(ins.inserted_id),
        target_type="subscription",
    )
    return serialize_doc({"item": doc})


@router.patch("/api/subscriptions")
async def update_subscription(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    sid = to_object_id(body.get("id"))
    new_status = sanitize(body.get("status"), 20)
    if sid is None or new_status not in ("active", "paused", "cancelled"):
        raise AppError(400, "Valid id and status (active|paused|cancelled) are required")
    sub = await db["subscriptions"].find_one({"_id": sid})
    if not sub:
        raise AppError(404, "Subscription not found")
    if sub.get("userId") != user["id"] and user["role"] != "admin":
        raise AppError(403, "Forbidden")
    await db["subscriptions"].update_one({"_id": sid}, {"$set": {"status": new_status, "updatedAt": utc_now()}})
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="subscription.update",
        target_id=str(sid),
        target_type="subscription",
        details={"status": new_status},
    )
    return {"ok": True, "status": new_status}


@router.get("/api/complaints")
async def list_complaints(
    status: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {}
    if user["role"] == "admin":
        pass
    elif user["role"] in ("garage", "mechanic"):
        gids = await get_accessible_garage_ids(db, user)
        filt["garageId"] = {"$in": gids}
    else:
        filt["raisedBy"] = user["id"]
    if status:
        filt["status"] = sanitize(status, 30)
    items = await db["complaints"].find(filt).sort("createdAt", -1).limit(100).to_list(length=100)
    return serialize_doc({"items": items})


@router.post("/api/complaints", status_code=201)
async def create_complaint(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["buyer", "seller", "dealer", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    inv_id = to_object_id(body.get("invoiceId"))
    summary = sanitize(body.get("issueSummary") or body.get("description"), 1000)
    if inv_id is None or not summary:
        raise AppError(400, "Valid invoiceId and issueSummary are required")

    invoice = await db["invoices"].find_one({"_id": inv_id})
    if not invoice:
        raise AppError(404, "Invoice not found")
    if invoice.get("customerId") != user["id"] and user["role"] != "admin":
        raise AppError(403, "You can only file warranty claims for your own invoices")
    if invoice.get("paymentStatus") != "paid":
        raise AppError(400, "30-Day Service Warranty applies to paid invoices only")

    now = utc_now()
    created = invoice.get("paidAt") or invoice.get("createdAt")
    if created:
        if created.tzinfo is None:
            from datetime import timezone
            created = created.replace(tzinfo=timezone.utc)
        if (now - created).days > 30:
            raise AppError(400, "30-day warranty window has expired for this invoice")

    doc = {
        "complaintRef": f"WRN-{secrets.token_hex(3).upper()}",
        "invoiceId": str(inv_id),
        "invoiceNumber": invoice.get("invoiceNumber"),
        "garageId": invoice.get("garageId"),
        "garageName": invoice.get("garageName", ""),
        "raisedBy": user["id"],
        "raisedByName": user.get("name", ""),
        "issueSummary": summary,
        "status": "open",
        "resolutionNote": None,
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["complaints"].insert_one(doc)
    doc["_id"] = ins.inserted_id

    if invoice.get("garageId"):
        await recompute_garage_credit(db, str(invoice["garageId"]))

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="complaint.create",
        target_id=str(ins.inserted_id),
        target_type="complaint",
    )
    return serialize_doc({"item": doc})


@router.patch("/api/complaints")
async def update_complaint(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    cid = to_object_id(body.get("id"))
    new_status = sanitize(body.get("status"), 30)
    if cid is None or new_status not in ("open", "resolved", "rejected"):
        raise AppError(400, "Valid complaint id and status (open|resolved|rejected) are required")
    comp = await db["complaints"].find_one({"_id": cid})
    if not comp:
        raise AppError(404, "Complaint not found")

    now = utc_now()
    await db["complaints"].update_one(
        {"_id": cid},
        {
            "$set": {
                "status": new_status,
                "resolutionNote": sanitize(body.get("resolutionNote"), 500),
                "resolvedBy": user["id"],
                "updatedAt": now,
            }
        },
    )
    if comp.get("garageId"):
        await recompute_garage_credit(db, str(comp["garageId"]))

    updated = await db["complaints"].find_one({"_id": cid})
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="complaint.update",
        target_id=str(cid),
        target_type="complaint",
        details={"status": new_status},
    )
    return serialize_doc({"item": updated})
