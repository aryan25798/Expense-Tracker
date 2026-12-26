"""Authoritative double-entry accounting ledger service."""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Sequence
from datetime import datetime
from decimal import Decimal

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError, ValidationError
from app.core.money import SCALE, Money
from app.domains.accounts.models import AccountType, FinancialAccount
from app.domains.ledger.models import LedgerJournalEntry, LedgerPosting, PostingDirection
from app.domains.ledger.schemas import (
    PostingInput,
    TrialBalanceAccountRow,
    TrialBalanceResponse,
)

_DEBIT_NORMAL_TYPES = frozenset({AccountType.ASSET.value, AccountType.EXPENSE.value})


def normal_balance(account_type: str, debits: Decimal, credits: Decimal) -> Decimal:
    """Compute signed normal balance for an account classification."""
    if account_type in _DEBIT_NORMAL_TYPES:
        return (debits - credits).quantize(SCALE)
    return (credits - debits).quantize(SCALE)


async def post_journal_entry(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    memo: str,
    postings: Sequence[PostingInput],
    posted_at: datetime,
    transaction_id: uuid.UUID | None = None,
    reversal_of_entry_id: uuid.UUID | None = None,
) -> LedgerJournalEntry:
    """Validate and persist a strictly balanced double-entry journal entry."""
    if len(postings) < 2:
        raise ValidationError(
            "A journal entry must contain at least two postings.",
            code="MIN_POSTINGS_REQUIRED",
        )

    debit_totals: dict[str, Money] = {}
    credit_totals: dict[str, Money] = {}
    normalized_lines: list[tuple[uuid.UUID, PostingDirection, Money]] = []
    account_ids: set[uuid.UUID] = set()

    for line in postings:
        money = Money.of(line.amount, line.currency)
        if money.amount <= Decimal("0"):
            raise ValidationError(
                "Posting amounts must be strictly positive.",
                code="INVALID_POSTING_AMOUNT",
            )
        normalized_lines.append((line.account_id, line.direction, money))
        account_ids.add(line.account_id)

        if line.direction == PostingDirection.DEBIT:
            debit_totals[money.currency] = debit_totals.get(
                money.currency, Money.zero(money.currency)
            ).add(money)
        else:
            credit_totals[money.currency] = credit_totals.get(
                money.currency, Money.zero(money.currency)
            ).add(money)

    all_currencies = set(debit_totals.keys()) | set(credit_totals.keys())
    for currency in all_currencies:
        debits = debit_totals.get(currency, Money.zero(currency))
        credits = credit_totals.get(currency, Money.zero(currency))
        if debits != credits:
            raise ValidationError(
                f"Journal entry is unbalanced for {currency}: "
                f"debits={debits.to_str()} credits={credits.to_str()}.",
                code="UNBALANCED_JOURNAL_ENTRY",
            )

    result = await session.execute(
        select(FinancialAccount).where(
            FinancialAccount.user_id == user_id,
            FinancialAccount.id.in_(account_ids),
        )
    )
    accounts_by_id = {acc.id: acc for acc in result.scalars().all()}

    for acc_id, _direction, money in normalized_lines:
        account = accounts_by_id.get(acc_id)
        if account is None:
            raise NotFoundError(
                f"Account {acc_id} was not found.",
                code="ACCOUNT_NOT_FOUND",
            )
        if not account.is_active:
            raise ValidationError(
                f"Account '{account.name}' is inactive and cannot receive postings.",
                code="ACCOUNT_INACTIVE",
            )
        if account.currency != money.currency:
            raise ValidationError(
                f"Account '{account.name}' currency ({account.currency}) "
                f"does not match posting currency ({money.currency}).",
                code="CURRENCY_MISMATCH",
            )

    entry = LedgerJournalEntry(
        user_id=user_id,
        transaction_id=transaction_id,
        reversal_of_entry_id=reversal_of_entry_id,
        memo=memo.strip()[:500],
        posted_at=posted_at,
    )
    session.add(entry)
    await session.flush()

    for acc_id, direction, money in normalized_lines:
        session.add(
            LedgerPosting(
                user_id=user_id,
                entry_id=entry.id,
                account_id=acc_id,
                direction=direction.value,
                amount=money.amount,
                currency=money.currency,
            )
        )
    await session.flush()
    return entry


