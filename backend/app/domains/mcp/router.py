"""MCP JSON-RPC server and external connection allowlist REST endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.mcp.schemas import (
    ExternalMCPCreateRequest,
    ExternalMCPResponse,
    MCPRpcRequest,
    MCPRpcResponse,
)
from app.domains.mcp.service import (
    create_external_connection,
    delete_external_connection,
    handle_mcp_rpc,
    list_external_connections,
)

router = APIRouter(prefix="/mcp", tags=["mcp"])


@router.post("/rpc", response_model=MCPRpcResponse)
async def rpc(
    payload: MCPRpcRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> MCPRpcResponse:
    return await handle_mcp_rpc(
        session,
        user=current_user,
        payload=payload,
        idempotency_key=idempotency_key,
    )


@router.post(
    "/connections", response_model=ExternalMCPResponse, status_code=status.HTTP_201_CREATED
)
async def add_connection(
    payload: ExternalMCPCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> ExternalMCPResponse:
    return await create_external_connection(session, user_id=current_user.id, payload=payload)


@router.get("/connections", response_model=list[ExternalMCPResponse])
async def get_connections(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> list[ExternalMCPResponse]:
    return await list_external_connections(session, user_id=current_user.id)


@router.delete("/connections/{connection_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_connection(
    connection_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> Response:
    await delete_external_connection(session, user_id=current_user.id, connection_id=connection_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
