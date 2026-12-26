"""Pydantic schemas for investment holdings, transactions, and allocation."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator

from app.domains.investments.models import AssetClass, InvestmentAction, ValuationSource


class HoldingCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    symbol: str | None = Field(default=None, max_length=40)
    asset_class: AssetClass
    quantity: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    average_cost: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    current_price: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    valuation_source: ValuationSource = ValuationSource.MANUAL
    currency: str = Field(default="INR", min_length=3, max_length=3)
    account_id: uuid.UUID | None = None
    notes: str | None = Field(default=None, max_length=500)

    @field_validator("currency")
    @classmethod
    def _normalize_currency(cls, value: str) -> str:
        code = value.strip().upper()
        if len(code) != 3 or not code.isalpha():
            raise ValueError("currency must be a 3-letter ISO-4217 code.")
        return code


class InvestmentTxCreateRequest(BaseModel):
    action: InvestmentAction
    quantity: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    unit_price: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    total_amount: Decimal | None = Field(default=None, ge=Decimal("0"))
    fees: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    valuation_source: ValuationSource | None = None
    occurred_at: datetime | None = None
    notes: str | None = Field(default=None, max_length=500)


class HoldingResponse(BaseModel):
    id: uuid.UUID
    account_id: uuid.UUID | None
    name: str
    symbol: str | None
    asset_class: str
    quantity: str
    average_cost: str
    cost_basis: str
    current_price: str
    current_value: str
    unrealized_gain: str
    unrealized_gain_pct: str
    realized_gain: str
    dividends_interest: str
    valuation_source: str
    currency: str
    last_valued_at: datetime
    notes: str | None


class AllocationSlice(BaseModel):
    asset_class: str
    value: str
    percentage: str


class PortfolioSummaryResponse(BaseModel):
    holdings: list[HoldingResponse]
    total_cost_basis: str
    total_current_value: str
    total_unrealized_gain: str
    total_realized_gain: str
    total_dividends_interest: str
    allocation: list[AllocationSlice]
