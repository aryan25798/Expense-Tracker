"""AES-256-GCM envelope encryption for user-provided BYOK API keys.

Each secret is encrypted with a unique random 256-bit Data Encryption Key (DEK).
The DEK is then wrapped with the master Key Encryption Key (KEK) derived from
KMS_MASTER_KEY_B64. Additional Authenticated Data (AAD) binds each ciphertext
to its owning user and provider to prevent cross-tenant ciphertext swapping.
"""

from __future__ import annotations

import base64
import hashlib
import os
from dataclasses import dataclass

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import get_settings
from app.core.errors import AppError, ServiceUnavailableError

KEY_VERSION = "v1-aes256gcm"


@dataclass(frozen=True, slots=True)
class EncryptedEnvelope:
    encrypted_secret: str
    secret_nonce: str
    encrypted_dek: str
    dek_nonce: str
    key_version: str = KEY_VERSION


def _load_master_kek() -> bytes:
    settings = get_settings()
    raw_b64 = settings.kms_master_key_b64.strip()
    if raw_b64:
        try:
            key = base64.b64decode(raw_b64.encode("ascii"))
        except Exception as exc:
            raise ServiceUnavailableError(
                "KMS_MASTER_KEY_B64 is not valid base64.",
                code="KMS_MASTER_KEY_INVALID",
            ) from exc
        if len(key) != 32:
            raise ServiceUnavailableError(
                "KMS_MASTER_KEY_B64 must decode to exactly 32 bytes.",
                code="KMS_MASTER_KEY_INVALID",
            )
        return key

    if settings.app_env == "production":
        raise ServiceUnavailableError(
            "KMS_MASTER_KEY_B64 must be configured in production.",
            code="KMS_MASTER_KEY_NOT_CONFIGURED",
        )

    # Non-production deterministic fallback derived from JWT_SECRET_KEY.
    return hashlib.sha256(settings.jwt_secret_key.encode("utf-8")).digest()


def encrypt_secret(plaintext: str, *, aad: str) -> EncryptedEnvelope:
    """Encrypt a secret using AES-256-GCM envelope encryption bound to `aad`."""
    kek = _load_master_kek()
    dek = os.urandom(32)
    secret_nonce = os.urandom(12)
    dek_nonce = os.urandom(12)

    secret_ct = AESGCM(dek).encrypt(
        secret_nonce, plaintext.encode("utf-8"), aad.encode("utf-8")
    )
    dek_ct = AESGCM(kek).encrypt(
        dek_nonce, dek, f"dek:{aad}".encode()
    )

    return EncryptedEnvelope(
        encrypted_secret=base64.b64encode(secret_ct).decode("ascii"),
        secret_nonce=base64.b64encode(secret_nonce).decode("ascii"),
        encrypted_dek=base64.b64encode(dek_ct).decode("ascii"),
        dek_nonce=base64.b64encode(dek_nonce).decode("ascii"),
        key_version=KEY_VERSION,
    )


def decrypt_secret(envelope: EncryptedEnvelope, *, aad: str) -> str:
    """Decrypt an AES-256-GCM envelope verifying integrity and `aad` binding."""
    kek = _load_master_kek()
    try:
        dek_ct = base64.b64decode(envelope.encrypted_dek.encode("ascii"))
        dek_nonce = base64.b64decode(envelope.dek_nonce.encode("ascii"))
        dek = AESGCM(kek).decrypt(dek_nonce, dek_ct, f"dek:{aad}".encode())

        secret_ct = base64.b64decode(envelope.encrypted_secret.encode("ascii"))
        secret_nonce = base64.b64decode(envelope.secret_nonce.encode("ascii"))
        plaintext_bytes = AESGCM(dek).decrypt(secret_nonce, secret_ct, aad.encode("utf-8"))
        return plaintext_bytes.decode("utf-8")
    except InvalidTag as exc:
        raise AppError(
            "Credential decryption failed integrity verification.",
            code="DECRYPTION_FAILED",
            status_code=500,
        ) from exc


def mask_api_key(api_key: str) -> str:
    """Return a non-sensitive masked display hint for a provider API key."""
    cleaned = api_key.strip()
    if len(cleaned) <= 8:
        return "••••"
    return f"{cleaned[:3]}••••{cleaned[-4:]}"
