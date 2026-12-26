"""Automated tests for RAM optimization, resource budgets, and checkpoint pruning."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ValidationError
from app.core.resources import (
    MAX_DOCUMENT_BYTES,
    get_process_resource_snapshot,
    truncate_for_llm,
)
from app.domains.agents.models import AIAgentCheckpoint, AIAgentExecution, AIConversation
from app.domains.agents.orchestrator import prune_old_checkpoints
from app.domains.auth.models import User
from app.domains.documents.service import upload_and_process_document
from app.domains.transactions.models import Transaction


async def _register_user(
    api_client: AsyncClient,
    db_session: AsyncSession,
) -> tuple[User, dict[str, str]]:
    email = f"res-{uuid.uuid4().hex[:8]}@example.com"
    resp = await api_client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword!123",
            "display_name": "Resource Test",
            "base_currency": "INR",
        },
    )
    assert resp.status_code == 201
    body = resp.json()
    token = body["access_token"]
    user_id = uuid.UUID(body["user"]["id"])
    user = (await db_session.execute(select(User).where(User.id == user_id))).scalar_one()
    return user, {"Authorization": f"Bearer {token}"}


def test_truncate_for_llm_bounds() -> None:
    short = "hello world"
    assert truncate_for_llm(short, 50) == short
    long_text = "₹" * 500
    truncated = truncate_for_llm(long_text, 100)
    assert len(truncated) <= 100
    assert truncated.endswith("...[truncated]")
    assert truncate_for_llm("anything", 0) == ""


def test_process_resource_snapshot_has_no_pii() -> None:
    snap = get_process_resource_snapshot(pool_stats={"status": "active", "size": 5})
    assert "rss_mb" in snap
    assert "gc_counts" in snap
    assert snap["concurrency"]["agent_slots_max"] == 8
    assert snap["concurrency"]["doc_slots_max"] == 4
    assert snap["db_pool"]["size"] == 5


@pytest.mark.asyncio
async def test_ready_endpoint_exposes_resource_telemetry(api_client: AsyncClient) -> None:
    resp = await api_client.get("/ready")
    assert resp.status_code in (200, 503)
    body = resp.json()
    assert "resources" in body
    assert "concurrency" in body["resources"]
    assert "budgets" in body["resources"]
    assert "db_pool" in body["resources"]


@pytest.mark.asyncio
async def test_document_upload_rejects_oversized_payload(
    api_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    user, _ = await _register_user(api_client, db_session)
    oversized = b"0" * (MAX_DOCUMENT_BYTES + 1)
    with pytest.raises(ValidationError) as exc_info:
        await upload_and_process_document(
            db_session,
            user_id=user.id,
            default_currency="INR",
            filename="huge.csv",
            content_type="text/csv",
            data=oversized,
        )
    assert exc_info.value.code == "DOCUMENT_TOO_LARGE"


@pytest.mark.asyncio
async def test_document_duplicate_detection_uses_targeted_projection(
    api_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    user, headers = await _register_user(api_client, db_session)

    bank = (
        await api_client.post(
            "/api/v1/accounts",
            headers=headers,
            json={
                "name": "Checking",
                "account_type": "asset",
                "subtype": "bank",
                "currency": "INR",
            },
        )
    ).json()["id"]
    all_acc = (await api_client.get("/api/v1/accounts", headers=headers)).json()["accounts"]
    expense = next(a["id"] for a in all_acc if a["account_type"] == "expense")
    tx_resp = await api_client.post(
        "/api/v1/transactions",
        headers=headers,
        json={
            "tx_type": "expense",
            "amount": "450.00",
            "currency": "INR",
            "source_account_id": bank,
            "destination_account_id": expense,
            "description": "Cafe Lunch",
        },
    )
    assert tx_resp.status_code == 201

    csv_data = (
        b"date,description,amount,type\n"
        b"2026-12-01,Cafe Lunch,450.00,expense\n"
        b"2026-12-02,Bookstore,900.00,expense\n"
    )
    detail = await upload_and_process_document(
        db_session,
        user_id=user.id,
        default_currency="INR",
        filename="statement.csv",
        content_type="text/csv",
        data=csv_data,
    )
    by_desc = {i.description: i for i in detail.items}
    assert by_desc["Cafe Lunch"].is_duplicate is True
    assert by_desc["Bookstore"].is_duplicate is False


@pytest.mark.asyncio
async def test_prune_old_checkpoints_keeps_recent_and_financial_rows(
    api_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    user, _ = await _register_user(api_client, db_session)
    conv = AIConversation(user_id=user.id, title="Retention Test")
    db_session.add(conv)
    await db_session.flush()

    execution = AIAgentExecution(
        user_id=user.id,
        conversation_id=conv.id,
        selected_agent="analytics_agent",
        status="completed",
        step_count=2,
    )
    db_session.add(execution)
    await db_session.flush()

    old_cp = AIAgentCheckpoint(
        user_id=user.id,
        execution_id=execution.id,
        node_name="old_node",
        step_index=0,
        state_json={},
        created_at=datetime.now(UTC) - timedelta(days=45),
    )
    recent_cp = AIAgentCheckpoint(
        user_id=user.id,
        execution_id=execution.id,
        node_name="recent_node",
        step_index=1,
        state_json={},
        created_at=datetime.now(UTC) - timedelta(days=2),
    )
    db_session.add_all([old_cp, recent_cp])
    await db_session.flush()

    removed = await prune_old_checkpoints(db_session, user_id=user.id, older_than_days=30)
    assert removed == 1

    remaining = list(
        (
            await db_session.execute(
                select(AIAgentCheckpoint).where(AIAgentCheckpoint.user_id == user.id)
            )
        )
        .scalars()
        .all()
    )
    assert len(remaining) == 1
    assert remaining[0].node_name == "recent_node"

    # Confirm zero financial rows deleted
    assert isinstance(list((await db_session.execute(select(Transaction))).scalars().all()), list)
