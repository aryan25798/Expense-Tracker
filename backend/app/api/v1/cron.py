"""Secret-guarded internal cron endpoint for scheduled automation and reminders."""

from __future__ import annotations

import hmac
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, Depends, Header, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db_session
from app.core.errors import AppError
from app.domains.auth.models import User
from app.domains.automation.models import AutomationRule
from app.domains.automation.service import execute_rule
from app.domains.notifications.service import generate_reminders

router = APIRouter(prefix="/internal/cron", tags=["cron"])

_LOCK_KEY = "pfcc:cron:tick:lock"
_MAX_RULES_PER_TICK = 50
_MAX_USERS_PER_TICK = 50


async def _acquire_upstash_lock() -> bool:
    """Acquire a 60-second distributed lock via Upstash REST if configured."""
    settings = get_settings()
    if (
        settings.app_env == "test"
        or not settings.upstash_redis_rest_url
        or not settings.upstash_redis_rest_token
    ):
        return True
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.post(
                f"{settings.upstash_redis_rest_url.rstrip('/')}",
                headers={"Authorization": f"Bearer {settings.upstash_redis_rest_token}"},
                json=["SET", _LOCK_KEY, "1", "NX", "EX", 60],
            )
            if resp.status_code != 200:
                return True
            data = resp.json()
            return bool(data.get("result") == "OK")
    except Exception:
        # Fail open to allow cron execution if Upstash REST is transiently unreachable
        return True


@router.post("/tick", status_code=status.HTTP_200_OK)
async def cron_tick(
    session: Annotated[AsyncSession, Depends(get_db_session)],
    x_cron_secret: Annotated[str | None, Header(alias="X-Cron-Secret")] = None,
) -> dict[str, Any]:
    """Run active scheduled automation rules and proactive reminders in bounded batches."""
    settings = get_settings()
    if not settings.cron_secret:
        raise AppError(
            "Cron endpoint is not configured on this server.",
            code="CRON_NOT_CONFIGURED",
            status_code=503,
        )
    if not x_cron_secret or not hmac.compare_digest(x_cron_secret, settings.cron_secret):
        raise AppError(
            "Invalid or missing cron secret.",
            code="CRON_UNAUTHORIZED",
            status_code=401,
        )

    acquired = await _acquire_upstash_lock()
    if not acquired:
        return {"status": "skipped", "reason": "lock_held"}

    rules = list(
        (
            await session.execute(
                select(AutomationRule)
                .where(
                    AutomationRule.status == "active",
                    AutomationRule.workflow_type != "ai_action",
                )
                .limit(_MAX_RULES_PER_TICK)
            )
        )
        .scalars()
        .all()
    )

    rules_executed = 0
    rule_errors = 0
    for rule in rules:
        user = (
            await session.execute(
                select(User).where(
                    User.id == rule.user_id,
                    User.is_active.is_(True),
                    User.purge_status == "active",
                )
            )
        ).scalar_one_or_none()
        if user is None:
            continue
        try:
            await execute_rule(session, user=user, rule_id=rule.id)
            rules_executed += 1
        except Exception:
            await session.rollback()
            rule_errors += 1

    users = list(
        (
            await session.execute(
                select(User)
                .where(User.is_active.is_(True), User.purge_status == "active")
                .limit(_MAX_USERS_PER_TICK)
            )
        )
        .scalars()
        .all()
    )
    reminders_created = 0
    for user in users:
        try:
            res = await generate_reminders(session, user_id=user.id)
            reminders_created += res.created_count
        except Exception:
            await session.rollback()

    return {
        "status": "ok",
        "rules_executed": rules_executed,
        "rule_errors": rule_errors,
        "reminders_created": reminders_created,
    }
