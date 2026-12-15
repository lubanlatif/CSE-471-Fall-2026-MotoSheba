from __future__ import annotations

from datetime import timedelta
from typing import Any

from app.core.serializers import utc_now
from app.utils.validation import clamp_number

VEHICLE_SPECS: dict[str, dict[str, Any]] = {
    "toyota-crown": {
        "key": "toyota-crown",
        "oilGrade": "0W-20 Full Synthetic",
        "oilIntervalKm": 5000,
        "airFilterKm": 15000,
        "brakePadsKm": 35000,
        "brakeFluidKm": 40000,
        "coolantKm": 50000,
        "transmissionKm": 50000,
        "batteryMonths": 36,
    },
    "toyota-harrier": {
        "key": "toyota-harrier",
        "oilGrade": "0W-20 Full Synthetic",
        "oilIntervalKm": 5000,
        "airFilterKm": 15000,
        "brakePadsKm": 35000,
        "brakeFluidKm": 40000,
        "coolantKm": 50000,
        "transmissionKm": 50000,
        "batteryMonths": 36,
    },
    "toyota-corolla": {
        "key": "toyota-corolla",
        "oilGrade": "5W-30 Synthetic",
        "oilIntervalKm": 5000,
        "airFilterKm": 15000,
        "brakePadsKm": 35000,
        "brakeFluidKm": 40000,
        "coolantKm": 50000,
        "transmissionKm": 45000,
        "batteryMonths": 30,
    },
    "honda-civic": {
        "key": "honda-civic",
        "oilGrade": "0W-20 Full Synthetic",
        "oilIntervalKm": 5000,
        "airFilterKm": 15000,
        "brakePadsKm": 32000,
        "brakeFluidKm": 35000,
        "coolantKm": 50000,
        "transmissionKm": 40000,
        "batteryMonths": 30,
    },
    "honda-accord": {
        "key": "honda-accord",
        "oilGrade": "0W-20 Full Synthetic",
        "oilIntervalKm": 5000,
        "airFilterKm": 15000,
        "brakePadsKm": 35000,
        "brakeFluidKm": 40000,
        "coolantKm": 50000,
        "transmissionKm": 45000,
        "batteryMonths": 36,
    },
    "mazda-cx5": {
        "key": "mazda-cx5",
        "oilGrade": "0W-20 Full Synthetic",
        "oilIntervalKm": 5000,
        "airFilterKm": 15000,
        "brakePadsKm": 35000,
        "brakeFluidKm": 40000,
        "coolantKm": 50000,
        "transmissionKm": 50000,
        "batteryMonths": 36,
    },
}

DEFAULT_SPEC: dict[str, Any] = {
    "key": "standard-sedan",
    "oilGrade": "5W-30 Synthetic",
    "oilIntervalKm": 5000,
    "airFilterKm": 15000,
    "brakePadsKm": 35000,
    "brakeFluidKm": 40000,
    "coolantKm": 50000,
    "transmissionKm": 45000,
    "batteryMonths": 30,
}

CONSUMABLE_CATALOG: list[dict[str, Any]] = [
    {"sku": "OIL-0W20-TOY", "name": "Toyota Genuine 0W-20 Full Synthetic (4L)", "category": "engineOil", "oilGrade": "0W-20", "priceBdt": 5400},
    {"sku": "OIL-5W30-MOB", "name": "Mobil 1 5W-30 Advanced Synthetic (4L)", "category": "engineOil", "oilGrade": "5W-30", "priceBdt": 5100},
    {"sku": "FLT-AIR-OEM", "name": "OEM High-Flow Engine Air Filter", "category": "airFilter", "priceBdt": 1850},
    {"sku": "BRK-PAD-ADV", "name": "Advics Ceramic Front Brake Pads (Set)", "category": "brakePads", "priceBdt": 6200},
    {"sku": "BRK-FLD-DOT4", "name": "Bosch DOT-4 Brake Fluid (1L)", "category": "brakeFluid", "priceBdt": 1250},
    {"sku": "CLN-SLLC-TOY", "name": "Super Long Life Pink Coolant (4L)", "category": "coolant", "priceBdt": 3100},
    {"sku": "TRN-CVTF-OEM", "name": "OEM CVT / ATF Transmission Fluid (4L)", "category": "transmissionFluid", "priceBdt": 6800},
    {"sku": "BAT-AGM-BD", "name": "Rahimafrooz / Lucas Maintenance-Free 12V Battery", "category": "battery", "priceBdt": 11500},
    {"sku": "FLT-OIL-OEM", "name": "OEM Spin-On Oil Filter", "category": "engineOil", "priceBdt": 850},
]


def get_vehicle_spec(make: str = "", model: str = "") -> dict[str, Any]:
    raw = f"{make}-{model}".lower().replace(" ", "-")
    for key, spec in VEHICLE_SPECS.items():
        if key in raw:
            return spec
    return DEFAULT_SPEC


