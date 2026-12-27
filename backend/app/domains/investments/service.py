"""Investments domain service tracking cost basis, gains, and asset allocation."""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import UTC, datetime
from decimal import ROUND_HALF_EVEN, Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc
from app.core.errors import NotFoundError, ValidationError
from app.core.money import SCALE
from app.domains.accounts.models import FinancialAccount
from app.domains.audit.service import record_audit_log
from app.domains.investments.models import (
    InvestmentAction,
    InvestmentHolding,
    InvestmentTransaction,
)
from app.domains.investments.schemas import (
    AllocationSlice,
    HoldingCreateRequest,
    HoldingResponse,
    InvestmentTxCreateRequest,
    PortfolioSummaryResponse,
)

_QTY_SCALE = Decimal("0.000001")
_TWO_DP = Decimal("0.01")


def _to_holding_response(h: InvestmentHolding) -> HoldingResponse:
    qty = h.quantity.quantize(_QTY_SCALE)
    avg = h.average_cost.quantize(SCALE)
    price = h.current_price.quantize(SCALE)
    cost_basis = (qty * avg).quantize(SCALE, rounding=ROUND_HALF_EVEN)
    current_value = (qty * price).quantize(SCALE, rounding=ROUND_HALF_EVEN)
    unrealized = (current_value - cost_basis).quantize(SCALE, rounding=ROUND_HALF_EVEN)
    unrealized_pct = (
        ((unrealized / cost_basis) * Decimal("100")).quantize(_TWO_DP, rounding=ROUND_HALF_EVEN)
        if cost_basis > Decimal("0")
        else Decimal("0.00")
    )
    return HoldingResponse(
        id=h.id,
        account_id=h.account_id,
        name=h.name,
        symbol=h.symbol,
        asset_class=h.asset_class,
        quantity=f"{qty:.6f}",
        average_cost=f"{avg:.4f}",
        cost_basis=f"{cost_basis:.4f}",
        current_price=f"{price:.4f}",
        current_value=f"{current_value:.4f}",
        unrealized_gain=f"{unrealized:.4f}",
        unrealized_gain_pct=f"{unrealized_pct:.2f}",
        realized_gain=f"{h.realized_gain.quantize(SCALE):.4f}",
        dividends_interest=f"{h.dividends_interest.quantize(SCALE):.4f}",
        valuation_source=h.valuation_source,
        currency=h.currency,
        last_valued_at=ensure_utc(h.last_valued_at),
        notes=h.notes,
    )


async def create_holding(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: HoldingCreateRequest,
) -> HoldingResponse:
    if payload.account_id is not None:
        acc = (
            await session.execute(
                select(FinancialAccount).where(
                    FinancialAccount.id == payload.account_id,
                    FinancialAccount.user_id == user_id,
                )
            )
        ).scalar_one_or_none()
        if acc is None:
            raise NotFoundError("Linked financial account not found.", code="ACCOUNT_NOT_FOUND")

    now = datetime.now(UTC)
    holding = InvestmentHolding(
        user_id=user_id,
        account_id=payload.account_id,
        name=payload.name.strip(),
        symbol=payload.symbol.strip().upper() if payload.symbol else None,
        asset_class=payload.asset_class.value,
        quantity=payload.quantity.quantize(_QTY_SCALE),
        average_cost=payload.average_cost.quantize(SCALE),
        current_price=payload.current_price.quantize(SCALE),
        valuation_source=payload.valuation_source.value,
        currency=payload.currency,
        last_valued_at=now,
        notes=payload.notes.strip() if payload.notes else None,
    )
    session.add(holding)
    await session.flush()

    await record_audit_log(
        session,
        user_id=user_id,
        action="investment.holding_create",
        resource_type="investment_holding",
        resource_id=holding.id,
        details={"name": holding.name, "asset_class": holding.asset_class},
    )
    await session.commit()
    await session.refresh(holding)
    return _to_holding_response(holding)


