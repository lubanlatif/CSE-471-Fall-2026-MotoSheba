from __future__ import annotations

import secrets
from typing import Any

from pymongo.asynchronous.database import AsyncDatabase

from app.core.serializers import utc_now
from app.utils.validation import sanitize

TEMPLATE_VERSION = "2026.1-BD-150"
INSPECTION_STATUSES = ("Passed", "Minor Issue", "Major Issue", "Not Applicable", "Not Inspected")
REPORT_DISCLAIMER = (
    "This MotoSheba 150-Point Digital Inspection Report reflects the observed condition at the time of inspection "
    "and does not constitute an implied mechanical warranty or guarantee of future roadworthiness."
)

CATEGORY_CATALOG: list[dict[str, Any]] = [
    {"code": "EXT", "name": "Exterior Body & Paint", "count": 15, "criticalIndices": {1, 2, 11}},
    {"code": "INT", "name": "Interior & Cabin", "count": 14, "criticalIndices": {1, 8}},
    {"code": "ENG", "name": "Engine & Mechanical", "count": 16, "criticalIndices": {1, 2, 3, 4, 7}},
    {"code": "TRN", "name": "Transmission & Drivetrain", "count": 12, "criticalIndices": {1, 2, 3}},
    {"code": "BRK", "name": "Braking System", "count": 12, "criticalIndices": {1, 2, 3, 4, 5}},
    {"code": "SUS", "name": "Suspension & Steering", "count": 12, "criticalIndices": {1, 2, 3}},
    {"code": "ELC", "name": "Electrical & Electronics", "count": 14, "criticalIndices": {1, 2, 6}},
    {"code": "TIR", "name": "Tires & Wheels", "count": 10, "criticalIndices": {1, 2, 3}},
    {"code": "SAF", "name": "Safety Equipment", "count": 10, "criticalIndices": {1, 2, 3, 4}},
    {"code": "DOC", "name": "Documents & Registration", "count": 11, "criticalIndices": {1, 2, 3, 4}},
    {"code": "CHS", "name": "Chassis & Structural", "count": 12, "criticalIndices": {1, 2, 3, 4, 5}},
    {"code": "CLX", "name": "Cooling & Exhaust", "count": 12, "criticalIndices": {1, 2, 3}},
]


def build_150_point_template() -> dict[str, Any]:
    categories: list[dict[str, Any]] = []
    flat_items: list[dict[str, Any]] = []
    global_idx = 0
    for cat in CATEGORY_CATALOG:
        cat_items: list[dict[str, Any]] = []
        for i in range(1, cat["count"] + 1):
            global_idx += 1
            item_id = f"{cat['code']}-{i:02d}"
            item = {
                "itemId": item_id,
                "number": global_idx,
                "categoryCode": cat["code"],
                "categoryName": cat["name"],
                "label": f"{cat['name']} — Checkpoint {i}",
                "isCritical": i in cat["criticalIndices"],
            }
            cat_items.append(item)
            flat_items.append(item)
        categories.append(
            {
                "code": cat["code"],
                "name": cat["name"],
                "itemCount": cat["count"],
                "items": cat_items,
            }
        )
    return {
        "version": TEMPLATE_VERSION,
        "name": "MotoSheba Bangladesh 150-Point Digital Inspection",
        "totalPoints": len(flat_items),
        "statuses": list(INSPECTION_STATUSES),
        "categories": categories,
        "items": flat_items,
        "active": True,
    }


INSPECTION_TEMPLATE_150 = build_150_point_template()


def create_initial_responses() -> list[dict[str, Any]]:
    return [
        {
            "itemId": item["itemId"],
            "categoryCode": item["categoryCode"],
            "categoryName": item["categoryName"],
            "label": item["label"],
            "isCritical": item["isCritical"],
            "status": "Not Inspected",
            "notes": "",
            "imageUrl": "",
        }
        for item in INSPECTION_TEMPLATE_150["items"]
    ]


def validate_image_ref(url: Any) -> str:
    s = str(url or "").strip()
    if not s:
        return ""
    if s.startswith("data:image/"):
        allowed = ("data:image/jpeg", "data:image/jpg", "data:image/png", "data:image/webp")
        if any(s.lower().startswith(p) for p in allowed) and len(s) <= 350_000:
            return s
        return ""
    if (s.startswith("/images/") or s.startswith("http://") or s.startswith("https://")) and len(s) <= 500:
        return s
    return ""


def merge_responses(
    existing: list[dict[str, Any]] | None, incoming: list[dict[str, Any]] | None
) -> list[dict[str, Any]]:
    base = {r["itemId"]: dict(r) for r in (existing or create_initial_responses())}
    for raw in incoming or []:
        if not isinstance(raw, dict):
            continue
        iid = str(raw.get("itemId") or "")
        if iid not in base:
            continue
        status = str(raw.get("status") or base[iid]["status"])
        if status in INSPECTION_STATUSES:
            base[iid]["status"] = status
        if "notes" in raw:
            base[iid]["notes"] = sanitize(raw.get("notes"), 400)
        if "imageUrl" in raw:
            base[iid]["imageUrl"] = validate_image_ref(raw.get("imageUrl"))
    return [base[item["itemId"]] for item in INSPECTION_TEMPLATE_150["items"]]


