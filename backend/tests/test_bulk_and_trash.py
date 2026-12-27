"""Integration tests for bulk selection, safe deletion, Trash, restoration, and isolation."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal

from httpx import AsyncClient


async def _register(client: AsyncClient, email: str) -> tuple[dict[str, str], uuid.UUID]:
    res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword!123",
            "display_name": "Bulk Test User",
            "base_currency": "INR",
        },
    )
    assert res.status_code == 201
    body = res.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, uuid.UUID(body["user"]["id"])


async def test_bulk_reverse_transactions_preserves_trial_balance_and_idempotency(
    api_client: AsyncClient,
) -> None:
    h, _ = await _register(api_client, "bulktx@example.com")
    bank = (
        await api_client.post(
            "/api/v1/accounts",
            headers=h,
            json={
                "name": "Checking",
                "account_type": "asset",
                "subtype": "bank",
                "currency": "INR",
                "opening_balance": "10000.00",
            },
        )
    ).json()
    exp = (
        await api_client.post(
            "/api/v1/accounts",
            headers=h,
            json={
                "name": "Food",
                "account_type": "expense",
                "subtype": "general",
                "currency": "INR",
            },
        )
    ).json()

    tx_ids: list[str] = []
    for i in range(3):
        tx = (
            await api_client.post(
                "/api/v1/transactions",
                headers=h,
                json={
                    "tx_type": "expense",
                    "amount": f"{100 * (i + 1)}.00",
                    "currency": "INR",
                    "source_account_id": bank["id"],
                    "destination_account_id": exp["id"],
                    "description": f"Meal {i}",
                },
            )
        ).json()
        tx_ids.append(tx["id"])

    # Preview via select_all_matching
    prev = (
        await api_client.post(
            "/api/v1/bulk/preview",
            headers=h,
            json={
                "resource_type": "transactions",
                "action": "delete",
                "select_all_matching": True,
                "filters": {"tx_type": "expense"},
            },
        )
    ).json()
    assert prev["strategy"] == "reverse"
    assert prev["eligible_count"] == 3

    # Execute with idempotency key
    idem_headers = {**h, "Idempotency-Key": "bulk-rev-idem-1"}
    exec_res = (
        await api_client.post(
            "/api/v1/bulk/execute",
            headers=idem_headers,
            json={"resource_type": "transactions", "action": "reverse", "ids": tx_ids},
        )
    ).json()
    assert exec_res["succeeded_count"] == 3
    assert exec_res["skipped_count"] == 0

    # Duplicate retry returns exact cached result (no double reversal!)
    retry_res = (
        await api_client.post(
            "/api/v1/bulk/execute",
            headers=idem_headers,
            json={"resource_type": "transactions", "action": "reverse", "ids": tx_ids},
        )
    ).json()
    assert retry_res["job_id"] == exec_res["job_id"]
    assert retry_res["succeeded_count"] == 3

    # Second distinct execution skips already-reversed entries
    skip_res = (
        await api_client.post(
            "/api/v1/bulk/execute",
            headers=h,
            json={"resource_type": "transactions", "action": "reverse", "ids": tx_ids},
        )
    ).json()
    assert skip_res["succeeded_count"] == 0
    assert skip_res["skipped_count"] == 3

    # Trial balance must remain strictly balanced
    tb = (await api_client.get("/api/v1/ledger/trial-balance?currency=INR", headers=h)).json()
    assert tb["is_balanced"] is True
    assert Decimal(tb["total_debits"]) == Decimal(tb["total_credits"])


async def test_bulk_bills_skips_paid_and_restores_unpaid_from_trash(
    api_client: AsyncClient,
) -> None:
    h, _ = await _register(api_client, "bulkbill@example.com")
    today = date.today()
    bank = (
        await api_client.post(
            "/api/v1/accounts",
            headers=h,
            json={
                "name": "Bank",
                "account_type": "asset",
                "subtype": "bank",
                "currency": "INR",
                "opening_balance": "5000.00",
            },
        )
    ).json()
    exp = (
        await api_client.post(
            "/api/v1/accounts",
            headers=h,
            json={
                "name": "Utilities",
                "account_type": "expense",
                "subtype": "general",
                "currency": "INR",
            },
        )
    ).json()

    paid_bill = (
        await api_client.post(
            "/api/v1/bills",
            headers=h,
            json={
                "title": "Paid Internet",
                "category": "utility",
                "amount": "999.00",
                "currency": "INR",
                "due_date": str(today + timedelta(days=5)),
                "recurrence": "one_time",
            },
        )
    ).json()
    await api_client.post(
        f"/api/v1/bills/{paid_bill['id']}/pay",
        headers=h,
        json={"source_account_id": bank["id"], "expense_account_id": exp["id"]},
    )

    unpaid_bill = (
        await api_client.post(
            "/api/v1/bills",
            headers=h,
            json={
                "title": "Unpaid Water",
                "category": "utility",
                "amount": "300.00",
                "currency": "INR",
                "due_date": str(today + timedelta(days=10)),
                "recurrence": "monthly",
            },
        )
    ).json()

    res = (
        await api_client.post(
            "/api/v1/bulk/execute",
            headers=h,
            json={
                "resource_type": "bills",
                "action": "delete",
                "ids": [paid_bill["id"], unpaid_bill["id"]],
            },
        )
    ).json()
    assert res["succeeded_count"] == 1
    assert res["skipped_count"] == 1

    # Verify unpaid bill is in Trash and restore it
    trash = (await api_client.get("/api/v1/trash?resource_type=bills", headers=h)).json()
    assert trash["total_count"] == 1
    trash_id = trash["items"][0]["id"]

    restored = (
        await api_client.post(
            "/api/v1/trash/restore",
            headers=h,
            json={"trash_ids": [trash_id]},
        )
    ).json()
    assert restored["succeeded_count"] == 1

    bills_after = (await api_client.get("/api/v1/bills", headers=h)).json()["bills"]
    assert any(b["id"] == unpaid_bill["id"] for b in bills_after)


async def test_trash_isolation_permanent_delete_guard_and_empty(
    api_client: AsyncClient,
) -> None:
    ha, _ = await _register(api_client, "bulka@example.com")
    hb, _ = await _register(api_client, "bulkb@example.com")
    today = date.today()

    sub = (
        await api_client.post(
            "/api/v1/subscriptions",
            headers=ha,
            json={
                "provider": "CloudBox",
                "amount": "299.00",
                "currency": "INR",
                "billing_cycle": "monthly",
                "next_renewal_date": str(today + timedelta(days=20)),
            },
        )
    ).json()

    # Cross-user bulk delete attempt affects 0 records
    cross = (
        await api_client.post(
            "/api/v1/bulk/execute",
            headers=hb,
            json={"resource_type": "subscriptions", "action": "delete", "ids": [sub["id"]]},
        )
    ).json()
    assert cross["total_count"] == 0
    assert cross["succeeded_count"] == 0

    # Owner soft deletes -> Trash
    await api_client.post(
        "/api/v1/bulk/execute",
        headers=ha,
        json={"resource_type": "subscriptions", "action": "delete", "ids": [sub["id"]]},
    )
    trash_a = (await api_client.get("/api/v1/trash", headers=ha)).json()
    assert trash_a["total_count"] == 1
    assert (await api_client.get("/api/v1/trash", headers=hb)).json()["total_count"] == 0

    # Permanent delete without confirm_permanent rejected (422)
    t_id = trash_a["items"][0]["id"]
    bad_purge = await api_client.post(
        "/api/v1/trash/purge",
        headers=ha,
        json={"trash_ids": [t_id], "confirm_permanent": False},
    )
    assert bad_purge.status_code == 422

    # Empty Trash with confirm=true succeeds
    emptied = (await api_client.delete("/api/v1/trash/empty?confirm=true", headers=ha)).json()
    assert emptied["succeeded_count"] == 1
    assert (await api_client.get("/api/v1/trash", headers=ha)).json()["total_count"] == 0


async def test_bulk_archive_accounts_and_investment_child_restore(
    api_client: AsyncClient,
) -> None:
    h, _ = await _register(api_client, "bulkinv@example.com")
    acc = (
        await api_client.post(
            "/api/v1/accounts",
            headers=h,
            json={
                "name": "Temp Savings",
                "account_type": "asset",
                "subtype": "bank",
                "currency": "INR",
            },
        )
    ).json()
    arch = (
        await api_client.post(
            "/api/v1/bulk/execute",
            headers=h,
            json={"resource_type": "accounts", "action": "archive", "ids": [acc["id"]]},
        )
    ).json()
    assert arch["succeeded_count"] == 1
    active_list = (await api_client.get("/api/v1/accounts", headers=h)).json()["accounts"]
    assert all(a["id"] != acc["id"] for a in active_list)

    # Holding with child transaction -> soft delete -> restore preserves child
    hld = (
        await api_client.post(
            "/api/v1/investments/holdings",
            headers=h,
            json={
                "name": "Index Fund",
                "asset_class": "mutual_fund",
                "quantity": "10",
                "average_cost": "100",
                "current_price": "120",
                "valuation_source": "manual",
                "currency": "INR",
            },
        )
    ).json()
    await api_client.post(
        f"/api/v1/investments/holdings/{hld['id']}/transactions",
        headers=h,
        json={"action": "buy", "quantity": "5", "unit_price": "110"},
    )
    await api_client.post(
        "/api/v1/bulk/execute",
        headers=h,
        json={"resource_type": "investments", "action": "delete", "ids": [hld["id"]]},
    )
    trash = (await api_client.get("/api/v1/trash?resource_type=investments", headers=h)).json()
    assert trash["total_count"] == 1
    restored = (
        await api_client.post(
            "/api/v1/trash/restore",
            headers=h,
            json={"trash_ids": [trash["items"][0]["id"]]},
        )
    ).json()
    assert restored["succeeded_count"] == 1
    holdings = (await api_client.get("/api/v1/investments/holdings", headers=h)).json()["holdings"]
    assert len(holdings) == 1
    assert Decimal(holdings[0]["quantity"]) == Decimal("15.000000")
