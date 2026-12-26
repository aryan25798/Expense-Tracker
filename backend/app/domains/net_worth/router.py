"""Net worth REST API endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.net_worth.schemas import NetWorthSnapshotResponse, NetWorthSummaryResponse
from app.domains.net_worth.service import (
    capture_snapshot,
    compute_current_net_worth,
    list_snapshots,
)

router = APIRouter(prefix="/net-worth", tags=["net_worth"])


@router.get("/current", response_model=NetWorthSummaryResponse)
async def current(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    currency: Annotated[str | None, Query(min_length=3, max_length=3)] = None,
) -> NetWorthSummaryResponse:
    return await compute_current_net_worth(
        session,
        user_id=current_user.id,
        currency=currency or current_user.base_currency,
    )


@router.post(
    "/snapshots",
    response_model=NetWorthSnapshotResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_snapshot(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    currency: Annotated[str | None, Query(min_length=3, max_length=3)] = None,
) -> NetWorthSnapshotResponse:
    return await capture_snapshot(
        session,
        user_id=current_user.id,
        currency=currency or current_user.base_currency,
    )


@router.get("/snapshots", response_model=list[NetWorthSnapshotResponse])
async def get_snapshots(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    currency: Annotated[str | None, Query(min_length=3, max_length=3)] = None,
) -> list[NetWorthSnapshotResponse]:
    return await list_snapshots(
        session,
        user_id=current_user.id,
        currency=currency or current_user.base_currency,
    )
