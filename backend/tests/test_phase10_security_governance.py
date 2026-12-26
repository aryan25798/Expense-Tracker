"""Phase 10 tests: rate limiting, production guardrails, safe export, and audit isolation."""

from __future__ import annotations

import time

import pytest
from httpx import AsyncClient

from app.core.config import Settings, validate_production_config
from app.core.rate_limit import rate_limiter


def test_production_config_guardrails() -> None:
    insecure = Settings(
        app_env="production",
        JWT_SECRET_KEY="dev-insecure-test-key-not-for-prod",
        KMS_MASTER_KEY_B64="",
    )
    with pytest.raises(RuntimeError, match="JWT_SECRET_KEY"):
        validate_production_config(insecure)

    missing_kms = Settings(
        app_env="production",
        JWT_SECRET_KEY="a" * 40,
        KMS_MASTER_KEY_B64="",
    )
    with pytest.raises(RuntimeError, match="KMS_MASTER_KEY_B64"):
        validate_production_config(missing_kms)

    valid = Settings(
        app_env="production",
        JWT_SECRET_KEY="a" * 40,
        KMS_MASTER_KEY_B64="c29tZS0zMi1ieXRlLWtleS1mb3ItdGVzdGluZy0xMjM=",
    )
    validate_production_config(valid)


async def test_auth_rate_limiting_returns_429(api_client: AsyncClient) -> None:
    rate_limiter.reset()
    hit_429 = False
    for i in range(25):
        res = await api_client.post(
            "/api/v1/auth/login",
            json={"email": f"nobody{i}@example.com", "password": "wrong"},
        )
        if res.status_code == 429:
            hit_429 = True
            assert res.json()["error"]["code"] == "RATE_LIMIT_EXCEEDED"
            assert "Retry-After" in res.headers
            break
    assert hit_429 is True


async def test_data_export_omits_secrets_and_audit_isolated(api_client: AsyncClient) -> None:
    reg_a = await api_client.post(
        "/api/v1/auth/register",
        json={"email": "gov_a@example.com", "password": "StrongPassword!123", "display_name": "A"},
    )
    reg_b = await api_client.post(
        "/api/v1/auth/register",
        json={"email": "gov_b@example.com", "password": "StrongPassword!123", "display_name": "B"},
    )
    headers_a = {"Authorization": f"Bearer {reg_a.json()['access_token']}"}
    headers_b = {"Authorization": f"Bearer {reg_b.json()['access_token']}"}

    raw_key = "sk-never-export-this-secret-12345"
    await api_client.post(
        "/api/v1/ai/credentials",
        headers=headers_a,
        json={"provider": "openai", "api_key": raw_key},
    )

    t0 = time.perf_counter()
    export_res = await api_client.get("/api/v1/governance/export", headers=headers_a)
    elapsed_ms = (time.perf_counter() - t0) * 1000
    assert export_res.status_code == 200
    assert elapsed_ms < 500
    text = export_res.text
    assert raw_key not in text
    assert "password_hash" not in text
    assert "encrypted_secret" not in text
    assert "encrypted_dek" not in text
    assert len(export_res.json()["accounts"]) >= 3

    logs_a = (await api_client.get("/api/v1/governance/audit-logs", headers=headers_a)).json()
    logs_b = (await api_client.get("/api/v1/governance/audit-logs", headers=headers_b)).json()
    assert any(log["action"] == "governance.data_export" for log in logs_a)
    assert all(log["action"] != "governance.data_export" for log in logs_b)


async def test_health_headers_and_latency(api_client: AsyncClient) -> None:
    t0 = time.perf_counter()
    res = await api_client.get("/health")
    elapsed_ms = (time.perf_counter() - t0) * 1000
    assert res.status_code == 200
    assert elapsed_ms < 150
    assert res.headers["Permissions-Policy"] == "camera=(), microphone=(), geolocation=()"
