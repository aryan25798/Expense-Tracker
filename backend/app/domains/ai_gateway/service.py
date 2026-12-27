"""AI Gateway service: encrypted BYOK vault, verification, failover, and cost tracking."""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.crypto import (
    EncryptedEnvelope,
    decrypt_secret,
    encrypt_secret,
    mask_api_key,
)
from app.core.database import ensure_utc
from app.core.errors import NotFoundError, ServiceUnavailableError, ValidationError
from app.domains.ai_gateway.adapters import (
    PROVIDER_CATALOG,
    CompletionRequest,
    CompletionResponse,
    DeltaCallback,
    ProviderAdapterError,
    estimate_cost_usd,
    find_model_spec,
    get_adapter,
)
from app.domains.ai_gateway.models import (
    AIProvider,
    AIProviderCredential,
    AIUsageLog,
    AIUserPreference,
)
from app.domains.ai_gateway.schemas import (
    CredentialResponse,
    CredentialUpsertRequest,
    CredentialVerifyResponse,
    ModelSpecResponse,
    PreferencesResponse,
    PreferencesUpdateRequest,
    ProviderCatalogItem,
    ProviderCatalogResponse,
    UsageLogRow,
    UsageSummaryResponse,
)
from app.domains.audit.service import record_audit_log

_COST_SCALE = Decimal("0.000001")


def _aad(user_id: uuid.UUID, provider: str) -> str:
    return f"{user_id}:{provider}"


def get_provider_catalog() -> ProviderCatalogResponse:
    items = [
        ProviderCatalogItem(
            provider=provider.value,
            models=[
                ModelSpecResponse(
                    id=spec.id,
                    display_name=spec.display_name,
                    supports_tools=spec.supports_tools,
                    supports_structured_output=spec.supports_structured_output,
                    input_cost_per_1m_usd=f"{spec.input_cost_per_1m_usd:.2f}",
                    output_cost_per_1m_usd=f"{spec.output_cost_per_1m_usd:.2f}",
                )
                for spec in specs
            ],
        )
        for provider, specs in PROVIDER_CATALOG.items()
    ]
    return ProviderCatalogResponse(providers=items)


def _to_credential_response(cred: AIProviderCredential) -> CredentialResponse:
    return CredentialResponse(
        id=cred.id,
        provider=cred.provider,
        key_hint=cred.key_hint,
        key_version=cred.key_version,
        is_verified=cred.is_verified,
        last_verified_at=ensure_utc(cred.last_verified_at) if cred.last_verified_at else None,
        is_active=cred.is_active,
        updated_at=ensure_utc(cred.updated_at),
    )


async def upsert_credential(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: CredentialUpsertRequest,
) -> CredentialResponse:
    cleaned_key = payload.api_key.strip()
    if len(cleaned_key) < 10:
        raise ValidationError("API key appears too short.", code="INVALID_API_KEY_FORMAT")

    hint = mask_api_key(cleaned_key)
    envelope = encrypt_secret(cleaned_key, aad=_aad(user_id, payload.provider.value))

    existing = (
        await session.execute(
            select(AIProviderCredential).where(
                AIProviderCredential.user_id == user_id,
                AIProviderCredential.provider == payload.provider.value,
            )
        )
    ).scalar_one_or_none()

    if existing is None:
        cred = AIProviderCredential(
            user_id=user_id,
            provider=payload.provider.value,
            key_hint=hint,
            encrypted_secret=envelope.encrypted_secret,
            secret_nonce=envelope.secret_nonce,
            encrypted_dek=envelope.encrypted_dek,
            dek_nonce=envelope.dek_nonce,
            key_version=envelope.key_version,
            is_verified=False,
            last_verified_at=None,
            is_active=True,
        )
        session.add(cred)
        await session.flush()
    else:
        existing.key_hint = hint
        existing.encrypted_secret = envelope.encrypted_secret
        existing.secret_nonce = envelope.secret_nonce
        existing.encrypted_dek = envelope.encrypted_dek
        existing.dek_nonce = envelope.dek_nonce
        existing.key_version = envelope.key_version
        existing.is_verified = False
        existing.last_verified_at = None
        existing.is_active = True
        cred = existing

    await record_audit_log(
        session,
        user_id=user_id,
        action="ai.credential_upsert",
        resource_type="ai_provider_credential",
        resource_id=cred.id,
        details={"provider": cred.provider, "key_hint": hint},
    )
    await session.commit()
    await session.refresh(cred)
    return _to_credential_response(cred)