def compute_vehicle_health(vehicle: dict[str, Any], baseline: dict[str, Any] | None = None) -> dict[str, Any]:
    base = baseline or {}
    spec = get_vehicle_spec(vehicle.get("make", ""), vehicle.get("model", ""))
    current_km = int(clamp_number(base.get("currentKm", vehicle.get("mileageKm", 0)), 0, 2_000_000, 0))
    daily_avg_km = int(clamp_number(base.get("dailyAvgKm", 35), 5, 400, 35))
    dhaka_traffic = base.get("dhakaTraffic", True) is not False
    traffic_factor = 0.82 if dhaka_traffic else 1.0

    task_defs = [
        ("engineOil", "Engine Oil & Filter", spec["oilIntervalKm"], 28, base.get("lastOilChangeKm", max(0, current_km - 3200))),
        ("airFilter", "Engine Air Filter", spec["airFilterKm"], 14, base.get("lastAirFilterKm", max(0, current_km - 9000))),
        ("brakePads", "Brake Pads Inspection / Replacement", spec["brakePadsKm"], 22, base.get("lastBrakePadsKm", max(0, current_km - 20000))),
        ("brakeFluid", "Brake Fluid Flush", spec["brakeFluidKm"], 12, base.get("lastBrakeFluidKm", max(0, current_km - 22000))),
        ("coolant", "Radiator Coolant Flush", spec["coolantKm"], 12, base.get("lastCoolantKm", max(0, current_km - 25000))),
        ("transmissionFluid", "Transmission / CVT Fluid", spec["transmissionKm"], 12, base.get("lastTransmissionKm", max(0, current_km - 25000))),
    ]

    now = utc_now()
    tasks: list[dict[str, Any]] = []
    penalty = 0

    for key, label, interval, weight, last_km in task_defs:
        last_val = int(clamp_number(last_km, 0, current_km, 0))
        driven_since = max(0, current_km - last_val)
        adjusted_interval = max(1000, round(interval * traffic_factor))
        remaining_km = adjusted_interval - driven_since
        wear_pct = int(clamp_number(round((driven_since / adjusted_interval) * 100), 0, 100, 0))
        days_remaining = round(remaining_km / daily_avg_km)
        est_due_date = (now + timedelta(days=max(0, days_remaining))).strftime("%Y-%m-%d")

        if remaining_km <= 0:
            status = "overdue"
            penalty += weight
        elif wear_pct >= 75 or days_remaining <= 30:
            status = "due_soon"
            penalty += round(weight * 0.45)
        else:
            status = "healthy"
            if wear_pct >= 50:
                penalty += round(weight * 0.15)

        tasks.append(
            {
                "key": key,
                "label": label,
                "weight": weight,
                "lastServiceKm": last_val,
                "drivenSinceKm": driven_since,
                "adjustedIntervalKm": adjusted_interval,
                "remainingKm": remaining_km,
                "wearPct": wear_pct,
                "daysRemaining": days_remaining,
                "estimatedDueDate": est_due_date,
                "status": status,
            }
        )

    battery_age = int(clamp_number(base.get("batteryAgeMonths", 14), 0, 120, 14))
    battery_remaining_months = spec["batteryMonths"] - battery_age
    if battery_remaining_months <= 0:
        battery_status = "overdue"
        penalty += 12
    elif battery_remaining_months <= 6:
        battery_status = "due_soon"
        penalty += 5
    else:
        battery_status = "healthy"

    health_score = max(15, min(100, 100 - penalty))
    urgent_keys = {t["key"] for t in tasks if t["status"] in ("overdue", "due_soon")}
    if battery_status in ("overdue", "due_soon"):
        urgent_keys.add("battery")

    oil_grade = spec["oilGrade"]
    recommendations: list[dict[str, Any]] = []
    for item in CONSUMABLE_CATALOG:
        if item.get("oilGrade") and item["oilGrade"] not in oil_grade:
            continue
        is_urgent = item["category"] in urgent_keys
        recommendations.append({**item, "priority": "high" if is_urgent else "routine"})

    recommendations.sort(key=lambda x: (0 if x["priority"] == "high" else 1, x["priceBdt"]))

    return {
        "healthScore": health_score,
        "statusLabel": "Optimal" if health_score >= 80 else ("Attention Needed" if health_score >= 55 else "Service Overdue"),
        "currentKm": current_km,
        "dailyAvgKm": daily_avg_km,
        "dhakaTraffic": dhaka_traffic,
        "trafficFactor": traffic_factor,
        "spec": spec,
        "tasks": tasks,
        "battery": {
            "ageMonths": battery_age,
            "expectedLifeMonths": spec["batteryMonths"],
            "remainingMonths": battery_remaining_months,
            "status": battery_status,
        },
        "recommendations": recommendations[:6],
    }
