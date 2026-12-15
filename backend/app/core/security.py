from __future__ import annotations

from datetime import timedelta
from typing import Any
from urllib.parse import quote, unquote

import bcrypt
import jwt
from fastapi import Request, Response
from pymongo.asynchronous.database import AsyncDatabase

from app.core.config import settings
from app.core.logging import logger
from app.core.serializers import to_object_id, utc_now

COOKIE_NAME = "ms_token"
TOKEN_MAX_AGE_SECONDS = 7 * 24 * 60 * 60  # 7 days
JWT_ALGORITHM = "HS256"
VALID_ROLES = ("buyer", "seller", "dealer", "garage", "mechanic", "provider", "admin")


def hash_password(plain: str) -> str:
    salt = bcrypt.gensalt(rounds=10)
    return bcrypt.hashpw(str(plain).encode("utf-8"), salt).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    if not hashed:
        return False
    try:
        return bcrypt.checkpw(str(plain).encode("utf-8"), str(hashed).encode("utf-8"))
    except Exception:
        return False


def sign_token(user: dict[str, Any]) -> str:
    now = utc_now()
    payload = {
        "sub": str(user.get("_id") or user.get("id")),
        "email": user.get("email", ""),
        "name": user.get("name", "") or "",
        "role": user.get("role", "buyer"),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=TOKEN_MAX_AGE_SECONDS)).timestamp()),
    }
    return jwt.encode(payload, settings.JWT_SECRET, algorithm=JWT_ALGORITHM)


def decode_token(token: str) -> dict[str, Any] | None:
    try:
        decoded = jwt.decode(token, settings.JWT_SECRET, algorithms=[JWT_ALGORITHM])
        return {
            "id": str(decoded.get("sub", "")),
            "email": decoded.get("email", ""),
            "name": decoded.get("name", ""),
            "role": decoded.get("role", "buyer"),
        }
    except jwt.PyJWTError:
        return None


def extract_token_from_request(request: Request) -> str | None:
    raw_cookie = request.cookies.get(COOKIE_NAME)
    if raw_cookie:
        return unquote(raw_cookie)
    auth_header = request.headers.get("authorization") or ""
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    return None


def set_auth_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=COOKIE_NAME,
        value=quote(token, safe=""),
        httponly=True,
        path="/",
        samesite="lax",
        max_age=TOKEN_MAX_AGE_SECONDS,
        secure=settings.is_production,
    )


def clear_auth_cookie(response: Response) -> None:
    response.set_cookie(
        key=COOKIE_NAME,
        value="",
        httponly=True,
        path="/",
        samesite="lax",
        max_age=0,
        secure=settings.is_production,
    )


async def write_audit_log(
    db: AsyncDatabase,
    *,
    actor_id: str | None = None,
    actor_role: str | None = None,
    action: str,
    target_id: Any = None,
    target_type: str | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    try:
        await db["auditLogs"].insert_one(
            {
                "actorId": actor_id,
                "actorRole": actor_role,
                "action": action,
                "targetId": str(target_id) if target_id is not None else None,
                "targetType": target_type,
                "details": details or {},
                "at": utc_now(),
            }
        )
    except Exception as exc:
        logger.error("Failed to write audit log: %s", exc)


async def assert_garage_access(db: AsyncDatabase, user: dict[str, Any], garage_id: Any) -> bool:
    if not user or not garage_id:
        return False
    if user.get("role") == "admin":
        return True
    gid_str = str(garage_id)
    gid_oid = to_object_id(gid_str)
    if gid_oid is not None:
        garage = await db["garages"].find_one({"_id": gid_oid, "ownerId": user["id"]})
        if garage:
            return True
    mech = await db["mechanics"].find_one(
        {"garageId": gid_str, "userId": user["id"], "active": {"$ne": False}}
    )
    return mech is not None


async def get_accessible_garage_ids(db: AsyncDatabase, user: dict[str, Any]) -> list[str]:
    if not user:
        return []
    owned = await db["garages"].find({"ownerId": user["id"]}, {"_id": 1}).to_list(length=100)
    assigned = await db["mechanics"].find(
        {"userId": user["id"], "active": {"$ne": False}}, {"garageId": 1}
    ).to_list(length=100)
    ids: set[str] = {str(g["_id"]) for g in owned}
    for m in assigned:
        if m.get("garageId"):
            ids.add(str(m["garageId"]))
    return list(ids)
