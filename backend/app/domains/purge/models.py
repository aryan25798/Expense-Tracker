"""ORM models for complete account data purge jobs and deletion tombstones."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, Index, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, JSONType, TimestampMixin, UUIDPrimaryKeyMixin


class AccountPurgeJob(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Tracks progress and verification of an account purge request (zero financial PII)."""

    __tablename__ = "account_purge_jobs"
    __table_args__ = (
        UniqueConstraint("user_id", "idempotency_key", name="uq_purge_jobs_user_idem"),
        Index("ix_purge_jobs_user_created", "user_id", "created_at"),
    )

    # Deliberately NO FK CASCADE to users so compliance record survives user row removal.
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    email_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="accepted", nullable=False)
    current_stage: Mapped[str] = mapped_column(String(64), default="accepted", nullable=False)
    stages_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONType, default=list, nullable=False
    )
    deleted_counts_json: Mapped[dict[str, int]] = mapped_column(
        JSONType, default=dict, nullable=False
    )
    retained_summary_json: Mapped[dict[str, Any]] = mapped_column(
        JSONType, default=dict, nullable=False
    )
    verification_passed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AccountPurgeTombstone(Base):
    """Durable tombstone preventing stale clients or restored backups from recreating data."""

    __tablename__ = "account_purge_tombstones"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    email_hash: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    purge_job_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    purged_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    reason: Mapped[str] = mapped_column(String(64), default="user_requested", nullable=False)
