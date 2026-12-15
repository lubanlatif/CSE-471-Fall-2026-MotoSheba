from __future__ import annotations

import math
import secrets
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Body, Depends, Query, Request
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import require_auth, require_roles
from app.core.exceptions import AppError
from app.core.security import assert_garage_access, write_audit_log
from app.core.serializers import serialize_doc, to_object_id, utc_now
from app.integrations.paystation import (
    get_paystation_config,
    initiate_paystation_payment,
    refund_paystation_transaction,
    verify_paystation_transaction,
)
from app.modules.notifications.service import dispatch_notification
from app.modules.workshop.b2b_credit import recompute_garage_credit
from app.utils.rate_limit import enforce_rate_limit
from app.utils.validation import clamp_number, sanitize

router = APIRouter(prefix="/api/payments", tags=["Payments (PayStation)"])


async def propagate_paid_status(db: AsyncDatabase, payment: dict[str, Any]) -> None:
    """Idempotently settle the linked business record when a payment is verified as paid."""
    if payment.get("settledAt"):
        return
    now = utc_now()
    # Atomic guard to prevent duplicate settlement on concurrent callbacks/webhooks
    claimed = await db["payments"].find_one_and_update(
        {"_id": payment["_id"], "settledAt": None},
        {"$set": {"settledAt": now, "updatedAt": now}},
    )
    if not claimed:
        return

    purpose = payment.get("purpose", "")
    target_id = payment.get("targetId")
    target_oid = to_object_id(target_id)

    if purpose == "reservation_deposit" and target_oid:
        await db["reservations"].update_one(
            {"_id": target_oid},
            {
                "$set": {"depositPaid": True, "status": "confirmed", "updatedAt": now},
                "$push": {"timeline": {"status": "confirmed", "note": f"Deposit paid ({payment.get('invoiceNumber')})", "at": now}},
            },
        )
    elif purpose == "garage_booking" and target_oid:
        await db["bookings"].update_one(
            {"_id": target_oid}, {"$set": {"paymentStatus": "paid", "paidAt": now, "updatedAt": now}}
        )
    elif purpose == "appointment_deposit" and target_oid:
        await db["appointments"].update_one(
            {"_id": target_oid},
            {"$set": {"depositPaid": True, "depositInvoice": payment.get("invoiceNumber"), "updatedAt": now}},
        )
    elif purpose == "service_invoice" and target_oid:
        inv = await db["invoices"].find_one({"_id": target_oid})
        await db["invoices"].update_one(
            {"_id": target_oid},
            {"$set": {"paymentStatus": "paid", "paidAt": now, "paymentInvoice": payment.get("invoiceNumber"), "updatedAt": now}},
        )
        if inv and inv.get("repairOrderId"):
            ro_oid = to_object_id(inv["repairOrderId"])
            if ro_oid:
                await db["repairOrders"].update_one(
                    {"_id": ro_oid},
                    {"$set": {"paymentStatus": "paid", "updatedAt": now}},
                )
        if inv and inv.get("garageId"):
            await recompute_garage_credit(db, str(inv["garageId"]))
    elif purpose == "b2b_credit_repayment" and target_oid:
        po = await db["partsPurchaseOrders"].find_one({"_id": target_oid})
        if po and po.get("paymentStatus") != "paid":
            await db["partsPurchaseOrders"].update_one(
                {"_id": target_oid}, {"$set": {"paymentStatus": "paid", "paidAt": now, "updatedAt": now}}
            )
            amt = round(float(po.get("totalAmount") or payment.get("amount") or 0))
            await db["garageCreditAccounts"].update_one(
                {"garageId": po["garageId"]},
                {"$inc": {"usedCreditBdt": -amt, "availableCreditBdt": amt}, "$set": {"updatedAt": now}},
            )
            await db["creditLedgerEntries"].insert_one(
                {
                    "garageId": po["garageId"],
                    "poId": str(target_oid),
                    "poNumber": po.get("poNumber"),
                    "type": "repayment",
                    "amountBdt": -amt,
                    "note": f"Repayment verified via PayStation ({payment.get('invoiceNumber')})",
                    "createdAt": now,
                }
            )
            await recompute_garage_credit(db, str(po["garageId"]))
    elif purpose == "spare_parts" and target_oid:
        await db["usedParts"].update_one(
            {"_id": target_oid}, {"$set": {"status": "sold", "paymentStatus": "paid", "updatedAt": now}}
        )
    elif purpose in ("insurance_premium", "finance_fee") and target_oid:
        await db["applications"].update_one(
            {"_id": target_oid}, {"$set": {"paymentStatus": "paid", "updatedAt": now}}
        )

    await dispatch_notification(
        db,
        event_key="payment.verified",
        event_id=str(payment.get("invoiceNumber")),
        user_id=payment.get("userId"),
        phone=payment.get("userPhone"),
        email=payment.get("userEmail"),
        data={
            "customerName": payment.get("userName") or "Customer",
            "invoiceNumber": payment.get("invoiceNumber"),
            "amount": payment.get("amount"),
            "title": payment.get("title") or purpose,
            "trxId": payment.get("trxId") or "VERIFIED",
            "paymentMethod": payment.get("paymentMethod") or "PayStation",
        },
    )


