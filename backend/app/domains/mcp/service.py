"""Internal MCP tool server and SSRF-hardened external MCP allowlist service."""

from __future__ import annotations

import ipaddress
import uuid
from urllib.parse import urlparse

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc
from app.core.errors import ConflictError, NotFoundError, ValidationError
from app.domains.agents.tools import TOOL_DEFINITIONS, _dispatch_tool
from app.domains.audit.service import record_audit_log
from app.domains.auth.models import User
from app.domains.mcp.models import ExternalMCPConnection
from app.domains.mcp.schemas import (
    ExternalMCPCreateRequest,
    ExternalMCPResponse,
    MCPRpcRequest,
    MCPRpcResponse,
)

_BLOCKED_HOSTNAMES = frozenset({"localhost", "metadata.google.internal"})


def validate_external_mcp_url(raw_url: str) -> str:
    """Reject non-HTTPS URLs and private/loopback/metadata hosts to prevent SSRF."""
    url = raw_url.strip()
    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise ValidationError(
            "External MCP endpoints must use HTTPS.",
            code="MCP_URL_HTTPS_REQUIRED",
        )
    hostname = (parsed.hostname or "").strip().lower()
    if not hostname or hostname in _BLOCKED_HOSTNAMES or hostname.endswith(".local"):
        raise ValidationError(
            "External MCP hostname is blocked by SSRF policy.",
            code="MCP_URL_BLOCKED",
        )
    try:
        ip = ipaddress.ip_address(hostname)
    except ValueError:
        ip = None
    if ip is not None and (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
    ):
        raise ValidationError(
            "External MCP IP address is blocked by SSRF policy.",
            code="MCP_URL_BLOCKED",
        )
    return url


async def handle_mcp_rpc(
    session: AsyncSession,
    *,
    user: User,
    payload: MCPRpcRequest,
    idempotency_key: str | None = None,
) -> MCPRpcResponse:
    """Dispatch JSON-RPC 2.0 `tools/list` and `tools/call` for the authenticated user."""
    if payload.method == "tools/list":
        tools_payload = [
            {
                "name": tool.name,
                "description": tool.description,
                "inputSchema": tool.parameters,
            }
            for tool in TOOL_DEFINITIONS.values()
        ]
        return MCPRpcResponse(id=payload.id, result={"tools": tools_payload})

    if payload.method == "tools/call":
        tool_name = str(payload.params.get("name", ""))
        arguments = payload.params.get("arguments") or {}
        if tool_name not in TOOL_DEFINITIONS:
            return MCPRpcResponse(
                id=payload.id,
                error={"code": -32601, "message": f"Unknown MCP tool '{tool_name}'."},
            )
        if not isinstance(arguments, dict):
            return MCPRpcResponse(
                id=payload.id,
                error={"code": -32602, "message": "Tool arguments must be a JSON object."},
            )
        idem = (idempotency_key or f"mcp-{uuid.uuid4()}")[:128]
        try:
            tool_result = await _dispatch_tool(
                session,
                user=user,
                tool_name=tool_name,
                args=arguments,
                idempotency_key=idem,
            )
            await record_audit_log(
                session,
                user_id=user.id,
                action="mcp.tool_call",
                resource_type="mcp_tool",
                resource_id=tool_name,
                details={"status": "ok"},
            )
            await session.commit()
            return MCPRpcResponse(
                id=payload.id,
                result={"content": [{"type": "json", "json": tool_result}], "isError": False},
            )
        except Exception as exc:
            await session.rollback()
            return MCPRpcResponse(
                id=payload.id,
                error={"code": -32000, "message": str(exc)[:300]},
            )

    return MCPRpcResponse(
        id=payload.id,
        error={"code": -32601, "message": f"Unsupported MCP method '{payload.method}'."},
    )


async def create_external_connection(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: ExternalMCPCreateRequest,
) -> ExternalMCPResponse:
    safe_url = validate_external_mcp_url(payload.base_url)
    name = payload.name.strip()
    dup = (
        await session.execute(
            select(ExternalMCPConnection).where(
                ExternalMCPConnection.user_id == user_id,
                ExternalMCPConnection.name == name,
            )
        )
    ).scalar_one_or_none()
    if dup is not None:
        raise ConflictError(
            f"MCP connection '{name}' already exists.", code="MCP_CONNECTION_EXISTS"
        )

    conn = ExternalMCPConnection(
        user_id=user_id,
        name=name,
        base_url=safe_url,
        is_approved=True,
        is_active=True,
        allowed_tools=[t.strip() for t in payload.allowed_tools if t.strip()],
    )
    session.add(conn)
    await session.flush()
    await record_audit_log(
        session,
        user_id=user_id,
        action="mcp.connection_create",
        resource_type="external_mcp_connection",
        resource_id=conn.id,
        details={"name": name, "base_url": safe_url},
    )
    await session.commit()
    await session.refresh(conn)
    return ExternalMCPResponse(
        id=conn.id,
        name=conn.name,
        base_url=conn.base_url,
        is_approved=conn.is_approved,
        is_active=conn.is_active,
        allowed_tools=list(conn.allowed_tools or []),
        created_at=ensure_utc(conn.created_at),
    )


async def list_external_connections(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> list[ExternalMCPResponse]:
    rows = list(
        (
            await session.execute(
                select(ExternalMCPConnection)
                .where(ExternalMCPConnection.user_id == user_id)
                .order_by(ExternalMCPConnection.name.asc())
            )
        )
        .scalars()
        .all()
    )
    return [
        ExternalMCPResponse(
            id=c.id,
            name=c.name,
            base_url=c.base_url,
            is_approved=c.is_approved,
            is_active=c.is_active,
            allowed_tools=list(c.allowed_tools or []),
            created_at=ensure_utc(c.created_at),
        )
        for c in rows
    ]


async def delete_external_connection(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    connection_id: uuid.UUID,
) -> None:
    conn = (
        await session.execute(
            select(ExternalMCPConnection).where(
                ExternalMCPConnection.id == connection_id,
                ExternalMCPConnection.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if conn is None:
        raise NotFoundError("MCP connection not found.", code="MCP_CONNECTION_NOT_FOUND")
    await session.delete(conn)
    await session.commit()
