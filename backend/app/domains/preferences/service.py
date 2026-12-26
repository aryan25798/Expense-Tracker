"""User preferences service with default merging and owned-account validation."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ValidationError
from app.domains.accounts.models import FinancialAccount
from app.domains.preferences.models import UserPreferenceRecord
from app.domains.preferences.schemas import UserPreferences


def _merge_with_defaults(raw: dict[str, Any] | None) -> UserPreferences:
    defaults = UserPreferences().model_dump(mode="json")
    if not raw:
        return UserPreferences.model_validate(defaults)
    merged = {**defaults, **raw}
    if isinstance(raw.get("dashboard_sections"), dict):
        merged["dashboard_sections"] = {
            **defaults["dashboard_sections"],
            **raw["dashboard_sections"],
        }
    return UserPreferences.model_validate(merged)


async def get_user_preferences(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> UserPreferences:
    record = (
        await session.execute(
            select(UserPreferenceRecord).where(UserPreferenceRecord.user_id == user_id)
        )
    ).scalar_one_or_none()
    return _merge_with_defaults(record.preferences if record else None)


async def put_user_preferences(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: UserPreferences,
) -> UserPreferences:
    account_ids = [
        aid
        for aid in (
            payload.default_source_account_id,
            payload.default_expense_account_id,
            payload.default_income_account_id,
        )
        if aid is not None
    ]
    if account_ids:
        owned_rows = set(
            (
                await session.execute(
                    select(FinancialAccount.id).where(
                        FinancialAccount.user_id == user_id,
                        FinancialAccount.id.in_(account_ids),
                    )
                )
            )
            .scalars()
            .all()
        )
        missing = [str(aid) for aid in account_ids if aid not in owned_rows]
        if missing:
            raise ValidationError(
                "One or more default account IDs do not belong to your account.",
                code="INVALID_DEFAULT_ACCOUNT",
            )

    serialized = payload.model_dump(mode="json")
    record = (
        await session.execute(
            select(UserPreferenceRecord).where(UserPreferenceRecord.user_id == user_id)
        )
    ).scalar_one_or_none()
    if record is None:
        record = UserPreferenceRecord(user_id=user_id, preferences=serialized)
        session.add(record)
    else:
        record.preferences = serialized

    await session.commit()
    return payload
