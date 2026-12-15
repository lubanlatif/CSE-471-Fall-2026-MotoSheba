from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Depends, Query
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import require_auth
from app.core.exceptions import AppError
from app.core.security import write_audit_log
from app.core.serializers import serialize_doc, to_object_id, utc_now
from app.integrations.google_vision import scan_odometer_image
from app.modules.vehicles.predictive import compute_vehicle_health
from app.utils.validation import clamp_number, sanitize

router = APIRouter(tags=["Vehicles & Predictive Health"])


@router.get("/api/vehicles")
async def get_vehicles(
    id: str | None = Query(default=None),
    all_items: str | None = Query(default=None, alias="all"),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    if id:
        oid = to_object_id(id)
        if oid is None:
            raise AppError(400, "Invalid vehicle ID")
        vehicle = await db["vehicles"].find_one({"_id": oid})
        if not vehicle:
            raise AppError(404, "Vehicle not found")
        if (
            vehicle.get("ownerId") != user["id"]
            and user["role"] not in ("admin", "garage")
            and not vehicle.get("publicPassportEnabled")
        ):
            raise AppError(403, "Forbidden")
        vid_str = str(vehicle["_id"])
        service_records = (
            await db["serviceRecords"].find({"vehicleId": vid_str}).sort("serviceDate", -1).to_list(length=100)
        )
        inspections = (
            await db["vehicleInspections"]
            .find({"vehicleId": vid_str})
            .sort("inspectionDate", -1)
            .to_list(length=50)
        )
        return serialize_doc(
            {"vehicle": vehicle, "serviceRecords": service_records, "inspections": inspections}
        )

    filt: dict[str, Any] = {}
    projection: dict[str, Any] | None = None
    if all_items == "true" and user["role"] in ("admin", "garage"):
        if user["role"] == "garage":
            projection = {"ownerName": 0}
    else:
        filt["ownerId"] = user["id"]

    items = (
        await db["vehicles"]
        .find(filt, projection)
        .sort("createdAt", -1)
        .limit(100)
        .to_list(length=100)
    )
    return serialize_doc({"items": items})


@router.post("/api/vehicles", status_code=201)
async def create_vehicle(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    make = sanitize(body.get("make"), 60)
    model = sanitize(body.get("model"), 80)
    reg_no = sanitize(body.get("registrationNumber"), 60).upper()
    chassis_no = sanitize(body.get("chassisNo"), 80).upper()

    if not make or not model or not reg_no:
        raise AppError(400, "make, model, and registrationNumber are required")

    existing = await db["vehicles"].find_one({"registrationNumber": reg_no})
    if existing:
        raise AppError(409, "A vehicle with this registration number is already registered")

    now = utc_now()
    brta = body.get("brtaExpiries") if isinstance(body.get("brtaExpiries"), dict) else {}
    doc = {
        "ownerId": user["id"],
        "ownerName": user.get("name", ""),
        "registrationNumber": reg_no,
        "chassisNo": chassis_no,
        "make": make,
        "model": model,
        "year": int(clamp_number(body.get("year"), 1980, 2030, 2020)),
        "mileageKm": int(clamp_number(body.get("mileageKm"), 0, 2_000_000, 0)),
        "brtaExpiries": {
            "taxTokenExpiry": sanitize(brta.get("taxTokenExpiry"), 30) or None,
            "fitnessExpiry": sanitize(brta.get("fitnessExpiry"), 30) or None,
            "insuranceExpiry": sanitize(brta.get("insuranceExpiry"), 30) or None,
        },
        "lastExpiryAlertSentAt": None,
        "publicPassportEnabled": bool(body.get("publicPassportEnabled", True)),
        "documents": [],
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["vehicles"].insert_one(doc)
    doc["_id"] = ins.inserted_id

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="vehicle.register",
        target_id=str(ins.inserted_id),
        target_type="vehicle",
        details={"registrationNumber": reg_no},
    )
    return serialize_doc({"vehicle": doc})


@router.patch("/api/vehicles")
async def update_vehicle(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    vid = to_object_id(body.get("vehicleId") or body.get("id"))
    if vid is None:
        raise AppError(400, "Valid vehicleId is required")

    vehicle = await db["vehicles"].find_one({"_id": vid})
    if not vehicle:
        raise AppError(404, "Vehicle not found")
    if vehicle.get("ownerId") != user["id"] and user["role"] != "admin":
        raise AppError(403, "Forbidden")

    now = utc_now()
    updates: dict[str, Any] = {"updatedAt": now}
    if "publicPassportEnabled" in body:
        updates["publicPassportEnabled"] = bool(body["publicPassportEnabled"])
    if "mileageKm" in body:
        updates["mileageKm"] = int(clamp_number(body["mileageKm"], 0, 2_000_000, vehicle.get("mileageKm", 0)))
    if isinstance(body.get("brtaExpiries"), dict):
        cur_brta = vehicle.get("brtaExpiries") or {}
        brta = body["brtaExpiries"]
        updates["brtaExpiries"] = {
            "taxTokenExpiry": sanitize(brta.get("taxTokenExpiry"), 30) or cur_brta.get("taxTokenExpiry"),
            "fitnessExpiry": sanitize(brta.get("fitnessExpiry"), 30) or cur_brta.get("fitnessExpiry"),
            "insuranceExpiry": sanitize(brta.get("insuranceExpiry"), 30) or cur_brta.get("insuranceExpiry"),
        }

    update_ops: dict[str, Any] = {"$set": updates}
    if isinstance(body.get("addDocument"), dict):
        d = body["addDocument"]
        doc_entry = {
            "type": sanitize(d.get("type"), 60) or "document",
            "url": sanitize(d.get("url"), 500),
            "uploadedAt": now,
        }
        update_ops["$push"] = {"documents": doc_entry}

    await db["vehicles"].update_one({"_id": vid}, update_ops)

    if isinstance(body.get("addOwnerRecord"), dict):
        rec = body["addOwnerRecord"]
        await db["serviceRecords"].insert_one(
            {
                "bookingId": None,
                "vehicleId": str(vid),
                "garageId": None,
                "garageName": sanitize(rec.get("garageName"), 120) or "Owner Self-Reported",
                "workCompleted": sanitize(rec.get("workCompleted"), 500) or "Routine service",
                "partsUsed": sanitize(rec.get("partsUsed"), 300),
                "invoiceTotal": round(clamp_number(rec.get("invoiceTotal"), 0, 5_000_000, 0)),
                "serviceDate": sanitize(rec.get("serviceDate"), 30) or now.strftime("%Y-%m-%d"),
                "provenanceStatus": "owner_reported",
                "submittedBy": user["id"],
                "createdAt": now,
            }
        )

    updated = await db["vehicles"].find_one({"_id": vid})
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="vehicle.update",
        target_id=str(vid),
        target_type="vehicle",
    )
    return serialize_doc({"ok": True, "vehicle": updated})


@router.get("/api/vehicles/public-passport")
async def get_public_passport(
    id: str = Query(...),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    raw_id = sanitize(id, 100)
    if not raw_id:
        raise AppError(400, "Vehicle id, registration number, or chassis number is required")

    oid = to_object_id(raw_id)
    or_clauses: list[dict[str, Any]] = [
        {"registrationNumber": raw_id.upper()},
        {"chassisNo": raw_id.upper()},
    ]
    if oid is not None:
        or_clauses.insert(0, {"_id": oid})

    vehicle = await db["vehicles"].find_one({"$or": or_clauses})
    if not vehicle:
        raise AppError(404, "Vehicle passport not found")
    if not vehicle.get("publicPassportEnabled"):
        raise AppError(403, "Public passport sharing is disabled for this vehicle")

    vid_str = str(vehicle["_id"])
    safe_vehicle = {
        "_id": vehicle["_id"],
        "registrationNumber": vehicle.get("registrationNumber"),
        "chassisNo": vehicle.get("chassisNo"),
        "make": vehicle.get("make"),
        "model": vehicle.get("model"),
        "year": vehicle.get("year"),
        "mileageKm": vehicle.get("mileageKm"),
        "brtaExpiries": vehicle.get("brtaExpiries"),
        "publicPassportEnabled": True,
        "createdAt": vehicle.get("createdAt"),
    }
    service_records = (
        await db["serviceRecords"]
        .find({"vehicleId": vid_str, "provenanceStatus": "verified"})
        .sort("serviceDate", -1)
        .to_list(length=100)
    )
    inspections = (
        await db["vehicleInspections"]
        .find({"vehicleId": vid_str})
        .sort("inspectionDate", -1)
        .to_list(length=50)
    )
    digital_inspections = (
        await db["digitalInspections"]
        .find({"vehicleId": vid_str, "status": "submitted"}, {"responses": 0})
        .sort("inspectionDate", -1)
        .limit(10)
        .to_list(length=10)
    )
    return serialize_doc(
        {
            "publicMode": True,
            "privacyNotice": "Owner personal contact details are redacted in Public Passport view.",
            "vehicle": safe_vehicle,
            "serviceRecords": service_records,
            "inspections": inspections,
            "digitalInspections": digital_inspections,
        }
    )


@router.get("/api/health/dashboard")
async def get_health_dashboard(
    vehicleId: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt = {} if user["role"] == "admin" else {"ownerId": user["id"]}
    vehicles = await db["vehicles"].find(filt).sort("createdAt", -1).to_list(length=50)
    if not vehicles:
        return {"vehicles": [], "selected": None, "baseline": None, "health": None, "logbook": []}

    selected = vehicles[0]
    if vehicleId:
        for v in vehicles:
            if str(v["_id"]) == vehicleId:
                selected = v
                break

    vid_str = str(selected["_id"])
    baseline = await db["maintenanceBaselines"].find_one({"vehicleId": vid_str})
    health = compute_vehicle_health(selected, baseline)
    logbook = (
        await db["serviceRecords"].find({"vehicleId": vid_str}).sort("serviceDate", -1).to_list(length=50)
    )
    return serialize_doc(
        {
            "vehicles": vehicles,
            "selected": selected,
            "baseline": baseline,
            "health": health,
            "logbook": logbook,
        }
    )


@router.post("/api/health/dashboard")
async def save_health_baseline(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    vid = to_object_id(body.get("vehicleId"))
    if vid is None:
        raise AppError(400, "Valid vehicleId is required")
    vehicle = await db["vehicles"].find_one({"_id": vid})
    if not vehicle:
        raise AppError(404, "Vehicle not found")
    if vehicle.get("ownerId") != user["id"] and user["role"] != "admin":
        raise AppError(403, "Forbidden")

    now = utc_now()
    current_km = int(clamp_number(body.get("currentKm", vehicle.get("mileageKm", 0)), 0, 2_000_000, 0))
    baseline_doc = {
        "vehicleId": str(vid),
        "currentKm": current_km,
        "dailyAvgKm": int(clamp_number(body.get("dailyAvgKm", 35), 5, 400, 35)),
        "dhakaTraffic": body.get("dhakaTraffic", True) is not False,
        "lastOilChangeKm": int(clamp_number(body.get("lastOilChangeKm", 0), 0, current_km, 0)),
        "lastAirFilterKm": int(clamp_number(body.get("lastAirFilterKm", 0), 0, current_km, 0)),
        "lastBrakePadsKm": int(clamp_number(body.get("lastBrakePadsKm", 0), 0, current_km, 0)),
        "lastBrakeFluidKm": int(clamp_number(body.get("lastBrakeFluidKm", 0), 0, current_km, 0)),
        "lastCoolantKm": int(clamp_number(body.get("lastCoolantKm", 0), 0, current_km, 0)),
        "lastTransmissionKm": int(clamp_number(body.get("lastTransmissionKm", 0), 0, current_km, 0)),
        "batteryAgeMonths": int(clamp_number(body.get("batteryAgeMonths", 12), 0, 120, 12)),
        "updatedAt": now,
    }
    await db["maintenanceBaselines"].update_one(
        {"vehicleId": str(vid)},
        {"$set": baseline_doc, "$setOnInsert": {"createdAt": now}},
        upsert=True,
    )
    await db["vehicles"].update_one({"_id": vid}, {"$set": {"mileageKm": current_km, "updatedAt": now}})
    vehicle["mileageKm"] = current_km
    health = compute_vehicle_health(vehicle, baseline_doc)

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="health.baseline_update",
        target_id=str(vid),
        target_type="vehicle",
        details={"currentKm": current_km, "healthScore": health["healthScore"]},
    )
    return serialize_doc({"ok": True, "baseline": baseline_doc, "health": health})


@router.post("/api/health/ocr-odometer")
async def ocr_odometer(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    vid = to_object_id(body.get("vehicleId"))
    if vid is None:
        raise AppError(400, "Valid vehicleId is required")
    vehicle = await db["vehicles"].find_one({"_id": vid})
    if not vehicle:
        raise AppError(404, "Vehicle not found")
    if vehicle.get("ownerId") != user["id"] and user["role"] != "admin":
        raise AppError(403, "Forbidden")

    scan = await scan_odometer_image(
        image_base64=str(body.get("imageBase64") or ""),
        ocr_text_hint=sanitize(body.get("ocrTextHint"), 200),
        current_mileage_km=int(vehicle.get("mileageKm") or 0),
        file_name=sanitize(body.get("fileName"), 120),
    )
    detected_km = int(scan["detectedKm"])
    now = utc_now()
    await db["vehicles"].update_one(
        {"_id": vid},
        {"$set": {"mileageKm": detected_km, "lastOcrScanAt": now, "updatedAt": now}},
    )
    vehicle["mileageKm"] = detected_km
    baseline = await db["maintenanceBaselines"].find_one({"vehicleId": str(vid)})
    if baseline:
        baseline["currentKm"] = detected_km
        await db["maintenanceBaselines"].update_one(
            {"vehicleId": str(vid)}, {"$set": {"currentKm": detected_km, "updatedAt": now}}
        )
    health = compute_vehicle_health(vehicle, baseline)

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="health.ocr_odometer",
        target_id=str(vid),
        target_type="vehicle",
        details={"detectedKm": detected_km, "provider": scan["provider"]},
    )
    return serialize_doc(
        {
            "ok": True,
            "provider": scan["provider"],
            "detectedKm": detected_km,
            "rawDetectedText": scan["rawDetectedText"],
            "disclaimer": scan["disclaimer"],
            "health": health,
        }
    )
