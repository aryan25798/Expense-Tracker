"""Transactions domain service enforcing double-entry rules, idempotency, and reversals."""

from __future__ import annotations

import base64
import json
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc
from app.core.errors import ConflictError, NotFoundError, ValidationError
from app.core.money import SCALE, Money
from app.core.security import hash_payload
from app.domains.accounts.models import AccountType, FinancialAccount
from app.domains.audit.service import record_audit_log
from app.domains.ledger.models import LedgerJournalEntry, LedgerPosting, PostingDirection
from app.domains.ledger.schemas import PostingInput, PostingResponse
from app.domains.ledger.service import post_journal_entry
from app.domains.transactions.models import (
    IdempotencyRecord,
    Transaction,
    TransactionStatus,
    TransactionType,
)
from app.domains.transactions.schemas import (
    TransactionCreateRequest,
    TransactionListResponse,
    TransactionResponse,
)

_IDEMPOTENCY_ENDPOINT = "POST /api/v1/transactions"
_IDEMPOTENCY_TTL = timedelta(hours=24)


def _encode_cursor(occurred_at: datetime, tx_id: uuid.UUID) -> str:
    payload = {"t": ensure_utc(occurred_at).isoformat(), "id": str(tx_id)}
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii")


def _decode_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode("ascii"))
        data = json.loads(raw.decode("utf-8"))
        occurred = ensure_utc(datetime.fromisoformat(data["t"]))
        tx_id = uuid.UUID(data["id"])
        return occurred, tx_id
    except Exception as exc:
        raise ValidationError("Invalid pagination cursor.", code="INVALID_CURSOR") from exc


def _validate_account_pairing(
    tx_type: TransactionType,
    source: FinancialAccount,
    destination: FinancialAccount,
) -> None:
    """Enforce accounting invariants for every supported transaction type."""
    if source.id == destination.id:
        raise ValidationError(
            "Source and destination accounts must be distinct.",
            code="SAME_ACCOUNT_TRANSFER",
        )

    src_type = source.account_type
    dst_type = destination.account_type

    if tx_type in {
        TransactionType.EXPENSE,
        TransactionType.FEE,
        TransactionType.CREDIT_CARD_PURCHASE,
    }:
        if dst_type != AccountType.EXPENSE.value:
            raise ValidationError(
                f"{tx_type.value} requires an expense destination account.",
                code="INVALID_DESTINATION_ACCOUNT_TYPE",
            )
        if src_type not in {AccountType.ASSET.value, AccountType.LIABILITY.value}:
            raise ValidationError(
                f"{tx_type.value} requires an asset or liability source account.",
                code="INVALID_SOURCE_ACCOUNT_TYPE",
            )
    elif tx_type in {TransactionType.INCOME, TransactionType.INTEREST}:
        if src_type != AccountType.INCOME.value:
            raise ValidationError(
                f"{tx_type.value} requires an income source account.",
                code="INVALID_SOURCE_ACCOUNT_TYPE",
            )
        if dst_type != AccountType.ASSET.value:
            raise ValidationError(
                f"{tx_type.value} requires an asset destination account.",
                code="INVALID_DESTINATION_ACCOUNT_TYPE",
            )
    elif tx_type in {
        TransactionType.TRANSFER,
        TransactionType.CASH_DEPOSIT,
        TransactionType.CASH_WITHDRAWAL,
    }:
        if src_type != AccountType.ASSET.value or dst_type != AccountType.ASSET.value:
            raise ValidationError(
                f"{tx_type.value} requires both source and destination to be asset accounts.",
                code="INVALID_TRANSFER_ACCOUNT_TYPE",
            )
    elif tx_type == TransactionType.CREDIT_CARD_PAYMENT:
        # Settling a credit card liability reduces asset & liability — never double-counts expense.
        if src_type != AccountType.ASSET.value:
            raise ValidationError(
                "credit_card_payment requires an asset source account.",
                code="INVALID_SOURCE_ACCOUNT_TYPE",
            )
        if dst_type != AccountType.LIABILITY.value:
            raise ValidationError(
                "credit_card_payment requires a liability destination account.",
                code="INVALID_DESTINATION_ACCOUNT_TYPE",
            )
    elif tx_type == TransactionType.REFUND:
        if src_type != AccountType.EXPENSE.value:
            raise ValidationError(
                "refund requires an expense source account.",
                code="INVALID_SOURCE_ACCOUNT_TYPE",
            )
        if dst_type not in {AccountType.ASSET.value, AccountType.LIABILITY.value}:
            raise ValidationError(
                "refund requires an asset or liability destination account.",
                code="INVALID_DESTINATION_ACCOUNT_TYPE",
            )
    elif tx_type == TransactionType.REVERSAL:
        raise ValidationError(
            "Use POST /transactions/{id}/reverse to create reversal entries.",
            code="USE_REVERSE_ENDPOINT",
        )


