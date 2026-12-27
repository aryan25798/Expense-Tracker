"""Subscriptions REST API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.subscriptions.schemas import (
    SubscriptionCreateRequest,
    SubscriptionResponse,
    SubscriptionsSummaryResponse,
    SubscriptionUpdateRequest,
)
from app.domains.subscriptions.service import (
    create_subscription,
    delete_subscription,
    list_subscriptions,
    update_subscription,
)

router = APIRouter(prefix="/subscriptions", tags=["subscriptions"])


@router.post("", response_model=SubscriptionResponse, status_code=status.HTTP_201_CREATED)
async def create(
    payload: SubscriptionCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> SubscriptionResponse:
    return await create_subscription(session, user_id=current_user.id, payload=payload)


@router.get("", response_model=SubscriptionsSummaryResponse)
async def list_all(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> SubscriptionsSummaryResponse:
    return await list_subscriptions(session, user_id=current_user.id)


@router.patch("/{subscription_id}", response_model=SubscriptionResponse)
async def patch_one(
    subscription_id: uuid.UUID,
    payload: SubscriptionUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> SubscriptionResponse:
    return await update_subscription(
        session, user_id=current_user.id, subscription_id=subscription_id, payload=payload
    )


@router.delete("/{subscription_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_one(
    subscription_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    await delete_subscription(
        session, user_id=current_user.id, subscription_id=subscription_id
    )
