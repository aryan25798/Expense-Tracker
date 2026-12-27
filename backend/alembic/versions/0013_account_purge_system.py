"""Add users.purge_status, account_purge_jobs, and account_purge_tombstones tables.

Revision ID: 0013_account_purge_system
Revises: 0012_chat_messaging_architecture
Create Date: 2026-12-27
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0013_account_purge_system"
down_revision = "0012_chat_messaging_architecture"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("users") as batch_op:
        batch_op.add_column(
            sa.Column("purge_status", sa.String(length=24), nullable=False, server_default="active")
        )

    op.create_table(
        "account_purge_jobs",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("email_hash", sa.String(length=64), nullable=False),
        sa.Column("idempotency_key", sa.String(length=128), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="accepted"),
        sa.Column("current_stage", sa.String(length=64), nullable=False, server_default="accepted"),
        sa.Column("stages_json", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("deleted_counts_json", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("retained_summary_json", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("verification_passed", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("user_id", "idempotency_key", name="uq_purge_jobs_user_idem"),
    )
    op.create_index("ix_purge_jobs_user_created", "account_purge_jobs", ["user_id", "created_at"])

    op.create_table(
        "account_purge_tombstones",
        sa.Column("user_id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("email_hash", sa.String(length=64), nullable=False),
        sa.Column("purge_job_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("purged_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reason", sa.String(length=64), nullable=False, server_default="user_requested"),
    )
    op.create_index(
        "ix_account_purge_tombstones_email_hash", "account_purge_tombstones", ["email_hash"]
    )


def downgrade() -> None:
    op.drop_index("ix_account_purge_tombstones_email_hash", table_name="account_purge_tombstones")
    op.drop_table("account_purge_tombstones")
    op.drop_index("ix_purge_jobs_user_created", table_name="account_purge_jobs")
    op.drop_table("account_purge_jobs")
    with op.batch_alter_table("users") as batch_op:
        batch_op.drop_column("purge_status")
