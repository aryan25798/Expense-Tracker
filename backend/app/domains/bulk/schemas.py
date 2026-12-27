"""Pydantic schemas for bulk selection, safe deletion previews, jobs, and central Trash."""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Any, Literal

from pydantic import BaseModel, Field


class BulkResourceType(StrEnum):
    TRANSACTIONS = "transactions"
    ACCOUNTS = "accounts"
    CREDIT_CARDS = "credit_cards"
    LOANS = "loans"
    SUBSCRIPTIONS = "subscriptions"
    BILLS = "bills"
    BUDGETS = "budgets"
    GOALS = "goals"
    INVESTMENTS = "investments"
    TAX_RECORDS = "tax_records"
    INSURANCE_POLICIES = "insurance_policies"
    DOCUMENTS = "documents"
    NOTIFICATIONS = "notifications"
    AI_CONVERSATIONS = "ai_conversations"
    AI_MEMORIES = "ai_memories"
    AUTOMATION_RULES = "automation_rules"
    NET_WORTH_SNAPSHOTS = "net_worth_snapshots"


class BulkActionType(StrEnum):
    DELETE = "delete"
    ARCHIVE = "archive"
    RESTORE = "restore"
    PERMANENT_DELETE = "permanent_delete"
    REVERSE = "reverse"
    MARK_READ = "mark_read"


class BulkPreviewRequest(BaseModel):
    resource_type: BulkResourceType
    action: BulkActionType
    ids: list[uuid.UUID] = Field(default_factory=list, max_length=500)
    select_all_matching: bool = False
    filters: dict[str, Any] = Field(default_factory=dict)


class BulkActionRequest(BaseModel):
    resource_type: BulkResourceType
    action: BulkActionType
    ids: list[uuid.UUID] = Field(default_factory=list, max_length=500)
    select_all_matching: bool = False
    filters: dict[str, Any] = Field(default_factory=dict)
    reason: str | None = Field(default=None, max_length=300)
    confirm_permanent: bool = False


class BulkPreviewResponse(BaseModel):
    resource_type: BulkResourceType
    action: BulkActionType
    strategy: Literal[
        "reverse", "archive", "soft_delete", "permanent_delete", "mark_read", "restore"
    ]
    total_matched: int
    eligible_count: int
    ineligible_count: int
    is_reversible: bool
    requires_typed_confirmation: bool
    explanation: str
    warnings: list[str] = Field(default_factory=list)


class BulkItemResult(BaseModel):
    id: str
    status: Literal["succeeded", "skipped", "failed"]
    reason: str | None = None
    label: str | None = None


class BulkActionResponse(BaseModel):
    job_id: uuid.UUID
    status: Literal["queued", "processing", "completed", "partial_failure", "failed"]
    resource_type: str
    action: str
    strategy: str
    total_count: int
    succeeded_count: int
    skipped_count: int
    failed_count: int
    results: list[BulkItemResult] = Field(default_factory=list)
    message: str


class TrashItemResponse(BaseModel):
    id: uuid.UUID
    resource_type: str
    resource_id: uuid.UUID
    display_title: str
    display_subtitle: str | None
    deleted_at: datetime
    expires_at: datetime


class TrashListResponse(BaseModel):
    items: list[TrashItemResponse]
    total_count: int
    next_cursor: str | None = None
    has_more: bool = False


class TrashRestoreRequest(BaseModel):
    trash_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)


class TrashPurgeRequest(BaseModel):
    trash_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    confirm_permanent: bool = False