async def list_credentials(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> list[CredentialResponse]:
    creds = list(
        (
            await session.execute(
                select(AIProviderCredential)
                .where(AIProviderCredential.user_id == user_id)
                .order_by(AIProviderCredential.provider.asc())
            )
        )
        .scalars()
        .all()
    )
    return [_to_credential_response(c) for c in creds]


async def _decrypt_user_key(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    provider: AIProvider,
) -> tuple[AIProviderCredential, str]:
    cred = (
        await session.execute(
            select(AIProviderCredential).where(
                AIProviderCredential.user_id == user_id,
                AIProviderCredential.provider == provider.value,
                AIProviderCredential.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if cred is None:
        raise NotFoundError(
            f"No API key configured for provider '{provider.value}'.",
            code="CREDENTIAL_NOT_FOUND",
        )
    env = EncryptedEnvelope(
        encrypted_secret=cred.encrypted_secret,
        secret_nonce=cred.secret_nonce,
        encrypted_dek=cred.encrypted_dek,
        dek_nonce=cred.dek_nonce,
        key_version=cred.key_version,
    )
    return cred, decrypt_secret(env, aad=_aad(user_id, provider.value))


async def verify_credential(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    provider: AIProvider,
) -> CredentialVerifyResponse:
    cred, api_key = await _decrypt_user_key(session, user_id=user_id, provider=provider)
    adapter = get_adapter(provider)
    is_valid = await adapter.verify_key(api_key)
    now = datetime.now(UTC)

    cred.is_verified = is_valid
    cred.last_verified_at = now
    await record_audit_log(
        session,
        user_id=user_id,
        action="ai.credential_verify",
        resource_type="ai_provider_credential",
        resource_id=cred.id,
        details={"provider": provider.value, "is_verified": is_valid},
    )
    await session.commit()
    return CredentialVerifyResponse(
        provider=provider.value,
        is_verified=is_valid,
        last_verified_at=now,
    )


async def revoke_credential(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    provider: AIProvider,
) -> None:
    cred = (
        await session.execute(
            select(AIProviderCredential).where(
                AIProviderCredential.user_id == user_id,
                AIProviderCredential.provider == provider.value,
            )
        )
    ).scalar_one_or_none()
    if cred is None:
        raise NotFoundError(
            f"No API key configured for provider '{provider.value}'.",
            code="CREDENTIAL_NOT_FOUND",
        )
    cred_id = cred.id
    await session.delete(cred)
    await record_audit_log(
        session,
        user_id=user_id,
        action="ai.credential_revoke",
        resource_type="ai_provider_credential",
        resource_id=cred_id,
        details={"provider": provider.value},
    )
    await session.commit()


async def get_preferences(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> PreferencesResponse:
    pref = (
        await session.execute(
            select(AIUserPreference).where(AIUserPreference.user_id == user_id)
        )
    ).scalar_one_or_none()
    if pref is None:
        return PreferencesResponse(
            preferred_provider=AIProvider.GEMINI.value,
            preferred_model="gemini-2.5-flash",
            fallback_provider=None,
            fallback_model=None,
            agent_model_overrides={},
        )
    return PreferencesResponse(
        preferred_provider=pref.preferred_provider,
        preferred_model=pref.preferred_model,
        fallback_provider=pref.fallback_provider,
        fallback_model=pref.fallback_model,
        agent_model_overrides=pref.agent_model_overrides or {},
    )


def _validate_provider_model(provider: AIProvider, model_id: str) -> None:
    if find_model_spec(provider, model_id) is None:
        raise ValidationError(
            f"Model '{model_id}' is not supported for provider '{provider.value}'.",
            code="UNSUPPORTED_MODEL",
        )


async def update_preferences(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: PreferencesUpdateRequest,
) -> PreferencesResponse:
    _validate_provider_model(payload.preferred_provider, payload.preferred_model)
    if payload.fallback_provider is not None or payload.fallback_model is not None:
        if payload.fallback_provider is None or not payload.fallback_model:
            raise ValidationError(
                "Both fallback_provider and fallback_model must be set together.",
                code="INVALID_FALLBACK_CONFIG",
            )
        _validate_provider_model(payload.fallback_provider, payload.fallback_model)

    overrides_dict: dict[str, dict[str, str]] = {}
    for agent_name, override in payload.agent_model_overrides.items():
        _validate_provider_model(override.provider, override.model)
        overrides_dict[agent_name] = {
            "provider": override.provider.value,
            "model": override.model,
        }

    pref = (
        await session.execute(
            select(AIUserPreference).where(AIUserPreference.user_id == user_id)
        )
    ).scalar_one_or_none()
    if pref is None:
        pref = AIUserPreference(
            user_id=user_id,
            preferred_provider=payload.preferred_provider.value,
            preferred_model=payload.preferred_model,
            fallback_provider=(
                payload.fallback_provider.value if payload.fallback_provider else None
            ),
            fallback_model=payload.fallback_model,
            agent_model_overrides=overrides_dict,
        )
        session.add(pref)
    else:
        pref.preferred_provider = payload.preferred_provider.value
        pref.preferred_model = payload.preferred_model
        pref.fallback_provider = (
            payload.fallback_provider.value if payload.fallback_provider else None
        )
        pref.fallback_model = payload.fallback_model
        pref.agent_model_overrides = overrides_dict

    await record_audit_log(
        session,
        user_id=user_id,
        action="ai.preferences_update",
        resource_type="ai_user_preference",
        resource_id=user_id,
        details={
            "preferred_provider": pref.preferred_provider,
            "preferred_model": pref.preferred_model,
            "fallback_provider": pref.fallback_provider,
        },
    )
    await session.commit()
    return PreferencesResponse(
        preferred_provider=pref.preferred_provider,
        preferred_model=pref.preferred_model,
        fallback_provider=pref.fallback_provider,
        fallback_model=pref.fallback_model,
        agent_model_overrides=overrides_dict,
    )


async def complete_with_gateway(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    request: CompletionRequest,
    agent_name: str | None = None,
) -> CompletionResponse:
    """Execute a completion via user's preferred provider/model with automatic failover."""
    prefs = await get_preferences(session, user_id=user_id)
    primary_provider = AIProvider(prefs.preferred_provider)
    primary_model = prefs.preferred_model

    if agent_name and agent_name in prefs.agent_model_overrides:
        override = prefs.agent_model_overrides[agent_name]
        primary_provider = AIProvider(override["provider"])
        primary_model = override["model"]

    candidates: list[tuple[AIProvider, str]] = [(primary_provider, primary_model)]
    if prefs.fallback_provider and prefs.fallback_model:
        fb = (AIProvider(prefs.fallback_provider), prefs.fallback_model)
        if fb != candidates[0]:
            candidates.append(fb)

    last_error: ProviderAdapterError | None = None
    for provider, model in candidates:
        try:
            _cred, api_key = await _decrypt_user_key(session, user_id=user_id, provider=provider)
        except NotFoundError:
            last_error = ProviderAdapterError(
                "CREDENTIAL_NOT_FOUND",
                f"No API key configured for '{provider.value}'.",
                retryable=True,
            )
            continue

        adapter = get_adapter(provider)
        scoped_req = CompletionRequest(
            model=model,
            messages=request.messages,
            system_prompt=request.system_prompt,
            tools=request.tools,
            temperature=request.temperature,
            max_tokens=request.max_tokens,
        )
        try:
            resp = await adapter.complete(api_key, scoped_req)
            cost = estimate_cost_usd(provider, model, resp.input_tokens, resp.output_tokens)
            session.add(
                AIUsageLog(
                    user_id=user_id,
                    provider=provider.value,
                    model=model,
                    agent_name=agent_name,
                    input_tokens=resp.input_tokens,
                    output_tokens=resp.output_tokens,
                    total_tokens=resp.input_tokens + resp.output_tokens,
                    estimated_cost_usd=cost,
                    latency_ms=resp.latency_ms,
                    status="ok",
                )
            )
            await session.commit()
            return resp
        except ProviderAdapterError as exc:
            last_error = exc
            session.add(
                AIUsageLog(
                    user_id=user_id,
                    provider=provider.value,
                    model=model,
                    agent_name=agent_name,
                    input_tokens=0,
                    output_tokens=0,
                    total_tokens=0,
                    estimated_cost_usd=Decimal("0.000000"),
                    latency_ms=0,
                    status="error",
                    error_code=exc.code,
                )
            )
            await session.commit()
            if not exc.retryable:
                break

    raise ServiceUnavailableError(
        last_error.message if last_error else "No AI provider available.",
        code=last_error.code if last_error else "PROVIDER_UNAVAILABLE",
    )


async def stream_complete_with_gateway(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    request: CompletionRequest,
    agent_name: str | None = None,
    on_delta: DeltaCallback | None = None,
    cancel_event: asyncio.Event | None = None,
) -> CompletionResponse:
    """Streaming counterpart of complete_with_gateway with failover and usage logging."""
    prefs = await get_preferences(session, user_id=user_id)
    primary_provider = AIProvider(prefs.preferred_provider)
    primary_model = prefs.preferred_model

    if agent_name and agent_name in prefs.agent_model_overrides:
        override = prefs.agent_model_overrides[agent_name]
        primary_provider = AIProvider(override["provider"])
        primary_model = override["model"]

    candidates: list[tuple[AIProvider, str]] = [(primary_provider, primary_model)]
    if prefs.fallback_provider and prefs.fallback_model:
        fb = (AIProvider(prefs.fallback_provider), prefs.fallback_model)
        if fb != candidates[0]:
            candidates.append(fb)

    last_error: ProviderAdapterError | None = None
    for provider, model in candidates:
        if cancel_event is not None and cancel_event.is_set():
            raise asyncio.CancelledError("Generation cancelled by user")
        try:
            _cred, api_key = await _decrypt_user_key(session, user_id=user_id, provider=provider)
        except NotFoundError:
            last_error = ProviderAdapterError(
                "CREDENTIAL_NOT_FOUND",
                f"No API key configured for '{provider.value}'.",
                retryable=True,
            )
            continue

        adapter = get_adapter(provider)
        scoped_req = CompletionRequest(
            model=model,
            messages=request.messages,
            system_prompt=request.system_prompt,
            tools=request.tools,
            temperature=request.temperature,
            max_tokens=request.max_tokens,
        )
        emitted_any = False

        async def _guarded_delta(chunk: str) -> None:
            nonlocal emitted_any
            emitted_any = True
            if on_delta is not None:
                await on_delta(chunk)

        try:
            resp = await adapter.stream_complete(
                api_key,
                scoped_req,
                on_delta=_guarded_delta,
                cancel_event=cancel_event,
            )
            cost = estimate_cost_usd(provider, model, resp.input_tokens, resp.output_tokens)
            session.add(
                AIUsageLog(
                    user_id=user_id,
                    provider=provider.value,
                    model=model,
                    agent_name=agent_name,
                    input_tokens=resp.input_tokens,
                    output_tokens=resp.output_tokens,
                    total_tokens=resp.input_tokens + resp.output_tokens,
                    estimated_cost_usd=cost,
                    latency_ms=resp.latency_ms,
                    status="ok",
                )
            )
            await session.commit()
            return resp
        except asyncio.CancelledError:
            session.add(
                AIUsageLog(
                    user_id=user_id,
                    provider=provider.value,
                    model=model,
                    agent_name=agent_name,
                    input_tokens=0,
                    output_tokens=0,
                    total_tokens=0,
                    estimated_cost_usd=Decimal("0.000000"),
                    latency_ms=0,
                    status="cancelled",
                )
            )
            await session.commit()
            raise
        except ProviderAdapterError as exc:
            last_error = exc
            session.add(
                AIUsageLog(
                    user_id=user_id,
                    provider=provider.value,
                    model=model,
                    agent_name=agent_name,
                    input_tokens=0,
                    output_tokens=0,
                    total_tokens=0,
                    estimated_cost_usd=Decimal("0.000000"),
                    latency_ms=0,
                    status="error",
                    error_code=exc.code,
                )
            )
            await session.commit()
            if emitted_any or not exc.retryable:
                break

    raise ServiceUnavailableError(
        last_error.message if last_error else "No AI provider available.",
        code=last_error.code if last_error else "PROVIDER_UNAVAILABLE",
    )


async def get_usage_summary(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> UsageSummaryResponse:
    agg = (
        await session.execute(
            select(
                func.count(AIUsageLog.id),
                func.coalesce(func.sum(AIUsageLog.input_tokens), 0),
                func.coalesce(func.sum(AIUsageLog.output_tokens), 0),
                func.coalesce(func.sum(AIUsageLog.total_tokens), 0),
                func.coalesce(func.sum(AIUsageLog.estimated_cost_usd), Decimal("0.000000")),
            ).where(AIUsageLog.user_id == user_id)
        )
    ).one()

    recent = list(
        (
            await session.execute(
                select(AIUsageLog)
                .where(AIUsageLog.user_id == user_id)
                .order_by(AIUsageLog.created_at.desc())
                .limit(20)
            )
        )
        .scalars()
        .all()
    )

    return UsageSummaryResponse(
        total_requests=int(agg[0]),
        total_input_tokens=int(agg[1]),
        total_output_tokens=int(agg[2]),
        total_tokens=int(agg[3]),
        total_estimated_cost_usd=f"{Decimal(str(agg[4])).quantize(_COST_SCALE):.6f}",
        recent_logs=[
            UsageLogRow(
                id=log.id,
                provider=log.provider,
                model=log.model,
                agent_name=log.agent_name,
                input_tokens=log.input_tokens,
                output_tokens=log.output_tokens,
                total_tokens=log.total_tokens,
                estimated_cost_usd=f"{log.estimated_cost_usd.quantize(_COST_SCALE):.6f}",
                latency_ms=log.latency_ms,
                status=log.status,
                error_code=log.error_code,
                created_at=ensure_utc(log.created_at),
            )
            for log in recent
        ],
    )
