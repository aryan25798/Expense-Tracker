"""Cross-platform push delivery (Web Push VAPID + Android FCM HTTP v1).

Enforces user push preferences, quiet hours (in user timezone), privacy-safe
lock-screen previews, automatic expired-token deactivation, and idempotent
delivery logging.
"""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.domains.notifications.models import Notification, NotificationDelivery, PushDevice
from app.domains.preferences.schemas import UserPreferences

logger = logging.getLogger(__name__)

_CATEGORY_DEEP_LINK: dict[str, str] = {
    "bill": "/?tab=bills",
    "budget": "/?tab=budgets",
    "credit_card": "/?tab=cards",
    "insurance": "/?tab=insurance",
    "subscription": "/?tab=subscriptions",
    "goal": "/?tab=goals",
    "document": "/?tab=documents",
    "automation": "/?tab=automation",
    "system": "/?tab=analytics",
}


def is_in_quiet_hours(
    prefs: UserPreferences,
    timezone_name: str,
    now_utc: datetime | None = None,
) -> bool:
    """Return True when the user's local time falls within configured quiet hours."""
    if not prefs.quiet_hours_start or not prefs.quiet_hours_end:
        return False
    try:
        tz = ZoneInfo(timezone_name)
    except Exception:
        tz = ZoneInfo("UTC")

    local_dt = (now_utc or datetime.now(UTC)).astimezone(tz)
    current_mins = local_dt.hour * 60 + local_dt.minute
    sh, sm = (int(p) for p in prefs.quiet_hours_start.split(":"))
    eh, em = (int(p) for p in prefs.quiet_hours_end.split(":"))
    start_mins = sh * 60 + sm
    end_mins = eh * 60 + em

    if start_mins == end_mins:
        return False
    if start_mins < end_mins:
        return start_mins <= current_mins < end_mins
    # Wraps past midnight (e.g. 22:00 -> 07:00)
    return current_mins >= start_mins or current_mins < end_mins


def build_push_payload(notification: Notification, prefs: UserPreferences) -> dict[str, Any]:
    """Construct a privacy-conscious push payload with deep link target."""
    deep_link = _CATEGORY_DEEP_LINK.get(notification.category, "/?tab=analytics")
    if prefs.privacy_mask_previews:
        cat_label = notification.category.replace("_", " ")
        return {
            "title": "Meridian Reminder",
            "body": f"You have a new {cat_label} alert. Open Meridian to view details.",
            "category": notification.category,
            "notification_id": str(notification.id),
            "url": deep_link,
            "masked": True,
        }
    return {
        "title": notification.title,
        "body": notification.message,
        "category": notification.category,
        "notification_id": str(notification.id),
        "url": deep_link,
        "masked": False,
    }


def _send_web_push_sync(
    *,
    endpoint: str,
    p256dh: str,
    auth_secret: str,
    payload_json: str,
    vapid_private_key: str,
    vapid_subject: str,
) -> tuple[str, str | None]:
    """Send a single Web Push message via pywebpush (blocking call run in thread)."""
    try:
        from pywebpush import WebPushException, webpush

        webpush(
            subscription_info={
                "endpoint": endpoint,
                "keys": {"p256dh": p256dh, "auth": auth_secret},
            },
            data=payload_json,
            vapid_private_key=vapid_private_key,
            vapid_claims={"sub": vapid_subject},
            ttl=3600,
        )
        return "sent", None
    except WebPushException as exc:
        status_code = getattr(getattr(exc, "response", None), "status_code", None)
        if status_code in {404, 410}:
            return "expired", f"HTTP {status_code}: subscription expired"
        return "failed", f"WebPushException ({status_code}): {str(exc)[:180]}"
    except Exception as exc:
        return "failed", f"{type(exc).__name__}: {str(exc)[:180]}"


