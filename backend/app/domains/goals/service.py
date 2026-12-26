"""Financial goals service with Decimal progress computation and ownership checks."""

from __future__ import annotations

import uuid
from datetime import date
from decimal import ROUND_HALF_EVEN, Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc
from app.core.errors import NotFoundError, ValidationError
from app.core.money import SCALE
from app.domains.accounts.models import FinancialAccount
from app.domains.accounts.service import list_accounts
from app.domains.audit.service import record_audit_log
from app.domains.goals.models import FinancialGoal, GoalStatus, GoalType
from app.domains.goals.schemas import (
    GoalContributionRequest,
    GoalCreateRequest,
    GoalResponse,
    GoalUpdateRequest,
)

_PCT_SCALE = Decimal("0.01")


def _compute_months_remaining(target_date: date | None) -> int | None:
    if target_date is None:
        return None
    today = date.today()
    months = (target_date.year - today.year) * 12 + (target_date.month - today.month)
    if target_date.day > today.day:
        months += 0
    return max(months, 1) if target_date >= today else 0


def _to_response(
    goal: FinancialGoal,
    account_map: dict[uuid.UUID, tuple[str, Decimal]],
) -> GoalResponse:
    target = Decimal(goal.target_amount).quantize(SCALE, rounding=ROUND_HALF_EVEN)
    saved = Decimal(goal.saved_amount).quantize(SCALE, rounding=ROUND_HALF_EVEN)

    linked_name: str | None = None
    if goal.linked_account_id and goal.linked_account_id in account_map:
        linked_name, linked_balance = account_map[goal.linked_account_id]
        current = max(linked_balance, Decimal("0.0000")).quantize(
            SCALE, rounding=ROUND_HALF_EVEN
        )
        progress_source = "linked_account"
    else:
        current = saved
        progress_source = "manual"

    remaining = max(target - current, Decimal("0.0000")).quantize(
        SCALE, rounding=ROUND_HALF_EVEN
    )
    if target > 0:
        raw_pct = (current / target) * Decimal("100")
        pct = min(max(raw_pct, Decimal("0")), Decimal("100")).quantize(
            _PCT_SCALE, rounding=ROUND_HALF_EVEN
        )
    else:
        pct = Decimal("0.00")

    months_remaining = _compute_months_remaining(goal.target_date)
    monthly_required: str | None = None
    if months_remaining is not None and months_remaining > 0 and remaining > 0:
        mr = (remaining / Decimal(months_remaining)).quantize(SCALE, rounding=ROUND_HALF_EVEN)
        monthly_required = f"{mr:.4f}"
    elif months_remaining == 0 and remaining > 0:
        monthly_required = f"{remaining:.4f}"

    return GoalResponse(
        id=goal.id,
        name=goal.name,
        goal_type=GoalType(goal.goal_type),
        target_amount=f"{target:.4f}",
        saved_amount=f"{saved:.4f}",
        current_amount=f"{current:.4f}",
        progress_source="linked_account" if progress_source == "linked_account" else "manual",
        progress_pct=f"{pct:.2f}",
        remaining_amount=f"{remaining:.4f}",
        months_remaining=months_remaining,
        monthly_required=monthly_required,
        currency=goal.currency,
        target_date=goal.target_date,
        linked_account_id=goal.linked_account_id,
        linked_account_name=linked_name,
        status=GoalStatus(goal.status),
        notes=goal.notes,
        created_at=ensure_utc(goal.created_at),
        updated_at=ensure_utc(goal.updated_at),
    )


