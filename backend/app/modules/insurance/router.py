from __future__ import annotations

import math
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Body, Depends, Query
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import get_optional_user, require_auth
from app.core.exceptions import AppError
from app.core.security import write_audit_log
from app.core.serializers import serialize_doc, to_object_id, utc_now
from app.modules.notifications.service import dispatch_notification
from app.utils.file_validation import validate_attachment, validate_attachment_list
from app.utils.validation import calculate_insurance_quote, clamp_number, sanitize

router = APIRouter(tags=["Insurance & Claims"])

CLAIM_STAGES = [
    "Submitted",
    "Under Review",
    "Surveyor Assigned",
    "Documents Requested",
    "Approved",
    "Settled",
    "Rejected",
]

DEFAULT_POLICY_CATALOG = [
    {
        "code": "COMP-SHIELD",
        "name": "Comprehensive Motor Shield",
        "provider": "Green Delta Insurance (Partner)",
        "coverageType": "comprehensive",
        "baseRatePct": 2.1,
        "deductibleBdt": 5000,
        "highlights": ["Own damage + theft + fire", "Third-party liability", "Flood & cyclone cover"],
    },
    {
        "code": "ZERO-DEP",
        "name": "Zero-Depreciation Executive Plan",
        "provider": "Reliance Insurance BD (Partner)",
        "coverageType": "zero-dep",
        "baseRatePct": 2.65,
        "deductibleBdt": 2500,
        "highlights": ["100% parts replacement without depreciation", "Cashless certified garage repair", "24/7 towing"],
    },
    {
        "code": "THIRD-PARTY",
        "name": "BRTA Statutory Third-Party",
        "provider": "Sadharan Bima / Partner",
        "coverageType": "third-party",
        "baseRatePct": 0.45,
        "deductibleBdt": 0,
        "highlights": ["Mandatory BRTA legal liability", "Instant digital certificate"],
    },
]


@router.get("/api/insurance/compare")
async def compare_insurers(db: AsyncDatabase = Depends(get_db)) -> dict[str, Any]:
    items = await db["providers"].find({"type": "insurer"}).sort("name", 1).to_list(length=50)
    return serialize_doc({"items": items})


