"""User preferences ORM model."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import ForeignKey, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, JSONType, TimestampMixin, UUIDPrimaryKeyMixin


class UserPreferenceRecord(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Cross-device display, dashboard, default-account, and notification preferences."""

    __tablename__ = "user_preferences"

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
    )
    preferences: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict, nullable=False)
