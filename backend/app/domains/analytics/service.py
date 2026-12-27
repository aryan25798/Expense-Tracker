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
    AnalyticsInsightsResponse,
    DashboardAnalyticsResponse,
    ExpenseBreakdownItem,
    MonthlyCashFlowPoint,
    RecurringExpenseHint,
    ScenarioSimulateRequest,
    ScenarioSimulateResponse,
    ScenarioYearPoint,
    SpendAnomalyHint,
)
from app.domains.bills.service import list_bills
from app.domains.budgets.service import list_budgets
from app.domains.credit_cards.service import list_credit_cards
from app.domains.ledger.models import LedgerJournalEntry, LedgerPosting, PostingDirection
from app.domains.loans.service import list_loans
from app.domains.net_worth.service import compute_current_net_worth
from app.domains.subscriptions.service import list_subscriptions
from app.domains.transactions.models import Transaction, TransactionType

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


async def get_analytics_insights(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    currency: str,
) -> AnalyticsInsightsResponse:
    """Compute 30-day cash-flow runway, probable recurring expenses, and spend anomalies."""
    ccy = currency.strip().upper()
    now = datetime.now(UTC)
    d30 = now - timedelta(days=30)
    d60 = now - timedelta(days=60)
    d120 = now - timedelta(days=120)

    # Liquid balance from asset accounts (bank/cash/wallet)
    asset_rows = (
        await session.execute(
            select(LedgerPosting.direction, LedgerPosting.amount)
            .select_from(LedgerPosting)
            .join(FinancialAccount, LedgerPosting.account_id == FinancialAccount.id)
            .where(
                LedgerPosting.user_id == user_id,
                LedgerPosting.currency == ccy,
                FinancialAccount.account_type == AccountType.ASSET.value,
                FinancialAccount.is_active.is_(True),
            )
        )
    ).all()
    liquid_balance = Decimal("0.0000")
    for direction, amount in asset_rows:
        amt = Decimal(str(amount))
        liquid_balance += amt if direction == PostingDirection.DEBIT.value else -amt

    bills = await list_bills(session, user_id=user_id)
    subs = await list_subscriptions(session, user_id=user_id)
    upcoming_bills = Decimal(bills.upcoming_total)
    monthly_subs = Decimal(subs.monthly_total)
    projected_30d = (liquid_balance - upcoming_bills - monthly_subs).quantize(SCALE)

    # Probable recurring expenses from last 120d transactions
    tx_rows = (
        await session.execute(
            select(
                Transaction.merchant,
                Transaction.description,
                Transaction.amount,
                Transaction.occurred_at,
            )
            .where(
                Transaction.user_id == user_id,
                Transaction.currency == ccy,
                Transaction.tx_type == TransactionType.EXPENSE.value,
                Transaction.status == "posted",
                Transaction.occurred_at >= d120,
            )
            .order_by(Transaction.occurred_at.asc())
            .limit(400)
        )
    ).all()
    by_label: dict[str, list[tuple[Decimal, datetime]]] = defaultdict(list)
    for merchant, description, amount, occurred_at in tx_rows:
        label = (merchant or description or "").strip()
        if not label:
            continue
        by_label[label.lower()].append((Decimal(str(amount)), ensure_utc(occurred_at)))

    recurring: list[RecurringExpenseHint] = []
    for key, entries in by_label.items():
        if len(entries) < 2:
            continue
        intervals = [
            (entries[i][1] - entries[i - 1][1]).days
            for i in range(1, len(entries))
            if (entries[i][1] - entries[i - 1][1]).days > 0
        ]
        if not intervals:
            continue
        avg_days = int(sum(intervals) / len(intervals))
        if 20 <= avg_days <= 40:
            avg_amt = (sum((e[0] for e in entries), Decimal("0")) / len(entries)).quantize(SCALE)
            recurring.append(
                RecurringExpenseHint(
                    merchant=key.title()[:80],
                    estimated_amount=f"{avg_amt:.4f}",
                    occurrences=len(entries),
                    avg_interval_days=avg_days,
                )
            )
    recurring.sort(key=lambda r: Decimal(r.estimated_amount), reverse=True)

    # Category spend anomalies (>35% increase vs previous 30d window)
    exp_rows = (
        await session.execute(
            select(
                LedgerPosting.direction,
                LedgerPosting.amount,
                LedgerJournalEntry.posted_at,
                FinancialAccount.name,
            )
            .select_from(LedgerPosting)
            .join(LedgerJournalEntry, LedgerPosting.entry_id == LedgerJournalEntry.id)
            .join(FinancialAccount, LedgerPosting.account_id == FinancialAccount.id)
            .where(
                LedgerPosting.user_id == user_id,
                LedgerPosting.currency == ccy,
                FinancialAccount.account_type == AccountType.EXPENSE.value,
                LedgerJournalEntry.posted_at >= d60,
            )
        )
    ).all()
    curr_cat: dict[str, Decimal] = defaultdict(lambda: Decimal("0.0000"))
    prev_cat: dict[str, Decimal] = defaultdict(lambda: Decimal("0.0000"))
    for direction, amount, posted_at, acc_name in exp_rows:
        amt = Decimal(str(amount))
        signed = amt if direction == PostingDirection.DEBIT.value else -amt
        dt = ensure_utc(posted_at)
        if dt >= d30:
            curr_cat[str(acc_name)] += signed
        else:
            prev_cat[str(acc_name)] += signed

    anomalies: list[SpendAnomalyHint] = []
    for cat, curr_amt in curr_cat.items():
        prev_amt = prev_cat.get(cat, Decimal("0.0000"))
        if prev_amt <= Decimal("0"):
            continue
        delta_pct = ((curr_amt - prev_amt) / prev_amt) * Decimal("100")
        if delta_pct > Decimal("35"):
            anomalies.append(
                SpendAnomalyHint(
                    category=cat,
                    current_30d=f"{curr_amt.quantize(SCALE):.4f}",
                    previous_30d=f"{prev_amt.quantize(SCALE):.4f}",
                    delta_pct=f"{delta_pct.quantize(_TWO_DP, rounding=ROUND_HALF_EVEN):.2f}",
                )
            )
    anomalies.sort(key=lambda a: Decimal(a.delta_pct), reverse=True)

    return AnalyticsInsightsResponse(
        currency=ccy,
        current_liquid_balance=f"{liquid_balance.quantize(SCALE):.4f}",
        upcoming_bills_30d=f"{upcoming_bills.quantize(SCALE):.4f}",
        recurring_subscriptions_30d=f"{monthly_subs.quantize(SCALE):.4f}",
        projected_30d_balance=f"{projected_30d:.4f}",
        probable_recurring=recurring[:5],
        spend_anomalies=anomalies[:5],
    )


