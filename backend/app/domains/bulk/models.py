"""Bulk operation job tracking and soft-delete Trash ORM models."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, JSONType, TimestampMixin, UUIDPrimaryKeyMixin


class BulkOperationJob(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Tracks bulk action execution, idempotency, bounded progress, and per-item results."""

    __tablename__ = "bulk_operation_jobs"
    __table_args__ = (
        UniqueConstraint("user_id", "idempotency_key", name="uq_bulk_jobs_user_idem"),
        Index("ix_bulk_jobs_user_created", "user_id", "created_at"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False)
    resource_type: Mapped[str] = mapped_column(String(48), nullable=False)
    action: Mapped[str] = mapped_column(String(32), nullable=False)
    selection_mode: Mapped[str] = mapped_column(String(24), default="ids", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="queued", nullable=False)
    total_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    succeeded_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    skipped_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    failed_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    item_results_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONType, default=list, nullable=False
    )
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class TrashItem(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Central Recently Deleted vault preserving snapshots for safe restoration."""

    __tablename__ = "trash_items"
    __table_args__ = (
        Index("ix_trash_items_user_type_deleted", "user_id", "resource_type", "deleted_at"),
        Index("ix_trash_items_user_expires", "user_id", "expires_at"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    resource_type: Mapped[str] = mapped_column(String(48), nullable=False)
    resource_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    display_title: Mapped[str] = mapped_column(String(255), nullable=False)
    display_subtitle: Mapped[str | None] = mapped_column(String(255), nullable=True)
    snapshot_json: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict, nullable=False)
    parent_refs_json: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict, nullable=False)
    deleted_by_user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    deleted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    bulk_job_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bulk_operation_jobs.id", ondelete="SET NULL"),
        nullable=True,
    )
