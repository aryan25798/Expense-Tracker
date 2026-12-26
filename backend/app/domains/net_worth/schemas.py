"""Pydantic schemas for net worth calculation and historical snapshots."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from pydantic import BaseModel


class NetWorthSummaryResponse(BaseModel):
    currency: str
    snapshot_date: date
    ledger_assets: str
    investment_value: str
    total_assets: str
    total_liabilities: str
    net_worth: str


class NetWorthSnapshotResponse(NetWorthSummaryResponse):
    id: uuid.UUID
    created_at: datetime
