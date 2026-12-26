"""Phase 3 schema: investments, loans, net worth snapshots, tax, and insurance.

Revision ID: 0003_phase3_wealth
Revises: 0002_phase2_modules
Create Date: 2026-12-26
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003_phase3_wealth"
down_revision: str | None = "0002_phase2_modules"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "investment_holdings",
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
            sa.ForeignKey("financial_accounts.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("symbol", sa.String(length=40), nullable=True),
        sa.Column("asset_class", sa.String(length=32), nullable=False),
        sa.Column("quantity", sa.Numeric(19, 6), nullable=False),
        sa.Column("average_cost", sa.Numeric(19, 4), nullable=False),
        sa.Column("current_price", sa.Numeric(19, 4), nullable=False),
        sa.Column("valuation_source", sa.String(length=24), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("realized_gain", sa.Numeric(19, 4), nullable=False),
        sa.Column("dividends_interest", sa.Numeric(19, 4), nullable=False),
        sa.Column("last_valued_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("notes", sa.String(length=500), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("quantity >= 0", name="ck_inv_holdings_qty_nonneg"),
        sa.CheckConstraint("average_cost >= 0", name="ck_inv_holdings_avg_cost_nonneg"),
        sa.CheckConstraint("current_price >= 0", name="ck_inv_holdings_curr_price_nonneg"),
    )
    op.create_index("ix_inv_holdings_user_class", "investment_holdings", ["user_id", "asset_class"])

    op.create_table(
        "investment_transactions",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "holding_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("investment_holdings.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("action", sa.String(length=24), nullable=False),
        sa.Column("quantity", sa.Numeric(19, 6), nullable=False),
        sa.Column("unit_price", sa.Numeric(19, 4), nullable=False),
        sa.Column("total_amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("fees", sa.Numeric(19, 4), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("notes", sa.String(length=500), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("quantity >= 0", name="ck_inv_tx_qty_nonneg"),
        sa.CheckConstraint("unit_price >= 0", name="ck_inv_tx_unit_price_nonneg"),
        sa.CheckConstraint("total_amount >= 0", name="ck_inv_tx_total_nonneg"),
        sa.CheckConstraint("fees >= 0", name="ck_inv_tx_fees_nonneg"),
    )
    op.create_index(
        "ix_inv_tx_user_holding_date",
        "investment_transactions",
        ["user_id", "holding_id", "occurred_at"],
    )

    op.create_table(
        "loans",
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
        sa.Column("lender", sa.String(length=120), nullable=False),
        sa.Column("loan_name", sa.String(length=120), nullable=False),
        sa.Column("loan_type", sa.String(length=24), nullable=False),
        sa.Column("principal_amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("outstanding_principal", sa.Numeric(19, 4), nullable=False),
        sa.Column("annual_interest_rate", sa.Numeric(7, 4), nullable=False),
        sa.Column("tenure_months", sa.Integer(), nullable=False),
        sa.Column("emi_amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("maturity_date", sa.Date(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("principal_amount > 0", name="ck_loans_principal_positive"),
        sa.CheckConstraint("outstanding_principal >= 0", name="ck_loans_outstanding_nonneg"),
        sa.CheckConstraint("annual_interest_rate >= 0", name="ck_loans_rate_nonneg"),
        sa.CheckConstraint("tenure_months > 0", name="ck_loans_tenure_positive"),
        sa.CheckConstraint("emi_amount > 0", name="ck_loans_emi_positive"),
    )
    op.create_index("ix_loans_user_status", "loans", ["user_id", "status"])

    op.create_table(
        "loan_repayments",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "loan_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("loans.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("payment_date", sa.Date(), nullable=False),
        sa.Column("total_paid", sa.Numeric(19, 4), nullable=False),
        sa.Column("principal_component", sa.Numeric(19, 4), nullable=False),
        sa.Column("interest_component", sa.Numeric(19, 4), nullable=False),
        sa.Column("is_prepayment", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column(
            "transaction_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("transactions.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("total_paid > 0", name="ck_loan_repay_total_positive"),
        sa.CheckConstraint("principal_component >= 0", name="ck_loan_repay_principal_nonneg"),
        sa.CheckConstraint("interest_component >= 0", name="ck_loan_repay_interest_nonneg"),
    )
    op.create_index(
        "ix_loan_repay_user_loan_date",
        "loan_repayments",
        ["user_id", "loan_id", "payment_date"],
    )

    op.create_table(
        "net_worth_snapshots",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("snapshot_date", sa.Date(), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("ledger_assets", sa.Numeric(19, 4), nullable=False),
        sa.Column("investment_value", sa.Numeric(19, 4), nullable=False),
        sa.Column("total_assets", sa.Numeric(19, 4), nullable=False),
        sa.Column("total_liabilities", sa.Numeric(19, 4), nullable=False),
        sa.Column("net_worth", sa.Numeric(19, 4), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "user_id", "snapshot_date", "currency", name="uq_nw_snapshot_user_date_ccy"
        ),
    )
    op.create_index("ix_nw_snapshots_user_date", "net_worth_snapshots", ["user_id", "snapshot_date"])

    op.create_table(
        "tax_records",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("financial_year", sa.String(length=16), nullable=False),
        sa.Column("record_type", sa.String(length=32), nullable=False),
        sa.Column("section", sa.String(length=32), nullable=True),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("notes", sa.String(length=500), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("amount >= 0", name="ck_tax_records_amount_nonneg"),
    )
    op.create_index("ix_tax_records_user_fy", "tax_records", ["user_id", "financial_year"])

    op.create_table(
        "insurance_policies",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("insurer", sa.String(length=120), nullable=False),
        sa.Column("policy_name", sa.String(length=160), nullable=False),
        sa.Column("policy_number_masked", sa.String(length=40), nullable=False),
        sa.Column("policy_type", sa.String(length=24), nullable=False),
        sa.Column("sum_assured", sa.Numeric(19, 4), nullable=False),
        sa.Column("premium_amount", sa.Numeric(19, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("premium_frequency", sa.String(length=16), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("renewal_date", sa.Date(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("nominee", sa.String(length=120), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("sum_assured > 0", name="ck_ins_sum_assured_positive"),
        sa.CheckConstraint("premium_amount > 0", name="ck_ins_premium_positive"),
    )
    op.create_index("ix_ins_renewal_date", "insurance_policies", ["renewal_date"])
    op.create_index(
        "ix_ins_user_status_renewal",
        "insurance_policies",
        ["user_id", "status", "renewal_date"],
    )


def downgrade() -> None:
    op.drop_table("insurance_policies")
    op.drop_table("tax_records")
    op.drop_table("net_worth_snapshots")
    op.drop_table("loan_repayments")
    op.drop_table("loans")
    op.drop_table("investment_transactions")
    op.drop_table("investment_holdings")
