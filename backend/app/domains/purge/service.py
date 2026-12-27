"""Dependency-aware complete account data purge workflow.

Covers EVERY user-owned table across the entire schema (40 tables), private
Supabase Storage objects, active AI generation cancellation, session
revocation, durable purge tombstones, and post-purge orphan verification.
"""

from __future__ import annotations

import hashlib
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import delete, func, literal, select, union_all, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import Base
from app.core.errors import AppError, NotFoundError, UnauthorizedError, ValidationError
from app.core.security import verify_password
from app.core.storage import delete_private_documents
from app.domains.agents.cancellation import cancellation_registry
from app.domains.auth.models import RefreshSession, User
from app.domains.documents.models import DocumentRecord
from app.domains.purge.models import AccountPurgeJob, AccountPurgeTombstone
from app.domains.purge.schemas import (
    REQUIRED_PURGE_PHRASE,
    PurgeCategoryCount,
    PurgeJobResponse,
    PurgePreviewResponse,
    PurgeStageResult,
)

# Strict dependency-safe deletion order (children before parents).
# Every single entry is strictly scoped by `WHERE user_id = :uid`.
FINANCIAL_TABLES_IN_ORDER: list[str] = [
    "bills",
    "credit_card_statements",
    "credit_cards",
    "investment_transactions",
    "investment_holdings",
    "loan_repayments",
    "loans",
    "subscriptions",
    "budgets",
    "financial_goals",
    "net_worth_snapshots",
    "tax_records",
    "insurance_policies",
    "ledger_postings",
    "ledger_journal_entries",
    "transactions",
    "idempotency_records",
    "financial_accounts",
]

DOCUMENT_TABLES_IN_ORDER: list[str] = [
    "document_extracted_items",
    "documents",
]

AI_TABLES_IN_ORDER: list[str] = [
    "ai_tool_calls",
    "ai_agent_checkpoints",
    "ai_messages",
    "ai_agent_executions",
    "ai_conversations",
    "ai_memories",
    "ai_usage_logs",
    "ai_provider_credentials",
    "ai_user_preferences",
]

SYSTEM_TABLES_IN_ORDER: list[str] = [
    "automation_approvals",
    "automation_runs",
    "automation_rules",
    "external_mcp_connections",
    "notification_deliveries",
    "notifications",
    "push_devices",
    "trash_items",
    "bulk_operation_jobs",
    "user_preferences",
    "refresh_sessions",
    "audit_logs",
]

ALL_USER_OWNED_TABLES: list[str] = [
    *FINANCIAL_TABLES_IN_ORDER,
    *DOCUMENT_TABLES_IN_ORDER,
    *AI_TABLES_IN_ORDER,
    *SYSTEM_TABLES_IN_ORDER,
]

_RETAINED_NOTICE = [
    "A minimal, non-PII purge job record (random UUID, SHA-256 email hash, stage statuses, "
    "and row counts) is retained for compliance and idempotency.",
    "A durable deletion tombstone (user UUID + email hash) is retained so stale offline "
    "devices or restored backups cannot recreate deleted records.",
    "No financial amounts, descriptions, document contents, or API keys are retained.",
]

_EXTERNAL_NOTICE = [
    "Your BYOK OpenAI/Gemini API keys stored in Meridian are permanently deleted.",
    "Prompts previously sent to OpenAI or Google Gemini are governed by their own policies.",
    "If you configured external MCP endpoints, revoke their tokens on the provider side.",
]

_BACKUP_NOTICE = (
    "Live database rows and configured private storage objects are deleted immediately. "
    "Automated database backups are immutable point-in-time snapshots and expire automatically "
    "per your hosting provider's retention window (e.g., Supabase Free/Pro schedule); "
    "deletion tombstones ensure purged accounts remain blocked if a backup is ever restored."
)


def _hash_email(email: str) -> str:
    return hashlib.sha256(email.strip().lower().encode("utf-8")).hexdigest()


