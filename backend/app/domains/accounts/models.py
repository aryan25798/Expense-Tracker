"""Financial account ORM model and enums."""

from __future__ import annotations

import uuid
from enum import StrEnum

from sqlalchemy import Boolean, ForeignKey, Index, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TimestampMixin, UUIDPrimaryKeyMixin


class AccountType(StrEnum):
    """Fundamental double-entry account classifications."""

    ASSET = "asset"
    LIABILITY = "liability"
    EQUITY = "equity"
    INCOME = "income"
    EXPENSE = "expense"


class AccountSubtype(StrEnum):
    """Specialized subtypes within the 5 accounting classifications."""

    BANK = "bank"
    CASH = "cash"
    CREDIT_CARD = "credit_card"
    WALLET = "wallet"
    LOAN = "loan"
    INVESTMENT = "investment"
    SALARY = "salary"
    GENERAL = "general"
    OPENING_BALANCE = "opening_balance"


class FinancialAccount(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """User-owned account participating in the double-entry ledger."""

    __tablename__ = "financial_accounts"
    __table_args__ = (
        UniqueConstraint("user_id", "name", name="uq_financial_accounts_user_name"),
        Index("ix_financial_accounts_user_type", "user_id", "account_type"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    account_type: Mapped[str] = mapped_column(String(20), nullable=False)
    subtype: Mapped[str] = mapped_column(
        String(32), default=AccountSubtype.GENERAL.value, nullable=False
    )
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    institution: Mapped[str | None] = mapped_column(String(120), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
