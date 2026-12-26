"""Tax REST API endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.tax.schemas import (
    TaxRecordCreateRequest,
    TaxRecordResponse,
    TaxSummaryResponse,
)
from app.domains.tax.service import create_tax_record, get_tax_summary, list_tax_records

router = APIRouter(prefix="/tax", tags=["tax"])


@router.post("/records", response_model=TaxRecordResponse, status_code=status.HTTP_201_CREATED)
async def add_record(
    payload: TaxRecordCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> TaxRecordResponse:
    return await create_tax_record(session, user_id=current_user.id, payload=payload)


@router.get("/records", response_model=list[TaxRecordResponse])
async def get_records(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    financial_year: Annotated[str | None, Query()] = None,
) -> list[TaxRecordResponse]:
    return await list_tax_records(
        session, user_id=current_user.id, financial_year=financial_year
    )


@router.get("/summary", response_model=TaxSummaryResponse)
async def summary(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    financial_year: Annotated[str, Query()] = "FY2025-26",
) -> TaxSummaryResponse:
    return await get_tax_summary(
        session, user_id=current_user.id, financial_year=financial_year
    )
