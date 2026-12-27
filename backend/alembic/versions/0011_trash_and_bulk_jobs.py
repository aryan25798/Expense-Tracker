"""Add bulk_operation_jobs and trash_items tables.

Revision ID: 0011_trash_and_bulk_jobs
Revises: 0010_push_search_indexes
Create Date: 2026-12-27
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0011_trash_and_bulk_jobs"
down_revision = "0010_push_search_indexes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "bulk_operation_jobs",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("idempotency_key", sa.String(length=128), nullable=False),
        sa.Column("resource_type", sa.String(length=48), nullable=False),
        sa.Column("action", sa.String(length=32), nullable=False),
        sa.Column("selection_mode", sa.String(length=24), nullable=False, server_default="ids"),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="queued"),
        sa.Column("total_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("succeeded_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("skipped_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("failed_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("item_results_json", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.UniqueConstraint("user_id", "idempotency_key", name="uq_bulk_jobs_user_idem"),
    )
    op.create_index(
        "ix_bulk_jobs_user_created",
        "bulk_operation_jobs",
        ["user_id", "created_at"],
    )

    op.create_table(
        "trash_items",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("resource_type", sa.String(length=48), nullable=False),
        sa.Column("resource_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("display_title", sa.String(length=255), nullable=False),
        sa.Column("display_subtitle", sa.String(length=255), nullable=True),
        sa.Column("snapshot_json", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("parent_refs_json", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("deleted_by_user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "bulk_job_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("bulk_operation_jobs.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_trash_items_user_type_deleted",
        "trash_items",
        ["user_id", "resource_type", "deleted_at"],
    )
    op.create_index(
        "ix_trash_items_user_expires",
        "trash_items",
        ["user_id", "expires_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_trash_items_user_expires", table_name="trash_items")
    op.drop_index("ix_trash_items_user_type_deleted", table_name="trash_items")
    op.drop_table("trash_items")
    op.drop_index("ix_bulk_jobs_user_created", table_name="bulk_operation_jobs")
    op.drop_table("bulk_operation_jobs")
