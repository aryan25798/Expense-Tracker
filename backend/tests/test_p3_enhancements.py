"""Integration tests for optional P3 enhancements: splits, receipts, CRUD, FX, quotes & FIRE."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from httpx import AsyncClient


async def _register(client: AsyncClient, email: str) -> tuple[dict[str, str], uuid.UUID]:
    res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword!123",
            "display_name": "P3 Test User",
            "base_currency": "INR",
        },
    )
    assert res.status_code == 201
    body = res.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, uuid.UUID(body["user"]["id"])


async def test_split_transaction_balanced_and_rejects_mismatch(api_client: AsyncClient) -> None:
    headers, _ = await _register(api_client, "split@example.com")
    bank = (
        await api_client.post(
            "/api/v1/accounts",
            headers=headers,
            json={
                "name": "HDFC Savings",
                "account_type": "asset",
                "subtype": "bank",
                "currency": "INR",
                "opening_balance": "10000.00",
            },
        )
    ).json()
    groceries = (
        await api_client.post(
            "/api/v1/accounts",
            headers=headers,
            json={
                "name": "Groceries",
                "account_type": "expense",
                "subtype": "general",
                "currency": "INR",
            },
        )
    ).json()
    household = (
        await api_client.post(
            "/api/v1/accounts",
            headers=headers,
            json={
                "name": "Household",
                "account_type": "expense",
                "subtype": "general",
                "currency": "INR",
            },
        )
    ).json()

    # Mismatched sum -> 422
    bad = await api_client.post(
        "/api/v1/transactions",
        headers=headers,
        json={
            "tx_type": "expense",
            "amount": "1000.00",
            "currency": "INR",
            "source_account_id": bank["id"],
            "splits": [
                {"destination_account_id": groceries["id"], "amount": "600.00"},
                {"destination_account_id": household["id"], "amount": "300.00"},
            ],
            "description": "Bad split",
        },
    )
    assert bad.status_code == 422

    # Valid balanced split -> 201 with 3 postings
    ok = await api_client.post(
        "/api/v1/transactions",
        headers=headers,
        json={
            "tx_type": "expense",
            "amount": "1000.00",
            "currency": "INR",
            "source_account_id": bank["id"],
            "splits": [
                {"destination_account_id": groceries["id"], "amount": "650.00"},
                {"destination_account_id": household["id"], "amount": "350.00"},
            ],
            "description": "Supermarket run",
        },
    )
    assert ok.status_code == 201
    postings = ok.json()["postings"]
    assert len(postings) == 3
    debits = sum(
        (Decimal(p["amount"]) for p in postings if p["direction"] == "debit"), Decimal("0")
    )
    credits = sum(
        (Decimal(p["amount"]) for p in postings if p["direction"] == "credit"), Decimal("0")
    )
    assert debits == credits == Decimal("1000.0000")


async def test_transaction_receipt_attach_list_and_isolation(api_client: AsyncClient) -> None:
    ha, _ = await _register(api_client, "rcpta@example.com")
    hb, _ = await _register(api_client, "rcptb@example.com")

    bank = (
        await api_client.post(
            "/api/v1/accounts",
            headers=ha,
            json={
                "name": "Bank A",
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
            headers=ha,
            json={
                "name": "Travel",
                "account_type": "expense",
                "subtype": "general",
                "currency": "INR",
            },
        )
    ).json()
    tx = (
        await api_client.post(
            "/api/v1/transactions",
            headers=ha,
            json={
                "tx_type": "expense",
                "amount": "250.00",
                "currency": "INR",
                "source_account_id": bank["id"],
                "destination_account_id": exp["id"],
                "description": "Cab ride",
            },
        )
    ).json()

    # Valid minimal PNG signature
    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    up = await api_client.post(
        f"/api/v1/transactions/{tx['id']}/receipt",
        headers=ha,
        files={"file": ("cab.png", png_bytes, "image/png")},
    )
    assert up.status_code == 201
    doc_id = up.json()["id"]

    # Owner lists receipt
    listing = await api_client.get(f"/api/v1/transactions/{tx['id']}/receipts", headers=ha)
    assert listing.status_code == 200
    assert len(listing.json()) == 1
    assert listing.json()[0]["id"] == doc_id

    # Other user cannot list receipts
    cross = await api_client.get(f"/api/v1/transactions/{tx['id']}/receipts", headers=hb)
    assert cross.status_code == 404


async def test_module_crud_edit_and_delete(api_client: AsyncClient) -> None:
    h, _ = await _register(api_client, "crud@example.com")
    today = date.today()

    # Account rename
    acc = (
        await api_client.post(
            "/api/v1/accounts",
            headers=h,
            json={
                "name": "Old Name",
                "account_type": "asset",
                "subtype": "bank",
                "currency": "INR",
            },
        )
    ).json()
    patched = await api_client.patch(
        f"/api/v1/accounts/{acc['id']}", headers=h, json={"name": "Renamed Bank"}
    )
    assert patched.status_code == 200
    assert patched.json()["name"] == "Renamed Bank"

    # Credit card PATCH
    card = (
        await api_client.post(
            "/api/v1/credit-cards",
            headers=h,
            json={
                "issuer": "ICICI",
                "card_name": "Amazon Pay",
                "last4": "1111",
                "credit_limit": "50000.00",
                "currency": "INR",
                "billing_day": 15,
                "due_day": 5,
            },
        )
    ).json()
    cc_patch = await api_client.patch(
        f"/api/v1/credit-cards/{card['id']}", headers=h, json={"credit_limit": "75000.00"}
    )
    assert cc_patch.status_code == 200
    assert cc_patch.json()["credit_limit"] == "75000.0000"

    # Subscription DELETE
    sub = (
        await api_client.post(
            "/api/v1/subscriptions",
            headers=h,
            json={
                "provider": "TempSub",
                "amount": "199.00",
                "currency": "INR",
                "billing_cycle": "monthly",
                "next_renewal_date": str(today + timedelta(days=15)),
            },
        )
    ).json()
    assert (
        await api_client.delete(f"/api/v1/subscriptions/{sub['id']}", headers=h)
    ).status_code == 204

    # Budget DELETE
    bud = (
        await api_client.post(
            "/api/v1/budgets",
            headers=h,
            json={
                "name": "Temp Budget",
                "amount_limit": "5000.00",
                "currency": "INR",
                "period": "monthly",
                "start_date": str(today),
                "end_date": str(today + timedelta(days=30)),
            },
        )
    ).json()
    assert (await api_client.delete(f"/api/v1/budgets/{bud['id']}", headers=h)).status_code == 204

    # Unpaid Bill DELETE
    bill = (
        await api_client.post(
            "/api/v1/bills",
            headers=h,
            json={
                "title": "Water Bill",
                "category": "utility",
                "amount": "400.00",
                "currency": "INR",
                "due_date": str(today + timedelta(days=10)),
                "recurrence": "monthly",
            },
        )
    ).json()
    assert (await api_client.delete(f"/api/v1/bills/{bill['id']}", headers=h)).status_code == 204

    # Tax record DELETE
    tax = (
        await api_client.post(
            "/api/v1/tax/records",
            headers=h,
            json={
                "financial_year": "FY2025-26",
                "record_type": "deduction_80c",
                "title": "Temp PPF",
                "amount": "10000.00",
                "currency": "INR",
            },
        )
    ).json()
    assert (
        await api_client.delete(f"/api/v1/tax/records/{tax['id']}", headers=h)
    ).status_code == 204

    # Policy DELETE
    pol = (
        await api_client.post(
            "/api/v1/insurance/policies",
            headers=h,
            json={
                "insurer": "LIC",
                "policy_name": "Temp Term",
                "policy_number_masked": "XXXX-9999",
                "policy_type": "health",
                "sum_assured": "5000000.00",
                "premium_amount": "12000.00",
                "premium_frequency": "annual",
                "start_date": str(today),
                "renewal_date": str(today + timedelta(days=365)),
                "currency": "INR",
            },
        )
    ).json()
    assert (
        await api_client.delete(f"/api/v1/insurance/policies/{pol['id']}", headers=h)
    ).status_code == 204

    # Holding DELETE + missing symbol refresh 422
    hld = (
        await api_client.post(
            "/api/v1/investments/holdings",
            headers=h,
            json={
                "name": "No Symbol Fund",
                "asset_class": "mutual_fund",
                "quantity": "10",
                "average_cost": "100",
                "current_price": "100",
                "valuation_source": "manual",
                "currency": "INR",
            },
        )
    ).json()
    assert (
        await api_client.post(
            f"/api/v1/investments/holdings/{hld['id']}/refresh-price", headers=h
        )
    ).status_code == 422
    assert (
        await api_client.delete(f"/api/v1/investments/holdings/{hld['id']}", headers=h)
    ).status_code == 204


async def test_market_fx_and_fire_simulator(
    api_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    h, _ = await _register(api_client, "fxsim@example.com")

    fx = await api_client.get("/api/v1/market/fx?base=INR", headers=h)
    assert fx.status_code == 200
    body = fx.json()
    assert body["base"] == "INR"
    assert "USD" in body["rates"]

    sim = await api_client.post(
        "/api/v1/analytics/simulate",
        headers=h,
        json={
            "current_net_worth": "1000000",
            "monthly_contribution": "50000",
            "annual_return_pct": "12",
            "inflation_pct": "6",
            "years": 20,
            "monthly_expenses_today": "40000",
        },
    )
    assert sim.status_code == 200
    s_body: dict[str, Any] = sim.json()
    assert len(s_body["points"]) == 20
    assert Decimal(s_body["final_nominal_corpus"]) > Decimal(s_body["total_contributed"])
    assert Decimal(s_body["final_real_corpus"]) < Decimal(s_body["final_nominal_corpus"])
    assert s_body["projected_fire_year"] is not None
