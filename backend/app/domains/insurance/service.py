"""Insurance policies domain service."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError
from app.core.money import SCALE, Money
from app.domains.audit.service import record_audit_log
from app.domains.insurance.models import InsurancePolicy, PolicyStatus, PremiumFrequency
from app.domains.insurance.schemas import (
    PoliciesSummaryResponse,
    PolicyCreateRequest,
    PolicyResponse,
    PolicyUpdateRequest,
)


def _annualize(amount: Decimal, frequency: str) -> Decimal:
    mult = {
        PremiumFrequency.MONTHLY.value: Decimal("12"),
        PremiumFrequency.QUARTERLY.value: Decimal("4"),
        PremiumFrequency.SEMI_ANNUAL.value: Decimal("2"),
        PremiumFrequency.ANNUAL.value: Decimal("1"),
    }.get(frequency, Decimal("1"))
    return (amount * mult).quantize(SCALE)


def _to_response(p: InsurancePolicy) -> PolicyResponse:
    annual = _annualize(p.premium_amount, p.premium_frequency)
    return PolicyResponse(
        id=p.id,
        insurer=p.insurer,
        policy_name=p.policy_name,
        policy_number_masked=p.policy_number_masked,
        policy_type=p.policy_type,
        sum_assured=f"{p.sum_assured.quantize(SCALE):.4f}",
        premium_amount=f"{p.premium_amount.quantize(SCALE):.4f}",
        annualized_premium=f"{annual:.4f}",
        currency=p.currency,
        premium_frequency=p.premium_frequency,
        start_date=p.start_date,
        renewal_date=p.renewal_date,
        status=p.status,
        nominee=p.nominee,
        created_at=p.created_at,
    )


async def create_policy(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: PolicyCreateRequest,
) -> PolicyResponse:
    sum_money = Money.of(payload.sum_assured, payload.currency)
    prem_money = Money.of(payload.premium_amount, payload.currency)
    policy = InsurancePolicy(
        user_id=user_id,
        insurer=payload.insurer.strip(),
        policy_name=payload.policy_name.strip(),
        policy_number_masked=payload.policy_number_masked.strip(),
        policy_type=payload.policy_type.value,
        sum_assured=sum_money.amount,
        premium_amount=prem_money.amount,
        currency=sum_money.currency,
        premium_frequency=payload.premium_frequency.value,
        start_date=payload.start_date,
        renewal_date=payload.renewal_date,
        status=PolicyStatus.ACTIVE.value,
        nominee=payload.nominee.strip() if payload.nominee else None,
    )
    session.add(policy)
    await session.flush()

    await record_audit_log(
        session,
        user_id=user_id,
        action="insurance.policy_create",
        resource_type="insurance_policy",
        resource_id=policy.id,
        details={"policy_type": policy.policy_type, "sum_assured": sum_money.to_str()},
    )
    await session.commit()
    await session.refresh(policy)
    return _to_response(policy)


async def delete_policy(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    policy_id: uuid.UUID,
) -> None:
    policy = (
        await session.execute(
            select(InsurancePolicy).where(
                InsurancePolicy.id == policy_id, InsurancePolicy.user_id == user_id
            )
        )
    ).scalar_one_or_none()
    if policy is None:
        raise NotFoundError("Insurance policy not found.", code="POLICY_NOT_FOUND")
    await session.delete(policy)
    await record_audit_log(
        session,
        user_id=user_id,
        action="insurance.policy_delete",
        resource_type="insurance_policy",
        resource_id=policy_id,
        details={"policy_name": policy.policy_name},
    )
    await session.commit()


async def list_policies(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> PoliciesSummaryResponse:
    policies = list(
        (
            await session.execute(
                select(InsurancePolicy)
                .where(InsurancePolicy.user_id == user_id)
                .order_by(InsurancePolicy.renewal_date.asc())
            )
        )
        .scalars()
        .all()
    )
    today = date.today()
    horizon = today + timedelta(days=60)
    active_count = 0
    total_sum = Decimal("0.0000")
    total_annual = Decimal("0.0000")
    renewals_due = 0

    items: list[PolicyResponse] = []
    for p in policies:
        resp = _to_response(p)
        items.append(resp)
        if p.status == PolicyStatus.ACTIVE.value:
            active_count += 1
            total_sum += p.sum_assured
            total_annual += Decimal(resp.annualized_premium)
            if today <= p.renewal_date <= horizon:
                renewals_due += 1

    return PoliciesSummaryResponse(
        policies=items,
        active_count=active_count,
        total_sum_assured=f"{total_sum.quantize(SCALE):.4f}",
        total_annual_premium=f"{total_annual.quantize(SCALE):.4f}",
        renewals_due_60d=renewals_due,
    )


async def update_policy(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    policy_id: uuid.UUID,
    payload: PolicyUpdateRequest,
) -> PolicyResponse:
    policy = (
        await session.execute(
            select(InsurancePolicy).where(
                InsurancePolicy.id == policy_id,
                InsurancePolicy.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if policy is None:
        raise NotFoundError("Insurance policy not found.", code="POLICY_NOT_FOUND")

    if payload.status is not None:
        policy.status = payload.status.value
    if payload.renewal_date is not None:
        policy.renewal_date = payload.renewal_date
    if payload.premium_amount is not None:
        policy.premium_amount = Money.of(payload.premium_amount, policy.currency).amount
    if payload.nominee is not None:
        policy.nominee = payload.nominee.strip() or None

    await record_audit_log(
        session,
        user_id=user_id,
        action="insurance.policy_update",
        resource_type="insurance_policy",
        resource_id=policy.id,
        details=payload.model_dump(mode="json", exclude_unset=True),
    )
    await session.commit()
    await session.refresh(policy)
    return _to_response(policy)
