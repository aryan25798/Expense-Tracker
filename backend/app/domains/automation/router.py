"""Automation rules, execution history, and approval queue REST endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.automation.schemas import (
    ApprovalDecisionRequest,
    AutomationApprovalResponse,
    AutomationRuleCreateRequest,
    AutomationRuleResponse,
    AutomationRuleUpdateRequest,
    AutomationRunResponse,
)
from app.domains.automation.service import (
    create_rule,
    decide_approval,
    execute_rule,
    list_approvals,
    list_rules,
    list_runs,
    update_rule,
)

router = APIRouter(prefix="/automations", tags=["automation"])


@router.post("/rules", response_model=AutomationRuleResponse, status_code=status.HTTP_201_CREATED)
async def add_rule(
    payload: AutomationRuleCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> AutomationRuleResponse:
    return await create_rule(session, user_id=current_user.id, payload=payload)


@router.get("/rules", response_model=list[AutomationRuleResponse])
async def get_rules(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> list[AutomationRuleResponse]:
    return await list_rules(session, user_id=current_user.id)


@router.patch("/rules/{rule_id}", response_model=AutomationRuleResponse)
async def patch_rule(
    rule_id: uuid.UUID,
    payload: AutomationRuleUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> AutomationRuleResponse:
    return await update_rule(session, user_id=current_user.id, rule_id=rule_id, payload=payload)


@router.post("/rules/{rule_id}/run", response_model=AutomationRunResponse)
async def run_rule(
    rule_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> AutomationRunResponse:
    return await execute_rule(session, user=current_user, rule_id=rule_id)


@router.get("/runs", response_model=list[AutomationRunResponse])
async def get_runs(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> list[AutomationRunResponse]:
    return await list_runs(session, user_id=current_user.id)


@router.get("/approvals", response_model=list[AutomationApprovalResponse])
async def get_approvals(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> list[AutomationApprovalResponse]:
    return await list_approvals(session, user_id=current_user.id)


@router.post("/approvals/{approval_id}/decide", response_model=AutomationApprovalResponse)
async def decide(
    approval_id: uuid.UUID,
    payload: ApprovalDecisionRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> AutomationApprovalResponse:
    return await decide_approval(
        session, user=current_user, approval_id=approval_id, decision=payload.decision
    )
