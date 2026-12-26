"""Double-entry ledger journal entry and posting ORM models."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Numeric, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base, TimestampMixin, UUIDPrimaryKeyMixin


class PostingDirection(StrEnum):
    """Debit or credit leg of a balanced double-entry journal posting."""

    DEBIT = "debit"
    CREDIT = "credit"


class LedgerJournalEntry(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Immutable double-entry journal entry header."""

    __tablename__ = "ledger_journal_entries"
    __table_args__ = (
        Index("ix_ledger_journal_entries_user_posted", "user_id", "posted_at"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    transaction_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("transactions.id", ondelete="RESTRICT"),
        unique=True,
        nullable=True,
    )
    reversal_of_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("ledger_journal_entries.id", ondelete="RESTRICT"),
        nullable=True,
    )
    memo: Mapped[str] = mapped_column(String(500), nullable=False)
    posted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    postings: Mapped[list[LedgerPosting]] = relationship(
        "LedgerPosting",
        back_populates="entry",
        cascade="all, delete-orphan",
        lazy="selectin",
    )


class LedgerPosting(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Single positive-amount debit or credit line belonging to a journal entry."""

    __tablename__ = "ledger_postings"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_ledger_postings_amount_positive"),
        CheckConstraint("direction IN ('debit', 'credit')", name="ck_ledger_postings_direction"),
        Index("ix_ledger_postings_user_account", "user_id", "account_id"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    entry_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("ledger_journal_entries.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("financial_accounts.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    direction: Mapped[str] = mapped_column(String(6), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)

    entry: Mapped[LedgerJournalEntry] = relationship(
        "LedgerJournalEntry", back_populates="postings"
    )
