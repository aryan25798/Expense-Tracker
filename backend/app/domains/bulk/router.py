"""Bulk actions and central Trash REST API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.core.realtime import publish_realtime_sync
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.bulk.schemas import (
    BulkActionRequest,
    BulkActionResponse,
    BulkPreviewRequest,
    BulkPreviewResponse,
    TrashListResponse,
    TrashPurgeRequest,
    TrashRestoreRequest,
)
from app.domains.bulk.service import (
    execute_bulk_action,
    get_bulk_job,
    list_trash_items,
    preview_bulk_action,
    purge_trash_items,
    restore_trash_items,
)

router = APIRouter(tags=["bulk_and_trash"])


@router.post("/bulk/preview", response_model=BulkPreviewResponse)
async def bulk_preview(
    payload: BulkPreviewRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BulkPreviewResponse:
    return await preview_bulk_action(session, user_id=current_user.id, payload=payload)


@router.post("/bulk/execute", response_model=BulkActionResponse)
async def bulk_execute(
    payload: BulkActionRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> BulkActionResponse:
    res = await execute_bulk_action(
        session,
        user_id=current_user.id,
        payload=payload,
        idempotency_key=idempotency_key,
    )
    await publish_realtime_sync(
        user_id=current_user.id,
        domain="bulk",
        action=payload.action.value,
        entity_id=str(res.job_id),
    )
    return res


@router.get("/bulk/jobs/{job_id}", response_model=BulkActionResponse)
async def bulk_job_status(
    job_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BulkActionResponse:
    return await get_bulk_job(session, user_id=current_user.id, job_id=job_id)


@router.get("/trash", response_model=TrashListResponse)
async def get_trash(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    resource_type: Annotated[str | None, Query()] = None,
    search: Annotated[str | None, Query(max_length=120)] = None,
    cursor: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
) -> TrashListResponse:
    return await list_trash_items(
        session,
        user_id=current_user.id,
        resource_type=resource_type,
        search=search,
        cursor=cursor,
        limit=limit,
    )


@router.post("/trash/restore", response_model=BulkActionResponse)
async def restore_trash(
    payload: TrashRestoreRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BulkActionResponse:
    res = await restore_trash_items(
        session, user_id=current_user.id, trash_ids=payload.trash_ids
    )
    await publish_realtime_sync(
        user_id=current_user.id,
        domain="trash",
        action="restored",
        entity_id=str(res.job_id),
    )
    return res


@router.post("/trash/purge", response_model=BulkActionResponse)
async def purge_trash(
    payload: TrashPurgeRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BulkActionResponse:
    return await purge_trash_items(
        session,
        user_id=current_user.id,
        trash_ids=payload.trash_ids,
        confirm_permanent=payload.confirm_permanent,
    )


@router.delete("/trash/empty", response_model=BulkActionResponse)
async def empty_trash(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    confirm: Annotated[bool, Query()] = False,
) -> BulkActionResponse:
    return await purge_trash_items(
        session,
        user_id=current_user.id,
        trash_ids=None,
        confirm_permanent=confirm,
    )
