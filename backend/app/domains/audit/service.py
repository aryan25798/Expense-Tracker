"""Audit logging helper service."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import correlation_id_var
from app.domains.audit.models import AuditLog


async def record_audit_log(
    session: AsyncSession,
    *,
    user_id: uuid.UUID | None,
    action: str,
    resource_type: str,
    resource_id: uuid.UUID | str | None = None,
    details: dict[str, Any] | None = None,
) -> AuditLog:
    """Persist an immutable audit log entry within the current transaction."""
    entry = AuditLog(
        user_id=user_id,
        correlation_id=correlation_id_var.get() or None,
        action=action,
        resource_type=resource_type,
        resource_id=str(resource_id) if resource_id is not None else None,
        details=details or {},
    )
    session.add(entry)
    await session.flush()
    return entry