async def _hydrate_transactions(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    txs: list[Transaction],
) -> list[TransactionResponse]:
    if not txs:
        return []

    tx_ids = [tx.id for tx in txs]
    entries_result = await session.execute(
        select(LedgerJournalEntry).where(
            LedgerJournalEntry.user_id == user_id,
            LedgerJournalEntry.transaction_id.in_(tx_ids),
        )
    )
    entries_by_tx: dict[uuid.UUID, LedgerJournalEntry] = {
        entry.transaction_id: entry
        for entry in entries_result.scalars().all()
        if entry.transaction_id is not None
    }

    account_ids: set[uuid.UUID] = set()
    for entry in entries_by_tx.values():
        for posting in entry.postings:
            account_ids.add(posting.account_id)

    account_names: dict[uuid.UUID, str] = {}
    if account_ids:
        acc_rows = (
            await session.execute(
                select(FinancialAccount.id, FinancialAccount.name).where(
                    FinancialAccount.user_id == user_id,
                    FinancialAccount.id.in_(account_ids),
                )
            )
        ).all()
        account_names = {row[0]: row[1] for row in acc_rows}

    responses: list[TransactionResponse] = []
    for tx in txs:
        journal_entry = entries_by_tx.get(tx.id)
        posting_items: list[PostingResponse] = []
        if journal_entry is not None:
            for posting in journal_entry.postings:
                posting_items.append(
                    PostingResponse(
                        id=posting.id,
                        account_id=posting.account_id,
                        account_name=account_names.get(posting.account_id, "Unknown"),
                        direction=posting.direction,
                        amount=f"{posting.amount.quantize(SCALE):.4f}",
                        currency=posting.currency,
                    )
                )
        responses.append(
            TransactionResponse(
                id=tx.id,
                tx_type=tx.tx_type,
                amount=f"{tx.amount.quantize(SCALE):.4f}",
                currency=tx.currency,
                description=tx.description,
                merchant=tx.merchant,
                occurred_at=ensure_utc(tx.occurred_at),
                status=tx.status,
                reversed_by_transaction_id=tx.reversed_by_transaction_id,
                journal_entry_id=journal_entry.id if journal_entry else None,
                postings=posting_items,
                created_at=ensure_utc(tx.created_at),
            )
        )
    return responses


