"""Production-grade Bulk Actions, Safe Deletion, Soft-Delete Snapshot, and Trash engine.

Strictly enforces server-side user isolation, double-entry ledger integrity,
idempotency keys, bounded batch processing, and audit logging.
"""

from __future__ import annotations

import base64
import json
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any, Literal

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc
from app.core.errors import NotFoundError, ValidationError
from app.domains.accounts.models import FinancialAccount
from app.domains.agents.models import AIConversation, AIMemory, AIMessage
from app.domains.audit.service import record_audit_log
from app.domains.automation.models import AutomationRule
from app.domains.bills.models import Bill, BillStatus
from app.domains.budgets.models import Budget
from app.domains.bulk.models import BulkOperationJob, TrashItem
from app.domains.bulk.schemas import (
    BulkActionRequest,
    BulkActionResponse,
    BulkActionType,
    BulkItemResult,
    BulkPreviewRequest,
    BulkPreviewResponse,
    BulkResourceType,
    TrashItemResponse,
    TrashListResponse,
)
from app.domains.credit_cards.models import CreditCard
from app.domains.documents.models import DocumentExtractedItem, DocumentRecord
from app.domains.goals.models import FinancialGoal
from app.domains.insurance.models import InsurancePolicy
from app.domains.investments.models import InvestmentHolding, InvestmentTransaction
from app.domains.loans.models import Loan, LoanStatus
from app.domains.net_worth.models import NetWorthSnapshot
from app.domains.notifications.models import Notification
from app.domains.subscriptions.models import Subscription
from app.domains.tax.models import TaxRecord
from app.domains.transactions.models import Transaction, TransactionStatus
from app.domains.transactions.service import reverse_transaction

BATCH_SIZE = 25
MAX_BULK_ITEMS = 500
TRASH_RETENTION_DAYS = 30
TYPED_CONFIRM_THRESHOLD = 25

# Maps every resource type to its SQLAlchemy ORM model
_MODEL_MAP: dict[BulkResourceType, Any] = {
    BulkResourceType.TRANSACTIONS: Transaction,
    BulkResourceType.ACCOUNTS: FinancialAccount,
    BulkResourceType.CREDIT_CARDS: CreditCard,
    BulkResourceType.LOANS: Loan,
    BulkResourceType.SUBSCRIPTIONS: Subscription,
    BulkResourceType.BILLS: Bill,
    BulkResourceType.BUDGETS: Budget,
    BulkResourceType.GOALS: FinancialGoal,
    BulkResourceType.INVESTMENTS: InvestmentHolding,
    BulkResourceType.TAX_RECORDS: TaxRecord,
    BulkResourceType.INSURANCE_POLICIES: InsurancePolicy,
    BulkResourceType.DOCUMENTS: DocumentRecord,
    BulkResourceType.NOTIFICATIONS: Notification,
    BulkResourceType.AI_CONVERSATIONS: AIConversation,
    BulkResourceType.AI_MEMORIES: AIMemory,
    BulkResourceType.AUTOMATION_RULES: AutomationRule,
    BulkResourceType.NET_WORTH_SNAPSHOTS: NetWorthSnapshot,
}

_ARCHIVE_ONLY_TYPES = {
    BulkResourceType.ACCOUNTS,
    BulkResourceType.CREDIT_CARDS,
    BulkResourceType.LOANS,
}


def _serialize_value(val: Any) -> Any:
    if isinstance(val, uuid.UUID):
        return str(val)
    if isinstance(val, datetime):
        return ensure_utc(val).isoformat()
    if isinstance(val, date):
        return val.isoformat()
    if isinstance(val, Decimal):
        return str(val)
    return val


def _row_to_dict(row: Any) -> dict[str, Any]:
    return {
        col.name: _serialize_value(getattr(row, col.name))
        for col in row.__table__.columns
    }


