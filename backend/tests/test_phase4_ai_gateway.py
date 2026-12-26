"""Tests for AES-256-GCM envelope encryption, BYOK vault, failover, and usage tracking."""

from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.crypto import decrypt_secret, encrypt_secret
from app.core.errors import AppError
from app.domains.ai_gateway import service as gw_service
from app.domains.ai_gateway.adapters import (
    ChatMessage,
    CompletionRequest,
    CompletionResponse,
    ProviderAdapterError,
)
from app.domains.ai_gateway.models import AIProvider


def test_envelope_encryption_roundtrip_and_aad_binding() -> None:
    secret = "sk-proj-super-secret-value-123456"
    env = encrypt_secret(secret, aad="user-1:openai")
    assert secret not in env.encrypted_secret
    assert decrypt_secret(env, aad="user-1:openai") == secret

    # Wrong AAD (cross-tenant swap attempt) must fail integrity verification.
    with pytest.raises(AppError):
        decrypt_secret(env, aad="user-2:openai")


async def _register(client: AsyncClient, email: str) -> tuple[dict[str, str], uuid.UUID]:
    res = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword!123", "display_name": "AI User"},
    )
    assert res.status_code == 201
    body = res.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, uuid.UUID(body["user"]["id"])


async def test_byok_credential_vault_never_exposes_plaintext(
    api_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers_a, _ = await _register(api_client, "byok_a@example.com")
    headers_b, _ = await _register(api_client, "byok_b@example.com")

    raw_openai_key = "sk-test-secret-key-99998888"
    save_res = await api_client.post(
        "/api/v1/ai/credentials",
        headers=headers_a,
        json={"provider": "openai", "api_key": raw_openai_key},
    )
    assert save_res.status_code == 201
    assert raw_openai_key not in save_res.text
    assert save_res.json()["key_hint"] == "sk-••••8888"
    assert save_res.json()["is_verified"] is False

    # User A list never exposes secret.
    list_a = await api_client.get("/api/v1/ai/credentials", headers=headers_a)
    assert list_a.status_code == 200
    assert len(list_a.json()) == 1
    assert raw_openai_key not in list_a.text

    # User B cannot see or delete User A's credentials.
    list_b = await api_client.get("/api/v1/ai/credentials", headers=headers_b)
    assert list_b.json() == []
    del_b = await api_client.delete("/api/v1/ai/credentials/openai", headers=headers_b)
    assert del_b.status_code == 404

    class _FakeAdapter:
        async def verify_key(self, api_key: str) -> bool:
            return api_key == raw_openai_key

    monkeypatch.setattr(gw_service, "get_adapter", lambda _p: _FakeAdapter())
    verify_res = await api_client.post("/api/v1/ai/credentials/openai/verify", headers=headers_a)
    assert verify_res.status_code == 200
    assert verify_res.json()["is_verified"] is True

    # Revoke
    rev = await api_client.delete("/api/v1/ai/credentials/openai", headers=headers_a)
    assert rev.status_code == 204
    assert (await api_client.get("/api/v1/ai/credentials", headers=headers_a)).json() == []


async def test_gateway_failover_and_usage_cost_tracking(
    api_client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers, user_id = await _register(api_client, "failover@example.com")
    await api_client.post(
        "/api/v1/ai/credentials",
        headers=headers,
        json={"provider": "openai", "api_key": "sk-openai-key-11112222"},
    )
    await api_client.post(
        "/api/v1/ai/credentials",
        headers=headers,
        json={"provider": "gemini", "api_key": "AIza-gemini-key-33334444"},
    )

    pref_res = await api_client.put(
        "/api/v1/ai/preferences",
        headers=headers,
        json={
            "preferred_provider": "openai",
            "preferred_model": "gpt-4.1-mini",
            "fallback_provider": "gemini",
            "fallback_model": "gemini-2.5-flash",
            "agent_model_overrides": {
                "tax_agent": {"provider": "openai", "model": "gpt-4.1"}
            },
        },
    )
    assert pref_res.status_code == 200

    class _RateLimitedOpenAI:
        async def complete(self, _key: str, _req: CompletionRequest) -> CompletionResponse:
            raise ProviderAdapterError("PROVIDER_RATE_LIMITED", "429", retryable=True)

    class _OkGemini:
        async def complete(self, _key: str, req: CompletionRequest) -> CompletionResponse:
            return CompletionResponse(
                provider=AIProvider.GEMINI,
                model=req.model,
                content="Fallback response ok",
                tool_calls=[],
                input_tokens=1000,
                output_tokens=500,
                latency_ms=120,
            )

    def _fake_get_adapter(provider: AIProvider) -> object:
        return _RateLimitedOpenAI() if provider == AIProvider.OPENAI else _OkGemini()

    monkeypatch.setattr(gw_service, "get_adapter", _fake_get_adapter)

    resp = await gw_service.complete_with_gateway(
        db_session,
        user_id=user_id,
        request=CompletionRequest(
            model="ignored-overridden-by-prefs",
            messages=[ChatMessage(role="user", content="Summarize my month.")],
        ),
    )
    assert resp.provider == AIProvider.GEMINI
    assert resp.content == "Fallback response ok"

    usage = (await api_client.get("/api/v1/ai/usage", headers=headers)).json()
    assert usage["total_requests"] == 2  # 1 failed OpenAI + 1 succeeded Gemini
    assert usage["total_input_tokens"] == 1000
    assert usage["total_output_tokens"] == 500
    assert usage["total_estimated_cost_usd"] == "0.001550"
