"""Regression tests for P0/P1/P2 audit improvements."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.domains.agents.models import AIAgentExecution
from app.domains.agents.registry import get_agent_spec
from app.domains.agents.tools import execute_permissioned_tool
from app.domains.ai_gateway.adapters import ToolCall
from app.domains.auth.models import User
from app.domains.automation.models import AutomationApproval
from app.domains.automation.service import decide_approval
from app.domains.documents.pipeline import extract_csv_rows


async def _setup_user(client: AsyncClient, email: str) -> tuple[dict[str, str], uuid.UUID]:
    res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword!123",
            "display_name": "Audit Test User",
            "base_currency": "INR",
        },
    )
    assert res.status_code == 201
    body = res.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, uuid.UUID(body["user"]["id"])


async def test_tax_fy25_26_sec87a_rebate_marginal_relief_and_cg(api_client: AsyncClient) -> None:
    # Case 1: New Regime <= 12L taxable (gross 12.75L - 75k std ded = 12L) -> ₹0 tax
    h1, _ = await _setup_user(api_client, "tax87a@example.com")
    await api_client.post(
        "/api/v1/tax/records",
        headers=h1,
        json={
            "financial_year": "FY2025-26",
            "record_type": "income_salary",
            "title": "Salary",
            "amount": "1275000.00",
            "currency": "INR",
        },
    )
    s1 = (await api_client.get("/api/v1/tax/summary?financial_year=FY2025-26", headers=h1)).json()
    assert s1["rule_version"] == "IN-FY2025-26-v2"
    assert s1["new_regime_taxable_income"] == "1200000.0000"
    assert s1["new_regime_tax"] == "0.0000"

    # Case 2: Old Regime <= 5L taxable (gross 5.50L - 50k std ded = 5L) -> ₹0 tax
    h2, _ = await _setup_user(api_client, "taxold@example.com")
    await api_client.post(
        "/api/v1/tax/records",
        headers=h2,
        json={
            "financial_year": "FY2025-26",
            "record_type": "income_salary",
            "title": "Salary",
            "amount": "550000.00",
            "currency": "INR",
        },
    )
    s2 = (await api_client.get("/api/v1/tax/summary?financial_year=FY2025-26", headers=h2)).json()
    assert s2["old_regime_taxable_income"] == "500000.0000"
    assert s2["old_regime_tax"] == "0.0000"

    # Case 3: New Regime marginal relief + STCG (20%) + LTCG (12.5% above 1.25L)
    # Gross 12.85L -> taxable 12.10L -> slab tax capped at 10,000 (excess over 12L)
    # STCG 100,000 -> 20,000
    # LTCG 225,000 -> (225,000 - 125,000) * 12.5% = 12,500
    # Before cess = 42,500 -> with 4% cess = 44,200.0000
    h3, _ = await _setup_user(api_client, "taxcg@example.com")
    for r in [
        {"record_type": "income_salary", "title": "Salary", "amount": "1285000.00"},
        {"record_type": "capital_gain_stcg", "title": "Short term equity", "amount": "100000.00"},
        {"record_type": "capital_gain_ltcg", "title": "Long term equity", "amount": "225000.00"},
    ]:
        await api_client.post(
            "/api/v1/tax/records",
            headers=h3,
            json={"financial_year": "FY2025-26", "currency": "INR", **r},
        )
    s3 = (await api_client.get("/api/v1/tax/summary?financial_year=FY2025-26", headers=h3)).json()
    assert s3["new_regime_tax"] == "44200.0000"


async def test_ai_record_transaction_requires_human_approval(
    api_client: AsyncClient, db_session: AsyncSession
) -> None:
    headers, user_id = await _setup_user(api_client, "aigate@example.com")
    user = (await db_session.execute(select(User).where(User.id == user_id))).scalar_one()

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
    exp = (
        await api_client.post(
            "/api/v1/accounts",
            headers=headers,
            json={
                "name": "Dining",
                "account_type": "expense",
                "subtype": "general",
                "currency": "INR",
            },
        )
    ).json()
    conv = (
        await api_client.post(
            "/api/v1/agents/conversations",
            headers=headers,
            json={"title": "Approval Gate Test"},
        )
    ).json()
    execution = AIAgentExecution(
        user_id=user.id,
        conversation_id=uuid.UUID(conv["id"]),
        selected_agent="transaction_agent",
        status="running",
        step_count=0,
    )
    db_session.add(execution)
    await db_session.flush()

    tx_agent = get_agent_spec("transaction_agent")
    assert tx_agent is not None
    tc_rec = await execute_permissioned_tool(
        db_session,
        user=user,
        agent_spec=tx_agent,
        execution_id=execution.id,
        tool_call=ToolCall(
            id="tx-1",
            name="record_transaction",
            arguments={
                "tx_type": "expense",
                "amount": "500.00",
                "currency": "INR",
                "source_account_id": bank["id"],
                "destination_account_id": exp["id"],
                "description": "Dinner",
                "merchant": "Swiggy",
            },
        ),
    )
    await db_session.commit()
    assert tc_rec.status == "ok"
    assert tc_rec.result_json["recorded"] is False
    assert tc_rec.result_json["requires_approval"] is True

    # Verify nothing posted yet
    txs_before = (await api_client.get("/api/v1/transactions", headers=headers)).json()["items"]
    assert len(txs_before) == 0

    # Approve via automation service -> posts transaction
    approval_id = uuid.UUID(tc_rec.result_json["approval_id"])
    approval = (
        await db_session.execute(
            select(AutomationApproval).where(AutomationApproval.id == approval_id)
        )
    ).scalar_one()
    assert approval.action_type == "ai_record_transaction"
    decided = await decide_approval(
        db_session, user=user, approval_id=approval_id, decision="approved"
    )
    assert decided.status == "approved"

    txs_after = (await api_client.get("/api/v1/transactions", headers=headers)).json()["items"]
    assert len(txs_after) == 1
    assert txs_after[0]["amount"] == "500.0000"


async def test_cron_tick_secret_guard(
    api_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    get_settings.cache_clear()
    monkeypatch.setenv("CRON_SECRET", "")
    res_unconfigured = await api_client.post("/api/v1/internal/cron/tick")
    assert res_unconfigured.status_code == 503

    monkeypatch.setenv("CRON_SECRET", "super-secret-cron-token")
    get_settings.cache_clear()
    try:
        res_unauth = await api_client.post(
            "/api/v1/internal/cron/tick", headers={"X-Cron-Secret": "wrong"}
        )
        assert res_unauth.status_code == 401

        res_ok = await api_client.post(
            "/api/v1/internal/cron/tick", headers={"X-Cron-Secret": "super-secret-cron-token"}
        )
        assert res_ok.status_code == 200
        assert res_ok.json()["status"] == "ok"
    finally:
        get_settings.cache_clear()


def test_indian_bank_csv_and_upi_merchant_parser() -> None:
    csv_bytes = (
        b"Txn Date,Narration,Withdrawal Amt.,Deposit Amt.\n"
        b"15/12/2026,UPI/DR/123456789/ZOMATO/OKAXIS,450.50,\n"
        b"16/12/2026,UPI/CR/987654321/ACMECORP/HDFC,,5000.00\n"
    )
    rows = extract_csv_rows(csv_bytes, "INR")
    assert len(rows) == 2
    assert rows[0].merchant == "ZOMATO"
    assert rows[0].amount == Decimal("450.50")
    assert rows[0].tx_type == "expense"
    assert rows[1].merchant == "ACMECORP"
    assert rows[1].amount == Decimal("5000.00")
    assert rows[1].tx_type == "income"


async def test_analytics_insights_runway_recurring_and_anomaly(api_client: AsyncClient) -> None:
    headers, _ = await _setup_user(api_client, "insights@example.com")
    bank = (
        await api_client.post(
            "/api/v1/accounts",
            headers=headers,
            json={
                "name": "Checking",
                "account_type": "asset",
                "subtype": "bank",
                "currency": "INR",
                "opening_balance": "50000.00",
            },
        )
    ).json()
    dining = (
        await api_client.post(
            "/api/v1/accounts",
            headers=headers,
            json={
                "name": "Dining",
                "account_type": "expense",
                "subtype": "general",
                "currency": "INR",
            },
        )
    ).json()

    now = datetime.now(UTC)
    # Two monthly Netflix charges (~30d apart) -> probable recurring
    # Dining spike: 1000 in prior 30d window, 2000 in current 30d window -> +100% anomaly
    txs = [
        ("Netflix", "649.00", now - timedelta(days=35)),
        ("Netflix", "649.00", now - timedelta(days=5)),
        ("Old Cafe", "1000.00", now - timedelta(days=40)),
        ("Big Dinner", "2000.00", now - timedelta(days=2)),
    ]
    for desc, amt, dt in txs:
        await api_client.post(
            "/api/v1/transactions",
            headers=headers,
            json={
                "tx_type": "expense",
                "amount": amt,
                "currency": "INR",
                "source_account_id": bank["id"],
                "destination_account_id": dining["id"],
                "description": desc,
                "merchant": desc,
                "occurred_at": dt.isoformat(),
            },
        )

    res = await api_client.get("/api/v1/analytics/insights?currency=INR", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert Decimal(body["current_liquid_balance"]) > Decimal("0")
    assert any(r["merchant"].lower() == "netflix" for r in body["probable_recurring"])
    assert any(a["category"] == "Dining" for a in body["spend_anomalies"])
