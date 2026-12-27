"""Bills and EMIs REST API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.bills.schemas import (
    BillCreateRequest,
    BillPayRequest,
    BillResponse,
    BillsListResponse,
)
from app.domains.bills.service import create_bill, delete_bill, list_bills, pay_bill

router = APIRouter(prefix="/bills", tags=["bills"])


@router.post("", response_model=BillResponse, status_code=status.HTTP_201_CREATED)
async def create(
    payload: BillCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BillResponse:
    return await create_bill(session, user_id=current_user.id, payload=payload)


@router.get("", response_model=BillsListResponse)
async def list_all(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BillsListResponse:
    return await list_bills(session, user_id=current_user.id)


@router.post("/{bill_id}/pay", response_model=BillResponse)
async def pay(
    bill_id: uuid.UUID,
    payload: BillPayRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BillResponse:
    return await pay_bill(session, user_id=current_user.id, bill_id=bill_id, payload=payload)


@router.delete("/{bill_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_bill(
    bill_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    await delete_bill(session, user_id=current_user.id, bill_id=bill_id)
