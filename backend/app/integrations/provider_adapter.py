from __future__ import annotations

import time
from typing import Any
from app.core.serializers import utc_now


class SimulatedProviderAdapter:
    def __init__(self, provider_doc: dict[str, Any] | None = None) -> None:
        self.provider = provider_doc or {}

    @property
    def is_simulated(self) -> bool:
        return True

    async def submit_application(self, _application: dict[str, Any]) -> dict[str, Any]:
        ts36 = _base36(int(time.time() * 1000))
        name = self.provider.get("name") or "Simulated Partner"
        return {
            "externalRef": f"SIM-{ts36}",
            "status": "under_review",
            "isSimulated": True,
            "message": f"Submitted to {name} (Simulated Sandbox — no live bank/insurer API call).",
            "submittedAt": utc_now(),
        }

    async def check_status(self, external_ref: str) -> dict[str, Any]:
        return {
            "externalRef": external_ref,
            "status": "under_review",
            "isSimulated": True,
            "message": "Simulated partner status check.",
        }


def _base36(num: int) -> str:
    chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    if num == 0:
        return "0"
    out = []
    while num:
        num, rem = divmod(num, 36)
        out.append(chars[rem])
    return "".join(reversed(out))


def get_provider_adapter(provider_doc: dict[str, Any] | None = None) -> SimulatedProviderAdapter:
    return SimulatedProviderAdapter(provider_doc)
