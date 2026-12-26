"""Private Supabase Storage client (server-side service role only).

Objects are stored in the private `pfcc-documents` bucket under
`users/{user_id}/documents/{sha256}.{ext}`. Clients never receive the
service-role key and only access files via short-lived signed URLs issued
after server-side ownership verification.
"""

from __future__ import annotations

import logging
from typing import Any

import httpx

from app.core.config import get_settings

logger = logging.getLogger(__name__)

STORAGE_TIMEOUT_SECONDS = 10.0


def is_storage_configured() -> bool:
    """Return True when Supabase Storage server-side uploads are configured."""
    settings = get_settings()
    return bool(
        settings.app_env != "test"
        and settings.supabase_url.strip()
        and settings.supabase_service_role_key.strip()
        and settings.s3_bucket_name.strip()
    )


def _storage_headers(content_type: str | None = None) -> dict[str, str]:
    settings = get_settings()
    key = settings.supabase_service_role_key.strip()
    headers = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
    }
    if content_type:
        headers["Content-Type"] = content_type
    return headers


async def upload_private_document(
    storage_key: str,
    data: bytes,
    content_type: str,
) -> dict[str, Any]:
    """Upload validated, malware-scanned bytes to the private Supabase bucket."""
    if not is_storage_configured():
        return {"stored": False, "backend": "metadata_only", "storage_key": storage_key}

    settings = get_settings()
    base_url = settings.supabase_url.strip().rstrip("/")
    bucket = settings.s3_bucket_name.strip()
    url = f"{base_url}/storage/v1/object/{bucket}/{storage_key.lstrip('/')}"
    headers = _storage_headers(content_type)
    headers["x-upsert"] = "true"

    try:
        async with httpx.AsyncClient(timeout=STORAGE_TIMEOUT_SECONDS) as client:
            response = await client.post(url, content=data, headers=headers)
            if response.status_code >= 400:
                logger.warning(
                    "Supabase Storage upload returned HTTP %s for key=%s",
                    response.status_code,
                    storage_key,
                )
                return {
                    "stored": False,
                    "backend": "supabase_storage",
                    "status_code": response.status_code,
                    "storage_key": storage_key,
                }
            return {
                "stored": True,
                "backend": "supabase_storage",
                "bucket": bucket,
                "storage_key": storage_key,
            }
    except Exception as exc:
        logger.warning(
            "Supabase Storage upload failed (%s) for key=%s",
            type(exc).__name__,
            storage_key,
        )
        return {
            "stored": False,
            "backend": "supabase_storage",
            "error": type(exc).__name__,
            "storage_key": storage_key,
        }


async def create_signed_document_url(
    storage_key: str,
    *,
    expires_in_seconds: int = 300,
) -> str | None:
    """Create a short-lived signed download URL for a private storage object."""
    if not is_storage_configured():
        return None

    settings = get_settings()
    base_url = settings.supabase_url.strip().rstrip("/")
    bucket = settings.s3_bucket_name.strip()
    url = f"{base_url}/storage/v1/object/sign/{bucket}/{storage_key.lstrip('/')}"
    ttl = max(30, min(expires_in_seconds, 3600))

    try:
        async with httpx.AsyncClient(timeout=STORAGE_TIMEOUT_SECONDS) as client:
            response = await client.post(
                url,
                json={"expiresIn": ttl},
                headers=_storage_headers("application/json"),
            )
            if response.status_code >= 400:
                return None
            body = response.json()
            signed_path = body.get("signedURL")
            if not isinstance(signed_path, str):
                return None
            if signed_path.startswith("http"):
                return signed_path
            return f"{base_url}/storage/v1{signed_path}"
    except Exception as exc:
        logger.warning(
            "Supabase Storage sign failed (%s) for key=%s",
            type(exc).__name__,
            storage_key,
        )
        return None


async def delete_private_document(storage_key: str) -> bool:
    """Delete a private storage object if configured."""
    if not is_storage_configured():
        return False

    settings = get_settings()
    base_url = settings.supabase_url.strip().rstrip("/")
    bucket = settings.s3_bucket_name.strip()
    url = f"{base_url}/storage/v1/object/{bucket}"

    try:
        async with httpx.AsyncClient(timeout=STORAGE_TIMEOUT_SECONDS) as client:
            response = await client.request(
                "DELETE",
                url,
                json={"prefixes": [storage_key.lstrip("/")]},
                headers=_storage_headers("application/json"),
            )
            return response.status_code < 400
    except Exception:
        return False
