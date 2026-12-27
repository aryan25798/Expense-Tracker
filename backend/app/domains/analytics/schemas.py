"""Pydantic schemas for dashboard analytics and cash-flow trends."""

from __future__ import annotations

from decimal import Decimal

from pydantic import BaseModel, Field


class ScenarioSimulateRequest(BaseModel):
    current_net_worth: Decimal = Field(default=Decimal("0"))
    monthly_contribution: Decimal = Field(ge=Decimal("0"))
    annual_return_pct: Decimal = Field(ge=Decimal("0"), le=Decimal("30"))
    inflation_pct: Decimal = Field(default=Decimal("6"), ge=Decimal("0"), le=Decimal("15"))
    years: int = Field(ge=1, le=50)
    monthly_expenses_today: Decimal | None = Field(default=None, ge=Decimal("0"))


class ScenarioYearPoint(BaseModel):
    year: int
    nominal_corpus: str
    real_corpus: str
    total_contributed: str
    fire_target_nominal: str | None


class ScenarioSimulateResponse(BaseModel):
    final_nominal_corpus: str
    final_real_corpus: str
    total_contributed: str
    total_growth: str
    fire_target_today: str | None
    projected_fire_year: int | None
    points: list[ScenarioYearPoint]


class ExpenseBreakdownItem(BaseModel):
    account_name: str
    amount: str
    percentage: str


class MonthlyCashFlowPoint(BaseModel):
    month: str
    income: str
    expense: str
    net_cash_flow: str


class RecurringExpenseHint(BaseModel):
    merchant: str
    estimated_amount: str
    occurrences: int
    avg_interval_days: int


class SpendAnomalyHint(BaseModel):
    category: str
    current_30d: str
    previous_30d: str
    delta_pct: str


class AnalyticsInsightsResponse(BaseModel):
    currency: str
    current_liquid_balance: str
    upcoming_bills_30d: str
    recurring_subscriptions_30d: str
    projected_30d_balance: str
    probable_recurring: list[RecurringExpenseHint]
    spend_anomalies: list[SpendAnomalyHint]


class DashboardAnalyticsResponse(BaseModel):
    currency: str
    period_days: int
    period_income: str
    period_expense: str
    net_cash_flow: str
    savings_rate_pct: str
    net_worth: str
    total_assets: str
    total_liabilities: str
    investment_value: str
    credit_card_outstanding: str
    credit_card_utilization_pct: str
    monthly_subscriptions: str
    upcoming_bills_total: str
    overdue_bills_count: int
    total_loan_outstanding: str
    total_monthly_emi: str
    over_budget_count: int
    expense_breakdown: list[ExpenseBreakdownItem]
    monthly_trend: list[MonthlyCashFlowPoint]
