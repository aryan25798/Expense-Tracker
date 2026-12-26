"""AI Gateway ORM models: BYOK credentials, user preferences, and usage logs."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from typing import Any

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, JSONType, TimestampMixin, UUIDPrimaryKeyMixin


class AIProvider(StrEnum):
    OPENAI = "openai"
    GEMINI = "gemini"


class AIProviderCredential(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Envelope-encrypted user-provided AI provider API key (BYOK)."""

    __tablename__ = "ai_provider_credentials"
    __table_args__ = (
        UniqueConstraint("user_id", "provider", name="uq_ai_cred_user_provider"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    provider: Mapped[str] = mapped_column(String(24), nullable=False)
    key_hint: Mapped[str] = mapped_column(String(32), nullable=False)
    encrypted_secret: Mapped[str] = mapped_column(String(2048), nullable=False)
    secret_nonce: Mapped[str] = mapped_column(String(64), nullable=False)
    encrypted_dek: Mapped[str] = mapped_column(String(512), nullable=False)
    dek_nonce: Mapped[str] = mapped_column(String(64), nullable=False)
    key_version: Mapped[str] = mapped_column(String(32), nullable=False)
    is_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    last_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class AIUserPreference(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """User model, provider, fallback, and per-agent override preferences."""

    __tablename__ = "ai_user_preferences"

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
    )
    preferred_provider: Mapped[str] = mapped_column(
        String(24), default=AIProvider.GEMINI.value, nullable=False
    )
    preferred_model: Mapped[str] = mapped_column(
        String(80), default="gemini-2.5-flash", nullable=False
    )
    fallback_provider: Mapped[str | None] = mapped_column(String(24), nullable=True)
    fallback_model: Mapped[str | None] = mapped_column(String(80), nullable=True)
    agent_model_overrides: Mapped[dict[str, Any]] = mapped_column(
        JSONType, default=dict, nullable=False
    )


class AIUsageLog(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Immutable token consumption, latency, and estimated cost log."""

    __tablename__ = "ai_usage_logs"
    __table_args__ = (
        Index("ix_ai_usage_logs_user_created", "user_id", "created_at"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    provider: Mapped[str] = mapped_column(String(24), nullable=False)
    model: Mapped[str] = mapped_column(String(80), nullable=False)
    agent_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    estimated_cost_usd: Mapped[Decimal] = mapped_column(
        Numeric(19, 6), default=Decimal("0.000000"), nullable=False
    )
    latency_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
