"""Pydantic schemas for financial goals."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

from app.domains.goals.models import GoalStatus, GoalType


class GoalCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    goal_type: GoalType = GoalType.CUSTOM
    target_amount: Decimal = Field(gt=0)
    saved_amount: Decimal = Field(default=Decimal("0.0000"), ge=0)
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    target_date: date | None = None
    linked_account_id: uuid.UUID | None = None
    notes: str | None = Field(default=None, max_length=500)


class GoalUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    target_amount: Decimal | None = Field(default=None, gt=0)
    target_date: date | None = None
    status: GoalStatus | None = None
    linked_account_id: uuid.UUID | None = None
    clear_linked_account: bool = False
    clear_target_date: bool = False
    notes: str | None = Field(default=None, max_length=500)


class GoalContributionRequest(BaseModel):
    amount: Decimal = Field(gt=0)


class GoalResponse(BaseModel):
    id: uuid.UUID
    name: str
    goal_type: GoalType
    target_amount: str
    saved_amount: str
    current_amount: str
    progress_source: Literal["linked_account", "manual"]
    progress_pct: str
    remaining_amount: str
    months_remaining: int | None
    monthly_required: str | None
    currency: str
    target_date: date | None
    linked_account_id: uuid.UUID | None
    linked_account_name: str | None
    status: GoalStatus
    notes: str | None
    created_at: datetime
    updated_at: datetime
