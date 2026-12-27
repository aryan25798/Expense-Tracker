"""Integration tests for Phase 3: investments, loans, net worth, tax, and insurance."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

from httpx import AsyncClient


async def _setup_user(client: AsyncClient, email: str) -> tuple[dict[str, str], dict[str, str]]:
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword!123", "display_name": "Wealth User"},
    )
    assert reg.status_code == 201
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
    bank = await client.post(
        "/api/v1/accounts",
        headers=headers,
        json={
            "name": "Wealth Bank",
            "account_type": "asset",
            "subtype": "bank",
            "currency": "INR",
            "opening_balance": "200000.00",
        },
    )
    all_acc = (await client.get("/api/v1/accounts", headers=headers)).json()["accounts"]
    ids = {
        "bank": bank.json()["id"],
        "expense": next(a["id"] for a in all_acc if a["account_type"] == "expense"),
    }
    return headers, ids


async def test_investments_cost_basis_gains_and_allocation(api_client: AsyncClient) -> None:
    headers, _ = await _setup_user(api_client, "inv@example.com")

    h1 = (
        await api_client.post(
            "/api/v1/investments/holdings",
            headers=headers,
            json={
                "name": "Nifty 50 Index Fund",
                "symbol": "NIFTY50",
                "asset_class": "mutual_fund",
                "quantity": "10",
                "average_cost": "100.00",
                "current_price": "100.00",
                "valuation_source": "manual",
                "currency": "INR",
            },
        )
    ).json()

    # Buy 10 more @ 120 -> avg cost becomes (1000 + 1200) / 20 = 110.0000
    after_buy = (
        await api_client.post(
            f"/api/v1/investments/holdings/{h1['id']}/transactions",
            headers=headers,
            json={"action": "buy", "quantity": "10", "unit_price": "120.00"},
        )
    ).json()
    assert after_buy["quantity"] == "20.000000"
    assert after_buy["average_cost"] == "110.0000"

    # Sell 5 @ 150 -> realized gain = (150 - 110) * 5 = 200.0000, remaining qty = 15
    after_sell = (
        await api_client.post(
            f"/api/v1/investments/holdings/{h1['id']}/transactions",
            headers=headers,
            json={"action": "sell", "quantity": "5", "unit_price": "150.00"},
        )
    ).json()
    assert after_sell["quantity"] == "15.000000"
    assert after_sell["realized_gain"] == "200.0000"

    # Oversell rejected
    oversell = await api_client.post(
        f"/api/v1/investments/holdings/{h1['id']}/transactions",
        headers=headers,
        json={"action": "sell", "quantity": "50", "unit_price": "150.00"},
    )
    assert oversell.status_code == 422

    # Market valuation update
    val = (
        await api_client.post(
            f"/api/v1/investments/holdings/{h1['id']}/transactions",
            headers=headers,
            json={
                "action": "valuation_update",
                "unit_price": "140.00",
                "valuation_source": "verified_market",
            },
        )
    ).json()
    assert val["valuation_source"] == "verified_market"
    assert val["current_value"] == "2100.0000"

    portfolio = (await api_client.get("/api/v1/investments/holdings", headers=headers)).json()
    assert portfolio["total_current_value"] == "2100.0000"
    assert portfolio["allocation"][0]["percentage"] == "100.00"


async def test_loans_schedule_repayment_and_net_worth(api_client: AsyncClient) -> None:
    headers, ids = await _setup_user(api_client, "loan@example.com")

    loan = (
        await api_client.post(
            "/api/v1/loans",
            headers=headers,
            json={
                "lender": "SBI",
                "loan_name": "Car Loan",
                "loan_type": "vehicle",
                "principal_amount": "120000.00",
                "annual_interest_rate": "12.0",
                "tenure_months": 12,
                "currency": "INR",
                "start_date": "2026-01-01",
            },
        )
    ).json()
    assert loan["status"] == "active"
    loan_id = loan["id"]

    sched = (await api_client.get(f"/api/v1/loans/{loan_id}/schedule", headers=headers)).json()
    assert len(sched["schedule"]) == 12
    assert sched["schedule"][-1]["closing_balance"] == "0.0000"

    # Record prepayment of 20,000 principal + 500 interest via balanced ledger entry.
    repay = await api_client.post(
        f"/api/v1/loans/{loan_id}/repayments",
        headers=headers,
        json={
            "payment_date": "2026-02-01",
            "principal_component": "20000.00",
            "interest_component": "500.00",
            "is_prepayment": True,
            "source_account_id": ids["bank"],
            "interest_expense_account_id": ids["expense"],
        },
    )
    assert repay.status_code == 201
    assert repay.json()["remaining_outstanding"] == "100000.0000"

    tb = (await api_client.get("/api/v1/ledger/trial-balance", headers=headers)).json()
    assert tb["is_balanced"] is True

    # Add standalone investment holding of 50,000 -> verify net worth
    await api_client.post(
        "/api/v1/investments/holdings",
        headers=headers,
        json={
            "name": "Gold ETF",
            "asset_class": "gold",
            "quantity": "10",
            "average_cost": "4500.00",
            "current_price": "5000.00",
            "currency": "INR",
        },
    )
    # Bank = 200,000 - 20,500 = 179,500; Investment = 50,000; Loan = 100,000 -> NW = 129,500
    nw = (await api_client.get("/api/v1/net-worth/current", headers=headers)).json()
    assert nw["ledger_assets"] == "179500.0000"
    assert nw["investment_value"] == "50000.0000"
    assert nw["total_liabilities"] == "100000.0000"
    assert nw["net_worth"] == "129500.0000"

    snap = await api_client.post("/api/v1/net-worth/snapshots", headers=headers)
    assert snap.status_code == 201
    snaps = (await api_client.get("/api/v1/net-worth/snapshots", headers=headers)).json()
    assert len(snaps) == 1
    assert snaps[0]["net_worth"] == "129500.0000"


async def test_indian_fy_tax_summary_and_caps(api_client: AsyncClient) -> None:
    headers, _ = await _setup_user(api_client, "tax@example.com")

    records = [
        {"record_type": "income_salary", "title": "Annual CTC", "amount": "1500000.00"},
        {"record_type": "deduction_80c", "title": "PPF + ELSS", "amount": "200000.00"},
        {"record_type": "deduction_80d", "title": "Health Insurance", "amount": "25000.00"},
        {"record_type": "deduction_nps", "title": "NPS 80CCD(1B)", "amount": "60000.00"},
        {"record_type": "tds", "title": "Employer TDS", "amount": "50000.00"},
    ]
    for r in records:
        res = await api_client.post(
            "/api/v1/tax/records",
            headers=headers,
            json={"financial_year": "FY2025-26", "currency": "INR", **r},
        )
        assert res.status_code == 201

    summary = (
        await api_client.get("/api/v1/tax/summary?financial_year=FY2025-26", headers=headers)
    ).json()
    assert summary["rule_version"] == "IN-FY2025-26-v2"
    # Verify statutory caps enforced
    assert summary["deduction_80c_claimed"] == "200000.0000"
    assert summary["deduction_80c_allowed"] == "150000.0000"
    assert summary["deduction_nps_allowed"] == "50000.0000"
    assert summary["recommended_regime"] in {"new", "old"}
    assert Decimal(summary["new_regime_tax"]) >= Decimal("0")


async def test_insurance_policies_and_renewal_alert(api_client: AsyncClient) -> None:
    headers, _ = await _setup_user(api_client, "ins@example.com")
    today = date.today()

    p1 = await api_client.post(
        "/api/v1/insurance/policies",
        headers=headers,
        json={
            "insurer": "HDFC Ergo",
            "policy_name": "Optima Secure",
            "policy_number_masked": "XXXX-1234",
            "policy_type": "health",
            "sum_assured": "1000000.00",
            "premium_amount": "2000.00",
            "premium_frequency": "monthly",
            "start_date": str(today - timedelta(days=330)),
            "renewal_date": str(today + timedelta(days=30)),
            "currency": "INR",
        },
    )
    assert p1.status_code == 201
    assert p1.json()["annualized_premium"] == "24000.0000"

    listing = (await api_client.get("/api/v1/insurance/policies", headers=headers)).json()
    assert listing["active_count"] == 1
    assert listing["total_sum_assured"] == "1000000.0000"
    assert listing["total_annual_premium"] == "24000.0000"
    assert listing["renewals_due_60d"] == 1
