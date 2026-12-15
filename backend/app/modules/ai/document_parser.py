from __future__ import annotations

import re
import unicodedata
from datetime import date
from typing import Any

MAX_OCR_TEXT_LENGTH = 50_000

DOCUMENT_TYPES: dict[str, list[str]] = {
    "registration_certificate": ["registrationNo", "chassisNo", "ownerName"],
    "tax_token": ["registrationNo", "expiryDate"],
    "fitness_certificate": ["registrationNo", "expiryDate"],
}

_BENGALI_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")


class DocumentInputError(Exception):
    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def normalize_ocr_text(raw: str) -> str:
    text = unicodedata.normalize("NFKC", str(raw or ""))
    return text.translate(_BENGALI_DIGITS)


def _valid_iso_date(raw: str) -> str | None:
    s = raw.strip().replace("/", "-")
    m1 = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})$", s)
    if m1:
        y, mo, d = int(m1.group(1)), int(m1.group(2)), int(m1.group(3))
        try:
            return date(y, mo, d).isoformat()
        except ValueError:
            return None
    m2 = re.match(r"^(\d{1,2})-(\d{1,2})-(\d{4})$", s)
    if m2:
        d, mo, y = int(m2.group(1)), int(m2.group(2)), int(m2.group(3))
        try:
            return date(y, mo, d).isoformat()
        except ValueError:
            return None
    return None


def _extract_candidates(text: str, patterns: list[str]) -> list[str]:
    found: list[str] = []
    for pat in patterns:
        for m in re.finditer(pat, text, flags=re.IGNORECASE | re.MULTILINE):
            val = (m.group(1) if m.lastindex else m.group(0)).strip()
            if val and val not in found:
                found.append(val)
    return found


def parse_vehicle_document(document_type: str, raw_text: str) -> dict[str, Any]:
    text = normalize_ocr_text(raw_text)
    required = DOCUMENT_TYPES.get(document_type, ["registrationNo"])

    reg_cands = _extract_candidates(
        text,
        [
            r"(?:registration(?:\s*no\.?|\s*number)?|reg(?:\s*no\.?)?|রেজিস্ট্রেশন(?:\s*নং)?)\s*[:\-][ \t]*([A-Za-z0-9\- ]{5,35})",
            r"\b((?:DHAKA|CHATTOGRAM|CHITTAGONG|SYLHET|KHULNA|RAJSHAHI)[ \t]+METRO[\- ]+[A-Z]{1,3}[\- ]+\d{2}[\- ]+\d{4})\b",
        ],
    )
    chassis_cands = _extract_candidates(
        text,
        [
            r"(?:chassis(?:\s*no\.?|\s*number)?|vin|চ্যাসিস(?:\s*নং)?)\s*[:\-]\s*([A-Z0-9\-]{8,25})",
        ],
    )
    owner_cands = _extract_candidates(
        text,
        [
            r"(?:owner(?:\s*name)?|name\s*of\s*owner|মালিকের\s*নাম)\s*[:\-]\s*([^\n\r,;]{2,80})",
        ],
    )
    issue_raw = _extract_candidates(
        text,
        [r"(?:issue\s*date|issued\s*on|ইস্যু\s*তারিখ)\s*[:\-]\s*(\d{1,4}[-/]\d{1,2}[-/]\d{1,4})"],
    )
    expiry_raw = _extract_candidates(
        text,
        [r"(?:expiry\s*date|valid\s*(?:upto|until|till)|মেয়াদ\s*উত্তীর্ণ)\s*[:\-]\s*(\d{1,4}[-/]\d{1,2}[-/]\d{1,4})"],
    )

    issue_cands = [d for r in issue_raw if (d := _valid_iso_date(r))]
    expiry_cands = [d for r in expiry_raw if (d := _valid_iso_date(r))]

    field_map = {
        "registrationNo": [c.upper() for c in reg_cands],
        "chassisNo": [c.upper() for c in chassis_cands],
        "ownerName": owner_cands,
        "issueDate": issue_cands,
        "expiryDate": expiry_cands,
    }

    extracted: dict[str, Any] = {}
    flags: list[dict[str, Any]] = []

    for fld, cands in field_map.items():
        unique = list(dict.fromkeys(cands))
        if len(unique) == 1:
            extracted[fld] = unique[0]
        elif len(unique) > 1:
            extracted[fld] = unique[0]
            flags.append(
                {
                    "code": f"AMBIGUOUS_{fld}",
                    "severity": "medium",
                    "label": "For human review",
                    "message": f"Multiple conflicting values detected for {fld}: {', '.join(unique[:3])}",
                }
            )
        else:
            extracted[fld] = None
            if fld in required:
                flags.append(
                    {
                        "code": f"UNREADABLE_{fld}",
                        "severity": "medium",
                        "label": "For human review",
                        "message": f"Required field '{fld}' could not be reliably extracted from OCR text.",
                    }
                )

    return {
        "documentType": document_type,
        "source": "tesseract_browser",
        "extracted": extracted,
        "flags": flags,
    }


def extract_scanned_document(body: dict[str, Any]) -> dict[str, Any]:
    doc_type = str(body.get("documentType") or "").strip()
    if doc_type not in DOCUMENT_TYPES:
        raise DocumentInputError(
            400,
            f"Unsupported documentType. Allowed: {', '.join(DOCUMENT_TYPES.keys())}",
        )
    if body.get("consent") is not True:
        raise DocumentInputError(400, "Explicit user consent (consent: true) is required for OCR extraction")

    ocr_text = body.get("ocrText")
    if not isinstance(ocr_text, str):
        raise DocumentInputError(400, "ocrText must be a string")
    if len(ocr_text) > MAX_OCR_TEXT_LENGTH:
        raise DocumentInputError(413, f"ocrText exceeds maximum allowed length of {MAX_OCR_TEXT_LENGTH} characters")
    if not re.search(r"[A-Za-z0-9\u0980-\u09FF]", ocr_text):
        raise DocumentInputError(422, "ocrText contains no readable alphanumeric or Bengali characters")

    return parse_vehicle_document(doc_type, ocr_text)
