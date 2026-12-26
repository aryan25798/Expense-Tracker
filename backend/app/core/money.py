"""Authoritative fixed-precision monetary value object.

All financial arithmetic in Personal Finance Command Center MUST use Decimal
with banker's rounding (ROUND_HALF_EVEN). Binary floating-point inputs are
explicitly rejected to prevent silent rounding drift.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import ROUND_HALF_EVEN, Decimal, InvalidOperation

SCALE = Decimal("0.0001")


def _normalize_currency(currency: str) -> str:
    code = currency.strip().upper()
    if len(code) != 3 or not code.isalpha():
        raise ValueError(f"Invalid ISO-4217 currency code: {currency!r}")
    return code


def _coerce_decimal(value: Decimal | int | str) -> Decimal:
    if isinstance(value, bool):
        raise TypeError("Boolean values are not valid monetary amounts.")
    if isinstance(value, float):
        raise TypeError(
            "Float values are forbidden for monetary amounts. Pass Decimal, str, or int."
        )
    if isinstance(value, Decimal):
        dec = value
    elif isinstance(value, (int, str)):
        try:
            dec = Decimal(str(value).strip())
        except InvalidOperation as exc:
            raise ValueError(f"Invalid decimal monetary amount: {value!r}") from exc
    else:
        raise TypeError(f"Unsupported monetary amount type: {type(value).__name__}")

    if not dec.is_finite():
        raise ValueError("Monetary amounts must be finite.")
    return dec.quantize(SCALE, rounding=ROUND_HALF_EVEN)


@dataclass(frozen=True, slots=True)
class Money:
    """Immutable currency-aware fixed-precision amount (4 decimal places)."""

    amount: Decimal
    currency: str

    def __post_init__(self) -> None:
        normalized_amount = _coerce_decimal(self.amount)
        normalized_currency = _normalize_currency(self.currency)
        object.__setattr__(self, "amount", normalized_amount)
        object.__setattr__(self, "currency", normalized_currency)

    @classmethod
    def of(cls, amount: Decimal | int | str, currency: str = "INR") -> Money:
        """Construct a Money instance from Decimal, int, or str (never float)."""
        return cls(amount=_coerce_decimal(amount), currency=_normalize_currency(currency))

    @classmethod
    def zero(cls, currency: str = "INR") -> Money:
        """Return a zero-valued Money instance for the given currency."""
        return cls(amount=Decimal("0"), currency=currency)

    def _assert_same_currency(self, other: Money) -> None:
        if self.currency != other.currency:
            raise ValueError(
                f"Currency mismatch: cannot combine {self.currency} and {other.currency}."
            )

    def add(self, other: Money) -> Money:
        """Add two Money values of the same currency."""
        self._assert_same_currency(other)
        return Money(amount=self.amount + other.amount, currency=self.currency)

    def sub(self, other: Money) -> Money:
        """Subtract another Money value of the same currency."""
        self._assert_same_currency(other)
        return Money(amount=self.amount - other.amount, currency=self.currency)

    def negate(self) -> Money:
        """Return the additive inverse of this amount."""
        return Money(amount=-self.amount, currency=self.currency)

    def is_zero(self) -> bool:
        return self.amount == Decimal("0.0000")

    def to_str(self) -> str:
        """Serialize fixed-precision amount as string for safe JSON transport."""
        return f"{self.amount:.4f}"
