"""Tests for Supabase PostgreSQL pooler config and zero-PII Realtime Sync."""

from __future__ import annotations

import uuid
from typing import Any

import httpx
import pytest
from httpx import AsyncClient

from app.core import config, database, realtime


async def _register_and_auth(client: AsyncClient, email: str) -> dict[str, str]:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword!123",
            "display_name": "Sync Tester",
            "base_currency": "INR",
            "timezone": "Asia/Kolkata",
        },
    )
    assert resp.status_code == 201
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_realtime_config_per_user_channel_and_no_service_key(
    api_client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    secret_service_key = "sb-service-role-super-secret-do-not-expose"
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-public-key")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", secret_service_key)
    monkeypatch.setenv("SUPABASE_REALTIME_ENABLED", "true")
    config.get_settings.cache_clear()

    try:
        headers_a = await _register_and_auth(api_client, "rt-a@example.com")
        headers_b = await _register_and_auth(api_client, "rt-b@example.com")

        res_a = await api_client.get("/api/v1/sync/realtime-config", headers=headers_a)
        res_b = await api_client.get("/api/v1/sync/realtime-config", headers=headers_b)

        assert res_a.status_code == 200
        assert res_b.status_code == 200

        body_a = res_a.json()
        body_b = res_b.json()

        assert body_a["enabled"] is True
        assert body_a["provider"] == "supabase"
        assert body_a["supabase_url"] == "https://example.supabase.co"
        assert body_a["supabase_anon_key"] == "anon-public-key"
        assert body_a["channel"].startswith("pfcc:user:")
        assert body_a["channel"] != body_b["channel"]
        assert secret_service_key not in res_a.text
        assert secret_service_key not in res_b.text
    finally:
        config.get_settings.cache_clear()


@pytest.mark.asyncio
async def test_publish_realtime_sync_sends_zero_pii_broadcast(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict[str, Any] = {}

    class _FakeAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> _FakeAsyncClient:
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        async def post(self, url: str, json: dict[str, Any], headers: dict[str, str]) -> Any:
            captured["url"] = url
            captured["json"] = json
            captured["headers"] = headers
            return httpx.Response(202)

    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co/")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-key")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "service-key")
    monkeypatch.setenv("SUPABASE_REALTIME_ENABLED", "true")
    monkeypatch.setattr(realtime.httpx, "AsyncClient", _FakeAsyncClient)
    config.get_settings.cache_clear()

    try:
        uid = uuid.uuid4()
        ok = await realtime.publish_realtime_sync(
            user_id=uid,
            domain="transactions",
            action="created",
            entity_id="tx-123",
        )
        assert ok is True
        assert captured["url"] == "https://example.supabase.co/realtime/v1/api/broadcast"
        assert captured["headers"]["apikey"] == "service-key"
        msg = captured["json"]["messages"][0]
        assert msg["topic"] == realtime.derive_user_realtime_channel(uid)
        assert msg["event"] == "finance_sync"
        assert set(msg["payload"].keys()) == {"domain", "action", "entity_id", "timestamp"}
    finally:
        config.get_settings.cache_clear()


@pytest.mark.asyncio
async def test_publish_realtime_sync_handles_network_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _FailingAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> _FailingAsyncClient:
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        async def post(self, *args: Any, **kwargs: Any) -> Any:
            raise httpx.ConnectError("boom")

    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-key")
    monkeypatch.setenv("SUPABASE_REALTIME_ENABLED", "true")
    monkeypatch.setattr(realtime.httpx, "AsyncClient", _FailingAsyncClient)
    config.get_settings.cache_clear()

    try:
        ok = await realtime.publish_realtime_sync(
            user_id=uuid.uuid4(),
            domain="accounts",
            action="created",
        )
        assert ok is False
    finally:
        config.get_settings.cache_clear()


def test_supabase_postgres_url_disables_prepared_statements(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict[str, Any] = {}

    def _fake_create_async_engine(url: str, **kwargs: Any) -> Any:
        captured["url"] = url
        captured["kwargs"] = kwargs
        return object()

    monkeypatch.setenv(
        "DATABASE_URL",
        "postgresql://postgres.ref:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=require",
    )
    monkeypatch.setattr(database, "create_async_engine", _fake_create_async_engine)
    monkeypatch.setattr(database, "_engine", None)
    monkeypatch.setattr(database, "_session_factory", None)
    config.get_settings.cache_clear()

    try:
        database.get_engine()
        assert captured["url"].startswith("postgresql+psycopg://")
        assert captured["kwargs"]["connect_args"]["prepare_threshold"] is None
    finally:
        database._engine = None
        database._session_factory = None
        config.get_settings.cache_clear()
