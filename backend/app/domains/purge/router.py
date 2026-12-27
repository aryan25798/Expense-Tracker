"""Account data purge REST API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.purge.schemas import (
    PurgeInitiateRequest,
    PurgeJobResponse,
    PurgePreviewResponse,
)
from app.domains.purge.service import (
    build_purge_preview,
    execute_account_purge,
    get_purge_job_status,
    resume_purge_job,
)

router = APIRouter(prefix="/account/purge", tags=["purge"])


@router.get("/preview", response_model=PurgePreviewResponse)
async def purge_preview(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PurgePreviewResponse:
    """Return live account record counts and honest retention/backup disclosures."""
    return await build_purge_preview(session, current_user)


@router.post("", response_model=PurgeJobResponse)
async def purge_account(
    payload: PurgeInitiateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> PurgeJobResponse:
    """Initiate and execute verified permanent deletion of all account data."""
    return await execute_account_purge(
        session,
        user=current_user,
        password=payload.password,
        confirmation_phrase=payload.confirmation_phrase,
        idempotency_key=payload.idempotency_key or idempotency_key,
    )


@router.get("/{job_id}", response_model=PurgeJobResponse)
async def purge_status(
    job_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PurgeJobResponse:
    return await get_purge_job_status(session, job_id=job_id, user_id=current_user.id)


@router.post("/{job_id}/resume", response_model=PurgeJobResponse)
async def purge_resume(
    job_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PurgeJobResponse:
    return await resume_purge_job(session, job_id=job_id, user_id=current_user.id)
