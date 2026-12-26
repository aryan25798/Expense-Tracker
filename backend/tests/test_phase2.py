"""Integration tests for Phase 2: credit cards, subscriptions, budgets, and bills."""

from __future__ import annotations

from datetime import date, timedelta

from httpx import AsyncClient


async def _setup_user(client: AsyncClient, email: str) -> tuple[dict[str, str], dict[str, str]]:
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword!123", "display_name": "Phase2 User"},
    )
    assert reg.status_code == 201
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    bank = await client.post(
        "/api/v1/accounts",
        headers=headers,
        json={
            "name": "Salary Bank",
            "account_type": "asset",
            "subtype": "bank",
            "currency": "INR",
            "opening_balance": "100000.00",
        },
    )
    assert bank.status_code == 201
    all_acc = (await client.get("/api/v1/accounts", headers=headers)).json()["accounts"]
    ids = {
        "bank": bank.json()["id"],
        "expense": next(a["id"] for a in all_acc if a["account_type"] == "expense"),
        "income": next(a["id"] for a in all_acc if a["account_type"] == "income"),
    }
    return headers, ids


async def test_credit_card_lifecycle_and_statement_payment(api_client: AsyncClient) -> None:
    headers, ids = await _setup_user(api_client, "cards@example.com")

    card_res = await api_client.post(
        "/api/v1/credit-cards",
        headers=headers,
        json={
            "issuer": "HDFC",
            "card_name": "Regalia Gold",
            "last4": "4242",
            "credit_limit": "50000.00",
            "currency": "INR",
            "billing_day": 15,
            "due_day": 5,
            "annual_fee": "2500.00",
        },
    )
    assert card_res.status_code == 201
    card = card_res.json()
    card_id = card["id"]
    card_account_id = card["account_id"]

    # Charge 10,000 on card -> utilization 20.00%
    charge = await api_client.post(
        "/api/v1/transactions",
        headers=headers,
        json={
            "tx_type": "credit_card_purchase",
            "amount": "10000.00",
            "currency": "INR",
            "source_account_id": card_account_id,
            "destination_account_id": ids["expense"],
            "description": "Flight tickets",
        },
    )
    assert charge.status_code == 201

    cards_summary = (await api_client.get("/api/v1/credit-cards", headers=headers)).json()
    assert cards_summary["total_outstanding"] == "10000.0000"
    assert cards_summary["overall_utilization_pct"] == "20.00"

    today = date.today()
    stmt_res = await api_client.post(
        f"/api/v1/credit-cards/{card_id}/statements",
        headers=headers,
        json={
            "period_start": str(today - timedelta(days=30)),
            "period_end": str(today),
            "due_date": str(today + timedelta(days=20)),
            "statement_balance": "10000.00",
            "minimum_due": "500.00",
        },
    )
    assert stmt_res.status_code == 201
    stmt_id = stmt_res.json()["id"]

    # Partial payment of 4,000
    part = await api_client.post(
        f"/api/v1/credit-cards/{card_id}/statements/{stmt_id}/pay",
        headers=headers,
        json={"source_account_id": ids["bank"], "amount": "4000.00"},
    )
    assert part.status_code == 200
    assert part.json()["status"] == "partially_paid"
    assert part.json()["remaining_due"] == "6000.0000"

    # Final payment of 6,000
    full = await api_client.post(
        f"/api/v1/credit-cards/{card_id}/statements/{stmt_id}/pay",
        headers=headers,
        json={"source_account_id": ids["bank"], "amount": "6000.00"},
    )
    assert full.status_code == 200
    assert full.json()["status"] == "paid"
    assert full.json()["remaining_due"] == "0.0000"

    # Verify expense is STILL 10,000 (not double-counted), bank is 90,000, card is 0.
    accounts = (await api_client.get("/api/v1/accounts", headers=headers)).json()["accounts"]
    by_id = {a["id"]: a["balance"] for a in accounts}
    assert by_id[ids["bank"]] == "90000.0000"
    assert by_id[card_account_id] == "0.0000"
    assert by_id[ids["expense"]] == "10000.0000"


async def test_subscriptions_normalization_and_price_change(api_client: AsyncClient) -> None:
    headers, _ = await _setup_user(api_client, "subs@example.com")
    renewal = str(date.today() + timedelta(days=10))

    s1 = await api_client.post(
        "/api/v1/subscriptions",
        headers=headers,
        json={
            "provider": "Netflix",
            "amount": "649.00",
            "currency": "INR",
            "billing_cycle": "monthly",
            "next_renewal_date": renewal,
        },
    )
    assert s1.status_code == 201
    s1_id = s1.json()["id"]

    s2 = await api_client.post(
        "/api/v1/subscriptions",
        headers=headers,
        json={
            "provider": "Cloud Backup",
            "amount": "1200.00",
            "currency": "INR",
            "billing_cycle": "annual",
            "next_renewal_date": renewal,
        },
    )
    assert s2.status_code == 201
    assert s2.json()["monthly_equivalent"] == "100.0000"

    summary = (await api_client.get("/api/v1/subscriptions", headers=headers)).json()
    assert summary["active_count"] == 2
    assert summary["monthly_total"] == "749.0000"
    assert summary["annual_total"] == "8988.0000"

    # Price increase tracks last_amount & price_changed
    upd = await api_client.patch(
        f"/api/v1/subscriptions/{s1_id}",
        headers=headers,
        json={"amount": "799.00"},
    )
    assert upd.status_code == 200
    assert upd.json()["last_amount"] == "649.0000"
    assert upd.json()["price_changed"] is True

    # Cancel removes it from active totals
    cancel = await api_client.patch(
        f"/api/v1/subscriptions/{s1_id}",
        headers=headers,
        json={"status": "cancelled"},
    )
    assert cancel.status_code == 200
    after = (await api_client.get("/api/v1/subscriptions", headers=headers)).json()
    assert after["active_count"] == 1
    assert after["monthly_total"] == "100.0000"


