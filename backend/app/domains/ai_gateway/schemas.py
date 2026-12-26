"""Pydantic schemas for AI Gateway BYOK credentials, preferences, and usage telemetry."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, Field

from app.domains.ai_gateway.models import AIProvider


class ModelSpecResponse(BaseModel):
    id: str
    display_name: str
    supports_tools: bool
    supports_structured_output: bool
    input_cost_per_1m_usd: str
    output_cost_per_1m_usd: str


class ProviderCatalogItem(BaseModel):
    provider: str
    models: list[ModelSpecResponse]


class ProviderCatalogResponse(BaseModel):
    providers: list[ProviderCatalogItem]


class CredentialUpsertRequest(BaseModel):
    provider: AIProvider
    api_key: str = Field(min_length=10, max_length=512)


class CredentialResponse(BaseModel):
    """Strictly omits plaintext API keys and encrypted ciphertexts."""

    id: uuid.UUID
    provider: str
    key_hint: str
    key_version: str
    is_verified: bool
    last_verified_at: datetime | None
    is_active: bool
    updated_at: datetime


class CredentialVerifyResponse(BaseModel):
    provider: str
    is_verified: bool
    last_verified_at: datetime | None


class AgentModelOverride(BaseModel):
    provider: AIProvider
    model: str = Field(min_length=1, max_length=80)


class PreferencesUpdateRequest(BaseModel):
    preferred_provider: AIProvider
    preferred_model: str = Field(min_length=1, max_length=80)
    fallback_provider: AIProvider | None = None
    fallback_model: str | None = Field(default=None, max_length=80)
    agent_model_overrides: dict[str, AgentModelOverride] = Field(default_factory=dict)


class PreferencesResponse(BaseModel):
    preferred_provider: str
    preferred_model: str
    fallback_provider: str | None
    fallback_model: str | None
    agent_model_overrides: dict[str, dict[str, str]]


class UsageLogRow(BaseModel):
    id: uuid.UUID
    provider: str
    model: str
    agent_name: str | None
    input_tokens: int
    output_tokens: int
    total_tokens: int
    estimated_cost_usd: str
    latency_ms: int
    status: str
    error_code: str | None
    created_at: datetime


class UsageSummaryResponse(BaseModel):
    total_requests: int
    total_input_tokens: int
    total_output_tokens: int
    total_tokens: int
    total_estimated_cost_usd: str
    recent_logs: list[UsageLogRow]