async def _count_table_rows(session: AsyncSession, table_name: str, user_id: uuid.UUID) -> int:
    table = Base.metadata.tables[table_name]
    res = await session.execute(
        select(func.count()).select_from(table).where(table.c.user_id == user_id)
    )
    return int(res.scalar_one() or 0)


async def _count_tables_bulk(
    session: AsyncSession,
    table_names: list[str],
    user_id: uuid.UUID,
    *,
    chunk_size: int = 20,
) -> dict[str, int]:
    """Count rows across many user-owned tables using batched UNION ALL queries."""
    counts: dict[str, int] = dict.fromkeys(table_names, 0)
    for i in range(0, len(table_names), chunk_size):
        chunk = table_names[i : i + chunk_size]
        selects = [
            select(
                literal(name).label("table_name"),
                func.count().label("row_count"),
            )
            .select_from(Base.metadata.tables[name])
            .where(Base.metadata.tables[name].c.user_id == user_id)
            for name in chunk
        ]
        stmt = union_all(*selects)
        res = await session.execute(stmt)
        for row in res.all():
            counts[str(row.table_name)] = int(row.row_count or 0)
    return counts


async def _delete_table_rows(
    session: AsyncSession,
    table_name: str,
    user_id: uuid.UUID,
    *,
    known_count: int | None = None,
) -> int:
    count_before = (
        known_count
        if known_count is not None
        else await _count_table_rows(session, table_name, user_id)
    )
    if count_before == 0:
        return 0
    table = Base.metadata.tables[table_name]
    # Clear self-referencing FKs before deleting rows to satisfy ON DELETE RESTRICT/SET NULL
    if table_name == "ledger_journal_entries":
        await session.execute(
            update(table)
            .where(table.c.user_id == user_id)
            .values(reversal_of_entry_id=None)
        )
    elif table_name == "transactions":
        await session.execute(
            update(table)
            .where(table.c.user_id == user_id)
            .values(reversed_by_transaction_id=None)
        )
    elif table_name == "ai_messages":
        await session.execute(
            update(table)
            .where(table.c.user_id == user_id)
            .values(parent_message_id=None)
        )
    res = await session.execute(delete(table).where(table.c.user_id == user_id))
    rowcount = getattr(res, "rowcount", None)
    if isinstance(rowcount, int) and rowcount >= 0:
        return rowcount
    return count_before


def _job_to_response(job: AccountPurgeJob) -> PurgeJobResponse:
    return PurgeJobResponse(
        job_id=job.id,
        status=job.status,
        current_stage=job.current_stage,
        verification_passed=job.verification_passed,
        stages=[PurgeStageResult.model_validate(s) for s in (job.stages_json or [])],
        deleted_counts=dict(job.deleted_counts_json or {}),
        retained_summary=dict(job.retained_summary_json or {}),
        error_message=job.error_message,
        started_at=job.started_at,
        completed_at=job.completed_at,
    )


async def build_purge_preview(session: AsyncSession, user: User) -> PurgePreviewResponse:
    """Compute exact live record counts across all 40 user-owned tables before deletion."""
    table_counts = await _count_tables_bulk(session, ALL_USER_OWNED_TABLES, user.id)
    fin_count = sum(table_counts.get(tbl, 0) for tbl in FINANCIAL_TABLES_IN_ORDER)
    doc_count = sum(table_counts.get(tbl, 0) for tbl in DOCUMENT_TABLES_IN_ORDER)
    ai_count = sum(table_counts.get(tbl, 0) for tbl in AI_TABLES_IN_ORDER)
    sys_count = sum(table_counts.get(tbl, 0) for tbl in SYSTEM_TABLES_IN_ORDER)

    storage_keys = list(
        (
            await session.execute(
                select(DocumentRecord.storage_key).where(
                    DocumentRecord.user_id == user.id,
                    DocumentRecord.storage_key.is_not(None),
                )
            )
        )
        .scalars()
        .all()
    )

    categories = [
        PurgeCategoryCount(
            key="financial",
            label="Financial Accounts, Ledger, Cards, Loans, Investments & Planning",
            count=fin_count,
            tables=FINANCIAL_TABLES_IN_ORDER,
        ),
        PurgeCategoryCount(
            key="documents",
            label="Uploaded Documents, Statements, Receipts & Extracted Rows",
            count=doc_count,
            tables=DOCUMENT_TABLES_IN_ORDER,
        ),
        PurgeCategoryCount(
            key="ai",
            label="AI Conversations, Messages, Memory, Usage Logs & BYOK Keys",
            count=ai_count,
            tables=AI_TABLES_IN_ORDER,
        ),
        PurgeCategoryCount(
            key="system",
            label="Automations, Notifications, Devices, Trash, Preferences & Audit Logs",
            count=sys_count,
            tables=SYSTEM_TABLES_IN_ORDER,
        ),
    ]

    return PurgePreviewResponse(
        confirmation_phrase=REQUIRED_PURGE_PHRASE,
        total_records=fin_count + doc_count + ai_count + sys_count,
        categories=categories,
        storage_object_count=len(storage_keys),
        retained_notice=_RETAINED_NOTICE,
        external_notice=_EXTERNAL_NOTICE,
        backup_notice=_BACKUP_NOTICE,
    )


