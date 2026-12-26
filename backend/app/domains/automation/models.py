"""Automation rule, run history, and approval queue ORM models."""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import DateTime, ForeignKey, Index, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, JSONType, TimestampMixin, UUIDPrimaryKeyMixin


class AutomationLevel(StrEnum):
    READ_ONLY = "read_only"
    SUGGESTED = "suggested"
    PRE_AUTHORIZED = "pre_authorized"


class WorkflowType(StrEnum):
    UPCOMING_PAYMENTS_SUMMARY = "upcoming_payments_summary"
    BUDGET_ALERT_CHECK = "budget_alert_check"
    SUBSCRIPTION_RENEWAL_CHECK = "subscription_renewal_check"
    MONTHLY_NET_WORTH_SNAPSHOT = "monthly_net_worth_snapshot"
    UNUSUAL_SPENDING_CHECK = "unusual_spending_check"


class AutomationRule(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """User-configured automation rule with explicit authorization boundary."""

    __tablename__ = "automation_rules"
    __table_args__ = (
        Index("ix_automation_rules_user_status", "user_id", "status"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    workflow_type: Mapped[str] = mapped_column(String(48), nullable=False)
    automation_level: Mapped[str] = mapped_column(
        String(24), default=AutomationLevel.SUGGESTED.value, nullable=False
    )
    schedule_cron: Mapped[str] = mapped_column(String(64), default="0 9 * * *", nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="active", nullable=False)
    config_json: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict, nullable=False)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AutomationRun(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Immutable execution log for an automation rule run."""

    __tablename__ = "automation_runs"
    __table_args__ = (
        Index("ix_automation_runs_user_started", "user_id", "started_at"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    rule_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("automation_rules.id", ondelete="CASCADE"),
        nullable=False,
    )
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    summary: Mapped[str] = mapped_column(String(500), nullable=False)
    result_json: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict, nullable=False)
    error_message: Mapped[str | None] = mapped_column(String(500), nullable=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AutomationApproval(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Human-in-the-loop approval request for suggested automation actions."""

    __tablename__ = "automation_approvals"
    __table_args__ = (
        Index("ix_automation_approvals_user_status", "user_id", "status"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    run_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("automation_runs.id", ondelete="CASCADE"),
        nullable=False,
    )
    action_type: Mapped[str] = mapped_column(String(64), nullable=False)
    description: Mapped[str] = mapped_column(String(500), nullable=False)
    proposed_payload: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
