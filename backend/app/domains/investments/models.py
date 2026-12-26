"""Investment holding and transaction ORM models."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Numeric, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TimestampMixin, UUIDPrimaryKeyMixin


class AssetClass(StrEnum):
    STOCK = "stock"
    MUTUAL_FUND = "mutual_fund"
    ETF = "etf"
    FIXED_DEPOSIT = "fixed_deposit"
    RECURRING_DEPOSIT = "recurring_deposit"
    EPF = "epf"
    PPF = "ppf"
    NPS = "nps"
    GOLD = "gold"
    REAL_ESTATE = "real_estate"
    OTHER = "other"


class ValuationSource(StrEnum):
    ESTIMATED = "estimated"
    VERIFIED_MARKET = "verified_market"
    MANUAL = "manual"


class InvestmentAction(StrEnum):
    BUY = "buy"
    SELL = "sell"
    DIVIDEND = "dividend"
    INTEREST = "interest"
    VALUATION_UPDATE = "valuation_update"


class InvestmentHolding(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Portfolio holding tracking cost basis, valuation source, and realized/unrealized gains."""

    __tablename__ = "investment_holdings"
    __table_args__ = (
        CheckConstraint("quantity >= 0", name="ck_inv_holdings_qty_nonneg"),
        CheckConstraint("average_cost >= 0", name="ck_inv_holdings_avg_cost_nonneg"),
        CheckConstraint("current_price >= 0", name="ck_inv_holdings_curr_price_nonneg"),
        Index("ix_inv_holdings_user_class", "user_id", "asset_class"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    account_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("financial_accounts.id", ondelete="SET NULL"),
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    symbol: Mapped[str | None] = mapped_column(String(40), nullable=True)
    asset_class: Mapped[str] = mapped_column(String(32), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(
        Numeric(19, 6), default=Decimal("0.000000"), nullable=False
    )
    average_cost: Mapped[Decimal] = mapped_column(
        Numeric(19, 4), default=Decimal("0.0000"), nullable=False
    )
    current_price: Mapped[Decimal] = mapped_column(
        Numeric(19, 4), default=Decimal("0.0000"), nullable=False
    )
    valuation_source: Mapped[str] = mapped_column(
        String(24), default=ValuationSource.MANUAL.value, nullable=False
    )
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    realized_gain: Mapped[Decimal] = mapped_column(
        Numeric(19, 4), default=Decimal("0.0000"), nullable=False
    )
    dividends_interest: Mapped[Decimal] = mapped_column(
        Numeric(19, 4), default=Decimal("0.0000"), nullable=False
    )
    last_valued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    notes: Mapped[str | None] = mapped_column(String(500), nullable=True)


class InvestmentTransaction(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Immutable investment buy/sell/dividend/interest/valuation event."""

    __tablename__ = "investment_transactions"
    __table_args__ = (
        CheckConstraint("quantity >= 0", name="ck_inv_tx_qty_nonneg"),
        CheckConstraint("unit_price >= 0", name="ck_inv_tx_unit_price_nonneg"),
        CheckConstraint("total_amount >= 0", name="ck_inv_tx_total_nonneg"),
        CheckConstraint("fees >= 0", name="ck_inv_tx_fees_nonneg"),
        Index("ix_inv_tx_user_holding_date", "user_id", "holding_id", "occurred_at"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    holding_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("investment_holdings.id", ondelete="CASCADE"),
        nullable=False,
    )
    action: Mapped[str] = mapped_column(String(24), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(Numeric(19, 6), nullable=False)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    total_amount: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    fees: Mapped[Decimal] = mapped_column(
        Numeric(19, 4), default=Decimal("0.0000"), nullable=False
    )
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    notes: Mapped[str | None] = mapped_column(String(500), nullable=True)
