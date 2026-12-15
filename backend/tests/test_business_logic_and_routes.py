from __future__ import annotations

import httpx
import pytest

from app.main import app
from app.modules.ai.document_parser import DocumentInputError, extract_scanned_document, parse_vehicle_document
from app.modules.finance.matcher_engine import (
    SAMPLE_FINANCING_PRODUCTS,
    SAMPLE_INSURANCE_POLICIES,
    calculate_emi,
    evaluate_financing_product,
    evaluate_insurance_policy,
)
from app.modules.inspections.pdf_export import generate_inspection_pdf_bytes
from app.modules.inspections.template_150 import (
    INSPECTION_TEMPLATE_150,
    compare_inspections,
    compute_inspection_summary,
    create_initial_responses,
)
from app.modules.vehicles.predictive import compute_vehicle_health
from app.modules.workshop.b2b_credit import evaluate_credit_metrics


def test_150_point_inspection_and_pdf():
    assert INSPECTION_TEMPLATE_150["totalPoints"] == 150
    assert len(INSPECTION_TEMPLATE_150["categories"]) == 12
    responses = create_initial_responses()
    for r in responses[:100]:
        r["status"] = "Passed"
    responses[100]["status"] = "Major Issue"
    responses[100]["notes"] = "Front shock absorber leak"
    summary = compute_inspection_summary(responses)
    assert summary["passedCount"] == 100
    assert summary["majorIssueCount"] == 1
    assert summary["criticalFindingsCount"] >= 1

    older = {"_id": "1", "mileageKm": 30000, "responses": create_initial_responses()}
    newer = {"_id": "2", "mileageKm": 35000, "responses": responses}
    diff = compare_inspections(older, newer)
    assert diff["mileageDeltaKm"] == 5000
    assert diff["changedItemsCount"] == 101

    pdf_bytes = generate_inspection_pdf_bytes(
        inspection={
            "referenceCode": "MS-INSP-TEST",
            "inspectionDate": "2026-12-14",
            "mileageKm": 35000,
            "inspectorName": "Kamrul Hasan",
            "responses": responses,
            "summary": summary,
        },
        vehicle={"year": 2021, "make": "Toyota", "model": "Crown", "registrationNumber": "DHAKA METRO-GA-11-2233"},
    )
    assert pdf_bytes.startswith(b"%PDF-")
    assert len(pdf_bytes) > 1500


def test_predictive_health_and_b2b_credit():
    veh = {"make": "Toyota", "model": "Crown", "mileageKm": 42000}
    health = compute_vehicle_health(veh, {"currentKm": 42000, "lastOilChangeKm": 35000, "dhakaTraffic": True})
    assert health["trafficFactor"] == 0.82
    assert 15 <= health["healthScore"] <= 100
    assert any(t["key"] == "engineOil" and t["status"] == "overdue" for t in health["tasks"])

    starter = evaluate_credit_metrics(
        kyc_verified=True,
        tenure_days=90,
        paid_invoices_30d=18,
        volume_30d=120_000,
        volume_90d=360_000,
        total_credit_pos=0,
        on_time_repayments=0,
        overdue_count=0,
        open_complaints=0,
    )
    assert starter["tier"] == "starter"
    assert starter["status"] == "active"

    frozen = evaluate_credit_metrics(
        kyc_verified=True,
        tenure_days=180,
        paid_invoices_30d=25,
        volume_30d=300_000,
        volume_90d=900_000,
        total_credit_pos=4,
        on_time_repayments=3,
        overdue_count=1,
        open_complaints=0,
    )
    assert frozen["status"] == "frozen_overdue"


def test_matcher_financing_and_insurance():
    emi = calculate_emi(1_500_000, 11.5, 60, 1.0)
    assert emi["monthlyEmi"] > 30_000
    assert emi["processingFee"] == 15_000

    veh = {"price": 3_000_000, "year": 2022, "category": "sedan", "condition": "reconditioned", "usage": "personal"}
    prof = {
        "monthlyIncome": 150_000,
        "existingMonthlyDebt": 10_000,
        "downPayment": 900_000,
        "preferredTenureMonths": 60,
        "employmentType": "salaried",
        "employmentYears": 4,
    }
    fin = evaluate_financing_product(SAMPLE_FINANCING_PRODUCTS[0], veh, prof)
    assert fin["status"] == "Eligible"
    assert fin["score"] >= 80

    ins = evaluate_insurance_policy(SAMPLE_INSURANCE_POLICIES[0], veh, {"coverageType": "comprehensive", "claimFreeYears": 2})
    assert ins["status"] == "Eligible"
    assert ins["premium"]["ncbDiscountPct"] == 10


def test_bilingual_ocr_document_parser():
    raw = "Registration No: DHAKA METRO-GA-১২-৩৪৫৬\nChassis No: NZE161-9988776\nOwner Name: Farhan Ahmed\nExpiry Date: 2027-06-30"
    parsed = parse_vehicle_document("registration_certificate", raw)
    assert parsed["extracted"]["registrationNo"] == "DHAKA METRO-GA-12-3456"
    assert parsed["extracted"]["chassisNo"] == "NZE161-9988776"
    assert parsed["extracted"]["ownerName"] == "Farhan Ahmed"
    assert parsed["extracted"]["expiryDate"] == "2027-06-30"

    with pytest.raises(DocumentInputError) as exc_info:
        extract_scanned_document({"documentType": "tax_token", "consent": False, "ocrText": "Reg: ABC"})
    assert exc_info.value.status_code == 400


@pytest.mark.asyncio
async def test_fastapi_routes_and_error_contract():
    routes = set(app.openapi()["paths"].keys())
    required_paths = {
        "/health",
        "/api/health",
        "/api/auth/login",
        "/api/auth/register",
        "/api/auth/logout",
        "/api/auth/me",
        "/api/listings",
        "/api/listings/{id}",
        "/api/vehicles",
        "/api/vehicles/public-passport",
        "/api/garages/locator",
        "/api/appointments",
        "/api/appointments/slots",
        "/api/workshop/orders",
        "/api/workshop/invoices",
        "/api/b2b/catalog",
        "/api/b2b/orders",
        "/api/b2b/credit",
        "/api/payments/initiate",
        "/api/payments/verify",
        "/api/payments/webhook",
        "/api/notifications",
        "/api/notifications/webhooks/resend",
        "/api/digital-inspections/export-pdf",
        "/api/garage-financing",
        "/api/vehicle-loans",
        "/api/insurance/claims",
        "/api/matcher/evaluate",
        "/api/ai/extract",
        "/api/admin/queue",
    }
    missing = required_paths - routes
    assert not missing, f"Missing routes: {missing}"

    from app.core.database import get_db

    async def _dummy_db():
        return None

    app.dependency_overrides[get_db] = _dummy_db
    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            # Public deterministic calculator
            calc = await client.post(
                "/api/finance/calculate",
                json={"vehiclePrice": 2_000_000, "downPayment": 400_000, "annualRatePct": 11.5, "termMonths": 60},
            )
            assert calc.status_code == 200
            assert calc.json()["monthlyEmi"] > 0

            # Public subscription plans
            plans = await client.get("/api/subscriptions?plansOnly=true")
            assert plans.status_code == 200
            assert len(plans.json()["plans"]) == 3

            # Protected endpoint returns 401 with top-level "error" key expected by public/js/api.js
            unauth = await client.get("/api/auth/me")
            assert unauth.status_code == 401
            body = unauth.json()
            assert "error" in body and "detail" in body
    finally:
        app.dependency_overrides.clear()
