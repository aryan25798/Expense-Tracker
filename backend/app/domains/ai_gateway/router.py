"""AI Provider Gateway & BYOK Credential Vault REST endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.domains.ai_gateway.models import AIProvider
from app.domains.ai_gateway.schemas import (
    CredentialResponse,
    CredentialUpsertRequest,
    CredentialVerifyResponse,
    PreferencesResponse,
    PreferencesUpdateRequest,
    ProviderCatalogResponse,
    UsageSummaryResponse,
)
from app.domains.ai_gateway.service import (
    get_preferences,
    get_provider_catalog,
    get_usage_summary,
    list_credentials,
    revoke_credential,
    update_preferences,
    upsert_credential,
    verify_credential,
)
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User

router = APIRouter(prefix="/ai", tags=["ai_gateway"])


@router.get("/providers", response_model=ProviderCatalogResponse)
async def providers() -> ProviderCatalogResponse:
    return get_provider_catalog()


@router.post("/credentials", response_model=CredentialResponse, status_code=status.HTTP_201_CREATED)
async def save_credential(
    payload: CredentialUpsertRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CredentialResponse:
    return await upsert_credential(session, user_id=current_user.id, payload=payload)


@router.get("/credentials", response_model=list[CredentialResponse])
async def get_credentials(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> list[CredentialResponse]:
    return await list_credentials(session, user_id=current_user.id)


@router.post("/credentials/{provider}/verify", response_model=CredentialVerifyResponse)
async def verify(
    provider: AIProvider,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CredentialVerifyResponse:
    return await verify_credential(session, user_id=current_user.id, provider=provider)


@router.delete("/credentials/{provider}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_credential(
    provider: AIProvider,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> Response:
    await revoke_credential(session, user_id=current_user.id, provider=provider)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/preferences", response_model=PreferencesResponse)
async def read_preferences(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PreferencesResponse:
    return await get_preferences(session, user_id=current_user.id)


@router.put("/preferences", response_model=PreferencesResponse)
async def write_preferences(
    payload: PreferencesUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PreferencesResponse:
    return await update_preferences(session, user_id=current_user.id, payload=payload)


@router.get("/usage", response_model=UsageSummaryResponse)
async def usage(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> UsageSummaryResponse:
    return await get_usage_summary(session, user_id=current_user.id)
