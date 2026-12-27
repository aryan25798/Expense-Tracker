"""Bills and EMIs domain service with ledger settlement and recurring scheduling."""

from __future__ import annotations

import calendar
import uuid
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ConflictError, NotFoundError
from app.core.money import SCALE, Money
from app.domains.audit.service import record_audit_log
from app.domains.bills.models import Bill, BillRecurrence, BillStatus
from app.domains.bills.schemas import (
    BillCreateRequest,
    BillPayRequest,
    BillResponse,
    BillsListResponse,
)
from app.domains.transactions.models import TransactionType
from app.domains.transactions.schemas import TransactionCreateRequest
from app.domains.transactions.service import create_transaction


def _advance_months(d: date, months: int) -> date:
    total = (d.month - 1) + months
    year = d.year + total // 12
    month = (total % 12) + 1
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(d.day, last_day))


def _next_due_date(current: date, recurrence: str) -> date | None:
    if recurrence == BillRecurrence.MONTHLY.value:
        return _advance_months(current, 1)
    if recurrence == BillRecurrence.QUARTERLY.value:
        return _advance_months(current, 3)
    if recurrence == BillRecurrence.ANNUAL.value:
        return _advance_months(current, 12)
    return None


def _effective_status(bill: Bill, today: date) -> str:
    if bill.status == BillStatus.UPCOMING.value and bill.due_date < today:
        return BillStatus.OVERDUE.value
    return bill.status


def _to_response(bill: Bill, today: date) -> BillResponse:
    return BillResponse(
        id=bill.id,
        title=bill.title,
        category=bill.category,
        amount=f"{bill.amount.quantize(SCALE):.4f}",
        currency=bill.currency,
        due_date=bill.due_date,
        recurrence=bill.recurrence,
        status=_effective_status(bill, today),
        paid_transaction_id=bill.paid_transaction_id,
        notes=bill.notes,
        created_at=bill.created_at,
    )


async def create_bill(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: BillCreateRequest,
) -> BillResponse:
    money = Money.of(payload.amount, payload.currency)
    bill = Bill(
        user_id=user_id,
        title=payload.title.strip(),
        category=payload.category.value,
        amount=money.amount,
        currency=money.currency,
        due_date=payload.due_date,
        recurrence=payload.recurrence.value,
        status=BillStatus.UPCOMING.value,
        source_account_id=payload.source_account_id,
        expense_account_id=payload.expense_account_id,
        notes=payload.notes.strip() if payload.notes else None,
    )
    session.add(bill)
    await session.flush()

    await record_audit_log(
        session,
        user_id=user_id,
        action="bill.create",
        resource_type="bill",
        resource_id=bill.id,
        details={"title": bill.title, "amount": money.to_str(), "due_date": str(bill.due_date)},
    )
    await session.commit()
    await session.refresh(bill)
    return _to_response(bill, date.today())


async def delete_bill(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    bill_id: uuid.UUID,
) -> None:
    bill = (
        await session.execute(select(Bill).where(Bill.id == bill_id, Bill.user_id == user_id))
    ).scalar_one_or_none()
    if bill is None:
        raise NotFoundError("Bill not found.", code="BILL_NOT_FOUND")
    if bill.status == BillStatus.PAID.value or bill.paid_transaction_id is not None:
        raise ConflictError(
            "Paid bills are linked to the ledger and cannot be deleted.",
            code="BILL_PAID_LOCKED",
        )
    await session.delete(bill)
    await record_audit_log(
        session,
        user_id=user_id,
        action="bill.delete",
        resource_type="bill",
        resource_id=bill_id,
        details={"title": bill.title},
    )
    await session.commit()


async def list_bills(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> BillsListResponse:
    bills = list(
        (
            await session.execute(
                select(Bill)
                .where(Bill.user_id == user_id)
                .order_by(Bill.due_date.asc(), Bill.title.asc())
            )
        )
        .scalars()
        .all()
    )
    today = date.today()
    upcoming_total = Decimal("0.0000")
    overdue_count = 0
    responses: list[BillResponse] = []

    for bill in bills:
        resp = _to_response(bill, today)
        responses.append(resp)
        if resp.status == BillStatus.OVERDUE.value:
            overdue_count += 1
            upcoming_total += bill.amount
        elif resp.status == BillStatus.UPCOMING.value:
            upcoming_total += bill.amount

    return BillsListResponse(
        bills=responses,
        upcoming_total=f"{upcoming_total.quantize(SCALE):.4f}",
        overdue_count=overdue_count,
    )


async def pay_bill(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    bill_id: uuid.UUID,
    payload: BillPayRequest,
) -> BillResponse:
    bill = (
        await session.execute(select(Bill).where(Bill.id == bill_id, Bill.user_id == user_id))
    ).scalar_one_or_none()
    if bill is None:
        raise NotFoundError("Bill not found.", code="BILL_NOT_FOUND")
    if bill.status == BillStatus.PAID.value:
        raise ConflictError("Bill has already been paid.", code="BILL_ALREADY_PAID")

    tx = await create_transaction(
        session,
        user_id=user_id,
        payload=TransactionCreateRequest(
            tx_type=TransactionType.EXPENSE,
            amount=bill.amount,
            currency=bill.currency,
            source_account_id=payload.source_account_id,
            destination_account_id=payload.expense_account_id,
            description=f"Bill payment: {bill.title}",
        ),
    )

    bill.status = BillStatus.PAID.value
    bill.paid_transaction_id = tx.id
    bill.source_account_id = payload.source_account_id
    bill.expense_account_id = payload.expense_account_id

    next_due = _next_due_date(bill.due_date, bill.recurrence)
    if next_due is not None:
        session.add(
            Bill(
                user_id=user_id,
                title=bill.title,
                category=bill.category,
                amount=bill.amount,
                currency=bill.currency,
                due_date=next_due,
                recurrence=bill.recurrence,
                status=BillStatus.UPCOMING.value,
                source_account_id=bill.source_account_id,
                expense_account_id=bill.expense_account_id,
                notes=bill.notes,
            )
        )

    await record_audit_log(
        session,
        user_id=user_id,
        action="bill.pay",
        resource_type="bill",
        resource_id=bill.id,
        details={
            "transaction_id": str(tx.id),
            "next_due_date": str(next_due) if next_due else None,
        },
    )
    await session.commit()
    await session.refresh(bill)
    return _to_response(bill, date.today())