def simulate_wealth_scenario(payload: ScenarioSimulateRequest) -> ScenarioSimulateResponse:
    """Deterministic monthly compounding wealth & FIRE projection simulator."""
    corpus = Decimal(str(payload.current_net_worth))
    monthly_contrib = Decimal(str(payload.monthly_contribution))
    total_contributed = corpus
    monthly_rate = (Decimal(str(payload.annual_return_pct)) / Decimal("100")) / Decimal("12")
    annual_inflation = Decimal(str(payload.inflation_pct)) / Decimal("100")

    fire_target_today: Decimal | None = None
    if payload.monthly_expenses_today is not None and payload.monthly_expenses_today > 0:
        # Classic 4% safe-withdrawal rule (25x annual expenses).
        fire_target_today = (
            Decimal(str(payload.monthly_expenses_today)) * Decimal("12") * Decimal("25")
        ).quantize(SCALE)

    points: list[ScenarioYearPoint] = []
    projected_fire_year: int | None = None

    for year in range(1, payload.years + 1):
        for _ in range(12):
            corpus = corpus * (Decimal("1") + monthly_rate) + monthly_contrib
            total_contributed += monthly_contrib

        inflation_factor = (Decimal("1") + annual_inflation) ** year
        real_corpus = (corpus / inflation_factor).quantize(SCALE)
        fire_nominal: Decimal | None = None
        if fire_target_today is not None:
            fire_nominal = (fire_target_today * inflation_factor).quantize(SCALE)
            if projected_fire_year is None and corpus >= fire_nominal:
                projected_fire_year = year

        points.append(
            ScenarioYearPoint(
                year=year,
                nominal_corpus=f"{corpus.quantize(SCALE):.4f}",
                real_corpus=f"{real_corpus:.4f}",
                total_contributed=f"{total_contributed.quantize(SCALE):.4f}",
                fire_target_nominal=f"{fire_nominal:.4f}" if fire_nominal is not None else None,
            )
        )

    final_nominal = corpus.quantize(SCALE)
    final_real = Decimal(points[-1].real_corpus) if points else final_nominal
    final_contrib = total_contributed.quantize(SCALE)
    return ScenarioSimulateResponse(
        final_nominal_corpus=f"{final_nominal:.4f}",
        final_real_corpus=f"{final_real:.4f}",
        total_contributed=f"{final_contrib:.4f}",
        total_growth=f"{(final_nominal - final_contrib).quantize(SCALE):.4f}",
        fire_target_today=f"{fire_target_today:.4f}" if fire_target_today is not None else None,
        projected_fire_year=projected_fire_year,
        points=points,
    )
