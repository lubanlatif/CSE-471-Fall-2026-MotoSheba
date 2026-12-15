from __future__ import annotations

import base64
import hashlib
import hmac
import time
from unittest.mock import patch

import bcrypt
import jwt
import pytest

from app.core.config import settings
from app.core.security import JWT_ALGORITHM, decode_token, hash_password, sign_token, verify_password
from app.integrations.bulksmsbd import normalize_bd_phone, send_sms
from app.integrations.google_calendar import build_event_payload, create_calendar_event, delete_calendar_event
from app.integrations.google_maps import build_directions_url, geocode_location, haversine_km
from app.integrations.paystation import (
    get_paystation_config,
    initiate_paystation_payment,
    refund_paystation_transaction,
    verify_paystation_transaction,
)
from app.integrations.resend import send_email, verify_resend_webhook_signature


def test_bcrypt_and_node_bcryptjs_compatibility():
    hashed = hash_password("demo1234")
    assert verify_password("demo1234", hashed) is True
    assert verify_password("wrongpass", hashed) is False
    # Verify $2a$10$ prefix hash format produced by Node.js bcryptjs
    legacy_hash = bcrypt.hashpw(b"demo1234", bcrypt.gensalt(rounds=10, prefix=b"2a")).decode("utf-8")
    assert legacy_hash.startswith("$2a$10$")
    assert verify_password("demo1234", legacy_hash) is True


def test_jwt_cross_compatibility_claims():
    user = {"_id": "65f1a2b3c4d5e6f7a8b9c0d1", "email": "buyer@motosheba.com", "name": "Farhan", "role": "buyer"}
    token = sign_token(user)
    decoded = decode_token(token)
    assert decoded is not None
    assert decoded["id"] == "65f1a2b3c4d5e6f7a8b9c0d1"
    assert decoded["email"] == "buyer@motosheba.com"
    assert decoded["role"] == "buyer"

    raw = jwt.decode(token, settings.JWT_SECRET, algorithms=[JWT_ALGORITHM])
    assert raw["sub"] == "65f1a2b3c4d5e6f7a8b9c0d1"
    assert decode_token("invalid.token.value") is None


@pytest.mark.asyncio
async def test_resend_email_simulation_and_live_mock():
    with patch.object(settings, "RESEND_API_KEY", ""), patch.object(settings, "ENVIRONMENT", "development"):
        res = await send_email(to="buyer@motosheba.com", subject="Test Confirmation", text="Booking confirmed.")
        assert res["ok"] is True
        assert res["simulated"] is True
        assert res["status"] == "simulated"
        assert res["provider"] == "resend_local_simulation"

    bad = await send_email(to="not-an-email", subject="Bad", text="Hi")
    assert bad["ok"] is False
    assert bad["status"] == "failed"

    import resend as resend_sdk

    with patch.object(settings, "RESEND_API_KEY", "re_test_12345"), patch.object(
        resend_sdk.Emails, "send", return_value={"id": "re_msg_999"}
    ) as mock_send:
        live = await send_email(
            to=["buyer@motosheba.com"],
            cc="ops@motosheba.com",
            reply_to="support@motosheba.com",
            subject="Payment Verified",
            text="Thank you for your payment.",
        )
        assert live["ok"] is True
        assert live["simulated"] is False
        assert live["providerMessageId"] == "re_msg_999"
        assert live["deliveryState"] == "accepted"
        assert mock_send.called


def test_resend_webhook_signature_verification():
    raw_secret = base64.b64encode(b"super_secret_key_32bytes_1234567").decode("utf-8")
    wh_secret = f"whsec_{raw_secret}"
    svix_id = "msg_12345"
    svix_ts = str(int(time.time()))
    payload = b'{"type":"email.delivered","data":{"email_id":"re_msg_999"}}'
    signed = f"{svix_id}.{svix_ts}.".encode("utf-8") + payload
    sig = base64.b64encode(hmac.new(base64.b64decode(raw_secret), signed, hashlib.sha256).digest()).decode("utf-8")

    assert verify_resend_webhook_signature(payload, svix_id, svix_ts, f"v1,{sig}", secret=wh_secret) is True
    assert verify_resend_webhook_signature(payload, svix_id, svix_ts, "v1,bad_sig", secret=wh_secret) is False


@pytest.mark.asyncio
async def test_bulkbdsms_normalization_and_simulation():
    assert normalize_bd_phone("01711000001") == "8801711000001"
    assert normalize_bd_phone("+880 1711-000001") == "8801711000001"
    assert normalize_bd_phone("12345") is None

    with patch.object(settings, "BULKBDSMS_API_KEY", ""), patch.object(settings, "BULKBDSMS_SENDER_ID", ""):
        res = await send_sms("01711000004", "Test MotoSheba SMS")
        assert res["ok"] is True
        assert res["simulated"] is True
        assert res["code"] == 202


@pytest.mark.asyncio
async def test_paystation_sandbox_safety_and_simulator():
    with patch.object(settings, "PAYSTATION_ENV", "sandbox"), patch.object(
        settings, "PAYSTATION_BASE_URL", "https://api.paystation.com.bd"
    ), patch.object(settings, "PAYSTATION_MERCHANT_ID", ""), patch.object(settings, "PAYSTATION_PASSWORD", ""):
        cfg = get_paystation_config()
        assert "sandbox" in cfg["baseUrl"]
        assert cfg["mode"] == "local_sandbox_simulator"

        init_res = await initiate_paystation_payment(
            invoice_number="MS-TEST-001",
            amount=1500,
            cust_name="Farhan",
            cust_phone="01711000004",
            cust_email="buyer@motosheba.com",
        )
        assert init_res["ok"] is True
        assert "/payment-sandbox?invoice=MS-TEST-001" in init_res["paymentUrl"]

        ver = await verify_paystation_transaction("MS-TEST-001")
        assert ver["verifiedRemotely"] is False

        ref = await refund_paystation_transaction(invoice_number="MS-TEST-001", refund_amount=1500)
        assert ref["ok"] is True
        assert ref["status"] == "refunded"


@pytest.mark.asyncio
async def test_google_calendar_and_maps_adapters():
    appt = {
        "referenceCode": "APT-001",
        "date": "2026-12-20",
        "startTime": "10:00",
        "endTime": "11:00",
        "serviceName": "Oil Change",
        "vehicleInfo": "Toyota Crown",
    }
    payload = build_event_payload(appt, {"name": "Precision MotoCare", "address": "Gulshan, Dhaka"})
    assert payload["start"]["timeZone"] == "Asia/Dhaka"
    assert "+06:00" in payload["start"]["dateTime"]

    with patch.object(settings, "GOOGLE_CALENDAR_CLIENT_ID", ""):
        created = await create_calendar_event(appt)
        assert created["ok"] is True
        assert created["mode"] == "mock_sandbox_adapter"
        assert created["externalEventId"].startswith("gcal_mock_")
        deleted = await delete_calendar_event(created["externalEventId"])
        assert deleted["syncStatus"] == "cancelled_synced"

    dist = haversine_km(23.7925, 90.4078, 23.7461, 90.3742)
    assert 5.0 < dist < 7.0
    geo = await geocode_location("Gulshan")
    assert geo is not None and geo["source"] == "local_bd_gazetteer"
    url = build_directions_url(23.7925, 90.4078, 23.8103, 90.4125)
    assert "destination=23.7925,90.4078" in url
