# ADR-001: Double-Entry Accounting Ledger with Fixed-Precision Decimals

- **Status**: Accepted
- **Date**: 2026-12-26

## Context

Personal Finance Command Center tracks not only simple expenses, but also credit card liabilities and payments, refunds, transfers, loans, EMI conversions, investments, and net worth. A naive single-table expense tracker that mutates a cached `account.balance` float column silently double-counts credit card bill payments, introduces binary floating-point rounding drift, and loses auditability.

## Decision

1. Use a **double-entry accounting ledger** (`ledger_journal_entries` + `ledger_postings`) as the authoritative source of all balances.
2. Store every monetary value in PostgreSQL as `NUMERIC(19, 4)` and represent it in Python with a frozen `Money` dataclass backed by `decimal.Decimal` using banker's rounding (`ROUND_HALF_EVEN`).
3. Explicitly reject `float` inputs at the `Money` boundary (`TypeError`).
4. Treat posted journal entries as **immutable**. Corrections are recorded as explicit reversal entries referencing the original entry.
5. Require every posted journal entry to balance (`total_debits == total_credits`) per currency inside a single database transaction.

## Consequences

- **Positive**: Credit card payments correctly reduce both the bank asset and the card liability without counting as a second expense. Audit history is exact and mathematically verifiable.
- **Trade-off**: Slightly more schema complexity and explicit account-type modeling (`asset`, `liability`, `equity`, `income`, `expense`) compared to a flat expense table.
