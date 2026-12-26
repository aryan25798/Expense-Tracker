"""Standardized keyset/cursor pagination utilities for all large collections."""

from __future__ import annotations

import base64
import json
import uuid
from datetime import UTC, datetime
from typing import Generic, TypeVar

from pydantic import BaseModel

from app.core.errors import ValidationError

DEFAULT_PAGE_SIZE = 50
MAX_PAGE_SIZE = 100

T = TypeVar("T")


class CursorPage(BaseModel, Generic[T]):
    """Generic cursor-paginated response envelope."""

    items: list[T]
    next_cursor: str | None = None
    has_more: bool = False
    limit: int = DEFAULT_PAGE_SIZE


def encode_cursor(ts: datetime, record_id: uuid.UUID) -> str:
    """Encode a stable (timestamp, uuid) keyset cursor as URL-safe base64."""
    normalized = ts.astimezone(UTC) if ts.tzinfo is not None else ts.replace(tzinfo=UTC)
    raw = json.dumps({"ts": normalized.isoformat(), "id": str(record_id)}, separators=(",", ":"))
    return base64.urlsafe_b64encode(raw.encode("utf-8")).decode("ascii").rstrip("=")


def decode_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    """Decode and validate a keyset cursor, raising ValidationError if malformed."""
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        ts = datetime.fromisoformat(str(payload["ts"]))
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=UTC)
        rec_id = uuid.UUID(str(payload["id"]))
        return ts, rec_id
    except Exception as exc:
        raise ValidationError("Invalid pagination cursor.", code="INVALID_CURSOR") from exc
