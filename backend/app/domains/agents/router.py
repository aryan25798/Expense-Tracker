"""Agents, conversations, SSE streaming, and user memory REST API endpoints."""

from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc, get_db_session
from app.core.errors import AppError, NotFoundError
from app.domains.agents.models import AIConversation, AIMemory, AIMessage
from app.domains.agents.orchestrator import run_orchestrated_turn
from app.domains.agents.registry import list_agent_specs
from app.domains.agents.schemas import (
    AgentSpecResponse,
    ChatTurnResponse,
    ConversationCreateRequest,
    ConversationDetailResponse,
    ConversationResponse,
    MemoryResponse,
    MemoryUpsertRequest,
    MessageCreateRequest,
    MessageResponse,
)
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User

router = APIRouter(prefix="/agents", tags=["agents"])


@router.get("/catalog", response_model=list[AgentSpecResponse])
async def catalog() -> list[AgentSpecResponse]:
    return [
        AgentSpecResponse(
            name=s.name,
            display_name=s.display_name,
            responsibility=s.responsibility,
            allowed_tools=sorted(s.allowed_tools),
            timeout_seconds=s.timeout_seconds,
            max_retries=s.max_retries,
        )
        for s in list_agent_specs()
    ]


@router.post(
    "/conversations", response_model=ConversationResponse, status_code=status.HTTP_201_CREATED
)
async def create_conversation(
    payload: ConversationCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> ConversationResponse:
    conv = AIConversation(user_id=current_user.id, title=payload.title.strip())
    session.add(conv)
    await session.commit()
    await session.refresh(conv)
    return ConversationResponse(
        id=conv.id,
        title=conv.title,
        is_archived=conv.is_archived,
        created_at=ensure_utc(conv.created_at),
        updated_at=ensure_utc(conv.updated_at),
    )


@router.get("/conversations", response_model=list[ConversationResponse])
async def list_conversations(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> list[ConversationResponse]:
    rows = list(
        (
            await session.execute(
                select(AIConversation)
                .where(AIConversation.user_id == current_user.id)
                .order_by(AIConversation.updated_at.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    return [
        ConversationResponse(
            id=c.id,
            title=c.title,
            is_archived=c.is_archived,
            created_at=ensure_utc(c.created_at),
            updated_at=ensure_utc(c.updated_at),
        )
        for c in rows
    ]


@router.get("/conversations/{conversation_id}", response_model=ConversationDetailResponse)
async def get_conversation(
    conversation_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> ConversationDetailResponse:
    conv = (
        await session.execute(
            select(AIConversation).where(
                AIConversation.id == conversation_id,
                AIConversation.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if conv is None:
        raise NotFoundError("Conversation not found.", code="CONVERSATION_NOT_FOUND")

    msgs = list(
        (
            await session.execute(
                select(AIMessage)
                .where(AIMessage.conversation_id == conv.id, AIMessage.user_id == current_user.id)
                .order_by(AIMessage.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    return ConversationDetailResponse(
        conversation=ConversationResponse(
            id=conv.id,
            title=conv.title,
            is_archived=conv.is_archived,
            created_at=ensure_utc(conv.created_at),
            updated_at=ensure_utc(conv.updated_at),
        ),
        messages=[
            MessageResponse(
                id=m.id,
                role=m.role,
                content=m.content,
                execution_id=m.execution_id,
                metadata_json=m.metadata_json or {},
                created_at=ensure_utc(m.created_at),
            )
            for m in msgs
        ],
    )


@router.post("/conversations/{conversation_id}/messages", response_model=ChatTurnResponse)
async def post_message(
    conversation_id: uuid.UUID,
    payload: MessageCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> ChatTurnResponse:
    return await run_orchestrated_turn(
        session,
        user=current_user,
        conversation_id=conversation_id,
        user_content=payload.content,
        page_context=payload.page_context,
    )


@router.post("/conversations/{conversation_id}/messages/stream")
async def stream_message(
    conversation_id: uuid.UUID,
    payload: MessageCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> StreamingResponse:
    queue: asyncio.Queue[tuple[str, dict[str, object]] | None] = asyncio.Queue()

    async def _emit(event: str, data: dict[str, object]) -> None:
        await queue.put((event, data))

    async def _runner() -> None:
        try:
            await run_orchestrated_turn(
                session,
                user=current_user,
                conversation_id=conversation_id,
                user_content=payload.content,
                event_callback=_emit,
                page_context=payload.page_context,
            )
        except AppError as exc:
            await queue.put(("error", {"code": exc.code, "message": exc.message}))
        except Exception as exc:
            await queue.put(("error", {"code": "EXECUTION_ERROR", "message": str(exc)[:200]}))
        finally:
            await queue.put(None)

    async def _event_generator() -> AsyncIterator[str]:
        task = asyncio.create_task(_runner())
        try:
            while True:
                item = await queue.get()
                if item is None:
                    break
                event, data = item
                yield f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"
        finally:
            await task

    return StreamingResponse(_event_generator(), media_type="text/event-stream")


@router.get("/memories", response_model=list[MemoryResponse])
async def list_memories(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> list[MemoryResponse]:
    rows = list(
        (
            await session.execute(
                select(AIMemory)
                .where(AIMemory.user_id == current_user.id)
                .order_by(AIMemory.updated_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [
        MemoryResponse(
            id=m.id,
            category=m.category,
            key=m.key,
            content=m.content,
            updated_at=ensure_utc(m.updated_at),
        )
        for m in rows
    ]


@router.post("/memories", response_model=MemoryResponse, status_code=status.HTTP_201_CREATED)
async def upsert_memory(
    payload: MemoryUpsertRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> MemoryResponse:
    key = payload.key.strip()
    existing = (
        await session.execute(
            select(AIMemory).where(AIMemory.user_id == current_user.id, AIMemory.key == key)
        )
    ).scalar_one_or_none()
    if existing is None:
        mem = AIMemory(
            user_id=current_user.id,
            category=payload.category.strip(),
            key=key,
            content=payload.content.strip(),
        )
        session.add(mem)
    else:
        existing.category = payload.category.strip()
        existing.content = payload.content.strip()
        mem = existing
    await session.commit()
    await session.refresh(mem)
    return MemoryResponse(
        id=mem.id,
        category=mem.category,
        key=mem.key,
        content=mem.content,
        updated_at=ensure_utc(mem.updated_at),
    )


@router.delete("/memories/{memory_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_memory(
    memory_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> Response:
    mem = (
        await session.execute(
            select(AIMemory).where(AIMemory.id == memory_id, AIMemory.user_id == current_user.id)
        )
    ).scalar_one_or_none()
    if mem is None:
        raise NotFoundError("Memory entry not found.", code="MEMORY_NOT_FOUND")
    await session.delete(mem)
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