def _deserialize_for_model(model_cls: Any, data: dict[str, Any]) -> dict[str, Any]:
    import sqlalchemy as sa

    out: dict[str, Any] = {}
    for col in model_cls.__table__.columns:
        if col.name not in data:
            continue
        raw = data[col.name]
        if raw is None:
            out[col.name] = None
            continue
        col_type = col.type
        if isinstance(col_type, sa.Uuid):
            out[col.name] = uuid.UUID(str(raw))
        elif isinstance(col_type, sa.DateTime):
            dt = datetime.fromisoformat(str(raw))
            out[col.name] = dt if dt.tzinfo else dt.replace(tzinfo=UTC)
        elif isinstance(col_type, sa.Date):
            out[col.name] = date.fromisoformat(str(raw)[:10])
        elif isinstance(col_type, sa.Numeric):
            out[col.name] = Decimal(str(raw))
        else:
            out[col.name] = raw
    return out


def _display_meta(rt: BulkResourceType, row: Any) -> tuple[str, str | None]:
    if rt == BulkResourceType.SUBSCRIPTIONS:
        return str(row.provider), f"{row.billing_cycle} · {row.amount} {row.currency}"
    if rt == BulkResourceType.BILLS:
        return str(row.title), f"Due {row.due_date} · {row.amount} {row.currency}"
    if rt == BulkResourceType.BUDGETS:
        return str(row.name), f"{row.period} · {row.amount_limit} {row.currency}"
    if rt == BulkResourceType.GOALS:
        return str(row.name), f"Target {row.target_amount} {row.currency}"
    if rt == BulkResourceType.INVESTMENTS:
        return str(row.name), f"{row.asset_class} · qty {row.quantity}"
    if rt == BulkResourceType.TAX_RECORDS:
        return str(row.title), f"{row.financial_year} · {row.record_type}"
    if rt == BulkResourceType.INSURANCE_POLICIES:
        return (
            f"{row.insurer} — {row.policy_name}",
            f"{row.policy_type} · {row.policy_number_masked}",
        )
    if rt == BulkResourceType.DOCUMENTS:
        return str(row.filename), f"{row.file_format} · {row.document_category}"
    if rt == BulkResourceType.NOTIFICATIONS:
        return str(row.title), str(row.category)
    if rt == BulkResourceType.AI_CONVERSATIONS:
        return str(row.title), "AI Conversation"
    if rt == BulkResourceType.AI_MEMORIES:
        return str(row.key), str(row.category)
    if rt == BulkResourceType.AUTOMATION_RULES:
        return str(row.name), str(row.workflow_type)
    if rt == BulkResourceType.NET_WORTH_SNAPSHOTS:
        return f"Snapshot {row.snapshot_date}", f"{row.net_worth} {row.currency}"
    if rt == BulkResourceType.ACCOUNTS:
        return str(row.name), f"{row.account_type} · {row.subtype}"
    if rt == BulkResourceType.CREDIT_CARDS:
        return f"{row.issuer} {row.card_name} ••{row.last4}", f"Limit {row.credit_limit}"
    if rt == BulkResourceType.LOANS:
        return f"{row.lender} {row.loan_name}", f"{row.loan_type} · {row.outstanding_principal}"
    if rt == BulkResourceType.TRANSACTIONS:
        return str(row.description), f"{row.tx_type} · {row.amount} {row.currency}"
    return f"{rt.value} {row.id}", None


def _resolve_strategy(
    rt: BulkResourceType, action: BulkActionType
) -> Literal["reverse", "archive", "soft_delete", "permanent_delete", "mark_read", "restore"]:
    if action == BulkActionType.MARK_READ:
        return "mark_read"
    if action == BulkActionType.RESTORE:
        return "restore"
    if action == BulkActionType.PERMANENT_DELETE:
        return "permanent_delete"
    if rt == BulkResourceType.TRANSACTIONS:
        return "reverse"
    if rt in _ARCHIVE_ONLY_TYPES:
        return "archive"
    if action == BulkActionType.ARCHIVE:
        return "archive"
    return "soft_delete"


