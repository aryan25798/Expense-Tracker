"""Sliding-window rate limiting middleware protecting auth and financial endpoints."""

from __future__ import annotations

import threading
import time
from collections import deque

import httpx
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from app.core.config import get_settings
from app.core.logging import correlation_id_var


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding window rate limiter (Redis upgradeable)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[tuple[str, str], deque[float]] = {}

    def check(
        self, key: tuple[str, str], *, limit: int, window_seconds: float = 60.0
    ) -> tuple[bool, int, int]:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            dq = self._buckets.setdefault(key, deque())
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                retry_after = max(1, int(window_seconds - (now - dq[0])) + 1)
                return False, 0, retry_after
            dq.append(now)
            remaining = max(0, limit - len(dq))
            return True, remaining, 0

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


rate_limiter = SlidingWindowRateLimiter()


async def _check_upstash_rate_limit(
    client_ip: str, bucket: str, limit: int, window_seconds: int = 60
) -> tuple[bool, int, int] | None:
    """Distributed Upstash Redis REST fixed-window counter. Returns None if unavailable."""
    settings = get_settings()
    if (
        settings.app_env == "test"
        or not settings.upstash_redis_rest_url
        or not settings.upstash_redis_rest_token
    ):
        return None
    minute_bucket = int(time.time() // window_seconds)
    redis_key = f"pfcc:rl:{bucket}:{client_ip}:{minute_bucket}"
    try:
        async with httpx.AsyncClient(timeout=1.5) as client:
            resp = await client.post(
                f"{settings.upstash_redis_rest_url.rstrip('/')}/pipeline",
                headers={"Authorization": f"Bearer {settings.upstash_redis_rest_token}"},
                json=[
                    ["INCR", redis_key],
                    ["EXPIRE", redis_key, window_seconds + 5],
                ],
            )
            if resp.status_code != 200:
                return None
            payload = resp.json()
            count = int(payload[0]["result"])
            if count > limit:
                retry_after = max(1, window_seconds - int(time.time() % window_seconds))
                return False, 0, retry_after
            return True, max(0, limit - count), 0
    except Exception:
        return None


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Applies stricter rate limits to authentication routes and skips health probes."""

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        settings = get_settings()
        path = request.url.path
        if not settings.rate_limit_enabled or path in {"/health", "/ready"}:
            return await call_next(request)

        client_ip = request.client.host if request.client else "unknown"
        is_auth = path.startswith("/api/v1/auth/")
        bucket = "auth" if is_auth else "api"
        limit = (
            settings.auth_rate_limit_per_minute
            if is_auth
            else settings.rate_limit_per_minute
        )

        dist = await _check_upstash_rate_limit(client_ip, bucket, limit, 60)
        if dist is not None:
            allowed, remaining, retry_after = dist
        else:
            allowed, remaining, retry_after = rate_limiter.check(
                (client_ip, bucket), limit=limit, window_seconds=60.0
            )
        if not allowed:
            return JSONResponse(
                status_code=429,
                headers={
                    "Retry-After": str(retry_after),
                    "X-RateLimit-Limit": str(limit),
                    "X-RateLimit-Remaining": "0",
                },
                content={
                    "error": {
                        "code": "RATE_LIMIT_EXCEEDED",
                        "message": "Too many requests. Please slow down and retry.",
                        "details": {"retry_after_seconds": retry_after},
                        "correlation_id": correlation_id_var.get() or None,
                    }
                },
            )

        response = await call_next(request)
        response.headers.setdefault("X-RateLimit-Limit", str(limit))
        response.headers.setdefault("X-RateLimit-Remaining", str(remaining))
        return response
