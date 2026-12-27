"""Credit card and statement domain service linked to liability ledger accounts."""

from __future__ import annotations

import uuid
from decimal import ROUND_HALF_EVEN, Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ConflictError, NotFoundError, ValidationError
from app.core.money import SCALE, Money
from app.domains.accounts.models import AccountSubtype, AccountType, FinancialAccount
from app.domains.audit.service import record_audit_log
from app.domains.credit_cards.models import CreditCard, CreditCardStatement, StatementStatus
from app.domains.credit_cards.schemas import (
    CreditCardCreateRequest,
    CreditCardResponse,
    CreditCardsSummaryResponse,
    CreditCardUpdateRequest,
    StatementCreateRequest,
    StatementPayRequest,
    StatementResponse,
)
from app.domains.ledger.service import compute_account_balances
from app.domains.transactions.models import TransactionType
from app.domains.transactions.schemas import TransactionCreateRequest
from app.domains.transactions.service import create_transaction

_TWO_DP = Decimal("0.01")


def _utilization_pct(outstanding: Decimal, limit: Decimal) -> Decimal:
    if limit <= Decimal("0"):
        return Decimal("0.00")
    raw = (outstanding / limit) * Decimal("100")
    return max(Decimal("0.00"), raw).quantize(_TWO_DP, rounding=ROUND_HALF_EVEN)


def _to_card_response(card: CreditCard, outstanding: Decimal) -> CreditCardResponse:
    limit = card.credit_limit.quantize(SCALE)
    out = outstanding.quantize(SCALE)
    avail = (limit - out).quantize(SCALE)
    util = _utilization_pct(out, limit)
    return CreditCardResponse(
        id=card.id,
        account_id=card.account_id,
        issuer=card.issuer,
        card_name=card.card_name,
        last4=card.last4,
        credit_limit=f"{limit:.4f}",
        current_outstanding=f"{out:.4f}",
        available_credit=f"{avail:.4f}",
        utilization_pct=f"{util:.2f}",
        currency=card.currency,
        billing_day=card.billing_day,
        due_day=card.due_day,
        annual_fee=f"{card.annual_fee.quantize(SCALE):.4f}",
        reward_program=card.reward_program,
        is_active=card.is_active,
        created_at=card.created_at,
    )


def _to_statement_response(stmt: CreditCardStatement) -> StatementResponse:
    bal = stmt.statement_balance.quantize(SCALE)
    paid = stmt.paid_amount.quantize(SCALE)
    rem = max(Decimal("0.0000"), bal - paid).quantize(SCALE)
    return StatementResponse(
        id=stmt.id,
        card_id=stmt.card_id,
        period_start=stmt.period_start,
        period_end=stmt.period_end,
        due_date=stmt.due_date,
        statement_balance=f"{bal:.4f}",
        minimum_due=f"{stmt.minimum_due.quantize(SCALE):.4f}",
        paid_amount=f"{paid:.4f}",
        remaining_due=f"{rem:.4f}",
        status=stmt.status,
        created_at=stmt.created_at,
    )


async def create_credit_card(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: CreditCardCreateRequest,
) -> CreditCardResponse:
    """Create a credit card and link or auto-provision its liability ledger account."""
    limit_money = Money.of(payload.credit_limit, payload.currency)
    fee_money = Money.of(payload.annual_fee, payload.currency)

    if payload.account_id is not None:
        account = (
            await session.execute(
                select(FinancialAccount).where(
                    FinancialAccount.id == payload.account_id,
                    FinancialAccount.user_id == user_id,
                )
            )
        ).scalar_one_or_none()
        if account is None:
            raise NotFoundError("Linked financial account not found.", code="ACCOUNT_NOT_FOUND")
        if account.account_type != AccountType.LIABILITY.value:
            raise ValidationError(
                "Credit card must be linked to a liability account.",
                code="INVALID_CARD_ACCOUNT_TYPE",
            )
        if account.currency != limit_money.currency:
            raise ValidationError(
                "Card currency must match the linked account currency.",
                code="CURRENCY_MISMATCH",
            )
    else:
        base_name = f"{payload.issuer.strip()} {payload.card_name.strip()} ••{payload.last4}"
        account = FinancialAccount(
            user_id=user_id,
            name=base_name[:120],
            account_type=AccountType.LIABILITY.value,
            subtype=AccountSubtype.CREDIT_CARD.value,
            currency=limit_money.currency,
            institution=payload.issuer.strip(),
        )
        session.add(account)
        await session.flush()

    card = CreditCard(
        user_id=user_id,
        account_id=account.id,
        issuer=payload.issuer.strip(),
        card_name=payload.card_name.strip(),
        last4=payload.last4,
        credit_limit=limit_money.amount,
        currency=limit_money.currency,
        billing_day=payload.billing_day,
        due_day=payload.due_day,
        annual_fee=fee_money.amount,
        reward_program=payload.reward_program.strip() if payload.reward_program else None,
    )
    session.add(card)
    await session.flush()

    await record_audit_log(
        session,
        user_id=user_id,
        action="credit_card.create",
        resource_type="credit_card",
        resource_id=card.id,
        details={"account_id": str(account.id), "credit_limit": limit_money.to_str()},
    )
    await session.commit()
    await session.refresh(card)

    balances = await compute_account_balances(session, user_id=user_id, accounts=[account])
    return _to_card_response(card, balances.get(account.id, Decimal("0.0000")))


