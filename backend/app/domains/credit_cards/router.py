"""Credit cards and statements REST API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.credit_cards.schemas import (
    CreditCardCreateRequest,
    CreditCardResponse,
    CreditCardsSummaryResponse,
    CreditCardUpdateRequest,
    StatementCreateRequest,
    StatementPayRequest,
    StatementResponse,
)
from app.domains.credit_cards.service import (
    create_credit_card,
    create_statement,
    list_credit_cards,
    list_statements,
    pay_statement,
    update_credit_card,
)

router = APIRouter(prefix="/credit-cards", tags=["credit_cards"])


@router.post("", response_model=CreditCardResponse, status_code=status.HTTP_201_CREATED)
async def create(
    payload: CreditCardCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CreditCardResponse:
    return await create_credit_card(session, user_id=current_user.id, payload=payload)


@router.get("", response_model=CreditCardsSummaryResponse)
async def list_all(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CreditCardsSummaryResponse:
    return await list_credit_cards(session, user_id=current_user.id)


@router.patch("/{card_id}", response_model=CreditCardResponse)
async def patch_card(
    card_id: uuid.UUID,
    payload: CreditCardUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CreditCardResponse:
    return await update_credit_card(
        session, user_id=current_user.id, card_id=card_id, payload=payload
    )


@router.post(
    "/{card_id}/statements",
    response_model=StatementResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_statement(
    card_id: uuid.UUID,
    payload: StatementCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> StatementResponse:
    return await create_statement(
        session, user_id=current_user.id, card_id=card_id, payload=payload
    )


@router.get("/{card_id}/statements", response_model=list[StatementResponse])
async def get_statements(
    card_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> list[StatementResponse]:
    return await list_statements(session, user_id=current_user.id, card_id=card_id)


@router.post(
    "/{card_id}/statements/{statement_id}/pay",
    response_model=StatementResponse,
)
async def pay_card_statement(
    card_id: uuid.UUID,
    statement_id: uuid.UUID,
    payload: StatementPayRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> StatementResponse:
    return await pay_statement(
        session,
        user_id=current_user.id,
        card_id=card_id,
        statement_id=statement_id,
        payload=payload,
    )
