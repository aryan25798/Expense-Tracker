"""Integration tests for transactions, credit card settlement, idempotency, and reversals."""

from __future__ import annotations

from httpx import AsyncClient


async def _bootstrap_user_accounts(
    client: AsyncClient, email: str
) -> tuple[dict[str, str], dict[str, str]]:
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword!123", "display_name": "Tester"},
    )
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    bank = await client.post(
        "/api/v1/accounts",
        headers=headers,
        json={
            "name": "Primary Bank",
            "account_type": "asset",
            "subtype": "bank",
            "currency": "INR",
            "opening_balance": "10000.00",
        },
    )
    card = await client.post(
        "/api/v1/accounts",
        headers=headers,
        json={
            "name": "Visa Card",
            "account_type": "liability",
            "subtype": "credit_card",
            "currency": "INR",
        },
    )
    all_accounts = (await client.get("/api/v1/accounts", headers=headers)).json()["accounts"]
    ids = {
        "bank": bank.json()["id"],
        "card": card.json()["id"],
        "expense": next(a["id"] for a in all_accounts if a["account_type"] == "expense"),
        "income": next(a["id"] for a in all_accounts if a["account_type"] == "income"),
    }
    return headers, ids


async def test_credit_card_payment_does_not_double_count_expense(api_client: AsyncClient) -> None:
    headers, ids = await _bootstrap_user_accounts(api_client, "cc@example.com")

    # Step 1: Buy groceries worth 2500 on credit card (expense +2500, card liability +2500).
    purchase = await api_client.post(
        "/api/v1/transactions",
        headers=headers,
        json={
            "tx_type": "credit_card_purchase",
            "amount": "2500.00",
            "currency": "INR",
            "source_account_id": ids["card"],
            "destination_account_id": ids["expense"],
            "description": "Groceries",
            "merchant": "SuperMart",
        },
    )
    assert purchase.status_code == 201

    # Step 2: Pay credit card bill from bank (bank -2500, card liability -2500, expense UNCHANGED).
    payment = await api_client.post(
        "/api/v1/transactions",
        headers=headers,
        json={
            "tx_type": "credit_card_payment",
            "amount": "2500.00",
            "currency": "INR",
            "source_account_id": ids["bank"],
            "destination_account_id": ids["card"],
            "description": "Visa bill payment",
        },
    )
    assert payment.status_code == 201

    accounts = (await api_client.get("/api/v1/accounts", headers=headers)).json()["accounts"]
    by_id = {a["id"]: a["balance"] for a in accounts}
    assert by_id[ids["bank"]] == "7500.0000"
    assert by_id[ids["card"]] == "0.0000"
    assert by_id[ids["expense"]] == "2500.0000"  # NOT 5000!

    tb = (await api_client.get("/api/v1/ledger/trial-balance", headers=headers)).json()
    assert tb["is_balanced"] is True


async def test_idempotency_replay_and_conflict(api_client: AsyncClient) -> None:
    headers, ids = await _bootstrap_user_accounts(api_client, "idem@example.com")
    idem_headers = {**headers, "Idempotency-Key": "tx-retry-001"}
    payload = {
        "tx_type": "expense",
        "amount": "500.00",
        "currency": "INR",
        "source_account_id": ids["bank"],
        "destination_account_id": ids["expense"],
        "description": "Internet bill",
    }

    first = await api_client.post("/api/v1/transactions", headers=idem_headers, json=payload)
    assert first.status_code == 201

    replay = await api_client.post("/api/v1/transactions", headers=idem_headers, json=payload)
    assert replay.status_code == 201
    assert replay.json()["id"] == first.json()["id"]

    # Confirm bank was only debited once (9500, not 9000).
    bank = await api_client.get(f"/api/v1/accounts/{ids['bank']}", headers=headers)
    assert bank.json()["balance"] == "9500.0000"

    conflict = await api_client.post(
        "/api/v1/transactions",
        headers=idem_headers,
        json={**payload, "amount": "600.00"},
    )
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "IDEMPOTENCY_KEY_CONFLICT"


async def test_reversal_restores_balance_and_blocks_double_reversal(
    api_client: AsyncClient,
) -> None:
    headers, ids = await _bootstrap_user_accounts(api_client, "rev@example.com")

    tx = await api_client.post(
        "/api/v1/transactions",
        headers=headers,
        json={
            "tx_type": "expense",
            "amount": "1200.00",
            "currency": "INR",
            "source_account_id": ids["bank"],
            "destination_account_id": ids["expense"],
            "description": "Accidental charge",
        },
    )
    assert tx.status_code == 201
    tx_id = tx.json()["id"]

    rev = await api_client.post(
        f"/api/v1/transactions/{tx_id}/reverse",
        headers=headers,
        json={"reason": "Duplicate merchant debit"},
    )
    assert rev.status_code == 201
    assert rev.json()["tx_type"] == "reversal"

    bank = await api_client.get(f"/api/v1/accounts/{ids['bank']}", headers=headers)
    assert bank.json()["balance"] == "10000.0000"

    double_rev = await api_client.post(
        f"/api/v1/transactions/{tx_id}/reverse",
        headers=headers,
        json={"reason": "Try again"},
    )
    assert double_rev.status_code == 409


async def test_cursor_pagination_and_search(api_client: AsyncClient) -> None:
    headers, ids = await _bootstrap_user_accounts(api_client, "page@example.com")

    for i in range(4):
        res = await api_client.post(
            "/api/v1/transactions",
            headers=headers,
            json={
                "tx_type": "expense",
                "amount": f"{100 + i}.00",
                "currency": "INR",
                "source_account_id": ids["bank"],
                "destination_account_id": ids["expense"],
                "description": f"Coffee #{i}" if i < 2 else f"Transit #{i}",
            },
        )
        assert res.status_code == 201

    page1 = await api_client.get("/api/v1/transactions?limit=2", headers=headers)
    assert page1.status_code == 200
    body1 = page1.json()
    assert len(body1["items"]) == 2
    assert body1["has_more"] is True
    assert body1["next_cursor"]

    page2 = await api_client.get(
        f"/api/v1/transactions?limit=2&cursor={body1['next_cursor']}", headers=headers
    )
    assert page2.status_code == 200
    body2 = page2.json()
    assert len(body2["items"]) == 2
    assert body2["has_more"] is False

    ids_seen = {item["id"] for item in body1["items"] + body2["items"]}
    assert len(ids_seen) == 4

    filtered = await api_client.get("/api/v1/transactions?search=Coffee", headers=headers)
    assert filtered.status_code == 200
    assert len(filtered.json()["items"]) == 2
