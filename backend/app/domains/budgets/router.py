"""Budgets REST API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.budgets.schemas import (
    BudgetCreateRequest,
    BudgetResponse,
    BudgetsListResponse,
    BudgetUpdateRequest,
)
from app.domains.budgets.service import (
    create_budget,
    delete_budget,
    list_budgets,
    update_budget,
)

router = APIRouter(prefix="/budgets", tags=["budgets"])


@router.post("", response_model=BudgetResponse, status_code=status.HTTP_201_CREATED)
async def create(
    payload: BudgetCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BudgetResponse:
    return await create_budget(session, user_id=current_user.id, payload=payload)


@router.get("", response_model=BudgetsListResponse)
async def list_all(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BudgetsListResponse:
    return await list_budgets(session, user_id=current_user.id)


@router.patch("/{budget_id}", response_model=BudgetResponse)
async def patch_one(
    budget_id: uuid.UUID,
    payload: BudgetUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BudgetResponse:
    return await update_budget(
        session, user_id=current_user.id, budget_id=budget_id, payload=payload
    )


@router.delete("/{budget_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_one(
    budget_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    await delete_budget(session, user_id=current_user.id, budget_id=budget_id)