async def delete_holding(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    holding_id: uuid.UUID,
) -> None:
    holding = (
        await session.execute(
            select(InvestmentHolding).where(
                InvestmentHolding.id == holding_id,
                InvestmentHolding.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if holding is None:
        raise NotFoundError("Investment holding not found.", code="HOLDING_NOT_FOUND")
    await session.delete(holding)
    await record_audit_log(
        session,
        user_id=user_id,
        action="investment.holding_delete",
        resource_type="investment_holding",
        resource_id=holding_id,
        details={"name": holding.name},
    )
    await session.commit()


async def refresh_holding_quote(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    holding_id: uuid.UUID,
) -> HoldingResponse:
    """Fetch live NAV (AMFI code via mfapi.in) or market price (Yahoo Finance chart API)."""
    import httpx

    from app.core.errors import ServiceUnavailableError

    holding = (
        await session.execute(
            select(InvestmentHolding).where(
                InvestmentHolding.id == holding_id,
                InvestmentHolding.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if holding is None:
        raise NotFoundError("Investment holding not found.", code="HOLDING_NOT_FOUND")
    symbol = (holding.symbol or "").strip()
    if not symbol:
        raise ValidationError(
            "Add a ticker symbol (e.g. RELIANCE.NS) or 6-digit AMFI scheme code first.",
            code="SYMBOL_REQUIRED",
        )

    price: Decimal | None = None
    try:
        async with httpx.AsyncClient(
            timeout=6.0,
            headers={"User-Agent": "MeridianPFCC/1.0"},
        ) as client:
            if symbol.isdigit():
                resp = await client.get(f"https://api.mfapi.in/mf/{symbol}/latest")
                if resp.status_code == 200:
                    data = resp.json()
                    items = data.get("data") or []
                    if items and items[0].get("nav"):
                        price = Decimal(str(items[0]["nav"]))
            else:
                resp = await client.get(
                    f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?interval=1d&range=1d"
                )
                if resp.status_code == 200:
                    data = resp.json()
                    raw_price = (
                        data.get("chart", {})
                        .get("result", [{}])[0]
                        .get("meta", {})
                        .get("regularMarketPrice")
                    )
                    if raw_price is not None:
                        price = Decimal(str(raw_price))
    except Exception as exc:
        raise ServiceUnavailableError(
            f"Live quote provider unreachable: {type(exc).__name__}",
            code="QUOTE_PROVIDER_UNAVAILABLE",
        ) from exc

    if price is None or price <= Decimal("0"):
        raise ServiceUnavailableError(
            f"Could not fetch a valid market price for '{symbol}'.",
            code="QUOTE_NOT_FOUND",
        )

    holding.current_price = price.quantize(SCALE)
    holding.valuation_source = "verified_market"
    holding.last_valued_at = datetime.now(UTC)
    await record_audit_log(
        session,
        user_id=user_id,
        action="investment.quote_refresh",
        resource_type="investment_holding",
        resource_id=holding.id,
        details={"symbol": symbol, "price": f"{holding.current_price:.4f}"},
    )
    await session.commit()
    await session.refresh(holding)
    return _to_holding_response(holding)


async def list_holdings(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> PortfolioSummaryResponse:
    holdings = list(
        (
            await session.execute(
                select(InvestmentHolding)
                .where(InvestmentHolding.user_id == user_id)
                .order_by(InvestmentHolding.asset_class, InvestmentHolding.name)
            )
        )
        .scalars()
        .all()
    )

    total_cost = Decimal("0.0000")
    total_value = Decimal("0.0000")
    total_realized = Decimal("0.0000")
    total_income = Decimal("0.0000")
    by_class: dict[str, Decimal] = defaultdict(lambda: Decimal("0.0000"))

    items: list[HoldingResponse] = []
    for h in holdings:
        resp = _to_holding_response(h)
        items.append(resp)
        cost_val = Decimal(resp.cost_basis)
        curr_val = Decimal(resp.current_value)
        total_cost += cost_val
        total_value += curr_val
        total_realized += h.realized_gain
        total_income += h.dividends_interest
        by_class[h.asset_class] += curr_val

    allocation = [
        AllocationSlice(
            asset_class=cls,
            value=f"{val.quantize(SCALE):.4f}",
            percentage=(
                f"{((val / total_value) * Decimal('100')).quantize(_TWO_DP):.2f}"
                if total_value > Decimal("0")
                else "0.00"
            ),
        )
        for cls, val in sorted(by_class.items(), key=lambda kv: kv[1], reverse=True)
    ]

    return PortfolioSummaryResponse(
        holdings=items,
        total_cost_basis=f"{total_cost.quantize(SCALE):.4f}",
        total_current_value=f"{total_value.quantize(SCALE):.4f}",
        total_unrealized_gain=f"{(total_value - total_cost).quantize(SCALE):.4f}",
        total_realized_gain=f"{total_realized.quantize(SCALE):.4f}",
        total_dividends_interest=f"{total_income.quantize(SCALE):.4f}",
        allocation=allocation,
    )


async def record_investment_transaction(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    holding_id: uuid.UUID,
    payload: InvestmentTxCreateRequest,
) -> HoldingResponse:
    holding = (
        await session.execute(
            select(InvestmentHolding).where(
                InvestmentHolding.id == holding_id,
                InvestmentHolding.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if holding is None:
        raise NotFoundError("Investment holding not found.", code="HOLDING_NOT_FOUND")

    occurred_at = ensure_utc(payload.occurred_at) if payload.occurred_at else datetime.now(UTC)
    qty = payload.quantity.quantize(_QTY_SCALE)
    price = payload.unit_price.quantize(SCALE)
    fees = payload.fees.quantize(SCALE)
    total = (
        payload.total_amount.quantize(SCALE)
        if payload.total_amount is not None
        else (qty * price).quantize(SCALE, rounding=ROUND_HALF_EVEN)
    )

    if payload.action == InvestmentAction.BUY:
        if qty <= Decimal("0"):
            raise ValidationError("Buy quantity must be positive.", code="INVALID_QUANTITY")
        old_qty = holding.quantity
        old_cost = old_qty * holding.average_cost
        new_qty = (old_qty + qty).quantize(_QTY_SCALE)
        new_total_cost = old_cost + total + fees
        holding.average_cost = (new_total_cost / new_qty).quantize(SCALE, rounding=ROUND_HALF_EVEN)
        holding.quantity = new_qty
        if price > Decimal("0"):
            holding.current_price = price
            holding.last_valued_at = occurred_at
    elif payload.action == InvestmentAction.SELL:
        if qty <= Decimal("0"):
            raise ValidationError("Sell quantity must be positive.", code="INVALID_QUANTITY")
        if qty > holding.quantity:
            raise ValidationError(
                "Cannot sell more units than currently held.",
                code="INSUFFICIENT_HOLDING_QUANTITY",
            )
        gain = ((price - holding.average_cost) * qty - fees).quantize(
            SCALE, rounding=ROUND_HALF_EVEN
        )
        holding.realized_gain = (holding.realized_gain + gain).quantize(SCALE)
        holding.quantity = (holding.quantity - qty).quantize(_QTY_SCALE)
    elif payload.action in {InvestmentAction.DIVIDEND, InvestmentAction.INTEREST}:
        if total <= Decimal("0"):
            raise ValidationError(
                "Income amount must be positive.", code="INVALID_INCOME_AMOUNT"
            )
        holding.dividends_interest = (holding.dividends_interest + total).quantize(SCALE)
    elif payload.action == InvestmentAction.VALUATION_UPDATE:
        if price <= Decimal("0"):
            raise ValidationError(
                "Valuation unit_price must be positive.", code="INVALID_VALUATION_PRICE"
            )
        holding.current_price = price
        holding.last_valued_at = occurred_at
        if payload.valuation_source is not None:
            holding.valuation_source = payload.valuation_source.value

    session.add(
        InvestmentTransaction(
            user_id=user_id,
            holding_id=holding.id,
            action=payload.action.value,
            quantity=qty,
            unit_price=price,
            total_amount=total,
            fees=fees,
            occurred_at=occurred_at,
            notes=payload.notes.strip() if payload.notes else None,
        )
    )
    await record_audit_log(
        session,
        user_id=user_id,
        action=f"investment.{payload.action.value}",
        resource_type="investment_holding",
        resource_id=holding.id,
        details={"quantity": f"{qty:.6f}", "unit_price": f"{price:.4f}", "fees": f"{fees:.4f}"},
    )
    await session.commit()
    await session.refresh(holding)
    return _to_holding_response(holding)
