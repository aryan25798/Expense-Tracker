"""Loans REST API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.loans.schemas import (
    AmortizationScheduleResponse,
    LoanCreateRequest,
    LoanRepaymentCreateRequest,
    LoanRepaymentResponse,
    LoanResponse,
    LoansSummaryResponse,
)
from app.domains.loans.service import (
    create_loan,
    get_amortization_schedule,
    list_loans,
    record_repayment,
)

router = APIRouter(prefix="/loans", tags=["loans"])


@router.post("", response_model=LoanResponse, status_code=status.HTTP_201_CREATED)
async def create(
    payload: LoanCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> LoanResponse:
    return await create_loan(session, user_id=current_user.id, payload=payload)


@router.get("", response_model=LoansSummaryResponse)
async def list_all(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> LoansSummaryResponse:
    return await list_loans(session, user_id=current_user.id)


@router.get("/{loan_id}/schedule", response_model=AmortizationScheduleResponse)
async def schedule(
    loan_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> AmortizationScheduleResponse:
    return await get_amortization_schedule(session, user_id=current_user.id, loan_id=loan_id)


@router.post(
    "/{loan_id}/repayments",
    response_model=LoanRepaymentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def repay(
    loan_id: uuid.UUID,
    payload: LoanRepaymentCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> LoanRepaymentResponse:
    return await record_repayment(
        session, user_id=current_user.id, loan_id=loan_id, payload=payload
    )
