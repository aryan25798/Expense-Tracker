"""Data migration, double-entry integrity verification, and rollback manifest tool.

Copies rows from a source SQLAlchemy database (e.g., local SQLite) to a target
PostgreSQL/Supabase database in strict foreign-key topological order without
deleting the source database. Validates row counts, balanced ledger journal
entries (SUM(debit) == SUM(credit)), account balances, and foreign-key integrity.
"""

from __future__ import annotations

import argparse
import asyncio
import json
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from app.core.database import Base
from app.core.money import SCALE
from app.domains.accounts import models as _accounts_models  # noqa: F401
from app.domains.agents import models as _agents_models  # noqa: F401
from app.domains.ai_gateway import models as _ai_gateway_models  # noqa: F401
from app.domains.audit import models as _audit_models  # noqa: F401
from app.domains.auth import models as _auth_models  # noqa: F401
from app.domains.automation import models as _automation_models  # noqa: F401
from app.domains.bills import models as _bills_models  # noqa: F401
from app.domains.budgets import models as _budgets_models  # noqa: F401
from app.domains.credit_cards import models as _credit_cards_models  # noqa: F401
from app.domains.documents import models as _documents_models  # noqa: F401
from app.domains.goals import models as _goals_models  # noqa: F401
from app.domains.insurance import models as _insurance_models  # noqa: F401
from app.domains.investments import models as _investments_models  # noqa: F401
from app.domains.ledger import models as _ledger_models  # noqa: F401
from app.domains.loans import models as _loans_models  # noqa: F401
from app.domains.mcp import models as _mcp_models  # noqa: F401
from app.domains.net_worth import models as _net_worth_models  # noqa: F401
from app.domains.notifications import models as _notifications_models  # noqa: F401
from app.domains.preferences import models as _preferences_models  # noqa: F401
from app.domains.subscriptions import models as _subscriptions_models  # noqa: F401
from app.domains.tax import models as _tax_models  # noqa: F401
from app.domains.transactions import models as _transactions_models  # noqa: F401


def _normalize_url(url: str) -> str:
    clean = url.strip()
    if clean.startswith("postgres://"):
        return "postgresql+psycopg://" + clean[len("postgres://") :]
    if clean.startswith("postgresql://"):
        return "postgresql+psycopg://" + clean[len("postgresql://") :]
    return clean


def _make_engine(url: str) -> AsyncEngine:
    norm = _normalize_url(url)
    if norm.startswith("sqlite"):
        return create_async_engine(norm)
    connect_args: dict[str, Any] = {"connect_timeout": 10}
    if "supabase" in norm.lower():
        connect_args["prepare_threshold"] = None
    return create_async_engine(norm, connect_args=connect_args)


async def _collect_table_counts(engine: AsyncEngine) -> dict[str, int]:
    counts: dict[str, int] = {}
    async with engine.connect() as conn:
        for table in Base.metadata.sorted_tables:
            result = await conn.execute(select(func.count()).select_from(table))
            counts[table.name] = int(result.scalar_one())
    return counts


async def _check_ledger_balance(engine: AsyncEngine) -> dict[str, Any]:
    """Verify SUM(debit) == SUM(credit) for every journal entry."""
    unbalanced: list[str] = []
    async with engine.connect() as conn:
        rows = (
            await conn.execute(
                text(
                    """
                    SELECT entry_id,
                           SUM(CASE WHEN direction = 'debit' THEN amount ELSE 0 END) AS debits,
                           SUM(CASE WHEN direction = 'credit' THEN amount ELSE 0 END) AS credits
                    FROM ledger_postings
                    GROUP BY entry_id
                    """
                )
            )
        ).fetchall()
        for row in rows:
            debits = Decimal(str(row[1] or 0)).quantize(SCALE)
            credits = Decimal(str(row[2] or 0)).quantize(SCALE)
            if debits != credits:
                unbalanced.append(f"{row[0]}: debit={debits} credit={credits}")
    return {"checked_entries": len(rows), "unbalanced": unbalanced, "ok": len(unbalanced) == 0}


