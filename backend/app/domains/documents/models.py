"""Document ingestion and extracted transaction staging ORM models."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, JSONType, TimestampMixin, UUIDPrimaryKeyMixin


class DocumentRecord(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Metadata and reconciliation summary for an uploaded financial document."""

    __tablename__ = "documents"
    __table_args__ = (
        Index("ix_documents_user_sha256", "user_id", "sha256_hash"),
        Index("ix_documents_user_created", "user_id", "created_at"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(120), nullable=False)
    file_format: Mapped[str] = mapped_column(String(16), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(512), nullable=False)
    document_category: Mapped[str] = mapped_column(
        String(40), default="bank_statement", nullable=False
    )
    malware_scan_status: Mapped[str] = mapped_column(String(24), default="clean", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="extracted", nullable=False)
    extracted_row_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    imported_row_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    reconciliation_summary: Mapped[dict[str, Any]] = mapped_column(
        JSONType, default=dict, nullable=False
    )


class DocumentExtractedItem(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Staged extracted transaction row pending human review before ledger import."""

    __tablename__ = "document_extracted_items"
    __table_args__ = (
        Index("ix_doc_items_doc_row", "document_id", "row_index"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("documents.id", ondelete="CASCADE"),
        nullable=False,
    )
    row_index: Mapped[int] = mapped_column(Integer, nullable=False)
    raw_evidence: Mapped[str] = mapped_column(Text, nullable=False)
    tx_type: Mapped[str] = mapped_column(String(32), default="expense", nullable=False)
    occurred_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    amount: Mapped[Decimal | None] = mapped_column(Numeric(19, 4), nullable=True)
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    description: Mapped[str] = mapped_column(String(500), nullable=False)
    merchant: Mapped[str | None] = mapped_column(String(160), nullable=True)
    confidence: Mapped[Decimal] = mapped_column(
        Numeric(5, 4), default=Decimal("0.9000"), nullable=False
    )
    is_duplicate: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    duplicate_of_transaction_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), nullable=True
    )
    review_status: Mapped[str] = mapped_column(String(24), default="pending", nullable=False)
    imported_transaction_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("transactions.id", ondelete="SET NULL"),
        nullable=True,
    )
    validation_notes: Mapped[str | None] = mapped_column(String(500), nullable=True)
