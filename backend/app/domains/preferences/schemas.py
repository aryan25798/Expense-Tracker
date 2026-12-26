"""Pydantic schemas for synced user preferences."""

from __future__ import annotations

import uuid
from typing import Literal

from pydantic import BaseModel, Field


class DashboardSectionsConfig(BaseModel):
    cash_flow: bool = True
    obligations: bool = True
    spending: bool = True
    investments: bool = True
    goals: bool = True
    accounts: bool = True
    recent: bool = True


class UserPreferences(BaseModel):
    density: Literal["comfortable", "compact"] = "comfortable"
    date_format: Literal["DD MMM YYYY", "DD/MM/YYYY", "YYYY-MM-DD"] = "DD MMM YYYY"
    number_locale: Literal["en-IN", "en-US", "en-GB"] = "en-IN"
    dashboard_period_days: Literal[30, 90, 365] = 30
    dashboard_sections: DashboardSectionsConfig = Field(default_factory=DashboardSectionsConfig)
    default_source_account_id: uuid.UUID | None = None
    default_expense_account_id: uuid.UUID | None = None
    default_income_account_id: uuid.UUID | None = None
    notify_bills: bool = True
    notify_budgets: bool = True
    notify_credit_cards: bool = True
    notify_insurance: bool = True
    push_enabled: bool = True
    privacy_mask_previews: bool = True
    quiet_hours_start: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    quiet_hours_end: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    reminder_days_ahead: int = Field(default=7, ge=1, le=30)