async def create_transaction(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: TransactionCreateRequest,
    idempotency_key: str | None = None,
) -> TransactionResponse:
    """Create a transaction and its balanced double-entry journal entry atomically."""
    cleaned_key = idempotency_key.strip()[:128] if idempotency_key else None
    request_digest = hash_payload(payload.model_dump(mode="json"))

    if cleaned_key:
        existing_idem = (
            await session.execute(
                select(IdempotencyRecord).where(
                    IdempotencyRecord.user_id == user_id,
                    IdempotencyRecord.key == cleaned_key,
                    IdempotencyRecord.endpoint == _IDEMPOTENCY_ENDPOINT,
                )
            )
        ).scalar_one_or_none()
        if existing_idem is not None:
            if existing_idem.request_hash != request_digest:
                raise ConflictError(
                    "Idempotency-Key was already used with a different request payload.",
                    code="IDEMPOTENCY_KEY_CONFLICT",
                )
            return TransactionResponse.model_validate(existing_idem.response_body)

    money = Money.of(payload.amount, payload.currency)
    splits = payload.splits or []
    is_split = len(splits) >= 2

    if is_split:
        split_total = sum(
            (Money.of(s.amount, money.currency).amount for s in splits),
            Money.zero(money.currency).amount,
        )
        if split_total != money.amount:
            raise ValidationError(
                f"Split amounts ({split_total}) must equal transaction total ({money.amount}).",
                code="SPLIT_SUM_MISMATCH",
            )
        target_ids = [payload.source_account_id, *[s.destination_account_id for s in splits]]
    else:
        assert payload.destination_account_id is not None
        target_ids = [payload.source_account_id, payload.destination_account_id]

    acc_result = await session.execute(
        select(FinancialAccount).where(
            FinancialAccount.user_id == user_id,
            FinancialAccount.id.in_(target_ids),
        )
    )
    accounts = {acc.id: acc for acc in acc_result.scalars().all()}
    source = accounts.get(payload.source_account_id)
    if source is None:
        raise NotFoundError("Source account not found.", code="SOURCE_ACCOUNT_NOT_FOUND")

    if is_split:
        for s in splits:
            dest = accounts.get(s.destination_account_id)
            if dest is None:
                raise NotFoundError(
                    "Split destination account not found.",
                    code="DESTINATION_ACCOUNT_NOT_FOUND",
                )
            _validate_account_pairing(payload.tx_type, source, dest)
    else:
        assert payload.destination_account_id is not None
        destination = accounts.get(payload.destination_account_id)
        if destination is None:
            raise NotFoundError(
                "Destination account not found.", code="DESTINATION_ACCOUNT_NOT_FOUND"
            )
        _validate_account_pairing(payload.tx_type, source, destination)

    occurred_at = ensure_utc(payload.occurred_at) if payload.occurred_at else datetime.now(UTC)

    tx = Transaction(
        user_id=user_id,
        idempotency_key=cleaned_key,
        tx_type=payload.tx_type.value,
        amount=money.amount,
        currency=money.currency,
        description=payload.description.strip(),
        merchant=payload.merchant.strip() if payload.merchant else None,
        occurred_at=occurred_at,
        status=TransactionStatus.POSTED.value,
    )
    session.add(tx)
    await session.flush()

    if is_split:
        postings = [
            PostingInput(
                account_id=s.destination_account_id,
                direction=PostingDirection.DEBIT,
                amount=Money.of(s.amount, money.currency).amount,
                currency=money.currency,
            )
            for s in splits
        ]
        postings.append(
            PostingInput(
                account_id=source.id,
                direction=PostingDirection.CREDIT,
                amount=money.amount,
                currency=money.currency,
            )
        )
        audit_details: dict[str, object] = {
            "tx_type": tx.tx_type,
            "amount": money.to_str(),
            "currency": money.currency,
            "source_account_id": str(source.id),
            "split_count": len(splits),
        }
    else:
        assert payload.destination_account_id is not None
        postings = [
            PostingInput(
                account_id=payload.destination_account_id,
                direction=PostingDirection.DEBIT,
                amount=money.amount,
                currency=money.currency,
            ),
            PostingInput(
                account_id=source.id,
                direction=PostingDirection.CREDIT,
                amount=money.amount,
                currency=money.currency,
            ),
        ]
        audit_details = {
            "tx_type": tx.tx_type,
            "amount": money.to_str(),
            "currency": money.currency,
            "source_account_id": str(source.id),
            "destination_account_id": str(payload.destination_account_id),
        }

    await post_journal_entry(
        session,
        user_id=user_id,
        memo=tx.description,
        postings=postings,
        posted_at=occurred_at,
        transaction_id=tx.id,
    )

    await record_audit_log(
        session,
        user_id=user_id,
        action="transaction.create",
        resource_type="transaction",
        resource_id=tx.id,
        details=audit_details,
    )

    hydrated = (await _hydrate_transactions(session, user_id=user_id, txs=[tx]))[0]

    if cleaned_key:
        session.add(
            IdempotencyRecord(
                user_id=user_id,
                key=cleaned_key,
                endpoint=_IDEMPOTENCY_ENDPOINT,
                request_hash=request_digest,
                status_code=201,
                response_body=hydrated.model_dump(mode="json"),
                expires_at=datetime.now(UTC) + _IDEMPOTENCY_TTL,
            )
        )

    await session.commit()
    return hydrated


