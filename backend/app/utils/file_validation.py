from __future__ import annotations

import os
import re
from typing import Any
from app.core.serializers import utc_now

ALLOWED_MIME_TYPES = {
    "application/pdf",
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
}

ALLOWED_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png", ".webp"}
MAX_FILE_BYTES = 5 * 1024 * 1024  # 5 MB

_DATA_URL_RE = re.compile(r"^data:([a-z0-9.+/-]+);base64,", re.IGNORECASE)


def validate_attachment(doc: Any) -> dict[str, Any]:
    if not isinstance(doc, dict):
        return {"ok": False, "error": "Invalid document object"}

    name = str(doc.get("name") or doc.get("fileName") or "").strip()[:180]
    if not name:
        return {"ok": False, "error": "Document file name is required"}

    _, ext = os.path.splitext(name.lower())
    if ext not in ALLOWED_EXTENSIONS:
        return {
            "ok": False,
            "error": f"Unsupported file extension ({ext or 'none'}). Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        }

    mime = str(doc.get("mimeType") or doc.get("type") or "").strip().lower()
    if mime and mime not in ALLOWED_MIME_TYPES:
        return {
            "ok": False,
            "error": f"Unsupported MIME type ({mime}). Allowed: PDF, JPEG, PNG, WEBP",
        }

    url = str(doc.get("url") or doc.get("dataUrl") or "").strip()
    if url:
        is_http = url.startswith("http://") or url.startswith("https://")
        is_local = url.startswith("/uploads/")
        is_data = url.startswith("data:")
        if not (is_http or is_local or is_data):
            return {"ok": False, "error": "Invalid document URL or data URI"}
        if is_data:
            match = _DATA_URL_RE.match(url)
            if not match or match.group(1).lower() not in ALLOWED_MIME_TYPES:
                return {"ok": False, "error": "Data URI MIME type is not allowed"}
            b64_part = url.split(",", 1)[1] if "," in url else ""
            approx_bytes = int((len(b64_part) * 3) / 4)
            if approx_bytes > MAX_FILE_BYTES:
                return {"ok": False, "error": "Uploaded file exceeds 5 MB limit"}

    raw_size = doc.get("sizeBytes") or doc.get("size") or 0
    try:
        size_bytes = int(raw_size)
    except (TypeError, ValueError):
        size_bytes = 0
    if size_bytes < 0 or size_bytes > MAX_FILE_BYTES:
        return {"ok": False, "error": "File size exceeds 5 MB maximum limit"}

    return {
        "ok": True,
        "document": {
            "name": name,
            "docType": str(doc.get("docType") or doc.get("category") or "supporting_document").strip()[:80],
            "mimeType": mime or ("application/pdf" if ext == ".pdf" else f"image/{ext.lstrip('.')}"),
            "sizeBytes": size_bytes,
            "url": url[:200_000],
            "uploadedAt": utc_now(),
            "verificationStatus": "pending_verification",
            "verifiedBy": None,
            "verifiedAt": None,
        },
    }


def validate_attachment_list(items: Any, max_count: int = 10) -> dict[str, Any]:
    if not items:
        return {"ok": True, "documents": []}
    if not isinstance(items, list):
        return {"ok": False, "error": "documents must be an array"}
    if len(items) > max_count:
        return {"ok": False, "error": f"Maximum {max_count} documents allowed per submission"}

    validated: list[dict[str, Any]] = []
    for raw in items:
        res = validate_attachment(raw)
        if not res["ok"]:
            return res
        validated.append(res["document"])
    return {"ok": True, "documents": validated}
