"""Tests for fixed-precision Money value object invariants."""

from __future__ import annotations

from decimal import Decimal

import pytest

from app.core.money import Money


def test_money_rejects_float() -> None:
    with pytest.raises(TypeError, match="Float values are forbidden"):
        Money.of(10.5)  # type: ignore[arg-type]


def test_money_rejects_bool() -> None:
    with pytest.raises(TypeError, match="Boolean values are not valid"):
        Money.of(True)  # type: ignore[arg-type]


def test_money_bankers_rounding() -> None:
    assert Money.of("1.00005", "INR").to_str() == "1.0000"
    assert Money.of("1.00015", "INR").to_str() == "1.0002"


def test_money_normalizes_currency() -> None:
    m = Money.of("250.5", "inr")
    assert m.currency == "INR"
    assert m.to_str() == "250.5000"


def test_money_rejects_invalid_currency() -> None:
    with pytest.raises(ValueError, match="Invalid ISO-4217"):
        Money.of("10", "IN")


def test_money_arithmetic_and_mismatch() -> None:
    a = Money.of("100.25", "INR")
    b = Money.of("49.75", "INR")
    assert a.add(b) == Money(Decimal("150.0000"), "INR")
    assert a.sub(b) == Money(Decimal("50.5000"), "INR")
    assert a.negate().to_str() == "-100.2500"
    assert Money.zero("INR").is_zero() is True

    usd = Money.of("10", "USD")
    with pytest.raises(ValueError, match="Currency mismatch"):
        a.add(usd)
