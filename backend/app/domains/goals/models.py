"""Financial goals ORM model."""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import CheckConstraint, Date, ForeignKey, Index, Numeric, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TimestampMixin, UUIDPrimaryKeyMixin


class GoalType(StrEnum):
    EMERGENCY_FUND = "emergency_fund"
    RETIREMENT = "retirement"
    TRAVEL = "travel"
    VEHICLE = "vehicle"
    HOME = "home"
    EDUCATION = "education"
    CUSTOM = "custom"


class GoalStatus(StrEnum):
    ACTIVE = "active"
    ACHIEVED = "achieved"
    PAUSED = "paused"


class FinancialGoal(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """User savings/wealth goal with optional link to a ledger account."""

    __tablename__ = "financial_goals"
    __table_args__ = (
        CheckConstraint("target_amount > 0", name="ck_goals_target_positive"),
        CheckConstraint("saved_amount >= 0", name="ck_goals_saved_nonneg"),
        Index("ix_financial_goals_user_status", "user_id", "status"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    goal_type: Mapped[str] = mapped_column(
        String(24), default=GoalType.CUSTOM.value, nullable=False
    )
    target_amount: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    saved_amount: Mapped[Decimal] = mapped_column(
        Numeric(19, 4), default=Decimal("0.0000"), nullable=False
    )
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    target_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    linked_account_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("financial_accounts.id", ondelete="SET NULL"),
        nullable=True,
    )
    status: Mapped[str] = mapped_column(
        String(16), default=GoalStatus.ACTIVE.value, nullable=False
    )
    notes: Mapped[str | None] = mapped_column(String(500), nullable=True)
