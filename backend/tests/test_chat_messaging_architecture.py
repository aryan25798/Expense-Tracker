"""Tests for Phase A/B/C chat messaging: idempotency, ordering, streaming, cancel, recovery."""

from __future__ import annotations

import asyncio
import json
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.domains.agents import orchestrator as orch_module
from app.domains.agents.cancellation import cancellation_registry
from app.domains.agents.models import AIAgentExecution, AIMessage
from app.domains.ai_gateway.adapters import CompletionRequest, CompletionResponse
from app.domains.ai_gateway.models import AIProvider


async def _register(client: AsyncClient, email: str) -> tuple[dict[str, str], uuid.UUID]:
    res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword!123",
            "display_name": "Messaging Arch User",
            "base_currency": "INR",
        },
    )
    assert res.status_code == 201
    body = res.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, uuid.UUID(body["user"]["id"])


def _parse_sse(raw_text: str) -> list[tuple[str, dict[str, object]]]:
    events: list[tuple[str, dict[str, object]]] = []
    for chunk in raw_text.split("\n\n"):
        if not chunk.strip():
            continue
        ev_name = "message"
        data_raw = ""
        for line in chunk.split("\n"):
            if line.startswith("event:"):
                ev_name = line[6:].strip()
            if line.startswith("data:"):
                data_raw += line[5:].strip()
        if data_raw:
            events.append((ev_name, json.loads(data_raw)))
    return events


