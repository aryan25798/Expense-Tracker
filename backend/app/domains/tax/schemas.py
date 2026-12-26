"""Pydantic schemas for Indian FY tax records and regime comparison."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, Field

from app.domains.tax.models import TaxRecordType


class TaxRecordCreateRequest(BaseModel):
    financial_year: str = Field(default="FY2025-26", min_length=4, max_length=16)
    record_type: TaxRecordType
    section: str | None = Field(default=None, max_length=32)
    title: str = Field(min_length=1, max_length=160)
    amount: Decimal = Field(ge=Decimal("0"))
    currency: str = Field(default="INR", min_length=3, max_length=3)
    notes: str | None = Field(default=None, max_length=500)


class TaxRecordResponse(BaseModel):
    id: uuid.UUID
    financial_year: str
    record_type: str
    section: str | None
    title: str
    amount: str
    currency: str
    notes: str | None
    created_at: datetime


class TaxSummaryResponse(BaseModel):
    financial_year: str
    rule_version: str
    gross_income: str
    capital_gains_stcg: str
    capital_gains_ltcg: str
    deduction_80c_claimed: str
    deduction_80c_allowed: str
    deduction_80d: str
    deduction_nps_allowed: str
    hra_exemption: str
    new_regime_taxable_income: str
    new_regime_tax: str
    old_regime_taxable_income: str
    old_regime_tax: str
    recommended_regime: str
    tds_and_advance_paid: str
    net_tax_payable: str
