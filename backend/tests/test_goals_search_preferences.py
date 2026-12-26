"""Tests for financial goals, synced user preferences, and global entity search."""

from __future__ import annotations

from datetime import date, timedelta

import pytest
from httpx import AsyncClient


async def _register(client: AsyncClient, email: str) -> dict[str, str]:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword!123",
            "display_name": "UX Tester",
            "base_currency": "INR",
            "timezone": "Asia/Kolkata",
        },
    )
    assert resp.status_code == 201
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


@pytest.mark.asyncio
async def test_goals_crud_decimal_linked_account_and_isolation(api_client: AsyncClient) -> None:
    headers_a = await _register(api_client, "goals-a@example.com")
    headers_b = await _register(api_client, "goals-b@example.com")

    # Manual goal with Decimal contribution and monthly_required
    target_date = (date.today() + timedelta(days=120)).isoformat()
    create_res = await api_client.post(
        "/api/v1/goals",
        headers=headers_a,
        json={
            "name": "Emergency Buffer",
            "goal_type": "emergency_fund",
            "target_amount": "100000.00",
            "saved_amount": "10000.25",
            "target_date": target_date,
        },
    )
    assert create_res.status_code == 201
    goal = create_res.json()
    goal_id = goal["id"]
    assert goal["progress_source"] == "manual"
    assert goal["current_amount"] == "10000.2500"
    assert goal["remaining_amount"] == "89999.7500"
    assert goal["monthly_required"] is not None

    # Contribute Decimal amount
    contrib_res = await api_client.post(
        f"/api/v1/goals/{goal_id}/contributions",
        headers=headers_a,
        json={"amount": "15000.75"},
    )
    assert contrib_res.status_code == 200
    assert contrib_res.json()["current_amount"] == "25001.0000"
    assert contrib_res.json()["progress_pct"] == "25.00"

    # Linked account goal tracks live ledger balance
    acc_res = await api_client.post(
        "/api/v1/accounts",
        headers=headers_a,
        json={
            "name": "Goal Vault Savings",
            "account_type": "asset",
            "subtype": "bank",
            "currency": "INR",
            "opening_balance": "40000.00",
        },
    )
    assert acc_res.status_code == 201
    acc_a_id = acc_res.json()["id"]

    linked_res = await api_client.post(
        "/api/v1/goals",
        headers=headers_a,
        json={
            "name": "Japan Trip",
            "goal_type": "travel",
            "target_amount": "80000.00",
            "linked_account_id": acc_a_id,
        },
    )
    assert linked_res.status_code == 201
    linked = linked_res.json()
    assert linked["progress_source"] == "linked_account"
    assert linked["current_amount"] == "40000.0000"
    assert linked["progress_pct"] == "50.00"

    # Cross-user isolation
    assert (
        await api_client.patch(
            f"/api/v1/goals/{goal_id}", headers=headers_b, json={"name": "Hijack"}
        )
    ).status_code == 404
    assert (
        await api_client.post(
            f"/api/v1/goals/{goal_id}/contributions",
            headers=headers_b,
            json={"amount": "10.00"},
        )
    ).status_code == 404
    assert (
        await api_client.delete(f"/api/v1/goals/{goal_id}", headers=headers_b)
    ).status_code == 404
    assert (
        await api_client.post(
            "/api/v1/goals",
            headers=headers_b,
            json={
                "name": "Cross-link",
                "goal_type": "custom",
                "target_amount": "5000.00",
                "linked_account_id": acc_a_id,
            },
        )
    ).status_code == 404

    # Delete owned goal
    assert (
        await api_client.delete(f"/api/v1/goals/{goal_id}", headers=headers_a)
    ).status_code == 204


@pytest.mark.asyncio
async def test_preferences_roundtrip_validation_and_notification_gating(
    api_client: AsyncClient,
) -> None:
    headers_a = await _register(api_client, "prefs-a@example.com")
    headers_b = await _register(api_client, "prefs-b@example.com")

    # Defaults returned initially
    defaults_res = await api_client.get("/api/v1/preferences", headers=headers_a)
    assert defaults_res.status_code == 200
    defaults = defaults_res.json()
    assert defaults["density"] == "comfortable"
    assert defaults["notify_bills"] is True

    # User B account must be rejected as User A default
    acc_b_res = await api_client.post(
        "/api/v1/accounts",
        headers=headers_b,
        json={"name": "B Bank", "account_type": "asset", "subtype": "bank", "currency": "INR"},
    )
    acc_b_id = acc_b_res.json()["id"]
    bad_put = await api_client.put(
        "/api/v1/preferences",
        headers=headers_a,
        json={**defaults, "default_source_account_id": acc_b_id},
    )
    assert bad_put.status_code == 422

    # Valid PUT disables bill notifications
    put_res = await api_client.put(
        "/api/v1/preferences",
        headers=headers_a,
        json={
            **defaults,
            "density": "compact",
            "date_format": "YYYY-MM-DD",
            "dashboard_period_days": 90,
            "notify_bills": False,
        },
    )
    assert put_res.status_code == 200
    assert put_res.json()["density"] == "compact"
    assert put_res.json()["notify_bills"] is False

    # Create an upcoming bill due tomorrow and confirm reminders skip it when notify_bills=False
    due = (date.today() + timedelta(days=1)).isoformat()
    await api_client.post(
        "/api/v1/bills",
        headers=headers_a,
        json={
            "title": "Electricity Bill",
            "category": "utility",
            "amount": "2400.00",
            "currency": "INR",
            "due_date": due,
            "recurrence": "monthly",
        },
    )
    gen_res = await api_client.post("/api/v1/notifications/generate-reminders", headers=headers_a)
    assert gen_res.status_code == 200
    assert gen_res.json()["created_count"] == 0


@pytest.mark.asyncio
async def test_global_search_groups_wildcards_and_isolation(api_client: AsyncClient) -> None:
    headers_a = await _register(api_client, "search-a@example.com")
    headers_b = await _register(api_client, "search-b@example.com")

    await api_client.post(
        "/api/v1/accounts",
        headers=headers_a,
        json={
            "name": "Apex Savings",
            "account_type": "asset",
            "subtype": "bank",
            "currency": "INR",
        },
    )
    await api_client.post(
        "/api/v1/goals",
        headers=headers_a,
        json={"name": "Apex Home Fund", "goal_type": "home", "target_amount": "500000.00"},
    )
    await api_client.post(
        "/api/v1/bills",
        headers=headers_a,
        json={
            "title": "Apex Fiber Broadband",
            "category": "utility",
            "amount": "999.00",
            "currency": "INR",
            "due_date": (date.today() + timedelta(days=5)).isoformat(),
            "recurrence": "monthly",
        },
    )

    # Query too short -> 422
    assert (await api_client.get("/api/v1/search?q=a", headers=headers_a)).status_code == 422

    # Matches across 3 groups
    res_a = await api_client.get("/api/v1/search?q=apex", headers=headers_a)
    assert res_a.status_code == 200
    group_types = {g["type"] for g in res_a.json()["groups"]}
    assert {"accounts", "goals", "bills"}.issubset(group_types)

    # Wildcard escaping: "%%" must not match all rows
    res_wild = await api_client.get("/api/v1/search?q=%25%25", headers=headers_a)
    assert res_wild.status_code == 200
    assert res_wild.json()["groups"] == []

    # Tenant isolation
    res_b = await api_client.get("/api/v1/search?q=apex", headers=headers_b)
    assert res_b.status_code == 200
    assert res_b.json()["groups"] == []
