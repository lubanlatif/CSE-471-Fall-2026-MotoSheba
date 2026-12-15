from __future__ import annotations

import secrets
from typing import Any
from urllib.parse import quote

import httpx

from app.core.config import settings
from app.core.logging import logger

LIVE_BASE = "https://api.paystation.com.bd"
SANDBOX_BASE = "https://sandbox.paystation.com.bd"


def get_paystation_config() -> dict[str, Any]:
    env = (settings.PAYSTATION_ENV or "sandbox").strip().lower()
    if env not in ("live", "production"):
        env = "sandbox"
    default_base = LIVE_BASE if env in ("live", "production") else SANDBOX_BASE
    base_url = (settings.PAYSTATION_BASE_URL or default_base).strip().rstrip("/")
    # Safety guard: never hit live endpoint while PAYSTATION_ENV=sandbox
    if env == "sandbox" and "sandbox" not in base_url.lower():
        base_url = SANDBOX_BASE

    merchant_id = (settings.PAYSTATION_MERCHANT_ID or "").strip()
    password = (settings.PAYSTATION_PASSWORD or "").strip()
    has_live_creds = bool(merchant_id and password)
    app_url = (settings.APP_URL or "http://localhost:4321").strip().rstrip("/")

    return {
        "env": env,
        "baseUrl": base_url,
        "merchantId": merchant_id,
        "password": password,
        "payWithCharge": "1" if str(settings.PAYSTATION_PAY_WITH_CHARGE) == "1" else "0",
        "hasLiveCreds": has_live_creds,
        "mode": "paystation_api" if has_live_creds else "local_sandbox_simulator",
        "appUrl": app_url,
    }


async def initiate_paystation_payment(
    *,
    invoice_number: str,
    amount: float,
    cust_name: str,
    cust_phone: str,
    cust_email: str,
    cust_address: str = "Dhaka, Bangladesh",
    reference: str = "MotoSheba",
    checkout_items: str = "MotoSheba Service",
    callback_url: str | None = None,
) -> dict[str, Any]:
    cfg = get_paystation_config()
    cb_url = callback_url or f"{cfg['appUrl']}/payment-callback?invoice={quote(invoice_number)}"

    if not cfg["hasLiveCreds"]:
        return {
            "ok": True,
            "mode": "local_sandbox_simulator",
            "environment": cfg["env"],
            "invoiceNumber": invoice_number,
            "paymentUrl": f"/payment-sandbox?invoice={quote(invoice_number)}",
            "message": "PayStation credentials not configured; using local sandbox simulator.",
        }

    payload = {
        "merchantId": cfg["merchantId"],
        "password": cfg["password"],
        "invoice_number": invoice_number,
        "currency": "BDT",
        "payment_amount": str(round(float(amount))),
        "pay_with_charge": cfg["payWithCharge"],
        "reference": str(reference)[:120],
        "cust_name": str(cust_name or "MotoSheba Customer")[:120],
        "cust_phone": str(cust_phone or "01700000000")[:30],
        "cust_email": str(cust_email or "customer@motosheba.com")[:120],
        "cust_address": str(cust_address or "Dhaka, Bangladesh")[:200],
        "callback_url": cb_url,
        "checkout_items": str(checkout_items or "MotoSheba Service")[:200],
    }

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            res = await client.post(
                f"{cfg['baseUrl']}/initiate-payment",
                json=payload,
                headers={"Content-Type": "application/json"},
            )
        data = res.json() if res.content else {}
        if str(data.get("status_code")) == "200" and data.get("payment_url"):
            return {
                "ok": True,
                "mode": "paystation_api",
                "environment": cfg["env"],
                "invoiceNumber": invoice_number,
                "paymentUrl": data["payment_url"],
                "raw": data,
            }
        return {
            "ok": False,
            "mode": "paystation_api",
            "environment": cfg["env"],
            "error": data.get("message") or f"PayStation initiate failed (HTTP {res.status_code})",
            "raw": data,
        }
    except Exception as exc:
        logger.error("PayStation initiate error: %s", exc)
        return {
            "ok": False,
            "mode": "paystation_api",
            "environment": cfg["env"],
            "error": f"PayStation network error: {exc}",
        }


async def verify_paystation_transaction(invoice_number: str) -> dict[str, Any]:
    cfg = get_paystation_config()
    if not cfg["hasLiveCreds"]:
        return {
            "ok": True,
            "mode": "local_sandbox_simulator",
            "verifiedRemotely": False,
            "invoiceNumber": invoice_number,
        }

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            res = await client.post(
                f"{cfg['baseUrl']}/transaction-status",
                json={"invoice_number": invoice_number},
                headers={
                    "Content-Type": "application/json",
                    "merchantId": cfg["merchantId"],
                },
            )
        data = res.json() if res.content else {}
        tx = data.get("data") or {}
        trx_status = str(tx.get("trx_status") or "").lower()
        if trx_status in ("successful", "success", "paid"):
            normalized_status = "paid"
        elif trx_status in ("failed", "fail"):
            normalized_status = "failed"
        elif trx_status in ("cancelled", "canceled"):
            normalized_status = "cancelled"
        else:
            normalized_status = "processing"

        return {
            "ok": str(data.get("status_code")) == "200",
            "mode": "paystation_api",
            "verifiedRemotely": True,
            "status": normalized_status,
            "trxId": tx.get("trx_id") or None,
            "paymentMethod": tx.get("payment_method") or None,
            "paymentAmount": tx.get("payment_amount") or None,
            "raw": data,
        }
    except Exception as exc:
        logger.error("PayStation verify error: %s", exc)
        return {
            "ok": False,
            "mode": "paystation_api",
            "verifiedRemotely": False,
            "error": f"PayStation verification error: {exc}",
        }


async def refund_paystation_transaction(
    *,
    invoice_number: str,
    trx_id: str | None = None,
    refund_amount: float = 0,
    reason: str = "Authorized refund",
) -> dict[str, Any]:
    cfg = get_paystation_config()
    if not cfg["hasLiveCreds"]:
        return {
            "ok": True,
            "mode": "local_sandbox_simulator",
            "refundId": f"REF-{secrets.token_hex(4).upper()}",
            "status": "refunded",
            "message": "Refund recorded via local PayStation sandbox simulator.",
        }

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            res = await client.post(
                f"{cfg['baseUrl']}/refund-transaction",
                json={
                    "merchantId": cfg["merchantId"],
                    "password": cfg["password"],
                    "invoice_number": invoice_number,
                    "trx_id": trx_id or "",
                    "refund_amount": str(round(float(refund_amount))),
                    "reason": str(reason)[:200],
                },
                headers={
                    "Content-Type": "application/json",
                    "merchantId": cfg["merchantId"],
                },
            )
        data = res.json() if res.content else {}
        ok = str(data.get("status_code")) == "200" or str(data.get("status")).lower() == "success"
        return {
            "ok": ok,
            "mode": "paystation_api",
            "refundId": (data.get("data") or {}).get("refund_id") or f"REF-{secrets.token_hex(4).upper()}",
            "status": "refunded" if ok else "refund_failed",
            "message": data.get("message") or ("Refund processed" if ok else "Refund request rejected by gateway"),
            "raw": data,
        }
    except Exception as exc:
        logger.error("PayStation refund error: %s", exc)
        return {
            "ok": False,
            "mode": "paystation_api",
            "status": "refund_failed",
            "error": f"PayStation refund network error: {exc}",
        }
