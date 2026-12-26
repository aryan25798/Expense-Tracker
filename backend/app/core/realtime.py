"""Zero-PII Supabase Realtime broadcast publisher and per-user channel derivation.

Financial amounts, balances, and account details are never broadcast over Realtime.
Only lightweight invalidation signals are sent so authenticated clients re-fetch
authoritative state from the FastAPI backend.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import uuid
from datetime import UTC, datetime
from typing import Any

import httpx

from app.core.config import get_settings

logger = logging.getLogger(__name__)

REALTIME_EVENT_NAME = "finance_sync"
REALTIME_TIMEOUT_SECONDS = 2.5


def derive_user_realtime_channel(user_id: uuid.UUID) -> str:
    """Derive a deterministic, unguessable per-user Supabase Realtime channel topic."""
    settings = get_settings()
    digest = hmac.new(
        settings.jwt_secret_key.encode("utf-8"),
        str(user_id).encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return f"pfcc:user:{digest[:32]}"


def is_realtime_configured() -> bool:
    """Return True when Supabase Realtime broadcast is enabled and configured."""
    settings = get_settings()
    return bool(
        settings.supabase_realtime_enabled
        and settings.supabase_url.strip()
        and (settings.supabase_anon_key.strip() or settings.supabase_service_role_key.strip())
    )


def get_realtime_client_config(user_id: uuid.UUID) -> dict[str, Any]:
    """Return safe client-side Supabase Realtime subscription settings.

    Never exposes SUPABASE_SERVICE_ROLE_KEY.
    """
    settings = get_settings()
    url = settings.supabase_url.strip().rstrip("/")
    anon_key = settings.supabase_anon_key.strip()
    enabled = bool(settings.supabase_realtime_enabled and url and anon_key)
    return {
        "enabled": enabled,
        "provider": "supabase",
        "supabase_url": url if enabled else None,
        "supabase_anon_key": anon_key if enabled else None,
        "channel": derive_user_realtime_channel(user_id) if enabled else None,
        "event": REALTIME_EVENT_NAME,
    }


async def publish_realtime_sync(
    *,
    user_id: uuid.UUID,
    domain: str,
    action: str,
    entity_id: str | None = None,
) -> bool:
    """Broadcast a lightweight non-PII invalidation signal to the user's channel.

    Fault-tolerant: network or configuration issues are logged and never fail
    an already-committed financial write.
    """
    settings = get_settings()
    if settings.app_env == "test":
        return False
    if not is_realtime_configured():
        return False

    base_url = settings.supabase_url.strip().rstrip("/")
    api_key = settings.supabase_service_role_key.strip() or settings.supabase_anon_key.strip()
    topic = derive_user_realtime_channel(user_id)

    payload = {
        "messages": [
            {
                "topic": topic,
                "event": REALTIME_EVENT_NAME,
                "payload": {
                    "domain": domain,
                    "action": action,
                    "entity_id": entity_id,
                    "timestamp": datetime.now(UTC).isoformat(),
                },
            }
        ]
    }
    headers = {
        "apikey": api_key,
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    try:
        async with httpx.AsyncClient(timeout=REALTIME_TIMEOUT_SECONDS) as client:
            response = await client.post(
                f"{base_url}/realtime/v1/api/broadcast",
                json=payload,
                headers=headers,
            )
            if response.status_code >= 400:
                logger.warning(
                    "Supabase Realtime broadcast returned HTTP %s for domain=%s action=%s",
                    response.status_code,
                    domain,
                    action,
                )
                return False
            return True
    except Exception as exc:
        logger.warning(
            "Supabase Realtime broadcast failed (%s) for domain=%s action=%s",
            type(exc).__name__,
            domain,
            action,
        )
        return False
