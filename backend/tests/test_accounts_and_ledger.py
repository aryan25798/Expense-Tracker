"""Integration tests for accounts, opening balances, trial balance, and tenant isolation."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError, ValidationError
from app.domains.ledger.models import PostingDirection
from app.domains.ledger.schemas import PostingInput
from app.domains.ledger.service import post_journal_entry


async def _register(client: AsyncClient, email: str) -> tuple[str, uuid.UUID]:
    res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword!123",
            "display_name": email.split("@")[0],
            "base_currency": "INR",
        },
    )
    assert res.status_code == 201
    body = res.json()
    return str(body["access_token"]), uuid.UUID(body["user"]["id"])


async def test_accounts_opening_balances_and_trial_balance(api_client: AsyncClient) -> None:
    token, _ = await _register(api_client, "alice@example.com")
    headers = {"Authorization": f"Bearer {token}"}

    bank = await api_client.post(
        "/api/v1/accounts",
        headers=headers,
        json={
            "name": "HDFC Savings",
            "account_type": "asset",
            "subtype": "bank",
            "currency": "INR",
            "opening_balance": "50000.00",
        },
    )
    assert bank.status_code == 201
    assert bank.json()["balance"] == "50000.0000"

    card = await api_client.post(
        "/api/v1/accounts",
        headers=headers,
        json={
            "name": "ICICI Credit Card",
            "account_type": "liability",
            "subtype": "credit_card",
            "currency": "INR",
            "opening_balance": "12000.00",
        },
    )
    assert card.status_code == 201
    assert card.json()["balance"] == "12000.0000"

    listing = await api_client.get("/api/v1/accounts", headers=headers)
    assert listing.status_code == 200
    summary = listing.json()["summaries"][0]
    assert summary["currency"] == "INR"
    assert summary["total_assets"] == "50000.0000"
    assert summary["total_liabilities"] == "12000.0000"
    assert summary["net_worth"] == "38000.0000"

    tb = await api_client.get("/api/v1/ledger/trial-balance", headers=headers)
    assert tb.status_code == 200
    tb_body = tb.json()
    assert tb_body["is_balanced"] is True
    assert tb_body["total_debits"] == "62000.0000"
    assert tb_body["total_credits"] == "62000.0000"


async def test_unbalanced_journal_entry_rejected(
    api_client: AsyncClient, db_session: AsyncSession
) -> None:
    token, user_id = await _register(api_client, "ledger@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    acc_res = await api_client.post(
        "/api/v1/accounts",
        headers=headers,
        json={"name": "Cash", "account_type": "asset", "subtype": "cash", "currency": "INR"},
    )
    cash_id = uuid.UUID(acc_res.json()["id"])

    accounts = (await api_client.get("/api/v1/accounts", headers=headers)).json()["accounts"]
    expense_id = uuid.UUID(next(a["id"] for a in accounts if a["account_type"] == "expense"))

    with pytest.raises(ValidationError, match="unbalanced"):
        await post_journal_entry(
            db_session,
            user_id=user_id,
            memo="Bad entry",
            posted_at=datetime.now(UTC),
            postings=[
                PostingInput(
                    account_id=expense_id,
                    direction=PostingDirection.DEBIT,
                    amount=Decimal("100.00"),
                    currency="INR",
                ),
                PostingInput(
                    account_id=cash_id,
                    direction=PostingDirection.CREDIT,
                    amount=Decimal("99.99"),
                    currency="INR",
                ),
            ],
        )


async def test_tenant_isolation_enforced(
    api_client: AsyncClient, db_session: AsyncSession
) -> None:
    token_a, _ = await _register(api_client, "usera@example.com")
    token_b, user_b_id = await _register(api_client, "userb@example.com")

    acc_a = await api_client.post(
        "/api/v1/accounts",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"name": "User A Bank", "account_type": "asset", "subtype": "bank", "currency": "INR"},
    )
    acc_a_id = uuid.UUID(acc_a.json()["id"])

    # User B cannot read or patch User A's account.
    get_res = await api_client.get(
        f"/api/v1/accounts/{acc_a_id}",
        headers={"Authorization": f"Bearer {token_b}"},
    )
    assert get_res.status_code == 404

    patch_res = await api_client.patch(
        f"/api/v1/accounts/{acc_a_id}",
        headers={"Authorization": f"Bearer {token_b}"},
        json={"name": "Hijacked"},
    )
    assert patch_res.status_code == 404

    # User B cannot post a journal entry referencing User A's account.
    b_accounts = (
        await api_client.get("/api/v1/accounts", headers={"Authorization": f"Bearer {token_b}"})
    ).json()["accounts"]
    b_exp_id = uuid.UUID(next(a["id"] for a in b_accounts if a["account_type"] == "expense"))

    with pytest.raises(NotFoundError):
        await post_journal_entry(
            db_session,
            user_id=user_b_id,
            memo="Cross-tenant attack",
            posted_at=datetime.now(UTC),
            postings=[
                PostingInput(
                    account_id=b_exp_id,
                    direction=PostingDirection.DEBIT,
                    amount=Decimal("50.00"),
                    currency="INR",
                ),
                PostingInput(
                    account_id=acc_a_id,
                    direction=PostingDirection.CREDIT,
                    amount=Decimal("50.00"),
                    currency="INR",
                ),
            ],
        )
