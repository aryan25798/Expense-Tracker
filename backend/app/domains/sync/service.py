"""Server-authoritative sync push (idempotent batch) and delta pull services."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc
from app.core.errors import AppError
from app.domains.accounts.service import list_accounts
from app.domains.audit.service import record_audit_log
from app.domains.auth.models import User
from app.domains.purge.models import AccountPurgeTombstone
from app.domains.sync.schemas import (
    SyncPullResponse,
    SyncPushAck,
    SyncPushRequest,
    SyncPushResponse,
)
from app.domains.transactions.models import Transaction
from app.domains.transactions.schemas import TransactionCreateRequest
from app.domains.transactions.service import (
    _hydrate_transactions,
    create_transaction,
    reverse_transaction,
)


async def process_sync_push(
    session: AsyncSession,
    *,
    user: User,
    payload: SyncPushRequest,
) -> SyncPushResponse:
    """Ingest a batch of offline outbox mutations with per-item acks & conflict reporting."""
    user_id = user.id
    tombstone = (
        await session.execute(
            select(AccountPurgeTombstone).where(AccountPurgeTombstone.user_id == user_id)
        )
    ).scalar_one_or_none()
    if tombstone is not None or getattr(user, "purge_status", "active") != "active":
        raise AppError(
            "This account has been purged. Local queued changes cannot be synced.",
            code="ACCOUNT_PURGED",
            status_code=410,
        )
    results: list[SyncPushAck] = []
    acked_count = 0
    conflict_count = 0

    for item in payload.items:
        try:
            if item.operation == "create":
                tx_req = TransactionCreateRequest.model_validate(item.payload)
                tx = await create_transaction(
                    session,
                    user_id=user_id,
                    payload=tx_req,
                    idempotency_key=item.idempotency_key,
                )
                results.append(
                    SyncPushAck(
                        client_mutation_id=item.client_mutation_id,
                        idempotency_key=item.idempotency_key,
                        status="acked",
                        server_entity_id=tx.id,
                    )
                )
                acked_count += 1
            elif item.operation == "reverse":
                tx_id = uuid.UUID(str(item.payload["transaction_id"]))
                reason = str(item.payload.get("reason") or "Offline reversal")
                rev_tx = await reverse_transaction(
                    session,
                    user_id=user_id,
                    transaction_id=tx_id,
                    reason=reason,
                )
                results.append(
                    SyncPushAck(
                        client_mutation_id=item.client_mutation_id,
                        idempotency_key=item.idempotency_key,
                        status="acked",
                        server_entity_id=rev_tx.id,
                    )
                )
                acked_count += 1
        except AppError as exc:
            await session.rollback()
            results.append(
                SyncPushAck(
                    client_mutation_id=item.client_mutation_id,
                    idempotency_key=item.idempotency_key,
                    status="conflict",
                    conflict_reason=exc.message,
                )
            )
            conflict_count += 1
        except Exception as exc:
            await session.rollback()
            results.append(
                SyncPushAck(
                    client_mutation_id=item.client_mutation_id,
                    idempotency_key=item.idempotency_key,
                    status="error",
                    conflict_reason=str(exc)[:300],
                )
            )

    await record_audit_log(
        session,
        user_id=user_id,
        action="sync.push",
        resource_type="sync_batch",
        details={"total": len(payload.items), "acked": acked_count, "conflicts": conflict_count},
    )
    await session.commit()

    return SyncPushResponse(server_timestamp=datetime.now(UTC), results=results)


async def process_sync_pull(
    session: AsyncSession,
    *,
    user: User,
    since: datetime | None = None,
    limit: int = 100,
) -> SyncPullResponse:
    """Return authoritative account balances and delta transactions updated since `since`."""
    page_size = max(1, min(limit, 200))
    acc_summary = await list_accounts(session, user_id=user.id)

    stmt = select(Transaction).where(Transaction.user_id == user.id)
    if since is not None:
        stmt = stmt.where(Transaction.updated_at >= ensure_utc(since))
    stmt = stmt.order_by(Transaction.updated_at.asc(), Transaction.id.asc()).limit(page_size + 1)

    rows = list((await session.execute(stmt)).scalars().all())
    has_more = len(rows) > page_size
    page_rows = rows[:page_size]
    hydrated = await _hydrate_transactions(session, user_id=user.id, txs=page_rows)

    return SyncPullResponse(
        server_timestamp=datetime.now(UTC),
        accounts=acc_summary.accounts,
        summaries=acc_summary.summaries,
        transactions=hydrated,
        has_more=has_more,
    )
