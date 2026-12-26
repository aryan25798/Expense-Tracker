"""Double-entry ledger REST API endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.ledger.schemas import TrialBalanceResponse
from app.domains.ledger.service import get_trial_balance

router = APIRouter(prefix="/ledger", tags=["ledger"])


@router.get("/trial-balance", response_model=TrialBalanceResponse)
async def trial_balance(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    currency: Annotated[str | None, Query(min_length=3, max_length=3)] = None,
) -> TrialBalanceResponse:
    target_currency = currency or current_user.base_currency
    return await get_trial_balance(session, user_id=current_user.id, currency=target_currency)
