"""Phase 2 schema: credit cards, statements, subscriptions, budgets, and bills.

Revision ID: 0002_phase2_modules
Revises: 0001_phase1_core_ledger
Create Date: 2026-12-26
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002_phase2_modules"
down_revision: str | None = "0001_phase1_core_ledger"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "credit_cards",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "account_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("financial_accounts.id", ondelete="RESTRICT"),
            nullable=False,
            unique=True,
        ),
        sa.Column("issuer", sa.String(length=120), nullable=False),
        sa.Column("card_name", sa.String(length=120), nullable=False),
        sa.Column("last4", sa.String(length=4), nullable=False),
        sa.Column("credit_limit", sa.Numeric(19, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("billing_day", sa.Integer(), nullable=False),
        sa.Column("due_day", sa.Integer(), nullable=False),
        sa.Column("annual_fee", sa.Numeric(19, 4), nullable=False),
        sa.Column("reward_program", sa.String(length=160), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("credit_limit > 0", name="ck_credit_cards_limit_positive"),
        sa.CheckConstraint("annual_fee >= 0", name="ck_credit_cards_annual_fee_nonneg"),
        sa.CheckConstraint("billing_day >= 1 AND billing_day <= 28", name="ck_credit_cards_billing_day"),
        sa.CheckConstraint("due_day >= 1 AND due_day <= 28", name="ck_credit_cards_due_day"),
    )
    op.create_index("ix_credit_cards_user_active", "credit_cards", ["user_id", "is_active"])

    op.create_table(
        "credit_card_statements",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "card_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("credit_cards.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("period_start", sa.Date(), nullable=False),
        sa.Column("period_end", sa.Date(), nullable=False),
        sa.Column("due_date", sa.Date(), nullable=False),
        sa.Column("statement_balance", sa.Numeric(19, 4), nullable=False),
        sa.Column("minimum_due", sa.Numeric(19, 4), nullable=False),
        sa.Column("paid_amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("card_id", "period_start", "period_end", name="uq_cc_stmt_card_period"),
        sa.CheckConstraint("statement_balance >= 0", name="ck_cc_stmt_balance_nonneg"),
        sa.CheckConstraint("minimum_due >= 0", name="ck_cc_stmt_min_due_nonneg"),
        sa.CheckConstraint("paid_amount >= 0", name="ck_cc_stmt_paid_nonneg"),
    )
    op.create_index("ix_cc_stmt_card_id", "credit_card_statements", ["card_id"])
    op.create_index("ix_cc_stmt_user_due", "credit_card_statements", ["user_id", "due_date"])

    op.create_table(
        "subscriptions",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("provider", sa.String(length=120), nullable=False),
        sa.Column("plan_name", sa.String(length=120), nullable=True),
        sa.Column("amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("last_amount", sa.Numeric(19, 4), nullable=True),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("billing_cycle", sa.String(length=16), nullable=False),
        sa.Column("next_renewal_date", sa.Date(), nullable=False),
        sa.Column("trial_ends_at", sa.Date(), nullable=True),
        sa.Column(
            "payment_account_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("financial_accounts.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "expense_account_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("financial_accounts.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("notes", sa.String(length=500), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("amount > 0", name="ck_subscriptions_amount_positive"),
    )
    op.create_index("ix_subscriptions_next_renewal_date", "subscriptions", ["next_renewal_date"])
    op.create_index(
        "ix_subscriptions_user_status_renewal",
        "subscriptions",
        ["user_id", "status", "next_renewal_date"],
    )

    op.create_table(
        "budgets",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column(
            "expense_account_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("financial_accounts.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("amount_limit", sa.Numeric(19, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("period", sa.String(length=16), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("amount_limit > 0", name="ck_budgets_limit_positive"),
        sa.CheckConstraint("end_date >= start_date", name="ck_budgets_date_range"),
    )
    op.create_index(
        "ix_budgets_user_active_dates",
        "budgets",
        ["user_id", "is_active", "start_date", "end_date"],
    )

    op.create_table(
        "bills",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("category", sa.String(length=24), nullable=False),
        sa.Column("amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("due_date", sa.Date(), nullable=False),
        sa.Column("recurrence", sa.String(length=16), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column(
            "paid_transaction_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("transactions.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "source_account_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("financial_accounts.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "expense_account_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("financial_accounts.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("notes", sa.String(length=500), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("amount > 0", name="ck_bills_amount_positive"),
    )
    op.create_index("ix_bills_due_date", "bills", ["due_date"])
    op.create_index("ix_bills_user_status_due", "bills", ["user_id", "status", "due_date"])


def downgrade() -> None:
    op.drop_table("bills")
    op.drop_table("budgets")
    op.drop_table("subscriptions")
    op.drop_table("credit_card_statements")
    op.drop_table("credit_cards")
