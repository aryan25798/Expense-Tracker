"""Insurance policy ORM model and enums."""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import CheckConstraint, Date, ForeignKey, Index, Numeric, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TimestampMixin, UUIDPrimaryKeyMixin


class PolicyType(StrEnum):
    HEALTH = "health"
    TERM_LIFE = "term_life"
    MOTOR = "motor"
    HOME = "home"
    TRAVEL = "travel"
    OTHER = "other"


class PremiumFrequency(StrEnum):
    MONTHLY = "monthly"
    QUARTERLY = "quarterly"
    SEMI_ANNUAL = "semi_annual"
    ANNUAL = "annual"


class PolicyStatus(StrEnum):
    ACTIVE = "active"
    LAPSED = "lapsed"
    CANCELLED = "cancelled"


class InsurancePolicy(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Insurance policy tracking coverage, premiums, renewals, and nominee."""

    __tablename__ = "insurance_policies"
    __table_args__ = (
        CheckConstraint("sum_assured > 0", name="ck_ins_sum_assured_positive"),
        CheckConstraint("premium_amount > 0", name="ck_ins_premium_positive"),
        Index("ix_ins_user_status_renewal", "user_id", "status", "renewal_date"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    insurer: Mapped[str] = mapped_column(String(120), nullable=False)
    policy_name: Mapped[str] = mapped_column(String(160), nullable=False)
    policy_number_masked: Mapped[str] = mapped_column(String(40), nullable=False)
    policy_type: Mapped[str] = mapped_column(String(24), nullable=False)
    sum_assured: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    premium_amount: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    premium_frequency: Mapped[str] = mapped_column(
        String(16), default=PremiumFrequency.ANNUAL.value, nullable=False
    )
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    renewal_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    status: Mapped[str] = mapped_column(
        String(16), default=PolicyStatus.ACTIVE.value, nullable=False
    )
    nominee: Mapped[str | None] = mapped_column(String(120), nullable=True)
