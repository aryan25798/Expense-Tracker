"""Async SQLAlchemy engine, base model mixins, and live database health checks."""

from __future__ import annotations

import time
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import JSON, DateTime, Uuid, event, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from app.core.config import get_settings

JSONType = JSON().with_variant(JSONB(), "postgresql")


class Base(DeclarativeBase):
    """Declarative base for all ORM models."""


class UUIDPrimaryKeyMixin:
    """Standard UUID primary key mixin (native UUID on PostgreSQL, portable on SQLite)."""

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )


class TimestampMixin:
    """Timezone-aware UTC created_at and updated_at columns."""

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
        nullable=False,
    )


def ensure_utc(dt: datetime) -> datetime:
    """Normalize datetimes (e.g., SQLite naive reads) to timezone-aware UTC."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None


def get_engine() -> AsyncEngine | None:
    """Lazily create and return the shared async SQLAlchemy engine."""
    global _engine, _session_factory
    if _engine is not None:
        return _engine

    settings = get_settings()
    url = settings.database_url_async
    if not url:
        return None

    if url.startswith("sqlite"):
        _engine = create_async_engine(url, pool_pre_ping=True)

        @event.listens_for(_engine.sync_engine, "connect")
        def _set_sqlite_pragma(dbapi_connection: Any, _connection_record: Any) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()
    else:
        connect_args: dict[str, Any] = {"connect_timeout": 5}
        if "supabase" in url.lower():
            # Supabase Supavisor/PgBouncer transaction pooler (:6543) requires disabling
            # server-side prepared statements in psycopg3.
            connect_args["prepare_threshold"] = None
        _engine = create_async_engine(
            url,
            pool_pre_ping=True,
            pool_size=5,
            max_overflow=5,
            pool_recycle=300,
            pool_timeout=15,
            connect_args=connect_args,
        )
    _session_factory = async_sessionmaker(_engine, expire_on_commit=False)
    return _engine


async def get_db_session() -> AsyncIterator[AsyncSession]:
    """FastAPI dependency yielding a scoped async SQLAlchemy session."""
    if _session_factory is None:
        get_engine()
    if _session_factory is None:
        raise RuntimeError("DATABASE_URL is not configured.")
    async with _session_factory() as session:
        yield session


async def dispose_engine() -> None:
    """Dispose the shared async engine cleanly on shutdown."""
    global _engine, _session_factory
    if _engine is not None:
        await _engine.dispose()
        _engine = None
        _session_factory = None


def get_pool_stats() -> dict[str, int | str]:
    """Safely inspect active SQLAlchemy connection pool utilization."""
    if _engine is None:
        return {"status": "uninitialized"}
    pool = _engine.pool
    stats: dict[str, int | str] = {"status": "active"}
    for attr in ("size", "checkedin", "checkedout", "overflow"):
        fn = getattr(pool, attr, None)
        if callable(fn):
            try:
                stats[attr] = int(fn())
            except Exception:
                continue
    return stats


async def check_database_health() -> dict[str, Any]:
    """Execute a lightweight SELECT 1 against PostgreSQL and report real status."""
    settings = get_settings()
    if not settings.database_url_async:
        return {"status": "unconfigured", "latency_ms": None}

    start = time.perf_counter()
    try:
        engine = get_engine()
        if engine is None:
            return {"status": "unconfigured", "latency_ms": None}
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        latency_ms = round((time.perf_counter() - start) * 1000, 2)
        return {"status": "ok", "latency_ms": latency_ms}
    except Exception as exc:
        latency_ms = round((time.perf_counter() - start) * 1000, 2)
        return {"status": "unhealthy", "latency_ms": latency_ms, "error": type(exc).__name__}