async def _account_balance_map(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> dict[uuid.UUID, tuple[str, Decimal]]:
    summary = await list_accounts(session, user_id=user_id, include_inactive=True)
    return {a.id: (a.name, Decimal(a.balance)) for a in summary.accounts}


async def _assert_owned_account(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    account_id: uuid.UUID,
) -> None:
    acc = (
        await session.execute(
            select(FinancialAccount.id).where(
                FinancialAccount.id == account_id,
                FinancialAccount.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if acc is None:
        raise NotFoundError("Linked account not found.", code="ACCOUNT_NOT_FOUND")


async def _get_owned_goal(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    goal_id: uuid.UUID,
) -> FinancialGoal:
    goal = (
        await session.execute(
            select(FinancialGoal).where(
                FinancialGoal.id == goal_id,
                FinancialGoal.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if goal is None:
        raise NotFoundError("Goal not found.", code="GOAL_NOT_FOUND")
    return goal


async def list_goals(session: AsyncSession, *, user_id: uuid.UUID) -> list[GoalResponse]:
    rows = list(
        (
            await session.execute(
                select(FinancialGoal)
                .where(FinancialGoal.user_id == user_id)
                .order_by(FinancialGoal.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    account_map = await _account_balance_map(session, user_id=user_id)
    return [_to_response(g, account_map) for g in rows]


async def create_goal(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    default_currency: str,
    payload: GoalCreateRequest,
) -> GoalResponse:
    if payload.linked_account_id is not None:
        await _assert_owned_account(
            session, user_id=user_id, account_id=payload.linked_account_id
        )

    currency = (payload.currency or default_currency).strip().upper()
    goal = FinancialGoal(
        user_id=user_id,
        name=payload.name.strip(),
        goal_type=payload.goal_type.value,
        target_amount=payload.target_amount.quantize(SCALE, rounding=ROUND_HALF_EVEN),
        saved_amount=payload.saved_amount.quantize(SCALE, rounding=ROUND_HALF_EVEN),
        currency=currency,
        target_date=payload.target_date,
        linked_account_id=payload.linked_account_id,
        status=GoalStatus.ACTIVE.value,
        notes=payload.notes.strip() if payload.notes else None,
    )
    session.add(goal)
    await session.flush()
    await record_audit_log(
        session,
        user_id=user_id,
        action="goal.created",
        resource_type="financial_goal",
        resource_id=str(goal.id),
        details={"name": goal.name, "target_amount": f"{goal.target_amount:.4f}"},
    )
    await session.commit()
    await session.refresh(goal)
    account_map = await _account_balance_map(session, user_id=user_id)
    return _to_response(goal, account_map)


async def update_goal(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    goal_id: uuid.UUID,
    payload: GoalUpdateRequest,
) -> GoalResponse:
    goal = await _get_owned_goal(session, user_id=user_id, goal_id=goal_id)

    if payload.clear_linked_account:
        goal.linked_account_id = None
    elif payload.linked_account_id is not None:
        await _assert_owned_account(
            session, user_id=user_id, account_id=payload.linked_account_id
        )
        goal.linked_account_id = payload.linked_account_id

    if payload.name is not None:
        goal.name = payload.name.strip()
    if payload.target_amount is not None:
        goal.target_amount = payload.target_amount.quantize(SCALE, rounding=ROUND_HALF_EVEN)
    if payload.clear_target_date:
        goal.target_date = None
    elif payload.target_date is not None:
        goal.target_date = payload.target_date
    if payload.status is not None:
        goal.status = payload.status.value
    if payload.notes is not None:
        goal.notes = payload.notes.strip() or None

    await record_audit_log(
        session,
        user_id=user_id,
        action="goal.updated",
        resource_type="financial_goal",
        resource_id=str(goal.id),
        details={"status": goal.status},
    )
    await session.commit()
    await session.refresh(goal)
    account_map = await _account_balance_map(session, user_id=user_id)
    return _to_response(goal, account_map)


async def contribute_goal(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    goal_id: uuid.UUID,
    payload: GoalContributionRequest,
) -> GoalResponse:
    goal = await _get_owned_goal(session, user_id=user_id, goal_id=goal_id)
    if goal.linked_account_id is not None:
        raise ValidationError(
            "Contributions to linked goals are tracked automatically via the "
            "linked account balance."
        )
    added = payload.amount.quantize(SCALE, rounding=ROUND_HALF_EVEN)
    goal.saved_amount = (Decimal(goal.saved_amount) + added).quantize(
        SCALE, rounding=ROUND_HALF_EVEN
    )
    if goal.saved_amount >= goal.target_amount:
        goal.status = GoalStatus.ACHIEVED.value

    await record_audit_log(
        session,
        user_id=user_id,
        action="goal.contributed",
        resource_type="financial_goal",
        resource_id=str(goal.id),
        details={"added": f"{added:.4f}", "saved_amount": f"{goal.saved_amount:.4f}"},
    )
    await session.commit()
    await session.refresh(goal)
    account_map = await _account_balance_map(session, user_id=user_id)
    return _to_response(goal, account_map)


async def delete_goal(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    goal_id: uuid.UUID,
) -> None:
    goal = await _get_owned_goal(session, user_id=user_id, goal_id=goal_id)
    await record_audit_log(
        session,
        user_id=user_id,
        action="goal.deleted",
        resource_type="financial_goal",
        resource_id=str(goal.id),
        details={"name": goal.name},
    )
    await session.delete(goal)
    await session.commit()
