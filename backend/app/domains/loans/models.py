"""Loan and loan repayment ORM models."""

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
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TimestampMixin, UUIDPrimaryKeyMixin


class LoanType(StrEnum):
    HOME = "home"
    VEHICLE = "vehicle"
    PERSONAL = "personal"
    EDUCATION = "education"
    GOLD = "gold"
    OTHER = "other"


class LoanStatus(StrEnum):
    ACTIVE = "active"
    CLOSED = "closed"


class Loan(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Loan liability linked 1:1 to a liability financial account."""

    __tablename__ = "loans"
    __table_args__ = (
        CheckConstraint("principal_amount > 0", name="ck_loans_principal_positive"),
        CheckConstraint("outstanding_principal >= 0", name="ck_loans_outstanding_nonneg"),
        CheckConstraint("annual_interest_rate >= 0", name="ck_loans_rate_nonneg"),
        CheckConstraint("tenure_months > 0", name="ck_loans_tenure_positive"),
        CheckConstraint("emi_amount > 0", name="ck_loans_emi_positive"),
        Index("ix_loans_user_status", "user_id", "status"),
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
    lender: Mapped[str] = mapped_column(String(120), nullable=False)
    loan_name: Mapped[str] = mapped_column(String(120), nullable=False)
    loan_type: Mapped[str] = mapped_column(String(24), nullable=False)
    principal_amount: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    outstanding_principal: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    annual_interest_rate: Mapped[Decimal] = mapped_column(Numeric(7, 4), nullable=False)
    tenure_months: Mapped[int] = mapped_column(Integer, nullable=False)
    emi_amount: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    maturity_date: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[str] = mapped_column(
        String(16), default=LoanStatus.ACTIVE.value, nullable=False
    )


class LoanRepayment(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Regular EMI or prepayment record for a loan."""

    __tablename__ = "loan_repayments"
    __table_args__ = (
        CheckConstraint("total_paid > 0", name="ck_loan_repay_total_positive"),
        CheckConstraint("principal_component >= 0", name="ck_loan_repay_principal_nonneg"),
        CheckConstraint("interest_component >= 0", name="ck_loan_repay_interest_nonneg"),
        Index("ix_loan_repay_user_loan_date", "user_id", "loan_id", "payment_date"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    loan_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("loans.id", ondelete="CASCADE"),
        nullable=False,
    )
    payment_date: Mapped[date] = mapped_column(Date, nullable=False)
    total_paid: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    principal_component: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    interest_component: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    is_prepayment: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    transaction_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("transactions.id", ondelete="SET NULL"),
        nullable=True,
    )
