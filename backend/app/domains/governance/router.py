"""Governance, audit trail, and safe data export REST endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import check_database_health, get_db_session
from app.core.redis import check_redis_health
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.governance.schemas import AuditLogResponse, PersonalDataExportResponse
from app.domains.governance.service import export_user_data, list_user_audit_logs

router = APIRouter(prefix="/governance", tags=["governance"])


@router.get("/audit-logs", response_model=list[AuditLogResponse])
async def audit_logs(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[AuditLogResponse]:
    return await list_user_audit_logs(session, user_id=current_user.id, limit=limit)


@router.get("/export", response_model=PersonalDataExportResponse)
async def export_data(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PersonalDataExportResponse:
    return await export_user_data(session, user=current_user)


@router.get("/system-health")
async def system_health(
    _current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, object]:
    return {
        "postgres": await check_database_health(),
        "redis": await check_redis_health(),
    }
