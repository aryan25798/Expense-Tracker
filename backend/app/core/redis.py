"""Async Redis health probe supporting redis://, rediss://, and Upstash REST."""

from __future__ import annotations

import time
from typing import Any

import httpx
from redis.asyncio import from_url

from app.core.config import get_settings


async def check_redis_health() -> dict[str, Any]:
    """Ping Redis when enabled and configured, without crashing on outages."""
    settings = get_settings()
    if not settings.redis_enabled:
        return {"status": "disabled", "latency_ms": None}

    rest_url = settings.upstash_redis_rest_url.strip().rstrip("/")
    rest_token = settings.upstash_redis_rest_token.strip()
    if rest_url and rest_token:
        start = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=3.0) as http_client:
                response = await http_client.get(
                    f"{rest_url}/ping",
                    headers={"Authorization": f"Bearer {rest_token}"},
                )
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
            ok = response.status_code == 200 and response.json().get("result") == "PONG"
            return {
                "status": "ok" if ok else "unhealthy",
                "latency_ms": latency_ms,
                "mode": "upstash_rest",
            }
        except Exception as exc:
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
            return {
                "status": "unhealthy",
                "latency_ms": latency_ms,
                "mode": "upstash_rest",
                "error": type(exc).__name__,
            }

    if not settings.redis_url.strip():
        return {"status": "unconfigured", "latency_ms": None}

    start = time.perf_counter()
    client = from_url(
        settings.redis_url.strip(),
        socket_connect_timeout=3,
        socket_timeout=3,
        decode_responses=True,
    )
    try:
        pong = await client.ping()
        latency_ms = round((time.perf_counter() - start) * 1000, 2)
        return {"status": "ok" if pong else "unhealthy", "latency_ms": latency_ms}
    except Exception as exc:
        latency_ms = round((time.perf_counter() - start) * 1000, 2)
        return {"status": "unhealthy", "latency_ms": latency_ms, "error": type(exc).__name__}
    finally:
        await client.aclose()
