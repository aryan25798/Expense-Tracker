"""Tax record ORM model for versioned Indian financial-year reporting."""

from __future__ import annotations

import uuid
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import CheckConstraint, ForeignKey, Index, Numeric, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TimestampMixin, UUIDPrimaryKeyMixin


class TaxRecordType(StrEnum):
    INCOME_SALARY = "income_salary"
    DEDUCTION_80C = "deduction_80c"
    DEDUCTION_80D = "deduction_80d"
    DEDUCTION_NPS = "deduction_nps"
    HRA = "hra"
    CAPITAL_GAIN_STCG = "capital_gain_stcg"
    CAPITAL_GAIN_LTCG = "capital_gain_ltcg"
    FORM16 = "form16"
    ADVANCE_TAX = "advance_tax"
    TDS = "tds"


class TaxRecord(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Financial-year tax income, deduction, capital gain, or tax credit record."""

    __tablename__ = "tax_records"
    __table_args__ = (
        CheckConstraint("amount >= 0", name="ck_tax_records_amount_nonneg"),
        Index("ix_tax_records_user_fy", "user_id", "financial_year"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    financial_year: Mapped[str] = mapped_column(String(16), nullable=False)
    record_type: Mapped[str] = mapped_column(String(32), nullable=False)
    section: Mapped[str | None] = mapped_column(String(32), nullable=True)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    notes: Mapped[str | None] = mapped_column(String(500), nullable=True)
