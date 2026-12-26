"""Financial accounts domain service backed by authoritative ledger balances."""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ConflictError, NotFoundError, ValidationError
from app.core.money import SCALE, Money
from app.domains.accounts.models import AccountSubtype, AccountType, FinancialAccount
from app.domains.accounts.schemas import (
    AccountCreateRequest,
    AccountResponse,
    AccountsSummaryResponse,
    AccountUpdateRequest,
    CurrencySummary,
)
from app.domains.audit.service import record_audit_log
from app.domains.ledger.models import PostingDirection
from app.domains.ledger.schemas import PostingInput
from app.domains.ledger.service import compute_account_balances, post_journal_entry


async def _get_or_create_opening_equity(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    currency: str,
) -> FinancialAccount:
    result = await session.execute(
        select(FinancialAccount).where(
            FinancialAccount.user_id == user_id,
            FinancialAccount.account_type == AccountType.EQUITY.value,
            FinancialAccount.subtype == AccountSubtype.OPENING_BALANCE.value,
            FinancialAccount.currency == currency,
        )
    )
    existing = result.scalar_one_or_none()
    if existing is not None:
        return existing

    name = (
        "Opening Balance Equity"
        if currency == "INR"
        else f"Opening Balance Equity ({currency})"
    )
    # Ensure unique name if user already created an equity account with that name
    name_check = await session.execute(
        select(FinancialAccount).where(
            FinancialAccount.user_id == user_id,
            FinancialAccount.name == name,
        )
    )
    if name_check.scalar_one_or_none() is not None:
        name = f"Opening Balance Equity ({currency}-{uuid.uuid4().hex[:6]})"

    equity = FinancialAccount(
        user_id=user_id,
        name=name,
        account_type=AccountType.EQUITY.value,
        subtype=AccountSubtype.OPENING_BALANCE.value,
        currency=currency,
    )
    session.add(equity)
    await session.flush()
    return equity


def _to_response(account: FinancialAccount, balance: Decimal) -> AccountResponse:
    return AccountResponse(
        id=account.id,
        name=account.name,
        account_type=account.account_type,
        subtype=account.subtype,
        currency=account.currency,
        institution=account.institution,
        is_active=account.is_active,
        balance=f"{balance.quantize(SCALE):.4f}",
        created_at=account.created_at,
        updated_at=account.updated_at,
    )


async def create_account(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: AccountCreateRequest,
) -> AccountResponse:
    """Create a user-owned account and optionally post a balanced opening balance."""
    name = payload.name.strip()
    dup = await session.execute(
        select(FinancialAccount).where(
            FinancialAccount.user_id == user_id,
            FinancialAccount.name == name,
        )
    )
    if dup.scalar_one_or_none() is not None:
        raise ConflictError(
            f"An account named '{name}' already exists.",
            code="ACCOUNT_NAME_EXISTS",
        )

    account = FinancialAccount(
        user_id=user_id,
        name=name,
        account_type=payload.account_type.value,
        subtype=payload.subtype.value,
        currency=payload.currency,
        institution=payload.institution.strip() if payload.institution else None,
    )
    session.add(account)
    await session.flush()

    opening_amount = Decimal("0.0000")
    if payload.opening_balance is not None and payload.opening_balance > Decimal("0"):
        if payload.account_type not in {AccountType.ASSET, AccountType.LIABILITY}:
            raise ValidationError(
                "Opening balances are supported only for asset and liability accounts.",
                code="INVALID_OPENING_BALANCE_TYPE",
            )
        money = Money.of(payload.opening_balance, payload.currency)
        opening_amount = money.amount
        equity = await _get_or_create_opening_equity(
            session, user_id=user_id, currency=payload.currency
        )
        if payload.account_type == AccountType.ASSET:
            postings = [
                PostingInput(
                    account_id=account.id,
                    direction=PostingDirection.DEBIT,
                    amount=money.amount,
                    currency=money.currency,
                ),
                PostingInput(
                    account_id=equity.id,
                    direction=PostingDirection.CREDIT,
                    amount=money.amount,
                    currency=money.currency,
                ),
            ]
        else:
            postings = [
                PostingInput(
                    account_id=equity.id,
                    direction=PostingDirection.DEBIT,
                    amount=money.amount,
                    currency=money.currency,
                ),
                PostingInput(
                    account_id=account.id,
                    direction=PostingDirection.CREDIT,
                    amount=money.amount,
                    currency=money.currency,
                ),
            ]
        await post_journal_entry(
            session,
            user_id=user_id,
            memo=f"Opening balance for {account.name}",
            postings=postings,
            posted_at=datetime.now(UTC),
        )

    await record_audit_log(
        session,
        user_id=user_id,
        action="account.create",
        resource_type="financial_account",
        resource_id=account.id,
        details={
            "account_type": account.account_type,
            "currency": account.currency,
            "opening_balance": f"{opening_amount:.4f}",
        },
    )
    await session.commit()
    await session.refresh(account)

    return _to_response(account, opening_amount)


