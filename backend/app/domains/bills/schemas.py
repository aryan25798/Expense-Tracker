"""Pydantic schemas for bills and EMIs."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator

from app.domains.bills.models import BillCategory, BillRecurrence


class BillCreateRequest(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    category: BillCategory = BillCategory.UTILITY
    amount: Decimal = Field(gt=Decimal("0"))
    currency: str = Field(default="INR", min_length=3, max_length=3)
    due_date: date
    recurrence: BillRecurrence = BillRecurrence.ONE_TIME
    source_account_id: uuid.UUID | None = None
    expense_account_id: uuid.UUID | None = None
    notes: str | None = Field(default=None, max_length=500)

    @field_validator("currency")
    @classmethod
    def _normalize_currency(cls, value: str) -> str:
        code = value.strip().upper()
        if len(code) != 3 or not code.isalpha():
            raise ValueError("currency must be a 3-letter ISO-4217 code.")
        return code


class BillPayRequest(BaseModel):
    source_account_id: uuid.UUID
    expense_account_id: uuid.UUID


class BillResponse(BaseModel):
    id: uuid.UUID
    title: str
    category: str
    amount: str
    currency: str
    due_date: date
    recurrence: str
    status: str
    paid_transaction_id: uuid.UUID | None
    notes: str | None
    created_at: datetime


class BillsListResponse(BaseModel):
    bills: list[BillResponse]
    upcoming_total: str
    overdue_count: int
