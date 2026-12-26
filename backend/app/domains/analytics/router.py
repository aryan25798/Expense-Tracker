"""Analytics REST API endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.analytics.schemas import DashboardAnalyticsResponse
from app.domains.analytics.service import get_dashboard_analytics
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/dashboard", response_model=DashboardAnalyticsResponse)
async def dashboard(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    period_days: Annotated[int, Query(ge=1, le=365)] = 30,
    currency: Annotated[str | None, Query(min_length=3, max_length=3)] = None,
) -> DashboardAnalyticsResponse:
    return await get_dashboard_analytics(
        session,
        user_id=current_user.id,
        currency=currency or current_user.base_currency,
        period_days=period_days,
    )
