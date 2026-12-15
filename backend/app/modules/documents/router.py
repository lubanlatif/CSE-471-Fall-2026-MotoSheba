from __future__ import annotations

import secrets
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Body, Depends
from pymongo.asynchronous.database import AsyncDatabase

from app.core.database import get_db
from app.core.dependencies import require_auth
from app.core.exceptions import AppError
from app.core.security import write_audit_log
from app.core.serializers import format_iso, serialize_doc, utc_now
from app.utils.validation import clamp_number, sanitize

router = APIRouter(prefix="/api/documents", tags=["Documents"])


@router.post("/sign", status_code=201)
async def sign_document_upload(
    body: dict[str, Any] = Body(default_factory=dict),
    user: dict[str, Any] = Depends(require_auth),
    db: AsyncDatabase = Depends(get_db),
) -> dict[str, Any]:
    if not body.get("consent"):
        raise AppError(400, "Explicit user consent is required before uploading sensitive documents")

    file_name = sanitize(body.get("fileName"), 160) or "document.pdf"
    doc_type = sanitize(body.get("docType"), 60) or "supporting_document"
    retention_days = int(clamp_number(body.get("retentionDays", 14), 1, 30, 14))

    now = utc_now()
    expires_at = now + timedelta(days=retention_days)
    token = secrets.token_hex(16)
    signed_url = sanitize(body.get("fileUrl"), 500) or f"/uploads/signed/{token}/{file_name}"

    doc = {
        "ownerId": user["id"],
        "applicationId": sanitize(body.get("applicationId"), 60) or None,
        "fileName": file_name,
        "docType": doc_type,
        "consentGiven": True,
        "consentAt": now,
        "retentionDays": retention_days,
        "signedUploadUrl": signed_url,
        "expiresAt": expires_at,
        "createdAt": now,
    }
    ins = await db["documents"].insert_one(doc)
    doc["_id"] = ins.inserted_id

    await write_audit_log(
        db,
        actor_id=user["id"],
        actor_role=user["role"],
        action="document.sign",
        target_id=str(ins.inserted_id),
        target_type="document",
        details={"docType": doc_type, "retentionDays": retention_days},
    )
    return serialize_doc(
        {
            "document": doc,
            "signedUploadUrl": signed_url,
            "expiresAt": format_iso(expires_at),
            "notice": f"Document consent recorded. Automatically scheduled for TTL expiry in {retention_days} days.",
        }
    )
