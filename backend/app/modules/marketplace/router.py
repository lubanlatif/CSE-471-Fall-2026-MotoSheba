from __future__ import annotations

import math
import re
import secrets
from typing import Any

from fastapi import APIRouter, Body, Depends, Query
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import get_optional_user, require_auth, require_roles
from app.core.exceptions import AppError
from app.core.security import write_audit_log
from app.core.serializers import serialize_doc, to_object_id, utc_now
from app.utils.validation import clamp_number, sanitize

router = APIRouter(tags=["Marketplace"])


@router.get("/api/listings")
async def list_listings(
    mine: str | None = Query(default=None),
    sellerId: str | None = Query(default=None),
    includeAll: str | None = Query(default=None),
    status: str | None = Query(default=None),
    make: str | None = Query(default=None),
    condition: str | None = Query(default=None),
    bodyType: str | None = Query(default=None),
    city: str | None = Query(default=None),
    minPrice: float | None = Query(default=None),
    maxPrice: float | None = Query(default=None),
    search: str | None = Query(default=None),
    page: int = Query(default=1),
    limit: int = Query(default=12),
    sort: str | None = Query(default=None),
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {}
    if mine == "true":
        if not user or user["role"] not in ("seller", "dealer", "admin"):
            raise AppError(403, "Requires role: seller, dealer, admin")
        filt["sellerId"] = user["id"]
    else:
        if sellerId:
            filt["sellerId"] = sanitize(sellerId, 60)
        if includeAll == "true" and user and user["role"] == "admin":
            if status:
                filt["status"] = sanitize(status, 30)
        else:
            filt["status"] = sanitize(status, 30) if (status and user and user["role"] == "admin") else "approved"

    if make:
        filt["make"] = {"$regex": re.escape(sanitize(make, 60)), "$options": "i"}
    if condition:
        filt["condition"] = sanitize(condition, 30)
    if bodyType:
        filt["bodyType"] = sanitize(bodyType, 40)
    if city:
        filt["city"] = {"$regex": re.escape(sanitize(city, 60)), "$options": "i"}
    if minPrice is not None or maxPrice is not None:
        price_q: dict[str, Any] = {}
        if minPrice is not None:
            price_q["$gte"] = float(minPrice)
        if maxPrice is not None:
            price_q["$lte"] = float(maxPrice)
        filt["price"] = price_q
    if search:
        rx = {"$regex": re.escape(sanitize(search, 80)), "$options": "i"}
        filt["$or"] = [{"title": rx}, {"make": rx}, {"model": rx}, {"city": rx}, {"description": rx}]

    sort_map = {
        "price_asc": [("price", 1)],
        "price_desc": [("price", -1)],
        "year_desc": [("year", -1)],
        "newest": [("createdAt", -1)],
    }
    sort_spec = sort_map.get(sort or "newest", [("createdAt", -1)])

    page_num = int(clamp_number(page, 1, 500, 1))
    limit_num = int(clamp_number(limit, 1, 60, 12))
    total = await db["listings"].count_documents(filt)
    items = (
        await db["listings"]
        .find(filt)
        .sort(sort_spec)
        .skip((page_num - 1) * limit_num)
        .limit(limit_num)
        .to_list(length=limit_num)
    )
    return serialize_doc(
        {
            "items": items,
            "total": total,
            "page": page_num,
            "pages": max(1, math.ceil(total / limit_num)),
        }
    )


@router.post("/api/listings", status_code=201)
async def create_listing(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["seller", "dealer", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    title = sanitize(body.get("title"), 160)
    make = sanitize(body.get("make"), 60)
    model = sanitize(body.get("model"), 80)
    price = round(clamp_number(body.get("price"), 50_000, 500_000_000, 0))
    if not title or not make or not model or price <= 0:
        raise AppError(400, "title, make, model, and valid price are required")

    chassis_no = sanitize(body.get("chassisNo"), 80).upper()
    duplicate_flagged = False
    if chassis_no:
        dup = await db["listings"].find_one({"chassisNo": chassis_no, "status": {"$ne": "rejected"}})
        if dup:
            duplicate_flagged = True

    now = utc_now()
    doc = {
        "title": title,
        "make": make,
        "model": model,
        "year": int(clamp_number(body.get("year"), 1985, 2030, 2020)),
        "price": price,
        "condition": sanitize(body.get("condition"), 30) or "reconditioned",
        "bodyType": sanitize(body.get("bodyType"), 40) or "Sedan",
        "fuelType": sanitize(body.get("fuelType"), 40) or "Hybrid",
        "transmission": sanitize(body.get("transmission"), 40) or "Automatic",
        "engineCc": int(clamp_number(body.get("engineCc"), 50, 8000, 1500)),
        "mileageKm": int(clamp_number(body.get("mileageKm"), 0, 1_500_000, 0)),
        "city": sanitize(body.get("city"), 60) or "Dhaka",
        "chassisNo": chassis_no or f"MS-CHS-{secrets.token_hex(4).upper()}",
        "imageUrl": sanitize(body.get("imageUrl"), 500) or "/images/car-sedan.jpg",
        "description": sanitize(body.get("description"), 2000),
        "sellerId": user["id"],
        "sellerName": user.get("name", ""),
        "sellerRole": user["role"],
        "sellerVerified": bool(user.get("verified", False)),
        "status": "flagged" if duplicate_flagged else ("approved" if user["role"] == "admin" else "pending_review"),
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["listings"].insert_one(doc)
    doc["_id"] = ins.inserted_id

    if duplicate_flagged:
        await db["aiFlags"].insert_one(
            {
                "documentId": str(ins.inserted_id),
                "ownerId": user["id"],
                "targetType": "listing_duplicate_chassis",
                "extracted": {"chassisNo": chassis_no, "title": title},
                "flags": [
                    {
                        "code": "DUPLICATE_CHASSIS",
                        "severity": "high",
                        "label": "For human review",
                        "message": f"Chassis number {chassis_no} matches an existing active listing.",
                    }
                ],
                "reviewStatus": "pending",
                "createdAt": now,
                "updatedAt": now,
            }
        )

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="listing.create",
        target_id=str(ins.inserted_id),
        target_type="listing",
        details={"duplicateFlagged": duplicate_flagged},
    )
    return serialize_doc({"item": doc, "duplicateFlagged": duplicate_flagged})


@router.get("/api/listings/{id}")
async def get_listing(id: str, db: AsyncDatabase = Depends(get_db)) -> dict[str, Any]:
    oid = to_object_id(id)
    if oid is None:
        raise AppError(400, "Invalid listing ID")
    item = await db["listings"].find_one({"_id": oid})
    if not item:
        raise AppError(404, "Listing not found")

    seller_profile = await db["profiles"].find_one({"userId": item.get("sellerId")})
    passport_id = None
    digital_inspection = None
    if item.get("chassisNo"):
        veh = await db["vehicles"].find_one(
            {"chassisNo": item["chassisNo"], "publicPassportEnabled": True}
        )
        if veh:
            passport_id = str(veh["_id"])
            digital_inspection = await db["digitalInspections"].find_one(
                {"vehicleId": passport_id, "status": "submitted"},
                {"responses": 0},
                sort=[("inspectionDate", -1)],
            )

    return serialize_doc(
        {
            "item": item,
            "sellerProfile": seller_profile,
            "passportId": passport_id,
            "digitalInspection": digital_inspection,
        }
    )


@router.patch("/api/listings/{id}")
async def update_listing(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["seller", "dealer", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    oid = to_object_id(id)
    if oid is None:
        raise AppError(400, "Invalid listing ID")
    item = await db["listings"].find_one({"_id": oid})
    if not item:
        raise AppError(404, "Listing not found")
    if item.get("sellerId") != user["id"] and user["role"] != "admin":
        raise AppError(403, "Forbidden")

    updates: dict[str, Any] = {"updatedAt": utc_now()}
    if body.get("title"):
        updates["title"] = sanitize(body["title"], 160)
    if "price" in body:
        updates["price"] = round(clamp_number(body["price"], 50_000, 500_000_000, item.get("price", 0)))
    if "description" in body:
        updates["description"] = sanitize(body["description"], 2000)
    if body.get("city"):
        updates["city"] = sanitize(body["city"], 60)
    if "mileageKm" in body:
        updates["mileageKm"] = int(clamp_number(body["mileageKm"], 0, 1_500_000, item.get("mileageKm", 0)))
    if body.get("status"):
        req_status = sanitize(body["status"], 30)
        if req_status == "approved" and user["role"] != "admin":
            req_status = "pending_review"
        updates["status"] = req_status

    await db["listings"].update_one({"_id": oid}, {"$set": updates})
    updated = await db["listings"].find_one({"_id": oid})
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="listing.update",
        target_id=str(oid),
        target_type="listing",
    )
    return serialize_doc({"item": updated})


@router.get("/api/compare")
async def compare_listings(
    ids: str | None = Query(default=None),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    oids = []
    if ids:
        for raw in ids.split(",")[:3]:
            oid = to_object_id(raw.strip())
            if oid is not None:
                oids.append(oid)
    if oids:
        items = await db["listings"].find({"_id": {"$in": oids}}).to_list(length=3)
    else:
        items = await db["listings"].find({"status": "approved"}).sort("createdAt", -1).limit(3).to_list(length=3)
    return serialize_doc({"items": items})


@router.get("/api/inquiries")
async def list_inquiries(
    user: dict[str, Any] = Depends(require_roles(["buyer", "seller", "dealer", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt = {} if user["role"] == "admin" else {"$or": [{"buyerId": user["id"]}, {"sellerId": user["id"]}]}
    items = await db["inquiries"].find(filt).sort("createdAt", -1).limit(100).to_list(length=100)
    return serialize_doc({"items": items})


@router.post("/api/inquiries", status_code=201)
async def create_inquiry(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["buyer", "seller", "dealer", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    lid = to_object_id(body.get("listingId"))
    message = sanitize(body.get("message"), 1000)
    if lid is None or not message:
        raise AppError(400, "Valid listingId and message are required")
    listing = await db["listings"].find_one({"_id": lid})
    if not listing:
        raise AppError(404, "Listing not found")

    now = utc_now()
    doc = {
        "listingId": str(lid),
        "listingTitle": listing.get("title", ""),
        "buyerId": user["id"],
        "buyerName": user.get("name", ""),
        "buyerPhone": user.get("phone", ""),
        "sellerId": listing.get("sellerId"),
        "sellerName": listing.get("sellerName", ""),
        "message": message,
        "reply": None,
        "status": "open",
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["inquiries"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="inquiry.create",
        target_id=str(ins.inserted_id),
        target_type="inquiry",
    )
    return serialize_doc({"item": doc})


@router.patch("/api/inquiries")
async def update_inquiry(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["buyer", "seller", "dealer", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    iid = to_object_id(body.get("id"))
    if iid is None:
        raise AppError(400, "Valid inquiry id is required")
    inq = await db["inquiries"].find_one({"_id": iid})
    if not inq:
        raise AppError(404, "Inquiry not found")
    if user["role"] != "admin" and user["id"] not in (inq.get("buyerId"), inq.get("sellerId")):
        raise AppError(403, "Forbidden")

    updates: dict[str, Any] = {"updatedAt": utc_now()}
    if "reply" in body:
        updates["reply"] = sanitize(body["reply"], 1000)
        updates["status"] = "replied"
    if body.get("status") in ("open", "replied", "closed"):
        updates["status"] = body["status"]

    await db["inquiries"].update_one({"_id": iid}, {"$set": updates})
    return {"ok": True}


@router.get("/api/reservations")
async def list_reservations(
    user: dict[str, Any] = Depends(require_roles(["buyer", "seller", "dealer", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt = {} if user["role"] == "admin" else {"$or": [{"buyerId": user["id"]}, {"sellerId": user["id"]}]}
    items = await db["reservations"].find(filt).sort("createdAt", -1).limit(100).to_list(length=100)
    return serialize_doc({"items": items})


@router.post("/api/reservations", status_code=201)
async def create_reservation(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["buyer", "seller", "dealer", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    lid = to_object_id(body.get("listingId"))
    if lid is None:
        raise AppError(400, "Valid listingId is required")
    listing = await db["listings"].find_one({"_id": lid})
    if not listing:
        raise AppError(404, "Listing not found")

    now = utc_now()
    doc = {
        "listingId": str(lid),
        "listingTitle": listing.get("title", ""),
        "listingPrice": listing.get("price", 0),
        "buyerId": user["id"],
        "buyerName": user.get("name", ""),
        "sellerId": listing.get("sellerId"),
        "sellerName": listing.get("sellerName", ""),
        "preferredDate": sanitize(body.get("preferredDate"), 30),
        "notes": sanitize(body.get("notes"), 500),
        "depositPaid": False,
        "status": "requested",
        "timeline": [{"status": "requested", "note": "Reservation requested", "at": now, "by": user["id"]}],
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["reservations"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="reservation.create",
        target_id=str(ins.inserted_id),
        target_type="reservation",
    )
    return serialize_doc({"item": doc})


@router.patch("/api/reservations/{id}")
async def update_reservation(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["buyer", "seller", "dealer", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    rid = to_object_id(id)
    if rid is None:
        raise AppError(400, "Invalid reservation ID")
    res_doc = await db["reservations"].find_one({"_id": rid})
    if not res_doc:
        raise AppError(404, "Reservation not found")
    if user["role"] != "admin" and user["id"] not in (res_doc.get("buyerId"), res_doc.get("sellerId")):
        raise AppError(403, "Forbidden")

    new_status = sanitize(body.get("status"), 40)
    if new_status not in ("requested", "confirmed", "inspection_scheduled", "completed", "cancelled"):
        raise AppError(400, "Invalid reservation status")
    now = utc_now()
    note = sanitize(body.get("note"), 300) or f"Status updated to {new_status}"

    await db["reservations"].update_one(
        {"_id": rid},
        {
            "$set": {"status": new_status, "updatedAt": now},
            "$push": {"timeline": {"status": new_status, "note": note, "at": now, "by": user["id"]}},
        },
    )
    updated = await db["reservations"].find_one({"_id": rid})
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="reservation.update",
        target_id=str(rid),
        target_type="reservation",
        details={"status": new_status},
    )
    return serialize_doc({"item": updated})


@router.get("/api/parts")
async def list_parts(
    category: str | None = Query(default=None),
    search: str | None = Query(default=None),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {}
    if category:
        filt["category"] = sanitize(category, 40)
    if search:
        rx = {"$regex": re.escape(sanitize(search, 80)), "$options": "i"}
        filt["$or"] = [{"title": rx}, {"compatibleModels": rx}, {"description": rx}]
    items = await db["usedParts"].find(filt).sort("createdAt", -1).limit(60).to_list(length=60)
    return serialize_doc({"items": items})


@router.post("/api/parts", status_code=201)
async def create_part(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    title = sanitize(body.get("title"), 160)
    asking_price = round(clamp_number(body.get("askingPrice"), 100, 10_000_000, 0))
    if not title or asking_price <= 0:
        raise AppError(400, "title and valid askingPrice are required")
    now = utc_now()
    doc = {
        "sellerId": user["id"],
        "sellerName": user.get("name", ""),
        "sellerVerified": bool(user.get("verified", False)),
        "title": title,
        "category": sanitize(body.get("category"), 40) or "General",
        "compatibleModels": sanitize(body.get("compatibleModels"), 200),
        "conditionGrade": sanitize(body.get("conditionGrade"), 20) or "Grade A",
        "city": sanitize(body.get("city"), 60) or "Dhaka",
        "askingPrice": asking_price,
        "highestBid": 0,
        "highestBidderId": None,
        "highestBidderName": None,
        "bids": [],
        "status": "open",
        "description": sanitize(body.get("description"), 1000),
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["usedParts"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="used_part.create",
        target_id=str(ins.inserted_id),
        target_type="usedPart",
    )
    return serialize_doc({"item": doc})


@router.patch("/api/parts")
async def update_part(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    pid = to_object_id(body.get("id"))
    action = sanitize(body.get("action"), 30)
    if pid is None:
        raise AppError(400, "Valid part id is required")
    part = await db["usedParts"].find_one({"_id": pid})
    if not part:
        raise AppError(404, "Part not found")
    now = utc_now()

    if action == "bid":
        if part.get("status") != "open":
            raise AppError(400, "Bidding is closed for this part")
        amount = round(clamp_number(body.get("amount"), 100, 10_000_000, 0))
        min_bid = max(int(part.get("highestBid") or 0) + 100, 100)
        if amount < min_bid:
            raise AppError(400, f"Bid must be at least BDT {min_bid}")
        bid_entry = {
            "bidderId": user["id"],
            "bidderName": user.get("name", ""),
            "amount": amount,
            "at": now,
        }
        await db["usedParts"].update_one(
            {"_id": pid},
            {
                "$set": {
                    "highestBid": amount,
                    "highestBidderId": user["id"],
                    "highestBidderName": user.get("name", ""),
                    "updatedAt": now,
                },
                "$push": {"bids": bid_entry},
            },
        )
    elif action == "accept_bid":
        if part.get("sellerId") != user["id"] and user["role"] != "admin":
            raise AppError(403, "Only the seller or admin can accept a bid")
        if not part.get("highestBidderId"):
            raise AppError(400, "No bids available to accept")
        await db["usedParts"].update_one(
            {"_id": pid}, {"$set": {"status": "sold", "updatedAt": now}}
        )
    else:
        raise AppError(400, "Unsupported action (expected 'bid' or 'accept_bid')")

    updated = await db["usedParts"].find_one({"_id": pid})
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action=f"used_part.{action}",
        target_id=str(pid),
        target_type="usedPart",
    )
    return serialize_doc({"item": updated})
