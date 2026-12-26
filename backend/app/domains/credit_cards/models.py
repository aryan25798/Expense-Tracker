"""Credit card and statement ORM models."""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TimestampMixin, UUIDPrimaryKeyMixin


class StatementStatus(StrEnum):
    OPEN = "open"
    PARTIALLY_PAID = "partially_paid"
    PAID = "paid"
    OVERDUE = "overdue"


class CreditCard(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Credit card metadata linked 1:1 to a liability financial account."""

    __tablename__ = "credit_cards"
    __table_args__ = (
        CheckConstraint("credit_limit > 0", name="ck_credit_cards_limit_positive"),
        CheckConstraint("annual_fee >= 0", name="ck_credit_cards_annual_fee_nonneg"),
        CheckConstraint(
            "billing_day >= 1 AND billing_day <= 28", name="ck_credit_cards_billing_day"
        ),
        CheckConstraint("due_day >= 1 AND due_day <= 28", name="ck_credit_cards_due_day"),
        Index("ix_credit_cards_user_active", "user_id", "is_active"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("financial_accounts.id", ondelete="RESTRICT"),
        unique=True,
        nullable=False,
    )
    issuer: Mapped[str] = mapped_column(String(120), nullable=False)
    card_name: Mapped[str] = mapped_column(String(120), nullable=False)
    last4: Mapped[str] = mapped_column(String(4), nullable=False)
    credit_limit: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    billing_day: Mapped[int] = mapped_column(Integer, nullable=False)
    due_day: Mapped[int] = mapped_column(Integer, nullable=False)
    annual_fee: Mapped[Decimal] = mapped_column(
        Numeric(19, 4), default=Decimal("0.0000"), nullable=False
    )
    reward_program: Mapped[str | None] = mapped_column(String(160), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class CreditCardStatement(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Billing cycle statement for a credit card."""

    __tablename__ = "credit_card_statements"
    __table_args__ = (
        UniqueConstraint("card_id", "period_start", "period_end", name="uq_cc_stmt_card_period"),
        CheckConstraint("statement_balance >= 0", name="ck_cc_stmt_balance_nonneg"),
        CheckConstraint("minimum_due >= 0", name="ck_cc_stmt_min_due_nonneg"),
        CheckConstraint("paid_amount >= 0", name="ck_cc_stmt_paid_nonneg"),
        Index("ix_cc_stmt_user_due", "user_id", "due_date"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    card_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("credit_cards.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    period_start: Mapped[date] = mapped_column(Date, nullable=False)
    period_end: Mapped[date] = mapped_column(Date, nullable=False)
    due_date: Mapped[date] = mapped_column(Date, nullable=False)
    statement_balance: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    minimum_due: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    paid_amount: Mapped[Decimal] = mapped_column(
        Numeric(19, 4), default=Decimal("0.0000"), nullable=False
    )
    status: Mapped[str] = mapped_column(
        String(20), default=StatementStatus.OPEN.value, nullable=False
    )
