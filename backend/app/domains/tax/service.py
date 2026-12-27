"""Indian financial-year tax service with versioned slab calculations."""

from __future__ import annotations

import uuid
from decimal import ROUND_HALF_EVEN, Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.money import SCALE, Money
from app.domains.audit.service import record_audit_log
from app.domains.tax.models import TaxRecord, TaxRecordType
from app.domains.tax.schemas import (
    TaxRecordCreateRequest,
    TaxRecordResponse,
    TaxSummaryResponse,
)

_CESS_RATE = Decimal("0.04")
_CAP_80C = Decimal("150000")
_CAP_NPS_80CCD1B = Decimal("50000")
_STD_DED_NEW = Decimal("75000")
_STD_DED_OLD = Decimal("50000")
_REBATE_87A_NEW_LIMIT = Decimal("1200000")
_REBATE_87A_NEW_MAX = Decimal("60000")
_REBATE_87A_OLD_LIMIT = Decimal("500000")
_REBATE_87A_OLD_MAX = Decimal("12500")
_STCG_111A_RATE = Decimal("0.20")
_LTCG_112A_RATE = Decimal("0.125")
_LTCG_112A_EXEMPTION = Decimal("125000")

_NEW_SLABS: list[tuple[Decimal | None, Decimal]] = [
    (Decimal("400000"), Decimal("0.00")),
    (Decimal("800000"), Decimal("0.05")),
    (Decimal("1200000"), Decimal("0.10")),
    (Decimal("1600000"), Decimal("0.15")),
    (Decimal("2000000"), Decimal("0.20")),
    (Decimal("2400000"), Decimal("0.25")),
    (None, Decimal("0.30")),
]

_OLD_SLABS: list[tuple[Decimal | None, Decimal]] = [
    (Decimal("250000"), Decimal("0.00")),
    (Decimal("500000"), Decimal("0.05")),
    (Decimal("1000000"), Decimal("0.20")),
    (None, Decimal("0.30")),
]


def _compute_slab_tax_before_cess(
    taxable_income: Decimal, slabs: list[tuple[Decimal | None, Decimal]]
) -> Decimal:
    if taxable_income <= Decimal("0"):
        return Decimal("0")
    remaining = taxable_income
    prev_limit = Decimal("0")
    tax = Decimal("0")

    for upper, rate in slabs:
        if remaining <= Decimal("0"):
            break
        if upper is None:
            tax += remaining * rate
            remaining = Decimal("0")
        else:
            band = upper - prev_limit
            chunk = min(remaining, band)
            tax += chunk * rate
            remaining -= chunk
            prev_limit = upper

    return tax


def _compute_regime_tax(
    taxable_income: Decimal,
    *,
    regime: str,
    stcg: Decimal = Decimal("0"),
    ltcg: Decimal = Decimal("0"),
) -> Decimal:
    slabs = _NEW_SLABS if regime == "new" else _OLD_SLABS
    slab_tax = _compute_slab_tax_before_cess(taxable_income, slabs)

    if regime == "new":
        if taxable_income <= _REBATE_87A_NEW_LIMIT:
            slab_tax = max(Decimal("0"), slab_tax - _REBATE_87A_NEW_MAX)
        else:
            # Section 87A marginal relief: tax on normal income cannot exceed excess over ₹12L
            excess = taxable_income - _REBATE_87A_NEW_LIMIT
            if slab_tax > excess:
                slab_tax = excess
    else:
        if taxable_income <= _REBATE_87A_OLD_LIMIT:
            slab_tax = max(Decimal("0"), slab_tax - _REBATE_87A_OLD_MAX)

    stcg_tax = max(Decimal("0"), stcg) * _STCG_111A_RATE
    ltcg_tax = max(Decimal("0"), ltcg - _LTCG_112A_EXEMPTION) * _LTCG_112A_RATE

    total_before_cess = slab_tax + stcg_tax + ltcg_tax
    total_with_cess = total_before_cess * (Decimal("1") + _CESS_RATE)
    return total_with_cess.quantize(SCALE, rounding=ROUND_HALF_EVEN)


async def create_tax_record(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: TaxRecordCreateRequest,
) -> TaxRecordResponse:
    money = Money.of(payload.amount, payload.currency)
    record = TaxRecord(
        user_id=user_id,
        financial_year=payload.financial_year.strip().upper(),
        record_type=payload.record_type.value,
        section=payload.section.strip() if payload.section else None,
        title=payload.title.strip(),
        amount=money.amount,
        currency=money.currency,
        notes=payload.notes.strip() if payload.notes else None,
    )
    session.add(record)
    await session.flush()

    await record_audit_log(
        session,
        user_id=user_id,
        action="tax.record_create",
        resource_type="tax_record",
        resource_id=record.id,
        details={"financial_year": record.financial_year, "type": record.record_type},
    )
    await session.commit()
    await session.refresh(record)
    return TaxRecordResponse(
        id=record.id,
        financial_year=record.financial_year,
        record_type=record.record_type,
        section=record.section,
        title=record.title,
        amount=f"{record.amount.quantize(SCALE):.4f}",
        currency=record.currency,
        notes=record.notes,
        created_at=record.created_at,
    )