async def _run_purge_stages(
    session: AsyncSession,
    *,
    job: AccountPurgeJob,
    user_id: uuid.UUID,
) -> PurgeJobResponse:
    stages: list[dict[str, Any]] = []
    deleted_counts: dict[str, int] = dict(job.deleted_counts_json or {})
    storage_failed = 0

    try:
        # Stage 1: Cancel active AI generations & revoke all refresh sessions
        job.current_stage = "isolate_account"
        cancelled_gens = cancellation_registry.cancel_all_for_user(user_id)
        await session.execute(
            delete(RefreshSession).where(RefreshSession.user_id == user_id)
        )
        await session.commit()
        stages.append(
            {
                "stage": "isolate_account",
                "label": "Securing account and stopping active jobs",
                "status": "completed",
                "deleted_count": cancelled_gens,
                "note": f"Cancelled {cancelled_gens} active generation(s) and revoked sessions.",
            }
        )

        # Stage 2: Delete private Supabase Storage objects before removing metadata rows
        job.current_stage = "delete_storage"
        storage_keys = list(
            (
                await session.execute(
                    select(DocumentRecord.storage_key).where(
                        DocumentRecord.user_id == user_id,
                        DocumentRecord.storage_key.is_not(None),
                    )
                )
            )
            .scalars()
            .all()
        )
        storage_res = await delete_private_documents([str(k) for k in storage_keys if k])
        storage_failed = int(storage_res.get("failed", 0))
        stages.append(
            {
                "stage": "delete_storage",
                "label": "Removing private documents and uploads",
                "status": "completed" if storage_failed == 0 else "partial",
                "deleted_count": int(storage_res.get("deleted", 0)),
                "note": storage_res.get("note")
                or (
                    f"Removed {storage_res.get('deleted', 0)} of "
                    f"{storage_res.get('requested', 0)} object(s)."
                ),
            }
        )

        # Pre-count all 40 tables in batched UNION ALL queries so empty tables are skipped.
        pre_counts = await _count_tables_bulk(session, ALL_USER_OWNED_TABLES, user_id)

        # Stage 3: Delete document extracted rows & metadata (before transactions/accounts)
        job.current_stage = "delete_documents"
        doc_deleted = 0
        for tbl in DOCUMENT_TABLES_IN_ORDER:
            n = await _delete_table_rows(
                session, tbl, user_id, known_count=pre_counts.get(tbl, 0)
            )
            deleted_counts[tbl] = deleted_counts.get(tbl, 0) + n
            doc_deleted += n
        await session.commit()
        stages.append(
            {
                "stage": "delete_documents",
                "label": "Removing document metadata and extracted rows",
                "status": "completed",
                "deleted_count": doc_deleted,
            }
        )

        # Stage 4: Delete user preferences (may FK financial_accounts) & financial records
        job.current_stage = "delete_financial"
        pref_deleted = await _delete_table_rows(
            session, "user_preferences", user_id, known_count=pre_counts.get("user_preferences", 0)
        )
        pre_counts["user_preferences"] = 0
        deleted_counts["user_preferences"] = (
            deleted_counts.get("user_preferences", 0) + pref_deleted
        )
        fin_deleted = 0
        for tbl in FINANCIAL_TABLES_IN_ORDER:
            n = await _delete_table_rows(
                session, tbl, user_id, known_count=pre_counts.get(tbl, 0)
            )
            deleted_counts[tbl] = deleted_counts.get(tbl, 0) + n
            fin_deleted += n
        await session.commit()
        stages.append(
            {
                "stage": "delete_financial",
                "label": "Deleting financial records and ledger entries",
                "status": "completed",
                "deleted_count": fin_deleted,
            }
        )

        # Stage 5: Delete AI conversations, messages, memory, usage logs & BYOK keys
        job.current_stage = "delete_ai"
        ai_deleted = 0
        for tbl in AI_TABLES_IN_ORDER:
            n = await _delete_table_rows(
                session, tbl, user_id, known_count=pre_counts.get(tbl, 0)
            )
            deleted_counts[tbl] = deleted_counts.get(tbl, 0) + n
            ai_deleted += n
        await session.commit()
        stages.append(
            {
                "stage": "delete_ai",
                "label": "Removing AI conversations, history, and BYOK credentials",
                "status": "completed",
                "deleted_count": ai_deleted,
            }
        )

        # Stage 6: Delete automations, notifications, devices, trash, prefs, sessions, audit logs
        job.current_stage = "delete_system"
        sys_deleted = 0
        for tbl in SYSTEM_TABLES_IN_ORDER:
            n = await _delete_table_rows(
                session, tbl, user_id, known_count=pre_counts.get(tbl, 0)
            )
            deleted_counts[tbl] = deleted_counts.get(tbl, 0) + n
            sys_deleted += n
        await session.commit()
        stages.append(
            {
                "stage": "delete_system",
                "label": "Clearing integrations, background tasks, and settings",
                "status": "completed",
                "deleted_count": sys_deleted,
            }
        )

        # Stage 7: Verify zero orphaned rows remain across ALL 40 tables
        job.current_stage = "verify_deletion"
        remaining_counts = await _count_tables_bulk(session, ALL_USER_OWNED_TABLES, user_id)
        remaining_by_table = {tbl: cnt for tbl, cnt in remaining_counts.items() if cnt > 0}
        verification_ok = len(remaining_by_table) == 0 and storage_failed == 0
        stages.append(
            {
                "stage": "verify_deletion",
                "label": "Verifying zero remaining account records",
                "status": "completed" if verification_ok else "partial",
                "deleted_count": 0,
                "note": (
                    "Verified 0 remaining rows across all 40 user-owned tables."
                    if verification_ok
                    else f"Remaining rows: {remaining_by_table}; storage failures: {storage_failed}"
                ),
            }
        )

        # Stage 8: Finalize — remove user row only when database verification passed
        job.current_stage = "finalize"
        if len(remaining_by_table) == 0:
            await session.execute(delete(User).where(User.id == user_id))
            deleted_counts["users"] = deleted_counts.get("users", 0) + 1
            await session.commit()
            stages.append(
                {
                    "stage": "finalize",
                    "label": "Finalizing account removal",
                    "status": "completed",
                    "deleted_count": 1,
                }
            )
        else:
            stages.append(
                {
                    "stage": "finalize",
                    "label": "Finalizing account removal",
                    "status": "partial",
                    "deleted_count": 0,
                    "note": "Account row retained until remaining records are cleared.",
                }
            )

        job.stages_json = stages
        job.deleted_counts_json = deleted_counts
        job.verification_passed = verification_ok
        job.retained_summary_json = {
            "retained_notice": _RETAINED_NOTICE,
            "external_notice": _EXTERNAL_NOTICE,
            "backup_notice": _BACKUP_NOTICE,
            "storage_failures": storage_failed,
            "remaining_tables": remaining_by_table,
        }
        job.status = "completed" if verification_ok else "partially_completed"
        job.current_stage = "done"
        job.completed_at = datetime.now(UTC)
        job.error_message = None
        await session.commit()
        await session.refresh(job)
        return _job_to_response(job)
    except Exception as exc:
        await session.rollback()
        job.status = "failed"
        job.stages_json = stages
        job.deleted_counts_json = deleted_counts
        job.error_message = f"{type(exc).__name__}: {str(exc)[:300]}"
        await session.commit()
        await session.refresh(job)
        raise AppError(
            "Account purge was interrupted and can be safely resumed.",
            code="PURGE_INTERRUPTED",
            status_code=500,
        ) from exc


