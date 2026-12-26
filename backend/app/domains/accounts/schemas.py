"""Pydantic schemas for financial accounts and balance summaries."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator

from app.domains.accounts.models import AccountSubtype, AccountType


class AccountCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    account_type: AccountType
    subtype: AccountSubtype = AccountSubtype.GENERAL
    currency: str = Field(default="INR", min_length=3, max_length=3)
    institution: str | None = Field(default=None, max_length=120)
    opening_balance: Decimal | None = Field(default=None, ge=Decimal("0"))

    @field_validator("currency")
    @classmethod
    def _normalize_currency(cls, value: str) -> str:
        code = value.strip().upper()
        if len(code) != 3 or not code.isalpha():
            raise ValueError("currency must be a 3-letter ISO-4217 code.")
        return code


class AccountUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    institution: str | None = Field(default=None, max_length=120)
    is_active: bool | None = None


class AccountResponse(BaseModel):
    id: uuid.UUID
    name: str
    account_type: str
    subtype: str
    currency: str
    institution: str | None
    is_active: bool
    balance: str
    created_at: datetime
    updated_at: datetime


class CurrencySummary(BaseModel):
    currency: str
    total_assets: str
    total_liabilities: str
    net_worth: str


class AccountsSummaryResponse(BaseModel):
    accounts: list[AccountResponse]
    summaries: list[CurrencySummary]
