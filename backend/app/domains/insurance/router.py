"""Insurance REST API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.insurance.schemas import (
    PoliciesSummaryResponse,
    PolicyCreateRequest,
    PolicyResponse,
    PolicyUpdateRequest,
)
from app.domains.insurance.service import create_policy, list_policies, update_policy

router = APIRouter(prefix="/insurance", tags=["insurance"])


@router.post("/policies", response_model=PolicyResponse, status_code=status.HTTP_201_CREATED)
async def add_policy(
    payload: PolicyCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PolicyResponse:
    return await create_policy(session, user_id=current_user.id, payload=payload)


@router.get("/policies", response_model=PoliciesSummaryResponse)
async def get_policies(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PoliciesSummaryResponse:
    return await list_policies(session, user_id=current_user.id)


@router.patch("/policies/{policy_id}", response_model=PolicyResponse)
async def patch_policy(
    policy_id: uuid.UUID,
    payload: PolicyUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PolicyResponse:
    return await update_policy(
        session, user_id=current_user.id, policy_id=policy_id, payload=payload
    )
