"""Application configuration loaded from environment variables."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed runtime settings with free-tier PaaS and Docker compatibility."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: Literal["development", "staging", "production", "test"] = "development"
    app_name: str = "Personal Finance Command Center"
    app_version: str = "0.1.0"
    default_currency: str = "INR"
    default_timezone: str = "Asia/Kolkata"
    log_level: str = "INFO"

    cors_origins_raw: str = Field(
        default="http://localhost:3000,http://127.0.0.1:3000",
        alias="CORS_ORIGINS",
    )

    database_url: str = ""
    redis_url: str = ""
    redis_enabled: bool = True
    upstash_redis_rest_url: str = Field(default="", alias="UPSTASH_REDIS_REST_URL")
    upstash_redis_rest_token: str = Field(default="", alias="UPSTASH_REDIS_REST_TOKEN")

    supabase_url: str = Field(default="", alias="SUPABASE_URL")
    supabase_anon_key: str = Field(default="", alias="SUPABASE_ANON_KEY")
    supabase_service_role_key: str = Field(default="", alias="SUPABASE_SERVICE_ROLE_KEY")
    supabase_realtime_enabled: bool = Field(default=True, alias="SUPABASE_REALTIME_ENABLED")

    vapid_public_key: str = Field(default="", alias="VAPID_PUBLIC_KEY")
    vapid_private_key: str = Field(default="", alias="VAPID_PRIVATE_KEY")
    vapid_subject: str = Field(default="mailto:alerts@meridian.local", alias="VAPID_SUBJECT")
    fcm_project_id: str = Field(default="", alias="FCM_PROJECT_ID")
    fcm_access_token: str = Field(default="", alias="FCM_ACCESS_TOKEN")

    s3_endpoint_url: str = ""
    s3_bucket_name: str = "pfcc-documents"
    s3_region: str = "auto"

    temporal_enabled: bool = False
    temporal_host: str = "localhost:7233"
    temporal_namespace: str = "default"

    jwt_secret_key: str = Field(
        default="dev-insecure-change-me-at-least-32-bytes-long", alias="JWT_SECRET_KEY"
    )
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 30
    refresh_token_expire_days: int = 14
    kms_master_key_b64: str = Field(default="", alias="KMS_MASTER_KEY_B64")
    cron_secret: str = Field(default="", alias="CRON_SECRET")

    rate_limit_enabled: bool = True
    rate_limit_per_minute: int = 120
    auth_rate_limit_per_minute: int = 20

    @field_validator(
        "upstash_redis_rest_url",
        "upstash_redis_rest_token",
        "supabase_url",
        "supabase_anon_key",
        "supabase_service_role_key",
        "cors_origins_raw",
        "cron_secret",
        mode="before",
    )
    @classmethod
    def _strip_surrounding_quotes(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().strip('"').strip("'")
        return value

    @field_validator("default_currency")
    @classmethod
    def _validate_currency(cls, value: str) -> str:
        normalized = value.strip().upper()
        if len(normalized) != 3 or not normalized.isalpha():
            raise ValueError("DEFAULT_CURRENCY must be a 3-letter ISO-4217 code.")
        return normalized

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins_raw.split(",") if origin.strip()]

    @property
    def database_url_async(self) -> str:
        """Normalize Postgres URLs (e.g. Neon/Supabase/Render) for async psycopg3."""
        url = self.database_url.strip().strip('"').strip("'")
        if not url:
            return ""
        if url.startswith("postgres://"):
            return "postgresql+psycopg://" + url[len("postgres://") :]
        if url.startswith("postgresql://"):
            return "postgresql+psycopg://" + url[len("postgresql://") :]
        return url


def validate_production_config(settings: Settings) -> None:
    """Fail fast on insecure default secrets when running in production."""
    if settings.app_env != "production":
        return
    if settings.jwt_secret_key.startswith("dev-insecure") or len(settings.jwt_secret_key) < 32:
        raise RuntimeError(
            "JWT_SECRET_KEY must be set to a random secret of at least 32 bytes in production."
        )
    if not settings.kms_master_key_b64.strip():
        raise RuntimeError("KMS_MASTER_KEY_B64 must be configured in production.")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