@router.get("")
async def list_payments(
    page: int = Query(default=1),
    limit: int = Query(default=20),
    status: str | None = Query(default=None),
    purpose: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    filt: dict[str, Any] = {} if user["role"] == "admin" else {"userId": user["id"]}
    if status:
        filt["status"] = sanitize(status, 30)
    if purpose:
        filt["purpose"] = sanitize(purpose, 50)

    page_num = int(clamp_number(page, 1, 500, 1))
    limit_num = int(clamp_number(limit, 1, 100, 20))
    total = await db["payments"].count_documents(filt)
    items = (
        await db["payments"]
        .find(filt)
        .sort("createdAt", -1)
        .skip((page_num - 1) * limit_num)
        .limit(limit_num)
        .to_list(length=limit_num)
    )
    cfg = get_paystation_config()
    return serialize_doc(
        {
            "gateway": "paystation",
            "environment": cfg["env"],
            "mode": cfg["mode"],
            "items": items,
            "pagination": {
                "page": page_num,
                "limit": limit_num,
                "total": total,
                "pages": max(1, math.ceil(total / limit_num)),
            },
        }
    )


@router.post("/initiate", status_code=201)
async def initiate_payment(
    request: Request,
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    enforce_rate_limit(request, "payments_initiate", window_ms=60_000, max_requests=20)

    purpose = sanitize(body.get("purpose"), 50) or "service_invoice"
    amount = round(clamp_number(body.get("amount"), 10, 50_000_000, 0))
    title = sanitize(body.get("title"), 180) or f"MotoSheba {purpose.replace('_', ' ').title()}"
    target_id = sanitize(body.get("targetId"), 80) or None

    if amount < 10:
        raise AppError(400, "Payment amount must be at least BDT 10")

    if target_id:
        existing_paid = await db["payments"].find_one(
            {"targetId": target_id, "purpose": purpose, "status": "paid"}
        )
        if existing_paid:
            raise AppError(
                409,
                "This item has already been paid.",
                extra={"existingPayment": serialize_doc(existing_paid)},
            )

    now = utc_now()
    inv_no = f"MS-{now.strftime('%Y%m%d')}-{secrets.token_hex(3).upper()}"
    phone = sanitize(body.get("phone"), 30) or user.get("phone", "")
    address = sanitize(body.get("address"), 200) or "Dhaka, Bangladesh"

    init_res = await initiate_paystation_payment(
        invoice_number=inv_no,
        amount=amount,
        cust_name=user.get("name", "MotoSheba Customer"),
        cust_phone=phone or "01700000000",
        cust_email=user.get("email", "customer@motosheba.com"),
        cust_address=address,
        reference=target_id or inv_no,
        checkout_items=title,
    )
    if not init_res.get("ok"):
        raise AppError(502, init_res.get("error") or "PayStation initiation failed")

    doc = {
        "invoiceNumber": inv_no,
        "userId": user["id"],
        "userName": user.get("name", ""),
        "userEmail": user.get("email", ""),
        "userPhone": phone,
        "purpose": purpose,
        "targetId": target_id,
        "title": title,
        "amount": amount,
        "currency": "BDT",
        "gateway": "paystation",
        "environment": init_res.get("environment", "sandbox"),
        "mode": init_res.get("mode", "local_sandbox_simulator"),
        "paymentUrl": init_res.get("paymentUrl"),
        "status": "initiated",
        "trxId": None,
        "paymentMethod": None,
        "settledAt": None,
        "refund": None,
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["payments"].insert_one(doc)
    doc["_id"] = ins.inserted_id

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="payment.initiate",
        target_id=inv_no,
        target_type="payment",
        details={"amount": amount, "purpose": purpose, "mode": doc["mode"]},
    )
    return serialize_doc(
        {
            "payment": doc,
            "paymentUrl": doc["paymentUrl"],
            "mode": doc["mode"],
            "message": init_res.get("message", "Payment initiated"),
        }
    )


@router.post("/simulate")
async def simulate_payment(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    cfg = get_paystation_config()
    if cfg["hasLiveCreds"]:
        raise AppError(403, "Local payment simulator is disabled while live PayStation credentials are active")

    inv_no = sanitize(body.get("invoiceNumber"), 80)
    outcome = sanitize(body.get("outcome"), 20).lower() or "paid"
    if outcome not in ("paid", "failed", "cancelled"):
        raise AppError(400, "outcome must be 'paid', 'failed', or 'cancelled'")

    payment = await db["payments"].find_one({"invoiceNumber": inv_no})
    if not payment:
        raise AppError(404, "Payment invoice not found")
    if payment.get("userId") != user["id"] and user["role"] != "admin":
        raise AppError(403, "Forbidden")

    now = utc_now()
    trx_id = f"PSTX-{secrets.token_hex(4).upper()}" if outcome == "paid" else None
    method = sanitize(body.get("paymentMethod"), 40) or "bKash (Sandbox)"

    await db["payments"].update_one(
        {"_id": payment["_id"]},
        {
            "$set": {
                "status": outcome,
                "trxId": trx_id,
                "paymentMethod": method,
                "updatedAt": now,
            }
        },
    )
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="payment.simulate",
        target_id=inv_no,
        target_type="payment",
        details={"outcome": outcome, "trxId": trx_id},
    )
    redirect_url = f"/payment-callback?invoice={quote(inv_no)}&status={outcome}"
    if trx_id:
        redirect_url += f"&trx_id={quote(trx_id)}"
    return {"ok": True, "redirectUrl": redirect_url, "trxId": trx_id, "status": outcome}


@router.get("/verify")
async def verify_payment(
    invoice: str | None = Query(default=None),
    invoice_number: str | None = Query(default=None),
    trx_id: str | None = Query(default=None),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    inv_no = sanitize(invoice or invoice_number, 80)
    if not inv_no:
        raise AppError(400, "invoice parameter is required")

    payment = await db["payments"].find_one({"invoiceNumber": inv_no})
    if not payment:
        raise AppError(404, "Payment record not found")

    remote = await verify_paystation_transaction(inv_no)
    verified_remotely = bool(remote.get("verifiedRemotely"))

    if verified_remotely and remote.get("ok"):
        new_status = remote.get("status", payment.get("status"))
        now = utc_now()
        updates: dict[str, Any] = {
            "status": new_status,
            "verifiedAt": now,
            "updatedAt": now,
        }
        if remote.get("trxId"):
            updates["trxId"] = remote["trxId"]
        elif trx_id and not payment.get("trxId"):
            updates["trxId"] = sanitize(trx_id, 80)
        if remote.get("paymentMethod"):
            updates["paymentMethod"] = remote["paymentMethod"]

        await db["payments"].update_one({"_id": payment["_id"]}, {"$set": updates})
        payment = await db["payments"].find_one({"_id": payment["_id"]})
        assert payment is not None

    if payment.get("status") == "paid":
        await propagate_paid_status(db, payment)
        payment = await db["payments"].find_one({"_id": payment["_id"]})

    return serialize_doc({"payment": payment, "verifiedRemotely": verified_remotely})


@router.post("/webhook")
async def paystation_webhook(
    request: Request,
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    try:
        body = await request.json()
    except Exception:
        body = {}
    inv_no = sanitize(
        body.get("invoice_number")
        or body.get("invoiceNumber")
        or request.query_params.get("invoice_number")
        or request.query_params.get("invoice"),
        80,
    )
    if not inv_no:
        raise AppError(400, "invoice_number is required")

    payment = await db["payments"].find_one({"invoiceNumber": inv_no})
    if not payment:
        raise AppError(404, "Payment record not found")

    cfg = get_paystation_config()
    if not cfg["hasLiveCreds"]:
        return {
            "ok": True,
            "verifiedRemotely": False,
            "message": "Webhook received in local simulator mode; payload ignored without remote verification.",
            "status": payment.get("status"),
        }

    remote = await verify_paystation_transaction(inv_no)
    if remote.get("verifiedRemotely") and remote.get("ok"):
        now = utc_now()
        await db["payments"].update_one(
            {"_id": payment["_id"]},
            {
                "$set": {
                    "status": remote.get("status", payment.get("status")),
                    "trxId": remote.get("trxId") or payment.get("trxId"),
                    "paymentMethod": remote.get("paymentMethod") or payment.get("paymentMethod"),
                    "verifiedAt": now,
                    "updatedAt": now,
                }
            },
        )
        updated = await db["payments"].find_one({"_id": payment["_id"]})
        if updated and updated.get("status") == "paid":
            await propagate_paid_status(db, updated)
        await write_audit_log(
            db,
            actor_role="system",
            action="payment.webhook_verified",
            target_id=inv_no,
            target_type="payment",
            details={"status": (updated or {}).get("status")},
        )
        return {"ok": True, "status": (updated or {}).get("status"), "verifiedRemotely": True}

    return {"ok": False, "status": payment.get("status"), "verifiedRemotely": False}


@router.get("/receipt")
async def get_payment_receipt(
    invoice: str | None = Query(default=None),
    invoiceNumber: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    inv_no = sanitize(invoice or invoiceNumber, 80)
    if not inv_no:
        raise AppError(400, "invoice parameter is required")
    payment = await db["payments"].find_one({"invoiceNumber": inv_no})
    if not payment:
        raise AppError(404, "Payment not found")
    if payment.get("userId") != user["id"] and user["role"] != "admin":
        raise AppError(403, "Forbidden")

    return serialize_doc(
        {
            "receipt": {
                "receiptNumber": f"RCPT-{inv_no}",
                "invoiceNumber": inv_no,
                "trxId": payment.get("trxId"),
                "gateway": payment.get("gateway", "paystation"),
                "environment": payment.get("environment", "sandbox"),
                "mode": payment.get("mode"),
                "status": payment.get("status"),
                "purpose": payment.get("purpose"),
                "title": payment.get("title"),
                "amount": payment.get("amount"),
                "currency": payment.get("currency", "BDT"),
                "paymentMethod": payment.get("paymentMethod"),
                "payer": {
                    "name": payment.get("userName"),
                    "email": payment.get("userEmail"),
                    "phone": payment.get("userPhone"),
                },
                "refund": payment.get("refund"),
                "issuedAt": payment.get("updatedAt") or payment.get("createdAt"),
            }
        }
    )


@router.post("/refund")
async def refund_payment(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_roles(["admin", "garage"])),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    inv_no = sanitize(body.get("invoiceNumber") or body.get("invoice"), 80)
    reason = sanitize(body.get("reason"), 300) or "Authorized refund"
    if not inv_no:
        raise AppError(400, "invoiceNumber is required")

    payment = await db["payments"].find_one({"invoiceNumber": inv_no})
    if not payment:
        raise AppError(404, "Payment not found")
    if payment.get("status") != "paid":
        raise AppError(400, "Only paid transactions can be refunded")

    if user["role"] == "garage":
        target_oid = to_object_id(payment.get("targetId"))
        authorized = False
        if target_oid:
            for col_name in ("invoices", "appointments", "bookings"):
                rec = await db[col_name].find_one({"_id": target_oid})
                if rec and rec.get("garageId") and await assert_garage_access(db, user, rec["garageId"]):
                    authorized = True
                    break
        if not authorized:
            raise AppError(403, "Forbidden: payment does not belong to your garage")

    ref_res = await refund_paystation_transaction(
        invoice_number=inv_no,
        trx_id=payment.get("trxId"),
        refund_amount=float(payment.get("amount") or 0),
        reason=reason,
    )
    if not ref_res.get("ok"):
        raise AppError(502, ref_res.get("error") or ref_res.get("message") or "Refund failed")

    now = utc_now()
    refund_info = {
        "refundId": ref_res.get("refundId"),
        "reason": reason,
        "amount": payment.get("amount"),
        "processedBy": user["id"],
        "processedAt": now,
    }
    await db["payments"].update_one(
        {"_id": payment["_id"]},
        {"$set": {"status": "refunded", "refund": refund_info, "updatedAt": now}},
    )
    updated = await db["payments"].find_one({"_id": payment["_id"]})
    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="payment.refund",
        target_id=inv_no,
        target_type="payment",
        details={"refundId": refund_info["refundId"], "reason": reason},
    )
    return serialize_doc({"ok": True, "payment": updated, "message": ref_res.get("message", "Refunded")})
