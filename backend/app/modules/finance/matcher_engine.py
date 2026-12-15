from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from app.utils.validation import clamp_number, sanitize

EMPLOYMENT_TYPES = ("salaried", "govt_service", "business_owner", "self_employed", "freelancer", "retired", "student", "unemployed")
CREDIT_CATEGORIES = ("excellent", "good", "fair", "building", "limited", "not_assessed")
VEHICLE_CATEGORIES = ("sedan", "suv", "hatchback", "microbus", "pickup", "motorcycle", "commercial_van", "hybrid_ev")
VEHICLE_CONDITIONS = ("new", "reconditioned", "used")
VEHICLE_USAGES = ("personal", "commercial")

SAMPLE_FINANCING_PRODUCTS: list[dict[str, Any]] = [
    {
        "code": "FIN-BD-PRIME-AUTO",
        "institutionName": "City Bank Auto Finance (Simulated)",
        "productName": "Prime Auto Loan",
        "minAmount": 300_000,
        "maxAmount": 8_000_000,
        "minMonthlyIncome": 50_000,
        "minDownPaymentPct": 20,
        "interestRatePct": 11.25,
        "processingFeePct": 1.0,
        "minTenureMonths": 12,
        "maxTenureMonths": 72,
        "maxDtiPct": 50,
        "maxVehicleAge": 10,
        "minEmploymentYears": 1,
        "allowedEmploymentTypes": ["salaried", "govt_service", "business_owner", "self_employed"],
        "allowedVehicleCategories": ["sedan", "suv", "hatchback", "hybrid_ev"],
        "allowedConditions": ["new", "reconditioned", "used"],
        "allowedUsages": ["personal"],
        "active": True,
    },
    {
        "code": "FIN-BD-GREEN-HYBRID",
        "institutionName": "BRAC Bank Green Mobility (Simulated)",
        "productName": "Eco Hybrid & EV Auto Loan",
        "minAmount": 500_000,
        "maxAmount": 12_000_000,
        "minMonthlyIncome": 65_000,
        "minDownPaymentPct": 15,
        "interestRatePct": 10.25,
        "processingFeePct": 0.75,
        "minTenureMonths": 12,
        "maxTenureMonths": 84,
        "maxDtiPct": 55,
        "maxVehicleAge": 8,
        "minEmploymentYears": 1,
        "allowedEmploymentTypes": ["salaried", "govt_service", "business_owner", "self_employed", "freelancer"],
        "allowedVehicleCategories": ["sedan", "suv", "hybrid_ev"],
        "allowedConditions": ["new", "reconditioned"],
        "allowedUsages": ["personal"],
        "active": True,
    },
    {
        "code": "FIN-BD-RECON-FLEX",
        "institutionName": "IDLC Auto Finance (Simulated)",
        "productName": "Reconditioned Flex Auto Loan",
        "minAmount": 400_000,
        "maxAmount": 10_000_000,
        "minMonthlyIncome": 55_000,
        "minDownPaymentPct": 20,
        "interestRatePct": 11.75,
        "processingFeePct": 1.0,
        "minTenureMonths": 12,
        "maxTenureMonths": 60,
        "maxDtiPct": 50,
        "maxVehicleAge": 12,
        "minEmploymentYears": 1,
        "allowedEmploymentTypes": ["salaried", "govt_service", "business_owner", "self_employed", "freelancer"],
        "allowedVehicleCategories": ["sedan", "suv", "hatchback", "microbus", "hybrid_ev"],
        "allowedConditions": ["reconditioned", "used"],
        "allowedUsages": ["personal", "commercial"],
        "active": True,
    },
    {
        "code": "FIN-BD-EXEC-PREMIUM",
        "institutionName": "EBL Priority Auto (Simulated)",
        "productName": "Executive Premium Vehicle Finance",
        "minAmount": 2_000_000,
        "maxAmount": 25_000_000,
        "minMonthlyIncome": 150_000,
        "minDownPaymentPct": 25,
        "interestRatePct": 10.75,
        "processingFeePct": 0.5,
        "minTenureMonths": 12,
        "maxTenureMonths": 72,
        "maxDtiPct": 55,
        "maxVehicleAge": 7,
        "minEmploymentYears": 2,
        "allowedEmploymentTypes": ["salaried", "govt_service", "business_owner"],
        "allowedVehicleCategories": ["sedan", "suv", "hybrid_ev"],
        "allowedConditions": ["new", "reconditioned"],
        "allowedUsages": ["personal"],
        "active": True,
    },
    {
        "code": "FIN-BD-COMMERCIAL",
        "institutionName": "LankaBangla Commercial Fleet (Simulated)",
        "productName": "Commercial Fleet & Microbus Loan",
        "minAmount": 500_000,
        "maxAmount": 15_000_000,
        "minMonthlyIncome": 60_000,
        "minDownPaymentPct": 25,
        "interestRatePct": 12.5,
        "processingFeePct": 1.25,
        "minTenureMonths": 12,
        "maxTenureMonths": 60,
        "maxDtiPct": 55,
        "maxVehicleAge": 10,
        "minEmploymentYears": 2,
        "allowedEmploymentTypes": ["business_owner", "self_employed"],
        "allowedVehicleCategories": ["microbus", "pickup", "commercial_van"],
        "allowedConditions": ["new", "reconditioned", "used"],
        "allowedUsages": ["commercial"],
        "active": True,
    },
    {
        "code": "FIN-BD-MOTO-EXPRESS",
        "institutionName": "Prime Bank Two-Wheeler (Simulated)",
        "productName": "Moto Express Bike Loan",
        "minAmount": 80_000,
        "maxAmount": 600_000,
        "minMonthlyIncome": 22_000,
        "minDownPaymentPct": 15,
        "interestRatePct": 12.0,
        "processingFeePct": 1.0,
        "minTenureMonths": 6,
        "maxTenureMonths": 36,
        "maxDtiPct": 45,
        "maxVehicleAge": 5,
        "minEmploymentYears": 0.5,
        "allowedEmploymentTypes": ["salaried", "govt_service", "business_owner", "self_employed", "freelancer"],
        "allowedVehicleCategories": ["motorcycle"],
        "allowedConditions": ["new", "used"],
        "allowedUsages": ["personal", "commercial"],
        "active": True,
    },
]

