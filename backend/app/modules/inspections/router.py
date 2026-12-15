from __future__ import annotations

import secrets
from typing import Any

from fastapi import APIRouter, Body, Depends, Query
from fastapi.responses import Response
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import get_optional_user, require_auth, require_roles
from app.core.exceptions import AppError
from app.core.security import write_audit_log
from app.core.serializers import serialize_doc, to_object_id, utc_now
from app.modules.inspections.pdf_export import generate_inspection_pdf_bytes
from app.modules.inspections.template_150 import (
    INSPECTION_TEMPLATE_150,
    TEMPLATE_VERSION,
    compare_inspections,
    compile_vehicle_history,
    compute_inspection_summary,
    create_initial_responses,
    generate_reference_code,
    merge_responses,
    validate_image_ref,
)
from app.utils.validation import clamp_number, sanitize

router = APIRouter(tags=["Inspections & 150-Point Digital Inspection"])


@router.get("/api/inspections")
async def list_legacy_inspections(
    vehicleId: str | None = Query(default=None),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt = {"vehicleId": sanitize(vehicleId, 60)} if vehicleId else {}
    items = (
        await db["vehicleInspections"]
        .find(filt)
        .sort("inspectionDate", -1)
        .limit(50)
        .to_list(length=50)
    )
    return serialize_doc({"items": items})


@router.post("/api/inspections", status_code=201)
async def create_legacy_inspection(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["admin", "garage"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    vid = to_object_id(body.get("vehicleId"))
    if vid is None:
        raise AppError(400, "Valid vehicleId is required")
    vehicle = await db["vehicles"].find_one({"_id": vid})
    if not vehicle:
        raise AppError(404, "Vehicle not found")

    now = utc_now()
    doc = {
        "vehicleId": str(vid),
        "vehicleLabel": f"{vehicle.get('year', '')} {vehicle.get('make', '')} {vehicle.get('model', '')}".strip(),
        "inspectorId": user["id"],
        "inspectorName": user.get("name", ""),
        "inspectorRole": user["role"],
        "score": int(clamp_number(body.get("score"), 0, 100, 80)),
        "summary": sanitize(body.get("summary"), 1000),
        "checklistItems": body.get("checklistItems") if isinstance(body.get("checklistItems"), list) else [],
        "inspectionDate": now.strftime("%Y-%m-%d"),
        "createdAt": now,
    }
    ins = await db["vehicleInspections"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="inspection.create",
        target_id=str(ins.inserted_id),
        target_type="vehicleInspection",
    )
    return serialize_doc({"item": doc})


@router.get("/api/digital-inspections/template")
async def get_digital_template(db: AsyncDatabase = Depends(get_db)) -> dict[str, Any]:
    tpl = await db["inspectionTemplates"].find_one({"version": TEMPLATE_VERSION})
    if not tpl:
        await db["inspectionTemplates"].update_one(
            {"version": TEMPLATE_VERSION},
            {"$setOnInsert": {**INSPECTION_TEMPLATE_150, "createdAt": utc_now()}},
            upsert=True,
        )
        tpl = INSPECTION_TEMPLATE_150
    return serialize_doc({"template": tpl})


@router.get("/api/digital-inspections")
async def list_digital_inspections(
    vehicleId: str | None = Query(default=None),
    mine: str | None = Query(default=None),
    status: str | None = Query(default=None),
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {}
    if vehicleId:
        vid_oid = to_object_id(vehicleId)
        veh = await db["vehicles"].find_one({"_id": vid_oid}) if vid_oid else None
        if not veh:
            raise AppError(404, "Vehicle not found")
        if user and (user["role"] in ("admin", "garage") or veh.get("ownerId") == user["id"]):
            filt["vehicleId"] = str(veh["_id"])
        elif veh.get("publicPassportEnabled"):
            filt["vehicleId"] = str(veh["_id"])
            filt["status"] = "submitted"
        else:
            raise AppError(403, "Forbidden")
    else:
        if not user:
            raise AppError(401, "Authentication required")
        if mine == "true":
            filt["inspectorId"] = user["id"]
        elif user["role"] not in ("admin", "garage"):
            my_vehicles = await db["vehicles"].find({"ownerId": user["id"]}, {"_id": 1}).to_list(length=50)
            filt["vehicleId"] = {"$in": [str(v["_id"]) for v in my_vehicles]}

    if status in ("draft", "submitted") and "status" not in filt:
        filt["status"] = status

    items = (
        await db["digitalInspections"]
        .find(filt, {"responses": 0})
        .sort([("inspectionDate", -1), ("createdAt", -1)])
        .limit(60)
        .to_list(length=60)
    )
    return serialize_doc({"items": items})


@router.post("/api/digital-inspections", status_code=201)
async def create_digital_inspection(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    vid = to_object_id(body.get("vehicleId"))
    if vid is None:
        raise AppError(400, "Valid vehicleId is required")
    vehicle = await db["vehicles"].find_one({"_id": vid})
    if not vehicle:
        raise AppError(404, "Vehicle not found")

    profile = await db["profiles"].find_one({"userId": user["id"]})
    responses = merge_responses(create_initial_responses(), body.get("responses"))
    summary = compute_inspection_summary(responses)
    now = utc_now()
    mileage_km = int(clamp_number(body.get("mileageKm", vehicle.get("mileageKm", 0)), 0, 2_000_000, 0))
    status = "submitted" if body.get("submit") else "draft"

    supporting = [
        validate_image_ref(img) for img in (body.get("supportingImages") or [])[:10] if validate_image_ref(img)
    ]
    doc = {
        "referenceCode": generate_reference_code(),
        "templateVersion": TEMPLATE_VERSION,
        "vehicleId": str(vid),
        "vehicleLabel": f"{vehicle.get('year', '')} {vehicle.get('make', '')} {vehicle.get('model', '')}".strip(),
        "registrationNumber": vehicle.get("registrationNumber", ""),
        "inspectorId": user["id"],
        "inspectorName": sanitize(body.get("inspectorName"), 120) or user.get("name", ""),
        "inspectorOrganization": sanitize(body.get("inspectorOrganization"), 140)
        or (profile or {}).get("businessName")
        or "MotoSheba Certified Workshop",
        "inspectionDate": sanitize(body.get("inspectionDate"), 30) or now.strftime("%Y-%m-%d"),
        "mileageKm": mileage_km,
        "notes": sanitize(body.get("notes"), 1500),
        "vehicleImageUrl": validate_image_ref(body.get("vehicleImageUrl")),
        "supportingImages": supporting,
        "responses": responses,
        "summary": summary,
        "status": status,
        "submittedAt": now if status == "submitted" else None,
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["digitalInspections"].insert_one(doc)
    doc["_id"] = ins.inserted_id

    if mileage_km > int(vehicle.get("mileageKm") or 0):
        await db["vehicles"].update_one({"_id": vid}, {"$set": {"mileageKm": mileage_km, "updatedAt": now}})

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="digital_inspection.create",
        target_id=str(ins.inserted_id),
        target_type="digitalInspection",
        details={"status": status, "referenceCode": doc["referenceCode"]},
    )
    return serialize_doc({"item": doc})


@router.get("/api/digital-inspections/reports")
async def get_digital_reports(
    compareIds: str | None = Query(default=None),
    vehicleId: str | None = Query(default=None),
    inspectionId: str | None = Query(default=None),
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    if compareIds:
        parts = [p.strip() for p in compareIds.split(",") if p.strip()]
        if len(parts) != 2:
            raise AppError(400, "compareIds must contain two inspection IDs separated by comma")
        oid1, oid2 = to_object_id(parts[0]), to_object_id(parts[1])
        if not oid1 or not oid2:
            raise AppError(400, "Invalid inspection IDs")
        i1 = await db["digitalInspections"].find_one({"_id": oid1})
        i2 = await db["digitalInspections"].find_one({"_id": oid2})
        if not i1 or not i2:
            raise AppError(404, "One or both inspections not found")
        return serialize_doc({"comparison": compare_inspections(i1, i2)})

    filt: dict[str, Any] = {}
    if vehicleId:
        filt["vehicleId"] = sanitize(vehicleId, 60)
    if inspectionId:
        filt["inspectionId"] = sanitize(inspectionId, 60)
    if not user and not vehicleId:
        raise AppError(401, "Authentication required")

    items = await db["inspectionReports"].find(filt).sort("generatedAt", -1).limit(50).to_list(length=50)
    return serialize_doc({"items": items})


@router.post("/api/digital-inspections/reports", status_code=201)
async def create_digital_report(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    iid = to_object_id(body.get("inspectionId"))
    if iid is None:
        raise AppError(400, "Valid inspectionId is required")
    insp = await db["digitalInspections"].find_one({"_id": iid})
    if not insp:
        raise AppError(404, "Digital inspection not found")

    now = utc_now()
    report_id = f"MSR-{now.year}-{secrets.token_hex(4).upper()}"
    doc = {
        "reportId": report_id,
        "inspectionId": str(iid),
        "vehicleId": insp.get("vehicleId"),
        "verificationCode": insp.get("referenceCode"),
        "reportVersion": "1.0",
        "summary": insp.get("summary"),
        "generatedBy": user["id"],
        "generatedAt": now,
    }
    ins = await db["inspectionReports"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="digital_inspection.report_generate",
        target_id=report_id,
        target_type="inspectionReport",
    )
    return serialize_doc(
        {
            "report": doc,
            "downloadUrl": f"/api/digital-inspections/export-pdf?reportId={report_id}",
        }
    )


@router.get("/api/digital-inspections/export-pdf")
async def export_digital_inspection_pdf(
    reportId: str | None = Query(default=None),
    inspectionId: str | None = Query(default=None),
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: AsyncDatabase = Depends(get_db),
) -> Response:
    report_meta = None
    insp = None
    if reportId:
        report_meta = await db["inspectionReports"].find_one({"reportId": sanitize(reportId, 80)})
        if not report_meta:
            raise AppError(404, "Inspection report not found")
        oid = to_object_id(report_meta.get("inspectionId"))
        insp = await db["digitalInspections"].find_one({"_id": oid}) if oid else None
    elif inspectionId:
        oid = to_object_id(inspectionId)
        if oid is None:
            raise AppError(400, "Invalid inspectionId")
        insp = await db["digitalInspections"].find_one({"_id": oid})
        if insp:
            report_meta = await db["inspectionReports"].find_one(
                {"inspectionId": str(oid)}, sort=[("generatedAt", -1)]
            )
    else:
        raise AppError(400, "reportId or inspectionId is required")

    if not insp:
        raise AppError(404, "Digital inspection not found")

    vid_oid = to_object_id(insp.get("vehicleId"))
    vehicle = await db["vehicles"].find_one({"_id": vid_oid}) if vid_oid else None
    if not vehicle:
        raise AppError(404, "Linked vehicle not found")

    can_access = bool(
        (user and (user["role"] in ("admin", "garage") or vehicle.get("ownerId") == user["id"]))
        or (vehicle.get("publicPassportEnabled") and insp.get("status") == "submitted")
    )
    if not can_access:
        raise AppError(403, "Forbidden")

    include_pii = bool(user and (user["role"] == "admin" or vehicle.get("ownerId") == user["id"]))
    history = await compile_vehicle_history(
        db, vehicle, include_owner_pii=include_pii, exclude_inspection_id=str(insp["_id"])
    )
    pdf_bytes = generate_inspection_pdf_bytes(
        inspection=insp, vehicle=vehicle, history=history, report_meta=report_meta
    )
    filename = f"MotoSheba-Inspection-{(report_meta or {}).get('reportId') or insp.get('referenceCode', 'report')}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/api/digital-inspections/{id}")
async def get_digital_inspection(
    id: str,
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    oid = to_object_id(id)
    if oid is None:
        raise AppError(400, "Invalid inspection ID")
    insp = await db["digitalInspections"].find_one({"_id": oid})
    if not insp:
        raise AppError(404, "Digital inspection not found")

    vid_oid = to_object_id(insp.get("vehicleId"))
    vehicle = await db["vehicles"].find_one({"_id": vid_oid}) if vid_oid else None
    if not vehicle:
        raise AppError(404, "Linked vehicle not found")

    can_access = bool(
        (user and (user["role"] in ("admin", "garage") or vehicle.get("ownerId") == user["id"]))
        or (vehicle.get("publicPassportEnabled") and insp.get("status") == "submitted")
    )
    if not can_access:
        raise AppError(403, "Forbidden")

    include_pii = bool(user and (user["role"] == "admin" or vehicle.get("ownerId") == user["id"]))
    history = await compile_vehicle_history(
        db, vehicle, include_owner_pii=include_pii, exclude_inspection_id=str(oid)
    )
    reports = (
        await db["inspectionReports"]
        .find({"inspectionId": str(oid)})
        .sort("generatedAt", -1)
        .limit(10)
        .to_list(length=10)
    )
    return serialize_doc({"inspection": insp, "vehicle": vehicle, "history": history, "reports": reports})


@router.patch("/api/digital-inspections/{id}")
async def update_digital_inspection(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    oid = to_object_id(id)
    if oid is None:
        raise AppError(400, "Invalid inspection ID")
    insp = await db["digitalInspections"].find_one({"_id": oid})
    if not insp:
        raise AppError(404, "Digital inspection not found")
    if insp.get("status") == "submitted":
        raise AppError(400, "Submitted inspections are locked and cannot be modified")
    if user["role"] != "admin" and insp.get("inspectorId") != user["id"]:
        raise AppError(403, "Only the assigned inspector or admin can edit this draft")

    now = utc_now()
    responses = merge_responses(insp.get("responses"), body.get("responses"))
    summary = compute_inspection_summary(responses)
    updates: dict[str, Any] = {
        "responses": responses,
        "summary": summary,
        "updatedAt": now,
    }
    if "mileageKm" in body:
        km = int(clamp_number(body["mileageKm"], 0, 2_000_000, insp.get("mileageKm", 0)))
        updates["mileageKm"] = km
        vid_oid = to_object_id(insp.get("vehicleId"))
        if vid_oid:
            await db["vehicles"].update_one({"_id": vid_oid, "mileageKm": {"$lt": km}}, {"$set": {"mileageKm": km, "updatedAt": now}})
    if "notes" in body:
        updates["notes"] = sanitize(body["notes"], 1500)
    if "inspectionDate" in body:
        updates["inspectionDate"] = sanitize(body["inspectionDate"], 30)
    if "vehicleImageUrl" in body:
        updates["vehicleImageUrl"] = validate_image_ref(body["vehicleImageUrl"])
    if isinstance(body.get("supportingImages"), list):
        updates["supportingImages"] = [
            validate_image_ref(img) for img in body["supportingImages"][:10] if validate_image_ref(img)
        ]
    if body.get("submit") or body.get("status") == "submitted":
        updates["status"] = "submitted"
        updates["submittedAt"] = now

    await db["digitalInspections"].update_one({"_id": oid}, {"$set": updates})
    updated = await db["digitalInspections"].find_one({"_id": oid})
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="digital_inspection.update",
        target_id=str(oid),
        target_type="digitalInspection",
        details={"status": (updated or {}).get("status")},
    )
    return serialize_doc({"ok": True, "item": updated})
