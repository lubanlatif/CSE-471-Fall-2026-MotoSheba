from __future__ import annotations

from typing import Any, Callable, Iterable
from fastapi import Depends, Request
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.security import decode_token, extract_token_from_request
from app.core.serializers import to_object_id


async def get_optional_session(request: Request) -> dict[str, Any] | None:
    token = extract_token_from_request(request)
    if not token:
        return None
    return decode_token(token)


async def get_optional_user(
    request: Request, db: AsyncDatabase = Depends(get_db)
) -> dict[str, Any] | None:
    session = await get_optional_session(request)
    if not session:
        return None
    oid = to_object_id(session["id"])
    if oid is None:
        return None
    db_user = await db["users"].find_one({"_id": oid}, {"passwordHash": 0})
    if not db_user or db_user.get("status") == "suspended":
        return None
    return {
        "id": str(db_user["_id"]),
        "_id": db_user["_id"],
        "email": db_user.get("email", ""),
        "name": db_user.get("name", ""),
        "phone": db_user.get("phone", ""),
        "role": db_user.get("role", "buyer"),
        "verified": bool(db_user.get("verified", False)),
        "status": db_user.get("status", "active"),
    }


async def require_auth(
    request: Request, db: AsyncDatabase = Depends(get_db)
) -> dict[str, Any]:
    session = await get_optional_session(request)
    if not session:
        raise AppError(401, "Authentication required")
    oid = to_object_id(session["id"])
    if oid is None:
        raise AppError(401, "Authentication required")
    db_user = await db["users"].find_one({"_id": oid}, {"passwordHash": 0})
    if not db_user or db_user.get("status") == "suspended":
        raise AppError(403, "Account inactive or suspended")
    return {
        "id": str(db_user["_id"]),
        "_id": db_user["_id"],
        "email": db_user.get("email", ""),
        "name": db_user.get("name", ""),
        "phone": db_user.get("phone", ""),
        "role": db_user.get("role", "buyer"),
        "verified": bool(db_user.get("verified", False)),
        "status": db_user.get("status", "active"),
    }


def require_roles(allowed_roles: Iterable[str]) -> Callable[..., Any]:
    allowed_set = set(allowed_roles)

    async def _checker(user: dict[str, Any] = Depends(require_auth)) -> dict[str, Any]:
        if user["role"] not in allowed_set:
            raise AppError(403, f"Requires role: {', '.join(sorted(allowed_set))}")
        return user

    return _checker
