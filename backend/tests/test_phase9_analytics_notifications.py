"""Integration tests for Phase 9 analytics dashboard and deduplicated notifications."""

from __future__ import annotations

from datetime import date, timedelta

from httpx import AsyncClient


async def _setup_user(client: AsyncClient, email: str) -> tuple[dict[str, str], dict[str, str]]:
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword!123", "display_name": "Analytics User"},
    )
    assert reg.status_code == 201
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
    bank = await client.post(
        "/api/v1/accounts",
        headers=headers,
        json={
            "name": "Analytics Bank",
            "account_type": "asset",
            "subtype": "bank",
            "currency": "INR",
            "opening_balance": "10000.00",
        },
    )
    all_acc = (await client.get("/api/v1/accounts", headers=headers)).json()["accounts"]
    ids = {
        "bank": bank.json()["id"],
        "expense": next(a["id"] for a in all_acc if a["account_type"] == "expense"),
        "income": next(a["id"] for a in all_acc if a["account_type"] == "income"),
    }
    return headers, ids


async def test_analytics_dashboard_cash_flow_and_savings_rate(api_client: AsyncClient) -> None:
    headers, ids = await _setup_user(api_client, "an@example.com")

    await api_client.post(
        "/api/v1/transactions",
        headers=headers,
        json={
            "tx_type": "income",
            "amount": "100000.00",
            "currency": "INR",
            "source_account_id": ids["income"],
            "destination_account_id": ids["bank"],
            "description": "Monthly Salary",
        },
    )
    await api_client.post(
        "/api/v1/transactions",
        headers=headers,
        json={
            "tx_type": "expense",
            "amount": "25000.00",
            "currency": "INR",
            "source_account_id": ids["bank"],
            "destination_account_id": ids["expense"],
            "description": "Rent & Food",
        },
    )

    dash_res = await api_client.get(
        "/api/v1/analytics/dashboard?period_days=30", headers=headers
    )
    dash = dash_res.json()
    assert dash["period_income"] == "100000.0000"
    assert dash["period_expense"] == "25000.0000"
    assert dash["net_cash_flow"] == "75000.0000"
    assert dash["savings_rate_pct"] == "75.00"
    assert len(dash["expense_breakdown"]) == 1
    assert dash["expense_breakdown"][0]["percentage"] == "100.00"
    assert len(dash["monthly_trend"]) >= 1


async def test_notifications_dedup_mark_read_and_isolation(api_client: AsyncClient) -> None:
    headers_a, ids_a = await _setup_user(api_client, "na@example.com")
    headers_b, _ = await _setup_user(api_client, "nb@example.com")
    today = date.today()

    # Overdue bill + over-budget item
    await api_client.post(
        "/api/v1/bills",
        headers=headers_a,
        json={
            "title": "Overdue Broadband",
            "category": "utility",
            "amount": "999.00",
            "currency": "INR",
            "due_date": str(today - timedelta(days=3)),
        },
    )
    await api_client.post(
        "/api/v1/budgets",
        headers=headers_a,
        json={
            "name": "Tight Budget",
            "expense_account_id": ids_a["expense"],
            "amount_limit": "500.00",
            "currency": "INR",
            "period": "monthly",
            "start_date": str(today - timedelta(days=5)),
            "end_date": str(today + timedelta(days=5)),
        },
    )
    await api_client.post(
        "/api/v1/transactions",
        headers=headers_a,
        json={
            "tx_type": "expense",
            "amount": "600.00",
            "currency": "INR",
            "source_account_id": ids_a["bank"],
            "destination_account_id": ids_a["expense"],
            "description": "Overspend",
        },
    )

    gen1 = (
        await api_client.post("/api/v1/notifications/generate-reminders", headers=headers_a)
    ).json()
    assert gen1["created_count"] == 2
    assert gen1["total_unread"] == 2

    # Second run creates 0 duplicates.
    gen2 = (
        await api_client.post("/api/v1/notifications/generate-reminders", headers=headers_a)
    ).json()
    assert gen2["created_count"] == 0

    listing_a = (await api_client.get("/api/v1/notifications", headers=headers_a)).json()
    notif_id = listing_a["notifications"][0]["id"]

    # User B cannot see or mark User A's notification.
    b_notifs = (await api_client.get("/api/v1/notifications", headers=headers_b)).json()
    assert b_notifs["unread_count"] == 0
    assert (
        await api_client.post(f"/api/v1/notifications/{notif_id}/read", headers=headers_b)
    ).status_code == 404

    one = (
        await api_client.post(f"/api/v1/notifications/{notif_id}/read", headers=headers_a)
    ).json()
    assert one["is_read"] is True

    rest = (await api_client.post("/api/v1/notifications/read-all", headers=headers_a)).json()
    assert rest["marked_read"] == 1
