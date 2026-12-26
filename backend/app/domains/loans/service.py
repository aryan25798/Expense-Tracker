"""Loans domain service: EMI calculation, amortization schedules, and ledger repayments."""

from __future__ import annotations

import calendar
import uuid
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_EVEN, Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ConflictError, NotFoundError, ValidationError
from app.core.money import SCALE, Money
from app.domains.accounts.models import AccountSubtype, AccountType, FinancialAccount
from app.domains.accounts.schemas import AccountCreateRequest
from app.domains.accounts.service import create_account
from app.domains.audit.service import record_audit_log
from app.domains.ledger.models import PostingDirection
from app.domains.ledger.schemas import PostingInput
from app.domains.ledger.service import post_journal_entry
from app.domains.loans.models import Loan, LoanRepayment, LoanStatus
from app.domains.loans.schemas import (
    AmortizationRow,
    AmortizationScheduleResponse,
    LoanCreateRequest,
    LoanRepaymentCreateRequest,
    LoanRepaymentResponse,
    LoanResponse,
    LoansSummaryResponse,
)
from app.domains.transactions.models import Transaction, TransactionStatus, TransactionType


def _add_months(d: date, months: int) -> date:
    total = (d.month - 1) + months
    year = d.year + total // 12
    month = (total % 12) + 1
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(d.day, last_day))


def calculate_emi(principal: Decimal, annual_rate_pct: Decimal, tenure_months: int) -> Decimal:
    """Compute exact reducing-balance monthly EMI using Decimal arithmetic."""
    if annual_rate_pct == Decimal("0"):
        return (principal / Decimal(tenure_months)).quantize(SCALE, rounding=ROUND_HALF_EVEN)
    monthly_rate = annual_rate_pct / Decimal("1200")
    factor = (Decimal("1") + monthly_rate) ** tenure_months
    emi = principal * monthly_rate * factor / (factor - Decimal("1"))
    return emi.quantize(SCALE, rounding=ROUND_HALF_EVEN)


def _to_response(loan: Loan) -> LoanResponse:
    return LoanResponse(
        id=loan.id,
        account_id=loan.account_id,
        lender=loan.lender,
        loan_name=loan.loan_name,
        loan_type=loan.loan_type,
        principal_amount=f"{loan.principal_amount.quantize(SCALE):.4f}",
        outstanding_principal=f"{loan.outstanding_principal.quantize(SCALE):.4f}",
        annual_interest_rate=f"{loan.annual_interest_rate:.4f}",
        tenure_months=loan.tenure_months,
        emi_amount=f"{loan.emi_amount.quantize(SCALE):.4f}",
        currency=loan.currency,
        start_date=loan.start_date,
        maturity_date=loan.maturity_date,
        status=loan.status,
        created_at=loan.created_at,
    )


async def create_loan(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: LoanCreateRequest,
) -> LoanResponse:
    principal = Money.of(payload.principal_amount, payload.currency).amount
    outstanding = (
        Money.of(payload.outstanding_principal, payload.currency).amount
        if payload.outstanding_principal is not None
        else principal
    )
    if outstanding > principal:
        raise ValidationError(
            "outstanding_principal cannot exceed principal_amount.",
            code="INVALID_OUTSTANDING_PRINCIPAL",
        )

    emi = (
        Money.of(payload.emi_amount, payload.currency).amount
        if payload.emi_amount is not None
        else calculate_emi(principal, payload.annual_interest_rate, payload.tenure_months)
    )

    acc_name = f"{payload.lender.strip()} {payload.loan_name.strip()}"[:120]
    account_resp = await create_account(
        session,
        user_id=user_id,
        payload=AccountCreateRequest(
            name=acc_name,
            account_type=AccountType.LIABILITY,
            subtype=AccountSubtype.LOAN,
            currency=payload.currency,
            institution=payload.lender.strip(),
            opening_balance=outstanding if outstanding > 0 else None,
        ),
    )

    maturity = _add_months(payload.start_date, payload.tenure_months)
    loan = Loan(
        user_id=user_id,
        account_id=account_resp.id,
        lender=payload.lender.strip(),
        loan_name=payload.loan_name.strip(),
        loan_type=payload.loan_type.value,
        principal_amount=principal,
        outstanding_principal=outstanding,
        annual_interest_rate=payload.annual_interest_rate,
        tenure_months=payload.tenure_months,
        emi_amount=emi,
        currency=payload.currency,
        start_date=payload.start_date,
        maturity_date=maturity,
        status=LoanStatus.CLOSED.value if outstanding == 0 else LoanStatus.ACTIVE.value,
    )
    session.add(loan)
    await session.flush()

    await record_audit_log(
        session,
        user_id=user_id,
        action="loan.create",
        resource_type="loan",
        resource_id=loan.id,
        details={"principal": f"{principal:.4f}", "emi": f"{emi:.4f}"},
    )
    await session.commit()
    await session.refresh(loan)
    return _to_response(loan)


