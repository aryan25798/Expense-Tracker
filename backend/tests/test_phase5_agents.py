"""Integration tests for Phase 5 multi-agent orchestrator, tool permissions, and memory."""

from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.domains.agents import orchestrator as orch_module
from app.domains.agents.models import AIAgentCheckpoint, AIAgentExecution, AIToolCall
from app.domains.agents.registry import get_agent_spec
from app.domains.agents.tools import execute_permissioned_tool
from app.domains.ai_gateway.adapters import CompletionRequest, CompletionResponse, ToolCall
from app.domains.ai_gateway.models import AIProvider
from app.domains.auth.models import User


async def _register(client: AsyncClient, email: str) -> tuple[dict[str, str], uuid.UUID]:
    res = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword!123", "display_name": "Agent User"},
    )
    assert res.status_code == 201
    body = res.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, uuid.UUID(body["user"]["id"])


async def test_catalog_exposes_all_18_specialized_agents(api_client: AsyncClient) -> None:
    res = await api_client.get("/api/v1/agents/catalog")
    assert res.status_code == 200
    agents = res.json()
    assert len(agents) == 18
    names = {a["name"] for a in agents}
    assert "net_worth_agent" in names
    assert "credit_card_agent" in names
    assert "tax_agent" in names
    assert "memory_agent" in names


async def test_orchestrated_turn_routes_executes_tool_and_checkpoints(
    api_client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers, _ = await _register(api_client, "orch@example.com")
    await api_client.post(
        "/api/v1/accounts",
        headers=headers,
        json={
            "name": "Checking",
            "account_type": "asset",
            "subtype": "bank",
            "currency": "INR",
            "opening_balance": "75000.00",
        },
    )
    conv = (
        await api_client.post(
            "/api/v1/agents/conversations",
            headers=headers,
            json={"title": "Net Worth Check"},
        )
    ).json()

    call_count = 0

    async def _fake_complete(
        _session: AsyncSession,
        *,
        user_id: uuid.UUID,
        request: CompletionRequest,
        agent_name: str | None = None,
    ) -> CompletionResponse:
        nonlocal call_count
        call_count += 1
        if agent_name == "orchestrator":
            return CompletionResponse(
                provider=AIProvider.GEMINI,
                model=request.model,
                content="",
                tool_calls=[
                    ToolCall(
                        id="route-1",
                        name="select_agent",
                        arguments={
                            "agent_name": "net_worth_agent",
                            "plan_summary": "Fetch live net worth.",
                        },
                    )
                ],
                input_tokens=50,
                output_tokens=20,
                latency_ms=10,
            )
        if call_count == 2:
            return CompletionResponse(
                provider=AIProvider.GEMINI,
                model=request.model,
                content="",
                tool_calls=[ToolCall(id="nw-1", name="get_net_worth", arguments={})],
                input_tokens=60,
                output_tokens=20,
                latency_ms=15,
            )
        return CompletionResponse(
            provider=AIProvider.GEMINI,
            model=request.model,
            content="Your verified net worth is INR 75,000.00.",
            tool_calls=[],
            input_tokens=80,
            output_tokens=25,
            latency_ms=12,
        )

    monkeypatch.setattr(orch_module, "complete_with_gateway", _fake_complete)

    turn = await api_client.post(
        f"/api/v1/agents/conversations/{conv['id']}/messages",
        headers=headers,
        json={"content": "What is my net worth?"},
    )
    assert turn.status_code == 200
    body = turn.json()
    assert body["selected_agent"] == "net_worth_agent"
    assert body["status"] == "completed"
    assert len(body["tool_calls"]) == 1
    assert body["tool_calls"][0]["tool_name"] == "get_net_worth"
    assert body["tool_calls"][0]["result_json"]["net_worth"] == "75000.0000"

    exec_id = uuid.UUID(body["execution_id"])
    checkpoints = list(
        (
            await db_session.execute(
                select(AIAgentCheckpoint).where(AIAgentCheckpoint.execution_id == exec_id)
            )
        )
        .scalars()
        .all()
    )
    assert len(checkpoints) >= 4


async def test_tool_permission_boundary_denies_unauthorized_tool(
    api_client: AsyncClient, db_session: AsyncSession
) -> None:
    headers, user_id = await _register(api_client, "perm@example.com")
    user = (await db_session.execute(select(User).where(User.id == user_id))).scalar_one()
    conv = (
        await api_client.post(
            "/api/v1/agents/conversations",
            headers=headers,
            json={"title": "Perm Test"},
        )
    ).json()
    execution = AIAgentExecution(
        user_id=user.id,
        conversation_id=uuid.UUID(conv["id"]),
        selected_agent="memory_agent",
        status="running",
        step_count=0,
    )
    db_session.add(execution)
    await db_session.flush()

    memory_agent = get_agent_spec("memory_agent")
    assert memory_agent is not None
    record = await execute_permissioned_tool(
        db_session,
        user=user,
        agent_spec=memory_agent,
        execution_id=execution.id,
        tool_call=ToolCall(id="deny-1", name="record_transaction", arguments={}),
    )
    assert record.status == "denied"
    assert record.result_json["error"] == "TOOL_PERMISSION_DENIED"
    persisted = (
        await db_session.execute(select(AIToolCall).where(AIToolCall.id == record.id))
    ).scalar_one()
    assert persisted.status == "denied"


async def test_memory_crud_and_tenant_isolation(api_client: AsyncClient) -> None:
    headers_a, _ = await _register(api_client, "mema@example.com")
    headers_b, _ = await _register(api_client, "memb@example.com")

    mem = await api_client.post(
        "/api/v1/agents/memories",
        headers=headers_a,
        json={
            "category": "goal",
            "key": "emergency_fund_months",
            "content": "Maintain 6 months of living expenses.",
        },
    )
    assert mem.status_code == 201
    mem_id = mem.json()["id"]

    # User B cannot see or delete User A's memory.
    assert (await api_client.get("/api/v1/agents/memories", headers=headers_b)).json() == []
    assert (
        await api_client.delete(f"/api/v1/agents/memories/{mem_id}", headers=headers_b)
    ).status_code == 404

    # User A deletes cleanly.
    assert (
        await api_client.delete(f"/api/v1/agents/memories/{mem_id}", headers=headers_a)
    ).status_code == 204
    assert (await api_client.get("/api/v1/agents/memories", headers=headers_a)).json() == []


async def test_sse_stream_endpoint_emits_events(
    api_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers, _ = await _register(api_client, "sse@example.com")
    conv = (
        await api_client.post(
            "/api/v1/agents/conversations",
            headers=headers,
            json={"title": "SSE Stream"},
        )
    ).json()

    async def _fast_complete(
        _session: AsyncSession,
        *,
        user_id: uuid.UUID,
        request: CompletionRequest,
        agent_name: str | None = None,
    ) -> CompletionResponse:
        return CompletionResponse(
            provider=AIProvider.GEMINI,
            model=request.model,
            content="Streamed answer ok.",
            tool_calls=[],
            input_tokens=10,
            output_tokens=5,
            latency_ms=5,
        )

    monkeypatch.setattr(orch_module, "complete_with_gateway", _fast_complete)

    res = await api_client.post(
        f"/api/v1/agents/conversations/{conv['id']}/messages/stream",
        headers=headers,
        json={"content": "Quick check"},
    )
    assert res.status_code == 200
    assert "text/event-stream" in res.headers["content-type"]
    assert "event: stage" in res.text
    assert "event: done" in res.text
