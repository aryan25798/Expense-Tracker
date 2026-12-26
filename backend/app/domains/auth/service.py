"""Authentication domain service: registration, login, token rotation, logout."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import ensure_utc
from app.core.errors import ConflictError, UnauthorizedError
from app.core.security import (
    create_access_token,
    generate_refresh_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.domains.accounts.models import AccountSubtype, AccountType, FinancialAccount
from app.domains.audit.service import record_audit_log
from app.domains.auth.models import RefreshSession, User
from app.domains.auth.schemas import RegisterRequest, TokenResponse, UserResponse


async def _issue_tokens(session: AsyncSession, user: User) -> TokenResponse:
    settings = get_settings()
    access_token, expires_in = create_access_token(user.id)
    raw_refresh = generate_refresh_token()
    expires_at = datetime.now(UTC) + timedelta(days=settings.refresh_token_expire_days)

    refresh_session = RefreshSession(
        user_id=user.id,
        token_hash=hash_token(raw_refresh),
        expires_at=expires_at,
    )
    session.add(refresh_session)
    await session.flush()

    return TokenResponse(
        access_token=access_token,
        refresh_token=raw_refresh,
        expires_in=expires_in,
        user=UserResponse.model_validate(user),
    )


async def _seed_default_accounts(session: AsyncSession, user: User) -> None:
    """Create baseline system accounts for balanced double-entry bookkeeping."""
    defaults = [
        ("Opening Balance Equity", AccountType.EQUITY, AccountSubtype.OPENING_BALANCE),
        ("General Expenses", AccountType.EXPENSE, AccountSubtype.GENERAL),
        ("Salary & Income", AccountType.INCOME, AccountSubtype.SALARY),
    ]
    for name, acc_type, subtype in defaults:
        session.add(
            FinancialAccount(
                user_id=user.id,
                name=name,
                account_type=acc_type.value,
                subtype=subtype.value,
                currency=user.base_currency,
            )
        )
    await session.flush()


async def register_user(session: AsyncSession, payload: RegisterRequest) -> TokenResponse:
    """Register a new user, seed baseline ledger accounts, and issue tokens."""
    normalized_email = payload.email.strip().lower()
    existing = await session.execute(select(User).where(User.email == normalized_email))
    if existing.scalar_one_or_none() is not None:
        raise ConflictError("An account with this email already exists.", code="EMAIL_EXISTS")

    user = User(
        email=normalized_email,
        password_hash=hash_password(payload.password),
        display_name=payload.display_name.strip(),
        base_currency=payload.base_currency,
        timezone=payload.timezone.strip(),
    )
    session.add(user)
    await session.flush()

    await _seed_default_accounts(session, user)
    tokens = await _issue_tokens(session, user)
    await record_audit_log(
        session,
        user_id=user.id,
        action="auth.register",
        resource_type="user",
        resource_id=user.id,
        details={"base_currency": user.base_currency},
    )
    await session.commit()
    return tokens


async def login_user(session: AsyncSession, email: str, password: str) -> TokenResponse:
    """Authenticate an existing user and issue a fresh access/refresh token pair."""
    normalized_email = email.strip().lower()
    result = await session.execute(select(User).where(User.email == normalized_email))
    user = result.scalar_one_or_none()

    if user is None or not user.is_active or not verify_password(password, user.password_hash):
        await record_audit_log(
            session,
            user_id=user.id if user else None,
            action="auth.login_failed",
            resource_type="user",
            resource_id=user.id if user else None,
            details={"email": normalized_email},
        )
        await session.commit()
        raise UnauthorizedError("Invalid email or password.", code="INVALID_CREDENTIALS")

    tokens = await _issue_tokens(session, user)
    await record_audit_log(
        session,
        user_id=user.id,
        action="auth.login",
        resource_type="user",
        resource_id=user.id,
    )
    await session.commit()
    return tokens


async def refresh_tokens(session: AsyncSession, raw_refresh_token: str) -> TokenResponse:
    """Rotate a valid refresh session and issue a new access/refresh token pair."""
    token_digest = hash_token(raw_refresh_token)
    result = await session.execute(
        select(RefreshSession).where(RefreshSession.token_hash == token_digest)
    )
    refresh_session = result.scalar_one_or_none()

    now = datetime.now(UTC)
    if (
        refresh_session is None
        or refresh_session.revoked_at is not None
        or ensure_utc(refresh_session.expires_at) <= now
    ):
        raise UnauthorizedError(
            "Refresh token is invalid or expired.", code="INVALID_REFRESH_TOKEN"
        )

    user_result = await session.execute(select(User).where(User.id == refresh_session.user_id))
    user = user_result.scalar_one_or_none()
    if user is None or not user.is_active:
        raise UnauthorizedError("User account is invalid or inactive.", code="USER_INACTIVE")

    refresh_session.revoked_at = now
    tokens = await _issue_tokens(session, user)
    await session.commit()
    return tokens


async def logout_user(
    session: AsyncSession,
    raw_refresh_token: str,
    *,
    actor_user_id: uuid.UUID | None = None,
) -> None:
    """Revoke a refresh token session (idempotent)."""
    token_digest = hash_token(raw_refresh_token)
    result = await session.execute(
        select(RefreshSession).where(RefreshSession.token_hash == token_digest)
    )
    refresh_session = result.scalar_one_or_none()
    if refresh_session is not None and refresh_session.revoked_at is None:
        refresh_session.revoked_at = datetime.now(UTC)
        await record_audit_log(
            session,
            user_id=actor_user_id or refresh_session.user_id,
            action="auth.logout",
            resource_type="refresh_session",
            resource_id=refresh_session.id,
        )
        await session.commit()
