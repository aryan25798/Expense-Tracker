"""Pydantic schemas for internal MCP JSON-RPC 2.0 server and external allowlist."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field


class MCPRpcRequest(BaseModel):
    jsonrpc: Literal["2.0"] = "2.0"
    id: str | int | None = None
    method: str = Field(min_length=1, max_length=64)
    params: dict[str, Any] = Field(default_factory=dict)


class MCPRpcResponse(BaseModel):
    jsonrpc: Literal["2.0"] = "2.0"
    id: str | int | None = None
    result: dict[str, Any] | None = None
    error: dict[str, Any] | None = None


class ExternalMCPCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    base_url: str = Field(min_length=8, max_length=500)
    allowed_tools: list[str] = Field(default_factory=list)


class ExternalMCPResponse(BaseModel):
    id: uuid.UUID
    name: str
    base_url: str
    is_approved: bool
    is_active: bool
    allowed_tools: list[str]
    created_at: datetime