async def execute_account_purge(
    session: AsyncSession,
    *,
    user: User,
    password: str,
    confirmation_phrase: str,
    idempotency_key: str | None = None,
) -> PurgeJobResponse:
    """Phase A–E complete account data purge with reauthentication and idempotency."""
    if confirmation_phrase.strip() != REQUIRED_PURGE_PHRASE:
        raise ValidationError(
            f"Please type exactly '{REQUIRED_PURGE_PHRASE}' to confirm.",
            code="INVALID_CONFIRMATION_PHRASE",
        )

    if not verify_password(password, user.password_hash):
        raise UnauthorizedError(
            "Incorrect password. Reauthentication is required to delete account data.",
            code="REAUTH_FAILED",
        )

    idem_key = (idempotency_key or "").strip() or f"purge-{user.id}"
    existing = (
        await session.execute(
            select(AccountPurgeJob).where(
                AccountPurgeJob.user_id == user.id,
                AccountPurgeJob.idempotency_key == idem_key,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        if existing.status in {"completed", "in_progress"}:
            return _job_to_response(existing)
        return await _run_purge_stages(session, job=existing, user_id=user.id)

    now = datetime.now(UTC)
    email_hash = _hash_email(user.email)
    user_id = user.id

    job = AccountPurgeJob(
        user_id=user_id,
        email_hash=email_hash,
        idempotency_key=idem_key,
        status="in_progress",
        current_stage="isolate_account",
        started_at=now,
        stages_json=[],
        deleted_counts_json={},
        retained_summary_json={},
    )
    session.add(job)
    await session.flush()

    # Phase B: Immediately mark account purging & write durable tombstone
    user.purge_status = "purging"
    user.is_active = False
    existing_tomb = (
        await session.execute(
            select(AccountPurgeTombstone).where(AccountPurgeTombstone.user_id == user_id)
        )
    ).scalar_one_or_none()
    if existing_tomb is None:
        session.add(
            AccountPurgeTombstone(
                user_id=user_id,
                email_hash=email_hash,
                purge_job_id=job.id,
                purged_at=now,
                reason="user_requested",
            )
        )
    await session.commit()
    await session.refresh(job)

    return await _run_purge_stages(session, job=job, user_id=user_id)


async def get_purge_job_status(
    session: AsyncSession,
    *,
    job_id: uuid.UUID,
    user_id: uuid.UUID,
) -> PurgeJobResponse:
    job = (
        await session.execute(
            select(AccountPurgeJob).where(
                AccountPurgeJob.id == job_id,
                AccountPurgeJob.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if job is None:
        raise NotFoundError("Purge job not found.", code="PURGE_JOB_NOT_FOUND")
    return _job_to_response(job)


async def resume_purge_job(
    session: AsyncSession,
    *,
    job_id: uuid.UUID,
    user_id: uuid.UUID,
) -> PurgeJobResponse:
    job = (
        await session.execute(
            select(AccountPurgeJob).where(
                AccountPurgeJob.id == job_id,
                AccountPurgeJob.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if job is None:
        raise NotFoundError("Purge job not found.", code="PURGE_JOB_NOT_FOUND")
    if job.status == "completed":
        return _job_to_response(job)
    return await _run_purge_stages(session, job=job, user_id=user_id)
