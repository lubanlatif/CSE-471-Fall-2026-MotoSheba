from __future__ import annotations

import math
import time
from fastapi import Request
from app.core.exceptions import AppError

_buckets: dict[str, list[float]] = {}


def check_rate_limit(key: str, window_ms: int = 60_000, max_requests: int = 30) -> dict[str, int | bool]:
    now = time.time() * 1000.0
    cutoff = now - window_ms
    arr = [t for t in _buckets.get(key, []) if t > cutoff]
    if len(arr) >= max_requests:
        _buckets[key] = arr
        retry_after = max(1, math.ceil((arr[0] + window_ms - now) / 1000.0))
        return {"allowed": False, "remaining": 0, "retryAfterSec": retry_after}
    arr.append(now)
    _buckets[key] = arr
    return {"allowed": True, "remaining": max_requests - len(arr), "retryAfterSec": 0}


def enforce_rate_limit(request: Request, scope: str, window_ms: int = 60_000, max_requests: int = 30) -> None:
    fwd = request.headers.get("x-forwarded-for", "")
    ip = fwd.split(",")[0].strip() if fwd else (
        request.headers.get("x-real-ip")
        or (request.client.host if request.client else "local")
    )
    result = check_rate_limit(f"{scope}:{ip}", window_ms=window_ms, max_requests=max_requests)
    if not result["allowed"]:
        raise AppError(
            429,
            f"Too many requests. Please retry in {result['retryAfterSec']}s.",
            extra={"retryAfterSec": result["retryAfterSec"]},
        )
