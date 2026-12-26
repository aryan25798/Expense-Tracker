"""Net worth domain service combining ledger accounts and standalone investments."""

from __future__ import annotations

import uuid
from datetime import date
from decimal import ROUND_HALF_EVEN, Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.money import SCALE
from app.domains.accounts.models import AccountType, FinancialAccount
from app.domains.audit.service import record_audit_log
from app.domains.investments.models import InvestmentHolding
from app.domains.ledger.service import compute_account_balances
from app.domains.net_worth.models import NetWorthSnapshot
from app.domains.net_worth.schemas import NetWorthSnapshotResponse, NetWorthSummaryResponse


async def compute_current_net_worth(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    currency: str,
) -> NetWorthSummaryResponse:
    """Compute authoritative net worth without double-counting linked investment holdings."""
    ccy = currency.strip().upper()
    accounts = list(
        (
            await session.execute(
                select(FinancialAccount).where(
                    FinancialAccount.user_id == user_id,
                    FinancialAccount.currency == ccy,
                    FinancialAccount.is_active.is_(True),
                )
            )
        )
        .scalars()
        .all()
    )
    balances = await compute_account_balances(session, user_id=user_id, accounts=accounts)

    ledger_assets = Decimal("0.0000")
    total_liabilities = Decimal("0.0000")
    for acc in accounts:
        bal = balances.get(acc.id, Decimal("0.0000"))
        if acc.account_type == AccountType.ASSET.value:
            ledger_assets += bal
        elif acc.account_type == AccountType.LIABILITY.value:
            total_liabilities += bal

    # Only add holdings NOT linked to a ledger asset account to prevent double-counting.
    standalone_holdings = list(
        (
            await session.execute(
                select(InvestmentHolding).where(
                    InvestmentHolding.user_id == user_id,
                    InvestmentHolding.currency == ccy,
                    InvestmentHolding.account_id.is_(None),
                )
            )
        )
        .scalars()
        .all()
    )
    investment_value = sum(
        (
            (h.quantity * h.current_price).quantize(SCALE, rounding=ROUND_HALF_EVEN)
            for h in standalone_holdings
        ),
        Decimal("0.0000"),
    )

    total_assets = (ledger_assets + investment_value).quantize(SCALE)
    net_worth = (total_assets - total_liabilities).quantize(SCALE)
    return NetWorthSummaryResponse(
        currency=ccy,
        snapshot_date=date.today(),
        ledger_assets=f"{ledger_assets.quantize(SCALE):.4f}",
        investment_value=f"{investment_value.quantize(SCALE):.4f}",
        total_assets=f"{total_assets:.4f}",
        total_liabilities=f"{total_liabilities.quantize(SCALE):.4f}",
        net_worth=f"{net_worth:.4f}",
    )


async def capture_snapshot(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    currency: str,
) -> NetWorthSnapshotResponse:
    summary = await compute_current_net_worth(session, user_id=user_id, currency=currency)
    existing = (
        await session.execute(
            select(NetWorthSnapshot).where(
                NetWorthSnapshot.user_id == user_id,
                NetWorthSnapshot.snapshot_date == summary.snapshot_date,
                NetWorthSnapshot.currency == summary.currency,
            )
        )
    ).scalar_one_or_none()

    if existing is None:
        snap = NetWorthSnapshot(
            user_id=user_id,
            snapshot_date=summary.snapshot_date,
            currency=summary.currency,
            ledger_assets=Decimal(summary.ledger_assets),
            investment_value=Decimal(summary.investment_value),
            total_assets=Decimal(summary.total_assets),
            total_liabilities=Decimal(summary.total_liabilities),
            net_worth=Decimal(summary.net_worth),
        )
        session.add(snap)
        await session.flush()
    else:
        existing.ledger_assets = Decimal(summary.ledger_assets)
        existing.investment_value = Decimal(summary.investment_value)
        existing.total_assets = Decimal(summary.total_assets)
        existing.total_liabilities = Decimal(summary.total_liabilities)
        existing.net_worth = Decimal(summary.net_worth)
        snap = existing

    await record_audit_log(
        session,
        user_id=user_id,
        action="net_worth.snapshot",
        resource_type="net_worth_snapshot",
        resource_id=snap.id,
        details={"net_worth": summary.net_worth, "currency": summary.currency},
    )
    await session.commit()
    await session.refresh(snap)

    return NetWorthSnapshotResponse(
        id=snap.id,
        currency=snap.currency,
        snapshot_date=snap.snapshot_date,
        ledger_assets=f"{snap.ledger_assets.quantize(SCALE):.4f}",
        investment_value=f"{snap.investment_value.quantize(SCALE):.4f}",
        total_assets=f"{snap.total_assets.quantize(SCALE):.4f}",
        total_liabilities=f"{snap.total_liabilities.quantize(SCALE):.4f}",
        net_worth=f"{snap.net_worth.quantize(SCALE):.4f}",
        created_at=snap.created_at,
    )


async def list_snapshots(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    currency: str,
) -> list[NetWorthSnapshotResponse]:
    ccy = currency.strip().upper()
    snaps = list(
        (
            await session.execute(
                select(NetWorthSnapshot)
                .where(NetWorthSnapshot.user_id == user_id, NetWorthSnapshot.currency == ccy)
                .order_by(NetWorthSnapshot.snapshot_date.asc())
            )
        )
        .scalars()
        .all()
    )
    return [
        NetWorthSnapshotResponse(
            id=s.id,
            currency=s.currency,
            snapshot_date=s.snapshot_date,
            ledger_assets=f"{s.ledger_assets.quantize(SCALE):.4f}",
            investment_value=f"{s.investment_value.quantize(SCALE):.4f}",
            total_assets=f"{s.total_assets.quantize(SCALE):.4f}",
            total_liabilities=f"{s.total_liabilities.quantize(SCALE):.4f}",
            net_worth=f"{s.net_worth.quantize(SCALE):.4f}",
            created_at=s.created_at,
        )
        for s in snaps
    ]
