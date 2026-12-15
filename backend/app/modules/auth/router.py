from __future__ import annotations

from typing import Any
from fastapi import APIRouter, Body, Depends, Response
from fastapi.responses import JSONResponse
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import require_auth
from app.core.exceptions import AppError
from app.core.security import (
    VALID_ROLES,
    clear_auth_cookie,
    hash_password,
    set_auth_cookie,
    sign_token,
    verify_password,
    write_audit_log,
)
from app.core.serializers import serialize_doc, to_object_id, utc_now
from app.utils.validation import is_valid_email, sanitize

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


@router.post("/register", status_code=201)
async def register(
    body: dict[str, Any] = Body(default_factory=dict),
    db: AsyncDatabase = Depends(get_db),
) -> JSONResponse:
    email = sanitize(body.get("email"), 160).lower()
    password = str(body.get("password") or "")
    name = sanitize(body.get("name"), 120)
    phone = sanitize(body.get("phone"), 30)
    requested_role = sanitize(body.get("role"), 30).lower() or "buyer"

    if not is_valid_email(email):
        raise AppError(400, "Valid email is required")
    if len(password) < 6:
        raise AppError(400, "Password must be at least 6 characters")
    if not name:
        raise AppError(400, "Full name is required")
    if requested_role == "admin":
        raise AppError(403, "Admin accounts cannot be self-registered")

    role = requested_role if requested_role in VALID_ROLES else "buyer"

    existing = await db["users"].find_one({"email": email})
    if existing:
        raise AppError(409, "An account with this email already exists")

    now = utc_now()
    user_doc = {
        "email": email,
        "passwordHash": hash_password(password),
        "name": name,
        "phone": phone,
        "role": role,
        "status": "active",
        "verified": role == "buyer",
        "createdAt": now,
        "updatedAt": now,
    }
    ins = await db["users"].insert_one(user_doc)
    user_id = str(ins.inserted_id)

    await db["profiles"].insert_one(
        {
            "userId": user_id,
            "businessName": sanitize(body.get("businessName"), 140),
            "licenseNo": sanitize(body.get("licenseNo"), 80),
            "city": sanitize(body.get("city"), 60) or "Dhaka",
            "bio": sanitize(body.get("bio"), 400),
            "verificationStatus": "verified" if role == "buyer" else "pending",
            "createdAt": now,
            "updatedAt": now,
        }
    )

    user_doc["_id"] = ins.inserted_id
    token = sign_token(user_doc)

    await write_audit_log(
        db,
        actor_id=user_id,
        actor_role=role,
        action="user.register",
        target_id=user_id,
        target_type="user",
        details={"email": email, "role": role},
    )

    resp = JSONResponse(
        status_code=201,
        content={
            "user": {
                "id": user_id,
                "email": email,
                "name": name,
                "phone": phone,
                "role": role,
                "verified": user_doc["verified"],
            }
        },
    )
    set_auth_cookie(resp, token)
    return resp


@router.post("/login")
async def login(
    body: dict[str, Any] = Body(default_factory=dict),
    db: AsyncDatabase = Depends(get_db),
) -> JSONResponse:
    email = sanitize(body.get("email"), 160).lower()
    password = str(body.get("password") or "")

    if not email or not password:
        raise AppError(400, "Email and password are required")

    user = await db["users"].find_one({"email": email})
    if not user or not verify_password(password, user.get("passwordHash", "")):
        raise AppError(401, "Invalid email or password")

    if user.get("status") == "suspended":
        raise AppError(403, "This account has been suspended")

    token = sign_token(user)
    user_id = str(user["_id"])

    await write_audit_log(
        db,
        actor_id=user_id,
        actor_role=user.get("role"),
        action="user.login",
        target_id=user_id,
        target_type="user",
    )

    resp = JSONResponse(
        status_code=200,
        content={
            "user": {
                "id": user_id,
                "email": user.get("email", ""),
                "name": user.get("name", ""),
                "phone": user.get("phone", ""),
                "role": user.get("role", "buyer"),
                "verified": bool(user.get("verified", False)),
            }
        },
    )
    set_auth_cookie(resp, token)
    return resp


@router.post("/logout")
async def logout(response: Response) -> dict[str, bool]:
    clear_auth_cookie(response)
    return {"ok": True}


@router.get("/me")
async def get_me(
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    profile = await db["profiles"].find_one({"userId": user["id"]})
    return serialize_doc({"user": user, "profile": profile})


@router.patch("/me")
async def update_me(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    now = utc_now()
    user_updates: dict[str, Any] = {"updatedAt": now}
    if body.get("name"):
        user_updates["name"] = sanitize(body.get("name"), 120)
    if "phone" in body:
        user_updates["phone"] = sanitize(body.get("phone"), 30)

    oid = to_object_id(user["id"])
    await db["users"].update_one({"_id": oid}, {"$set": user_updates})

    profile_updates: dict[str, Any] = {"updatedAt": now}
    for field, max_len in (("businessName", 140), ("licenseNo", 80), ("city", 60), ("bio", 400)):
        if field in body:
            profile_updates[field] = sanitize(body.get(field), max_len)
    if body.get("requestVerification"):
        profile_updates["verificationStatus"] = "pending"

    await db["profiles"].update_one(
        {"userId": user["id"]},
        {"$set": profile_updates, "$setOnInsert": {"createdAt": now}},
        upsert=True,
    )
    profile = await db["profiles"].find_one({"userId": user["id"]})

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="profile.update",
        target_id=user["id"],
        target_type="profile",
    )
    return serialize_doc({"ok": True, "profile": profile})
