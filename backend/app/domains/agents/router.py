"""Agents, conversations, Phase A accept, SSE streaming, cancellation, and memory REST APIs."""

from __future__ import annotations

import asyncio
import contextlib
import json
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from fastapi.responses import StreamingResponse
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc, get_db_session
from app.core.errors import AppError, NotFoundError
from app.domains.agents.cancellation import cancellation_registry
from app.domains.agents.models import AIAgentExecution, AIConversation, AIMemory, AIMessage
from app.domains.agents.orchestrator import accept_user_message, run_orchestrated_turn
from app.domains.agents.registry import list_agent_specs
from app.domains.agents.schemas import (
    AgentSpecResponse,
    ChatTurnResponse,
    ConversationCreateRequest,
    ConversationDetailResponse,
    ConversationResponse,
    GenerationCancelResponse,
    GenerationStatusResponse,
    MemoryResponse,
    MemoryUpsertRequest,
    MessageAcceptResponse,
    MessageCreateRequest,
    MessageResponse,
)
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User

router = APIRouter(prefix="/agents", tags=["agents"])


def _serialize_message(m: AIMessage) -> MessageResponse:
    return MessageResponse(
        id=m.id,
        role=m.role,
        content=m.content,
        execution_id=m.execution_id,
        sequence_number=m.sequence_number,
        client_message_id=m.client_message_id,
        request_id=m.request_id,
        parent_message_id=m.parent_message_id,
        status=m.status,
        metadata_json=m.metadata_json or {},
        created_at=ensure_utc(m.created_at),
    )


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
    limit: Annotated[int | None, Query(ge=1, le=200)] = None,
    before_id: Annotated[uuid.UUID | None, Query()] = None,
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

    total_messages = int(
        (
            await session.execute(
                select(func.count(AIMessage.id)).where(
                    AIMessage.conversation_id == conv.id,
                    AIMessage.user_id == current_user.id,
                )
            )
        ).scalar_one()
        or 0
    )

    has_more = False
    if limit is None and before_id is None:
        msgs = list(
            (
                await session.execute(
                    select(AIMessage)
                    .where(
                        AIMessage.conversation_id == conv.id,
                        AIMessage.user_id == current_user.id,
                    )
                    .order_by(
                        AIMessage.sequence_number.asc(),
                        AIMessage.created_at.asc(),
                        AIMessage.id.asc(),
                    )
                )
            )
            .scalars()
            .all()
        )
    else:
        page_limit = limit or 20
        stmt = select(AIMessage).where(
            AIMessage.conversation_id == conv.id,
            AIMessage.user_id == current_user.id,
        )
        if before_id is not None:
            anchor = (
                await session.execute(
                    select(
                        AIMessage.sequence_number,
                        AIMessage.created_at,
                        AIMessage.id,
                    ).where(
                        AIMessage.id == before_id,
                        AIMessage.conversation_id == conv.id,
                        AIMessage.user_id == current_user.id,
                    )
                )
            ).one_or_none()
            if anchor is not None:
                anchor_seq, anchor_created_at, anchor_id = anchor
                stmt = stmt.where(
                    or_(
                        AIMessage.sequence_number < anchor_seq,
                        and_(
                            AIMessage.sequence_number == anchor_seq,
                            AIMessage.created_at < anchor_created_at,
                        ),
                        and_(
                            AIMessage.sequence_number == anchor_seq,
                            AIMessage.created_at == anchor_created_at,
                            AIMessage.id < anchor_id,
                        ),
                    )
                )
        rows = list(
            (
                await session.execute(
                    stmt.order_by(
                        AIMessage.sequence_number.desc(),
                        AIMessage.created_at.desc(),
                        AIMessage.id.desc(),
                    ).limit(page_limit + 1)
                )
            )
            .scalars()
            .all()
        )
        has_more = len(rows) > page_limit
        msgs = list(reversed(rows[:page_limit]))

    return ConversationDetailResponse(
        conversation=ConversationResponse(
            id=conv.id,
            title=conv.title,
            is_archived=conv.is_archived,
            created_at=ensure_utc(conv.created_at),
            updated_at=ensure_utc(conv.updated_at),
        ),
        messages=[_serialize_message(m) for m in msgs],
        has_more=has_more,
        total_messages=total_messages,
        oldest_message_id=msgs[0].id if msgs else None,
    )