async def list_loans(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> LoansSummaryResponse:
    loans = list(
        (
            await session.execute(
                select(Loan)
                .where(Loan.user_id == user_id)
                .order_by(Loan.status.asc(), Loan.maturity_date.asc())
            )
        )
        .scalars()
        .all()
    )
    total_outstanding = Decimal("0.0000")
    total_emi = Decimal("0.0000")
    for loan in loans:
        if loan.status == LoanStatus.ACTIVE.value:
            total_outstanding += loan.outstanding_principal
            total_emi += loan.emi_amount
    return LoansSummaryResponse(
        loans=[_to_response(loan) for loan in loans],
        total_outstanding=f"{total_outstanding.quantize(SCALE):.4f}",
        total_monthly_emi=f"{total_emi.quantize(SCALE):.4f}",
    )


async def get_amortization_schedule(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    loan_id: uuid.UUID,
) -> AmortizationScheduleResponse:
    loan = (
        await session.execute(select(Loan).where(Loan.id == loan_id, Loan.user_id == user_id))
    ).scalar_one_or_none()
    if loan is None:
        raise NotFoundError("Loan not found.", code="LOAN_NOT_FOUND")

    monthly_rate = loan.annual_interest_rate / Decimal("1200")
    balance = loan.principal_amount.quantize(SCALE)
    emi = loan.emi_amount.quantize(SCALE)
    schedule: list[AmortizationRow] = []
    total_interest = Decimal("0.0000")
    total_payable = Decimal("0.0000")

    for i in range(1, loan.tenure_months + 1):
        if balance <= Decimal("0.0000"):
            break
        opening = balance
        interest = (opening * monthly_rate).quantize(SCALE, rounding=ROUND_HALF_EVEN)
        if i == loan.tenure_months or (emi - interest) >= opening:
            principal_part = opening
            payment = (principal_part + interest).quantize(SCALE)
        else:
            principal_part = (emi - interest).quantize(SCALE)
            payment = emi
        closing = (opening - principal_part).quantize(SCALE)
        total_interest += interest
        total_payable += payment
        schedule.append(
            AmortizationRow(
                installment_number=i,
                payment_date=_add_months(loan.start_date, i),
                opening_balance=f"{opening:.4f}",
                emi_amount=f"{payment:.4f}",
                principal_component=f"{principal_part:.4f}",
                interest_component=f"{interest:.4f}",
                closing_balance=f"{closing:.4f}",
            )
        )
        balance = closing

    return AmortizationScheduleResponse(
        loan_id=loan.id,
        total_interest=f"{total_interest.quantize(SCALE):.4f}",
        total_payable=f"{total_payable.quantize(SCALE):.4f}",
        schedule=schedule,
    )


async def record_repayment(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    loan_id: uuid.UUID,
    payload: LoanRepaymentCreateRequest,
) -> LoanRepaymentResponse:
    loan = (
        await session.execute(select(Loan).where(Loan.id == loan_id, Loan.user_id == user_id))
    ).scalar_one_or_none()
    if loan is None:
        raise NotFoundError("Loan not found.", code="LOAN_NOT_FOUND")
    if loan.status == LoanStatus.CLOSED.value:
        raise ConflictError("Loan is already closed.", code="LOAN_ALREADY_CLOSED")

    principal_part = payload.principal_component.quantize(SCALE)
    interest_part = payload.interest_component.quantize(SCALE)
    total_paid = (principal_part + interest_part).quantize(SCALE)
    if total_paid <= Decimal("0"):
        raise ValidationError("Total repayment must be positive.", code="INVALID_REPAYMENT")
    if principal_part > loan.outstanding_principal:
        raise ValidationError(
            "principal_component exceeds outstanding_principal.",
            code="OVERPAYMENT_NOT_ALLOWED",
        )

    tx_id: uuid.UUID | None = None
    if payload.source_account_id is not None:
        source_acc = (
            await session.execute(
                select(FinancialAccount).where(
                    FinancialAccount.id == payload.source_account_id,
                    FinancialAccount.user_id == user_id,
                )
            )
        ).scalar_one_or_none()
        if source_acc is None or source_acc.account_type != AccountType.ASSET.value:
            raise ValidationError(
                "source_account_id must be a valid user-owned asset account.",
                code="INVALID_SOURCE_ACCOUNT",
            )
        postings: list[PostingInput] = [
            PostingInput(
                account_id=source_acc.id,
                direction=PostingDirection.CREDIT,
                amount=total_paid,
                currency=loan.currency,
            )
        ]
        if principal_part > 0:
            postings.append(
                PostingInput(
                    account_id=loan.account_id,
                    direction=PostingDirection.DEBIT,
                    amount=principal_part,
                    currency=loan.currency,
                )
            )
        if interest_part > 0:
            if payload.interest_expense_account_id is None:
                raise ValidationError(
                    "interest_expense_account_id is required when interest_component > 0.",
                    code="INTEREST_ACCOUNT_REQUIRED",
                )
            postings.append(
                PostingInput(
                    account_id=payload.interest_expense_account_id,
                    direction=PostingDirection.DEBIT,
                    amount=interest_part,
                    currency=loan.currency,
                )
            )

        now = datetime.now(UTC)
        tx = Transaction(
            user_id=user_id,
            tx_type=TransactionType.TRANSFER.value,
            amount=total_paid,
            currency=loan.currency,
            description=(
                f"Loan {'prepayment' if payload.is_prepayment else 'EMI'}: {loan.loan_name}"
            ),
            occurred_at=now,
            status=TransactionStatus.POSTED.value,
        )
        session.add(tx)
        await session.flush()
        await post_journal_entry(
            session,
            user_id=user_id,
            memo=tx.description,
            postings=postings,
            posted_at=now,
            transaction_id=tx.id,
        )
        tx_id = tx.id

    loan.outstanding_principal = (loan.outstanding_principal - principal_part).quantize(SCALE)
    if loan.outstanding_principal == Decimal("0.0000"):
        loan.status = LoanStatus.CLOSED.value

    repayment = LoanRepayment(
        user_id=user_id,
        loan_id=loan.id,
        payment_date=payload.payment_date,
        total_paid=total_paid,
        principal_component=principal_part,
        interest_component=interest_part,
        is_prepayment=payload.is_prepayment,
        transaction_id=tx_id,
    )
    session.add(repayment)
    await session.flush()

    await record_audit_log(
        session,
        user_id=user_id,
        action="loan.repayment",
        resource_type="loan",
        resource_id=loan.id,
        details={
            "total_paid": f"{total_paid:.4f}",
            "principal": f"{principal_part:.4f}",
            "interest": f"{interest_part:.4f}",
            "is_prepayment": payload.is_prepayment,
        },
    )
    await session.commit()
    await session.refresh(repayment)
    await session.refresh(loan)

    return LoanRepaymentResponse(
        id=repayment.id,
        loan_id=loan.id,
        payment_date=repayment.payment_date,
        total_paid=f"{repayment.total_paid.quantize(SCALE):.4f}",
        principal_component=f"{repayment.principal_component.quantize(SCALE):.4f}",
        interest_component=f"{repayment.interest_component.quantize(SCALE):.4f}",
        is_prepayment=repayment.is_prepayment,
        transaction_id=repayment.transaction_id,
        remaining_outstanding=f"{loan.outstanding_principal.quantize(SCALE):.4f}",
        loan_status=loan.status,
    )
