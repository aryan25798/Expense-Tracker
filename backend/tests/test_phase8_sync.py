"""Integration tests for Phase 8 mobile offline sync push/pull and conflict handling."""

from __future__ import annotations

import uuid

from httpx import AsyncClient


async def _setup_user(client: AsyncClient, email: str) -> tuple[dict[str, str], dict[str, str]]:
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword!123", "display_name": "Sync User"},
    )
    assert reg.status_code == 201
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
    bank = await client.post(
        "/api/v1/accounts",
        headers=headers,
        json={
            "name": "Mobile Bank",
            "account_type": "asset",
            "subtype": "bank",
            "currency": "INR",
            "opening_balance": "20000.00",
        },
    )
    all_acc = (await client.get("/api/v1/accounts", headers=headers)).json()["accounts"]
    ids = {
        "bank": bank.json()["id"],
        "expense": next(a["id"] for a in all_acc if a["account_type"] == "expense"),
    }
    return headers, ids


async def test_sync_push_idempotency_conflict_and_pull(api_client: AsyncClient) -> None:
    headers, ids = await _setup_user(api_client, "sync1@example.com")

    push_payload = {
        "items": [
            {
                "client_mutation_id": "m-1",
                "idempotency_key": "offline-key-1",
                "entity_type": "transaction",
                "operation": "create",
                "payload": {
                    "tx_type": "expense",
                    "amount": "250.00",
                    "currency": "INR",
                    "source_account_id": ids["bank"],
                    "destination_account_id": ids["expense"],
                    "description": "Offline Metro Fare",
                },
            },
            {
                "client_mutation_id": "m-2",
                "idempotency_key": "offline-key-2",
                "entity_type": "transaction",
                "operation": "create",
                "payload": {
                    "tx_type": "expense",
                    "amount": "100.00",
                    "currency": "INR",
                    "source_account_id": str(uuid.uuid4()),  # Missing account -> conflict!
                    "destination_account_id": ids["expense"],
                    "description": "Bad Offline Entry",
                },
            },
        ]
    }

    res1 = await api_client.post("/api/v1/sync/push", headers=headers, json=push_payload)
    assert res1.status_code == 200
    r1 = res1.json()["results"]
    assert r1[0]["status"] == "acked"
    assert r1[1]["status"] == "conflict"
    assert r1[1]["conflict_reason"] is not None
    tx_id = r1[0]["server_entity_id"]

    # Replaying exact same valid mutation returns identical server_entity_id without double debit.
    res2 = await api_client.post(
        "/api/v1/sync/push",
        headers=headers,
        json={"items": [push_payload["items"][0]]},
    )
    assert res2.status_code == 200
    assert res2.json()["results"][0]["server_entity_id"] == tx_id

    # Pull verifies authoritative balance = 20,000 - 250 = 19,750.
    pull = (await api_client.get("/api/v1/sync/pull", headers=headers)).json()
    bank = next(a for a in pull["accounts"] if a["id"] == ids["bank"])
    assert bank["balance"] == "19750.0000"
    assert len(pull["transactions"]) == 1

    # Reversing via sync push succeeds once, then conflicts on double reverse.
    rev_payload = {
        "items": [
            {
                "client_mutation_id": "m-rev-1",
                "idempotency_key": "offline-rev-1",
                "entity_type": "transaction",
                "operation": "reverse",
                "payload": {"transaction_id": tx_id, "reason": "Entered twice"},
            }
        ]
    }
    rev1 = (await api_client.post("/api/v1/sync/push", headers=headers, json=rev_payload)).json()
    assert rev1["results"][0]["status"] == "acked"

    rev2 = (await api_client.post("/api/v1/sync/push", headers=headers, json=rev_payload)).json()
    assert rev2["results"][0]["status"] == "conflict"
