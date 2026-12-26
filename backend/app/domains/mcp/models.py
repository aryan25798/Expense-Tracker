"""External MCP connection allowlist ORM model."""

from __future__ import annotations

import uuid

from sqlalchemy import Boolean, ForeignKey, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, JSONType, TimestampMixin, UUIDPrimaryKeyMixin


class ExternalMCPConnection(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Explicitly approved external MCP server connection (SSRF-validated HTTPS)."""

    __tablename__ = "external_mcp_connections"
    __table_args__ = (
        UniqueConstraint("user_id", "name", name="uq_ext_mcp_user_name"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    base_url: Mapped[str] = mapped_column(String(500), nullable=False)
    is_approved: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    allowed_tools: Mapped[list[str]] = mapped_column(JSONType, default=list, nullable=False)
