"""Pydantic schemas for subscriptions."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator

from app.domains.subscriptions.models import BillingCycle, SubscriptionStatus


class SubscriptionCreateRequest(BaseModel):
    provider: str = Field(min_length=1, max_length=120)
    plan_name: str | None = Field(default=None, max_length=120)
    amount: Decimal = Field(gt=Decimal("0"))
    currency: str = Field(default="INR", min_length=3, max_length=3)
    billing_cycle: BillingCycle
    next_renewal_date: date
    trial_ends_at: date | None = None
    payment_account_id: uuid.UUID | None = None
    expense_account_id: uuid.UUID | None = None
    notes: str | None = Field(default=None, max_length=500)

    @field_validator("currency")
    @classmethod
    def _normalize_currency(cls, value: str) -> str:
        code = value.strip().upper()
        if len(code) != 3 or not code.isalpha():
            raise ValueError("currency must be a 3-letter ISO-4217 code.")
        return code


class SubscriptionUpdateRequest(BaseModel):
    plan_name: str | None = Field(default=None, max_length=120)
    amount: Decimal | None = Field(default=None, gt=Decimal("0"))
    billing_cycle: BillingCycle | None = None
    next_renewal_date: date | None = None
    status: SubscriptionStatus | None = None
    notes: str | None = Field(default=None, max_length=500)


class SubscriptionResponse(BaseModel):
    id: uuid.UUID
    provider: str
    plan_name: str | None
    amount: str
    last_amount: str | None
    price_changed: bool
    currency: str
    billing_cycle: str
    monthly_equivalent: str
    next_renewal_date: date
    trial_ends_at: date | None
    status: str
    notes: str | None
    created_at: datetime


class SubscriptionsSummaryResponse(BaseModel):
    subscriptions: list[SubscriptionResponse]
    active_count: int
    monthly_total: str
    annual_total: str
