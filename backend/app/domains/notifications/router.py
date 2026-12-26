"""Notifications REST API endpoints (cursor pagination, push devices, test push)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import ensure_utc, get_db_session
from app.core.errors import NotFoundError, ValidationError
from app.core.pagination import DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.notifications.models import Notification, PushDevice
from app.domains.notifications.push_delivery import dispatch_notification_push
from app.domains.notifications.schemas import (
    GenerateRemindersResponse,
    NotificationResponse,
    NotificationsListResponse,
    PushDeviceRegisterRequest,
    PushDeviceResponse,
    TestPushResponse,
)
from app.domains.notifications.service import (
    generate_reminders,
    list_notifications,
    mark_all_read,
    mark_read,
)
from app.domains.preferences.service import get_user_preferences

router = APIRouter(prefix="/notifications", tags=["notifications"])


@router.get("", response_model=NotificationsListResponse)
async def list_all(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
    cursor: Annotated[str | None, Query()] = None,
    category: Annotated[str | None, Query(max_length=32)] = None,
    unread_only: Annotated[bool, Query()] = False,
) -> NotificationsListResponse:
    return await list_notifications(
        session,
        user_id=current_user.id,
        limit=limit,
        cursor=cursor,
        category=category,
        unread_only=unread_only,
    )


@router.post("/generate-reminders", response_model=GenerateRemindersResponse)
async def generate(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> GenerateRemindersResponse:
    return await generate_reminders(session, user_id=current_user.id)


@router.post("/{notification_id}/read", response_model=NotificationResponse)
async def read_one(
    notification_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> NotificationResponse:
    return await mark_read(session, user_id=current_user.id, notification_id=notification_id)


@router.post("/read-all")
async def read_all(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict[str, int]:
    count = await mark_all_read(session, user_id=current_user.id)
    return {"marked_read": count}


@router.delete("/{notification_id}", status_code=status.HTTP_204_NO_CONTENT)
async def dismiss_one(
    notification_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> Response:
    row = (
        await session.execute(
            select(Notification).where(
                Notification.id == notification_id,
                Notification.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Notification not found.")
    await session.delete(row)
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/vapid-public-key")
async def vapid_public_key() -> dict[str, str | bool]:
    settings = get_settings()
    key = settings.vapid_public_key.strip()
    return {"configured": bool(key), "public_key": key}


@router.post(
    "/devices/register",
    response_model=PushDeviceResponse,
    status_code=status.HTTP_201_CREATED,
)
async def register_device(
    payload: PushDeviceRegisterRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PushDeviceResponse:
    if payload.platform == "web":
        if not (payload.endpoint and payload.p256dh and payload.auth_secret):
            raise ValidationError(
                "Web push registration requires endpoint, p256dh, and auth_secret."
            )
        existing = (
            await session.execute(
                select(PushDevice).where(
                    PushDevice.user_id == current_user.id,
                    PushDevice.endpoint == payload.endpoint,
                )
            )
        ).scalar_one_or_none()
    else:
        if not payload.fcm_token:
            raise ValidationError("Android push registration requires fcm_token.")
        existing = (
            await session.execute(
                select(PushDevice).where(
                    PushDevice.user_id == current_user.id,
                    PushDevice.fcm_token == payload.fcm_token,
                )
            )
        ).scalar_one_or_none()

    now = datetime.now(UTC)
    if existing is not None:
        existing.device_label = payload.device_label.strip()
        existing.p256dh = payload.p256dh
        existing.auth_secret = payload.auth_secret
        existing.is_active = True
        existing.last_seen_at = now
        device = existing
    else:
        device = PushDevice(
            user_id=current_user.id,
            platform=payload.platform,
            device_label=payload.device_label.strip(),
            endpoint=payload.endpoint,
            p256dh=payload.p256dh,
            auth_secret=payload.auth_secret,
            fcm_token=payload.fcm_token,
            is_active=True,
            last_seen_at=now,
        )
        session.add(device)

    await session.commit()
    await session.refresh(device)
    return PushDeviceResponse(
        id=device.id,
        platform=device.platform,
        device_label=device.device_label,
        is_active=device.is_active,
        last_seen_at=ensure_utc(device.last_seen_at),
        created_at=ensure_utc(device.created_at),
    )


@router.get("/devices", response_model=list[PushDeviceResponse])
async def list_devices(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> list[PushDeviceResponse]:
    rows = list(
        (
            await session.execute(
                select(PushDevice)
                .where(PushDevice.user_id == current_user.id)
                .order_by(PushDevice.last_seen_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [
        PushDeviceResponse(
            id=d.id,
            platform=d.platform,
            device_label=d.device_label,
            is_active=d.is_active,
            last_seen_at=ensure_utc(d.last_seen_at),
            created_at=ensure_utc(d.created_at),
        )
        for d in rows
    ]


@router.delete("/devices/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_device(
    device_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> Response:
    device = (
        await session.execute(
            select(PushDevice).where(
                PushDevice.id == device_id,
                PushDevice.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if device is None:
        raise NotFoundError("Device not found.")
    await session.delete(device)
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/test-push", response_model=TestPushResponse)
async def test_push(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> TestPushResponse:
    notif = Notification(
        user_id=current_user.id,
        category="system",
        severity="info",
        title="Test notification from Meridian",
        message="Push notifications are configured and reaching your registered devices.",
        dedup_key=f"test-push-{uuid.uuid4()}",
    )
    session.add(notif)
    await session.commit()
    await session.refresh(notif)

    prefs = await get_user_preferences(session, user_id=current_user.id)
    deliveries = await dispatch_notification_push(
        session,
        user_id=current_user.id,
        user_timezone=current_user.timezone,
        prefs=prefs,
        notification=notif,
        force=True,
    )
    return TestPushResponse(notification_id=notif.id, deliveries=deliveries)
