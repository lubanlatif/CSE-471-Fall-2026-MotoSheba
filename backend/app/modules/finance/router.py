from __future__ import annotations

import math
import secrets
from typing import Any

from fastapi import APIRouter, Body, Depends, Query
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import get_optional_user, require_auth, require_roles
from app.core.exceptions import AppError
from app.core.security import write_audit_log
from app.core.serializers import format_iso, serialize_doc, to_object_id, utc_now
from app.integrations.provider_adapter import get_provider_adapter
from app.modules.finance.matcher_engine import (
    SAMPLE_FINANCING_PRODUCTS,
    SAMPLE_INSURANCE_POLICIES,
    evaluate_financing_product,
    evaluate_insurance_policy,
    normalize_financial_profile,
)
from app.modules.notifications.service import dispatch_notification
from app.utils.file_validation import validate_attachment, validate_attachment_list
from app.utils.validation import calculate_loan, clamp_number, sanitize

router = APIRouter(tags=["Finance, Matcher, Garage Financing & Vehicle Loans"])

GARAGE_FINANCING_STATUSES = [
    "Draft",
    "Submitted",
    "Under Review",
    "Documents Requested",
    "Approved",
    "Disbursed",
    "Rejected",
]

VEHICLE_LOAN_STATUSES = [
    "Draft",
    "Submitted",
    "Ownership Verification",
    "Underwriting",
    "Approved",
    "Disbursed",
    "Rejected",
]


async def _ensure_matcher_seeds(db: AsyncDatabase) -> None:
    if await db["financingProducts"].count_documents({}) == 0:
        now = utc_now()
        for p in SAMPLE_FINANCING_PRODUCTS:
            await db["financingProducts"].update_one(
                {"code": p["code"]}, {"$setOnInsert": {**p, "createdAt": now, "updatedAt": now}}, upsert=True
            )
    if await db["insurancePolicies"].count_documents({}) == 0:
        now = utc_now()
        for pol in SAMPLE_INSURANCE_POLICIES:
            await db["insurancePolicies"].update_one(
                {"code": pol["code"]}, {"$setOnInsert": {**pol, "createdAt": now, "updatedAt": now}}, upsert=True
            )


# ===================== MATCHER =====================


@router.post("/api/matcher/evaluate")
async def evaluate_matches(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    await _ensure_matcher_seeds(db)
    mode = sanitize(body.get("mode"), 20) or "both"
    vehicle = dict(body.get("vehicle") or {})

    if body.get("listingId"):
        lid = to_object_id(body["listingId"])
        if lid:
            lst = await db["listings"].find_one({"_id": lid})
            if lst:
                vehicle.setdefault("price", lst.get("price", 2_000_000))
                vehicle.setdefault("year", lst.get("year", 2021))
                vehicle.setdefault("category", str(lst.get("bodyType", "sedan")).lower())
                vehicle.setdefault("condition", str(lst.get("condition", "reconditioned")).lower())
                vehicle.setdefault("label", lst.get("title", ""))
    elif body.get("vehicleId"):
        vid = to_object_id(body["vehicleId"])
        if vid:
            veh = await db["vehicles"].find_one({"_id": vid})
            if veh:
                if not veh.get("publicPassportEnabled") and (not user or (veh.get("ownerId") != user["id"] and user["role"] != "admin")):
                    raise AppError(403, "Forbidden for private vehicle")
                vehicle.setdefault("year", veh.get("year", 2021))
                vehicle.setdefault("label", f"{veh.get('year', '')} {veh.get('make', '')} {veh.get('model', '')}".strip())

    saved_profile = await db["financialProfiles"].find_one({"userId": user["id"]}) if user else None
    raw_profile = {**(saved_profile or {}), **(body.get("profile") or {})}
    profile = normalize_financial_profile(raw_profile)

    financing_results = None
    insurance_results = None

    if mode in ("financing", "both"):
        prods = await db["financingProducts"].find({"active": {"$ne": False}}).to_list(length=50)
        scored = [evaluate_financing_product(p, vehicle, profile) for p in prods]
        rank_order = {"Eligible": 0, "Potentially Eligible": 1, "Not Eligible": 2}
        scored.sort(key=lambda x: (rank_order.get(x["status"], 3), -x["score"], x["interestRatePct"]))
        financing_results = scored

    if mode in ("insurance", "both"):
        pols = await db["insurancePolicies"].find({"active": {"$ne": False}}).to_list(length=50)
        prefs = body.get("insurancePreferences") or {}
        scored_ins = [evaluate_insurance_policy(p, vehicle, prefs) for p in pols]
        rank_order = {"Eligible": 0, "Potentially Eligible": 1, "Not Eligible": 2}
        scored_ins.sort(key=lambda x: (rank_order.get(x["status"], 3), -x["score"], x["premium"]["estimatedAnnualPremium"]))
        insurance_results = scored_ins

    now = utc_now()
    history_id = None
    if user and body.get("saveHistory", True) is not False:
        h_doc = {
            "userId": user["id"],
            "vehicleRefId": sanitize(body.get("listingId") or body.get("vehicleId"), 60) or None,
            "mode": mode,
            "vehicle": vehicle,
            "profile": profile,
            "financing": financing_results,
            "insurance": insurance_results,
            "createdAt": now,
        }
        ins = await db["matchingResults"].insert_one(h_doc)
        history_id = str(ins.inserted_id)
        await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action="matcher.evaluate", target_id=history_id, target_type="matchingResult")

    return serialize_doc(
        {
            "evaluatedAt": format_iso(now),
            "historyId": history_id,
            "vehicle": vehicle,
            "financing": financing_results,
            "insurance": insurance_results,
        }
    )


