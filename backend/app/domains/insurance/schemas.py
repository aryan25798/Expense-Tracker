"""Pydantic schemas for insurance policies."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator

from app.domains.insurance.models import PolicyStatus, PolicyType, PremiumFrequency


class PolicyCreateRequest(BaseModel):
    insurer: str = Field(min_length=1, max_length=120)
    policy_name: str = Field(min_length=1, max_length=160)
    policy_number_masked: str = Field(min_length=1, max_length=40)
    policy_type: PolicyType
    sum_assured: Decimal = Field(gt=Decimal("0"))
    premium_amount: Decimal = Field(gt=Decimal("0"))
    currency: str = Field(default="INR", min_length=3, max_length=3)
    premium_frequency: PremiumFrequency = PremiumFrequency.ANNUAL
    start_date: date
    renewal_date: date
    nominee: str | None = Field(default=None, max_length=120)

    @field_validator("currency")
    @classmethod
    def _normalize_currency(cls, value: str) -> str:
        code = value.strip().upper()
        if len(code) != 3 or not code.isalpha():
            raise ValueError("currency must be a 3-letter ISO-4217 code.")
        return code


class PolicyUpdateRequest(BaseModel):
    status: PolicyStatus | None = None
    renewal_date: date | None = None
    premium_amount: Decimal | None = Field(default=None, gt=Decimal("0"))
    nominee: str | None = Field(default=None, max_length=120)


class PolicyResponse(BaseModel):
    id: uuid.UUID
    insurer: str
    policy_name: str
    policy_number_masked: str
    policy_type: str
    sum_assured: str
    premium_amount: str
    annualized_premium: str
    currency: str
    premium_frequency: str
    start_date: date
    renewal_date: date
    status: str
    nominee: str | None
    created_at: datetime


class PoliciesSummaryResponse(BaseModel):
    policies: list[PolicyResponse]
    active_count: int
    total_sum_assured: str
    total_annual_premium: str
    renewals_due_60d: int