async def update_credit_card(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    card_id: uuid.UUID,
    payload: CreditCardUpdateRequest,
) -> CreditCardResponse:
    card = (
        await session.execute(
            select(CreditCard).where(CreditCard.id == card_id, CreditCard.user_id == user_id)
        )
    ).scalar_one_or_none()
    if card is None:
        raise NotFoundError("Credit card not found.", code="CREDIT_CARD_NOT_FOUND")
    if payload.credit_limit is not None:
        card.credit_limit = Money.of(payload.credit_limit, card.currency).amount
    if payload.billing_day is not None:
        card.billing_day = payload.billing_day
    if payload.due_day is not None:
        card.due_day = payload.due_day
    if payload.is_active is not None:
        card.is_active = payload.is_active
    await record_audit_log(
        session,
        user_id=user_id,
        action="credit_card.update",
        resource_type="credit_card",
        resource_id=card.id,
        details={"is_active": card.is_active},
    )
    await session.commit()
    await session.refresh(card)
    acc = (
        await session.execute(
            select(FinancialAccount).where(
                FinancialAccount.id == card.account_id,
                FinancialAccount.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    balances = await compute_account_balances(
        session, user_id=user_id, accounts=[acc] if acc is not None else []
    )
    return _to_card_response(card, balances.get(card.account_id, Decimal("0.0000")))


async def list_credit_cards(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> CreditCardsSummaryResponse:
    """List user credit cards with authoritative ledger outstanding & utilization."""
    cards = list(
        (
            await session.execute(
                select(CreditCard)
                .where(CreditCard.user_id == user_id, CreditCard.is_active.is_(True))
                .order_by(CreditCard.issuer, CreditCard.card_name)
            )
        )
        .scalars()
        .all()
    )
    if not cards:
        return CreditCardsSummaryResponse(
            cards=[],
            total_limit="0.0000",
            total_outstanding="0.0000",
            overall_utilization_pct="0.00",
        )

    account_ids = [c.account_id for c in cards]
    accounts = list(
        (
            await session.execute(
                select(FinancialAccount).where(
                    FinancialAccount.user_id == user_id,
                    FinancialAccount.id.in_(account_ids),
                )
            )
        )
        .scalars()
        .all()
    )
    balances = await compute_account_balances(session, user_id=user_id, accounts=accounts)

    total_limit = Decimal("0.0000")
    total_outstanding = Decimal("0.0000")
    responses: list[CreditCardResponse] = []
    for card in cards:
        outstanding = balances.get(card.account_id, Decimal("0.0000"))
        total_limit += card.credit_limit
        total_outstanding += outstanding
        responses.append(_to_card_response(card, outstanding))

    overall_util = _utilization_pct(total_outstanding, total_limit)
    return CreditCardsSummaryResponse(
        cards=responses,
        total_limit=f"{total_limit.quantize(SCALE):.4f}",
        total_outstanding=f"{total_outstanding.quantize(SCALE):.4f}",
        overall_utilization_pct=f"{overall_util:.2f}",
    )


async def create_statement(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    card_id: uuid.UUID,
    payload: StatementCreateRequest,
) -> StatementResponse:
    """Create a billing cycle statement for a user-owned credit card."""
    card = (
        await session.execute(
            select(CreditCard).where(CreditCard.id == card_id, CreditCard.user_id == user_id)
        )
    ).scalar_one_or_none()
    if card is None:
        raise NotFoundError("Credit card not found.", code="CREDIT_CARD_NOT_FOUND")
    if payload.period_end < payload.period_start:
        raise ValidationError(
            "period_end must be on or after period_start.",
            code="INVALID_STATEMENT_PERIOD",
        )

    dup = (
        await session.execute(
            select(CreditCardStatement).where(
                CreditCardStatement.card_id == card.id,
                CreditCardStatement.period_start == payload.period_start,
                CreditCardStatement.period_end == payload.period_end,
            )
        )
    ).scalar_one_or_none()
    if dup is not None:
        raise ConflictError(
            "A statement for this card and billing period already exists.",
            code="STATEMENT_EXISTS",
        )

    stmt_bal = Money.of(payload.statement_balance, card.currency).amount
    min_due = Money.of(payload.minimum_due, card.currency).amount
    initial_status = StatementStatus.PAID.value if stmt_bal == 0 else StatementStatus.OPEN.value

    statement = CreditCardStatement(
        user_id=user_id,
        card_id=card.id,
        period_start=payload.period_start,
        period_end=payload.period_end,
        due_date=payload.due_date,
        statement_balance=stmt_bal,
        minimum_due=min_due,
        paid_amount=Decimal("0.0000"),
        status=initial_status,
    )
    session.add(statement)
    await session.flush()

    await record_audit_log(
        session,
        user_id=user_id,
        action="credit_card.statement_create",
        resource_type="credit_card_statement",
        resource_id=statement.id,
        details={"card_id": str(card.id), "statement_balance": f"{stmt_bal:.4f}"},
    )
    await session.commit()
    await session.refresh(statement)
    return _to_statement_response(statement)


async def list_statements(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    card_id: uuid.UUID,
) -> list[StatementResponse]:
    """List statements for a user-owned credit card."""
    card = (
        await session.execute(
            select(CreditCard).where(CreditCard.id == card_id, CreditCard.user_id == user_id)
        )
    ).scalar_one_or_none()
    if card is None:
        raise NotFoundError("Credit card not found.", code="CREDIT_CARD_NOT_FOUND")

    stmts = list(
        (
            await session.execute(
                select(CreditCardStatement)
                .where(
                    CreditCardStatement.user_id == user_id,
                    CreditCardStatement.card_id == card.id,
                )
                .order_by(CreditCardStatement.period_end.desc())
            )
        )
        .scalars()
        .all()
    )
    return [_to_statement_response(s) for s in stmts]


async def pay_statement(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    card_id: uuid.UUID,
    statement_id: uuid.UUID,
    payload: StatementPayRequest,
) -> StatementResponse:
    """Pay a credit card statement via a balanced credit_card_payment ledger transaction."""
    card = (
        await session.execute(
            select(CreditCard).where(CreditCard.id == card_id, CreditCard.user_id == user_id)
        )
    ).scalar_one_or_none()
    if card is None:
        raise NotFoundError("Credit card not found.", code="CREDIT_CARD_NOT_FOUND")

    statement = (
        await session.execute(
            select(CreditCardStatement).where(
                CreditCardStatement.id == statement_id,
                CreditCardStatement.card_id == card.id,
                CreditCardStatement.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if statement is None:
        raise NotFoundError("Statement not found.", code="STATEMENT_NOT_FOUND")
    if statement.status == StatementStatus.PAID.value:
        raise ConflictError("Statement is already fully paid.", code="STATEMENT_ALREADY_PAID")

    pay_money = Money.of(payload.amount, card.currency)

    await create_transaction(
        session,
        user_id=user_id,
        payload=TransactionCreateRequest(
            tx_type=TransactionType.CREDIT_CARD_PAYMENT,
            amount=pay_money.amount,
            currency=card.currency,
            source_account_id=payload.source_account_id,
            destination_account_id=card.account_id,
            description=f"{card.card_name} statement payment ({statement.period_end})",
        ),
    )

    statement.paid_amount = (statement.paid_amount + pay_money.amount).quantize(SCALE)
    if statement.paid_amount >= statement.statement_balance:
        statement.status = StatementStatus.PAID.value
    else:
        statement.status = StatementStatus.PARTIALLY_PAID.value

    await record_audit_log(
        session,
        user_id=user_id,
        action="credit_card.statement_pay",
        resource_type="credit_card_statement",
        resource_id=statement.id,
        details={"amount": pay_money.to_str(), "status": statement.status},
    )
    await session.commit()
    await session.refresh(statement)
    return _to_statement_response(statement)
