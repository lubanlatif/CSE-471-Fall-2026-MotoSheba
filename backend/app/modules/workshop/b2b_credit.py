from __future__ import annotations

from datetime import timedelta
from typing import Any

from pymongo.asynchronous.database import AsyncDatabase

from app.core.serializers import to_object_id, utc_now


def evaluate_credit_metrics(
    *,
    kyc_verified: bool = False,
    tenure_days: int = 0,
    paid_invoices_30d: int = 0,
    volume_30d: float = 0,
    volume_90d: float = 0,
    total_credit_pos: int = 0,
    on_time_repayments: int = 0,
    overdue_count: int = 0,
    open_complaints: int = 0,
    current_status: str = "locked",
) -> dict[str, Any]:
    if total_credit_pos == 0:
        repayment_pts = 0 if overdue_count > 0 else 20
    else:
        ratio = min(1.0, on_time_repayments / max(1, total_credit_pos))
        repayment_pts = max(0, round(ratio * 40) - overdue_count * 12)

    vol_pts = min(25, round((volume_30d / 500_000.0) * 25))
    avg_monthly_90 = volume_90d / 3.0 if volume_90d > 0 else 0
    if avg_monthly_90 > 0:
        consistency_ratio = min(1.0, volume_30d / avg_monthly_90)
    else:
        consistency_ratio = 0.6 if volume_30d > 0 else 0.0
    consistency_pts = round(consistency_ratio * 10)
    volume_consistency_pts = min(35, vol_pts + consistency_pts)

    kyc_tenure_pts = (10 if kyc_verified else 0) + min(5, max(0, int(tenure_days // 30)))
    dispute_pts = 10 if open_complaints == 0 else max(0, 10 - open_complaints * 4)

    credit_score = max(0, min(100, repayment_pts + volume_consistency_pts + kyc_tenure_pts + dispute_pts))
    if credit_score >= 80:
        risk_grade = "A"
    elif credit_score >= 65:
        risk_grade = "B"
    elif credit_score >= 45:
        risk_grade = "C"
    else:
        risk_grade = "D"

    starter_ok = kyc_verified and paid_invoices_30d >= 15 and volume_30d >= 75_000 and open_complaints == 0
    growth_ok = starter_ok and on_time_repayments >= 3 and volume_30d >= 200_000 and overdue_count == 0
    pro_ok = growth_ok and on_time_repayments >= 6 and volume_30d >= 500_000 and overdue_count == 0

    if pro_ok:
        tier = "pro"
        credit_limit = min(200_000, round(volume_30d * 0.30))
        term_days = 21
    elif growth_ok:
        tier = "growth"
        credit_limit = min(75_000, round(volume_30d * 0.25))
        term_days = 14
    elif starter_ok:
        tier = "starter"
        credit_limit = min(25_000, round(volume_30d * 0.20))
        term_days = 14
    else:
        tier = "locked"
        credit_limit = 0
        term_days = 0

    if overdue_count > 0:
        status = "frozen_overdue"
    elif current_status == "suspended":
        status = "suspended"
    elif tier != "locked":
        status = "active"
    else:
        status = "locked"

    return {
        "creditScore": credit_score,
        "riskGrade": risk_grade,
        "tier": tier,
        "creditLimitBdt": credit_limit,
        "termDays": term_days,
        "status": status,
        "breakdown": {
            "repayment": repayment_pts,
            "volumeConsistency": volume_consistency_pts,
            "kycTenure": kyc_tenure_pts,
            "disputes": dispute_pts,
        },
    }


async def recompute_garage_credit(db: AsyncDatabase, garage_id: str) -> dict[str, Any]:
    gid_str = str(garage_id)
    gid_oid = to_object_id(gid_str)
    garage = await db["garages"].find_one({"_id": gid_oid}) if gid_oid else None
    existing = await db["garageCreditAccounts"].find_one({"garageId": gid_str})

    now = utc_now()
    since_30d = now - timedelta(days=30)
    since_90d = now - timedelta(days=90)

    invoices_90d = await db["invoices"].find(
        {"garageId": gid_str, "paymentStatus": "paid", "createdAt": {"$gte": since_90d}}
    ).to_list(length=500)

    paid_invoices_30d = 0
    volume_30d = 0.0
    volume_90d = 0.0
    for inv in invoices_90d:
        amt = float(inv.get("grandTotal") or inv.get("totalAmount") or 0)
        volume_90d += amt
        created = inv.get("createdAt")
        if created:
            if created.tzinfo is None:
                from datetime import timezone
                created = created.replace(tzinfo=timezone.utc)
            if created >= since_30d:
                paid_invoices_30d += 1
                volume_30d += amt

    credit_pos = await db["partsPurchaseOrders"].find(
        {"garageId": gid_str, "paymentMode": "trade_credit", "status": {"$ne": "cancelled"}}
    ).to_list(length=500)

    total_credit_pos = len(credit_pos)
    on_time_repayments = 0
    overdue_count = 0
    used_credit = 0.0
    for po in credit_pos:
        p_status = po.get("paymentStatus")
        amt = float(po.get("totalAmount") or 0)
        if p_status == "paid":
            paid_at = po.get("paidAt")
            due = po.get("creditDueDate")
            if paid_at and due:
                if paid_at.tzinfo is None:
                    from datetime import timezone
                    paid_at = paid_at.replace(tzinfo=timezone.utc)
                if due.tzinfo is None:
                    from datetime import timezone
                    due = due.replace(tzinfo=timezone.utc)
                if paid_at <= due:
                    on_time_repayments += 1
            else:
                on_time_repayments += 1
        elif p_status == "overdue":
            overdue_count += 1
            used_credit += amt
        else:
            used_credit += amt

    open_complaints = await db["complaints"].count_documents({"garageId": gid_str, "status": "open"})

    kyc_verified = bool(
        (existing and existing.get("kycVerified"))
        or (garage and garage.get("verified"))
    )
    tenure_days = 0
    if garage and garage.get("createdAt"):
        created = garage["createdAt"]
        if created.tzinfo is None:
            from datetime import timezone
            created = created.replace(tzinfo=timezone.utc)
        tenure_days = max(0, (now - created).days)

    metrics = evaluate_credit_metrics(
        kyc_verified=kyc_verified,
        tenure_days=tenure_days,
        paid_invoices_30d=paid_invoices_30d,
        volume_30d=volume_30d,
        volume_90d=volume_90d,
        total_credit_pos=total_credit_pos,
        on_time_repayments=on_time_repayments,
        overdue_count=overdue_count,
        open_complaints=open_complaints,
        current_status=(existing or {}).get("status", "locked"),
    )

    override_limit = existing.get("overrideLimitBdt") if existing else None
    effective_limit = metrics["creditLimitBdt"]
    effective_tier = metrics["tier"]
    effective_term = metrics["termDays"]
    effective_status = metrics["status"]

    if override_limit is not None and override_limit > 0 and kyc_verified and overdue_count == 0 and effective_status != "suspended":
        effective_limit = max(effective_limit, round(float(override_limit)))
        if effective_tier == "locked":
            effective_tier = "starter"
            effective_term = 14
            effective_status = "active"

    available_credit = max(0, round(effective_limit - used_credit))
    prev_limit = int((existing or {}).get("creditLimitBdt") or 0)

    account_doc = {
        "garageId": gid_str,
        "garageName": (garage or {}).get("name") or (existing or {}).get("garageName") or "Garage",
        "kycVerified": kyc_verified,
        "tier": effective_tier,
        "status": effective_status,
        "creditLimitBdt": round(effective_limit),
        "overrideLimitBdt": override_limit,
        "usedCreditBdt": round(used_credit),
        "availableCreditBdt": available_credit,
        "termDays": effective_term,
        "creditScore": metrics["creditScore"],
        "riskGrade": metrics["riskGrade"],
        "metrics": {
            "paidInvoices30d": paid_invoices_30d,
            "volume30d": round(volume_30d),
            "volume90d": round(volume_90d),
            "totalCreditPos": total_credit_pos,
            "onTimeRepayments": on_time_repayments,
            "overdueCount": overdue_count,
            "openComplaints": open_complaints,
            "tenureDays": tenure_days,
        },
        "breakdown": metrics["breakdown"],
        "updatedAt": now,
    }

    await db["garageCreditAccounts"].update_one(
        {"garageId": gid_str},
        {"$set": account_doc, "$setOnInsert": {"createdAt": now}},
        upsert=True,
    )

    if prev_limit != round(effective_limit):
        await db["creditLedgerEntries"].insert_one(
            {
                "garageId": gid_str,
                "type": "limit_change",
                "amountBdt": round(effective_limit) - prev_limit,
                "balanceAfterBdt": round(used_credit),
                "note": f"Credit limit updated from BDT {prev_limit} to BDT {round(effective_limit)} (tier: {effective_tier})",
                "createdAt": now,
            }
        )

    bank_dossier = {
        "garageId": gid_str,
        "garageName": account_doc["garageName"],
        "creditScore": metrics["creditScore"],
        "riskGrade": metrics["riskGrade"],
        "volume90dBdt": round(volume_90d),
        "recommendedBankWorkingCapitalBdt": round(volume_90d * 0.6),
        "onTimeRepayments": on_time_repayments,
        "overdueCount": overdue_count,
        "kycVerified": kyc_verified,
    }

    return {"account": account_doc, "bankDossier": bank_dossier}
