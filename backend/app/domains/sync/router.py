"""Offline synchronization REST API endpoints for mobile clients."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.core.realtime import get_realtime_client_config, publish_realtime_sync
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.sync.schemas import (
    RealtimeConfigResponse,
    SyncPullResponse,
    SyncPushRequest,
    SyncPushResponse,
)
from app.domains.sync.service import process_sync_pull, process_sync_push

router = APIRouter(prefix="/sync", tags=["sync"])


@router.get("/realtime-config", response_model=RealtimeConfigResponse)
async def realtime_config(
    current_user: Annotated[User, Depends(get_current_user)],
) -> RealtimeConfigResponse:
    return RealtimeConfigResponse.model_validate(get_realtime_client_config(current_user.id))


@router.post("/push", response_model=SyncPushResponse)
async def push(
    payload: SyncPushRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> SyncPushResponse:
    user_id = current_user.id
    result = await process_sync_push(session, user=current_user, payload=payload)
    if any(r.status == "acked" for r in result.results):
        await publish_realtime_sync(
            user_id=user_id,
            domain="transactions",
            action="sync_push",
        )
    return result


@router.get("/pull", response_model=SyncPullResponse)
async def pull(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    since: Annotated[datetime | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
) -> SyncPullResponse:
    return await process_sync_pull(session, user=current_user, since=since, limit=limit)
