"""Pydantic schemas for credit cards and billing cycle statements."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator


class CreditCardCreateRequest(BaseModel):
    issuer: str = Field(min_length=1, max_length=120)
    card_name: str = Field(min_length=1, max_length=120)
    last4: str = Field(min_length=4, max_length=4)
    credit_limit: Decimal = Field(gt=Decimal("0"))
    currency: str = Field(default="INR", min_length=3, max_length=3)
    billing_day: int = Field(ge=1, le=28)
    due_day: int = Field(ge=1, le=28)
    annual_fee: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    reward_program: str | None = Field(default=None, max_length=160)
    account_id: uuid.UUID | None = None

    @field_validator("currency")
    @classmethod
    def _normalize_currency(cls, value: str) -> str:
        code = value.strip().upper()
        if len(code) != 3 or not code.isalpha():
            raise ValueError("currency must be a 3-letter ISO-4217 code.")
        return code

    @field_validator("last4")
    @classmethod
    def _validate_last4(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) != 4 or not cleaned.isdigit():
            raise ValueError("last4 must be exactly 4 digits.")
        return cleaned


class CreditCardUpdateRequest(BaseModel):
    credit_limit: Decimal | None = Field(default=None, gt=Decimal("0"))
    billing_day: int | None = Field(default=None, ge=1, le=28)
    due_day: int | None = Field(default=None, ge=1, le=28)
    is_active: bool | None = None


class CreditCardResponse(BaseModel):
    id: uuid.UUID
    account_id: uuid.UUID
    issuer: str
    card_name: str
    last4: str
    credit_limit: str
    current_outstanding: str
    available_credit: str
    utilization_pct: str
    currency: str
    billing_day: int
    due_day: int
    annual_fee: str
    reward_program: str | None
    is_active: bool
    created_at: datetime


class CreditCardsSummaryResponse(BaseModel):
    cards: list[CreditCardResponse]
    total_limit: str
    total_outstanding: str
    overall_utilization_pct: str


class StatementCreateRequest(BaseModel):
    period_start: date
    period_end: date
    due_date: date
    statement_balance: Decimal = Field(ge=Decimal("0"))
    minimum_due: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))


class StatementPayRequest(BaseModel):
    source_account_id: uuid.UUID
    amount: Decimal = Field(gt=Decimal("0"))


class StatementResponse(BaseModel):
    id: uuid.UUID
    card_id: uuid.UUID
    period_start: date
    period_end: date
    due_date: date
    statement_balance: str
    minimum_due: str
    paid_amount: str
    remaining_due: str
    status: str
    created_at: datetime
