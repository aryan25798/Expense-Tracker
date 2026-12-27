"""Optional BYOK Vision/OCR extraction for uploaded receipt images."""

from __future__ import annotations

import base64
import json
import logging
import uuid
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.crypto import EncryptedEnvelope, decrypt_secret
from app.domains.ai_gateway.models import AIProvider, AIProviderCredential
from app.domains.documents.pipeline import ExtractedRow

logger = logging.getLogger(__name__)

_VISION_PROMPT = (
    "Extract receipt details as strict JSON only with keys: "
    '{"amount": "number string or null", "currency": "3-letter code", '
    '"occurred_at": "YYYY-MM-DD or null", "merchant": "string or null", '
    '"description": "concise summary"}. '
    "Do not include markdown code fences."
)


def _parse_json_object(raw_text: str) -> dict[str, Any] | None:
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`").lstrip("json").strip()
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


def _build_row(parsed: dict[str, Any], default_currency: str) -> ExtractedRow | None:
    amt_raw = parsed.get("amount")
    amount: Decimal | None = None
    if amt_raw is not None:
        try:
            candidate = Decimal(str(amt_raw).replace(",", "").strip())
            if candidate > Decimal("0"):
                amount = candidate
        except InvalidOperation:
            amount = None

    ccy = str(parsed.get("currency") or default_currency).strip().upper()[:3]
    if len(ccy) != 3 or not ccy.isalpha():
        ccy = default_currency

    occurred_at: datetime | None = None
    date_raw = parsed.get("occurred_at")
    if isinstance(date_raw, str) and date_raw.strip():
        try:
            occurred_at = datetime.strptime(date_raw.strip()[:10], "%Y-%m-%d").replace(tzinfo=UTC)
        except ValueError:
            occurred_at = None

    merchant_raw = parsed.get("merchant")
    merchant = str(merchant_raw).strip()[:160] if merchant_raw else None
    desc = str(parsed.get("description") or merchant or "Receipt upload").strip()[:500]

    return ExtractedRow(
        row_index=1,
        raw_evidence=json.dumps(parsed, default=str)[:2000],
        tx_type="expense",
        occurred_at=occurred_at,
        amount=amount,
        currency=ccy,
        description=desc,
        merchant=merchant,
        confidence=Decimal("0.8000") if amount is not None else Decimal("0.4500"),
        review_status="pending" if amount is not None else "ambiguous",
        validation_notes="Extracted via BYOK Vision — verify before import.",
    )


async def extract_receipt_via_byok_vision(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    file_format: str,
    content_type: str,
    data: bytes,
    default_currency: str,
) -> list[ExtractedRow] | None:
    """Attempt best-effort receipt OCR using the user's encrypted Gemini/OpenAI key."""
    settings = get_settings()
    if settings.app_env == "test" or file_format not in {"png", "jpeg"}:
        return None

    creds = list(
        (
            await session.execute(
                select(AIProviderCredential).where(
                    AIProviderCredential.user_id == user_id,
                    AIProviderCredential.is_active.is_(True),
                )
            )
        )
        .scalars()
        .all()
    )
    if not creds:
        return None

    # Prefer Gemini first for native inline image support, then OpenAI.
    cred = next((c for c in creds if c.provider == AIProvider.GEMINI.value), creds[0])
    try:
        envelope = EncryptedEnvelope(
            encrypted_secret=cred.encrypted_secret,
            secret_nonce=cred.secret_nonce,
            encrypted_dek=cred.encrypted_dek,
            dek_nonce=cred.dek_nonce,
            key_version=cred.key_version,
        )
        api_key = decrypt_secret(envelope, aad=f"{user_id}:{cred.provider}")
    except Exception:
        logger.warning("Could not decrypt BYOK key for vision OCR (user=%s).", user_id)
        return None

    b64 = base64.b64encode(data).decode("ascii")
    mime = content_type if content_type.startswith("image/") else f"image/{file_format}"

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            if cred.provider == AIProvider.GEMINI.value:
                url = (
                    "https://generativelanguage.googleapis.com/v1beta/models/"
                    f"gemini-2.5-flash:generateContent?key={api_key}"
                )
                resp = await client.post(
                    url,
                    json={
                        "contents": [
                            {
                                "parts": [
                                    {"text": _VISION_PROMPT},
                                    {"inlineData": {"mimeType": mime, "data": b64}},
                                ]
                            }
                        ]
                    },
                )
                if resp.status_code != 200:
                    return None
                body = resp.json()
                text = (
                    body.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                )
            else:
                resp = await client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}"},
                    json={
                        "model": "gpt-4o-mini",
                        "messages": [
                            {
                                "role": "user",
                                "content": [
                                    {"type": "text", "text": _VISION_PROMPT},
                                    {
                                        "type": "image_url",
                                        "image_url": {"url": f"data:{mime};base64,{b64}"},
                                    },
                                ],
                            }
                        ],
                        "max_tokens": 300,
                    },
                )
                if resp.status_code != 200:
                    return None
                body = resp.json()
                text = body.get("choices", [{}])[0].get("message", {}).get("content", "")
    except Exception as exc:
        logger.warning("BYOK vision OCR call failed: %s", type(exc).__name__)
        return None

    parsed = _parse_json_object(str(text))
    if parsed is None:
        return None
    row = _build_row(parsed, default_currency)
    return [row] if row is not None else None