async def test_phase_a_accept_idempotency_and_monotonic_sequence(
    api_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    headers, _ = await _register(api_client, "accept-idem@example.com")
    conv = (
        await api_client.post(
            "/api/v1/agents/conversations",
            headers=headers,
            json={"title": "Accept & Order"},
        )
    ).json()
    conv_id = conv["id"]

    # First accept allocates seq 1 (user) & 2 (assistant)
    r1 = await api_client.post(
        f"/api/v1/agents/conversations/{conv_id}/messages/accept",
        headers=headers,
        json={"content": "Hi", "client_message_id": "cmsg-1", "request_id": "req-1"},
    )
    assert r1.status_code == 201
    b1 = r1.json()
    assert b1["deduplicated"] is False
    assert b1["user_message"]["sequence_number"] == 1
    assert b1["assistant_message"]["sequence_number"] == 2
    assert b1["assistant_message"]["parent_message_id"] == b1["user_message"]["id"]
    assert b1["assistant_message"]["status"] == "queued"

    # Duplicate retry returns exact same pair without creating duplicates
    r1_dup = await api_client.post(
        f"/api/v1/agents/conversations/{conv_id}/messages/accept",
        headers=headers,
        json={"content": "Hi", "client_message_id": "cmsg-1", "request_id": "req-1"},
    )
    assert r1_dup.status_code == 201
    b1_dup = r1_dup.json()
    assert b1_dup["deduplicated"] is True
    assert b1_dup["user_message"]["id"] == b1["user_message"]["id"]
    assert b1_dup["assistant_message"]["id"] == b1["assistant_message"]["id"]

    # Second consecutive message allocates seq 3 & 4
    r2 = await api_client.post(
        f"/api/v1/agents/conversations/{conv_id}/messages/accept",
        headers=headers,
        json={"content": "How are you?", "client_message_id": "cmsg-2", "request_id": "req-2"},
    )
    assert r2.status_code == 201
    b2 = r2.json()
    assert b2["user_message"]["sequence_number"] == 3
    assert b2["assistant_message"]["sequence_number"] == 4

    count = int(
        (
            await db_session.execute(
                select(func.count(AIMessage.id)).where(
                    AIMessage.conversation_id == uuid.UUID(conv_id)
                )
            )
        ).scalar_one()
    )
    assert count == 4


async def test_sse_stream_event_order_progressive_deltas_and_retry_dedup(
    api_client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    headers, _ = await _register(api_client, "sse-order@example.com")
    conv = (
        await api_client.post(
            "/api/v1/agents/conversations",
            headers=headers,
            json={"title": "Order Stream"},
        )
    ).json()
    conv_id = conv["id"]

    calls = 0

    async def _fake_complete(
        _session: AsyncSession,
        *,
        user_id: uuid.UUID,
        request: CompletionRequest,
        agent_name: str | None = None,
    ) -> CompletionResponse:
        nonlocal calls
        calls += 1
        return CompletionResponse(
            provider=AIProvider.GEMINI,
            model=request.model,
            content="Hello! Here is a clear summary of your verified financial balance today.",
            tool_calls=[],
            input_tokens=10,
            output_tokens=18,
            latency_ms=5,
        )

    monkeypatch.setattr(orch_module, "complete_with_gateway", _fake_complete)

    res = await api_client.post(
        f"/api/v1/agents/conversations/{conv_id}/messages/stream",
        headers=headers,
        json={"content": "Hi", "client_message_id": "cmsg-stream-1", "request_id": "req-stream-1"},
    )
    assert res.status_code == 200
    assert res.headers.get("x-accel-buffering") == "no"
    events = _parse_sse(res.text)
    names = [name for name, _ in events]
    assert names[0] == "user_message_ack"
    assert names[1] == "assistant_message_start"
    assert "delta" in names
    assert names[-2] == "message"
    assert names[-1] == "done"

    deltas = [data for name, data in events if name == "delta"]
    assert len(deltas) >= 2
    assert [d["seq"] for d in deltas] == list(range(1, len(deltas) + 1))

    # Re-sending same completed request_id returns deduplicated result with zero new LLM calls
    prev_calls = calls
    res_dup = await api_client.post(
        f"/api/v1/agents/conversations/{conv_id}/messages/stream",
        headers=headers,
        json={"content": "Hi", "client_message_id": "cmsg-stream-1", "request_id": "req-stream-1"},
    )
    assert res_dup.status_code == 200
    dup_events = _parse_sse(res_dup.text)
    assert dup_events[-1][1]["deduplicated"] is True
    assert calls == prev_calls


async def test_generation_cancel_and_cross_user_isolation(
    api_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    headers_a, user_a_id = await _register(api_client, "cancel-a@example.com")
    headers_b, _ = await _register(api_client, "cancel-b@example.com")
    conv = (
        await api_client.post(
            "/api/v1/agents/conversations",
            headers=headers_a,
            json={"title": "Cancel Test"},
        )
    ).json()
    conv_id = conv["id"]

    accepted = (
        await api_client.post(
            f"/api/v1/agents/conversations/{conv_id}/messages/accept",
            headers=headers_a,
            json={"content": "Analyze everything", "client_message_id": "cmsg-cancel"},
        )
    ).json()
    exec_id = uuid.UUID(accepted["execution_id"])

    handle = cancellation_registry.register(
        execution_id=exec_id,
        user_id=user_a_id,
        conversation_id=uuid.UUID(conv_id),
    )
    try:
        # Cross-user cancel returns 404 and does NOT set handle.event
        cross_cancel = await api_client.post(
            f"/api/v1/agents/conversations/{conv_id}/generations/{exec_id}/cancel",
            headers=headers_b,
        )
        assert cross_cancel.status_code == 404
        assert handle.event.is_set() is False

        # Owner cancel succeeds, sets event, and updates DB status
        owner_cancel = await api_client.post(
            f"/api/v1/agents/conversations/{conv_id}/generations/{exec_id}/cancel",
            headers=headers_a,
        )
        assert owner_cancel.status_code == 200
        assert owner_cancel.json()["status"] == "cancelled"
        assert handle.event.is_set() is True

        # Status recovery endpoint confirms cancelled state
        status_res = await api_client.get(
            f"/api/v1/agents/conversations/{conv_id}/generations/{exec_id}",
            headers=headers_a,
        )
        assert status_res.status_code == 200
        assert status_res.json()["status"] == "cancelled"
        assert status_res.json()["assistant_message"]["status"] == "cancelled"
    finally:
        cancellation_registry.unregister(exec_id)

    db_exec = (
        await db_session.execute(
            select(AIAgentExecution).where(AIAgentExecution.id == exec_id)
        )
    ).scalar_one()
    assert db_exec.status == "cancelled"


async def test_rapid_concurrent_accept_assigns_unique_sequence_numbers(
    api_client: AsyncClient,
) -> None:
    headers, _ = await _register(api_client, "rapid-seq@example.com")
    conv = (
        await api_client.post(
            "/api/v1/agents/conversations",
            headers=headers,
            json={"title": "Rapid Accept"},
        )
    ).json()
    conv_id = conv["id"]

    results = await asyncio.gather(
        *[
            api_client.post(
                f"/api/v1/agents/conversations/{conv_id}/messages/accept",
                headers=headers,
                json={"content": f"msg-{i}", "client_message_id": f"rapid-{i}"},
            )
            for i in range(5)
        ]
    )
    assert all(r.status_code == 201 for r in results)

    detail = (
        await api_client.get(f"/api/v1/agents/conversations/{conv_id}", headers=headers)
    ).json()
    msgs = detail["messages"]
    assert len(msgs) == 10
    seqs = [m["sequence_number"] for m in msgs]
    assert seqs == list(range(1, 11))
    # Every pair is strictly (user, assistant)
    for idx in range(0, 10, 2):
        assert msgs[idx]["role"] == "user"
        assert msgs[idx + 1]["role"] == "assistant"
        assert msgs[idx + 1]["parent_message_id"] == msgs[idx]["id"]