@router.get("/api/matcher/financing-products")
async def list_financing_products(
    includeInactive: str | None = Query(default=None),
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    await _ensure_matcher_seeds(db)
    filt: dict[str, Any] = {}
    if not (includeInactive == "true" and user and user["role"] in ("admin", "provider")):
        filt["active"] = {"$ne": False}
    items = (
        await db["financingProducts"]
        .find(filt)
        .sort([("interestRatePct", 1), ("createdAt", -1)])
        .to_list(length=100)
    )
    return serialize_doc({"items": items})


@router.post("/api/matcher/financing-products", status_code=201)
async def create_financing_product(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["provider", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    inst = sanitize(body.get("institutionName"), 120)
    pname = sanitize(body.get("productName"), 120)
    if not inst or not pname:
        raise AppError(400, "institutionName and productName are required")
    now = utc_now()
    doc = {
        "code": sanitize(body.get("code"), 50).upper() or f"FIN-{secrets.token_hex(3).upper()}",
        "institutionName": inst,
        "productName": pname,
        "minAmount": round(clamp_number(body.get("minAmount", 200_000), 10_000, 100_000_000, 200_000)),
        "maxAmount": round(clamp_number(body.get("maxAmount", 10_000_000), 50_000, 500_000_000, 10_000_000)),
        "minMonthlyIncome": round(clamp_number(body.get("minMonthlyIncome", 40_000), 0, 50_000_000, 40_000)),
        "minDownPaymentPct": clamp_number(body.get("minDownPaymentPct", 20), 0, 80, 20),
        "interestRatePct": clamp_number(body.get("interestRatePct", 11.5), 1, 35, 11.5),
        "processingFeePct": clamp_number(body.get("processingFeePct", 1.0), 0, 10, 1.0),
        "minTenureMonths": int(clamp_number(body.get("minTenureMonths", 12), 6, 120, 12)),
        "maxTenureMonths": int(clamp_number(body.get("maxTenureMonths", 72), 6, 120, 72)),
        "maxDtiPct": clamp_number(body.get("maxDtiPct", 50), 10, 90, 50),
        "maxVehicleAge": int(clamp_number(body.get("maxVehicleAge", 10), 1, 30, 10)),
        "minEmploymentYears": clamp_number(body.get("minEmploymentYears", 1), 0, 20, 1),
        "allowedEmploymentTypes": body.get("allowedEmploymentTypes") or ["salaried", "govt_service", "business_owner", "self_employed"],
        "allowedVehicleCategories": body.get("allowedVehicleCategories") or ["sedan", "suv", "hatchback", "hybrid_ev"],
        "allowedConditions": body.get("allowedConditions") or ["new", "reconditioned", "used"],
        "allowedUsages": body.get("allowedUsages") or ["personal"],
        "active": body.get("active", True) is not False,
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["financingProducts"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action="matcher.financing_product_create", target_id=str(ins.inserted_id), target_type="financingProduct")
    return serialize_doc({"item": doc})


@router.patch("/api/matcher/financing-products")
async def update_financing_product(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["provider", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    pid = to_object_id(body.get("id") or body.get("productId"))
    if pid is None:
        raise AppError(400, "Valid id is required")
    updates: dict[str, Any] = {"updatedAt": utc_now()}
    if "active" in body:
        updates["active"] = bool(body["active"])
    for fld in ("interestRatePct", "minMonthlyIncome", "minDownPaymentPct", "maxVehicleAge"):
        if fld in body:
            updates[fld] = float(body[fld])
    await db["financingProducts"].update_one({"_id": pid}, {"$set": updates})
    item = await db["financingProducts"].find_one({"_id": pid})
    if not item:
        raise AppError(404, "Product not found")
    return serialize_doc({"item": item})


@router.get("/api/matcher/insurance-policies")
async def list_matcher_policies(
    includeInactive: str | None = Query(default=None),
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    await _ensure_matcher_seeds(db)
    filt: dict[str, Any] = {}
    if not (includeInactive == "true" and user and user["role"] in ("admin", "provider")):
        filt["active"] = {"$ne": False}
    items = await db["insurancePolicies"].find(filt).sort("createdAt", -1).to_list(length=100)
    return serialize_doc({"items": items})


@router.post("/api/matcher/insurance-policies", status_code=201)
async def create_matcher_policy(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["provider", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    prov = sanitize(body.get("providerName"), 120)
    pname = sanitize(body.get("policyName"), 120)
    if not prov or not pname:
        raise AppError(400, "providerName and policyName are required")
    now = utc_now()
    doc = {
        "code": sanitize(body.get("code"), 50).upper() or f"INS-{secrets.token_hex(3).upper()}",
        "providerName": prov,
        "policyName": pname,
        "coverageType": sanitize(body.get("coverageType"), 30) or "comprehensive",
        "allowedVehicleCategories": body.get("allowedVehicleCategories") or ["sedan", "suv", "hatchback", "hybrid_ev"],
        "allowedUsages": body.get("allowedUsages") or ["personal"],
        "maxVehicleAge": int(clamp_number(body.get("maxVehicleAge", 15), 1, 30, 15)),
        "deductibleAmount": round(clamp_number(body.get("deductibleAmount", 5000), 0, 500_000, 5000)),
        "premiumRules": body.get("premiumRules") or {"baseRatePct": 2.1, "vatPct": 15, "stampDuty": 500},
        "active": body.get("active", True) is not False,
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["insurancePolicies"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    return serialize_doc({"item": doc})


@router.patch("/api/matcher/insurance-policies")
async def update_matcher_policy(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["provider", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    pid = to_object_id(body.get("id") or body.get("policyId"))
    if pid is None:
        raise AppError(400, "Valid id is required")
    updates: dict[str, Any] = {"updatedAt": utc_now()}
    if "active" in body:
        updates["active"] = bool(body["active"])
    if "deductibleAmount" in body:
        updates["deductibleAmount"] = round(float(body["deductibleAmount"]))
    if "maxVehicleAge" in body:
        updates["maxVehicleAge"] = int(body["maxVehicleAge"])
    await db["insurancePolicies"].update_one({"_id": pid}, {"$set": updates})
    item = await db["insurancePolicies"].find_one({"_id": pid})
    if not item:
        raise AppError(404, "Policy not found")
    return serialize_doc({"item": item})


@router.get("/api/matcher/profile")
async def get_matcher_profile(
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    profile = await db["financialProfiles"].find_one({"userId": user["id"]})
    return serialize_doc({"profile": profile})


@router.post("/api/matcher/profile")
@router.put("/api/matcher/profile")
@router.patch("/api/matcher/profile")
async def save_matcher_profile(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    norm = normalize_financial_profile(body)
    now = utc_now()
    await db["financialProfiles"].update_one(
        {"userId": user["id"]},
        {"$set": {**norm, "userId": user["id"], "updatedAt": now}, "$setOnInsert": {"createdAt": now}},
        upsert=True,
    )
    profile = await db["financialProfiles"].find_one({"userId": user["id"]})
    await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action="matcher.profile_save", target_id=user["id"], target_type="financialProfile")
    return serialize_doc({"ok": True, "profile": profile})


@router.get("/api/matcher/history")
async def list_matcher_history(
    all_items: str | None = Query(default=None, alias="all"),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt = {} if (user["role"] == "admin" and all_items == "true") else {"userId": user["id"]}
    items = await db["matchingResults"].find(filt).sort("createdAt", -1).limit(50).to_list(length=50)
    return serialize_doc({"items": items})


@router.delete("/api/matcher/history")
async def delete_matcher_history(
    id: str = Query(...),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, bool]:
    oid = to_object_id(id)
    if oid is None:
        raise AppError(400, "Valid id is required")
    filt: dict[str, Any] = {"_id": oid}
    if user["role"] != "admin":
        filt["userId"] = user["id"]
    await db["matchingResults"].delete_one(filt)
    return {"ok": True}


# ===================== CALCULATOR, APPLICATIONS & PROVIDERS =====================


@router.post("/api/finance/calculate")
async def calculate_finance_emi(body: dict[str, Any] = Body(default_factory=dict)) -> dict[str, Any]:
    return calculate_loan(
        vehicle_price=body.get("vehiclePrice"),
        down_payment=body.get("downPayment", 0),
        annual_rate_pct=body.get("annualRatePct", 11.5),
        term_months=body.get("termMonths", 60),
        processing_fee_pct=body.get("processingFeePct", 1.0),
    )


@router.get("/api/providers")
async def list_providers(
    type: str | None = Query(default=None),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt = {"type": sanitize(type, 30)} if type else {}
    items = await db["providers"].find(filt).sort("name", 1).to_list(length=100)
    return serialize_doc({"items": items})


@router.get("/api/applications")
async def list_applications(
    type: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {} if user["role"] in ("admin", "provider") else {"applicantId": user["id"]}
    if type:
        filt["type"] = sanitize(type, 30)
    items = await db["applications"].find(filt).sort("createdAt", -1).limit(100).to_list(length=100)
    return serialize_doc({"items": items})


@router.post("/api/applications", status_code=201)
async def create_application(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    app_type = sanitize(body.get("type"), 30) or "finance"
    if app_type not in ("finance", "insurance", "claim", "garage_finance"):
        raise AppError(400, "Invalid application type")

    prov_oid = to_object_id(body.get("providerId"))
    provider_doc = await db["providers"].find_one({"_id": prov_oid}) if prov_oid else None
    adapter = get_provider_adapter(provider_doc)

    now = utc_now()
    doc = {
        "type": app_type,
        "applicantId": user["id"],
        "applicantName": user.get("name", ""),
        "applicantEmail": user.get("email", ""),
        "providerId": str(provider_doc["_id"]) if provider_doc else sanitize(body.get("providerId"), 60) or None,
        "providerName": (provider_doc or {}).get("name") or sanitize(body.get("providerName"), 120) or "MotoSheba Partner",
        "vehicleTitle": sanitize(body.get("vehicleTitle"), 160),
        "chassisNo": sanitize(body.get("chassisNo"), 80),
        "requestedAmount": round(clamp_number(body.get("requestedAmount"), 0, 500_000_000, 0)),
        "downPayment": round(clamp_number(body.get("downPayment"), 0, 500_000_000, 0)),
        "termMonths": int(clamp_number(body.get("termMonths", 60), 6, 120, 60)),
        "monthlyIncome": round(clamp_number(body.get("monthlyIncome"), 0, 100_000_000, 0)),
        "notes": sanitize(body.get("notes"), 1000),
        "checklist": body.get("checklist") if isinstance(body.get("checklist"), (list, dict)) else [],
        "status": "submitted",
        "statusHistory": [{"status": "submitted", "note": "Application submitted", "at": now}],
        "createdAt": now,
        "updatedAt": now,
    }
    submission = await adapter.submit_application(doc)
    doc["externalRef"] = submission["externalRef"]
    doc["isSimulated"] = submission["isSimulated"]
    doc["status"] = submission["status"]
    doc["statusHistory"].append({"status": submission["status"], "note": submission["message"], "at": now})

    ins = await db["applications"].insert_one(doc)
    doc["_id"] = ins.inserted_id
    await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action="application.create", target_id=str(ins.inserted_id), target_type="application")
    return serialize_doc({"item": doc})


@router.patch("/api/applications/{id}/status")
async def update_application_status(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["provider", "admin", "buyer", "seller", "garage"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    aid = to_object_id(id)
    if aid is None:
        raise AppError(400, "Invalid application ID")
    app_doc = await db["applications"].find_one({"_id": aid})
    if not app_doc:
        raise AppError(404, "Application not found")
    if user["role"] not in ("admin", "provider") and app_doc.get("applicantId") != user["id"]:
        raise AppError(403, "Forbidden")

    new_status = sanitize(body.get("status"), 40)
    if new_status not in ("submitted", "under_review", "docs_requested", "conditionally_approved", "declined", "active", "closed"):
        raise AppError(400, "Invalid application status")

    now = utc_now()
    note = sanitize(body.get("note"), 400) or f"Status updated to {new_status}"
    await db["applications"].update_one(
        {"_id": aid},
        {
            "$set": {"status": new_status, "updatedAt": now},
            "$push": {"statusHistory": {"status": new_status, "note": note, "by": user["id"], "at": now}},
        },
    )
    updated = await db["applications"].find_one({"_id": aid})
    await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action="application.status_update", target_id=str(aid), target_type="application", details={"status": new_status})
    return serialize_doc({"item": updated})


@router.get("/api/provider/queue")
async def provider_queue(
    _user: dict[str, Any] = Depends(require_roles(["provider", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    items = await db["applications"].find({}).sort("createdAt", -1).limit(100).to_list(length=100)
    return serialize_doc(
        {
            "isSimulated": True,
            "notice": "Simulated Underwriter Queue — decisions update MotoSheba application records in MongoDB.",
            "items": items,
        }
    )


@router.patch("/api/provider/applications/{id}")
async def provider_update_application(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["provider", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    aid = to_object_id(id)
    new_status = sanitize(body.get("status"), 40)
    if aid is None or new_status not in ("under_review", "docs_requested", "conditionally_approved", "declined", "active", "closed"):
        raise AppError(400, "Valid id and status are required")
    now = utc_now()
    note = sanitize(body.get("note"), 400) or f"Provider updated status to {new_status}"
    res = await db["applications"].update_one(
        {"_id": aid},
        {
            "$set": {"status": new_status, "updatedAt": now},
            "$push": {"statusHistory": {"status": new_status, "note": note, "by": user["id"], "at": now}},
        },
    )
    if res.matched_count == 0:
        raise AppError(404, "Application not found")
    updated = await db["applications"].find_one({"_id": aid})
    await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action="provider.application_update", target_id=str(aid), target_type="application", details={"status": new_status})
    return serialize_doc({"item": updated, "isSimulated": True})


# ===================== GARAGE BUSINESS FINANCING =====================


async def compute_garage_evidence(db: AsyncDatabase, garage_id: str) -> dict[str, Any]:
    gid_str = str(garage_id)
    total_orders = await db["repairOrders"].count_documents({"garageId": gid_str})
    completed_orders = await db["repairOrders"].count_documents({"garageId": gid_str, "status": {"$in": ["Delivered", "Ready for Pickup"]}})
    invoices = await db["invoices"].find({"garageId": gid_str}).to_list(length=500)
    paid_invoices = [i for i in invoices if i.get("paymentStatus") == "paid"]
    verified_revenue = sum(round(float(i.get("grandTotal") or i.get("totalAmount") or 0)) for i in paid_invoices)
    bookings_count = await db["bookings"].count_documents({"garageId": gid_str})
    verified_records = await db["serviceRecords"].count_documents({"garageId": gid_str, "provenanceStatus": "verified"})

    return {
        "totalRepairOrders": total_orders,
        "completedRepairOrders": completed_orders,
        "totalInvoices": len(invoices),
        "paidInvoicesCount": len(paid_invoices),
        "verifiedPlatformRevenueBdt": verified_revenue,
        "legacyBookingsCount": bookings_count,
        "verifiedServiceRecordsCount": verified_records,
        "evidenceSource": "motosheba_platform_ledger",
    }


@router.get("/api/garage-financing/evidence")
async def get_garage_financing_evidence(
    garageId: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_roles(["garage", "provider", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    garage = None
    if garageId:
        oid = to_object_id(garageId)
        if oid:
            garage = await db["garages"].find_one({"_id": oid})
    elif user["role"] == "garage":
        garage = await db["garages"].find_one({"ownerId": user["id"]})

    if not garage:
        raise AppError(404, "Garage not found")
    if user["role"] == "garage" and garage.get("ownerId") != user["id"]:
        raise AppError(403, "Forbidden")

    evidence = await compute_garage_evidence(db, str(garage["_id"]))
    return serialize_doc(
        {
            "garage": {"_id": garage["_id"], "name": garage.get("name"), "verified": bool(garage.get("verified"))},
            "evidence": evidence,
        }
    )


@router.get("/api/garage-financing")
async def list_garage_financing(
    page: int = Query(default=1),
    limit: int = Query(default=20),
    status: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_roles(["garage", "provider", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {} if user["role"] in ("admin", "provider") else {"applicantId": user["id"]}
    if status:
        filt["status"] = sanitize(status, 40)
    page_num = int(clamp_number(page, 1, 500, 1))
    limit_num = int(clamp_number(limit, 1, 100, 20))
    total = await db["garageFinancingApplications"].count_documents(filt)
    items = (
        await db["garageFinancingApplications"]
        .find(filt)
        .sort("createdAt", -1)
        .skip((page_num - 1) * limit_num)
        .limit(limit_num)
        .to_list(length=limit_num)
    )
    return serialize_doc(
        {
            "statuses": GARAGE_FINANCING_STATUSES,
            "items": items,
            "pagination": {"page": page_num, "limit": limit_num, "total": total, "pages": max(1, math.ceil(total / limit_num))},
        }
    )


@router.post("/api/garage-financing", status_code=201)
async def create_garage_financing(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["garage", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    gid_oid = to_object_id(body.get("garageId"))
    garage = await db["garages"].find_one({"_id": gid_oid}) if gid_oid else await db["garages"].find_one({"ownerId": user["id"]})
    if not garage:
        raise AppError(404, "Garage profile not found")
    if user["role"] == "garage" and garage.get("ownerId") != user["id"]:
        raise AppError(403, "Forbidden")

    val_docs = validate_attachment_list(body.get("documents"))
    if not val_docs["ok"]:
        raise AppError(400, val_docs["error"])

    evidence = await compute_garage_evidence(db, str(garage["_id"]))
    now = utc_now()
    ref_code = f"GF-{now.year}-{secrets.token_hex(3).upper()}"
    init_status = "Draft" if body.get("saveAsDraft") else "Submitted"

    doc = {
        "referenceCode": ref_code,
        "garageId": str(garage["_id"]),
        "garageName": garage.get("name", ""),
        "applicantId": user["id"],
        "applicantName": user.get("name", ""),
        "applicantEmail": user.get("email", ""),
        "applicantPhone": user.get("phone", ""),
        "financingType": sanitize(body.get("financingType"), 40) or "equipment_financing",
        "requestedAmount": round(clamp_number(body.get("requestedAmount"), 50_000, 50_000_000, 500_000)),
        "tenureMonths": int(clamp_number(body.get("tenureMonths", 24), 6, 84, 24)),
        "purpose": sanitize(body.get("purpose"), 500),
        "tradeLicenseNo": sanitize(body.get("tradeLicenseNo"), 80),
        "tinNumber": sanitize(body.get("tinNumber"), 60),
        "yearsInOperation": int(clamp_number(body.get("yearsInOperation", 2), 0, 100, 2)),
        "monthlyRevenueDeclaredBdt": round(clamp_number(body.get("monthlyRevenueDeclaredBdt"), 0, 100_000_000, 0)),
        "employeeCount": int(clamp_number(body.get("employeeCount", 5), 1, 1000, 5)),
        "bankAccountTitle": sanitize(body.get("bankAccountTitle"), 140),
        "platformEvidence": evidence,
        "status": init_status,
        "timeline": [{"status": init_status, "note": f"Application created ({init_status})", "by": user["id"], "at": now}],
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["garageFinancingApplications"].insert_one(doc)
    doc["_id"] = ins.inserted_id

    for d in val_docs["documents"]:
        await db["financingDocuments"].insert_one({**d, "applicationId": str(ins.inserted_id), "createdAt": now})

    if init_status == "Submitted":
        await dispatch_notification(
            db,
            event_key="garage_financing.status_changed",
            event_id=f"{ref_code}:Submitted",
            user_id=user["id"],
            phone=user.get("phone"),
            email=user.get("email"),
            data={"applicantName": user.get("name", ""), "referenceCode": ref_code, "status": "Submitted", "note": "Your garage financing application has been received."},
        )

    await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action="garage_financing.create", target_id=str(ins.inserted_id), target_type="garageFinancingApplication")
    return serialize_doc({"item": doc})


@router.get("/api/garage-financing/{id}")
async def get_garage_financing(
    id: str,
    user: dict[str, Any] = Depends(require_roles(["garage", "provider", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    oid = to_object_id(id)
    if oid is None:
        raise AppError(400, "Invalid application ID")
    item = await db["garageFinancingApplications"].find_one({"_id": oid})
    if not item:
        raise AppError(404, "Application not found")
    if user["role"] == "garage" and item.get("applicantId") != user["id"]:
        raise AppError(403, "Forbidden")
    docs = await db["financingDocuments"].find({"applicationId": str(oid)}).sort("createdAt", -1).to_list(length=50)
    return serialize_doc({"item": item, "documents": docs, "statuses": GARAGE_FINANCING_STATUSES})


@router.patch("/api/garage-financing/{id}")
async def update_garage_financing(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["garage", "provider", "admin"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    oid = to_object_id(id)
    if oid is None:
        raise AppError(400, "Invalid application ID")
    item = await db["garageFinancingApplications"].find_one({"_id": oid})
    if not item:
        raise AppError(404, "Application not found")
    if user["role"] == "garage" and item.get("applicantId") != user["id"]:
        raise AppError(403, "Forbidden")

    action = sanitize(body.get("action"), 30)
    now = utc_now()

    if action == "upload_document":
        val = validate_attachment(body.get("document"))
        if not val["ok"]:
            raise AppError(400, val["error"])
        await db["financingDocuments"].insert_one({**val["document"], "applicationId": str(oid), "createdAt": now})
        docs = await db["financingDocuments"].find({"applicationId": str(oid)}).sort("createdAt", -1).to_list(length=50)
        return serialize_doc({"item": item, "documents": docs})

    if action == "verify_document":
        if user["role"] not in ("admin", "provider"):
            raise AppError(403, "Only provider or admin can verify documents")
        doc_oid = to_object_id(body.get("documentId"))
        ver_status = sanitize(body.get("verificationStatus"), 30)
        if doc_oid is None or ver_status not in ("verified", "rejected", "pending_verification"):
            raise AppError(400, "Valid documentId and verificationStatus are required")
        await db["financingDocuments"].update_one(
            {"_id": doc_oid, "applicationId": str(oid)},
            {"$set": {"verificationStatus": ver_status, "verifiedBy": user["id"], "verifiedAt": now, "remarks": sanitize(body.get("remarks"), 300)}},
        )
        docs = await db["financingDocuments"].find({"applicationId": str(oid)}).sort("createdAt", -1).to_list(length=50)
        return serialize_doc({"item": item, "documents": docs})

    if action == "submit":
        await db["garageFinancingApplications"].update_one(
            {"_id": oid},
            {"$set": {"status": "Submitted", "updatedAt": now}, "$push": {"timeline": {"status": "Submitted", "note": "Submitted by garage", "by": user["id"], "at": now}}},
        )
    elif action == "review_status":
        if user["role"] not in ("admin", "provider"):
            raise AppError(403, "Only provider or admin can review financing status")
        new_status = sanitize(body.get("status"), 40)
        if new_status not in GARAGE_FINANCING_STATUSES:
            raise AppError(400, "Invalid financing status")
        note = sanitize(body.get("remarks") or body.get("note"), 500) or f"Status moved to {new_status}"
        await db["garageFinancingApplications"].update_one(
            {"_id": oid},
            {"$set": {"status": new_status, "updatedAt": now}, "$push": {"timeline": {"status": new_status, "note": note, "by": user["id"], "at": now}}},
        )
        await dispatch_notification(
            db,
            event_key="garage_financing.status_changed",
            event_id=f"{item.get('referenceCode')}:{new_status}:{int(now.timestamp())}",
            user_id=item.get("applicantId"),
            phone=item.get("applicantPhone"),
            email=item.get("applicantEmail"),
            data={"applicantName": item.get("applicantName", ""), "referenceCode": item.get("referenceCode"), "status": new_status, "note": note},
        )
    else:
        raise AppError(400, "Unsupported action")

    updated = await db["garageFinancingApplications"].find_one({"_id": oid})
    await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action=f"garage_financing.{action}", target_id=str(oid), target_type="garageFinancingApplication")
    return serialize_doc({"item": updated})


# ===================== VEHICLE-BACKED LOANS =====================


def _build_lender_handoff(loan: dict[str, Any], ver: dict[str, Any] | None) -> dict[str, Any]:
    v = ver or {}
    return {
        "referenceCode": loan.get("referenceCode"),
        "status": loan.get("status"),
        "applicantSubmitted": {
            "declaredOwnerName": loan.get("declaredOwnerName"),
            "declaredNidNumber": loan.get("declaredNidNumber"),
            "declaredEstimatedValueBdt": loan.get("declaredEstimatedValueBdt"),
            "requestedAmount": loan.get("requestedAmount"),
            "encumbranceChecklist": loan.get("encumbranceChecklist"),
            "verificationState": "unverified",
        },
        "independentlyVerified": {
            "ownershipVerified": bool(v.get("ownershipVerified", False)),
            "brtaRegistryChecked": bool(v.get("brtaRegistryChecked", False)),
            "nidMatched": bool(v.get("nidMatched", False)),
            "encumbranceVerifiedClear": bool(v.get("encumbranceVerifiedClear", False)),
            "independentValuationBdt": v.get("independentValuationBdt"),
            "valuationSource": v.get("valuationSource"),
            "verifierNotes": v.get("verifierNotes"),
            "verifiedBy": v.get("verifiedBy"),
            "verifiedAt": v.get("verifiedAt"),
        },
    }


@router.get("/api/vehicle-loans")
async def list_vehicle_loans(
    page: int = Query(default=1),
    limit: int = Query(default=20),
    status: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {} if user["role"] in ("admin", "provider") else {"ownerId": user["id"]}
    if status:
        filt["status"] = sanitize(status, 40)
    page_num = int(clamp_number(page, 1, 500, 1))
    limit_num = int(clamp_number(limit, 1, 100, 20))
    total = await db["vehicleLoanApplications"].count_documents(filt)
    items = (
        await db["vehicleLoanApplications"]
        .find(filt)
        .sort("createdAt", -1)
        .skip((page_num - 1) * limit_num)
        .limit(limit_num)
        .to_list(length=limit_num)
    )
    return serialize_doc(
        {
            "statuses": VEHICLE_LOAN_STATUSES,
            "items": items,
            "pagination": {"page": page_num, "limit": limit_num, "total": total, "pages": max(1, math.ceil(total / limit_num))},
        }
    )


@router.post("/api/vehicle-loans", status_code=201)
async def create_vehicle_loan(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    vid = to_object_id(body.get("vehicleId"))
    vehicle = await db["vehicles"].find_one({"_id": vid}) if vid else None

    val_docs = validate_attachment_list(body.get("documents"))
    if not val_docs["ok"]:
        raise AppError(400, val_docs["error"])

    now = utc_now()
    ref_code = f"VL-{now.year}-{secrets.token_hex(3).upper()}"
    init_status = "Draft" if body.get("saveAsDraft") else "Submitted"

    doc = {
        "referenceCode": ref_code,
        "ownerId": user["id"],
        "ownerName": user.get("name", ""),
        "ownerEmail": user.get("email", ""),
        "ownerPhone": sanitize(body.get("phone"), 30) or user.get("phone", ""),
        "vehicleId": str(vehicle["_id"]) if vehicle else None,
        "registrationNumber": sanitize(body.get("registrationNumber"), 60) or (vehicle.get("registrationNumber", "") if vehicle else ""),
        "chassisNo": sanitize(body.get("chassisNo"), 80) or (vehicle.get("chassisNo", "") if vehicle else ""),
        "make": sanitize(body.get("make"), 60) or (vehicle.get("make", "") if vehicle else ""),
        "model": sanitize(body.get("model"), 80) or (vehicle.get("model", "") if vehicle else ""),
        "year": int(clamp_number(body.get("year", vehicle.get("year", 2020) if vehicle else 2020), 1985, 2030, 2020)),
        "requestedAmount": round(clamp_number(body.get("requestedAmount"), 50_000, 50_000_000, 500_000)),
        "tenureMonths": int(clamp_number(body.get("tenureMonths", 36), 6, 84, 36)),
        "loanPurpose": sanitize(body.get("loanPurpose"), 400),
        "declaredOwnerName": sanitize(body.get("declaredOwnerName"), 120) or user.get("name", ""),
        "declaredNidNumber": sanitize(body.get("declaredNidNumber"), 40),
        "declaredEstimatedValueBdt": round(clamp_number(body.get("declaredEstimatedValueBdt"), 100_000, 200_000_000, 2_000_000)),
        "encumbranceChecklist": body.get("encumbranceChecklist") or {},
        "lenderName": sanitize(body.get("lenderName"), 120) or "MotoSheba Partner Lender",
        "documents": val_docs["documents"],
        "applicantInfoStatus": "unverified",
        "ownershipVerified": False,
        "status": init_status,
        "timeline": [{"status": init_status, "note": f"Vehicle loan application created ({init_status})", "by": user["id"], "at": now}],
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["vehicleLoanApplications"].insert_one(doc)
    doc["_id"] = ins.inserted_id

    await db["vehicleOwnershipVerifications"].insert_one(
        {
            "loanApplicationId": str(ins.inserted_id),
            "ownershipVerified": False,
            "brtaRegistryChecked": False,
            "nidMatched": False,
            "encumbranceVerifiedClear": False,
            "independentValuationBdt": None,
            "valuationSource": None,
            "verifierNotes": "",
            "status": "pending",
            "createdAt": now,
            "updatedAt": now,
        }
    )

    if init_status == "Submitted":
        await dispatch_notification(
            db,
            event_key="vehicle_loan.status_changed",
            event_id=f"{ref_code}:Submitted",
            user_id=user["id"],
            phone=doc["ownerPhone"],
            email=doc["ownerEmail"],
            data={"applicantName": doc["ownerName"], "referenceCode": ref_code, "status": "Submitted", "note": "Submitted for independent ownership verification."},
        )

    await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action="vehicle_loan.create", target_id=str(ins.inserted_id), target_type="vehicleLoanApplication")
    return serialize_doc({"item": doc})


@router.get("/api/vehicle-loans/{id}")
async def get_vehicle_loan(
    id: str,
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    oid = to_object_id(id)
    if oid is None:
        raise AppError(400, "Invalid loan application ID")
    loan = await db["vehicleLoanApplications"].find_one({"_id": oid})
    if not loan:
        raise AppError(404, "Loan application not found")
    if loan.get("ownerId") != user["id"] and user["role"] not in ("admin", "provider"):
        raise AppError(403, "Forbidden")
    ver = await db["vehicleOwnershipVerifications"].find_one({"loanApplicationId": str(oid)})
    return serialize_doc(
        {
            "item": loan,
            "ownershipVerification": ver,
            "lenderHandoffSummary": _build_lender_handoff(loan, ver),
            "statuses": VEHICLE_LOAN_STATUSES,
        }
    )


@router.patch("/api/vehicle-loans/{id}")
async def update_vehicle_loan(
    id: str,
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    oid = to_object_id(id)
    if oid is None:
        raise AppError(400, "Invalid loan application ID")
    loan = await db["vehicleLoanApplications"].find_one({"_id": oid})
    if not loan:
        raise AppError(404, "Loan application not found")
    if loan.get("ownerId") != user["id"] and user["role"] not in ("admin", "provider"):
        raise AppError(403, "Forbidden")

    action = sanitize(body.get("action"), 30)
    now = utc_now()

    if action == "upload_document":
        val = validate_attachment(body.get("document"))
        if not val["ok"]:
            raise AppError(400, val["error"])
        await db["vehicleLoanApplications"].update_one(
            {"_id": oid}, {"$push": {"documents": val["document"]}, "$set": {"updatedAt": now}}
        )
        updated = await db["vehicleLoanApplications"].find_one({"_id": oid})
        return serialize_doc({"item": updated})

    if action == "submit":
        await db["vehicleLoanApplications"].update_one(
            {"_id": oid},
            {"$set": {"status": "Submitted", "updatedAt": now}, "$push": {"timeline": {"status": "Submitted", "note": "Submitted by applicant", "by": user["id"], "at": now}}},
        )
        updated = await db["vehicleLoanApplications"].find_one({"_id": oid})
        return serialize_doc({"item": updated})

    if action == "verify_ownership":
        if user["role"] not in ("admin", "provider"):
            raise AppError(403, "Only lender/provider or admin can verify ownership")
        brta_ok = bool(body.get("brtaRegistryChecked"))
        nid_ok = bool(body.get("nidMatched"))
        enc_ok = bool(body.get("encumbranceVerifiedClear"))
        is_verified = brta_ok and nid_ok and enc_ok
        ver_updates = {
            "brtaRegistryChecked": brta_ok,
            "nidMatched": nid_ok,
            "encumbranceVerifiedClear": enc_ok,
            "ownershipVerified": is_verified,
            "independentValuationBdt": round(clamp_number(body.get("independentValuationBdt"), 0, 200_000_000, 0)) if body.get("independentValuationBdt") is not None else None,
            "valuationSource": sanitize(body.get("valuationSource"), 120),
            "verifierNotes": sanitize(body.get("verifierNotes"), 500),
            "status": sanitize(body.get("status"), 30) or ("verified" if is_verified else "pending"),
            "verifiedBy": user["id"],
            "verifiedAt": now if is_verified else None,
            "updatedAt": now,
        }
        await db["vehicleOwnershipVerifications"].update_one(
            {"loanApplicationId": str(oid)}, {"$set": ver_updates}, upsert=True
        )
        await db["vehicleLoanApplications"].update_one(
            {"_id": oid},
            {
                "$set": {"ownershipVerified": is_verified, "updatedAt": now},
                "$push": {"timeline": {"status": loan.get("status"), "note": f"Ownership verification updated (verified={is_verified})", "by": user["id"], "at": now}},
            },
        )
        updated = await db["vehicleLoanApplications"].find_one({"_id": oid})
        ver = await db["vehicleOwnershipVerifications"].find_one({"loanApplicationId": str(oid)})
        await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action="vehicle_loan.verify_ownership", target_id=str(oid), target_type="vehicleLoanApplication", details={"ownershipVerified": is_verified})
        return serialize_doc({"item": updated, "ownershipVerification": ver, "lenderHandoffSummary": _build_lender_handoff(updated or loan, ver)})

    if action == "review_status":
        if user["role"] not in ("admin", "provider"):
            raise AppError(403, "Only lender/provider or admin can update loan status")
        new_status = sanitize(body.get("status"), 40)
        if new_status not in VEHICLE_LOAN_STATUSES:
            raise AppError(400, "Invalid loan status")
        ver = await db["vehicleOwnershipVerifications"].find_one({"loanApplicationId": str(oid)})
        if new_status in ("Approved", "Disbursed") and not (ver and ver.get("ownershipVerified")):
            raise AppError(400, "Cannot approve or disburse loan before independent ownership verification is completed")
        remarks = sanitize(body.get("remarks") or body.get("note"), 500) or f"Status moved to {new_status}"
        await db["vehicleLoanApplications"].update_one(
            {"_id": oid},
            {"$set": {"status": new_status, "updatedAt": now}, "$push": {"timeline": {"status": new_status, "note": remarks, "by": user["id"], "at": now}}},
        )
        await dispatch_notification(
            db,
            event_key="vehicle_loan.status_changed",
            event_id=f"{loan.get('referenceCode')}:{new_status}:{int(now.timestamp())}",
            user_id=loan.get("ownerId"),
            phone=loan.get("ownerPhone"),
            email=loan.get("ownerEmail"),
            data={"applicantName": loan.get("ownerName", ""), "referenceCode": loan.get("referenceCode"), "status": new_status, "note": remarks},
        )
        updated = await db["vehicleLoanApplications"].find_one({"_id": oid})
        await write_audit_log(db, actor_id=user["id"], actor_role=user["role"], action="vehicle_loan.review_status", target_id=str(oid), target_type="vehicleLoanApplication", details={"status": new_status})
        return serialize_doc({"item": updated, "lenderHandoffSummary": _build_lender_handoff(updated or loan, ver)})

    raise AppError(400, "Unsupported action")
