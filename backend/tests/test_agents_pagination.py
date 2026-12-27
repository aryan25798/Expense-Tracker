"""Tests for incremental pagination and tenant isolation on AI conversation messages."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.domains.agents.models import AIMessage


async def _register(client: AsyncClient, email: str) -> tuple[dict[str, str], uuid.UUID]:
    res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword!123",
            "display_name": "Pagination Test User",
            "base_currency": "INR",
        },
    )
    assert res.status_code == 201
    body = res.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, uuid.UUID(body["user"]["id"])


async def test_conversation_message_pagination_and_isolation(
    api_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    headers_a, user_a_id = await _register(api_client, "agent-page-a@example.com")
    headers_b, _ = await _register(api_client, "agent-page-b@example.com")

    created = await api_client.post(
        "/api/v1/agents/conversations",
        headers=headers_a,
        json={"title": "Pagination thread"},
    )
    assert created.status_code == 201
    conv_id = uuid.UUID(created.json()["id"])

    # Seed 12 chronological messages (alternating user/assistant)
    base_time = datetime(2026, 1, 1, 10, 0, 0, tzinfo=UTC)
    for idx in range(12):
        db_session.add(
            AIMessage(
                conversation_id=conv_id,
                user_id=user_a_id,
                role="user" if idx % 2 == 0 else "assistant",
                content=f"msg-{idx:02d}",
                created_at=base_time + timedelta(seconds=idx),
            )
        )
    await db_session.commit()

    # 1. Default (no limit) preserves backward compatibility
    full_res = await api_client.get(f"/api/v1/agents/conversations/{conv_id}", headers=headers_a)
    assert full_res.status_code == 200
    full_body = full_res.json()
    assert full_body["total_messages"] == 12
    assert full_body["has_more"] is False
    assert [m["content"] for m in full_body["messages"]] == [f"msg-{i:02d}" for i in range(12)]
    assert full_body["oldest_message_id"] == full_body["messages"][0]["id"]

    # 2. Walk backwards in pages of 5 -> 5, 5, 2
    collected: list[str] = []
    before_id: str | None = None
    pages_seen = 0
    while True:
        params: dict[str, str | int] = {"limit": 5}
        if before_id:
            params["before_id"] = before_id
        page_res = await api_client.get(
            f"/api/v1/agents/conversations/{conv_id}",
            headers=headers_a,
            params=params,
        )
        assert page_res.status_code == 200
        page = page_res.json()
        assert page["total_messages"] == 12
        pages_seen += 1
        page_contents = [m["content"] for m in page["messages"]]
        # Within each page, messages are in ascending chronological order
        assert page_contents == sorted(page_contents)
        collected = page_contents + collected
        if not page["has_more"]:
            break
        before_id = page["oldest_message_id"]
        assert before_id is not None

    assert pages_seen == 3
    assert collected == [f"msg-{i:02d}" for i in range(12)]
    assert len(set(collected)) == 12

    # 3. Cross-user isolation returns 404
    cross_res = await api_client.get(
        f"/api/v1/agents/conversations/{conv_id}",
        headers=headers_b,
        params={"limit": 5},
    )
    assert cross_res.status_code == 404
    assert cross_res.json()["error"]["code"] == "CONVERSATION_NOT_FOUND"