async def _send_fcm_push(
    *,
    fcm_token: str,
    payload: dict[str, Any],
    project_id: str,
    access_token: str,
) -> tuple[str, str | None]:
    """Send an Android FCM HTTP v1 notification message."""
    url = f"https://fcm.googleapis.com/v1/projects/{project_id}/messages:send"
    body = {
        "message": {
            "token": fcm_token,
            "notification": {"title": payload["title"], "body": payload["body"]},
            "data": {
                "url": payload["url"],
                "category": payload["category"],
                "notification_id": payload["notification_id"],
            },
        }
    }
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(
                url,
                json=body,
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Content-Type": "application/json",
                },
            )
        if resp.status_code < 300:
            return "sent", None
        text = resp.text[:200]
        if resp.status_code == 404 or "UNREGISTERED" in text:
            return "expired", "FCM token unregistered"
        return "failed", f"HTTP {resp.status_code}: {text}"
    except Exception as exc:
        return "failed", f"{type(exc).__name__}: {str(exc)[:180]}"


async def dispatch_notification_push(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    user_timezone: str,
    prefs: UserPreferences,
    notification: Notification,
    force: bool = False,
) -> list[dict[str, Any]]:
    """Dispatch push notification to all active registered devices for the user."""
    if not prefs.push_enabled and not force:
        return []
    if not force and is_in_quiet_hours(prefs, user_timezone):
        return [{"status": "suppressed_quiet_hours"}]

    devices = list(
        (
            await session.execute(
                select(PushDevice).where(
                    PushDevice.user_id == user_id,
                    PushDevice.is_active.is_(True),
                )
            )
        )
        .scalars()
        .all()
    )
    if not devices:
        return []

    settings = get_settings()
    payload = build_push_payload(notification, prefs)
    payload_json = json.dumps(payload)
    results: list[dict[str, Any]] = []

    for device in devices:
        idem_key = f"push:{notification.id}:{device.id}"
        existing = (
            await session.execute(
                select(NotificationDelivery.id).where(
                    NotificationDelivery.idempotency_key == idem_key
                )
            )
        ).scalar_one_or_none()
        if existing is not None:
            continue

        channel = "web_push" if device.platform == "web" else "fcm"
        status_out = "failed"
        err_reason: str | None = None

        if device.platform == "web":
            has_web_keys = bool(
                settings.vapid_private_key.strip()
                and device.endpoint
                and device.p256dh
                and device.auth_secret
            )
            if not has_web_keys:
                status_out = "failed"
                err_reason = "VAPID keys or subscription keys not configured"
            elif settings.app_env == "test":
                status_out = "sent"
            else:
                assert device.endpoint and device.p256dh and device.auth_secret
                status_out, err_reason = await asyncio.to_thread(
                    _send_web_push_sync,
                    endpoint=device.endpoint,
                    p256dh=device.p256dh,
                    auth_secret=device.auth_secret,
                    payload_json=payload_json,
                    vapid_private_key=settings.vapid_private_key.strip(),
                    vapid_subject=settings.vapid_subject.strip(),
                )
        else:
            has_fcm = bool(
                settings.fcm_project_id.strip()
                and settings.fcm_access_token.strip()
                and device.fcm_token
            )
            if not has_fcm:
                status_out = "failed"
                err_reason = "FCM credentials not configured on backend"
            elif settings.app_env == "test":
                status_out = "sent"
            else:
                assert device.fcm_token
                status_out, err_reason = await _send_fcm_push(
                    fcm_token=device.fcm_token,
                    payload=payload,
                    project_id=settings.fcm_project_id.strip(),
                    access_token=settings.fcm_access_token.strip(),
                )

        if status_out == "expired":
            device.is_active = False

        delivery = NotificationDelivery(
            user_id=user_id,
            notification_id=notification.id,
            device_id=device.id,
            channel=channel,
            status=status_out,
            attempt_count=1,
            error_reason=err_reason,
            idempotency_key=idem_key,
            delivered_at=datetime.now(UTC) if status_out == "sent" else None,
        )
        session.add(delivery)
        results.append(
            {
                "device_id": str(device.id),
                "platform": device.platform,
                "channel": channel,
                "status": status_out,
                "error_reason": err_reason,
                "masked": payload["masked"],
            }
        )

    await session.commit()
    return results
