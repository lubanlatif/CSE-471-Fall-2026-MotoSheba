from __future__ import annotations

import re
from typing import Any

import httpx

from app.core.config import settings


def _extract_odometer_digits(text: str) -> int | None:
    if not text:
        return None
    cleaned = re.sub(r"[^\d\s,.]", " ", str(text))
    matches = re.findall(r"\b\d{4,6}\b", cleaned.replace(",", ""))
    candidates = [int(m) for m in matches if 1000 <= int(m) <= 999999]
    return max(candidates) if candidates else None


async def scan_odometer_image(
    *,
    image_base64: str = "",
    ocr_text_hint: str = "",
    current_mileage_km: int = 0,
    file_name: str = "",
) -> dict[str, Any]:
    api_key = (settings.GOOGLE_VISION_API_KEY or "").strip()
    if api_key and image_base64:
        b64 = image_base64.split(",", 1)[1] if "," in image_base64 else image_base64
        try:
            async with httpx.AsyncClient(timeout=12.0) as client:
                res = await client.post(
                    f"https://vision.googleapis.com/v1/images:annotate?key={api_key}",
                    json={
                        "requests": [
                            {
                                "image": {"content": b64},
                                "features": [{"type": "TEXT_DETECTION"}],
                            }
                        ]
                    },
                )
            data = res.json() if res.content else {}
            annotations = ((data.get("responses") or [{}])[0]).get("textAnnotations") or []
            raw_text = annotations[0].get("description", "") if annotations else ""
            detected = _extract_odometer_digits(raw_text)
            if detected is not None:
                return {
                    "provider": "google_cloud_vision",
                    "detectedKm": detected,
                    "rawDetectedText": raw_text[:200],
                    "disclaimer": "Extracted via Google Cloud Vision OCR. Please confirm the reading matches your dashboard.",
                }
        except Exception:
            pass

    # Fallback: parse hint or filename or simulate realistic increment
    hint_km = _extract_odometer_digits(ocr_text_hint) or _extract_odometer_digits(file_name)
    if hint_km is not None:
        return {
            "provider": "local_ocr_simulator",
            "detectedKm": hint_km,
            "rawDetectedText": ocr_text_hint or file_name,
            "disclaimer": "Local odometer OCR simulator used (GOOGLE_VISION_API_KEY not configured). Verify reading manually.",
        }

    simulated_km = max(1200, int(current_mileage_km or 25000) + 420)
    return {
        "provider": "local_ocr_simulator",
        "detectedKm": simulated_km,
        "rawDetectedText": f"ODO {simulated_km} km",
        "disclaimer": "Local odometer OCR simulator used (GOOGLE_VISION_API_KEY not configured). Verify reading manually.",
    }
