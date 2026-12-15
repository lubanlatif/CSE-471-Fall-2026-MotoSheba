from __future__ import annotations

import math
import re
from datetime import datetime, timezone
from typing import Any

EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def is_valid_email(email: Any) -> bool:
    return bool(EMAIL_RE.match(str(email or "").strip().lower()))


def sanitize(val: Any, max_len: int = 500) -> str:
    if val is None:
        return ""
    return str(val).strip()[:max_len]


def clamp_number(val: Any, min_val: float, max_val: float, fallback: float = 0) -> float:
    try:
        num = float(val)
    except (TypeError, ValueError):
        return fallback
    if not math.isfinite(num):
        return fallback
    return min(max_val, max(min_val, num))


def calculate_loan(
    vehicle_price: Any,
    down_payment: Any = 0,
    annual_rate_pct: Any = 11.5,
    term_months: Any = 60,
    processing_fee_pct: Any = 1.0,
) -> dict[str, Any]:
    price = clamp_number(vehicle_price, 50_000, 500_000_000, 1_500_000)
    dp = clamp_number(down_payment, 0, price * 0.9, 0)
    rate = clamp_number(annual_rate_pct, 0, 40, 11.5)
    months = int(round(clamp_number(term_months, 6, 120, 60)))
    fee_pct = clamp_number(processing_fee_pct, 0, 10, 1.0)

    principal = max(0.0, price - dp)
    r = rate / 100.0 / 12.0
    if r == 0:
        emi = principal / months
    else:
        factor = (1 + r) ** months
        emi = (principal * r * factor) / (factor - 1)

    total_payable = emi * months
    total_interest = total_payable - principal
    processing_fee = (principal * fee_pct) / 100.0

    return {
        "vehiclePrice": round(price),
        "downPayment": round(dp),
        "principal": round(principal),
        "annualRatePct": rate,
        "termMonths": months,
        "monthlyEmi": round(emi),
        "totalInterest": round(total_interest),
        "processingFee": round(processing_fee),
        "totalPayable": round(total_payable + processing_fee),
    }


def calculate_insurance_quote(
    vehicle_value: Any,
    vehicle_year: Any = 2022,
    coverage_type: str = "comprehensive",
    engine_cc: Any = 1500,
    claim_free_years: Any = 0,
) -> dict[str, Any]:
    val = clamp_number(vehicle_value, 100_000, 500_000_000, 2_000_000)
    current_year = datetime.now(timezone.utc).year
    year = int(round(clamp_number(vehicle_year, 1990, current_year + 1, 2022)))
    age = max(0, current_year - year)
    cc = int(round(clamp_number(engine_cc, 50, 8000, 1500)))
    ncb_years = int(round(clamp_number(claim_free_years, 0, 5, 0)))

    if coverage_type == "third-party":
        base_rate = 0.0045
    elif coverage_type == "zero-dep":
        base_rate = 0.0265
    else:
        base_rate = 0.021

    age_loading = min(0.6, age * 0.05)
    cc_loading = 4500 if cc > 2000 else (2200 if cc > 1500 else 1200)
    gross = val * base_rate * (1 + age_loading) + cc_loading
    ncb_discount_pct = min(25, ncb_years * 5)
    net_premium = max(3500.0, gross * (1 - ncb_discount_pct / 100.0))
    vat = net_premium * 0.15
    stamp_duty = 500
    total_annual = net_premium + vat + stamp_duty

    return {
        "vehicleValue": round(val),
        "vehicleYear": year,
        "coverageType": coverage_type,
        "engineCc": cc,
        "ncbDiscountPct": ncb_discount_pct,
        "netPremium": round(net_premium),
        "vat15Pct": round(vat),
        "stampDuty": stamp_duty,
        "totalAnnualPremium": round(total_annual),
        "monthlyEquivalent": round(total_annual / 12.0),
    }