SAMPLE_INSURANCE_POLICIES: list[dict[str, Any]] = [
    {
        "code": "INS-BD-COMP-SHIELD",
        "providerName": "Green Delta Insurance (Simulated)",
        "policyName": "Comprehensive Motor Shield",
        "coverageType": "comprehensive",
        "allowedVehicleCategories": ["sedan", "suv", "hatchback", "hybrid_ev"],
        "allowedUsages": ["personal"],
        "maxVehicleAge": 15,
        "deductibleAmount": 5000,
        "premiumRules": {"baseRatePct": 2.1, "ageLoadingPerYearPct": 0.08, "maxAgeLoadingPct": 0.8, "commercialLoadingPct": 0.5, "ccSurcharge": 1500, "ncbMaxPct": 25, "minPremium": 8500, "vatPct": 15, "stampDuty": 500},
        "active": True,
    },
    {
        "code": "INS-BD-ZERO-DEP",
        "providerName": "Reliance Insurance BD (Simulated)",
        "policyName": "Zero-Depreciation Executive Cover",
        "coverageType": "zero_dep",
        "allowedVehicleCategories": ["sedan", "suv", "hybrid_ev"],
        "allowedUsages": ["personal"],
        "maxVehicleAge": 7,
        "deductibleAmount": 2500,
        "premiumRules": {"baseRatePct": 2.65, "ageLoadingPerYearPct": 0.1, "maxAgeLoadingPct": 0.6, "commercialLoadingPct": 0.5, "ccSurcharge": 2000, "ncbMaxPct": 25, "minPremium": 12000, "vatPct": 15, "stampDuty": 500},
        "active": True,
    },
    {
        "code": "INS-BD-HYBRID-PLUS",
        "providerName": "Pioneer Insurance (Simulated)",
        "policyName": "Hybrid & EV Battery Protect",
        "coverageType": "comprehensive",
        "allowedVehicleCategories": ["hybrid_ev", "sedan", "suv"],
        "allowedUsages": ["personal"],
        "maxVehicleAge": 10,
        "deductibleAmount": 4000,
        "premiumRules": {"baseRatePct": 2.25, "ageLoadingPerYearPct": 0.08, "maxAgeLoadingPct": 0.7, "commercialLoadingPct": 0.4, "ccSurcharge": 1500, "ncbMaxPct": 25, "minPremium": 10000, "vatPct": 15, "stampDuty": 500},
        "active": True,
    },
    {
        "code": "INS-BD-THIRD-PARTY",
        "providerName": "Sadharan Bima (Simulated)",
        "policyName": "Statutory Third-Party Liability",
        "coverageType": "third_party",
        "allowedVehicleCategories": ["sedan", "suv", "hatchback", "microbus", "pickup", "motorcycle", "commercial_van", "hybrid_ev"],
        "allowedUsages": ["personal", "commercial"],
        "maxVehicleAge": 25,
        "deductibleAmount": 0,
        "premiumRules": {"baseRatePct": 0.45, "ageLoadingPerYearPct": 0.0, "maxAgeLoadingPct": 0.0, "commercialLoadingPct": 0.15, "ccSurcharge": 500, "ncbMaxPct": 15, "minPremium": 3500, "vatPct": 15, "stampDuty": 500},
        "active": True,
    },
    {
        "code": "INS-BD-COMMERCIAL-COMP",
        "providerName": "Pragati Insurance (Simulated)",
        "policyName": "Commercial Fleet Comprehensive",
        "coverageType": "comprehensive",
        "allowedVehicleCategories": ["microbus", "pickup", "commercial_van"],
        "allowedUsages": ["commercial"],
        "maxVehicleAge": 12,
        "deductibleAmount": 10000,
        "premiumRules": {"baseRatePct": 2.4, "ageLoadingPerYearPct": 0.1, "maxAgeLoadingPct": 0.8, "commercialLoadingPct": 0.6, "ccSurcharge": 2500, "ncbMaxPct": 20, "minPremium": 14000, "vatPct": 15, "stampDuty": 500},
        "active": True,
    },
    {
        "code": "INS-BD-MOTO-COMP",
        "providerName": "Phoenix Insurance (Simulated)",
        "policyName": "Two-Wheeler Comprehensive Shield",
        "coverageType": "comprehensive",
        "allowedVehicleCategories": ["motorcycle"],
        "allowedUsages": ["personal", "commercial"],
        "maxVehicleAge": 10,
        "deductibleAmount": 1500,
        "premiumRules": {"baseRatePct": 2.0, "ageLoadingPerYearPct": 0.05, "maxAgeLoadingPct": 0.4, "commercialLoadingPct": 0.3, "ccSurcharge": 300, "ncbMaxPct": 20, "minPremium": 2500, "vatPct": 15, "stampDuty": 500},
        "active": True,
    },
]