async def _compute_account_net_totals(engine: AsyncEngine) -> dict[str, str]:
    """Return deterministic debit-minus-credit sum per account_id."""
    totals: dict[str, str] = {}
    async with engine.connect() as conn:
        rows = (
            await conn.execute(
                text(
                    """
                    SELECT account_id,
                           SUM(CASE WHEN direction = 'debit' THEN amount ELSE -amount END) AS net
                    FROM ledger_postings
                    GROUP BY account_id
                    """
                )
            )
        ).fetchall()
        for row in rows:
            totals[str(row[0])] = f"{Decimal(str(row[1] or 0)).quantize(SCALE):.4f}"
    return totals


async def run_migration(
    *,
    source_url: str,
    target_url: str,
    dry_run: bool = False,
    verify_only: bool = False,
    manifest_path: Path | None = None,
) -> dict[str, Any]:
    src = _make_engine(source_url)
    dst = _make_engine(target_url)

    try:
        source_counts = await _collect_table_counts(src)
        migrated_counts: dict[str, int] = {}

        if not dry_run and not verify_only:
            async with dst.begin() as dst_conn:
                await dst_conn.run_sync(Base.metadata.create_all)
                for table in Base.metadata.sorted_tables:
                    async with src.connect() as src_conn:
                        rows = (await src_conn.execute(select(table))).mappings().all()
                    if not rows:
                        migrated_counts[table.name] = 0
                        continue
                    payload = [dict(r) for r in rows]
                    await dst_conn.execute(table.insert(), payload)
                    migrated_counts[table.name] = len(payload)

        target_counts = await _collect_table_counts(dst)
        count_mismatches = {
            name: {"source": source_counts[name], "target": target_counts[name]}
            for name in source_counts
            if not dry_run and source_counts[name] != target_counts[name]
        }

        ledger_check = await _check_ledger_balance(dst if not dry_run else src)
        src_account_totals = await _compute_account_net_totals(src)
        dst_account_totals = (
            await _compute_account_net_totals(dst) if not dry_run else src_account_totals
        )
        balance_mismatches = {
            acc: {"source": src_account_totals.get(acc), "target": dst_account_totals.get(acc)}
            for acc in set(src_account_totals) | set(dst_account_totals)
            if src_account_totals.get(acc) != dst_account_totals.get(acc)
        }

        report: dict[str, Any] = {
            "timestamp": datetime.now(UTC).isoformat(),
            "dry_run": dry_run,
            "verify_only": verify_only,
            "table_count": len(source_counts),
            "source_counts": source_counts,
            "target_counts": target_counts,
            "migrated_counts": migrated_counts,
            "count_mismatches": count_mismatches,
            "ledger_balance_check": ledger_check,
            "account_balance_mismatches": balance_mismatches,
            "verified_ok": (
                len(count_mismatches) == 0
                and bool(ledger_check["ok"])
                and len(balance_mismatches) == 0
            ),
            "rollback_guidance": (
                "Source database was not modified or deleted. To roll back, repoint "
                "DATABASE_URL to the source DB or truncate target tables in reverse FK order."
            ),
        }

        if manifest_path is not None:
            manifest_path.parent.mkdir(parents=True, exist_ok=True)
            manifest_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

        return report
    finally:
        await src.dispose()
        await dst.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description="Migrate PFCC database to Supabase PostgreSQL.")
    parser.add_argument("--source", required=True, help="Source SQLAlchemy DB URL")
    parser.add_argument("--target", required=True, help="Target Supabase PostgreSQL URL")
    parser.add_argument("--dry-run", action="store_true", help="Inspect without writing target")
    parser.add_argument("--verify-only", action="store_true", help="Verify counts & balances only")
    parser.add_argument(
        "--rollback-manifest",
        default=None,
        help="Path to write JSON verification/rollback manifest",
    )
    args = parser.parse_args()
    manifest = Path(args.rollback_manifest) if args.rollback_manifest else None
    report = asyncio.run(
        run_migration(
            source_url=args.source,
            target_url=args.target,
            dry_run=args.dry_run,
            verify_only=args.verify_only,
            manifest_path=manifest,
        )
    )
    print(json.dumps(report, indent=2))
    if not report["verified_ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
