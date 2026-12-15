from __future__ import annotations

import math
import secrets
from typing import Any

from fastapi import APIRouter, Body, Depends, Query
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import require_auth
from app.core.exceptions import AppError
from app.core.security import assert_garage_access, get_accessible_garage_ids, write_audit_log
from app.core.serializers import serialize_doc, to_object_id, utc_now
from app.integrations.google_calendar import (
    create_calendar_event,
    delete_calendar_event,
    get_google_calendar_config,
    update_calendar_event,
)
from app.modules.notifications.service import dispatch_notification
from app.utils.validation import clamp_number, sanitize

router = APIRouter(prefix="/api/appointments", tags=["Appointments & Calendar Sync"])

DEFAULT_SLOTS = [
    ("09:00", "10:00"),
    ("10:00", "11:00"),
    ("11:00", "12:00"),
    ("12:00", "13:00"),
    ("14:00", "15:00"),
    ("15:00", "16:00"),
    ("16:00", "17:00"),
    ("17:00", "18:00"),
]


async def ensure_garage_resources(db: AsyncDatabase, garage_id: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    bays = await db["serviceBays"].find({"garageId": garage_id, "active": {"$ne": False}}).to_list(length=20)
    now = utc_now()
    if not bays:
        defaults = [
            {"garageId": garage_id, "code": "BAY-1", "name": "Bay 1 (General & Express)", "type": "general", "active": True, "createdAt": now},
            {"garageId": garage_id, "code": "BAY-2", "name": "Bay 2 (Engine & Diagnostics)", "type": "diagnostics", "active": True, "createdAt": now},
            {"garageId": garage_id, "code": "BAY-3", "name": "Bay 3 (AC, Brakes & Suspension)", "type": "heavy", "active": True, "createdAt": now},
        ]
        for b in defaults:
            await db["serviceBays"].update_one(
                {"garageId": garage_id, "code": b["code"]},
                {"$setOnInsert": b},
                upsert=True,
            )
        bays = await db["serviceBays"].find({"garageId": garage_id, "active": {"$ne": False}}).to_list(length=20)

    mechanics = await db["mechanics"].find({"garageId": garage_id, "active": {"$ne": False}}).to_list(length=30)
    if not mechanics:
        default_mechs = [
            {"garageId": garage_id, "userId": None, "name": "Kamrul Hasan (Senior Tech)", "specialty": "Engine & Hybrid", "hourlyRate": 1200, "active": True, "createdAt": now},
            {"garageId": garage_id, "userId": None, "name": "Rafiqul Islam (Diagnostics)", "specialty": "Electrical & AC", "hourlyRate": 1100, "active": True, "createdAt": now},
        ]
        await db["mechanics"].insert_many(default_mechs)
        mechanics = await db["mechanics"].find({"garageId": garage_id, "active": {"$ne": False}}).to_list(length=30)

    return bays, mechanics


async def create_repair_order_for_appointment(db: AsyncDatabase, appointment: dict[str, Any]) -> dict[str, Any]:
    existing = await db["repairOrders"].find_one({"appointmentId": str(appointment["_id"])})
    if existing:
        return existing

    now = utc_now()
    order_number = f"RO-{now.strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
    ro_doc = {
        "orderNumber": order_number,
        "appointmentId": str(appointment["_id"]),
        "garageId": appointment.get("garageId"),
        "garageName": appointment.get("garageName", ""),
        "customerId": appointment.get("customerId"),
        "customerName": appointment.get("customerName", ""),
        "customerPhone": appointment.get("customerPhone", ""),
        "customerEmail": appointment.get("customerEmail", ""),
        "vehicleId": appointment.get("vehicleId"),
        "vehicleInfo": appointment.get("vehicleInfo", ""),
        "serviceName": appointment.get("serviceName", "General Service"),
        "bayId": appointment.get("bayId"),
        "bayName": appointment.get("bayName", ""),
        "assignedMechanicId": appointment.get("mechanicId"),
        "assignedMechanicName": appointment.get("mechanicName", ""),
        "status": "Pending",
        "estimatedTotal": appointment.get("price", 0),
        "internalNotes": [],
        "recommendations": [],
        "statusHistory": [{"status": "Pending", "note": "Auto-created from confirmed appointment", "at": now}],
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["repairOrders"].insert_one(ro_doc)
    ro_doc["_id"] = ins.inserted_id

    await db["vehicleJobCards"].insert_one(
        {
            "repairOrderId": str(ins.inserted_id),
            "garageId": appointment.get("garageId"),
            "vehicleId": appointment.get("vehicleId"),
            "vehicleInfo": appointment.get("vehicleInfo", ""),
            "intakeChecklist": [],
            "diagnosticNotes": appointment.get("notes", ""),
            "odometerIn": None,
            "fuelLevel": None,
            "createdAt": now,
            "updatedAt": now,
        }
    )
    return ro_doc


@router.get("/slots")
async def get_appointment_slots(
    garageId: str = Query(...),
    date: str | None = Query(default=None),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    gid = to_object_id(garageId)
    if gid is None:
        raise AppError(400, "Valid garageId is required")
    garage = await db["garages"].find_one({"_id": gid})
    if not garage:
        raise AppError(404, "Garage not found")

    date_str = sanitize(date, 20) or utc_now().strftime("%Y-%m-%d")
    bays, mechanics = await ensure_garage_resources(db, str(gid))

    booked = await db["appointments"].find(
        {"garageId": str(gid), "date": date_str, "status": {"$in": ["pending", "confirmed"]}}
    ).to_list(length=200)

    slots: list[dict[str, Any]] = []
    for start_t, end_t in DEFAULT_SLOTS:
        busy_bays = {str(a.get("bayId")) for a in booked if a.get("startTime") == start_t and a.get("bayId")}
        busy_mechs = {str(a.get("mechanicId")) for a in booked if a.get("startTime") == start_t and a.get("mechanicId")}
        avail_bays = [b for b in bays if str(b["_id"]) not in busy_bays]
        avail_mechs = [m for m in mechanics if str(m["_id"]) not in busy_mechs]
        slots.append(
            {
                "startTime": start_t,
                "endTime": end_t,
                "available": len(avail_bays) > 0 and len(avail_mechs) > 0,
                "availableBayCount": len(avail_bays),
                "availableMechanicCount": len(avail_mechs),
                "availableBays": [{"id": str(b["_id"]), "name": b["name"], "code": b.get("code")} for b in avail_bays],
                "availableMechanics": [{"id": str(m["_id"]), "name": m["name"], "specialty": m.get("specialty")} for m in avail_mechs],
            }
        )

    return serialize_doc({"garage": garage, "date": date_str, "bays": bays, "mechanics": mechanics, "slots": slots})


@router.get("")
async def list_appointments(
    page: int = Query(default=1),
    limit: int = Query(default=20),
    garageId: str | None = Query(default=None),
    date: str | None = Query(default=None),
    status: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {}
    if user["role"] == "admin":
        if garageId:
            filt["garageId"] = sanitize(garageId, 60)
    elif user["role"] in ("garage", "mechanic"):
        gids = await get_accessible_garage_ids(db, user)
        if garageId:
            if garageId not in gids:
                raise AppError(403, "Forbidden for this garage")
            filt["garageId"] = garageId
        else:
            filt["garageId"] = {"$in": gids}
    else:
        filt["customerId"] = user["id"]

    if date:
        filt["date"] = sanitize(date, 20)
    if status:
        filt["status"] = sanitize(status, 30)

    page_num = int(clamp_number(page, 1, 500, 1))
    limit_num = int(clamp_number(limit, 1, 100, 20))
    total = await db["appointments"].count_documents(filt)
    items = (
        await db["appointments"]
        .find(filt)
        .sort([("date", -1), ("startTime", -1), ("createdAt", -1)])
        .skip((page_num - 1) * limit_num)
        .limit(limit_num)
        .to_list(length=limit_num)
    )
    return serialize_doc(
        {
            "items": items,
            "pagination": {
                "page": page_num,
                "limit": limit_num,
                "total": total,
                "pages": max(1, math.ceil(total / limit_num)),
            },
            "calendarConfig": get_google_calendar_config(),
        }
    )


@router.post("", status_code=201)
async def create_appointment(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    gid = to_object_id(body.get("garageId"))
    date_str = sanitize(body.get("date"), 20)
    start_time = sanitize(body.get("startTime"), 10)
    end_time = sanitize(body.get("endTime"), 10)
    if gid is None or not date_str or not start_time:
        raise AppError(400, "garageId, date, and startTime are required")

    garage = await db["garages"].find_one({"_id": gid})
    if not garage:
        raise AppError(404, "Garage not found")

    bays, mechanics = await ensure_garage_resources(db, str(gid))
    bay_id = sanitize(body.get("bayId"), 60) or (str(bays[0]["_id"]) if bays else "")
    mech_id = sanitize(body.get("mechanicId"), 60) or (str(mechanics[0]["_id"]) if mechanics else "")

    # Double-booking prevention on bay and mechanic
    conflict_or: list[dict[str, Any]] = []
    if bay_id:
        conflict_or.append({"bayId": bay_id})
    if mech_id:
        conflict_or.append({"mechanicId": mech_id})

    if conflict_or:
        conflict = await db["appointments"].find_one(
            {
                "garageId": str(gid),
                "date": date_str,
                "startTime": start_time,
                "status": {"$in": ["pending", "confirmed"]},
                "$or": conflict_or,
            }
        )
        if conflict:
            raise AppError(409, "Selected bay or mechanic is already booked for this time slot")

    bay_obj = next((b for b in bays if str(b["_id"]) == bay_id), bays[0] if bays else {})
    mech_obj = next((m for m in mechanics if str(m["_id"]) == mech_id), mechanics[0] if mechanics else {})

    if not end_time:
        hour = int(start_time.split(":")[0]) if ":" in start_time else 10
        end_time = f"{min(23, hour + 1):02d}:00"

    confirm_immediately = body.get("confirmImmediately", True) is not False
    status = "confirmed" if confirm_immediately else "pending"
    now = utc_now()
    ref_code = f"APT-{now.strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
    price = round(clamp_number(body.get("price"), 0, 5_000_000, 2500))
    deposit = round(clamp_number(body.get("depositAmount"), 0, price or 500_000, min(500, price)))

    doc = {
        "referenceCode": ref_code,
        "garageId": str(gid),
        "garageName": garage.get("name", ""),
        "customerId": user["id"],
        "customerName": user.get("name", ""),
        "customerPhone": sanitize(body.get("phone"), 30) or user.get("phone", ""),
        "customerEmail": user.get("email", ""),
        "vehicleId": sanitize(body.get("vehicleId"), 60) or None,
        "vehicleInfo": sanitize(body.get("vehicleInfo"), 160) or "Registered Vehicle",
        "serviceName": sanitize(body.get("serviceName"), 120) or "General Service",
        "date": date_str,
        "startTime": start_time,
        "endTime": end_time,
        "bayId": str(bay_obj.get("_id", bay_id)),
        "bayName": bay_obj.get("name", "Bay 1"),
        "mechanicId": str(mech_obj.get("_id", mech_id)),
        "mechanicName": mech_obj.get("name", "Assigned Mechanic"),
        "price": price,
        "depositAmount": deposit,
        "depositPaid": False,
        "notes": sanitize(body.get("notes"), 500),
        "status": status,
        "calendarSyncStatus": "pending",
        "calendarEventId": None,
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["appointments"].insert_one(doc)
    doc["_id"] = ins.inserted_id

    cal_res = await create_calendar_event(doc, garage)
    await db["calendarEvents"].update_one(
        {"appointmentId": str(ins.inserted_id)},
        {
            "$set": {
                "appointmentId": str(ins.inserted_id),
                "garageId": str(gid),
                "externalEventId": cal_res.get("externalEventId"),
                "calendarId": cal_res.get("calendarId"),
                "mode": cal_res.get("mode"),
                "syncStatus": cal_res.get("syncStatus"),
                "htmlLink": cal_res.get("htmlLink"),
                "lastError": cal_res.get("error"),
                "updatedAt": now,
            },
            "$setOnInsert": {"createdAt": now},
        },
        upsert=True,
    )
    await db["appointments"].update_one(
        {"_id": ins.inserted_id},
        {
            "$set": {
                "calendarSyncStatus": cal_res.get("syncStatus", "failed"),
                "calendarEventId": cal_res.get("externalEventId"),
                "calendarMode": cal_res.get("mode"),
            }
        },
    )
    doc["calendarSyncStatus"] = cal_res.get("syncStatus", "failed")
    doc["calendarEventId"] = cal_res.get("externalEventId")
    doc["calendarMode"] = cal_res.get("mode")

    repair_order = None
    if status == "confirmed":
        repair_order = await create_repair_order_for_appointment(db, doc)

    await dispatch_notification(
        db,
        event_key="appointment.confirmed",
        event_id=str(ins.inserted_id),
        user_id=user["id"],
        phone=doc["customerPhone"],
        email=doc["customerEmail"],
        data=doc,
    )
    if garage.get("ownerId"):
        await dispatch_notification(
            db,
            event_key="appointment.incoming_garage",
            event_id=f"{ins.inserted_id}:garage",
            user_id=str(garage["ownerId"]),
            phone=garage.get("phone"),
            data=doc,
        )

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="appointment.create",
        target_id=str(ins.inserted_id),
        target_type="appointment",
        details={"referenceCode": ref_code, "calendarSyncStatus": doc["calendarSyncStatus"]},
    )
    return serialize_doc({"item": doc, "repairOrder": repair_order})


@router.get("/{id}")
async def get_appointment(
    id: str,
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    aid = to_object_id(id)
    if aid is None:
        raise AppError(400, "Invalid appointment ID")
    item = await db["appointments"].find_one({"_id": aid})
    if not item:
        raise AppError(404, "Appointment not found")
    if item.get("customerId") != user["id"] and not await assert_garage_access(db, user, item.get("garageId")):
        raise AppError(403, "Forbidden")
    cal = await db["calendarEvents"].find_one({"appointmentId": str(aid)})
    return serialize_doc({"item": item, "calendarEvent": cal})


@router.patch("/{id}")
async def update_appointment(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    aid = to_object_id(id)
    if aid is None:
        raise AppError(400, "Invalid appointment ID")
    appt = await db["appointments"].find_one({"_id": aid})
    if not appt:
        raise AppError(404, "Appointment not found")
    if appt.get("customerId") != user["id"] and not await assert_garage_access(db, user, appt.get("garageId")):
        raise AppError(403, "Forbidden")

    action = sanitize(body.get("action"), 30) or "modify"
    now = utc_now()
    gid_oid = to_object_id(appt.get("garageId"))
    garage = await db["garages"].find_one({"_id": gid_oid}) if gid_oid else None

    if action == "cancel":
        reason = sanitize(body.get("reason") or body.get("note"), 300) or "Cancelled by user"
        cal_res = await delete_calendar_event(appt.get("calendarEventId"))
        await db["appointments"].update_one(
            {"_id": aid},
            {
                "$set": {
                    "status": "cancelled",
                    "cancelReason": reason,
                    "calendarSyncStatus": cal_res.get("syncStatus", "cancelled_synced"),
                    "updatedAt": now,
                }
            },
        )
        await db["calendarEvents"].update_one(
            {"appointmentId": str(aid)},
            {"$set": {"syncStatus": cal_res.get("syncStatus", "cancelled_synced"), "updatedAt": now}},
        )
        updated = await db["appointments"].find_one({"_id": aid})
        await dispatch_notification(
            db,
            event_key="appointment.cancelled",
            event_id=f"{aid}:cancel",
            user_id=appt.get("customerId"),
            phone=appt.get("customerPhone"),
            email=appt.get("customerEmail"),
            data={**(updated or {}), "note": reason},
        )
        await write_audit_log(
            db,
            actor_id=user["id"],
            actor_role=user["role"],
            action="appointment.cancel",
            target_id=str(aid),
            target_type="appointment",
            details={"reason": reason},
        )
        return serialize_doc({"item": updated})

    if action == "resync":
        if appt.get("calendarEventId"):
            sync_res = await update_calendar_event(appt.get("calendarEventId"), appt, garage)
        else:
            sync_res = await create_calendar_event(appt, garage)
        await db["appointments"].update_one(
            {"_id": aid},
            {
                "$set": {
                    "calendarSyncStatus": sync_res.get("syncStatus", "failed"),
                    "calendarEventId": sync_res.get("externalEventId") or appt.get("calendarEventId"),
                    "updatedAt": now,
                }
            },
        )
        updated = await db["appointments"].find_one({"_id": aid})
        return serialize_doc({"item": updated, "syncResult": sync_res})

    # Modify / reschedule / confirm
    new_date = sanitize(body.get("date"), 20) or appt.get("date")
    new_start = sanitize(body.get("startTime"), 10) or appt.get("startTime")
    new_end = sanitize(body.get("endTime"), 10) or appt.get("endTime")
    new_bay = sanitize(body.get("bayId"), 60) or appt.get("bayId")
    new_mech = sanitize(body.get("mechanicId"), 60) or appt.get("mechanicId")
    new_status = sanitize(body.get("status"), 30) or appt.get("status")

    if (new_date != appt.get("date") or new_start != appt.get("startTime") or new_bay != appt.get("bayId") or new_mech != appt.get("mechanicId")) and new_status != "cancelled":
        conflict = await db["appointments"].find_one(
            {
                "_id": {"$ne": aid},
                "garageId": appt.get("garageId"),
                "date": new_date,
                "startTime": new_start,
                "status": {"$in": ["pending", "confirmed"]},
                "$or": [{"bayId": new_bay}, {"mechanicId": new_mech}],
            }
        )
        if conflict:
            raise AppError(409, "Target time slot conflicts with an existing appointment")

    updates: dict[str, Any] = {
        "date": new_date,
        "startTime": new_start,
        "endTime": new_end,
        "bayId": new_bay,
        "mechanicId": new_mech,
        "status": new_status,
        "updatedAt": now,
    }
    if "notes" in body:
        updates["notes"] = sanitize(body["notes"], 500)

    await db["appointments"].update_one({"_id": aid}, {"$set": updates})
    updated = await db["appointments"].find_one({"_id": aid})
    assert updated is not None

    cal_res = await update_calendar_event(updated.get("calendarEventId"), updated, garage)
    await db["appointments"].update_one(
        {"_id": aid}, {"$set": {"calendarSyncStatus": cal_res.get("syncStatus", "failed")}}
    )
    updated["calendarSyncStatus"] = cal_res.get("syncStatus", "failed")

    if new_status == "confirmed":
        await create_repair_order_for_appointment(db, updated)

    note = sanitize(body.get("note"), 300) or "Appointment updated"
    await dispatch_notification(
        db,
        event_key="appointment.modified",
        event_id=f"{aid}:mod:{int(now.timestamp())}",
        user_id=appt.get("customerId"),
        phone=appt.get("customerPhone"),
        email=appt.get("customerEmail"),
        data={**updated, "note": note},
    )
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="appointment.modify",
        target_id=str(aid),
        target_type="appointment",
    )
    return serialize_doc({"item": updated})
