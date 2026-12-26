"""Pydantic schemas for document uploads, extraction review, and batch import."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, Field


class DocumentResponse(BaseModel):
    id: uuid.UUID
    filename: str
    content_type: str
    file_format: str
    size_bytes: int
    sha256_hash: str
    document_category: str
    malware_scan_status: str
    status: str
    extracted_row_count: int
    imported_row_count: int
    reconciliation_summary: dict[str, Any]
    created_at: datetime


class ExtractedItemResponse(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    row_index: int
    raw_evidence: str
    tx_type: str
    occurred_at: datetime | None
    amount: str | None
    currency: str
    description: str
    merchant: str | None
    confidence: str
    is_duplicate: bool
    duplicate_of_transaction_id: uuid.UUID | None
    review_status: str
    imported_transaction_id: uuid.UUID | None
    validation_notes: str | None


class DocumentDetailResponse(BaseModel):
    document: DocumentResponse
    items: list[ExtractedItemResponse]


class ItemReviewUpdateRequest(BaseModel):
    review_status: Literal["pending", "approved", "rejected"]
    tx_type: Literal["expense", "income", "refund", "fee"] | None = None
    amount: Decimal | None = Field(default=None, gt=Decimal("0"))
    description: str | None = Field(default=None, min_length=1, max_length=500)
    merchant: str | None = Field(default=None, max_length=160)
    occurred_at: datetime | None = None


class DocumentImportRequest(BaseModel):
    asset_account_id: uuid.UUID
    expense_account_id: uuid.UUID
    income_account_id: uuid.UUID


class DocumentImportResponse(BaseModel):
    document_id: uuid.UUID
    imported_count: int
    skipped_count: int
    status: str
