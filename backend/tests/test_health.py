"""Tests for liveness, readiness, metadata, correlation IDs, and security headers."""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_liveness_health_ok(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "pfcc-api"
    assert "version" in body
    assert response.headers["X-Correlation-ID"]
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["Referrer-Policy"] == "strict-origin-when-cross-origin"


def test_correlation_id_echoed(client: TestClient) -> None:
    cid = "test-corr-id-12345"
    response = client.get("/health", headers={"X-Correlation-ID": cid})
    assert response.status_code == 200
    assert response.headers["X-Correlation-ID"] == cid


def test_ready_degraded_when_db_unconfigured(
    client: TestClient, monkeypatch: object
) -> None:
    import app.api.health as health_module

    async def fake_db() -> dict[str, object]:
        return {"status": "unconfigured", "latency_ms": None}

    async def fake_redis() -> dict[str, object]:
        return {"status": "disabled", "latency_ms": None}

    monkeypatch.setattr(health_module, "check_database_health", fake_db)  # type: ignore[attr-defined]
    monkeypatch.setattr(health_module, "check_redis_health", fake_redis)  # type: ignore[attr-defined]

    response = client.get("/ready")
    assert response.status_code == 503
    body = response.json()
    assert body["status"] == "degraded"
    assert body["dependencies"]["postgres"]["status"] == "unconfigured"
    assert body["dependencies"]["redis"]["status"] == "disabled"


def test_ready_healthy_when_dependencies_ok(
    client: TestClient, monkeypatch: object
) -> None:
    import app.api.health as health_module

    async def fake_db() -> dict[str, object]:
        return {"status": "ok", "latency_ms": 2.4}

    async def fake_redis() -> dict[str, object]:
        return {"status": "ok", "latency_ms": 1.1}

    monkeypatch.setattr(health_module, "check_database_health", fake_db)  # type: ignore[attr-defined]
    monkeypatch.setattr(health_module, "check_redis_health", fake_redis)  # type: ignore[attr-defined]

    response = client.get("/ready")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ready"
    assert body["dependencies"]["postgres"]["status"] == "ok"
    assert body["dependencies"]["redis"]["status"] == "ok"


def test_v1_meta_returns_phase_ten_info(client: TestClient) -> None:
    response = client.get("/api/v1/meta")
    assert response.status_code == 200
    body = response.json()
    assert body["phase"] == 10
    assert body["default_currency"] == "INR"
    assert body["default_timezone"] == "Asia/Kolkata"
    assert isinstance(body["modules"], list)
    active_names = {m["name"] for m in body["modules"] if m["status"] == "active"}
    assert {"auth", "accounts", "transactions", "ledger", "audit", "governance"}.issubset(
        active_names
    )