@router.post("/api/insurance/quote")
async def quick_insurance_quote(
    body: dict[str, Any] = Body(default_factory=dict),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    quote = calculate_insurance_quote(
        vehicle_value=body.get("vehicleValue"),
        vehicle_year=body.get("vehicleYear", 2022),
        coverage_type=sanitize(body.get("coverageType"), 30) or "comprehensive",
        engine_cc=body.get("engineCc", 1500),
        claim_free_years=body.get("claimFreeYears", 0),
    )
    insurers = await db["providers"].find({"type": "insurer"}).sort("name", 1).to_list(length=20)
    offers = []
    for idx, ins in enumerate(insurers):
        mult = 1.0 + (idx * 0.04)
        offers.append(
            {
                "providerId": str(ins["_id"]),
                "providerName": ins.get("name"),
                "isSimulated": bool(ins.get("isSimulated", True)),
                "estimatedAnnualPremium": round(quote["totalAnnualPremium"] * mult),
                "coverageType": quote["coverageType"],
            }
        )
    return serialize_doc({"quote": quote, "offers": offers})


@router.get("/api/insurance/quotes")
async def list_insurance_quotes(
    page: int = Query(default=1),
    limit: int = Query(default=20),
    status: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {} if user["role"] in ("admin", "provider") else {"customerId": user["id"]}
    if status:
        filt["status"] = sanitize(status, 30)
    page_num = int(clamp_number(page, 1, 500, 1))
    limit_num = int(clamp_number(limit, 1, 100, 20))
    total = await db["insuranceQuotes"].count_documents(filt)
    items = (
        await db["insuranceQuotes"]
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


@router.post("/api/insurance/quotes", status_code=201)
async def create_insurance_quote_request(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    vid = to_object_id(body.get("vehicleId"))
    vehicle = await db["vehicles"].find_one({"_id": vid}) if vid else None
    vehicle_label = sanitize(body.get("vehicleLabel"), 160) or (
        f"{vehicle.get('year', '')} {vehicle.get('make', '')} {vehicle.get('model', '')}".strip()
        if vehicle
        else "Registered Vehicle"
    )
    reg_no = sanitize(body.get("registrationNumber"), 60) or (vehicle.get("registrationNumber", "") if vehicle else "")

    calc = calculate_insurance_quote(
        vehicle_value=body.get("vehicleValue", 2_500_000),
        vehicle_year=body.get("vehicleYear", vehicle.get("year", 2021) if vehicle else 2021),
        coverage_type=sanitize(body.get("coverageType"), 30) or "comprehensive",
        engine_cc=body.get("engineCc", 1500),
        claim_free_years=body.get("claimFreeYears", 0),
    )
    now = utc_now()
    baseline_offer = {
        "quotationId": f"QT-{secrets.token_hex(3).upper()}",
        "providerName": "MotoSheba Baseline Underwriter",
        "coverageType": calc["coverageType"],
        "annualPremiumBdt": calc["totalAnnualPremium"],
        "deductibleBdt": 5000 if calc["coverageType"] == "comprehensive" else 2500,
        "notes": "Auto-generated baseline offer",
        "issuedAt": now,
    }
    doc = {
        "quoteRef": f"INQ-{now.year}-{secrets.token_hex(3).upper()}",
        "customerId": user["id"],
        "customerName": user.get("name", ""),
        "customerEmail": user.get("email", ""),
        "customerPhone": sanitize(body.get("phone"), 30) or user.get("phone", ""),
        "vehicleId": str(vehicle["_id"]) if vehicle else None,
        "vehicleLabel": vehicle_label,
        "registrationNumber": reg_no,
        "vehicleValue": calc["vehicleValue"],
        "vehicleYear": calc["vehicleYear"],
        "coverageType": calc["coverageType"],
        "engineCc": calc["engineCc"],
        "claimFreeYears": int(clamp_number(body.get("claimFreeYears", 0), 0, 5, 0)),
        "quotations": [baseline_offer],
        "acceptedQuotationId": None,
        "issuedPolicyNumber": None,
        "status": "quoted",
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["insuranceQuotes"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="insurance.quote_create",
        target_id=str(ins.inserted_id),
        target_type="insuranceQuote",
    )
    return serialize_doc({"item": doc})


@router.patch("/api/insurance/quotes")
async def update_insurance_quote(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    qid = to_object_id(body.get("id") or body.get("quoteId"))
    action = sanitize(body.get("action"), 30)
    if qid is None:
        raise AppError(400, "Valid quote id is required")
    quote_doc = await db["insuranceQuotes"].find_one({"_id": qid})
    if not quote_doc:
        raise AppError(404, "Insurance quote request not found")

    now = utc_now()
    if action == "add_quotation":
        if user["role"] not in ("admin", "provider"):
            raise AppError(403, "Only insurance partner or admin can add quotations")
        offer = {
            "quotationId": f"QT-{secrets.token_hex(3).upper()}",
            "providerId": user["id"],
            "providerName": sanitize(body.get("providerName"), 120) or user.get("name", "Partner Insurer"),
            "coverageType": sanitize(body.get("coverageType"), 30) or quote_doc.get("coverageType", "comprehensive"),
            "annualPremiumBdt": round(clamp_number(body.get("annualPremiumBdt"), 1000, 10_000_000, 25000)),
            "deductibleBdt": round(clamp_number(body.get("deductibleBdt"), 0, 500_000, 5000)),
            "notes": sanitize(body.get("notes"), 400),
            "issuedAt": now,
        }
        await db["insuranceQuotes"].update_one(
            {"_id": qid},
            {"$push": {"quotations": offer}, "$set": {"status": "quoted", "updatedAt": now}},
        )
        updated = await db["insuranceQuotes"].find_one({"_id": qid})
        return serialize_doc({"item": updated})

    if action == "accept_quotation":
        if quote_doc.get("customerId") != user["id"] and user["role"] != "admin":
            raise AppError(403, "Forbidden")
        target_qt_id = sanitize(body.get("quotationId"), 40)
        quotations = quote_doc.get("quotations") or []
        chosen = next((q for q in quotations if q.get("quotationId") == target_qt_id), quotations[-1] if quotations else None)
        if not chosen:
            raise AppError(400, "No quotation available to accept")

        policy_no = f"POL-{now.year}-{secrets.token_hex(3).upper()}"
        renewal_date = (now + timedelta(days=365)).strftime("%Y-%m-%d")
        policy_doc = {
            "policyNumber": policy_no,
            "holderId": quote_doc["customerId"],
            "holderName": quote_doc.get("customerName", ""),
            "holderPhone": quote_doc.get("customerPhone", ""),
            "holderEmail": quote_doc.get("customerEmail", ""),
            "vehicleId": quote_doc.get("vehicleId"),
            "vehicleLabel": quote_doc.get("vehicleLabel", ""),
            "registrationNumber": quote_doc.get("registrationNumber", ""),
            "providerName": chosen.get("providerName", "MotoSheba Partner"),
            "coverageType": chosen.get("coverageType", "comprehensive"),
            "annualPremiumBdt": chosen.get("annualPremiumBdt", 0),
            "deductibleBdt": chosen.get("deductibleBdt", 5000),
            "startDate": now.strftime("%Y-%m-%d"),
            "renewalDate": renewal_date,
            "status": "active",
            "createdAt": now,
            "updatedAt": now,
        }
        p_ins = await db["userInsurancePolicies"].insert_one(policy_doc)
        policy_doc["_id"] = p_ins.inserted_id

        await db["insuranceQuotes"].update_one(
            {"_id": qid},
            {
                "$set": {
                    "status": "policy_issued",
                    "acceptedQuotationId": chosen.get("quotationId"),
                    "issuedPolicyNumber": policy_no,
                    "updatedAt": now,
                }
            },
        )
        updated = await db["insuranceQuotes"].find_one({"_id": qid})
        await write_audit_log(
            db,
            actor_id=user["id"],
            actor_role=user["role"],
            action="insurance.policy_issue",
            target_id=policy_no,
            target_type="userInsurancePolicy",
        )
        return serialize_doc({"item": updated, "policy": policy_doc})

    raise AppError(400, "Unsupported action (expected 'add_quotation' or 'accept_quotation')")


@router.get("/api/insurance/policies")
async def list_insurance_policies(
    all_items: str | None = Query(default=None, alias="all"),
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    user_policies: list[dict[str, Any]] = []
    if user:
        filt = {} if (all_items == "true" and user["role"] in ("admin", "provider")) else {"holderId": user["id"]}
        user_policies = (
            await db["userInsurancePolicies"]
            .find(filt)
            .sort("renewalDate", 1)
            .limit(50)
            .to_list(length=50)
        )
    return serialize_doc({"catalog": DEFAULT_POLICY_CATALOG, "userPolicies": user_policies})


@router.post("/api/insurance/policies")
async def scan_insurance_renewals(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    scan_all = bool(body.get("scanAll")) and user["role"] in ("admin", "provider")
    filt: dict[str, Any] = {"status": "active"}
    if not scan_all:
        filt["holderId"] = user["id"]

    policies = await db["userInsurancePolicies"].find(filt).to_list(length=200)
    now = utc_now()
    notified: list[dict[str, Any]] = []

    for pol in policies:
        r_str = pol.get("renewalDate")
        if not r_str:
            continue
        try:
            r_dt = datetime.strptime(str(r_str)[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        days_left = (r_dt - now).days
        if 0 <= days_left <= 30:
            await dispatch_notification(
                db,
                event_key="insurance.renewal_reminder",
                event_id=f"{pol['policyNumber']}:{now.strftime('%Y-%m-%d')}",
                user_id=pol.get("holderId"),
                phone=pol.get("holderPhone"),
                email=pol.get("holderEmail"),
                data={
                    "customerName": pol.get("holderName", "Policyholder"),
                    "policyNumber": pol["policyNumber"],
                    "vehicleLabel": pol.get("vehicleLabel", "Vehicle"),
                    "renewalDate": str(r_str)[:10],
                    "daysLeft": days_left,
                },
            )
            notified.append({"policyNumber": pol["policyNumber"], "daysLeft": days_left})

    return {"ok": True, "scanned": len(policies), "notifiedCount": len(notified), "notified": notified}


@router.get("/api/insurance/claims")
async def list_insurance_claims(
    page: int = Query(default=1),
    limit: int = Query(default=20),
    status: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {} if user["role"] in ("admin", "provider") else {"customerId": user["id"]}
    if status:
        filt["status"] = sanitize(status, 40)
    page_num = int(clamp_number(page, 1, 500, 1))
    limit_num = int(clamp_number(limit, 1, 100, 20))
    total = await db["insuranceClaims"].count_documents(filt)
    items = (
        await db["insuranceClaims"]
        .find(filt)
        .sort("createdAt", -1)
        .skip((page_num - 1) * limit_num)
        .limit(limit_num)
        .to_list(length=limit_num)
    )
    return serialize_doc(
        {
            "stages": CLAIM_STAGES,
            "items": items,
            "pagination": {
                "page": page_num,
                "limit": limit_num,
                "total": total,
                "pages": max(1, math.ceil(total / limit_num)),
            },
        }
    )


@router.post("/api/insurance/claims", status_code=201)
async def create_insurance_claim(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    desc = sanitize(body.get("incidentDescription"), 1500)
    if not desc:
        raise AppError(400, "incidentDescription is required")

    val_docs = validate_attachment_list(body.get("documents"))
    if not val_docs["ok"]:
        raise AppError(400, val_docs["error"])

    now = utc_now()
    claim_no = f"CLM-{now.year}-{secrets.token_hex(3).upper()}"
    doc = {
        "claimNumber": claim_no,
        "customerId": user["id"],
        "customerName": user.get("name", ""),
        "customerEmail": user.get("email", ""),
        "customerPhone": sanitize(body.get("phone"), 30) or user.get("phone", ""),
        "vehicleId": sanitize(body.get("vehicleId"), 60) or None,
        "vehicleLabel": sanitize(body.get("vehicleLabel"), 160),
        "policyNumber": sanitize(body.get("policyNumber"), 60),
        "providerName": sanitize(body.get("providerName"), 120) or "MotoSheba Insurance Partner",
        "incidentType": sanitize(body.get("incidentType"), 60) or "Collision",
        "incidentDate": sanitize(body.get("incidentDate"), 30) or now.strftime("%Y-%m-%d"),
        "incidentLocation": sanitize(body.get("incidentLocation"), 200),
        "incidentDescription": desc,
        "policeGdNumber": sanitize(body.get("policeGdNumber"), 60),
        "estimatedDamageBdt": round(clamp_number(body.get("estimatedDamageBdt"), 0, 50_000_000, 0)),
        "approvedSettlementBdt": None,
        "assignedGarageId": None,
        "assignedGarageName": None,
        "documents": val_docs["documents"],
        "status": "Submitted",
        "timeline": [{"status": "Submitted", "note": "FNOL claim submitted", "by": user["id"], "at": now}],
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["insuranceClaims"].insert_one(doc)
    doc["_id"] = ins.inserted_id

    await dispatch_notification(
        db,
        event_key="insurance.claim_status_changed",
        event_id=f"{claim_no}:Submitted",
        user_id=user["id"],
        phone=doc["customerPhone"],
        email=doc["customerEmail"],
        data={
            "customerName": doc["customerName"],
            "claimNumber": claim_no,
            "status": "Submitted",
            "note": "Your First Notice of Loss (FNOL) has been registered.",
        },
    )
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="insurance.claim_create",
        target_id=claim_no,
        target_type="insuranceClaim",
    )
    return serialize_doc({"item": doc})


@router.patch("/api/insurance/claims")
async def update_insurance_claim(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    cid = to_object_id(body.get("id") or body.get("claimId"))
    action = sanitize(body.get("action"), 30)
    if cid is None:
        raise AppError(400, "Valid claim id is required")
    claim = await db["insuranceClaims"].find_one({"_id": cid})
    if not claim:
        raise AppError(404, "Insurance claim not found")

    now = utc_now()
    if action == "upload_document":
        if claim.get("customerId") != user["id"] and user["role"] not in ("admin", "provider"):
            raise AppError(403, "Forbidden")
        val = validate_attachment(body.get("document"))
        if not val["ok"]:
            raise AppError(400, val["error"])
        await db["insuranceClaims"].update_one(
            {"_id": cid}, {"$push": {"documents": val["document"]}, "$set": {"updatedAt": now}}
        )
    elif action == "update_status":
        if user["role"] not in ("admin", "provider"):
            raise AppError(403, "Only insurance partner or admin can update claim status")
        new_status = sanitize(body.get("status"), 40)
        if new_status not in CLAIM_STAGES:
            raise AppError(400, f"Invalid claim stage. Allowed: {', '.join(CLAIM_STAGES)}")
        remarks = sanitize(body.get("remarks") or body.get("note"), 500) or f"Status moved to {new_status}"
        updates: dict[str, Any] = {"status": new_status, "updatedAt": now}
        if body.get("approvedSettlementBdt") is not None:
            updates["approvedSettlementBdt"] = round(clamp_number(body["approvedSettlementBdt"], 0, 50_000_000, 0))
        if body.get("assignedGarageId"):
            updates["assignedGarageId"] = sanitize(body["assignedGarageId"], 60)
            updates["assignedGarageName"] = sanitize(body.get("assignedGarageName"), 120)
        await db["insuranceClaims"].update_one(
            {"_id": cid},
            {
                "$set": updates,
                "$push": {"timeline": {"status": new_status, "note": remarks, "by": user["id"], "at": now}},
            },
        )
        await dispatch_notification(
            db,
            event_key="insurance.claim_status_changed",
            event_id=f"{claim.get('claimNumber')}:{new_status}:{int(now.timestamp())}",
            user_id=claim.get("customerId"),
            phone=claim.get("customerPhone"),
            email=claim.get("customerEmail"),
            data={
                "customerName": claim.get("customerName", "Policyholder"),
                "claimNumber": claim.get("claimNumber"),
                "status": new_status,
                "note": remarks,
            },
        )
    else:
        raise AppError(400, "Unsupported action")

    updated = await db["insuranceClaims"].find_one({"_id": cid})
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action=f"insurance.claim_{action}",
        target_id=str(cid),
        target_type="insuranceClaim",
    )
    return serialize_doc({"item": updated})


@router.get("/api/claims")
async def list_legacy_claims(
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {"type": "claim"}
    if user["role"] not in ("admin", "provider"):
        filt["applicantId"] = user["id"]
    items = await db["applications"].find(filt).sort("createdAt", -1).limit(100).to_list(length=100)
    return serialize_doc({"items": items})


@router.post("/api/claims", status_code=201)
async def create_legacy_claim(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    now = utc_now()
    doc = {
        "type": "claim",
        "applicantId": user["id"],
        "applicantName": user.get("name", ""),
        "providerName": sanitize(body.get("providerName"), 120) or "Insurance Partner",
        "policyNumber": sanitize(body.get("policyNumber"), 60),
        "incidentDate": sanitize(body.get("incidentDate"), 30),
        "incidentType": sanitize(body.get("incidentType"), 60) or "Accident",
        "estimatedCost": round(clamp_number(body.get("estimatedCost"), 0, 50_000_000, 0)),
        "notes": sanitize(body.get("notes"), 1000),
        "hasPhotos": bool(body.get("hasPhotos")),
        "hasGd": bool(body.get("hasGd")),
        "status": "submitted",
        "statusHistory": [{"status": "submitted", "note": "Claim packet submitted", "at": now}],
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["applications"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="claim.create",
        target_id=str(ins.inserted_id),
        target_type="application",
    )
    return serialize_doc({"item": doc})
