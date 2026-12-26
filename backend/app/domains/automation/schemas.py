"""Pydantic schemas for automation rules, run history, and approvals."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.domains.automation.models import AutomationLevel, WorkflowType


class AutomationRuleCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    workflow_type: WorkflowType
    automation_level: AutomationLevel = AutomationLevel.SUGGESTED
    schedule_cron: str = Field(default="0 9 * * *", min_length=5, max_length=64)
    config_json: dict[str, Any] = Field(default_factory=dict)


class AutomationRuleUpdateRequest(BaseModel):
    status: Literal["active", "paused"] | None = None
    automation_level: AutomationLevel | None = None
    schedule_cron: str | None = Field(default=None, min_length=5, max_length=64)


class AutomationRuleResponse(BaseModel):
    id: uuid.UUID
    name: str
    workflow_type: str
    automation_level: str
    schedule_cron: str
    status: str
    last_run_at: datetime | None
    created_at: datetime


class AutomationRunResponse(BaseModel):
    id: uuid.UUID
    rule_id: uuid.UUID
    status: str
    summary: str
    result_json: dict[str, Any]
    error_message: str | None
    started_at: datetime
    completed_at: datetime | None


class AutomationApprovalResponse(BaseModel):
    id: uuid.UUID
    run_id: uuid.UUID
    action_type: str
    description: str
    proposed_payload: dict[str, Any]
    status: str
    decided_at: datetime | None
    created_at: datetime


class ApprovalDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected"]