async def _query_target_rows(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    rt: BulkResourceType,
    ids: list[uuid.UUID],
    select_all_matching: bool,
    filters: dict[str, Any],
) -> list[Any]:
    model = _MODEL_MAP[rt]
    stmt = select(model).where(model.user_id == user_id)

    if select_all_matching:
        if rt == BulkResourceType.TRANSACTIONS:
            if filters.get("tx_type"):
                stmt = stmt.where(Transaction.tx_type == str(filters["tx_type"]))
            if filters.get("status"):
                stmt = stmt.where(Transaction.status == str(filters["status"]))
            if filters.get("search"):
                q = f"%{str(filters['search']).strip().lower()}%"
                stmt = stmt.where(
                    or_(
                        func.lower(Transaction.description).like(q),
                        func.lower(func.coalesce(Transaction.merchant, "")).like(q),
                    )
                )
        elif rt == BulkResourceType.NOTIFICATIONS:
            if filters.get("category"):
                stmt = stmt.where(Notification.category == str(filters["category"]))
            if filters.get("unread_only"):
                stmt = stmt.where(Notification.is_read.is_(False))
        elif rt == BulkResourceType.TAX_RECORDS and filters.get("financial_year"):
            stmt = stmt.where(TaxRecord.financial_year == str(filters["financial_year"]))
        stmt = stmt.limit(MAX_BULK_ITEMS)
    else:
        if not ids:
            return []
        stmt = stmt.where(model.id.in_(ids[:MAX_BULK_ITEMS]))

    return list((await session.execute(stmt)).scalars().all())


def _is_row_eligible(
    rt: BulkResourceType,
    strategy: str,
    row: Any,
) -> tuple[bool, str | None]:
    if rt == BulkResourceType.TRANSACTIONS and strategy == "reverse":
        if row.status == TransactionStatus.REVERSED.value:
            return False, "Already reversed"
        return True, None
    if rt == BulkResourceType.ACCOUNTS:
        if strategy == "archive" and not row.is_active:
            return False, "Already archived"
        if strategy == "restore" and row.is_active:
            return False, "Already active"
        return True, None
    if rt == BulkResourceType.CREDIT_CARDS:
        if strategy == "archive" and not row.is_active:
            return False, "Already archived"
        if strategy == "restore" and row.is_active:
            return False, "Already active"
        return True, None
    if rt == BulkResourceType.LOANS:
        if strategy == "archive" and row.status == LoanStatus.CLOSED.value:
            return False, "Already closed"
        if strategy == "restore" and row.status == LoanStatus.ACTIVE.value:
            return False, "Already active"
        return True, None
    if rt == BulkResourceType.BILLS and strategy == "soft_delete":
        if row.status == BillStatus.PAID.value or row.paid_transaction_id is not None:
            return False, "Linked to posted payment transaction"
        return True, None
    if rt == BulkResourceType.AUTOMATION_RULES and strategy == "soft_delete":
        if row.workflow_type == "ai_action":
            return False, "Internal AI approval anchor rule cannot be deleted"
        return True, None
    if rt == BulkResourceType.NOTIFICATIONS and strategy == "mark_read":
        if row.is_read:
            return False, "Already marked read"
        return True, None
    return True, None


async def preview_bulk_action(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: BulkPreviewRequest,
) -> BulkPreviewResponse:
    """Compute exact server-verified counts, strategy, and warnings before destructive actions."""
    rt = payload.resource_type
    strategy = _resolve_strategy(rt, payload.action)
    rows = await _query_target_rows(
        session,
        user_id=user_id,
        rt=rt,
        ids=payload.ids,
        select_all_matching=payload.select_all_matching,
        filters=payload.filters,
    )

    eligible = 0
    skip_reasons: dict[str, int] = {}
    for row in rows:
        ok, reason = _is_row_eligible(rt, strategy, row)
        if ok:
            eligible += 1
        elif reason:
            skip_reasons[reason] = skip_reasons.get(reason, 0) + 1

    ineligible = len(rows) - eligible
    warnings = [f"{cnt} skipped: {rsn}" for rsn, cnt in skip_reasons.items()]

    if strategy == "reverse":
        explanation = (
            "Posted transactions are never physically deleted. Each eligible entry will get "
            "a balanced reversal journal entry to preserve accounting history and audit trails."
        )
        is_reversible = False
    elif strategy == "archive":
        explanation = (
            "These financial records preserve ledger history and will be archived/closed "
            "instead of deleted. You can restore them later."
        )
        is_reversible = True
    elif strategy == "soft_delete":
        explanation = (
            f"Eligible records will move to Trash for {TRASH_RETENTION_DAYS} days "
            "with snapshots preserved so you can restore them anytime."
        )
        is_reversible = True
    elif strategy == "mark_read":
        explanation = "Selected notifications will be marked as read."
        is_reversible = True
    elif strategy == "restore":
        explanation = "Archived records will be reactivated."
        is_reversible = True
    else:
        explanation = "Selected records will be permanently deleted. This cannot be undone."
        is_reversible = False

    requires_typed = (strategy == "permanent_delete") or (
        strategy in {"reverse", "soft_delete"} and eligible >= TYPED_CONFIRM_THRESHOLD
    )

    return BulkPreviewResponse(
        resource_type=rt,
        action=payload.action,
        strategy=strategy,
        total_matched=len(rows),
        eligible_count=eligible,
        ineligible_count=ineligible,
        is_reversible=is_reversible,
        requires_typed_confirmation=requires_typed,
        explanation=explanation,
        warnings=warnings,
    )


