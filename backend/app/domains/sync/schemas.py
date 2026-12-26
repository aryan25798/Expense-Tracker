"""Pydantic schemas for incremental mobile synchronization push/pull."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.domains.accounts.schemas import AccountResponse, CurrencySummary
from app.domains.transactions.schemas import TransactionResponse


class SyncPushItem(BaseModel):
    client_mutation_id: str = Field(min_length=1, max_length=128)
    idempotency_key: str = Field(min_length=1, max_length=128)
    entity_type: Literal["transaction"] = "transaction"
    operation: Literal["create", "reverse"]
    payload: dict[str, Any]


class SyncPushRequest(BaseModel):
    items: list[SyncPushItem] = Field(min_length=1, max_length=100)


class SyncPushAck(BaseModel):
    client_mutation_id: str
    idempotency_key: str
    status: Literal["acked", "conflict", "error"]
    server_entity_id: uuid.UUID | None = None
    conflict_reason: str | None = None


class SyncPushResponse(BaseModel):
    server_timestamp: datetime
    results: list[SyncPushAck]


class SyncPullResponse(BaseModel):
    server_timestamp: datetime
    accounts: list[AccountResponse]
    summaries: list[CurrencySummary]
    transactions: list[TransactionResponse]
    has_more: bool


class RealtimeConfigResponse(BaseModel):
    enabled: bool
    provider: Literal["supabase"] = "supabase"
    supabase_url: str | None = None
    supabase_anon_key: str | None = None
    channel: str | None = None
    event: str = "finance_sync"
