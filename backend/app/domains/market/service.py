"""Live FX rates via Frankfurter (ECB) with 6-hour process cache and graceful fallback."""

from __future__ import annotations

import time
from typing import Any

import httpx

from app.core.config import get_settings

_FX_CACHE_TTL_SECONDS = 6 * 3600
_FX_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}

_FALLBACK_RATES_FROM_INR: dict[str, float] = {
    "USD": 0.0119,
    "EUR": 0.0110,
    "GBP": 0.0094,
    "SGD": 0.0159,
    "AED": 0.0437,
}


def _fallback_payload(base: str) -> dict[str, Any]:
    if base == "INR":
        rates = dict(_FALLBACK_RATES_FROM_INR)
    else:
        rates = {"INR": 84.0, "USD": 1.0, "EUR": 0.92, "GBP": 0.79, "SGD": 1.34, "AED": 3.67}
        rates.pop(base, None)
    return {
        "base": base,
        "date": "fallback",
        "rates": rates,
        "source": "static_fallback",
        "stale": True,
    }


async def get_fx_rates(base: str = "INR") -> dict[str, Any]:
    """Fetch reference FX rates from Frankfurter API with 6-hour in-memory cache."""
    ccy = base.strip().upper()[:3]
    now = time.monotonic()
    cached = _FX_CACHE.get(ccy)
    if cached is not None and (now - cached[0]) < _FX_CACHE_TTL_SECONDS:
        return cached[1]

    settings = get_settings()
    if settings.app_env == "test":
        return _fallback_payload(ccy)

    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(
                "https://api.frankfurter.app/latest",
                params={"from": ccy, "to": "USD,EUR,GBP,SGD,INR"},
            )
            if resp.status_code == 200:
                data = resp.json()
                rates = dict(data.get("rates") or {})
                # Frankfurter omits AED; derive from USD peg (1 USD = 3.6725 AED) when USD present.
                if ccy != "AED" and "USD" in rates:
                    rates["AED"] = round(float(rates["USD"]) * 3.6725, 4)
                payload: dict[str, Any] = {
                    "base": ccy,
                    "date": str(data.get("date") or ""),
                    "rates": rates,
                    "source": "ecb_frankfurter",
                    "stale": False,
                }
                _FX_CACHE[ccy] = (now, payload)
                return payload
    except Exception:
        pass

    return _fallback_payload(ccy)
