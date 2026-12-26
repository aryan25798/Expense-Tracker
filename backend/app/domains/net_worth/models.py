"""Net worth historical snapshot ORM model."""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal

from sqlalchemy import Date, ForeignKey, Index, Numeric, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TimestampMixin, UUIDPrimaryKeyMixin


class NetWorthSnapshot(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Point-in-time net worth snapshot combining ledger balances and standalone investments."""

    __tablename__ = "net_worth_snapshots"
    __table_args__ = (
        UniqueConstraint(
            "user_id", "snapshot_date", "currency", name="uq_nw_snapshot_user_date_ccy"
        ),
        Index("ix_nw_snapshots_user_date", "user_id", "snapshot_date"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    snapshot_date: Mapped[date] = mapped_column(Date, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    ledger_assets: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    investment_value: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    total_assets: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    total_liabilities: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    net_worth: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
