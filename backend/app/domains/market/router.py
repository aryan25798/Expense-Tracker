"""Market data and FX conversion REST endpoints."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query

from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.market.service import get_fx_rates

router = APIRouter(prefix="/market", tags=["market"])


@router.get("/fx")
async def fx_rates(
    current_user: Annotated[User, Depends(get_current_user)],
    base: Annotated[str | None, Query(min_length=3, max_length=3)] = None,
) -> dict[str, Any]:
    return await get_fx_rates(base or current_user.base_currency)
