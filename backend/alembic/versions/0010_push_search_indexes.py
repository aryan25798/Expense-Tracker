"""Add push_devices, notification_deliveries, and pg_trgm search indexes.

Revision ID: 0010_push_search_indexes
Revises: 0009_goals_preferences
Create Date: 2026-12-27
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0010_push_search_indexes"
down_revision = "0009_goals_preferences"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "push_devices",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("platform", sa.String(length=16), nullable=False),
        sa.Column("device_label", sa.String(length=120), nullable=False, server_default="Device"),
        sa.Column("endpoint", sa.String(length=1024), nullable=True),
        sa.Column("p256dh", sa.String(length=256), nullable=True),
        sa.Column("auth_secret", sa.String(length=128), nullable=True),
        sa.Column("fcm_token", sa.String(length=512), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("user_id", "endpoint", name="uq_push_devices_user_endpoint"),
        sa.UniqueConstraint("user_id", "fcm_token", name="uq_push_devices_user_fcm"),
    )
    op.create_index("ix_push_devices_user_active", "push_devices", ["user_id", "is_active"])

    op.create_table(
        "notification_deliveries",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "notification_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("notifications.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "device_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("push_devices.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("channel", sa.String(length=24), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="pending"),
        sa.Column("attempt_count", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("error_reason", sa.String(length=300), nullable=True),
        sa.Column("idempotency_key", sa.String(length=128), nullable=False, unique=True),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_notif_deliveries_user_notif",
        "notification_deliveries",
        ["user_id", "notification_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_notif_deliveries_user_notif", table_name="notification_deliveries")
    op.drop_table("notification_deliveries")
    op.drop_index("ix_push_devices_user_active", table_name="push_devices")
    op.drop_table("push_devices")
