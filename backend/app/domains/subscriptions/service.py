"""Subscriptions domain service with monthly/annual commitment normalization."""

from __future__ import annotations

import uuid
from decimal import ROUND_HALF_EVEN, Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError
from app.core.money import SCALE, Money
from app.domains.audit.service import record_audit_log
from app.domains.subscriptions.models import BillingCycle, Subscription, SubscriptionStatus
from app.domains.subscriptions.schemas import (
    SubscriptionCreateRequest,
    SubscriptionResponse,
    SubscriptionsSummaryResponse,
    SubscriptionUpdateRequest,
)

_WEEKS_PER_MONTH = Decimal("52") / Decimal("12")


def _monthly_equivalent(amount: Decimal, billing_cycle: str) -> Decimal:
    if billing_cycle == BillingCycle.WEEKLY.value:
        return (amount * _WEEKS_PER_MONTH).quantize(SCALE, rounding=ROUND_HALF_EVEN)
    if billing_cycle == BillingCycle.MONTHLY.value:
        return amount.quantize(SCALE, rounding=ROUND_HALF_EVEN)
    if billing_cycle == BillingCycle.QUARTERLY.value:
        return (amount / Decimal("3")).quantize(SCALE, rounding=ROUND_HALF_EVEN)
    if billing_cycle == BillingCycle.ANNUAL.value:
        return (amount / Decimal("12")).quantize(SCALE, rounding=ROUND_HALF_EVEN)
    return amount.quantize(SCALE, rounding=ROUND_HALF_EVEN)


def _to_response(sub: Subscription) -> SubscriptionResponse:
    monthly = _monthly_equivalent(sub.amount, sub.billing_cycle)
    price_changed = sub.last_amount is not None and sub.last_amount != sub.amount
    return SubscriptionResponse(
        id=sub.id,
        provider=sub.provider,
        plan_name=sub.plan_name,
        amount=f"{sub.amount.quantize(SCALE):.4f}",
        last_amount=(
            f"{sub.last_amount.quantize(SCALE):.4f}" if sub.last_amount is not None else None
        ),
        price_changed=price_changed,
        currency=sub.currency,
        billing_cycle=sub.billing_cycle,
        monthly_equivalent=f"{monthly:.4f}",
        next_renewal_date=sub.next_renewal_date,
        trial_ends_at=sub.trial_ends_at,
        status=sub.status,
        notes=sub.notes,
        created_at=sub.created_at,
    )


async def create_subscription(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: SubscriptionCreateRequest,
) -> SubscriptionResponse:
    money = Money.of(payload.amount, payload.currency)
    sub = Subscription(
        user_id=user_id,
        provider=payload.provider.strip(),
        plan_name=payload.plan_name.strip() if payload.plan_name else None,
        amount=money.amount,
        currency=money.currency,
        billing_cycle=payload.billing_cycle.value,
        next_renewal_date=payload.next_renewal_date,
        trial_ends_at=payload.trial_ends_at,
        payment_account_id=payload.payment_account_id,
        expense_account_id=payload.expense_account_id,
        status=SubscriptionStatus.ACTIVE.value,
        notes=payload.notes.strip() if payload.notes else None,
    )
    session.add(sub)
    await session.flush()

    await record_audit_log(
        session,
        user_id=user_id,
        action="subscription.create",
        resource_type="subscription",
        resource_id=sub.id,
        details={"provider": sub.provider, "amount": money.to_str(), "cycle": sub.billing_cycle},
    )
    await session.commit()
    await session.refresh(sub)
    return _to_response(sub)


async def delete_subscription(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    subscription_id: uuid.UUID,
) -> None:
    sub = (
        await session.execute(
            select(Subscription).where(
                Subscription.id == subscription_id, Subscription.user_id == user_id
            )
        )
    ).scalar_one_or_none()
    if sub is None:
        raise NotFoundError("Subscription not found.", code="SUBSCRIPTION_NOT_FOUND")
    await session.delete(sub)
    await record_audit_log(
        session,
        user_id=user_id,
        action="subscription.delete",
        resource_type="subscription",
        resource_id=subscription_id,
        details={"provider": sub.provider},
    )
    await session.commit()


async def list_subscriptions(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> SubscriptionsSummaryResponse:
    subs = list(
        (
            await session.execute(
                select(Subscription)
                .where(Subscription.user_id == user_id)
                .order_by(Subscription.next_renewal_date.asc(), Subscription.provider.asc())
            )
        )
        .scalars()
        .all()
    )
    active_count = 0
    monthly_total = Decimal("0.0000")
    responses: list[SubscriptionResponse] = []
    for sub in subs:
        resp = _to_response(sub)
        responses.append(resp)
        if sub.status == SubscriptionStatus.ACTIVE.value:
            active_count += 1
            monthly_total += _monthly_equivalent(sub.amount, sub.billing_cycle)

    monthly_total = monthly_total.quantize(SCALE, rounding=ROUND_HALF_EVEN)
    annual_total = (monthly_total * Decimal("12")).quantize(SCALE, rounding=ROUND_HALF_EVEN)
    return SubscriptionsSummaryResponse(
        subscriptions=responses,
        active_count=active_count,
        monthly_total=f"{monthly_total:.4f}",
        annual_total=f"{annual_total:.4f}",
    )


async def update_subscription(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    subscription_id: uuid.UUID,
    payload: SubscriptionUpdateRequest,
) -> SubscriptionResponse:
    sub = (
        await session.execute(
            select(Subscription).where(
                Subscription.id == subscription_id,
                Subscription.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if sub is None:
        raise NotFoundError("Subscription not found.", code="SUBSCRIPTION_NOT_FOUND")

    if payload.amount is not None:
        new_amt = Money.of(payload.amount, sub.currency).amount
        if new_amt != sub.amount:
            sub.last_amount = sub.amount
            sub.amount = new_amt
    if payload.plan_name is not None:
        sub.plan_name = payload.plan_name.strip() or None
    if payload.billing_cycle is not None:
        sub.billing_cycle = payload.billing_cycle.value
    if payload.next_renewal_date is not None:
        sub.next_renewal_date = payload.next_renewal_date
    if payload.status is not None:
        sub.status = payload.status.value
    if payload.notes is not None:
        sub.notes = payload.notes.strip() or None

    await record_audit_log(
        session,
        user_id=user_id,
        action="subscription.update",
        resource_type="subscription",
        resource_id=sub.id,
        details=payload.model_dump(mode="json", exclude_unset=True),
    )
    await session.commit()
    await session.refresh(sub)
    return _to_response(sub)