def calculate_emi(principal: float, annual_rate_pct: float, term_months: int, processing_fee_pct: float = 1.0) -> dict[str, Any]:
    p = max(0.0, float(principal))
    months = max(1, int(term_months))
    r = float(annual_rate_pct) / 100.0 / 12.0
    if r <= 0:
        emi = p / months
    else:
        fac = (1 + r) ** months
        emi = (p * r * fac) / (fac - 1)
    total_payable = emi * months
    fee = round(p * float(processing_fee_pct) / 100.0)
    return {
        "principal": round(p),
        "monthlyEmi": round(emi),
        "totalInterest": round(total_payable - p),
        "processingFee": fee,
        "totalPayable": round(total_payable + fee),
    }


def evaluate_financing_product(product: dict[str, Any], vehicle: dict[str, Any], profile: dict[str, Any]) -> dict[str, Any]:
    current_year = datetime.now(timezone.utc).year
    price = float(vehicle.get("price") or 0)
    year = int(vehicle.get("year") or current_year)
    age = max(0, current_year - year)
    category = str(vehicle.get("category") or "sedan").lower()
    condition = str(vehicle.get("condition") or "reconditioned").lower()
    usage = str(vehicle.get("usage") or "personal").lower()

    monthly_income = float(profile.get("monthlyIncome") or 0)
    existing_debt = float(profile.get("existingMonthlyDebt") or 0)
    down_payment = float(profile.get("downPayment") or 0)
    preferred_tenure = int(profile.get("preferredTenureMonths") or 60)
    emp_type = str(profile.get("employmentType") or "salaried").lower()
    emp_years = float(profile.get("employmentYears") or 1)

    dp_pct = (down_payment / price * 100.0) if price > 0 else 0.0
    loan_amount = max(0.0, price - down_payment)
    min_t = int(product.get("minTenureMonths") or 12)
    max_t = int(product.get("maxTenureMonths") or 72)
    eff_tenure = max(min_t, min(max_t, preferred_tenure))
    emi_info = calculate_emi(
        loan_amount,
        float(product.get("interestRatePct") or 11.5),
        eff_tenure,
        float(product.get("processingFeePct") or 1.0),
    )

    hard_fails: list[str] = []
    soft_flags: list[str] = []
    score = 0

    if not product.get("active", True):
        hard_fails.append("Product is inactive")
    if loan_amount < float(product.get("minAmount") or 0) or loan_amount > float(product.get("maxAmount") or 1e12):
        hard_fails.append(f"Loan amount BDT {round(loan_amount):,} outside product bounds")

    allowed_emp = product.get("allowedEmploymentTypes") or list(EMPLOYMENT_TYPES)
    if emp_type not in allowed_emp:
        hard_fails.append(f"Employment type '{emp_type}' is not eligible")
    min_emp_yrs = float(product.get("minEmploymentYears") or 0)
    if emp_years < min_emp_yrs * 0.6:
        hard_fails.append(f"Minimum employment tenure ({min_emp_yrs} yrs) not met")
    elif emp_years < min_emp_yrs:
        soft_flags.append(f"Employment tenure slightly below {min_emp_yrs} yrs")

    # 1. Income (25 pts)
    min_inc = max(1.0, float(product.get("minMonthlyIncome") or 30_000))
    inc_ratio = monthly_income / min_inc
    if inc_ratio >= 1.5:
        score += 25
    elif inc_ratio >= 1.2:
        score += 22
    elif inc_ratio >= 1.0:
        score += 18
    elif inc_ratio >= 0.85:
        score += 10
        soft_flags.append("Monthly income slightly below product threshold")
    else:
        hard_fails.append(f"Monthly income below required BDT {round(min_inc):,}")

    # 2. Down Payment (20 pts)
    min_dp = float(product.get("minDownPaymentPct") or 20)
    if dp_pct >= min_dp + 10:
        score += 20
    elif dp_pct >= min_dp:
        score += 16
    elif dp_pct >= min_dp - 5:
        score += 9
        soft_flags.append("Down payment slightly below preferred minimum")
    else:
        hard_fails.append(f"Down payment ({dp_pct:.1f}%) below required {min_dp}%")

    # 3. Vehicle Eligibility (20 pts)
    if category in (product.get("allowedVehicleCategories") or []):
        score += 8
    else:
        hard_fails.append(f"Vehicle category '{category}' not supported")

    max_age = int(product.get("maxVehicleAge") or 10)
    if age <= max_age:
        score += 7
    elif age == max_age + 1:
        score += 3
        soft_flags.append("Vehicle age is 1 year above standard cap (exception required)")
    else:
        hard_fails.append(f"Vehicle age ({age} yrs) exceeds limit ({max_age} yrs)")

    if condition in (product.get("allowedConditions") or ["new", "reconditioned", "used"]):
        score += 3
    else:
        hard_fails.append(f"Vehicle condition '{condition}' not supported")

    if usage in (product.get("allowedUsages") or ["personal"]):
        score += 2
    else:
        hard_fails.append(f"Vehicle usage '{usage}' not supported")

    # 4. DTI (20 pts)
    max_dti = float(product.get("maxDtiPct") or 50)
    dti_pct = ((existing_debt + emi_info["monthlyEmi"]) / monthly_income * 100.0) if monthly_income > 0 else 100.0
    if dti_pct <= 35:
        score += 20
    elif dti_pct <= max_dti:
        score += 15
    elif dti_pct <= max_dti + 10:
        score += 8
        soft_flags.append(f"DTI ({dti_pct:.1f}%) slightly exceeds {max_dti}%")
    else:
        hard_fails.append(f"DTI ({dti_pct:.1f}%) exceeds affordability cap")

    # 5. Tenure (15 pts)
    diff = abs(preferred_tenure - eff_tenure)
    if diff == 0:
        score += 15
    elif diff <= 12:
        score += 11
    elif diff <= 24:
        score += 7
        soft_flags.append("Preferred tenure adjusted to fit product range")
    else:
        score += 3
        soft_flags.append("Significant tenure adjustment required")

    if hard_fails:
        status = "Not Eligible"
    elif soft_flags or score < 70:
        status = "Potentially Eligible"
    else:
        status = "Eligible"

    return {
        "productId": str(product.get("_id") or product.get("code")),
        "code": product.get("code"),
        "institutionName": product.get("institutionName"),
        "productName": product.get("productName"),
        "interestRatePct": product.get("interestRatePct"),
        "effectiveTenureMonths": eff_tenure,
        "loanAmount": round(loan_amount),
        "dtiPct": round(dti_pct, 1),
        "score": score,
        "status": status,
        "hardFails": hard_fails,
        "softFlags": soft_flags,
        "emi": emi_info,
    }