def compute_inspection_summary(responses: list[dict[str, Any]]) -> dict[str, Any]:
    total = len(responses) or 150
    counts = {s: 0 for s in INSPECTION_STATUSES}
    cat_stats: dict[str, dict[str, Any]] = {}
    critical_findings: list[dict[str, Any]] = []

    for r in responses:
        st = r.get("status") if r.get("status") in INSPECTION_STATUSES else "Not Inspected"
        counts[st] += 1
        code = r.get("categoryCode", "GEN")
        if code not in cat_stats:
            cat_stats[code] = {
                "code": code,
                "name": r.get("categoryName", code),
                "total": 0,
                "passed": 0,
                "minor": 0,
                "major": 0,
                "na": 0,
                "notInspected": 0,
            }
        cs = cat_stats[code]
        cs["total"] += 1
        if st == "Passed":
            cs["passed"] += 1
        elif st == "Minor Issue":
            cs["minor"] += 1
        elif st == "Major Issue":
            cs["major"] += 1
        elif st == "Not Applicable":
            cs["na"] += 1
        else:
            cs["notInspected"] += 1

        if st == "Major Issue" or (st == "Minor Issue" and r.get("isCritical")):
            critical_findings.append(
                {
                    "itemId": r.get("itemId"),
                    "categoryName": r.get("categoryName"),
                    "label": r.get("label"),
                    "status": st,
                    "notes": r.get("notes", ""),
                }
            )

    inspected_points = counts["Passed"] + counts["Minor Issue"] + counts["Major Issue"] + counts["Not Applicable"]
    applicable_evaluated = counts["Passed"] + counts["Minor Issue"] + counts["Major Issue"]
    completion_pct = round((inspected_points / total) * 100, 1)
    pass_rate = round((counts["Passed"] / applicable_evaluated) * 100, 1) if applicable_evaluated > 0 else 0.0

    if completion_pct == 100:
        completion_label = "Fully Inspected (100%)"
    elif completion_pct >= 75:
        completion_label = "Substantially Inspected"
    elif completion_pct > 0:
        completion_label = "Partially Inspected (Incomplete)"
    else:
        completion_label = "Not Started"

    return {
        "totalPoints": total,
        "inspectedPoints": inspected_points,
        "passedCount": counts["Passed"],
        "minorIssueCount": counts["Minor Issue"],
        "majorIssueCount": counts["Major Issue"],
        "notApplicableCount": counts["Not Applicable"],
        "notInspectedCount": counts["Not Inspected"],
        "completionPercentage": completion_pct,
        "completionLabel": completion_label,
        "passRateAmongInspected": pass_rate,
        "criticalFindingsCount": len(critical_findings),
        "criticalFindings": critical_findings,
        "categoryBreakdown": list(cat_stats.values()),
    }


def generate_reference_code() -> str:
    return f"MS-INSP-{utc_now().year}-{secrets.token_hex(3).upper()}"


async def compile_vehicle_history(
    db: AsyncDatabase,
    vehicle: dict[str, Any],
    *,
    include_owner_pii: bool = False,
    exclude_inspection_id: str | None = None,
) -> dict[str, Any]:
    vid_str = str(vehicle["_id"])
    service_records = (
        await db["serviceRecords"].find({"vehicleId": vid_str}).sort("serviceDate", -1).limit(30).to_list(length=30)
    )
    legacy_inspections = (
        await db["vehicleInspections"].find({"vehicleId": vid_str}).sort("inspectionDate", -1).limit(15).to_list(length=15)
    )
    di_filt: dict[str, Any] = {"vehicleId": vid_str, "status": "submitted"}
    prior_digital = (
        await db["digitalInspections"]
        .find(di_filt, {"responses": 0})
        .sort("inspectionDate", -1)
        .limit(15)
        .to_list(length=15)
    )
    if exclude_inspection_id:
        prior_digital = [d for d in prior_digital if str(d["_id"]) != str(exclude_inspection_id)]

    bookings = await db["bookings"].find({"vehicleId": vid_str}).sort("createdAt", -1).limit(20).to_list(length=20)
    ai_flags = (
        await db["aiFlags"]
        .find({"extracted.chassisNo": vehicle.get("chassisNo")})
        .sort("createdAt", -1)
        .limit(10)
        .to_list(length=10)
        if vehicle.get("chassisNo")
        else []
    )

    owner_section = (
        {"ownerName": vehicle.get("ownerName", ""), "redacted": False}
        if include_owner_pii
        else {"ownerName": "Redacted for privacy", "redacted": True}
    )
    return {
        "owner": owner_section,
        "serviceRecords": service_records,
        "serviceRecordsNotice": None if service_records else "No recorded information available",
        "legacyInspections": legacy_inspections,
        "previousDigitalInspections": prior_digital,
        "bookingsCount": len(bookings),
        "documentFlags": ai_flags,
        "brtaExpiries": vehicle.get("brtaExpiries") or {},
    }


def compare_inspections(older: dict[str, Any], newer: dict[str, Any]) -> dict[str, Any]:
    old_map = {r["itemId"]: r for r in (older.get("responses") or [])}
    new_map = {r["itemId"]: r for r in (newer.get("responses") or [])}
    changes: list[dict[str, Any]] = []
    for item in INSPECTION_TEMPLATE_150["items"]:
        iid = item["itemId"]
        o_st = (old_map.get(iid) or {}).get("status", "Not Inspected")
        n_st = (new_map.get(iid) or {}).get("status", "Not Inspected")
        if o_st != n_st:
            changes.append(
                {
                    "itemId": iid,
                    "categoryName": item["categoryName"],
                    "label": item["label"],
                    "previousStatus": o_st,
                    "currentStatus": n_st,
                }
            )
    mileage_delta = int(newer.get("mileageKm") or 0) - int(older.get("mileageKm") or 0)
    return {
        "olderInspectionId": str(older.get("_id")),
        "newerInspectionId": str(newer.get("_id")),
        "olderDate": older.get("inspectionDate"),
        "newerDate": newer.get("inspectionDate"),
        "mileageDeltaKm": mileage_delta,
        "changedItemsCount": len(changes),
        "changes": changes,
    }
