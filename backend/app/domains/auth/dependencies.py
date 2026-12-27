"""FastAPI authentication dependencies deriving trusted user identity."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.core.errors import UnauthorizedError
from app.core.security import decode_access_token
from app.domains.auth.models import User

_bearer_scheme = HTTPBearer(auto_error=False)


async def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> User:
    """Resolve and verify the currently authenticated active user."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise UnauthorizedError(
            "Authentication credentials were not provided.", code="AUTH_REQUIRED"
        )

    user_id = decode_access_token(credentials.credentials)
    result = await session.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()

    if user is None:
        raise UnauthorizedError("User account is invalid or inactive.", code="USER_INACTIVE")
    if getattr(user, "purge_status", "active") != "active":
        raise UnauthorizedError(
            "This account has been purged or is pending deletion.",
            code="ACCOUNT_PURGED",
        )
    if not user.is_active:
        raise UnauthorizedError("User account is invalid or inactive.", code="USER_INACTIVE")

    return user
