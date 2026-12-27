"""In-process generation cancellation registry for Stop Generation support."""

from __future__ import annotations

import asyncio
import uuid
from dataclasses import dataclass, field


@dataclass(slots=True)
class GenerationHandle:
    execution_id: uuid.UUID
    user_id: uuid.UUID
    conversation_id: uuid.UUID
    event: asyncio.Event = field(default_factory=asyncio.Event)
    task: asyncio.Task[object] | None = None


class GenerationCancellationRegistry:
    """Tracks active AI generation handles scoped by (execution_id, user_id)."""

    def __init__(self) -> None:
        self._handles: dict[uuid.UUID, GenerationHandle] = {}

    def register(
        self,
        *,
        execution_id: uuid.UUID,
        user_id: uuid.UUID,
        conversation_id: uuid.UUID,
        task: asyncio.Task[object] | None = None,
    ) -> GenerationHandle:
        existing = self._handles.get(execution_id)
        if existing is not None and existing.user_id == user_id:
            if task is not None:
                existing.task = task
            return existing
        handle = GenerationHandle(
            execution_id=execution_id,
            user_id=user_id,
            conversation_id=conversation_id,
            task=task,
        )
        self._handles[execution_id] = handle
        return handle

    def attach_task(self, execution_id: uuid.UUID, task: asyncio.Task[object]) -> None:
        handle = self._handles.get(execution_id)
        if handle is not None:
            handle.task = task

    def cancel(self, execution_id: uuid.UUID, user_id: uuid.UUID) -> bool:
        handle = self._handles.get(execution_id)
        if handle is None or handle.user_id != user_id:
            return False
        handle.event.set()
        if handle.task is not None and not handle.task.done():
            handle.task.cancel()
        return True

    def cancel_all_for_user(self, user_id: uuid.UUID) -> int:
        """Cancel all active AI generations owned by `user_id` (used during account purge)."""
        cancelled = 0
        for handle in list(self._handles.values()):
            if handle.user_id == user_id:
                handle.event.set()
                if handle.task is not None and not handle.task.done():
                    handle.task.cancel()
                cancelled += 1
        return cancelled

    def unregister(self, execution_id: uuid.UUID) -> None:
        self._handles.pop(execution_id, None)


cancellation_registry = GenerationCancellationRegistry()
