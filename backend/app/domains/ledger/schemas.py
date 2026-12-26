"""Pydantic schemas for double-entry ledger postings and trial balance."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel

from app.domains.ledger.models import PostingDirection


class PostingInput(BaseModel):
    account_id: uuid.UUID
    direction: PostingDirection
    amount: Decimal
    currency: str


class PostingResponse(BaseModel):
    id: uuid.UUID
    account_id: uuid.UUID
    account_name: str
    direction: str
    amount: str
    currency: str


class JournalEntryResponse(BaseModel):
    id: uuid.UUID
    transaction_id: uuid.UUID | None
    reversal_of_entry_id: uuid.UUID | None
    memo: str
    posted_at: datetime
    postings: list[PostingResponse]


class TrialBalanceAccountRow(BaseModel):
    account_id: uuid.UUID
    account_name: str
    account_type: str
    currency: str
    total_debits: str
    total_credits: str
    balance: str


class TrialBalanceResponse(BaseModel):
    currency: str
    total_debits: str
    total_credits: str
    is_balanced: bool
    accounts: list[TrialBalanceAccountRow]
