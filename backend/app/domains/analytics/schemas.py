"""Pydantic schemas for dashboard analytics and cash-flow trends."""

from __future__ import annotations

from pydantic import BaseModel


class ExpenseBreakdownItem(BaseModel):
    account_name: str
    amount: str
    percentage: str


class MonthlyCashFlowPoint(BaseModel):
    month: str
    income: str
    expense: str
    net_cash_flow: str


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
