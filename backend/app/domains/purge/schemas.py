"""Pydantic schemas for account data purge preview, initiation, progress, and resume."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field

REQUIRED_PURGE_PHRASE = "DELETE MY ACCOUNT DATA"


class PurgeCategoryCount(BaseModel):
    key: str
    label: str
    count: int
    tables: list[str]


class PurgePreviewResponse(BaseModel):
    confirmation_phrase: str = REQUIRED_PURGE_PHRASE
    total_records: int
    categories: list[PurgeCategoryCount]
    storage_object_count: int
    retained_notice: list[str]
    external_notice: list[str]
    backup_notice: str


class PurgeInitiateRequest(BaseModel):
    password: str = Field(min_length=1, max_length=256)
    confirmation_phrase: str = Field(min_length=1, max_length=128)
    idempotency_key: str | None = Field(default=None, max_length=128)


class PurgeStageResult(BaseModel):
    stage: str
    label: str
    status: str
    deleted_count: int = 0
    note: str | None = None


class PurgeJobResponse(BaseModel):
    job_id: uuid.UUID
    status: str
    current_stage: str
    verification_passed: bool
    stages: list[PurgeStageResult]
    deleted_counts: dict[str, int]
    retained_summary: dict[str, Any]
    error_message: str | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None