async def compute_account_balances(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    accounts: Sequence[FinancialAccount],
) -> dict[uuid.UUID, Decimal]:
    """Compute authoritative ledger balances for the supplied user-owned accounts."""
    if not accounts:
        return {}

    acc_ids = [acc.id for acc in accounts]
    debit_expr = func.coalesce(
        func.sum(
            case(
                (LedgerPosting.direction == PostingDirection.DEBIT.value, LedgerPosting.amount),
                else_=Decimal("0"),
            )
        ),
        Decimal("0"),
    )
    credit_expr = func.coalesce(
        func.sum(
            case(
                (LedgerPosting.direction == PostingDirection.CREDIT.value, LedgerPosting.amount),
                else_=Decimal("0"),
            )
        ),
        Decimal("0"),
    )

    stmt = (
        select(LedgerPosting.account_id, debit_expr, credit_expr)
        .where(LedgerPosting.user_id == user_id, LedgerPosting.account_id.in_(acc_ids))
        .group_by(LedgerPosting.account_id)
    )
    rows = (await session.execute(stmt)).all()
    totals_by_id: dict[uuid.UUID, tuple[Decimal, Decimal]] = {
        row[0]: (Decimal(str(row[1])), Decimal(str(row[2]))) for row in rows
    }

    balances: dict[uuid.UUID, Decimal] = {}
    for acc in accounts:
        debits, credits = totals_by_id.get(acc.id, (Decimal("0"), Decimal("0")))
        balances[acc.id] = normal_balance(acc.account_type, debits, credits)
    return balances


async def get_trial_balance(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    currency: str,
) -> TrialBalanceResponse:
    """Return the user's trial balance proof for a specific currency."""
    norm_currency = currency.strip().upper()
    accounts_result = await session.execute(
        select(FinancialAccount)
        .where(FinancialAccount.user_id == user_id, FinancialAccount.currency == norm_currency)
        .order_by(FinancialAccount.account_type, FinancialAccount.name)
    )
    accounts = list(accounts_result.scalars().all())

    posting_rows = (
        await session.execute(
            select(LedgerPosting.account_id, LedgerPosting.direction, LedgerPosting.amount).where(
                LedgerPosting.user_id == user_id,
                LedgerPosting.currency == norm_currency,
            )
        )
    ).all()

    debits_map: dict[uuid.UUID, Decimal] = defaultdict(lambda: Decimal("0.0000"))
    credits_map: dict[uuid.UUID, Decimal] = defaultdict(lambda: Decimal("0.0000"))
    total_debits = Decimal("0.0000")
    total_credits = Decimal("0.0000")

    for acc_id, direction, amount in posting_rows:
        amt = Decimal(str(amount)).quantize(SCALE)
        if direction == PostingDirection.DEBIT.value:
            debits_map[acc_id] += amt
            total_debits += amt
        else:
            credits_map[acc_id] += amt
            total_credits += amt

    rows = [
        TrialBalanceAccountRow(
            account_id=acc.id,
            account_name=acc.name,
            account_type=acc.account_type,
            currency=acc.currency,
            total_debits=f"{debits_map[acc.id].quantize(SCALE):.4f}",
            total_credits=f"{credits_map[acc.id].quantize(SCALE):.4f}",
            balance=(
                f"{normal_balance(acc.account_type, debits_map[acc.id], credits_map[acc.id]):.4f}"
            ),
        )
        for acc in accounts
    ]

    return TrialBalanceResponse(
        currency=norm_currency,
        total_debits=f"{total_debits.quantize(SCALE):.4f}",
        total_credits=f"{total_credits.quantize(SCALE):.4f}",
        is_balanced=(total_debits.quantize(SCALE) == total_credits.quantize(SCALE)),
        accounts=rows,
    )
