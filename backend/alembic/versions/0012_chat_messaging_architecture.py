"""Add deterministic ordering, idempotency, lifecycle status, and cancellation fields to AI chat tables.

Revision ID: 0012_chat_messaging_architecture
Revises: 0011_trash_and_bulk_jobs
Create Date: 2026-12-27
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0012_chat_messaging_architecture"
down_revision = "0011_trash_and_bulk_jobs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("ai_messages") as batch_op:
        batch_op.add_column(
            sa.Column("sequence_number", sa.Integer(), nullable=False, server_default="0")
        )
        batch_op.add_column(
            sa.Column("client_message_id", sa.String(length=128), nullable=True)
        )
        batch_op.add_column(sa.Column("request_id", sa.String(length=128), nullable=True))
        batch_op.add_column(sa.Column("parent_message_id", sa.Uuid(as_uuid=True), nullable=True))
        batch_op.add_column(
            sa.Column("status", sa.String(length=24), nullable=False, server_default="completed")
        )
        batch_op.create_index(
            "ix_ai_messages_conv_seq", ["conversation_id", "sequence_number"]
        )
        batch_op.create_index(
            "ix_ai_messages_conv_client", ["conversation_id", "client_message_id"]
        )
        batch_op.create_index(
            "ix_ai_messages_conv_req", ["conversation_id", "request_id"]
        )

    with op.batch_alter_table("ai_agent_executions") as batch_op:
        batch_op.add_column(sa.Column("request_id", sa.String(length=128), nullable=True))
        batch_op.add_column(sa.Column("user_message_id", sa.Uuid(as_uuid=True), nullable=True))
        batch_op.add_column(
            sa.Column("assistant_message_id", sa.Uuid(as_uuid=True), nullable=True)
        )
        batch_op.add_column(
            sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True)
        )
        batch_op.create_index(
            "ix_ai_executions_conv_req", ["conversation_id", "request_id"]
        )


def downgrade() -> None:
    with op.batch_alter_table("ai_agent_executions") as batch_op:
        batch_op.drop_index("ix_ai_executions_conv_req")
        batch_op.drop_column("cancelled_at")
        batch_op.drop_column("assistant_message_id")
        batch_op.drop_column("user_message_id")
        batch_op.drop_column("request_id")

    with op.batch_alter_table("ai_messages") as batch_op:
        batch_op.drop_index("ix_ai_messages_conv_req")
        batch_op.drop_index("ix_ai_messages_conv_client")
        batch_op.drop_index("ix_ai_messages_conv_seq")
        batch_op.drop_column("status")
        batch_op.drop_column("parent_message_id")
        batch_op.drop_column("request_id")
        batch_op.drop_column("client_message_id")
        batch_op.drop_column("sequence_number")