async def list_transactions(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    limit: int = 25,
    cursor: str | None = None,
    account_id: uuid.UUID | None = None,
    tx_type: TransactionType | None = None,
    tx_status: TransactionStatus | None = None,
    search: str | None = None,
) -> TransactionListResponse:
    """List user transactions with server-side filtering and opaque cursor pagination."""
    page_size = max(1, min(limit, 100))
    stmt = select(Transaction).where(Transaction.user_id == user_id)

    if account_id is not None:
        account_tx_subq = (
            select(LedgerJournalEntry.transaction_id)
            .join(LedgerPosting, LedgerPosting.entry_id == LedgerJournalEntry.id)
            .where(
                LedgerJournalEntry.user_id == user_id,
                LedgerJournalEntry.transaction_id.is_not(None),
                LedgerPosting.account_id == account_id,
            )
        )
        stmt = stmt.where(Transaction.id.in_(account_tx_subq))

    if tx_type is not None:
        stmt = stmt.where(Transaction.tx_type == tx_type.value)
    if tx_status is not None:
        stmt = stmt.where(Transaction.status == tx_status.value)
    if search:
        pattern = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                Transaction.description.ilike(pattern),
                Transaction.merchant.ilike(pattern),
            )
        )
    if cursor:
        cursor_dt, cursor_id = _decode_cursor(cursor)
        stmt = stmt.where(
            or_(
                Transaction.occurred_at < cursor_dt,
                and_(Transaction.occurred_at == cursor_dt, Transaction.id < cursor_id),
            )
        )

    stmt = stmt.order_by(Transaction.occurred_at.desc(), Transaction.id.desc()).limit(page_size + 1)
    rows = list((await session.execute(stmt)).scalars().all())

    has_more = len(rows) > page_size
    page_rows = rows[:page_size]
    next_cursor = (
        _encode_cursor(page_rows[-1].occurred_at, page_rows[-1].id)
        if has_more and page_rows
        else None
    )

    items = await _hydrate_transactions(session, user_id=user_id, txs=page_rows)
    return TransactionListResponse(items=items, next_cursor=next_cursor, has_more=has_more)


async def get_transaction(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    transaction_id: uuid.UUID,
) -> TransactionResponse:
    """Retrieve a single user-owned transaction with its double-entry postings."""
    tx = (
        await session.execute(
            select(Transaction).where(
                Transaction.id == transaction_id,
                Transaction.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if tx is None:
        raise NotFoundError("Transaction not found.", code="TRANSACTION_NOT_FOUND")
    return (await _hydrate_transactions(session, user_id=user_id, txs=[tx]))[0]


async def reverse_transaction(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    transaction_id: uuid.UUID,
    reason: str,
) -> TransactionResponse:
    """Reverse a posted transaction by appending an immutable inverted journal entry."""
    original = (
        await session.execute(
            select(Transaction).where(
                Transaction.id == transaction_id,
                Transaction.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if original is None:
        raise NotFoundError("Transaction not found.", code="TRANSACTION_NOT_FOUND")
    if original.status == TransactionStatus.REVERSED.value:
        raise ConflictError("Transaction has already been reversed.", code="ALREADY_REVERSED")
    if original.tx_type == TransactionType.REVERSAL.value:
        raise ValidationError(
            "A reversal transaction cannot be reversed.", code="CANNOT_REVERSE_REVERSAL"
        )

    original_entry = (
        await session.execute(
            select(LedgerJournalEntry).where(
                LedgerJournalEntry.user_id == user_id,
                LedgerJournalEntry.transaction_id == original.id,
            )
        )
    ).scalar_one_or_none()
    if original_entry is None:
        raise NotFoundError("Original journal entry not found.", code="JOURNAL_ENTRY_NOT_FOUND")

    now = datetime.now(UTC)
    reversal_tx = Transaction(
        user_id=user_id,
        tx_type=TransactionType.REVERSAL.value,
        amount=original.amount,
        currency=original.currency,
        description=f"Reversal: {original.description} ({reason.strip()})"[:500],
        merchant=original.merchant,
        occurred_at=now,
        status=TransactionStatus.POSTED.value,
    )
    session.add(reversal_tx)
    await session.flush()

    inverted_postings = [
        PostingInput(
            account_id=p.account_id,
            direction=(
                PostingDirection.CREDIT
                if p.direction == PostingDirection.DEBIT.value
                else PostingDirection.DEBIT
            ),
            amount=p.amount,
            currency=p.currency,
        )
        for p in original_entry.postings
    ]
    await post_journal_entry(
        session,
        user_id=user_id,
        memo=reversal_tx.description,
        postings=inverted_postings,
        posted_at=now,
        transaction_id=reversal_tx.id,
        reversal_of_entry_id=original_entry.id,
    )

    original.status = TransactionStatus.REVERSED.value
    original.reversed_by_transaction_id = reversal_tx.id

    await record_audit_log(
        session,
        user_id=user_id,
        action="transaction.reverse",
        resource_type="transaction",
        resource_id=original.id,
        details={"reversal_transaction_id": str(reversal_tx.id), "reason": reason.strip()},
    )
    await session.commit()

    return (await _hydrate_transactions(session, user_id=user_id, txs=[reversal_tx]))[0]