async def delete_tax_record(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    record_id: uuid.UUID,
) -> None:
    from app.core.errors import NotFoundError

    record = (
        await session.execute(
            select(TaxRecord).where(TaxRecord.id == record_id, TaxRecord.user_id == user_id)
        )
    ).scalar_one_or_none()
    if record is None:
        raise NotFoundError("Tax record not found.", code="TAX_RECORD_NOT_FOUND")
    await session.delete(record)
    await record_audit_log(
        session,
        user_id=user_id,
        action="tax.record_delete",
        resource_type="tax_record",
        resource_id=record_id,
        details={"financial_year": record.financial_year, "title": record.title},
    )
    await session.commit()


async def list_tax_records(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    financial_year: str | None = None,
) -> list[TaxRecordResponse]:
    stmt = select(TaxRecord).where(TaxRecord.user_id == user_id)
    if financial_year:
        stmt = stmt.where(TaxRecord.financial_year == financial_year.strip().upper())
    stmt = stmt.order_by(TaxRecord.financial_year.desc(), TaxRecord.created_at.desc())
    records = list((await session.execute(stmt)).scalars().all())
    return [
        TaxRecordResponse(
            id=r.id,
            financial_year=r.financial_year,
            record_type=r.record_type,
            section=r.section,
            title=r.title,
            amount=f"{r.amount.quantize(SCALE):.4f}",
            currency=r.currency,
            notes=r.notes,
            created_at=r.created_at,
        )
        for r in records
    ]


async def get_tax_summary(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    financial_year: str,
) -> TaxSummaryResponse:
    fy = financial_year.strip().upper()
    records = list(
        (
            await session.execute(
                select(TaxRecord).where(
                    TaxRecord.user_id == user_id,
                    TaxRecord.financial_year == fy,
                )
            )
        )
        .scalars()
        .all()
    )

    gross_income = Decimal("0")
    stcg = Decimal("0")
    ltcg = Decimal("0")
    ded_80c = Decimal("0")
    ded_80d = Decimal("0")
    ded_nps = Decimal("0")
    hra = Decimal("0")
    tds_paid = Decimal("0")

    for r in records:
        if r.record_type == TaxRecordType.INCOME_SALARY.value:
            gross_income += r.amount
        elif r.record_type == TaxRecordType.CAPITAL_GAIN_STCG.value:
            stcg += r.amount
        elif r.record_type == TaxRecordType.CAPITAL_GAIN_LTCG.value:
            ltcg += r.amount
        elif r.record_type == TaxRecordType.DEDUCTION_80C.value:
            ded_80c += r.amount
        elif r.record_type == TaxRecordType.DEDUCTION_80D.value:
            ded_80d += r.amount
        elif r.record_type == TaxRecordType.DEDUCTION_NPS.value:
            ded_nps += r.amount
        elif r.record_type == TaxRecordType.HRA.value:
            hra += r.amount
        elif r.record_type in {TaxRecordType.TDS.value, TaxRecordType.ADVANCE_TAX.value}:
            tds_paid += r.amount

    allowed_80c = min(ded_80c, _CAP_80C)
    allowed_nps = min(ded_nps, _CAP_NPS_80CCD1B)

    new_taxable = max(Decimal("0"), gross_income - _STD_DED_NEW)
    old_taxable = max(
        Decimal("0"),
        gross_income - _STD_DED_OLD - allowed_80c - ded_80d - allowed_nps - hra,
    )

    new_tax = _compute_regime_tax(new_taxable, regime="new", stcg=stcg, ltcg=ltcg)
    old_tax = _compute_regime_tax(old_taxable, regime="old", stcg=stcg, ltcg=ltcg)
    recommended = "new" if new_tax <= old_tax else "old"
    best_tax = min(new_tax, old_tax)
    net_payable = max(Decimal("0"), best_tax - tds_paid).quantize(SCALE)

    return TaxSummaryResponse(
        financial_year=fy,
        rule_version="IN-FY2025-26-v2",
        gross_income=f"{gross_income.quantize(SCALE):.4f}",
        capital_gains_stcg=f"{stcg.quantize(SCALE):.4f}",
        capital_gains_ltcg=f"{ltcg.quantize(SCALE):.4f}",
        deduction_80c_claimed=f"{ded_80c.quantize(SCALE):.4f}",
        deduction_80c_allowed=f"{allowed_80c.quantize(SCALE):.4f}",
        deduction_80d=f"{ded_80d.quantize(SCALE):.4f}",
        deduction_nps_allowed=f"{allowed_nps.quantize(SCALE):.4f}",
        hra_exemption=f"{hra.quantize(SCALE):.4f}",
        new_regime_taxable_income=f"{new_taxable.quantize(SCALE):.4f}",
        new_regime_tax=f"{new_tax:.4f}",
        old_regime_taxable_income=f"{old_taxable.quantize(SCALE):.4f}",
        old_regime_tax=f"{old_tax:.4f}",
        recommended_regime=recommended,
        tds_and_advance_paid=f"{tds_paid.quantize(SCALE):.4f}",
        net_tax_payable=f"{net_payable:.4f}",
    )
