"""Integration tests for Phase 7 MCP JSON-RPC server, SSRF allowlist, and automation engine."""

from __future__ import annotations

from httpx import AsyncClient


async def _register_with_bank(client: AsyncClient, email: str) -> dict[str, str]:
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword!123", "display_name": "Auto User"},
    )
    assert reg.status_code == 201
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
    await client.post(
        "/api/v1/accounts",
        headers=headers,
        json={
            "name": "Auto Bank",
            "account_type": "asset",
            "subtype": "bank",
            "currency": "INR",
            "opening_balance": "120000.00",
        },
    )
    return headers


async def test_mcp_rpc_tools_list_and_call(api_client: AsyncClient) -> None:
    headers = await _register_with_bank(api_client, "mcp@example.com")

    list_res = await api_client.post(
        "/api/v1/mcp/rpc",
        headers=headers,
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
    )
    assert list_res.status_code == 200
    tools = list_res.json()["result"]["tools"]
    assert len(tools) >= 15

    call_res = await api_client.post(
        "/api/v1/mcp/rpc",
        headers=headers,
        json={
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {"name": "get_net_worth", "arguments": {}},
        },
    )
    assert call_res.status_code == 200
    nw_payload = call_res.json()["result"]["content"][0]["json"]
    assert nw_payload["net_worth"] == "120000.0000"

    bad_tool = await api_client.post(
        "/api/v1/mcp/rpc",
        headers=headers,
        json={
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "drop_database", "arguments": {}},
        },
    )
    assert bad_tool.status_code == 200
    assert bad_tool.json()["error"]["code"] == -32601


async def test_external_mcp_ssrf_protection(api_client: AsyncClient) -> None:
    headers = await _register_with_bank(api_client, "ssrf@example.com")

    blocked_urls = [
        "http://mcp.example.com/rpc",
        "https://localhost/mcp",
        "https://127.0.0.1/mcp",
        "https://169.254.169.254/latest/meta-data",
        "https://10.0.0.5/internal",
    ]
    for url in blocked_urls:
        res = await api_client.post(
            "/api/v1/mcp/connections",
            headers=headers,
            json={"name": f"Bad {url}", "base_url": url},
        )
        assert res.status_code == 422, f"Expected SSRF block for {url}"

    ok = await api_client.post(
        "/api/v1/mcp/connections",
        headers=headers,
        json={"name": "Safe Provider", "base_url": "https://mcp.example.com/rpc"},
    )
    assert ok.status_code == 201


async def test_automation_suggested_approval_pause_and_preauth(api_client: AsyncClient) -> None:
    headers_a = await _register_with_bank(api_client, "auto_a@example.com")
    headers_b = await _register_with_bank(api_client, "auto_b@example.com")

    # Suggested rule creates an approval request before capturing snapshot.
    rule = (
        await api_client.post(
            "/api/v1/automations/rules",
            headers=headers_a,
            json={
                "name": "Monthly NW Snapshot",
                "workflow_type": "monthly_net_worth_snapshot",
                "automation_level": "suggested",
            },
        )
    ).json()
    run = (
        await api_client.post(f"/api/v1/automations/rules/{rule['id']}/run", headers=headers_a)
    ).json()
    assert run["status"] == "awaiting_approval"

    approvals = (await api_client.get("/api/v1/automations/approvals", headers=headers_a)).json()
    assert len(approvals) == 1
    approval_id = approvals[0]["id"]

    # User B cannot approve User A's approval request.
    cross = await api_client.post(
        f"/api/v1/automations/approvals/{approval_id}/decide",
        headers=headers_b,
        json={"decision": "approved"},
    )
    assert cross.status_code == 404

    # User A approves -> snapshot captured in DB!
    decided = await api_client.post(
        f"/api/v1/automations/approvals/{approval_id}/decide",
        headers=headers_a,
        json={"decision": "approved"},
    )
    assert decided.status_code == 200
    assert decided.json()["status"] == "approved"

    snaps = (await api_client.get("/api/v1/net-worth/snapshots", headers=headers_a)).json()
    assert len(snaps) == 1
    assert snaps[0]["net_worth"] == "120000.0000"

    # Pausing rule prevents execution.
    await api_client.patch(
        f"/api/v1/automations/rules/{rule['id']}",
        headers=headers_a,
        json={"status": "paused"},
    )
    paused_run = await api_client.post(
        f"/api/v1/automations/rules/{rule['id']}/run", headers=headers_a
    )
    assert paused_run.status_code == 409
