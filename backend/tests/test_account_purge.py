"""Comprehensive tests for complete account data purge, isolation, tombstones, and orphan checks."""

from __future__ import annotations

import uuid

from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import Base
from app.domains.agents.models import AIConversation, AIMemory, AIMessage
from app.domains.auth.models import User
from app.domains.documents.models import DocumentRecord
from app.domains.purge.models import AccountPurgeJob, AccountPurgeTombstone
from app.domains.purge.schemas import REQUIRED_PURGE_PHRASE
from app.domains.purge.service import ALL_USER_OWNED_TABLES


async def _register(
    client: AsyncClient, email: str, password: str = "StrongPassword!123"
) -> tuple[dict[str, str], uuid.UUID]:
    res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": password,
            "display_name": email.split("@")[0],
            "base_currency": "INR",
        },
    )
    assert res.status_code == 201
    body = res.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, uuid.UUID(body["user"]["id"])


async def test_purge_guards_and_complete_populated_account_isolation(
    api_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    headers_a, user_a_id = await _register(api_client, "purge-a@example.com")
    headers_b, user_b_id = await _register(api_client, "purge-b@example.com")

    # Populate User A across financial, AI, document, and notification data
    bank_a = (
        await api_client.post(
            "/api/v1/accounts",
            headers=headers_a,
            json={
                "name": "HDFC A",
                "account_type": "asset",
                "subtype": "bank",
                "currency": "INR",
                "opening_balance": "50000.00",
            },
        )
    ).json()
    exp_a = (
        await api_client.post(
            "/api/v1/accounts",
            headers=headers_a,
            json={
                "name": "Dining A",
                "account_type": "expense",
                "subtype": "general",
                "currency": "INR",
            },
        )
    ).json()
    await api_client.post(
        "/api/v1/transactions",
        headers=headers_a,
        json={
            "tx_type": "expense",
            "amount": "1200.00",
            "currency": "INR",
            "source_account_id": bank_a["id"],
            "destination_account_id": exp_a["id"],
            "description": "Dinner A",
        },
    )
    conv_a = AIConversation(user_id=user_a_id, title="Private chat A")
    db_session.add(conv_a)
    await db_session.flush()
    db_session.add(
        AIMessage(
            user_id=user_a_id, conversation_id=conv_a.id, role="user", content="Secret A"
        )
    )
    db_session.add(
        AIMemory(user_id=user_a_id, category="goal", key="goal_a", content="Retire early")
    )
    db_session.add(
        DocumentRecord(
            user_id=user_a_id,
            filename="stmt-a.csv",
            file_format="csv",
            content_type="text/csv",
            sha256_hash="a" * 64,
            size_bytes=128,
            storage_key=f"users/{user_a_id}/documents/{'a' * 64}.csv",
            status="uploaded",
        )
    )
    await db_session.commit()

    # Populate User B (must remain 100% untouched)
    await api_client.post(
        "/api/v1/accounts",
        headers=headers_b,
        json={
            "name": "ICICI B",
            "account_type": "asset",
            "subtype": "bank",
            "currency": "INR",
            "opening_balance": "90000.00",
        },
    )

    # 1. Preview returns live counts
    preview = await api_client.get("/api/v1/account/purge/preview", headers=headers_a)
    assert preview.status_code == 200
    assert preview.json()["total_records"] > 0
    assert preview.json()["storage_object_count"] == 1

    # 2. Wrong confirmation phrase -> 422
    bad_phrase = await api_client.post(
        "/api/v1/account/purge",
        headers=headers_a,
        json={"password": "StrongPassword!123", "confirmation_phrase": "DELETE"},
    )
    assert bad_phrase.status_code == 422

    # 3. Wrong password -> 401
    bad_pw = await api_client.post(
        "/api/v1/account/purge",
        headers=headers_a,
        json={"password": "WrongPassword!", "confirmation_phrase": REQUIRED_PURGE_PHRASE},
    )
    assert bad_pw.status_code == 401

    # 4. Valid purge executes end-to-end and verifies 0 remaining rows across all 40 tables
    purged = await api_client.post(
        "/api/v1/account/purge",
        headers=headers_a,
        json={
            "password": "StrongPassword!123",
            "confirmation_phrase": REQUIRED_PURGE_PHRASE,
            "idempotency_key": "idem-purge-a",
        },
    )
    assert purged.status_code == 200
    job_body = purged.json()
    assert job_body["status"] == "completed"
    assert job_body["verification_passed"] is True

    # Verify User A row is gone & tombstone + compliance job survive
    assert (
        await db_session.execute(select(User).where(User.id == user_a_id))
    ).scalar_one_or_none() is None
    assert (
        await db_session.execute(
            select(AccountPurgeTombstone).where(AccountPurgeTombstone.user_id == user_a_id)
        )
    ).scalar_one_or_none() is not None
    assert (
        await db_session.execute(
            select(AccountPurgeJob).where(AccountPurgeJob.id == uuid.UUID(job_body["job_id"]))
        )
    ).scalar_one_or_none() is not None

    # Verify ZERO orphaned rows for User A across all 40 user-owned tables
    for tbl in ALL_USER_OWNED_TABLES:
        table = Base.metadata.tables[tbl]
        rem = int(
            (
                await db_session.execute(
                    select(func.count()).select_from(table).where(table.c.user_id == user_a_id)
                )
            ).scalar_one()
            or 0
        )
        assert rem == 0, f"Orphaned rows left in {tbl}: {rem}"

    # Verify User A's old JWT is rejected post-purge
    after_auth = await api_client.get("/api/v1/accounts", headers=headers_a)
    assert after_auth.status_code == 401

    # Verify User B's account is 100% intact
    acc_b = await api_client.get("/api/v1/accounts", headers=headers_b)
    assert acc_b.status_code == 200
    assert any(a["name"] == "ICICI B" for a in acc_b.json()["accounts"])
    assert (
        await db_session.execute(select(User).where(User.id == user_b_id))
    ).scalar_one_or_none() is not None


async def test_unhandled_500_preserves_cors_for_allowed_origin_only() -> None:
    from fastapi import FastAPI
    from httpx import ASGITransport
    from httpx import AsyncClient as HttpxClient

    from app.core.config import get_settings
    from app.core.errors import register_error_handlers

    test_app = FastAPI()
    register_error_handlers(test_app)

    @test_app.get("/boom")
    async def boom() -> None:
        raise RuntimeError("simulated crash")

    allowed_origin = get_settings().cors_origins[0]
    transport = ASGITransport(app=test_app, raise_app_exceptions=False)
    async with HttpxClient(transport=transport, base_url="http://test") as client:
        res_allowed = await client.get("/boom", headers={"Origin": allowed_origin})
        assert res_allowed.status_code == 500
        assert res_allowed.headers.get("access-control-allow-origin") == allowed_origin
        assert res_allowed.headers.get("access-control-allow-credentials") == "true"

        res_unlisted = await client.get("/boom", headers={"Origin": "https://evil.example"})
        assert res_unlisted.status_code == 500
        assert "access-control-allow-origin" not in res_unlisted.headers
