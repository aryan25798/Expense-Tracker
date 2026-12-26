"""Transactions REST API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.core.realtime import publish_realtime_sync
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.transactions.models import TransactionStatus, TransactionType
from app.domains.transactions.schemas import (
    TransactionCreateRequest,
    TransactionListResponse,
    TransactionResponse,
    TransactionReverseRequest,
)
from app.domains.transactions.service import (
    create_transaction,
    get_transaction,
    list_transactions,
    reverse_transaction,
)

router = APIRouter(prefix="/transactions", tags=["transactions"])


@router.post("", response_model=TransactionResponse, status_code=status.HTTP_201_CREATED)
async def create(
    payload: TransactionCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> TransactionResponse:
    tx = await create_transaction(
        session,
        user_id=current_user.id,
        payload=payload,
        idempotency_key=idempotency_key,
    )
    await publish_realtime_sync(
        user_id=current_user.id,
        domain="transactions",
        action="created",
        entity_id=str(tx.id),
    )
    return tx


@router.get("", response_model=TransactionListResponse)
async def list_all(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    cursor: Annotated[str | None, Query()] = None,
    account_id: Annotated[uuid.UUID | None, Query()] = None,
    tx_type: Annotated[TransactionType | None, Query()] = None,
    tx_status: Annotated[TransactionStatus | None, Query(alias="status")] = None,
    search: Annotated[str | None, Query(max_length=120)] = None,
) -> TransactionListResponse:
    return await list_transactions(
        session,
        user_id=current_user.id,
        limit=limit,
        cursor=cursor,
        account_id=account_id,
        tx_type=tx_type,
        tx_status=tx_status,
        search=search,
    )


@router.get("/{transaction_id}", response_model=TransactionResponse)
async def get_one(
    transaction_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> TransactionResponse:
    return await get_transaction(session, user_id=current_user.id, transaction_id=transaction_id)


@router.post(
    "/{transaction_id}/reverse",
    response_model=TransactionResponse,
    status_code=status.HTTP_201_CREATED,
)
async def reverse(
    transaction_id: uuid.UUID,
    payload: TransactionReverseRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> TransactionResponse:
    tx = await reverse_transaction(
        session,
        user_id=current_user.id,
        transaction_id=transaction_id,
        reason=payload.reason,
    )
    await publish_realtime_sync(
        user_id=current_user.id,
        domain="transactions",
        action="reversed",
        entity_id=str(tx.id),
    )
    return tx