def calculate_policy_premium(policy: dict[str, Any], vehicle: dict[str, Any], ncb_years: int = 0) -> dict[str, Any]:
    rules = policy.get("premiumRules") or {}
    current_year = datetime.now(timezone.utc).year
    price = float(vehicle.get("price") or 2_000_000)
    age = max(0, current_year - int(vehicle.get("year") or current_year))
    is_comm = str(vehicle.get("usage") or "personal").lower() == "commercial"

    base_rate = float(rules.get("baseRatePct") or 2.1)
    age_load = min(float(rules.get("maxAgeLoadingPct") or 0.8), age * float(rules.get("ageLoadingPerYearPct") or 0.08))
    comm_load = float(rules.get("commercialLoadingPct") or 0.5) if is_comm else 0.0
    eff_rate = base_rate + age_load + comm_load

    gross = round(price * eff_rate / 100.0 + float(rules.get("ccSurcharge") or 1200))
    ncb = int(clamp_number(ncb_years, 0, 5, 0))
    ncb_pct = min(int(rules.get("ncbMaxPct") or 25), ncb * 5)
    ncb_disc = round(gross * ncb_pct / 100.0)
    net_before_vat = max(float(rules.get("minPremium") or 3500), gross - ncb_disc)
    vat_pct = float(rules.get("vatPct") or 15)
    vat = round(net_before_vat * vat_pct / 100.0)
    stamp = int(rules.get("stampDuty") or 500)
    annual = round(net_before_vat + vat + stamp)
    return {
        "effectiveRatePct": round(eff_rate, 2),
        "grossPremium": gross,
        "ncbDiscountPct": ncb_pct,
        "netBeforeVat": round(net_before_vat),
        "vatAmount": vat,
        "stampDuty": stamp,
        "estimatedAnnualPremium": annual,
        "monthlyEquivalent": round(annual / 12.0),
    }


