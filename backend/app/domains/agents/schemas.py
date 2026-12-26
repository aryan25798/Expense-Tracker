"""Pydantic schemas for agents, conversations, messages, tool calls, and memory."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class AgentSpecResponse(BaseModel):
    name: str
    display_name: str
    responsibility: str
    allowed_tools: list[str]
    timeout_seconds: int
    max_retries: int


class ConversationCreateRequest(BaseModel):
    title: str = Field(default="New Financial Consultation", min_length=1, max_length=200)


class ConversationResponse(BaseModel):
    id: uuid.UUID
    title: str
    is_archived: bool
    created_at: datetime
    updated_at: datetime


class MessageCreateRequest(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    page_context: dict[str, Any] | None = None


class ToolCallResponse(BaseModel):
    id: uuid.UUID
    agent_name: str
    tool_name: str
    arguments_json: dict[str, Any]
    result_json: dict[str, Any]
    status: str
    latency_ms: int


class MessageResponse(BaseModel):
    id: uuid.UUID
    role: str
    content: str
    execution_id: uuid.UUID | None
    metadata_json: dict[str, Any]
    created_at: datetime


class ConversationDetailResponse(BaseModel):
    conversation: ConversationResponse
    messages: list[MessageResponse]


class ChatTurnResponse(BaseModel):
    execution_id: uuid.UUID
    selected_agent: str
    status: str
    plan_summary: str | None
    user_message: MessageResponse
    assistant_message: MessageResponse
    tool_calls: list[ToolCallResponse]


class MemoryUpsertRequest(BaseModel):
    category: str = Field(default="preference", min_length=1, max_length=24)
    key: str = Field(min_length=1, max_length=120)
    content: str = Field(min_length=1, max_length=500)


class MemoryResponse(BaseModel):
    id: uuid.UUID
    category: str
    key: str
    content: str
    updated_at: datetime