def _format_job_response(job: BulkOperationJob, strategy: str) -> BulkActionResponse:
    parts: list[str] = []
    if job.succeeded_count:
        parts.append(f"{job.succeeded_count} succeeded")
    if job.skipped_count:
        parts.append(f"{job.skipped_count} skipped")
    if job.failed_count:
        parts.append(f"{job.failed_count} failed")
    summary = ", ".join(parts) if parts else "No eligible records affected."
    return BulkActionResponse(
        job_id=job.id,
        status=job.status,  # type: ignore[arg-type]
        resource_type=job.resource_type,
        action=job.action,
        strategy=strategy,
        total_count=job.total_count,
        succeeded_count=job.succeeded_count,
        skipped_count=job.skipped_count,
        failed_count=job.failed_count,
        results=[BulkItemResult.model_validate(r) for r in (job.item_results_json or [])],
        message=summary,
    )


async def _snapshot_with_children(
    session: AsyncSession, rt: BulkResourceType, row: Any
) -> tuple[dict[str, Any], dict[str, Any]]:
    snap: dict[str, Any] = {"row": _row_to_dict(row)}
    parents: dict[str, Any] = {}

    if rt == BulkResourceType.INVESTMENTS:
        children = list(
            (
                await session.execute(
                    select(InvestmentTransaction).where(
                        InvestmentTransaction.holding_id == row.id,
                        InvestmentTransaction.user_id == row.user_id,
                    )
                )
            )
            .scalars()
            .all()
        )
        snap["children"] = [_row_to_dict(c) for c in children]
        if row.account_id:
            parents["account_id"] = str(row.account_id)
    elif rt == BulkResourceType.AI_CONVERSATIONS:
        msgs = list(
            (
                await session.execute(
                    select(AIMessage).where(
                        AIMessage.conversation_id == row.id,
                        AIMessage.user_id == row.user_id,
                    )
                )
            )
            .scalars()
            .all()
        )
        snap["children"] = [_row_to_dict(m) for m in msgs]
    elif rt == BulkResourceType.DOCUMENTS:
        items = list(
            (
                await session.execute(
                    select(DocumentExtractedItem).where(
                        DocumentExtractedItem.document_id == row.id,
                        DocumentExtractedItem.user_id == row.user_id,
                    )
                )
            )
            .scalars()
            .all()
        )
        snap["children"] = [_row_to_dict(it) for it in items]
    elif rt == BulkResourceType.BUDGETS and row.expense_account_id:
        parents["expense_account_id"] = str(row.expense_account_id)
    elif rt == BulkResourceType.GOALS and row.linked_account_id:
        parents["linked_account_id"] = str(row.linked_account_id)
    elif rt == BulkResourceType.BILLS:
        if row.source_account_id:
            parents["source_account_id"] = str(row.source_account_id)
        if row.expense_account_id:
            parents["expense_account_id"] = str(row.expense_account_id)

    return snap, parents


