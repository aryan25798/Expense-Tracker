"""Financial goals REST API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.goals.schemas import (
    GoalContributionRequest,
    GoalCreateRequest,
    GoalResponse,
    GoalUpdateRequest,
)
from app.domains.goals.service import (
    contribute_goal,
    create_goal,
    delete_goal,
    list_goals,
    update_goal,
)

router = APIRouter(prefix="/goals", tags=["goals"])


@router.get("", response_model=list[GoalResponse])
async def list_all(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> list[GoalResponse]:
    return await list_goals(session, user_id=current_user.id)


@router.post("", response_model=GoalResponse, status_code=status.HTTP_201_CREATED)
async def create(
    payload: GoalCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> GoalResponse:
    return await create_goal(
        session,
        user_id=current_user.id,
        default_currency=current_user.base_currency,
        payload=payload,
    )


@router.patch("/{goal_id}", response_model=GoalResponse)
async def patch(
    goal_id: uuid.UUID,
    payload: GoalUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> GoalResponse:
    return await update_goal(session, user_id=current_user.id, goal_id=goal_id, payload=payload)


@router.post("/{goal_id}/contributions", response_model=GoalResponse)
async def contribute(
    goal_id: uuid.UUID,
    payload: GoalContributionRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> GoalResponse:
    return await contribute_goal(
        session, user_id=current_user.id, goal_id=goal_id, payload=payload
    )


@router.delete("/{goal_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove(
    goal_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> Response:
    await delete_goal(session, user_id=current_user.id, goal_id=goal_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
