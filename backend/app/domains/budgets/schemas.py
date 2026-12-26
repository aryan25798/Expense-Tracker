"""Pydantic schemas for budgets."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator

from app.domains.budgets.models import BudgetPeriod


class BudgetCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    expense_account_id: uuid.UUID | None = None
    amount_limit: Decimal = Field(gt=Decimal("0"))
    currency: str = Field(default="INR", min_length=3, max_length=3)
    period: BudgetPeriod = BudgetPeriod.MONTHLY
    start_date: date
    end_date: date

    @field_validator("currency")
    @classmethod
    def _normalize_currency(cls, value: str) -> str:
        code = value.strip().upper()
        if len(code) != 3 or not code.isalpha():
            raise ValueError("currency must be a 3-letter ISO-4217 code.")
        return code


class BudgetUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    amount_limit: Decimal | None = Field(default=None, gt=Decimal("0"))
    is_active: bool | None = None


class BudgetResponse(BaseModel):
    id: uuid.UUID
    name: str
    expense_account_id: uuid.UUID | None
    amount_limit: str
    spent_amount: str
    remaining_amount: str
    utilization_pct: str
    is_over_budget: bool
    currency: str
    period: str
    start_date: date
    end_date: date
    is_active: bool
    created_at: datetime


class BudgetsListResponse(BaseModel):
    budgets: list[BudgetResponse]
