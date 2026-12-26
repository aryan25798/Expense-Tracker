"""Pydantic schemas for governance audit logs, personal data export, and system health."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel


class AuditLogResponse(BaseModel):
    id: uuid.UUID
    correlation_id: str | None
    action: str
    resource_type: str
    resource_id: str | None
    details: dict[str, Any]
    created_at: datetime


class PersonalDataExportResponse(BaseModel):
    exported_at: datetime
    user: dict[str, Any]
    accounts: list[dict[str, Any]]
    transactions: list[dict[str, Any]]
    credit_cards: dict[str, Any]
    subscriptions: dict[str, Any]
    budgets: dict[str, Any]
    bills: dict[str, Any]
    investments: dict[str, Any]
    loans: dict[str, Any]
    net_worth: dict[str, Any]
    insurance: dict[str, Any]
    tax_records: list[dict[str, Any]]