async def execute_bulk_action(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: BulkActionRequest,
    idempotency_key: str | None = None,
) -> BulkActionResponse:
    """Execute a safe, idempotent, audited bulk action across eligible owned records."""
    rt = payload.resource_type
    strategy = _resolve_strategy(rt, payload.action)
    idem = (idempotency_key or f"bulk-{uuid.uuid4()}").strip()[:128]

    existing = (
        await session.execute(
            select(BulkOperationJob).where(
                BulkOperationJob.user_id == user_id,
                BulkOperationJob.idempotency_key == idem,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        return _format_job_response(existing, strategy)

    if strategy == "permanent_delete" and not payload.confirm_permanent:
        raise ValidationError(
            "Permanent deletion requires explicit confirmation.",
            code="PERMANENT_CONFIRM_REQUIRED",
        )

    rows = await _query_target_rows(
        session,
        user_id=user_id,
        rt=rt,
        ids=payload.ids,
        select_all_matching=payload.select_all_matching,
        filters=payload.filters,
    )

    now = datetime.now(UTC)
    job = BulkOperationJob(
        user_id=user_id,
        idempotency_key=idem,
        resource_type=rt.value,
        action=payload.action.value,
        selection_mode="filter" if payload.select_all_matching else "ids",
        status="processing",
        total_count=len(rows),
        started_at=now,
    )
    session.add(job)
    await session.flush()

    results: list[dict[str, Any]] = []
    succeeded = 0
    skipped = 0
    failed = 0

    for row in rows:
        label, subtitle = _display_meta(rt, row)
        row_id_str = str(row.id)
        ok, skip_reason = _is_row_eligible(rt, strategy, row)
        if not ok:
            skipped += 1
            results.append(
                {"id": row_id_str, "status": "skipped", "reason": skip_reason, "label": label}
            )
            continue

        try:
            if rt == BulkResourceType.TRANSACTIONS and strategy == "reverse":
                await reverse_transaction(
                    session,
                    user_id=user_id,
                    transaction_id=row.id,
                    reason=payload.reason or "Bulk reversal",
                )
            elif strategy == "archive":
                if rt in {BulkResourceType.ACCOUNTS, BulkResourceType.CREDIT_CARDS}:
                    row.is_active = False
                elif rt == BulkResourceType.LOANS:
                    row.status = LoanStatus.CLOSED.value
                await session.flush()
            elif strategy == "restore":
                if rt in {BulkResourceType.ACCOUNTS, BulkResourceType.CREDIT_CARDS}:
                    row.is_active = True
                elif rt == BulkResourceType.LOANS:
                    row.status = LoanStatus.ACTIVE.value
                await session.flush()
            elif strategy == "mark_read" and rt == BulkResourceType.NOTIFICATIONS:
                row.is_read = True
                await session.flush()
            elif strategy == "soft_delete":
                snapshot, parents = await _snapshot_with_children(session, rt, row)
                session.add(
                    TrashItem(
                        user_id=user_id,
                        resource_type=rt.value,
                        resource_id=row.id,
                        display_title=label[:255],
                        display_subtitle=subtitle[:255] if subtitle else None,
                        snapshot_json=snapshot,
                        parent_refs_json=parents,
                        deleted_by_user_id=user_id,
                        deleted_at=now,
                        expires_at=now + timedelta(days=TRASH_RETENTION_DAYS),
                        bulk_job_id=job.id,
                    )
                )
                await session.delete(row)
                await session.flush()
            else:
                skipped += 1
                results.append(
                    {
                        "id": row_id_str,
                        "status": "skipped",
                        "reason": "Unsupported action for this resource type",
                        "label": label,
                    }
                )
                continue

            succeeded += 1
            results.append(
                {"id": row_id_str, "status": "succeeded", "reason": None, "label": label}
            )
        except Exception as exc:
            failed += 1
            results.append(
                {
                    "id": row_id_str,
                    "status": "failed",
                    "reason": str(exc)[:200],
                    "label": label,
                }
            )

    job.succeeded_count = succeeded
    job.skipped_count = skipped
    job.failed_count = failed
    job.item_results_json = results[:MAX_BULK_ITEMS]
    job.status = (
        "partial_failure"
        if failed > 0 and succeeded > 0
        else ("failed" if failed > 0 and succeeded == 0 else "completed")
    )
    job.completed_at = datetime.now(UTC)

    await record_audit_log(
        session,
        user_id=user_id,
        action=f"bulk.{payload.action.value}",
        resource_type=rt.value,
        resource_id=job.id,
        details={
            "strategy": strategy,
            "total": job.total_count,
            "succeeded": succeeded,
            "skipped": skipped,
            "failed": failed,
        },
    )
    await session.commit()
    return _format_job_response(job, strategy)


async def get_bulk_job(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    job_id: uuid.UUID,
) -> BulkActionResponse:
    job = (
        await session.execute(
            select(BulkOperationJob).where(
                BulkOperationJob.id == job_id,
                BulkOperationJob.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if job is None:
        raise NotFoundError("Bulk job not found.", code="BULK_JOB_NOT_FOUND")
    strategy = _resolve_strategy(BulkResourceType(job.resource_type), BulkActionType(job.action))
    return _format_job_response(job, strategy)


def _encode_trash_cursor(deleted_at: datetime, item_id: uuid.UUID) -> str:
    payload = {"t": ensure_utc(deleted_at).isoformat(), "id": str(item_id)}
    return base64.urlsafe_b64encode(json.dumps(payload).encode("utf-8")).decode("ascii")


def _decode_trash_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        data = json.loads(base64.urlsafe_b64decode(cursor.encode("ascii")).decode("utf-8"))
        return ensure_utc(datetime.fromisoformat(data["t"])), uuid.UUID(data["id"])
    except Exception as exc:
        raise ValidationError("Invalid trash pagination cursor.", code="INVALID_CURSOR") from exc


async def list_trash_items(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    resource_type: str | None = None,
    search: str | None = None,
    cursor: str | None = None,
    limit: int = 30,
) -> TrashListResponse:
    page_size = max(1, min(limit, 100))
    base_where = [TrashItem.user_id == user_id]
    if resource_type:
        base_where.append(TrashItem.resource_type == resource_type.strip())
    if search and search.strip():
        q = f"%{search.strip().lower()}%"
        base_where.append(func.lower(TrashItem.display_title).like(q))

    total = int(
        (
            await session.execute(
                select(func.count()).select_from(TrashItem).where(*base_where)
            )
        ).scalar_one()
    )

    stmt = select(TrashItem).where(*base_where)
    if cursor:
        cur_ts, cur_id = _decode_trash_cursor(cursor)
        stmt = stmt.where(
            or_(
                TrashItem.deleted_at < cur_ts,
                and_(TrashItem.deleted_at == cur_ts, TrashItem.id < cur_id),
            )
        )
    rows = list(
        (
            await session.execute(
                stmt.order_by(TrashItem.deleted_at.desc(), TrashItem.id.desc()).limit(page_size + 1)
            )
        )
        .scalars()
        .all()
    )
    has_more = len(rows) > page_size
    page_rows = rows[:page_size]
    next_cursor = (
        _encode_trash_cursor(page_rows[-1].deleted_at, page_rows[-1].id)
        if has_more and page_rows
        else None
    )
    return TrashListResponse(
        items=[
            TrashItemResponse(
                id=r.id,
                resource_type=r.resource_type,
                resource_id=r.resource_id,
                display_title=r.display_title,
                display_subtitle=r.display_subtitle,
                deleted_at=ensure_utc(r.deleted_at),
                expires_at=ensure_utc(r.expires_at),
            )
            for r in page_rows
        ],
        total_count=total,
        next_cursor=next_cursor,
        has_more=has_more,
    )


async def restore_trash_items(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    trash_ids: list[uuid.UUID],
) -> BulkActionResponse:
    """Restore selected Trash items with original UUIDs and parent FK validation."""
    items = list(
        (
            await session.execute(
                select(TrashItem).where(
                    TrashItem.user_id == user_id,
                    TrashItem.id.in_(trash_ids[:MAX_BULK_ITEMS]),
                )
            )
        )
        .scalars()
        .all()
    )
    now = datetime.now(UTC)
    job = BulkOperationJob(
        user_id=user_id,
        idempotency_key=f"restore-{uuid.uuid4()}",
        resource_type="trash",
        action="restore",
        selection_mode="ids",
        status="processing",
        total_count=len(items),
        started_at=now,
    )
    session.add(job)
    await session.flush()

    results: list[dict[str, Any]] = []
    succeeded = 0
    failed = 0

    for item in items:
        try:
            rt = BulkResourceType(item.resource_type)
            model_cls = _MODEL_MAP[rt]
            snap = item.snapshot_json or {}
            row_data = _deserialize_for_model(model_cls, dict(snap.get("row") or {}))
            row_data["user_id"] = user_id  # Server-enforced owner

            # Validate optional linked parent accounts; clear if parent no longer exists
            for fk_field in (
                "account_id",
                "expense_account_id",
                "linked_account_id",
                "source_account_id",
            ):
                fk_val = row_data.get(fk_field)
                if fk_val is not None:
                    exists = (
                        await session.execute(
                            select(FinancialAccount.id).where(
                                FinancialAccount.id == fk_val,
                                FinancialAccount.user_id == user_id,
                            )
                        )
                    ).scalar_one_or_none()
                    if exists is None:
                        row_data[fk_field] = None

            restored = model_cls(**row_data)
            session.add(restored)
            await session.flush()

            # Restore child rows where captured
            children = snap.get("children") or []
            if rt == BulkResourceType.INVESTMENTS:
                for ch in children:
                    ch_data = _deserialize_for_model(InvestmentTransaction, dict(ch))
                    ch_data["user_id"] = user_id
                    session.add(InvestmentTransaction(**ch_data))
            elif rt == BulkResourceType.AI_CONVERSATIONS:
                for ch in children:
                    ch_data = _deserialize_for_model(AIMessage, dict(ch))
                    ch_data["user_id"] = user_id
                    session.add(AIMessage(**ch_data))
            elif rt == BulkResourceType.DOCUMENTS:
                for ch in children:
                    ch_data = _deserialize_for_model(DocumentExtractedItem, dict(ch))
                    ch_data["user_id"] = user_id
                    session.add(DocumentExtractedItem(**ch_data))

            await session.delete(item)
            await session.flush()
            succeeded += 1
            results.append(
                {
                    "id": str(item.id),
                    "status": "succeeded",
                    "reason": None,
                    "label": item.display_title,
                }
            )
        except Exception as exc:
            failed += 1
            results.append(
                {
                    "id": str(item.id),
                    "status": "failed",
                    "reason": str(exc)[:200],
                    "label": item.display_title,
                }
            )

    job.succeeded_count = succeeded
    job.failed_count = failed
    job.item_results_json = results
    job.status = (
        "partial_failure"
        if failed > 0 and succeeded > 0
        else ("failed" if failed > 0 and succeeded == 0 else "completed")
    )
    job.completed_at = datetime.now(UTC)

    await record_audit_log(
        session,
        user_id=user_id,
        action="trash.restore",
        resource_type="trash",
        resource_id=job.id,
        details={"total": len(items), "succeeded": succeeded, "failed": failed},
    )
    await session.commit()
    return _format_job_response(job, "restore")


async def purge_trash_items(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    trash_ids: list[uuid.UUID] | None,
    confirm_permanent: bool,
) -> BulkActionResponse:
    """Permanently delete Trash items (or Empty Trash when trash_ids is None)."""
    if not confirm_permanent:
        raise ValidationError(
            "Permanent deletion requires explicit confirmation.",
            code="PERMANENT_CONFIRM_REQUIRED",
        )
    stmt = select(TrashItem).where(TrashItem.user_id == user_id)
    if trash_ids is not None:
        stmt = stmt.where(TrashItem.id.in_(trash_ids[:MAX_BULK_ITEMS]))
    items = list((await session.execute(stmt)).scalars().all())

    now = datetime.now(UTC)
    job = BulkOperationJob(
        user_id=user_id,
        idempotency_key=f"purge-{uuid.uuid4()}",
        resource_type="trash",
        action="permanent_delete",
        selection_mode="filter" if trash_ids is None else "ids",
        status="completed",
        total_count=len(items),
        succeeded_count=len(items),
        started_at=now,
        completed_at=now,
    )
    session.add(job)
    results: list[dict[str, Any]] = []
    for item in items:
        results.append(
            {
                "id": str(item.id),
                "status": "succeeded",
                "reason": None,
                "label": item.display_title,
            }
        )
        await session.delete(item)
    job.item_results_json = results[:MAX_BULK_ITEMS]

    await record_audit_log(
        session,
        user_id=user_id,
        action="trash.empty" if trash_ids is None else "trash.permanent_delete",
        resource_type="trash",
        resource_id=job.id,
        details={"purged_count": len(items)},
    )
    await session.commit()
    return _format_job_response(job, "permanent_delete")
