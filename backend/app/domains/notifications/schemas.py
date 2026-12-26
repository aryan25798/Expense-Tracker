"""Pydantic schemas for notifications, cursor pagination, and push devices."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field


class NotificationResponse(BaseModel):
    id: uuid.UUID
    category: str
    severity: str
    title: str
    message: str
    is_read: bool
    read_at: datetime | None
    created_at: datetime
    deep_link: str | None = None


class NotificationsListResponse(BaseModel):
    notifications: list[NotificationResponse]
    unread_count: int
    next_cursor: str | None = None
    has_more: bool = False


class GenerateRemindersResponse(BaseModel):
    created_count: int
    total_unread: int


class PushDeviceRegisterRequest(BaseModel):
    platform: Literal["web", "android"]
    device_label: str = Field(default="Browser / Device", min_length=1, max_length=120)
    endpoint: str | None = Field(default=None, max_length=1024)
    p256dh: str | None = Field(default=None, max_length=256)
    auth_secret: str | None = Field(default=None, max_length=128)
    fcm_token: str | None = Field(default=None, max_length=512)


class PushDeviceResponse(BaseModel):
    id: uuid.UUID
    platform: str
    device_label: str
    is_active: bool
    last_seen_at: datetime
    created_at: datetime


class TestPushResponse(BaseModel):
    notification_id: uuid.UUID
    deliveries: list[dict[str, Any]]