@router.post(
    "/conversations/{conversation_id}/messages/accept",
    response_model=MessageAcceptResponse,
    status_code=status.HTTP_201_CREATED,
)
async def accept_message(
    conversation_id: uuid.UUID,
    payload: MessageCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> MessageAcceptResponse:
    """Phase A: Immediately accept and persist the user message + queued assistant placeholder."""
    user_msg, assistant_msg, execution, deduplicated = await accept_user_message(
        session,
        user=current_user,
        conversation_id=conversation_id,
        user_content=payload.content,
        client_message_id=payload.client_message_id,
        request_id=payload.request_id,
    )
    return MessageAcceptResponse(
        user_message=_serialize_message(user_msg),
        assistant_message=_serialize_message(assistant_msg),
        execution_id=execution.id,
        request_id=execution.request_id or str(execution.id),
        deduplicated=deduplicated,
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
        client_message_id=payload.client_message_id,
        request_id=payload.request_id,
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
                client_message_id=payload.client_message_id,
                request_id=payload.request_id,
            )
        except asyncio.CancelledError:
            await queue.put(
                (
                    "cancelled",
                    {
                        "request_id": payload.request_id,
                        "status": "cancelled",
                    },
                )
            )
        except AppError as exc:
            await queue.put(
                (
                    "error",
                    {
                        "code": exc.code,
                        "message": exc.message,
                        "retryable": exc.status_code >= 500 or exc.status_code == 429,
                        "request_id": payload.request_id,
                    },
                )
            )
        except Exception as exc:
            await queue.put(
                (
                    "error",
                    {
                        "code": "EXECUTION_ERROR",
                        "message": str(exc)[:200],
                        "retryable": True,
                        "request_id": payload.request_id,
                    },
                )
            )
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
        except asyncio.CancelledError:
            if not task.done():
                task.cancel()
            raise
        finally:
            if not task.done():
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await task

    return StreamingResponse(
        _event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@router.get(
    "/conversations/{conversation_id}/generations/{execution_id}",
    response_model=GenerationStatusResponse,
)
async def get_generation_status(
    conversation_id: uuid.UUID,
    execution_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> GenerationStatusResponse:
    execution = (
        await session.execute(
            select(AIAgentExecution).where(
                AIAgentExecution.id == execution_id,
                AIAgentExecution.conversation_id == conversation_id,
                AIAgentExecution.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if execution is None:
        raise NotFoundError("Generation not found.", code="GENERATION_NOT_FOUND")

    user_msg = None
    assistant_msg = None
    if execution.user_message_id:
        u = (
            await session.execute(
                select(AIMessage).where(
                    AIMessage.id == execution.user_message_id,
                    AIMessage.user_id == current_user.id,
                )
            )
        ).scalar_one_or_none()
        if u is not None:
            user_msg = _serialize_message(u)
    if execution.assistant_message_id:
        a = (
            await session.execute(
                select(AIMessage).where(
                    AIMessage.id == execution.assistant_message_id,
                    AIMessage.user_id == current_user.id,
                )
            )
        ).scalar_one_or_none()
        if a is not None:
            assistant_msg = _serialize_message(a)

    return GenerationStatusResponse(
        execution_id=execution.id,
        request_id=execution.request_id,
        status=execution.status,
        selected_agent=execution.selected_agent,
        error_message=execution.error_message,
        user_message=user_msg,
        assistant_message=assistant_msg,
    )


@router.post(
    "/conversations/{conversation_id}/generations/{execution_id}/cancel",
    response_model=GenerationCancelResponse,
)
async def cancel_generation(
    conversation_id: uuid.UUID,
    execution_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> GenerationCancelResponse:
    execution = (
        await session.execute(
            select(AIAgentExecution).where(
                AIAgentExecution.id == execution_id,
                AIAgentExecution.conversation_id == conversation_id,
                AIAgentExecution.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if execution is None:
        raise NotFoundError("Generation not found.", code="GENERATION_NOT_FOUND")

    cancellation_registry.cancel(execution.id, current_user.id)

    assistant_msg = None
    if execution.status in {"queued", "running"}:
        execution.status = "cancelled"
        execution.cancelled_at = datetime.now(UTC)
        if execution.assistant_message_id:
            a = (
                await session.execute(
                    select(AIMessage).where(
                        AIMessage.id == execution.assistant_message_id,
                        AIMessage.user_id == current_user.id,
                    )
                )
            ).scalar_one_or_none()
            if a is not None and a.status in {"queued", "thinking", "streaming"}:
                a.status = "cancelled"
                assistant_msg = _serialize_message(a)
        await session.commit()
    elif execution.assistant_message_id:
        a = (
            await session.execute(
                select(AIMessage).where(
                    AIMessage.id == execution.assistant_message_id,
                    AIMessage.user_id == current_user.id,
                )
            )
        ).scalar_one_or_none()
        if a is not None:
            assistant_msg = _serialize_message(a)

    return GenerationCancelResponse(
        execution_id=execution.id,
        status=execution.status,
        assistant_message=assistant_msg,
    )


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
