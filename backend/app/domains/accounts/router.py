"""Financial accounts REST API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.core.realtime import publish_realtime_sync
from app.domains.accounts.schemas import (
    AccountCreateRequest,
    AccountResponse,
    AccountsSummaryResponse,
    AccountUpdateRequest,
)
from app.domains.accounts.service import (
    create_account,
    get_account,
    list_accounts,
    update_account,
)
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User

router = APIRouter(prefix="/accounts", tags=["accounts"])


@router.post("", response_model=AccountResponse, status_code=status.HTTP_201_CREATED)
async def create(
    payload: AccountCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> AccountResponse:
    account = await create_account(session, user_id=current_user.id, payload=payload)
    await publish_realtime_sync(
        user_id=current_user.id,
        domain="accounts",
        action="created",
        entity_id=str(account.id),
    )
    return account


@router.get("", response_model=AccountsSummaryResponse)
async def list_all(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    include_inactive: Annotated[bool, Query()] = False,
) -> AccountsSummaryResponse:
    return await list_accounts(session, user_id=current_user.id, include_inactive=include_inactive)


@router.get("/{account_id}", response_model=AccountResponse)
async def get_one(
    account_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> AccountResponse:
    return await get_account(session, user_id=current_user.id, account_id=account_id)


@router.patch("/{account_id}", response_model=AccountResponse)
async def patch_one(
    account_id: uuid.UUID,
    payload: AccountUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> AccountResponse:
    account = await update_account(
        session, user_id=current_user.id, account_id=account_id, payload=payload
    )
    await publish_realtime_sync(
        user_id=current_user.id,
        domain="accounts",
        action="updated",
        entity_id=str(account.id),
    )
    return account
