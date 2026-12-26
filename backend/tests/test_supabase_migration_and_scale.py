"""Tests for Supabase migration integrity, IDOR/storage security, and pagination scale."""

from __future__ import annotations

import sys
import time
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import Base
from app.domains.transactions.models import Transaction

SCRIPTS_DIR = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))


async def _register(client: AsyncClient, email: str) -> tuple[dict[str, str], str]:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword!123",
            "display_name": "Migration Tester",
            "base_currency": "INR",
            "timezone": "Asia/Kolkata",
        },
    )
    assert resp.status_code == 201
    data = resp.json()
    return {"Authorization": f"Bearer {data['access_token']}"}, data["user"]["id"]


@pytest.mark.asyncio
async def test_document_signed_url_enforces_owner_isolation(api_client: AsyncClient) -> None:
    headers_a, _ = await _register(api_client, "doc-owner@example.com")
    headers_b, _ = await _register(api_client, "doc-intruder@example.com")

    csv_bytes = b"date,description,amount,type\n2026-12-01,Coffee,250.00,expense\n"
    upload_res = await api_client.post(
        "/api/v1/documents/upload",
        headers=headers_a,
        files={"file": ("stmt.csv", csv_bytes, "text/csv")},
        data={"document_category": "bank_statement"},
    )
    assert upload_res.status_code == 201
    doc_id = upload_res.json()["document"]["id"]

    # Owner can request signed URL metadata (returns available=False in offline test mode)
    owner_res = await api_client.get(
        f"/api/v1/documents/{doc_id}/signed-url",
        headers=headers_a,
    )
    assert owner_res.status_code == 200
    assert owner_res.json()["document_id"] == doc_id

    # Cross-user access attempt must fail with 404 (no IDOR)
    intruder_res = await api_client.get(
        f"/api/v1/documents/{doc_id}/signed-url",
        headers=headers_b,
    )
    assert intruder_res.status_code == 404


@pytest.mark.asyncio
async def test_migration_script_preserves_counts_and_balanced_ledger(tmp_path: Path) -> None:
    import migrate_to_supabase  # type: ignore[import-not-found]
    from sqlalchemy.ext.asyncio import create_async_engine

    from app.domains.accounts.models import FinancialAccount
    from app.domains.auth.models import User
    from app.domains.ledger.models import LedgerJournalEntry, LedgerPosting

    src_db = tmp_path / "source.db"
    dst_db = tmp_path / "target.db"
    manifest = tmp_path / "manifest.json"
    src_url = f"sqlite+aiosqlite:///{src_db.as_posix()}"
    dst_url = f"sqlite+aiosqlite:///{dst_db.as_posix()}"

    engine = create_async_engine(src_url)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        uid = uuid.uuid4()
        acc_bank = uuid.uuid4()
        acc_exp = uuid.uuid4()
        entry_id = uuid.uuid4()
        now = datetime.now(UTC)

        await conn.execute(
            User.__table__.insert(),
            {
                "id": uid,
                "email": "mig@example.com",
                "password_hash": "hash",
                "display_name": "Mig User",
                "base_currency": "INR",
                "timezone": "Asia/Kolkata",
                "is_active": True,
                "created_at": now,
                "updated_at": now,
            },
        )
        await conn.execute(
            FinancialAccount.__table__.insert(),
            [
                {
                    "id": acc_bank,
                    "user_id": uid,
                    "name": "HDFC Bank",
                    "account_type": "asset",
                    "subtype": "bank",
                    "currency": "INR",
                    "is_active": True,
                    "created_at": now,
                    "updated_at": now,
                },
                {
                    "id": acc_exp,
                    "user_id": uid,
                    "name": "Groceries",
                    "account_type": "expense",
                    "subtype": "expense",
                    "currency": "INR",
                    "is_active": True,
                    "created_at": now,
                    "updated_at": now,
                },
            ],
        )
        await conn.execute(
            LedgerJournalEntry.__table__.insert(),
            {
                "id": entry_id,
                "user_id": uid,
                "memo": "Grocery test",
                "posted_at": now,
                "created_at": now,
                "updated_at": now,
            },
        )
        await conn.execute(
            LedgerPosting.__table__.insert(),
            [
                {
                    "id": uuid.uuid4(),
                    "user_id": uid,
                    "entry_id": entry_id,
                    "account_id": acc_exp,
                    "direction": "debit",
                    "amount": Decimal("1250.5000"),
                    "currency": "INR",
                    "created_at": now,
                    "updated_at": now,
                },
                {
                    "id": uuid.uuid4(),
                    "user_id": uid,
                    "entry_id": entry_id,
                    "account_id": acc_bank,
                    "direction": "credit",
                    "amount": Decimal("1250.5000"),
                    "currency": "INR",
                    "created_at": now,
                    "updated_at": now,
                },
            ],
        )
    await engine.dispose()

    report = await migrate_to_supabase.run_migration(
        source_url=src_url,
        target_url=dst_url,
        manifest_path=manifest,
    )
    assert report["verified_ok"] is True
    assert report["count_mismatches"] == {}
    assert report["account_balance_mismatches"] == {}
    assert report["ledger_balance_check"]["ok"] is True
    assert report["ledger_balance_check"]["checked_entries"] == 1
    assert manifest.exists()
    assert src_db.exists()  # Source DB must never be deleted by migration script


@pytest.mark.asyncio
async def test_cursor_pagination_scale_and_no_duplicates(
    api_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    headers, user_id_str = await _register(api_client, "scale@example.com")
    user_id = uuid.UUID(user_id_str)
    base_time = datetime(2026, 1, 1, tzinfo=UTC)

    # Seed 500 transactions directly for cursor pagination stress test
    rows = [
        Transaction(
            id=uuid.uuid4(),
            user_id=user_id,
            tx_type="expense",
            amount=Decimal("100.0000"),
            currency="INR",
            description=f"Scale tx #{i}",
            occurred_at=base_time + timedelta(minutes=i),
            status="posted",
            created_at=base_time + timedelta(minutes=i),
            updated_at=base_time + timedelta(minutes=i),
        )
        for i in range(500)
    ]
    db_session.add_all(rows)
    await db_session.commit()

    seen_ids: set[str] = set()
    cursor: str | None = None
    latencies_ms: list[float] = []

    while True:
        params: dict[str, str | int] = {"limit": 50}
        if cursor:
            params["cursor"] = cursor
        t0 = time.perf_counter()
        res = await api_client.get("/api/v1/transactions", headers=headers, params=params)
        latencies_ms.append((time.perf_counter() - t0) * 1000)
        assert res.status_code == 200
        body = res.json()
        for item in body["items"]:
            assert item["id"] not in seen_ids
            seen_ids.add(item["id"])
        if not body["has_more"]:
            break
        cursor = body["next_cursor"]

    assert len(seen_ids) == 500
    latencies_ms.sort()
    p95 = latencies_ms[int(len(latencies_ms) * 0.95) - 1]
    assert p95 < 500.0
