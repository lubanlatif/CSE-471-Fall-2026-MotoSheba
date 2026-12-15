from __future__ import annotations

import secrets
from typing import Any

from fastapi import APIRouter, Body, Depends
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import require_auth, require_roles
from app.core.exceptions import AppError
from app.core.security import write_audit_log
from app.core.serializers import serialize_doc, to_object_id, utc_now
from app.modules.ai.document_parser import DocumentInputError, extract_scanned_document, parse_vehicle_document
from app.utils.validation import sanitize

router = APIRouter(prefix="/api/ai", tags=["AI & Document Review"])


@router.post("/extract", status_code=201)
async def ai_extract(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    now = utc_now()
    if "documentType" in body or "ocrText" in body:
        try:
            parsed = extract_scanned_document(body)
        except DocumentInputError as exc:
            raise AppError(exc.status_code, exc.message) from exc
        doc_id = sanitize(body.get("documentId"), 80) or f"DOC-{secrets.token_hex(4).upper()}"
        record = {
            "documentId": doc_id,
            "ownerId": user["id"],
            "targetType": "document",
            "documentType": parsed["documentType"],
            "source": parsed["source"],
            "extracted": parsed["extracted"],
            "flags": parsed["flags"],
            "reviewStatus": "pending",
            "createdAt": now,
            "updatedAt": now,
        }
    else:
        raw_text = str(body.get("documentText") or "").strip()
        if not raw_text:
            raise AppError(400, "documentText or ocrText is required")
        parsed = parse_vehicle_document("registration_certificate", raw_text)
        doc_id = sanitize(body.get("documentId"), 80) or f"DOC-{secrets.token_hex(4).upper()}"
        record = {
            "documentId": doc_id,
            "ownerId": user["id"],
            "targetType": "document",
            "documentType": "pasted_text",
            "source": "manual_paste",
            "extracted": parsed["extracted"],
            "flags": parsed["flags"],
            "reviewStatus": "pending",
            "createdAt": now,
            "updatedAt": now,
        }

    ins = await db["aiFlags"].insert_one(record)
    record["_id"] = ins.inserted_id
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="ai.extract",
        target_id=str(ins.inserted_id),
        target_type="aiFlag",
        details={"flagsCount": len(record["flags"])},
    )
    return serialize_doc({"item": record})


@router.post("/check", status_code=201)
async def ai_cross_check(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    app_name = sanitize(body.get("applicationName"), 120)
    doc_name = sanitize(body.get("documentName"), 120)
    app_chassis = sanitize(body.get("applicationChassis"), 80).upper()
    doc_chassis = sanitize(body.get("documentChassis"), 80).upper()
    app_amt = float(body.get("applicationAmount") or 0)
    doc_amt = float(body.get("documentAmount") or 0)

    flags: list[dict[str, Any]] = []
    if app_name and doc_name and app_name.lower() != doc_name.lower():
        flags.append(
            {
                "code": "NAME_MISMATCH",
                "severity": "high",
                "label": "For human review",
                "message": f"Applicant name '{app_name}' does not match document name '{doc_name}'.",
            }
        )
    if app_chassis and doc_chassis and app_chassis != doc_chassis:
        flags.append(
            {
                "code": "CHASSIS_MISMATCH",
                "severity": "high",
                "label": "For human review",
                "message": f"Application chassis '{app_chassis}' differs from document chassis '{doc_chassis}'.",
            }
        )
    if app_amt > 0 and doc_amt > 0 and abs(app_amt - doc_amt) / max(1.0, doc_amt) > 0.15:
        flags.append(
            {
                "code": "AMOUNT_DISCREPANCY",
                "severity": "medium",
                "label": "For human review",
                "message": f"Declared amount ({app_amt:,.0f}) deviates >15% from document amount ({doc_amt:,.0f}).",
            }
        )

    check_chassis = doc_chassis or app_chassis
    if check_chassis:
        dup_count = await db["listings"].count_documents({"chassisNo": check_chassis, "status": {"$ne": "rejected"}})
        if dup_count > 1:
            flags.append(
                {
                    "code": "DUPLICATE_CHASSIS_LISTING",
                    "severity": "high",
                    "label": "For human review",
                    "message": f"Chassis {check_chassis} appears in {dup_count} active marketplace listings.",
                }
            )

    now = utc_now()
    record = {
        "documentId": sanitize(body.get("documentId"), 80) or f"CHK-{secrets.token_hex(4).upper()}",
        "ownerId": user["id"],
        "targetType": "cross_check",
        "extracted": {
            "applicationName": app_name,
            "documentName": doc_name,
            "applicationChassis": app_chassis,
            "documentChassis": doc_chassis,
            "applicationAmount": app_amt,
            "documentAmount": doc_amt,
        },
        "flags": flags,
        "reviewStatus": "pending" if flags else "confirmed",
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["aiFlags"].insert_one(record)
    record["_id"] = ins.inserted_id
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="ai.cross_check",
        target_id=str(ins.inserted_id),
        target_type="aiFlag",
        details={"flagsCount": len(flags)},
    )
    return serialize_doc({"item": record})


@router.get("/flags/{id}")
async def get_ai_flags(
    id: str,
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    if id == "all":
        filt = {} if user["role"] == "admin" else {"ownerId": user["id"]}
        items = await db["aiFlags"].find(filt).sort("createdAt", -1).limit(100).to_list(length=100)
        return serialize_doc({"items": items})

    oid = to_object_id(id)
    if oid is None:
        raise AppError(400, "Invalid AI flag ID")
    item = await db["aiFlags"].find_one({"_id": oid})
    if not item:
        raise AppError(404, "AI flag record not found")
    if user["role"] != "admin" and item.get("ownerId") != user["id"]:
        raise AppError(403, "Forbidden")
    return serialize_doc({"item": item})


@router.patch("/flags/{id}")
async def review_ai_flag(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    admin_user: dict[str, Any] = Depends(require_roles(["admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    oid = to_object_id(id)
    review_status = sanitize(body.get("reviewStatus"), 30)
    if oid is None or review_status not in ("confirmed", "dismissed", "pending"):
        raise AppError(400, "Valid flag id and reviewStatus (confirmed|dismissed|pending) are required")

    now = utc_now()
    res = await db["aiFlags"].update_one(
        {"_id": oid},
        {
            "$set": {
                "reviewStatus": review_status,
                "reviewedBy": admin_user["id"],
                "reviewNote": sanitize(body.get("note"), 400),
                "reviewedAt": now,
                "updatedAt": now,
            }
        },
    )
    if res.matched_count == 0:
        raise AppError(404, "AI flag not found")
    item = await db["aiFlags"].find_one({"_id": oid})
    await write_audit_log(
        db,
        actor_id=admin_user["id"],
        actor_role=admin_user["role"],
        action="ai.flag_review",
        target_id=str(oid),
        target_type="aiFlag",
        details={"reviewStatus": review_status},
    )
    return serialize_doc({"item": item})
