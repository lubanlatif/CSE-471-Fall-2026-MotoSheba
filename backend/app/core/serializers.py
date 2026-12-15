from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from bson import ObjectId


def to_object_id(val: Any) -> ObjectId | None:
    if val is None:
        return None
    if isinstance(val, ObjectId):
        return val
    if isinstance(val, str) and len(val) == 24 and ObjectId.is_valid(val):
        return ObjectId(val)
    return None


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def format_iso(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def serialize_doc(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, datetime):
        return format_iso(value)
    if isinstance(value, dict):
        return {k: serialize_doc(v) for k, v in value.items()}
    if isinstance(value, list):
        return [serialize_doc(v) for v in value]
    if isinstance(value, tuple):
        return [serialize_doc(v) for v in value]
    return value
