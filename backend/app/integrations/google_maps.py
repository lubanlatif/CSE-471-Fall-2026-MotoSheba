from __future__ import annotations

import math
from typing import Any
from urllib.parse import quote

import httpx

from app.core.config import settings

BD_CITY_COORDS: dict[str, dict[str, Any]] = {
    "dhaka": {"lat": 23.8103, "lng": 90.4125, "label": "Dhaka"},
    "gulshan": {"lat": 23.7925, "lng": 90.4078, "label": "Gulshan, Dhaka"},
    "banani": {"lat": 23.7937, "lng": 90.4066, "label": "Banani, Dhaka"},
    "tejgaon": {"lat": 23.7639, "lng": 90.4006, "label": "Tejgaon, Dhaka"},
    "dhanmondi": {"lat": 23.7461, "lng": 90.3742, "label": "Dhanmondi, Dhaka"},
    "uttara": {"lat": 23.8759, "lng": 90.3795, "label": "Uttara, Dhaka"},
    "mirpur": {"lat": 23.8223, "lng": 90.3654, "label": "Mirpur, Dhaka"},
    "chattogram": {"lat": 22.3569, "lng": 91.7832, "label": "Chattogram"},
    "chittagong": {"lat": 22.3569, "lng": 91.7832, "label": "Chattogram"},
    "agrabad": {"lat": 22.3237, "lng": 91.8124, "label": "Agrabad, Chattogram"},
    "sylhet": {"lat": 24.8949, "lng": 91.8687, "label": "Sylhet"},
    "rajshahi": {"lat": 24.3745, "lng": 88.6042, "label": "Rajshahi"},
    "khulna": {"lat": 22.8456, "lng": 89.5403, "label": "Khulna"},
}


def get_google_maps_config() -> dict[str, Any]:
    api_key = (settings.GOOGLE_MAPS_API_KEY or "").strip()
    has_live = bool(api_key)
    return {
        "apiKey": api_key if has_live else "",
        "hasLiveKey": has_live,
        "mode": "google_maps_platform" if has_live else "openstreetmap_leaflet_fallback",
    }


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lng / 2) ** 2
    )
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return round(r * c, 2)


async def geocode_location(query: str) -> dict[str, Any] | None:
    q = (query or "").strip().lower()
    if not q:
        return None
    for key, val in BD_CITY_COORDS.items():
        if key in q or q in key:
            return {**val, "source": "local_bd_gazetteer"}

    cfg = get_google_maps_config()
    if not cfg["hasLiveKey"]:
        return None

    try:
        url = (
            f"https://maps.googleapis.com/maps/api/geocode/json"
            f"?address={quote(query + ', Bangladesh')}&key={quote(cfg['apiKey'])}"
        )
        async with httpx.AsyncClient(timeout=8.0) as client:
            res = await client.get(url)
        data = res.json() if res.content else {}
        if data.get("status") == "OK" and data.get("results"):
            top = data["results"][0]
            loc = top["geometry"]["location"]
            return {
                "lat": loc["lat"],
                "lng": loc["lng"],
                "label": top.get("formatted_address", query),
                "source": "google_maps_geocode",
            }
    except Exception:
        return None
    return None


def build_directions_url(
    dest_lat: float,
    dest_lng: float,
    origin_lat: float | None = None,
    origin_lng: float | None = None,
) -> str:
    base = f"https://www.google.com/maps/dir/?api=1&destination={dest_lat},{dest_lng}&travelmode=driving"
    if origin_lat is not None and origin_lng is not None:
        return f"{base}&origin={origin_lat},{origin_lng}"
    return base
