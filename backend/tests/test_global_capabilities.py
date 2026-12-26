"""Tests for Global Capabilities: cursor pagination, search v2, push devices, quiet hours."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.pagination import decode_cursor, encode_cursor
from app.domains.notifications.models import Notification
from app.domains.notifications.push_delivery import build_push_payload, is_in_quiet_hours
from app.domains.preferences.schemas import UserPreferences


async def _register(client: AsyncClient, email: str) -> dict[str, str]:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword!123",
            "display_name": "Global Tester",
            "base_currency": "INR",
            "timezone": "Asia/Kolkata",
        },
    )
    assert resp.status_code == 201
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


def test_cursor_encode_decode_roundtrip() -> None:
    ts = datetime(2026, 12, 26, 10, 30, 0, tzinfo=UTC)
    rid = uuid.uuid4()
    token = encode_cursor(ts, rid)
    out_ts, out_id = decode_cursor(token)
    assert out_ts == ts
    assert out_id == rid


def test_quiet_hours_and_privacy_mask() -> None:
    prefs = UserPreferences(
        quiet_hours_start="22:00",
        quiet_hours_end="07:00",
        privacy_mask_previews=True,
    )
    # 23:30 IST = 18:00 UTC -> inside quiet hours
    assert is_in_quiet_hours(prefs, "Asia/Kolkata", datetime(2026, 12, 26, 18, 0, tzinfo=UTC))
    # 12:00 IST = 06:30 UTC -> outside quiet hours
    assert not is_in_quiet_hours(prefs, "Asia/Kolkata", datetime(2026, 12, 26, 6, 30, tzinfo=UTC))

    notif = Notification(
        id=uuid.uuid4(),
        user_id=uuid.uuid4(),
        category="bill",
        severity="warning",
        title="Electricity Bill ₹4,500",
        message="HDFC Savings balance due soon.",
    )
    masked = build_push_payload(notif, prefs)
    assert masked["masked"] is True
    assert "4,500" not in masked["title"]
    assert "HDFC" not in masked["body"]
    assert masked["url"] == "/?tab=bills"

    prefs.privacy_mask_previews = False
    unmasked = build_push_payload(notif, prefs)
    assert unmasked["masked"] is False
    assert "4,500" in unmasked["title"]


@pytest.mark.asyncio
async def test_notifications_cursor_pagination_and_push_devices(
    api_client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.core import config

    monkeypatch.setenv("APP_ENV", "test")
    config.get_settings.cache_clear()
    try:
        await _run_notifications_and_push_test(api_client, db_session)
    finally:
        config.get_settings.cache_clear()


async def _run_notifications_and_push_test(
    api_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    headers_a = await _register(api_client, "push-a@example.com")
    headers_b = await _register(api_client, "push-b@example.com")

    me_a = (await api_client.get("/api/v1/auth/me", headers=headers_a)).json()
    uid_a = uuid.UUID(me_a["id"])
    base = datetime(2026, 12, 1, tzinfo=UTC)
    db_session.add_all(
        [
            Notification(
                id=uuid.uuid4(),
                user_id=uid_a,
                category="bill" if i % 2 == 0 else "budget",
                severity="info",
                title=f"Alert #{i}",
                message="Test alert",
                is_read=(i % 3 == 0),
                dedup_key=f"alert-{i}",
                created_at=base + timedelta(minutes=i),
                updated_at=base + timedelta(minutes=i),
            )
            for i in range(7)
        ]
    )
    await db_session.commit()

    page1 = await api_client.get("/api/v1/notifications?limit=3", headers=headers_a)
    assert page1.status_code == 200
    body1 = page1.json()
    assert len(body1["notifications"]) == 3
    assert body1["has_more"] is True
    assert body1["next_cursor"] is not None

    page2 = await api_client.get(
        f"/api/v1/notifications?limit=3&cursor={body1['next_cursor']}",
        headers=headers_a,
    )
    assert page2.status_code == 200
    ids1 = {n["id"] for n in body1["notifications"]}
    ids2 = {n["id"] for n in page2.json()["notifications"]}
    assert ids1.isdisjoint(ids2)

    # Bad cursor -> 422
    assert (
        await api_client.get("/api/v1/notifications?cursor=not-valid-base64", headers=headers_a)
    ).status_code == 422

    # Register web push device
    reg = await api_client.post(
        "/api/v1/notifications/devices/register",
        headers=headers_a,
        json={
            "platform": "web",
            "device_label": "Chrome Desktop",
            "endpoint": "https://fcm.googleapis.com/fcm/send/fake-endpoint-1",
            "p256dh": "fake-p256dh",
            "auth_secret": "fake-auth",
        },
    )
    assert reg.status_code == 201
    device_id = reg.json()["id"]

    # Cross-user deletion must fail with 404
    assert (
        await api_client.delete(
            f"/api/v1/notifications/devices/{device_id}", headers=headers_b
        )
    ).status_code == 404

    # Test push endpoint creates notification & delivery log
    tp = await api_client.post("/api/v1/notifications/test-push", headers=headers_a)
    assert tp.status_code == 200
    assert len(tp.json()["deliveries"]) == 1
    assert tp.json()["deliveries"][0]["status"] == "sent"

    # Owner can remove device
    assert (
        await api_client.delete(
            f"/api/v1/notifications/devices/{device_id}", headers=headers_a
        )
    ).status_code == 204


@pytest.mark.asyncio
async def test_universal_search_v2_structured_filters_and_isolation(
    api_client: AsyncClient,
) -> None:
    headers_a = await _register(api_client, "srch2-a@example.com")
    headers_b = await _register(api_client, "srch2-b@example.com")

    acc_bank = (
        await api_client.post(
            "/api/v1/accounts",
            headers=headers_a,
            json={
                "name": "Main Bank",
                "account_type": "asset",
                "subtype": "bank",
                "currency": "INR",
                "opening_balance": "20000.00",
            },
        )
    ).json()["id"]
    acc_exp = (
        await api_client.post(
            "/api/v1/accounts",
            headers=headers_a,
            json={
                "name": "Shopping",
                "account_type": "expense",
                "subtype": "general",
                "currency": "INR",
            },
        )
    ).json()["id"]

    await api_client.post(
        "/api/v1/transactions",
        headers=headers_a,
        json={
            "tx_type": "expense",
            "amount": "6500.00",
            "currency": "INR",
            "source_account_id": acc_bank,
            "destination_account_id": acc_exp,
            "description": "Amazon Laptop Stand",
            "merchant": "Amazon",
        },
    )
    await api_client.post(
        "/api/v1/transactions",
        headers=headers_a,
        json={
            "tx_type": "expense",
            "amount": "250.00",
            "currency": "INR",
            "source_account_id": acc_bank,
            "destination_account_id": acc_exp,
            "description": "Coffee Shop",
        },
    )

    # Filter-only search: transactions above 5000
    res = await api_client.get(
        "/api/v1/search?module=transactions&min_amount=5000", headers=headers_a
    )
    assert res.status_code == 200
    groups = res.json()["groups"]
    assert len(groups) == 1
    assert len(groups[0]["items"]) == 1
    assert Decimal(groups[0]["items"][0]["amount"]) == Decimal("6500.0000")

    # Tenant isolation
    res_b = await api_client.get(
        "/api/v1/search?module=transactions&min_amount=1", headers=headers_b
    )
    assert res_b.status_code == 200
    assert res_b.json()["groups"] == []
