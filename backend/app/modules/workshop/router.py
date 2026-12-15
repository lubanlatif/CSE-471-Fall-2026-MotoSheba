from __future__ import annotations

import math
import re
import secrets
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Body, Depends, Query
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import require_auth, require_roles
from app.core.exceptions import AppError
from app.core.security import assert_garage_access, get_accessible_garage_ids, write_audit_log
from app.core.serializers import serialize_doc, to_object_id, utc_now
from app.integrations.paystation import initiate_paystation_payment
from app.modules.notifications.service import dispatch_notification
from app.modules.workshop.b2b_credit import recompute_garage_credit
from app.utils.validation import clamp_number, sanitize

router = APIRouter(tags=["Workshop & B2B Wholesale"])

REPAIR_ORDER_STAGES = [
    "Pending",
    "Checked In",
    "Diagnostics",
    "Waiting Approval",
    "In Repair",
    "Parts Ordered",
    "Quality Check",
    "Ready for Pickup",
    "Delivered",
]


def sanitize_order_for_customer(order: dict[str, Any]) -> dict[str, Any]:
    cleaned = dict(order)
    cleaned.pop("internalNotes", None)
    return cleaned


@router.get("/api/workshop/orders")
async def list_repair_orders(
    page: int = Query(default=1),
    limit: int = Query(default=20),
    garageId: str | None = Query(default=None),
    status: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {}
    is_customer_view = False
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
        is_customer_view = True

    if status:
        filt["status"] = sanitize(status, 40)

    page_num = int(clamp_number(page, 1, 500, 1))
    limit_num = int(clamp_number(limit, 1, 100, 20))
    total = await db["repairOrders"].count_documents(filt)
    items = (
        await db["repairOrders"]
        .find(filt)
        .sort("createdAt", -1)
        .skip((page_num - 1) * limit_num)
        .limit(limit_num)
        .to_list(length=limit_num)
    )
    if is_customer_view:
        items = [sanitize_order_for_customer(o) for o in items]

    return serialize_doc(
        {
            "stages": REPAIR_ORDER_STAGES,
            "items": items,
            "pagination": {
                "page": page_num,
                "limit": limit_num,
                "total": total,
                "pages": max(1, math.ceil(total / limit_num)),
            },
        }
    )


@router.post("/api/workshop/orders", status_code=201)
async def create_repair_order(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    gid_str = sanitize(body.get("garageId"), 60)
    if not gid_str:
        gids = await get_accessible_garage_ids(db, user)
        gid_str = gids[0] if gids else ""
    gid = to_object_id(gid_str)
    if gid is None or not await assert_garage_access(db, user, str(gid)):
        raise AppError(403, "Valid garageId with access is required")

    garage = await db["garages"].find_one({"_id": gid})
    if not garage:
        raise AppError(404, "Garage not found")

    now = utc_now()
    order_number = f"RO-{now.strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
    doc = {
        "orderNumber": order_number,
        "appointmentId": sanitize(body.get("appointmentId"), 60) or None,
        "garageId": str(gid),
        "garageName": garage.get("name", ""),
        "customerId": sanitize(body.get("customerId"), 60) or None,
        "customerName": sanitize(body.get("customerName"), 120) or "Walk-in Customer",
        "customerPhone": sanitize(body.get("customerPhone"), 30),
        "customerEmail": sanitize(body.get("customerEmail"), 140),
        "vehicleId": sanitize(body.get("vehicleId"), 60) or None,
        "vehicleInfo": sanitize(body.get("vehicleInfo"), 160) or "Vehicle",
        "serviceName": sanitize(body.get("serviceName"), 120) or "General Repair",
        "bayId": sanitize(body.get("bayId"), 60) or None,
        "bayName": sanitize(body.get("bayName"), 80),
        "assignedMechanicId": sanitize(body.get("assignedMechanicId"), 60) or None,
        "assignedMechanicName": sanitize(body.get("assignedMechanicName"), 120),
        "status": "Pending",
        "estimatedTotal": round(clamp_number(body.get("estimatedTotal"), 0, 10_000_000, 0)),
        "internalNotes": [],
        "recommendations": [],
        "statusHistory": [{"status": "Pending", "note": sanitize(body.get("notes"), 300) or "Repair order created", "at": now}],
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["repairOrders"].insert_one(doc)
    doc["_id"] = ins.inserted_id

    await db["vehicleJobCards"].insert_one(
        {
            "repairOrderId": str(ins.inserted_id),
            "garageId": str(gid),
            "vehicleId": doc["vehicleId"],
            "vehicleInfo": doc["vehicleInfo"],
            "intakeChecklist": [],
            "diagnosticNotes": sanitize(body.get("notes"), 500),
            "odometerIn": None,
            "fuelLevel": None,
            "createdAt": now,
            "updatedAt": now,
        }
    )

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="workshop.order_create",
        target_id=str(ins.inserted_id),
        target_type="repairOrder",
    )
    return serialize_doc({"item": doc})


@router.get("/api/workshop/orders/{id}")
async def get_repair_order(
    id: str,
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    oid = to_object_id(id)
    if oid is None:
        raise AppError(400, "Invalid repair order ID")
    order = await db["repairOrders"].find_one({"_id": oid})
    if not order:
        raise AppError(404, "Repair order not found")

    is_workshop = await assert_garage_access(db, user, order.get("garageId"))
    if not is_workshop and order.get("customerId") != user["id"]:
        raise AppError(403, "Forbidden")

    ro_str = str(oid)
    job_card = await db["vehicleJobCards"].find_one({"repairOrderId": ro_str})
    labor_records = await db["laborRecords"].find({"repairOrderId": ro_str}).sort("createdAt", -1).to_list(length=100)
    parts_usage = await db["partsUsage"].find({"repairOrderId": ro_str}).sort("createdAt", -1).to_list(length=100)
    invoice = await db["invoices"].find_one({"repairOrderId": ro_str})

    return serialize_doc(
        {
            "order": order if is_workshop else sanitize_order_for_customer(order),
            "jobCard": job_card,
            "laborRecords": labor_records,
            "partsUsage": parts_usage,
            "invoice": invoice,
            "stages": REPAIR_ORDER_STAGES,
        }
    )


@router.patch("/api/workshop/orders/{id}")
async def update_repair_order(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["garage", "mechanic", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    oid = to_object_id(id)
    if oid is None:
        raise AppError(400, "Invalid repair order ID")
    order = await db["repairOrders"].find_one({"_id": oid})
    if not order:
        raise AppError(404, "Repair order not found")
    if not await assert_garage_access(db, user, order.get("garageId")):
        raise AppError(403, "Forbidden")

    action = sanitize(body.get("action"), 40)
    now = utc_now()
    ro_str = str(oid)

    if action == "assign":
        if user["role"] not in ("garage", "admin"):
            raise AppError(403, "Only garage manager or admin can assign mechanics")
        await db["repairOrders"].update_one(
            {"_id": oid},
            {
                "$set": {
                    "assignedMechanicId": sanitize(body.get("assignedMechanicId") or body.get("mechanicId"), 60) or None,
                    "assignedMechanicName": sanitize(body.get("assignedMechanicName") or body.get("mechanicName"), 120),
                    "bayId": sanitize(body.get("bayId"), 60) or order.get("bayId"),
                    "bayName": sanitize(body.get("bayName"), 80) or order.get("bayName"),
                    "updatedAt": now,
                }
            },
        )
    elif action == "update_status":
        new_status = sanitize(body.get("status"), 40)
        if new_status not in REPAIR_ORDER_STAGES:
            raise AppError(400, f"Invalid status. Allowed: {', '.join(REPAIR_ORDER_STAGES)}")
        note = sanitize(body.get("note"), 300) or f"Stage updated to {new_status}"
        await db["repairOrders"].update_one(
            {"_id": oid},
            {
                "$set": {"status": new_status, "updatedAt": now},
                "$push": {"statusHistory": {"status": new_status, "note": note, "by": user["id"], "at": now}},
            },
        )
        await dispatch_notification(
            db,
            event_key="repair_order.status_changed",
            event_id=f"{ro_str}:{new_status}:{int(now.timestamp())}",
            user_id=order.get("customerId"),
            phone=order.get("customerPhone"),
            email=order.get("customerEmail"),
            data={
                "orderNumber": order.get("orderNumber"),
                "vehicleInfo": order.get("vehicleInfo"),
                "garageName": order.get("garageName"),
                "customerName": order.get("customerName"),
                "status": new_status,
                "note": note,
            },
        )
    elif action == "update_job_card":
        jc_updates: dict[str, Any] = {"updatedAt": now}
        if "diagnosticNotes" in body:
            jc_updates["diagnosticNotes"] = sanitize(body["diagnosticNotes"], 1500)
        if "odometerIn" in body:
            jc_updates["odometerIn"] = int(clamp_number(body["odometerIn"], 0, 2_000_000, 0))
        if "fuelLevel" in body:
            jc_updates["fuelLevel"] = sanitize(body["fuelLevel"], 30)
        if isinstance(body.get("intakeChecklist"), list):
            jc_updates["intakeChecklist"] = body["intakeChecklist"][:30]
        await db["vehicleJobCards"].update_one(
            {"repairOrderId": ro_str},
            {"$set": jc_updates, "$setOnInsert": {"repairOrderId": ro_str, "garageId": order.get("garageId"), "createdAt": now}},
            upsert=True,
        )
    elif action == "add_labor":
        desc = sanitize(body.get("description") or body.get("task"), 200)
        hours = round(clamp_number(body.get("hours"), 0.1, 200, 1.0), 2)
        rate = round(clamp_number(body.get("hourlyRate"), 0, 50_000, 1200))
        if not desc:
            raise AppError(400, "Labor description is required")
        await db["laborRecords"].insert_one(
            {
                "repairOrderId": ro_str,
                "garageId": order.get("garageId"),
                "mechanicId": user["id"],
                "mechanicName": sanitize(body.get("mechanicName"), 120) or user.get("name", ""),
                "description": desc,
                "hours": hours,
                "hourlyRate": rate,
                "totalCost": round(hours * rate),
                "createdAt": now,
            }
        )
    elif action == "add_part":
        part_name = sanitize(body.get("partName") or body.get("name"), 160)
        qty = int(clamp_number(body.get("qty") or body.get("quantity"), 1, 500, 1))
        unit_cost = round(clamp_number(body.get("unitCost") or body.get("unitPrice"), 0, 5_000_000, 0))
        if not part_name:
            raise AppError(400, "Part name is required")
        await db["partsUsage"].insert_one(
            {
                "repairOrderId": ro_str,
                "garageId": order.get("garageId"),
                "partName": part_name,
                "sku": sanitize(body.get("sku"), 60),
                "qty": qty,
                "unitCost": unit_cost,
                "totalCost": round(qty * unit_cost),
                "addedBy": user["id"],
                "createdAt": now,
            }
        )
    elif action == "add_internal_note":
        note_text = sanitize(body.get("note") or body.get("text"), 1000)
        if not note_text:
            raise AppError(400, "Note text is required")
        await db["repairOrders"].update_one(
            {"_id": oid},
            {
                "$set": {"updatedAt": now},
                "$push": {"internalNotes": {"text": note_text, "by": user["id"], "byName": user.get("name", ""), "at": now}},
            },
        )
    elif action == "add_recommendation":
        rec_text = sanitize(body.get("recommendation") or body.get("text"), 600)
        if not rec_text:
            raise AppError(400, "Recommendation text is required")
        await db["repairOrders"].update_one(
            {"_id": oid},
            {
                "$set": {"updatedAt": now},
                "$push": {
                    "recommendations": {
                        "text": rec_text,
                        "priority": sanitize(body.get("priority"), 20) or "medium",
                        "estimatedCost": round(clamp_number(body.get("estimatedCost"), 0, 5_000_000, 0)),
                        "by": user["id"],
                        "at": now,
                    }
                },
            },
        )
    elif action == "manager_review":
        if user["role"] not in ("garage", "admin"):
            raise AppError(403, "Only garage manager or admin can perform manager review")
        await db["repairOrders"].update_one(
            {"_id": oid},
            {
                "$set": {
                    "managerReviewed": True,
                    "managerReviewedBy": user["id"],
                    "managerReviewNote": sanitize(body.get("note"), 500),
                    "managerReviewedAt": now,
                    "updatedAt": now,
                }
            },
        )
    else:
        raise AppError(400, "Unsupported workshop order action")

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action=f"workshop.order_{action}",
        target_id=ro_str,
        target_type="repairOrder",
    )

    updated_order = await db["repairOrders"].find_one({"_id": oid})
    job_card = await db["vehicleJobCards"].find_one({"repairOrderId": ro_str})
    labor_records = await db["laborRecords"].find({"repairOrderId": ro_str}).sort("createdAt", -1).to_list(length=100)
    parts_usage = await db["partsUsage"].find({"repairOrderId": ro_str}).sort("createdAt", -1).to_list(length=100)
    return serialize_doc(
        {
            "order": updated_order,
            "jobCard": job_card,
            "laborRecords": labor_records,
            "partsUsage": parts_usage,
        }
    )


@router.get("/api/workshop/invoices")
async def list_invoices(
    page: int = Query(default=1),
    limit: int = Query(default=20),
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
        filt["customerId"] = user["id"]

    page_num = int(clamp_number(page, 1, 500, 1))
    limit_num = int(clamp_number(limit, 1, 100, 20))
    total = await db["invoices"].count_documents(filt)
    items = (
        await db["invoices"]
        .find(filt)
        .sort("createdAt", -1)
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
        }
    )


@router.post("/api/workshop/invoices", status_code=201)
async def create_invoice(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    ro_id = to_object_id(body.get("repairOrderId"))
    if ro_id is None:
        raise AppError(400, "Valid repairOrderId is required")
    order = await db["repairOrders"].find_one({"_id": ro_id})
    if not order:
        raise AppError(404, "Repair order not found")
    if not await assert_garage_access(db, user, order.get("garageId")):
        raise AppError(403, "Forbidden")

    ro_str = str(ro_id)
    existing = await db["invoices"].find_one({"repairOrderId": ro_str})
    if existing:
        return serialize_doc({"item": existing, "alreadyGenerated": True})

    labor_records = await db["laborRecords"].find({"repairOrderId": ro_str}).to_list(length=100)
    parts_usage = await db["partsUsage"].find({"repairOrderId": ro_str}).to_list(length=100)
    labor_total = sum(round(float(r.get("totalCost") or 0)) for r in labor_records)
    parts_total = sum(round(float(p.get("totalCost") or 0)) for p in parts_usage)
    base_fee = round(clamp_number(body.get("baseServiceFee"), 0, 5_000_000, order.get("estimatedTotal", 0) if (labor_total == 0 and parts_total == 0) else 0))
    subtotal = labor_total + parts_total + base_fee
    vat_pct = clamp_number(body.get("vatPct", 5), 0, 25, 5)
    vat_amount = round(subtotal * vat_pct / 100.0)
    grand_total = subtotal + vat_amount

    now = utc_now()
    inv_no = f"INV-{now.strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
    inv_doc = {
        "invoiceNumber": inv_no,
        "repairOrderId": ro_str,
        "orderNumber": order.get("orderNumber"),
        "garageId": order.get("garageId"),
        "garageName": order.get("garageName", ""),
        "customerId": order.get("customerId"),
        "customerName": order.get("customerName", ""),
        "vehicleId": order.get("vehicleId"),
        "vehicleInfo": order.get("vehicleInfo", ""),
        "serviceSummary": sanitize(body.get("serviceSummary"), 500) or order.get("serviceName", "Workshop Service"),
        "baseServiceFee": base_fee,
        "laborTotal": labor_total,
        "partsTotal": parts_total,
        "subtotal": subtotal,
        "vatPct": vat_pct,
        "vatAmount": vat_amount,
        "grandTotal": grand_total,
        "totalAmount": grand_total,
        "paymentStatus": "unpaid",
        "paidAt": None,
        "createdBy": user["id"],
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["invoices"].insert_one(inv_doc)
    inv_doc["_id"] = ins.inserted_id

    await db["repairOrders"].update_one(
        {"_id": ro_id},
        {"$set": {"invoiceId": str(ins.inserted_id), "invoiceNumber": inv_no, "updatedAt": now}},
    )

    # Append verified service record to Vehicle Digital Passport if linked to a registered vehicle
    if order.get("vehicleId"):
        parts_summary = ", ".join(f"{p.get('partName')} x{p.get('qty', 1)}" for p in parts_usage)
        await db["serviceRecords"].insert_one(
            {
                "bookingId": order.get("appointmentId"),
                "repairOrderId": ro_str,
                "invoiceNumber": inv_no,
                "vehicleId": str(order["vehicleId"]),
                "garageId": order.get("garageId"),
                "garageName": order.get("garageName", ""),
                "workCompleted": inv_doc["serviceSummary"],
                "partsUsed": parts_summary,
                "invoiceTotal": grand_total,
                "serviceDate": now.strftime("%Y-%m-%d"),
                "provenanceStatus": "verified",
                "submittedBy": user["id"],
                "createdAt": now,
            }
        )

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="workshop.invoice_create",
        target_id=str(ins.inserted_id),
        target_type="invoice",
        details={"invoiceNumber": inv_no, "grandTotal": grand_total},
    )
    return serialize_doc({"item": inv_doc})


# ===================== B2B WHOLESALE PARTS & TRADE CREDIT =====================


@router.get("/api/b2b/catalog")
async def list_b2b_catalog(
    includeInactive: str | None = Query(default=None),
    category: str | None = Query(default=None),
    model: str | None = Query(default=None),
    q: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_roles(["garage", "mechanic", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {}
    projection: dict[str, Any] | None = None
    if user["role"] != "admin":
        filt["active"] = {"$ne": False}
        projection = {"costPriceBdt": 0}
    elif includeInactive != "true":
        filt["active"] = {"$ne": False}

    if category:
        filt["category"] = sanitize(category, 40)
    if model:
        filt["compatibleModels"] = {"$regex": re.escape(sanitize(model, 80)), "$options": "i"}
    if q:
        rx = {"$regex": re.escape(sanitize(q, 80)), "$options": "i"}
        filt["$or"] = [{"name": rx}, {"sku": rx}, {"brand": rx}, {"oemPartNo": rx}]

    items = (
        await db["wholesaleParts"]
        .find(filt, projection)
        .sort([("category", 1), ("name", 1)])
        .limit(100)
        .to_list(length=100)
    )
    return serialize_doc({"items": items})


@router.post("/api/b2b/catalog", status_code=201)
async def create_b2b_part(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    sku = sanitize(body.get("sku"), 60).upper()
    name = sanitize(body.get("name"), 160)
    if not sku or not name:
        raise AppError(400, "sku and name are required")
    existing = await db["wholesaleParts"].find_one({"sku": sku})
    if existing:
        raise AppError(409, "A wholesale part with this SKU already exists")

    now = utc_now()
    doc = {
        "sku": sku,
        "name": name,
        "category": sanitize(body.get("category"), 40) or "filters",
        "brand": sanitize(body.get("brand"), 60),
        "oemPartNo": sanitize(body.get("oemPartNo"), 60),
        "compatibleModels": body.get("compatibleModels") or [],
        "costPriceBdt": round(clamp_number(body.get("costPriceBdt"), 0, 10_000_000, 0)),
        "wholesalePriceBdt": round(clamp_number(body.get("wholesalePriceBdt"), 1, 10_000_000, 500)),
        "stockQty": int(clamp_number(body.get("stockQty"), 0, 100_000, 10)),
        "supplierName": sanitize(body.get("supplierName"), 120) or "MotoSheba Wholesale",
        "active": body.get("active", True) is not False,
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["wholesaleParts"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action="b2b.catalog_create", target_id=sku, target_type="wholesalePart")
    return serialize_doc({"item": doc})


@router.patch("/api/b2b/catalog")
async def update_b2b_part(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    pid = to_object_id(body.get("id"))
    if pid is None:
        raise AppError(400, "Valid id is required")
    updates: dict[str, Any] = {"updatedAt": utc_now()}
    for fld, max_len in (("name", 160), ("category", 40), ("brand", 60)):
        if fld in body:
            updates[fld] = sanitize(body[fld], max_len)
    if "costPriceBdt" in body:
        updates["costPriceBdt"] = round(clamp_number(body["costPriceBdt"], 0, 10_000_000, 0))
    if "wholesalePriceBdt" in body:
        updates["wholesalePriceBdt"] = round(clamp_number(body["wholesalePriceBdt"], 1, 10_000_000, 1))
    if "stockQty" in body:
        updates["stockQty"] = int(clamp_number(body["stockQty"], 0, 100_000, 0))
    if "active" in body:
        updates["active"] = bool(body["active"])

    await db["wholesaleParts"].update_one({"_id": pid}, {"$set": updates})
    item = await db["wholesaleParts"].find_one({"_id": pid})
    if not item:
        raise AppError(404, "Part not found")
    return serialize_doc({"item": item})


@router.get("/api/b2b/orders")
async def list_b2b_orders(
    garageId: str | None = Query(default=None),
    status: str | None = Query(default=None),
    paymentStatus: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_roles(["garage", "mechanic", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {}
    if user["role"] == "admin":
        if garageId:
            filt["garageId"] = sanitize(garageId, 60)
    else:
        gids = await get_accessible_garage_ids(db, user)
        if garageId:
            if garageId not in gids:
                raise AppError(403, "Forbidden for this garage")
            filt["garageId"] = garageId
        else:
            filt["garageId"] = {"$in": gids}
    if status:
        filt["status"] = sanitize(status, 30)
    if paymentStatus:
        filt["paymentStatus"] = sanitize(paymentStatus, 30)
    items = await db["partsPurchaseOrders"].find(filt).sort("createdAt", -1).limit(100).to_list(length=100)
    return serialize_doc({"items": items})


@router.post("/api/b2b/orders", status_code=201)
async def create_b2b_order(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["garage", "mechanic", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    gid_str = sanitize(body.get("garageId"), 60)
    if not gid_str:
        gids = await get_accessible_garage_ids(db, user)
        gid_str = gids[0] if gids else ""
    gid = to_object_id(gid_str)
    if gid is None or not await assert_garage_access(db, user, str(gid)):
        raise AppError(403, "Valid garageId with access is required")

    raw_items = body.get("items")
    if not isinstance(raw_items, list) or not raw_items:
        raise AppError(400, "At least one item is required")

    payment_mode = sanitize(body.get("paymentMode"), 30) or "trade_credit"
    if payment_mode not in ("trade_credit", "paystation", "cod"):
        raise AppError(400, "Invalid paymentMode")

    garage = await db["garages"].find_one({"_id": gid})
    if not garage:
        raise AppError(404, "Garage not found")

    line_items: list[dict[str, Any]] = []
    total_amount = 0
    decremented: list[tuple[Any, int]] = []

    try:
        for raw in raw_items:
            qty = int(clamp_number(raw.get("qty") or raw.get("quantity"), 1, 500, 1))
            sku = sanitize(raw.get("sku"), 60).upper()
            part_oid = to_object_id(raw.get("partId"))
            query: dict[str, Any] = {"stockQty": {"$gte": qty}, "active": {"$ne": False}}
            if sku:
                query["sku"] = sku
            elif part_oid:
                query["_id"] = part_oid
            else:
                raise AppError(400, "Each item must include sku or partId")

            part = await db["wholesaleParts"].find_one_and_update(
                query,
                {"$inc": {"stockQty": -qty}},
            )
            if not part:
                raise AppError(409, f"Insufficient stock or inactive part: {sku or raw.get('partId')}")
            decremented.append((part["_id"], qty))
            unit_price = round(float(part.get("wholesalePriceBdt") or 0))
            line_total = unit_price * qty
            total_amount += line_total
            line_items.append(
                {
                    "partId": str(part["_id"]),
                    "sku": part.get("sku"),
                    "name": part.get("name"),
                    "qty": qty,
                    "unitPriceBdt": unit_price,
                    "lineTotalBdt": line_total,
                }
            )

        now = utc_now()
        credit_due_date = None
        if payment_mode == "trade_credit":
            credit_info = await recompute_garage_credit(db, str(gid))
            acct = credit_info["account"]
            if acct["status"] != "active":
                raise AppError(403, f"Trade credit is not active (status: {acct['status']})")
            if acct["availableCreditBdt"] < total_amount:
                raise AppError(400, f"Insufficient available trade credit (available: BDT {acct['availableCreditBdt']})")

            updated_acct = await db["garageCreditAccounts"].find_one_and_update(
                {"garageId": str(gid), "status": "active", "availableCreditBdt": {"$gte": total_amount}},
                {"$inc": {"usedCreditBdt": total_amount, "availableCreditBdt": -total_amount}, "$set": {"updatedAt": now}},
            )
            if not updated_acct:
                raise AppError(409, "Concurrent trade credit drawdown exceeded available limit")
            term_days = int(acct.get("termDays") or 14)
            credit_due_date = now + timedelta(days=term_days)
    except Exception:
        for p_oid, qty in decremented:
            await db["wholesaleParts"].update_one({"_id": p_oid}, {"$inc": {"stockQty": qty}})
        raise

    po_number = f"PO-{now.strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
    po_doc = {
        "poNumber": po_number,
        "garageId": str(gid),
        "garageName": garage.get("name", ""),
        "orderedBy": user["id"],
        "repairOrderId": sanitize(body.get("repairOrderId"), 60) or None,
        "items": line_items,
        "totalAmount": total_amount,
        "paymentMode": payment_mode,
        "paymentStatus": "unpaid",
        "creditDueDate": credit_due_date,
        "status": "pending",
        "notes": sanitize(body.get("notes"), 500),
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["partsPurchaseOrders"].insert_one(po_doc)
    po_doc["_id"] = ins.inserted_id

    if payment_mode == "trade_credit":
        await db["creditLedgerEntries"].insert_one(
            {
                "garageId": str(gid),
                "poId": str(ins.inserted_id),
                "poNumber": po_number,
                "type": "drawdown",
                "amountBdt": total_amount,
                "note": f"Trade credit drawdown for {po_number}",
                "createdAt": now,
            }
        )

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="b2b.order_create",
        target_id=str(ins.inserted_id),
        target_type="partsPurchaseOrder",
        details={"poNumber": po_number, "totalAmount": total_amount, "paymentMode": payment_mode},
    )
    return serialize_doc({"item": po_doc})


@router.patch("/api/b2b/orders/{id}")
async def update_b2b_order(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    oid = to_object_id(id)
    if oid is None:
        raise AppError(400, "Invalid PO ID")
    po = await db["partsPurchaseOrders"].find_one({"_id": oid})
    if not po:
        raise AppError(404, "Purchase order not found")

    new_status = sanitize(body.get("status"), 30)
    if user["role"] != "admin":
        if not await assert_garage_access(db, user, po.get("garageId")):
            raise AppError(403, "Forbidden")
        if new_status != "cancelled" or po.get("status") != "pending":
            raise AppError(403, "Garages can only cancel pending purchase orders")
    elif new_status not in ("confirmed", "dispatched", "delivered", "cancelled"):
        raise AppError(400, "Invalid status")

    now = utc_now()
    synced_parts = 0

    if new_status == "cancelled" and po.get("status") != "cancelled":
        for item in po.get("items") or []:
            p_oid = to_object_id(item.get("partId"))
            if p_oid:
                await db["wholesaleParts"].update_one({"_id": p_oid}, {"$inc": {"stockQty": int(item.get("qty", 1))}})
        if po.get("paymentMode") == "trade_credit" and po.get("paymentStatus") != "paid":
            amt = round(float(po.get("totalAmount") or 0))
            await db["garageCreditAccounts"].update_one(
                {"garageId": po["garageId"]},
                {"$inc": {"usedCreditBdt": -amt, "availableCreditBdt": amt}, "$set": {"updatedAt": now}},
            )
            await db["creditLedgerEntries"].insert_one(
                {
                    "garageId": po["garageId"],
                    "poId": str(oid),
                    "poNumber": po.get("poNumber"),
                    "type": "reversal",
                    "amountBdt": -amt,
                    "note": f"Credit restored on PO {po.get('poNumber')} cancellation",
                    "createdAt": now,
                }
            )

    if new_status == "delivered" and po.get("repairOrderId") and not po.get("syncedToJobCard"):
        ro_id = str(po["repairOrderId"])
        for item in po.get("items") or []:
            await db["partsUsage"].insert_one(
                {
                    "repairOrderId": ro_id,
                    "garageId": po.get("garageId"),
                    "poId": str(oid),
                    "partName": item.get("name"),
                    "sku": item.get("sku"),
                    "qty": item.get("qty", 1),
                    "unitCost": item.get("unitPriceBdt", 0),
                    "totalCost": item.get("lineTotalBdt", 0),
                    "addedBy": user["id"],
                    "createdAt": now,
                }
            )
            synced_parts += 1

    updates: dict[str, Any] = {"status": new_status, "updatedAt": now}
    if synced_parts > 0:
        updates["syncedToJobCard"] = True
    if body.get("note"):
        updates["statusNote"] = sanitize(body["note"], 300)

    await db["partsPurchaseOrders"].update_one({"_id": oid}, {"$set": updates})
    updated = await db["partsPurchaseOrders"].find_one({"_id": oid})
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="b2b.order_update",
        target_id=str(oid),
        target_type="partsPurchaseOrder",
        details={"status": new_status, "syncedPartsCount": synced_parts},
    )
    return serialize_doc({"item": updated, "syncedPartsCount": synced_parts})


@router.get("/api/b2b/credit")
async def get_b2b_credit(
    all_items: str | None = Query(default=None, alias="all"),
    garageId: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_roles(["garage", "mechanic", "provider", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    if all_items == "true":
        if user["role"] not in ("admin", "provider"):
            raise AppError(403, "Requires role: admin, provider")
        items = await db["garageCreditAccounts"].find({}).sort("creditScore", -1).limit(100).to_list(length=100)
        return serialize_doc({"items": items})

    gid_str = sanitize(garageId, 60)
    if not gid_str:
        gids = await get_accessible_garage_ids(db, user)
        gid_str = gids[0] if gids else ""
    if not gid_str:
        raise AppError(400, "garageId is required")
    if user["role"] in ("garage", "mechanic") and not await assert_garage_access(db, user, gid_str):
        raise AppError(403, "Forbidden")

    res = await recompute_garage_credit(db, gid_str)
    ledger = (
        await db["creditLedgerEntries"]
        .find({"garageId": gid_str})
        .sort("createdAt", -1)
        .limit(30)
        .to_list(length=30)
    )
    return serialize_doc({**res, "ledger": ledger})


@router.post("/api/b2b/credit")
async def update_b2b_credit(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    gid_str = sanitize(body.get("garageId"), 60)
    if not gid_str:
        gids = await get_accessible_garage_ids(db, user)
        gid_str = gids[0] if gids else ""
    if not gid_str:
        raise AppError(400, "garageId is required")

    action = sanitize(body.get("action"), 30)
    if action == "set_kyc":
        if user["role"] != "admin":
            raise AppError(403, "Admin only")
        updates: dict[str, Any] = {"updatedAt": utc_now()}
        if "kycVerified" in body:
            updates["kycVerified"] = bool(body["kycVerified"])
        if body.get("status") in ("active", "suspended", "locked"):
            updates["status"] = body["status"]
        if "overrideLimitBdt" in body:
            updates["overrideLimitBdt"] = (
                round(clamp_number(body["overrideLimitBdt"], 0, 5_000_000, 0))
                if body["overrideLimitBdt"] is not None
                else None
            )
        await db["garageCreditAccounts"].update_one(
            {"garageId": gid_str},
            {"$set": updates, "$setOnInsert": {"garageId": gid_str, "createdAt": utc_now()}},
            upsert=True,
        )
    elif user["role"] != "admin" and not await assert_garage_access(db, user, gid_str):
        raise AppError(403, "Forbidden")

    res = await recompute_garage_credit(db, gid_str)
    await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action="b2b.credit_recompute", target_id=gid_str, target_type="garageCreditAccount")
    return serialize_doc({"ok": True, **res})


@router.post("/api/b2b/credit/repay", status_code=201)
async def repay_b2b_credit(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    po_oid = to_object_id(body.get("poId"))
    if po_oid is None:
        raise AppError(400, "Valid poId is required")
    po = await db["partsPurchaseOrders"].find_one({"_id": po_oid})
    if not po:
        raise AppError(404, "Purchase order not found")
    if not await assert_garage_access(db, user, po.get("garageId")):
        raise AppError(403, "Forbidden")
    if po.get("paymentStatus") == "paid":
        raise AppError(400, "This purchase order is already paid")

    now = utc_now()
    inv_no = f"MS-B2B-{now.strftime('%Y%m%d')}-{secrets.token_hex(3).upper()}"
    amount = round(float(po.get("totalAmount") or 0))
    init_res = await initiate_paystation_payment(
        invoice_number=inv_no,
        amount=amount,
        cust_name=user.get("name", "Garage Manager"),
        cust_phone=user.get("phone", "01700000000"),
        cust_email=user.get("email", "garage@motosheba.com"),
        reference=po.get("poNumber", inv_no),
        checkout_items=f"B2B Credit Repayment ({po.get('poNumber')})",
    )
    if not init_res.get("ok"):
        raise AppError(502, init_res.get("error") or "Payment initiation failed")

    pay_doc = {
        "invoiceNumber": inv_no,
        "userId": user["id"],
        "userName": user.get("name", ""),
        "userEmail": user.get("email", ""),
        "userPhone": user.get("phone", ""),
        "purpose": "b2b_credit_repayment",
        "targetId": str(po_oid),
        "title": f"B2B Trade Credit Repayment — {po.get('poNumber')}",
        "amount": amount,
        "currency": "BDT",
        "gateway": "paystation",
        "environment": init_res.get("environment", "sandbox"),
        "mode": init_res.get("mode", "local_sandbox_simulator"),
        "paymentUrl": init_res.get("paymentUrl"),
        "status": "initiated",
        "trxId": None,
        "paymentMethod": None,
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["payments"].insert_one(pay_doc)
    pay_doc["_id"] = ins.inserted_id
    await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action="b2b.credit_repay_init", target_id=str(po_oid), target_type="partsPurchaseOrder")
    return serialize_doc({"payment": pay_doc, "paymentUrl": init_res.get("paymentUrl"), "mode": init_res.get("mode")})


@router.post("/api/b2b/credit/overdue-check")
async def check_b2b_overdue(
    user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    now = utc_now()
    pos = await db["partsPurchaseOrders"].find(
        {"paymentMode": "trade_credit", "paymentStatus": {"$in": ["unpaid", "overdue"]}, "status": {"$ne": "cancelled"}}
    ).to_list(length=500)

    marked_overdue = 0
    reminders_sent = 0
    affected_garages: set[str] = set()

    for po in pos:
        due = po.get("creditDueDate")
        if not due:
            continue
        if due.tzinfo is None:
            from datetime import timezone
            due = due.replace(tzinfo=timezone.utc)
        days_diff = (due - now).days
        gid_oid = to_object_id(po.get("garageId"))
        garage = await db["garages"].find_one({"_id": gid_oid}) if gid_oid else None
        owner_id = str(garage["ownerId"]) if garage and garage.get("ownerId") else None

        event_key = None
        if due < now:
            if po.get("paymentStatus") != "overdue":
                await db["partsPurchaseOrders"].update_one(
                    {"_id": po["_id"]}, {"$set": {"paymentStatus": "overdue", "updatedAt": now}}
                )
                marked_overdue += 1
            affected_garages.add(str(po["garageId"]))
            event_key = "b2b_credit.overdue"
        elif days_diff == 0:
            event_key = "b2b_credit.due_today"
        elif 1 <= days_diff <= 3:
            event_key = "b2b_credit.due_soon_3d"

        if event_key and owner_id:
            await dispatch_notification(
                db,
                event_key=event_key,
                event_id=f"{po['_id']}:{event_key}:{now.strftime('%Y-%m-%d')}",
                user_id=owner_id,
                phone=(garage or {}).get("phone"),
                data={
                    "garageName": po.get("garageName", "Garage"),
                    "poNumber": po.get("poNumber"),
                    "amount": po.get("totalAmount"),
                    "dueDate": due.strftime("%Y-%m-%d"),
                },
            )
            reminders_sent += 1

    for gid in affected_garages:
        await recompute_garage_credit(db, gid)

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="b2b.overdue_check",
        target_type="garageCreditAccount",
        details={"scanned": len(pos), "markedOverdue": marked_overdue, "frozenGarages": len(affected_garages)},
    )
    return {
        "ok": True,
        "scanned": len(pos),
        "markedOverdue": marked_overdue,
        "frozenGarages": len(affected_garages),
        "remindersSent": reminders_sent,
    }
