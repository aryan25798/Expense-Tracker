"""Investments REST API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.investments.schemas import (
    HoldingCreateRequest,
    HoldingResponse,
    InvestmentTxCreateRequest,
    PortfolioSummaryResponse,
)
from app.domains.investments.service import (
    create_holding,
    delete_holding,
    list_holdings,
    record_investment_transaction,
    refresh_holding_quote,
)

router = APIRouter(prefix="/investments", tags=["investments"])


@router.post("/holdings", response_model=HoldingResponse, status_code=status.HTTP_201_CREATED)
async def add_holding(
    payload: HoldingCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> HoldingResponse:
    return await create_holding(session, user_id=current_user.id, payload=payload)


@router.get("/holdings", response_model=PortfolioSummaryResponse)
async def get_portfolio(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PortfolioSummaryResponse:
    return await list_holdings(session, user_id=current_user.id)


@router.post(
    "/holdings/{holding_id}/transactions",
    response_model=HoldingResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_holding_tx(
    holding_id: uuid.UUID,
    payload: InvestmentTxCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> HoldingResponse:
    return await record_investment_transaction(
        session, user_id=current_user.id, holding_id=holding_id, payload=payload
    )


@router.delete("/holdings/{holding_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_holding(
    holding_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    await delete_holding(session, user_id=current_user.id, holding_id=holding_id)


@router.post("/holdings/{holding_id}/refresh-price", response_model=HoldingResponse)
async def refresh_price(
    holding_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> HoldingResponse:
    return await refresh_holding_quote(session, user_id=current_user.id, holding_id=holding_id)
