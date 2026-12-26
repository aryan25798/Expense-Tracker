"""Liveness (/health) and readiness (/ready) probe endpoints."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.core.database import check_database_health, get_pool_stats
from app.core.redis import check_redis_health
from app.core.resources import get_process_resource_snapshot

router = APIRouter(tags=["health"])


@router.get("/")
async def root() -> dict[str, str]:
    """Friendly root endpoint so visiting the API URL directly shows status."""
    return {
        "service": "meridian-api",
        "status": "ok",
        "health": "/health",
        "ready": "/ready",
    }


@router.get("/health")
async def liveness() -> dict[str, str]:
    """Fast liveness probe — confirms the API process is running."""
    settings = get_settings()
    return {
        "status": "ok",
        "service": "pfcc-api",
        "version": settings.app_version,
        "environment": settings.app_env,
    }


@router.get("/ready")
async def readiness() -> JSONResponse:
    """Readiness probe verifying real PostgreSQL and Redis connectivity."""
    settings = get_settings()
    db_status = await check_database_health()
    redis_status = await check_redis_health()

    db_ok = db_status["status"] == "ok"
    redis_ok = redis_status["status"] in {"ok", "disabled"}
    is_ready = db_ok and redis_ok

    payload: dict[str, Any] = {
        "status": "ready" if is_ready else "degraded",
        "service": "pfcc-api",
        "version": settings.app_version,
        "dependencies": {
            "postgres": db_status,
            "redis": redis_status,
            "temporal": {
                "status": "enabled" if settings.temporal_enabled else "disabled",
            },
        },
        "resources": get_process_resource_snapshot(pool_stats=get_pool_stats()),
    }
    return JSONResponse(status_code=200 if is_ready else 503, content=payload)
