"""Budgets domain service calculating real spent amounts from the double-entry ledger."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, time
from decimal import ROUND_HALF_EVEN, Decimal

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError, ValidationError
from app.core.money import SCALE, Money
from app.domains.accounts.models import AccountType, FinancialAccount
from app.domains.audit.service import record_audit_log
from app.domains.budgets.models import Budget
from app.domains.budgets.schemas import (
    BudgetCreateRequest,
    BudgetResponse,
    BudgetsListResponse,
    BudgetUpdateRequest,
)
from app.domains.ledger.models import LedgerJournalEntry, LedgerPosting, PostingDirection

_TWO_DP = Decimal("0.01")


async def _compute_budget_spent(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    budget: Budget,
) -> Decimal:
    start_dt = datetime.combine(budget.start_date, time.min, tzinfo=UTC)
    end_dt = datetime.combine(budget.end_date, time.max, tzinfo=UTC)

    debit_expr = func.coalesce(
        func.sum(
            case(
                (LedgerPosting.direction == PostingDirection.DEBIT.value, LedgerPosting.amount),
                else_=Decimal("0"),
            )
        ),
        Decimal("0"),
    )
    credit_expr = func.coalesce(
        func.sum(
            case(
                (LedgerPosting.direction == PostingDirection.CREDIT.value, LedgerPosting.amount),
                else_=Decimal("0"),
            )
        ),
        Decimal("0"),
    )

    stmt = (
        select(debit_expr, credit_expr)
        .select_from(LedgerPosting)
        .join(LedgerJournalEntry, LedgerPosting.entry_id == LedgerJournalEntry.id)
        .join(FinancialAccount, LedgerPosting.account_id == FinancialAccount.id)
        .where(
            LedgerPosting.user_id == user_id,
            LedgerPosting.currency == budget.currency,
            FinancialAccount.account_type == AccountType.EXPENSE.value,
            LedgerJournalEntry.posted_at >= start_dt,
            LedgerJournalEntry.posted_at <= end_dt,
        )
    )
    if budget.expense_account_id is not None:
        stmt = stmt.where(LedgerPosting.account_id == budget.expense_account_id)

    row = (await session.execute(stmt)).one()
    debits = Decimal(str(row[0]))
    credits = Decimal(str(row[1]))
    # Refunds & reversals credit expense accounts, accurately reducing net spend.
    return (debits - credits).quantize(SCALE, rounding=ROUND_HALF_EVEN)


def _to_response(budget: Budget, spent: Decimal) -> BudgetResponse:
    limit = budget.amount_limit.quantize(SCALE)
    remaining = (limit - spent).quantize(SCALE)
    util = (
        ((spent / limit) * Decimal("100")).quantize(_TWO_DP, rounding=ROUND_HALF_EVEN)
        if limit > 0
        else Decimal("0.00")
    )
    return BudgetResponse(
        id=budget.id,
        name=budget.name,
        expense_account_id=budget.expense_account_id,
        amount_limit=f"{limit:.4f}",
        spent_amount=f"{spent:.4f}",
        remaining_amount=f"{remaining:.4f}",
        utilization_pct=f"{max(Decimal('0.00'), util):.2f}",
        is_over_budget=(spent > limit),
        currency=budget.currency,
        period=budget.period,
        start_date=budget.start_date,
        end_date=budget.end_date,
        is_active=budget.is_active,
        created_at=budget.created_at,
    )


async def create_budget(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: BudgetCreateRequest,
) -> BudgetResponse:
    if payload.end_date < payload.start_date:
        raise ValidationError(
            "end_date must be on or after start_date.",
            code="INVALID_BUDGET_DATE_RANGE",
        )
    if payload.expense_account_id is not None:
        acc = (
            await session.execute(
                select(FinancialAccount).where(
                    FinancialAccount.id == payload.expense_account_id,
                    FinancialAccount.user_id == user_id,
                )
            )
        ).scalar_one_or_none()
        if acc is None:
            raise NotFoundError("Expense account not found.", code="ACCOUNT_NOT_FOUND")
        if acc.account_type != AccountType.EXPENSE.value:
            raise ValidationError(
                "Budget expense_account_id must refer to an expense account.",
                code="INVALID_BUDGET_ACCOUNT_TYPE",
            )

    limit_money = Money.of(payload.amount_limit, payload.currency)
    budget = Budget(
        user_id=user_id,
        name=payload.name.strip(),
        expense_account_id=payload.expense_account_id,
        amount_limit=limit_money.amount,
        currency=limit_money.currency,
        period=payload.period.value,
        start_date=payload.start_date,
        end_date=payload.end_date,
        is_active=True,
    )
    session.add(budget)
    await session.flush()

    await record_audit_log(
        session,
        user_id=user_id,
        action="budget.create",
        resource_type="budget",
        resource_id=budget.id,
        details={"amount_limit": limit_money.to_str(), "period": budget.period},
    )
    await session.commit()
    await session.refresh(budget)

    spent = await _compute_budget_spent(session, user_id=user_id, budget=budget)
    return _to_response(budget, spent)


async def delete_budget(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    budget_id: uuid.UUID,
) -> None:
    budget = (
        await session.execute(
            select(Budget).where(Budget.id == budget_id, Budget.user_id == user_id)
        )
    ).scalar_one_or_none()
    if budget is None:
        raise NotFoundError("Budget not found.", code="BUDGET_NOT_FOUND")
    await session.delete(budget)
    await record_audit_log(
        session,
        user_id=user_id,
        action="budget.delete",
        resource_type="budget",
        resource_id=budget_id,
        details={"name": budget.name},
    )
    await session.commit()


async def list_budgets(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> BudgetsListResponse:
    budgets = list(
        (
            await session.execute(
                select(Budget)
                .where(Budget.user_id == user_id, Budget.is_active.is_(True))
                .order_by(Budget.end_date.asc(), Budget.name.asc())
            )
        )
        .scalars()
        .all()
    )
    items: list[BudgetResponse] = []
    for budget in budgets:
        spent = await _compute_budget_spent(session, user_id=user_id, budget=budget)
        items.append(_to_response(budget, spent))
    return BudgetsListResponse(budgets=items)


async def update_budget(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    budget_id: uuid.UUID,
    payload: BudgetUpdateRequest,
) -> BudgetResponse:
    budget = (
        await session.execute(
            select(Budget).where(Budget.id == budget_id, Budget.user_id == user_id)
        )
    ).scalar_one_or_none()
    if budget is None:
        raise NotFoundError("Budget not found.", code="BUDGET_NOT_FOUND")

    if payload.name is not None:
        budget.name = payload.name.strip()
    if payload.amount_limit is not None:
        budget.amount_limit = Money.of(payload.amount_limit, budget.currency).amount
    if payload.is_active is not None:
        budget.is_active = payload.is_active

    await record_audit_log(
        session,
        user_id=user_id,
        action="budget.update",
        resource_type="budget",
        resource_id=budget.id,
        details=payload.model_dump(mode="json", exclude_unset=True),
    )
    await session.commit()
    await session.refresh(budget)

    spent = await _compute_budget_spent(session, user_id=user_id, budget=budget)
    return _to_response(budget, spent)