async def list_accounts(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    include_inactive: bool = False,
) -> AccountsSummaryResponse:
    """List all user accounts with real ledger-computed balances and net worth."""
    stmt = select(FinancialAccount).where(FinancialAccount.user_id == user_id)
    if not include_inactive:
        stmt = stmt.where(FinancialAccount.is_active.is_(True))
    stmt = stmt.order_by(FinancialAccount.account_type, FinancialAccount.name)

    accounts = list((await session.execute(stmt)).scalars().all())
    balances = await compute_account_balances(session, user_id=user_id, accounts=accounts)

    assets_by_ccy: dict[str, Decimal] = defaultdict(lambda: Decimal("0.0000"))
    liabilities_by_ccy: dict[str, Decimal] = defaultdict(lambda: Decimal("0.0000"))
    items: list[AccountResponse] = []

    for acc in accounts:
        bal = balances.get(acc.id, Decimal("0.0000"))
        items.append(_to_response(acc, bal))
        if acc.account_type == AccountType.ASSET.value:
            assets_by_ccy[acc.currency] += bal
        elif acc.account_type == AccountType.LIABILITY.value:
            liabilities_by_ccy[acc.currency] += bal

    currencies = sorted(set(assets_by_ccy.keys()) | set(liabilities_by_ccy.keys()))
    summaries = [
        CurrencySummary(
            currency=ccy,
            total_assets=f"{assets_by_ccy[ccy].quantize(SCALE):.4f}",
            total_liabilities=f"{liabilities_by_ccy[ccy].quantize(SCALE):.4f}",
            net_worth=f"{(assets_by_ccy[ccy] - liabilities_by_ccy[ccy]).quantize(SCALE):.4f}",
        )
        for ccy in currencies
    ]

    return AccountsSummaryResponse(accounts=items, summaries=summaries)


async def get_account(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    account_id: uuid.UUID,
) -> AccountResponse:
    """Return a single user-owned account with its authoritative ledger balance."""
    result = await session.execute(
        select(FinancialAccount).where(
            FinancialAccount.id == account_id,
            FinancialAccount.user_id == user_id,
        )
    )
    account = result.scalar_one_or_none()
    if account is None:
        raise NotFoundError("Account not found.", code="ACCOUNT_NOT_FOUND")

    balances = await compute_account_balances(session, user_id=user_id, accounts=[account])
    return _to_response(account, balances.get(account.id, Decimal("0.0000")))


async def update_account(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    account_id: uuid.UUID,
    payload: AccountUpdateRequest,
) -> AccountResponse:
    """Update mutable metadata on a user-owned account."""
    result = await session.execute(
        select(FinancialAccount).where(
            FinancialAccount.id == account_id,
            FinancialAccount.user_id == user_id,
        )
    )
    account = result.scalar_one_or_none()
    if account is None:
        raise NotFoundError("Account not found.", code="ACCOUNT_NOT_FOUND")

    if payload.name is not None:
        new_name = payload.name.strip()
        if new_name != account.name:
            dup = await session.execute(
                select(FinancialAccount).where(
                    FinancialAccount.user_id == user_id,
                    FinancialAccount.name == new_name,
                    FinancialAccount.id != account_id,
                )
            )
            if dup.scalar_one_or_none() is not None:
                raise ConflictError(
                    f"An account named '{new_name}' already exists.",
                    code="ACCOUNT_NAME_EXISTS",
                )
            account.name = new_name

    if payload.institution is not None:
        account.institution = payload.institution.strip() or None
    if payload.is_active is not None:
        account.is_active = payload.is_active

    await record_audit_log(
        session,
        user_id=user_id,
        action="account.update",
        resource_type="financial_account",
        resource_id=account.id,
        details=payload.model_dump(exclude_unset=True),
    )
    await session.commit()
    await session.refresh(account)

    balances = await compute_account_balances(session, user_id=user_id, accounts=[account])
    return _to_response(account, balances.get(account.id, Decimal("0.0000")))
