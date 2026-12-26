"""Pydantic schemas for transactions and cursor-paginated listings."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator

from app.domains.ledger.schemas import PostingResponse
from app.domains.transactions.models import TransactionType


class TransactionCreateRequest(BaseModel):
    tx_type: TransactionType
    amount: Decimal = Field(gt=Decimal("0"))
    currency: str = Field(default="INR", min_length=3, max_length=3)
    source_account_id: uuid.UUID
    destination_account_id: uuid.UUID
    description: str = Field(min_length=1, max_length=500)
    merchant: str | None = Field(default=None, max_length=160)
    occurred_at: datetime | None = None

    @field_validator("currency")
    @classmethod
    def _normalize_currency(cls, value: str) -> str:
        code = value.strip().upper()
        if len(code) != 3 or not code.isalpha():
            raise ValueError("currency must be a 3-letter ISO-4217 code.")
        return code


class TransactionReverseRequest(BaseModel):
    reason: str = Field(default="Manual reversal", min_length=1, max_length=300)


class TransactionResponse(BaseModel):
    id: uuid.UUID
    tx_type: str
    amount: str
    currency: str
    description: str
    merchant: str | None
    occurred_at: datetime
    status: str
    reversed_by_transaction_id: uuid.UUID | None
    journal_entry_id: uuid.UUID | None
    postings: list[PostingResponse]
    created_at: datetime


class TransactionListResponse(BaseModel):
    items: list[TransactionResponse]
    next_cursor: str | None
    has_more: bool
