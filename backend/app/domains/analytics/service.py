"""Authoritative cross-domain analytics computed directly from PostgreSQL ledger data."""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_EVEN, Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc
from app.core.money import SCALE
from app.domains.accounts.models import AccountType, FinancialAccount
from app.domains.analytics.schemas import (
    DashboardAnalyticsResponse,
    ExpenseBreakdownItem,
    MonthlyCashFlowPoint,
)
from app.domains.bills.service import list_bills
from app.domains.budgets.service import list_budgets
from app.domains.credit_cards.service import list_credit_cards
from app.domains.ledger.models import LedgerJournalEntry, LedgerPosting, PostingDirection
from app.domains.loans.service import list_loans
from app.domains.net_worth.service import compute_current_net_worth
from app.domains.subscriptions.service import list_subscriptions

_TWO_DP = Decimal("0.01")


async def get_dashboard_analytics(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    currency: str,
    period_days: int = 30,
) -> DashboardAnalyticsResponse:
    """Compute real cash flow, savings rate, breakdown, trend, and cross-domain KPIs."""
    ccy = currency.strip().upper()
    days = max(1, min(period_days, 365))
    now = datetime.now(UTC)
    period_start = now - timedelta(days=days)
    trend_start = now - timedelta(days=185)

    posting_rows = (
        await session.execute(
            select(
                LedgerPosting.direction,
                LedgerPosting.amount,
                LedgerJournalEntry.posted_at,
                FinancialAccount.account_type,
                FinancialAccount.name,
            )
            .select_from(LedgerPosting)
            .join(LedgerJournalEntry, LedgerPosting.entry_id == LedgerJournalEntry.id)
            .join(FinancialAccount, LedgerPosting.account_id == FinancialAccount.id)
            .where(
                LedgerPosting.user_id == user_id,
                LedgerPosting.currency == ccy,
                FinancialAccount.account_type.in_(
                    [AccountType.INCOME.value, AccountType.EXPENSE.value]
                ),
                LedgerJournalEntry.posted_at >= trend_start,
            )
        )
    ).all()

    period_income = Decimal("0.0000")
    period_expense = Decimal("0.0000")
    expense_by_name: dict[str, Decimal] = defaultdict(lambda: Decimal("0.0000"))
    monthly_inc: dict[str, Decimal] = defaultdict(lambda: Decimal("0.0000"))
    monthly_exp: dict[str, Decimal] = defaultdict(lambda: Decimal("0.0000"))

    for direction, amount, posted_at, acc_type, acc_name in posting_rows:
        amt = Decimal(str(amount)).quantize(SCALE)
        dt = ensure_utc(posted_at)
        month_key = dt.strftime("%Y-%m")

        if acc_type == AccountType.INCOME.value:
            signed = amt if direction == PostingDirection.CREDIT.value else -amt
            monthly_inc[month_key] += signed
            if dt >= period_start:
                period_income += signed
        elif acc_type == AccountType.EXPENSE.value:
            signed = amt if direction == PostingDirection.DEBIT.value else -amt
            monthly_exp[month_key] += signed
            if dt >= period_start:
                period_expense += signed
                expense_by_name[str(acc_name)] += signed

    net_cf = (period_income - period_expense).quantize(SCALE)
    savings_rate = (
        ((net_cf / period_income) * Decimal("100")).quantize(_TWO_DP, rounding=ROUND_HALF_EVEN)
        if period_income > Decimal("0")
        else Decimal("0.00")
    )

    breakdown: list[ExpenseBreakdownItem] = []
    for name, amt in sorted(expense_by_name.items(), key=lambda kv: kv[1], reverse=True):
        if amt <= 0:
            continue
        pct = (
            ((amt / period_expense) * Decimal("100")).quantize(_TWO_DP, rounding=ROUND_HALF_EVEN)
            if period_expense > Decimal("0")
            else Decimal("0.00")
        )
        breakdown.append(
            ExpenseBreakdownItem(account_name=name, amount=f"{amt:.4f}", percentage=f"{pct:.2f}")
        )

    all_months = sorted(set(monthly_inc.keys()) | set(monthly_exp.keys()))[-6:]
    monthly_trend = [
        MonthlyCashFlowPoint(
            month=m,
            income=f"{monthly_inc[m].quantize(SCALE):.4f}",
            expense=f"{monthly_exp[m].quantize(SCALE):.4f}",
            net_cash_flow=f"{(monthly_inc[m] - monthly_exp[m]).quantize(SCALE):.4f}",
        )
        for m in all_months
    ]

    nw = await compute_current_net_worth(session, user_id=user_id, currency=ccy)
    cards = await list_credit_cards(session, user_id=user_id)
    subs = await list_subscriptions(session, user_id=user_id)
    bills = await list_bills(session, user_id=user_id)
    loans = await list_loans(session, user_id=user_id)
    budgets = await list_budgets(session, user_id=user_id)
    over_budget_count = sum(1 for b in budgets.budgets if b.is_over_budget)

    return DashboardAnalyticsResponse(
        currency=ccy,
        period_days=days,
        period_income=f"{period_income.quantize(SCALE):.4f}",
        period_expense=f"{period_expense.quantize(SCALE):.4f}",
        net_cash_flow=f"{net_cf:.4f}",
        savings_rate_pct=f"{savings_rate:.2f}",
        net_worth=nw.net_worth,
        total_assets=nw.total_assets,
        total_liabilities=nw.total_liabilities,
        investment_value=nw.investment_value,
        credit_card_outstanding=cards.total_outstanding,
        credit_card_utilization_pct=cards.overall_utilization_pct,
        monthly_subscriptions=subs.monthly_total,
        upcoming_bills_total=bills.upcoming_total,
        overdue_bills_count=bills.overdue_count,
        total_loan_outstanding=loans.total_outstanding,
        total_monthly_emi=loans.total_monthly_emi,
        over_budget_count=over_budget_count,
        expense_breakdown=breakdown,
        monthly_trend=monthly_trend,
    )
