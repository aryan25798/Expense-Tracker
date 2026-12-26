"""Pydantic schemas for loans, amortization schedules, and repayments."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator

from app.domains.loans.models import LoanType


class LoanCreateRequest(BaseModel):
    lender: str = Field(min_length=1, max_length=120)
    loan_name: str = Field(min_length=1, max_length=120)
    loan_type: LoanType
    principal_amount: Decimal = Field(gt=Decimal("0"))
    outstanding_principal: Decimal | None = Field(default=None, ge=Decimal("0"))
    annual_interest_rate: Decimal = Field(ge=Decimal("0"), le=Decimal("100"))
    tenure_months: int = Field(ge=1, le=600)
    emi_amount: Decimal | None = Field(default=None, gt=Decimal("0"))
    currency: str = Field(default="INR", min_length=3, max_length=3)
    start_date: date

    @field_validator("currency")
    @classmethod
    def _normalize_currency(cls, value: str) -> str:
        code = value.strip().upper()
        if len(code) != 3 or not code.isalpha():
            raise ValueError("currency must be a 3-letter ISO-4217 code.")
        return code


class LoanResponse(BaseModel):
    id: uuid.UUID
    account_id: uuid.UUID
    lender: str
    loan_name: str
    loan_type: str
    principal_amount: str
    outstanding_principal: str
    annual_interest_rate: str
    tenure_months: int
    emi_amount: str
    currency: str
    start_date: date
    maturity_date: date
    status: str
    created_at: datetime


class LoansSummaryResponse(BaseModel):
    loans: list[LoanResponse]
    total_outstanding: str
    total_monthly_emi: str


class AmortizationRow(BaseModel):
    installment_number: int
    payment_date: date
    opening_balance: str
    emi_amount: str
    principal_component: str
    interest_component: str
    closing_balance: str


class AmortizationScheduleResponse(BaseModel):
    loan_id: uuid.UUID
    total_interest: str
    total_payable: str
    schedule: list[AmortizationRow]


class LoanRepaymentCreateRequest(BaseModel):
    payment_date: date
    principal_component: Decimal = Field(ge=Decimal("0"))
    interest_component: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    is_prepayment: bool = False
    source_account_id: uuid.UUID | None = None
    interest_expense_account_id: uuid.UUID | None = None


class LoanRepaymentResponse(BaseModel):
    id: uuid.UUID
    loan_id: uuid.UUID
    payment_date: date
    total_paid: str
    principal_component: str
    interest_component: str
    is_prepayment: bool
    transaction_id: uuid.UUID | None
    remaining_outstanding: str
    loan_status: str