async def test_budget_tracks_real_ledger_spend_and_refunds(api_client: AsyncClient) -> None:
    headers, ids = await _setup_user(api_client, "budgets@example.com")
    today = date.today()

    b_res = await api_client.post(
        "/api/v1/budgets",
        headers=headers,
        json={
            "name": "Monthly Expenses",
            "expense_account_id": ids["expense"],
            "amount_limit": "5000.00",
            "currency": "INR",
            "period": "monthly",
            "start_date": str(today - timedelta(days=15)),
            "end_date": str(today + timedelta(days=15)),
        },
    )
    assert b_res.status_code == 201
    assert b_res.json()["spent_amount"] == "0.0000"

    await api_client.post(
        "/api/v1/transactions",
        headers=headers,
        json={
            "tx_type": "expense",
            "amount": "3000.00",
            "currency": "INR",
            "source_account_id": ids["bank"],
            "destination_account_id": ids["expense"],
            "description": "Dining & groceries",
        },
    )
    mid = (await api_client.get("/api/v1/budgets", headers=headers)).json()["budgets"][0]
    assert mid["spent_amount"] == "3000.0000"
    assert mid["utilization_pct"] == "60.00"
    assert mid["is_over_budget"] is False

    # Refund of 500 lowers net spent to 2,500
    await api_client.post(
        "/api/v1/transactions",
        headers=headers,
        json={
            "tx_type": "refund",
            "amount": "500.00",
            "currency": "INR",
            "source_account_id": ids["expense"],
            "destination_account_id": ids["bank"],
            "description": "Partial grocery refund",
        },
    )
    after = (await api_client.get("/api/v1/budgets", headers=headers)).json()["budgets"][0]
    assert after["spent_amount"] == "2500.0000"
    assert after["remaining_amount"] == "2500.0000"
    assert after["utilization_pct"] == "50.00"


async def test_recurring_bill_payment_schedules_next_cycle(api_client: AsyncClient) -> None:
    headers, ids = await _setup_user(api_client, "bills@example.com")
    due = date(2026, 1, 31)

    bill_res = await api_client.post(
        "/api/v1/bills",
        headers=headers,
        json={
            "title": "Apartment Rent",
            "category": "rent",
            "amount": "25000.00",
            "currency": "INR",
            "due_date": str(due),
            "recurrence": "monthly",
        },
    )
    assert bill_res.status_code == 201
    bill_id = bill_res.json()["id"]

    paid = await api_client.post(
        f"/api/v1/bills/{bill_id}/pay",
        headers=headers,
        json={"source_account_id": ids["bank"], "expense_account_id": ids["expense"]},
    )
    assert paid.status_code == 200
    assert paid.json()["status"] == "paid"
    assert paid.json()["paid_transaction_id"] is not None

    # Double-pay must be rejected.
    dup = await api_client.post(
        f"/api/v1/bills/{bill_id}/pay",
        headers=headers,
        json={"source_account_id": ids["bank"], "expense_account_id": ids["expense"]},
    )
    assert dup.status_code == 409

    bills_list = (await api_client.get("/api/v1/bills", headers=headers)).json()
    assert len(bills_list["bills"]) == 2
    next_bill = next(b for b in bills_list["bills"] if b["id"] != bill_id)
    # Jan 31 + 1 month clamps cleanly to Feb 28 (2026 is non-leap year)
    assert next_bill["due_date"] == "2026-02-28"
    assert next_bill["status"] in {"upcoming", "overdue"}

    bank = (await api_client.get(f"/api/v1/accounts/{ids['bank']}", headers=headers)).json()
    assert bank["balance"] == "75000.0000"


async def test_phase2_tenant_isolation(api_client: AsyncClient) -> None:
    headers_a, ids_a = await _setup_user(api_client, "p2a@example.com")
    headers_b, ids_b = await _setup_user(api_client, "p2b@example.com")

    bill_a = (
        await api_client.post(
            "/api/v1/bills",
            headers=headers_a,
            json={
                "title": "A's Electric",
                "category": "utility",
                "amount": "1500.00",
                "currency": "INR",
                "due_date": str(date.today() + timedelta(days=5)),
            },
        )
    ).json()

    # User B cannot pay User A's bill.
    attack = await api_client.post(
        f"/api/v1/bills/{bill_a['id']}/pay",
        headers=headers_b,
        json={"source_account_id": ids_b["bank"], "expense_account_id": ids_b["expense"]},
    )
    assert attack.status_code == 404
    assert ids_a["bank"] != ids_b["bank"]
