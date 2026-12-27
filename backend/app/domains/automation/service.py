"""Autonomous automation engine with approval gating and run history."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc
from app.core.errors import ConflictError, NotFoundError
from app.domains.audit.service import record_audit_log
from app.domains.auth.models import User
from app.domains.automation.models import (
    AutomationApproval,
    AutomationLevel,
    AutomationRule,
    AutomationRun,
    WorkflowType,
)
from app.domains.automation.schemas import (
    AutomationApprovalResponse,
    AutomationRuleCreateRequest,
    AutomationRuleResponse,
    AutomationRuleUpdateRequest,
    AutomationRunResponse,
)
from app.domains.bills.service import list_bills
from app.domains.budgets.service import list_budgets
from app.domains.credit_cards.service import list_credit_cards
from app.domains.net_worth.service import capture_snapshot, compute_current_net_worth
from app.domains.subscriptions.service import list_subscriptions
from app.domains.transactions.models import TransactionType
from app.domains.transactions.schemas import TransactionCreateRequest
from app.domains.transactions.service import create_transaction, list_transactions


def _to_rule_resp(r: AutomationRule) -> AutomationRuleResponse:
    return AutomationRuleResponse(
        id=r.id,
        name=r.name,
        workflow_type=r.workflow_type,
        automation_level=r.automation_level,
        schedule_cron=r.schedule_cron,
        status=r.status,
        last_run_at=ensure_utc(r.last_run_at) if r.last_run_at else None,
        created_at=ensure_utc(r.created_at),
    )


def _to_run_resp(run: AutomationRun) -> AutomationRunResponse:
    return AutomationRunResponse(
        id=run.id,
        rule_id=run.rule_id,
        status=run.status,
        summary=run.summary,
        result_json=run.result_json or {},
        error_message=run.error_message,
        started_at=ensure_utc(run.started_at),
        completed_at=ensure_utc(run.completed_at) if run.completed_at else None,
    )


def _to_approval_resp(a: AutomationApproval) -> AutomationApprovalResponse:
    return AutomationApprovalResponse(
        id=a.id,
        run_id=a.run_id,
        action_type=a.action_type,
        description=a.description,
        proposed_payload=a.proposed_payload or {},
        status=a.status,
        decided_at=ensure_utc(a.decided_at) if a.decided_at else None,
        created_at=ensure_utc(a.created_at),
    )


async def create_rule(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: AutomationRuleCreateRequest,
) -> AutomationRuleResponse:
    rule = AutomationRule(
        user_id=user_id,
        name=payload.name.strip(),
        workflow_type=payload.workflow_type.value,
        automation_level=payload.automation_level.value,
        schedule_cron=payload.schedule_cron.strip(),
        status="active",
        config_json=payload.config_json,
    )
    session.add(rule)
    await session.flush()
    await record_audit_log(
        session,
        user_id=user_id,
        action="automation.rule_create",
        resource_type="automation_rule",
        resource_id=rule.id,
        details={"workflow_type": rule.workflow_type, "level": rule.automation_level},
    )
    await session.commit()
    await session.refresh(rule)
    return _to_rule_resp(rule)


async def list_rules(session: AsyncSession, *, user_id: uuid.UUID) -> list[AutomationRuleResponse]:
    rows = list(
        (
            await session.execute(
                select(AutomationRule)
                .where(AutomationRule.user_id == user_id)
                .order_by(AutomationRule.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [_to_rule_resp(r) for r in rows]


async def update_rule(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    rule_id: uuid.UUID,
    payload: AutomationRuleUpdateRequest,
) -> AutomationRuleResponse:
    rule = (
        await session.execute(
            select(AutomationRule).where(
                AutomationRule.id == rule_id, AutomationRule.user_id == user_id
            )
        )
    ).scalar_one_or_none()
    if rule is None:
        raise NotFoundError("Automation rule not found.", code="AUTOMATION_RULE_NOT_FOUND")
    if payload.status is not None:
        rule.status = payload.status
    if payload.automation_level is not None:
        rule.automation_level = payload.automation_level.value
    if payload.schedule_cron is not None:
        rule.schedule_cron = payload.schedule_cron.strip()
    await session.commit()
    await session.refresh(rule)
    return _to_rule_resp(rule)


async def execute_rule(
    session: AsyncSession,
    *,
    user: User,
    rule_id: uuid.UUID,
) -> AutomationRunResponse:
    rule = (
        await session.execute(
            select(AutomationRule).where(
                AutomationRule.id == rule_id, AutomationRule.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if rule is None:
        raise NotFoundError("Automation rule not found.", code="AUTOMATION_RULE_NOT_FOUND")
    if rule.status != "active":
        raise ConflictError("Paused automation rule cannot run.", code="AUTOMATION_PAUSED")

    started = datetime.now(UTC)
    run = AutomationRun(
        user_id=user.id,
        rule_id=rule.id,
        status="completed",
        summary="",
        result_json={},
        started_at=started,
    )
    session.add(run)
    await session.flush()

    summary = ""
    result_data: dict[str, Any] = {}
    wt = rule.workflow_type

    if wt == WorkflowType.UPCOMING_PAYMENTS_SUMMARY.value:
        bills = await list_bills(session, user_id=user.id)
        subs = await list_subscriptions(session, user_id=user.id)
        cards = await list_credit_cards(session, user_id=user.id)
        result_data = {
            "upcoming_bills_total": bills.upcoming_total,
            "overdue_bills": bills.overdue_count,
            "monthly_subscriptions": subs.monthly_total,
            "credit_card_outstanding": cards.total_outstanding,
        }
        summary = (
            f"Bills {bills.upcoming_total} ({bills.overdue_count} overdue), "
            f"Cards {cards.total_outstanding}, Subs/mo {subs.monthly_total}."
        )
    elif wt == WorkflowType.BUDGET_ALERT_CHECK.value:
        budgets = await list_budgets(session, user_id=user.id)
        flagged = [
            {"name": b.name, "utilization_pct": b.utilization_pct, "over": b.is_over_budget}
            for b in budgets.budgets
            if Decimal(b.utilization_pct) >= Decimal("80")
        ]
        result_data = {"flagged_budgets": flagged, "total_checked": len(budgets.budgets)}
        summary = f"Checked {len(budgets.budgets)} budgets; {len(flagged)} at or above 80%."
    elif wt == WorkflowType.SUBSCRIPTION_RENEWAL_CHECK.value:
        subs = await list_subscriptions(session, user_id=user.id)
        result_data = {
            "active_count": subs.active_count,
            "monthly_total": subs.monthly_total,
            "annual_total": subs.annual_total,
        }
        summary = f"{subs.active_count} active subscriptions totaling {subs.monthly_total}/mo."
    elif wt == WorkflowType.UNUSUAL_SPENDING_CHECK.value:
        txs = await list_transactions(session, user_id=user.id, limit=50)
        amounts = [Decimal(t.amount) for t in txs.items if t.tx_type == "expense"]
        avg = (sum(amounts, Decimal("0")) / len(amounts)) if amounts else Decimal("0")
        threshold = avg * Decimal("2")
        outliers = [
            {"id": str(t.id), "description": t.description, "amount": t.amount}
            for t in txs.items
            if t.tx_type == "expense" and avg > 0 and Decimal(t.amount) > threshold
        ]
        result_data = {"outlier_count": len(outliers), "outliers": outliers}
        summary = f"Scanned {len(amounts)} expenses; {len(outliers)} unusual outliers found."
    elif wt == WorkflowType.MONTHLY_NET_WORTH_SNAPSHOT.value:
        if rule.automation_level == AutomationLevel.PRE_AUTHORIZED.value:
            snap = await capture_snapshot(
                session, user_id=user.id, currency=user.base_currency
            )
            result_data = snap.model_dump(mode="json")
            summary = f"Captured net worth snapshot: {snap.net_worth} {snap.currency}."
        elif rule.automation_level == AutomationLevel.SUGGESTED.value:
            nw = await compute_current_net_worth(
                session, user_id=user.id, currency=user.base_currency
            )
            result_data = nw.model_dump(mode="json")
            run.status = "awaiting_approval"
            summary = f"Awaiting approval to snapshot net worth ({nw.net_worth} {nw.currency})."
            session.add(
                AutomationApproval(
                    user_id=user.id,
                    run_id=run.id,
                    action_type="capture_net_worth_snapshot",
                    description=(
                        f"Capture net worth snapshot of {nw.net_worth} {nw.currency} "
                        f"for {nw.snapshot_date}."
                    ),
                    proposed_payload={"currency": nw.currency},
                    status="pending",
                )
            )
        else:
            nw = await compute_current_net_worth(
                session, user_id=user.id, currency=user.base_currency
            )
            result_data = nw.model_dump(mode="json")
            summary = f"Read-only net worth check: {nw.net_worth} {nw.currency}."

    run.summary = summary[:500]
    run.result_json = result_data
    run.completed_at = datetime.now(UTC) if run.status != "awaiting_approval" else None
    rule.last_run_at = started

    await record_audit_log(
        session,
        user_id=user.id,
        action="automation.run",
        resource_type="automation_run",
        resource_id=run.id,
        details={"rule_id": str(rule.id), "workflow_type": wt, "status": run.status},
    )
    await session.commit()
    await session.refresh(run)
    return _to_run_resp(run)


async def list_runs(session: AsyncSession, *, user_id: uuid.UUID) -> list[AutomationRunResponse]:
    rows = list(
        (
            await session.execute(
                select(AutomationRun)
                .where(AutomationRun.user_id == user_id)
                .order_by(AutomationRun.started_at.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    return [_to_run_resp(r) for r in rows]


async def list_approvals(
    session: AsyncSession, *, user_id: uuid.UUID
) -> list[AutomationApprovalResponse]:
    rows = list(
        (
            await session.execute(
                select(AutomationApproval)
                .where(AutomationApproval.user_id == user_id)
                .order_by(AutomationApproval.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [_to_approval_resp(a) for a in rows]


async def decide_approval(
    session: AsyncSession,
    *,
    user: User,
    approval_id: uuid.UUID,
    decision: str,
) -> AutomationApprovalResponse:
    approval = (
        await session.execute(
            select(AutomationApproval).where(
                AutomationApproval.id == approval_id,
                AutomationApproval.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if approval is None:
        raise NotFoundError("Approval request not found.", code="APPROVAL_NOT_FOUND")
    if approval.status != "pending":
        raise ConflictError("Approval has already been decided.", code="APPROVAL_ALREADY_DECIDED")

    run = (
        await session.execute(
            select(AutomationRun).where(
                AutomationRun.id == approval.run_id, AutomationRun.user_id == user.id
            )
        )
    ).scalar_one_or_none()

    now = datetime.now(UTC)
    approval.status = decision
    approval.decided_at = now

    if decision == "approved" and approval.action_type == "capture_net_worth_snapshot":
        ccy = str(approval.proposed_payload.get("currency") or user.base_currency)
        snap = await capture_snapshot(session, user_id=user.id, currency=ccy)
        if run is not None:
            run.status = "completed"
            run.summary = f"Approved & captured snapshot: {snap.net_worth} {snap.currency}."
            run.result_json = snap.model_dump(mode="json")
            run.completed_at = now
    elif decision == "approved" and approval.action_type == "ai_record_transaction":
        payload = approval.proposed_payload
        idem = str(payload.get("idempotency_key") or f"approval-{approval.id}")[:128]
        tx = await create_transaction(
            session,
            user_id=user.id,
            payload=TransactionCreateRequest(
                tx_type=TransactionType(str(payload["tx_type"])),
                amount=Decimal(str(payload["amount"])),
                currency=str(payload.get("currency") or user.base_currency),
                source_account_id=uuid.UUID(str(payload["source_account_id"])),
                destination_account_id=uuid.UUID(str(payload["destination_account_id"])),
                description=str(payload["description"]),
                merchant=str(payload["merchant"]) if payload.get("merchant") else None,
            ),
            idempotency_key=idem,
        )
        if run is not None:
            run.status = "completed"
            run.summary = (
                f"Approved & posted {tx.tx_type}: {tx.amount} {tx.currency} — {tx.description}"
            )[:500]
            run.result_json = tx.model_dump(mode="json")
            run.completed_at = now
    elif decision == "rejected" and run is not None:
        run.status = "cancelled"
        run.summary = "Rejected by user."
        run.completed_at = now

    await record_audit_log(
        session,
        user_id=user.id,
        action=f"automation.approval_{decision}",
        resource_type="automation_approval",
        resource_id=approval.id,
        details={"action_type": approval.action_type},
    )
    await session.commit()
    await session.refresh(approval)
    return _to_approval_resp(approval)