def evaluate_insurance_policy(policy: dict[str, Any], vehicle: dict[str, Any], prefs: dict[str, Any] | None = None) -> dict[str, Any]:
    p = prefs or {}
    current_year = datetime.now(timezone.utc).year
    age = max(0, current_year - int(vehicle.get("year") or current_year))
    category = str(vehicle.get("category") or "sedan").lower()
    usage = str(vehicle.get("usage") or "personal").lower()
    desired_cov = str(p.get("coverageType") or "comprehensive").lower().replace("-", "_")
    pol_cov = str(policy.get("coverageType") or "comprehensive").lower().replace("-", "_")

    hard_fails: list[str] = []
    soft_flags: list[str] = []
    score = 0

    if category in (policy.get("allowedVehicleCategories") or []):
        score += 30
    else:
        hard_fails.append(f"Category '{category}' not covered")

    if usage in (policy.get("allowedUsages") or ["personal"]):
        score += 20
    else:
        hard_fails.append(f"Usage '{usage}' not covered")

    max_age = int(policy.get("maxVehicleAge") or 15)
    if age <= max_age:
        score += 25
    elif age == max_age + 1:
        score += 10
        soft_flags.append("Vehicle age is 1 year above policy cap")
    else:
        hard_fails.append(f"Vehicle age ({age} yrs) exceeds max ({max_age} yrs)")

    if pol_cov == desired_cov:
        score += 25
    elif {pol_cov, desired_cov} == {"comprehensive", "zero_dep"}:
        score += 15
        soft_flags.append("Close coverage alternative")
    else:
        score += 5
        soft_flags.append("Different coverage tier from preference")

    premium = calculate_policy_premium(policy, vehicle, int(p.get("claimFreeYears") or 0))
    status = "Not Eligible" if hard_fails else ("Potentially Eligible" if (soft_flags or score < 75) else "Eligible")

    return {
        "policyId": str(policy.get("_id") or policy.get("code")),
        "code": policy.get("code"),
        "providerName": policy.get("providerName"),
        "policyName": policy.get("policyName"),
        "coverageType": pol_cov,
        "deductibleAmount": policy.get("deductibleAmount", 5000),
        "score": score,
        "status": status,
        "hardFails": hard_fails,
        "softFlags": soft_flags,
        "premium": premium,
    }


def normalize_financial_profile(raw: dict[str, Any]) -> dict[str, Any]:
    emp = sanitize(raw.get("employmentType"), 30).lower()
    credit = sanitize(raw.get("creditCategory"), 30).lower()
    return {
        "monthlyIncome": round(clamp_number(raw.get("monthlyIncome"), 0, 100_000_000, 0)),
        "existingMonthlyDebt": round(clamp_number(raw.get("existingMonthlyDebt"), 0, 50_000_000, 0)),
        "downPayment": round(clamp_number(raw.get("downPayment"), 0, 200_000_000, 0)),
        "preferredTenureMonths": int(clamp_number(raw.get("preferredTenureMonths", 60), 6, 120, 60)),
        "employmentType": emp if emp in EMPLOYMENT_TYPES else "salaried",
        "employmentYears": round(clamp_number(raw.get("employmentYears", 1), 0, 60, 1), 1),
        "creditCategory": credit if credit in CREDIT_CATEGORIES else "good",
    }
