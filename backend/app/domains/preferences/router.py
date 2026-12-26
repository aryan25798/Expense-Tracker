"""User preferences REST API endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.preferences.schemas import UserPreferences
from app.domains.preferences.service import get_user_preferences, put_user_preferences

router = APIRouter(prefix="/preferences", tags=["preferences"])


@router.get("", response_model=UserPreferences)
async def get_prefs(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> UserPreferences:
    return await get_user_preferences(session, user_id=current_user.id)


@router.put("", response_model=UserPreferences)
async def update_prefs(
    payload: UserPreferences,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> UserPreferences:
    return await put_user_preferences(session, user_id=current_user.id, payload=payload)
