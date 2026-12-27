/**
 * Pure, framework-free authoritative chat state, deterministic ordering,
 * reconciliation, deduplication, and streaming state transitions.
 *
 * Kept free of browser/Next imports so Node's built-in `node:test` can test
 * every edge case directly.
 */

export type ChatMessageStatus =
  | "queued"
  | "sending"
  | "sent"
  | "retrying"
  | "thinking"
  | "streaming"
  | "completed"
  | "failed"
  | "cancelled";

export interface ServerAgentMessage {
  id: string;
  role: string;
  content: string;
  execution_id: string | null;
  sequence_number?: number;
  client_message_id?: string | null;
  request_id?: string | null;
  parent_message_id?: string | null;
  status?: string;
  metadata_json?: Record<string, unknown>;
  created_at: string;
}

export interface ChatMessageItem {
  /** Local stable React key (never changes when temp id reconciles to server id). */
  localKey: string;
  id: string;
  serverId: string | null;
  clientMessageId: string | null;
  requestId: string;
  parentMessageId: string | null;
  executionId: string | null;
  role: "user" | "assistant";
  content: string;
  sequenceNumber: number | null;
  /** Monotonic client fallback order when sequenceNumber is not yet assigned. */
  localOrder: number;
  status: ChatMessageStatus;
  stageLabel: string | null;
  error: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  /** Last processed streaming delta sequence number (drops duplicate chunks). */
  lastDeltaSeq: number;
}

function normalizeRole(role: string): "user" | "assistant" {
  return role === "user" ? "user" : "assistant";
}

function normalizeStatus(role: "user" | "assistant", raw?: string): ChatMessageStatus {
  switch (raw) {
    case "queued":
    case "sending":
    case "sent":
    case "retrying":
    case "thinking":
    case "streaming":
    case "completed":
    case "failed":
    case "cancelled":
      return raw;
    default:
      return role === "user" ? "sent" : "completed";
  }
}

/**
 * Strict deterministic ordering invariant:
 * 1. If both have authoritative server `sequenceNumber > 0`, sort ascending by it.
 * 2. If both share the same `requestId`, the `user` message ALWAYS precedes `assistant`.
 * 3. If one has a server sequence number and the other is an unacked optimistic message,
 *    the unacked message comes AFTER acknowledged server history (preserving `localOrder`).
 * 4. Ties fall back to `localOrder`, then `createdAt`, then `id`.
 */
export function sortChatMessages(messages: ChatMessageItem[]): ChatMessageItem[] {
  return [...messages].sort((a, b) => {
    // Hard invariant: within the same request, user ALWAYS appears before assistant.
    if (a.requestId && b.requestId && a.requestId === b.requestId && a.role !== b.role) {
      return a.role === "user" ? -1 : 1;
    }

    const aSeq = a.sequenceNumber && a.sequenceNumber > 0 ? a.sequenceNumber : null;
    const bSeq = b.sequenceNumber && b.sequenceNumber > 0 ? b.sequenceNumber : null;

    if (aSeq !== null && bSeq !== null && aSeq !== bSeq) {
      return aSeq - bSeq;
    }
    if (aSeq !== null && bSeq === null) {
      return -1;
    }
    if (aSeq === null && bSeq !== null) {
      return 1;
    }
    if (a.localOrder !== b.localOrder) {
      return a.localOrder - b.localOrder;
    }
    if (a.createdAt !== b.createdAt) {
      return a.createdAt < b.createdAt ? -1 : 1;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function serverToChatMessage(
  msg: ServerAgentMessage,
  localOrderFallback: number,
): ChatMessageItem {
  const role = normalizeRole(msg.role);
  const reqId = msg.request_id || msg.execution_id || msg.id;
  return {
    localKey: msg.client_message_id || msg.id,
    id: msg.id,
    serverId: msg.id,
    clientMessageId: msg.client_message_id ?? null,
    requestId: reqId,
    parentMessageId: msg.parent_message_id ?? null,
    executionId: msg.execution_id ?? null,
    role,
    content: msg.content ?? "",
    sequenceNumber:
      typeof msg.sequence_number === "number" && msg.sequence_number > 0
        ? msg.sequence_number
        : null,
    localOrder: localOrderFallback,
    status: normalizeStatus(role, msg.status),
    stageLabel: null,
    error:
      msg.metadata_json && typeof msg.metadata_json.error === "string"
        ? msg.metadata_json.error
        : null,
    metadata: msg.metadata_json ?? {},
    createdAt: msg.created_at,
    lastDeltaSeq: 0,
  };
}

/**
 * Synchronously creates an optimistic user message + queued assistant placeholder
 * so the UI displays both instantaneously with guaranteed user-before-assistant order.
 */
export function createOptimisticTurnPair(params: {
  content: string;
  clientMessageId: string;
  requestId: string;
  baseOrder: number;
  nowIso: string;
  isRetry?: boolean;
}): { userMessage: ChatMessageItem; assistantMessage: ChatMessageItem } {
  const { content, clientMessageId, requestId, baseOrder, nowIso, isRetry = false } = params;
  const userMessage: ChatMessageItem = {
    localKey: clientMessageId,
    id: `temp-u-${clientMessageId}`,
    serverId: null,
    clientMessageId,
    requestId,
    parentMessageId: null,
    executionId: null,
    role: "user",
    content,
    sequenceNumber: null,
    localOrder: baseOrder,
    status: isRetry ? "retrying" : "sending",
    stageLabel: null,
    error: null,
    metadata: {},
    createdAt: nowIso,
    lastDeltaSeq: 0,
  };
  const assistantMessage: ChatMessageItem = {
    localKey: `asst-${requestId}`,
    id: `temp-a-${requestId}`,
    serverId: null,
    clientMessageId: null,
    requestId,
    parentMessageId: userMessage.id,
    executionId: null,
    role: "assistant",
    content: "",
    sequenceNumber: null,
    localOrder: baseOrder + 1,
    status: "queued",
    stageLabel: "Queued…",
    error: null,
    metadata: {},
    createdAt: nowIso,
    lastDeltaSeq: 0,
  };
  return { userMessage, assistantMessage };
}

function findMatchingIndex(list: ChatMessageItem[], candidate: ChatMessageItem): number {
  return list.findIndex((existing) => {
    if (candidate.serverId && existing.serverId === candidate.serverId) return true;
    if (
      candidate.clientMessageId &&
      existing.role === candidate.role &&
      existing.clientMessageId === candidate.clientMessageId
    ) {
      return true;
    }
    if (
      candidate.requestId &&
      existing.requestId === candidate.requestId &&
      existing.role === candidate.role
    ) {
      return true;
    }
    return existing.localKey === candidate.localKey;
  });
}

/**
 * Merges server-fetched history/pages into the single authoritative list without
 * losing unacked optimistic messages or creating duplicates.
 */
export function reconcileServerMessages(
  current: ChatMessageItem[],
  serverMsgs: ServerAgentMessage[],
): ChatMessageItem[] {
  const next = [...current];
  for (let i = 0; i < serverMsgs.length; i++) {
    const raw = serverMsgs[i]!;
    const incoming = serverToChatMessage(raw, i * 2);
    const idx = findMatchingIndex(next, incoming);
    if (idx >= 0) {
      const existing = next[idx]!;
      // Preserve terminal local cancellation/error unless server has progressed further
      const keepLocalCancelled =
        existing.status === "cancelled" &&
        (incoming.status === "queued" ||
          incoming.status === "thinking" ||
          incoming.status === "streaming");
      const preferExistingContent =
        existing.role === "assistant" &&
        (existing.status === "streaming" || keepLocalCancelled) &&
        existing.content.length > incoming.content.length;

      next[idx] = {
        ...incoming,
        localKey: existing.localKey,
        localOrder: Math.min(existing.localOrder, incoming.localOrder),
        content: preferExistingContent ? existing.content : incoming.content,
        status: keepLocalCancelled ? "cancelled" : incoming.status,
        stageLabel:
          incoming.status === "completed" ||
          incoming.status === "failed" ||
          incoming.status === "cancelled" ||
          keepLocalCancelled
            ? null
            : existing.stageLabel,
        lastDeltaSeq: Math.max(existing.lastDeltaSeq, incoming.lastDeltaSeq),
      };
    } else {
      next.push(incoming);
    }
  }
  return sortChatMessages(next);
}

export function applyUserAck(
  current: ChatMessageItem[],
  ack: ServerAgentMessage,
  executionId: string,
  requestId: string,
): ChatMessageItem[] {
  const next = [...current];
  const incoming = serverToChatMessage(
    { ...ack, request_id: ack.request_id ?? requestId, execution_id: executionId, status: "sent" },
    next.length * 2,
  );
  const idx = findMatchingIndex(next, incoming);
  if (idx >= 0) {
    const existing = next[idx]!;
    next[idx] = {
      ...existing,
      id: incoming.id,
      serverId: incoming.serverId,
      executionId,
      requestId: incoming.requestId,
      sequenceNumber: incoming.sequenceNumber,
      status: "sent",
      error: null,
      createdAt: incoming.createdAt,
    };
  } else {
    next.push(incoming);
  }
  return sortChatMessages(next);
}

export function applyAssistantStart(
  current: ChatMessageItem[],
  msg: ServerAgentMessage,
  executionId: string,
  requestId: string,
): ChatMessageItem[] {
  const next = [...current];
  const incoming = serverToChatMessage(
    {
      ...msg,
      role: "assistant",
      request_id: msg.request_id ?? requestId,
      execution_id: executionId,
    },
    next.length * 2 + 1,
  );
  const idx = findMatchingIndex(next, incoming);
  if (idx >= 0) {
    const existing = next[idx]!;
    // Never revert a cancelled or completed message back to queued/thinking
    if (existing.status === "cancelled" || existing.status === "completed") {
      return next;
    }
    next[idx] = {
      ...existing,
      id: incoming.id,
      serverId: incoming.serverId,
      executionId,
      requestId: incoming.requestId,
      parentMessageId: incoming.parentMessageId ?? existing.parentMessageId,
      sequenceNumber: incoming.sequenceNumber,
      status: incoming.status === "queued" ? "thinking" : incoming.status,
      stageLabel: existing.stageLabel ?? "Thinking…",
      createdAt: incoming.createdAt,
    };
  } else {
    next.push({
      ...incoming,
      status: incoming.status === "queued" ? "thinking" : incoming.status,
      stageLabel: "Thinking…",
    });
  }
  return sortChatMessages(next);
}

export function applyAssistantStage(
  current: ChatMessageItem[],
  requestId: string,
  stageLabel: string,
): ChatMessageItem[] {
  return current.map((m) => {
    if (m.role !== "assistant" || m.requestId !== requestId) return m;
    if (m.status === "cancelled" || m.status === "completed" || m.status === "failed") return m;
    return {
      ...m,
      status: m.status === "streaming" ? "streaming" : "thinking",
      stageLabel,
    };
  });
}

/**
 * Appends a streaming text delta to the matching assistant message.
 * Strictly ignores duplicate/out-of-order `seq` chunks and any late events after cancellation.
 */
export function applyAssistantDelta(
  current: ChatMessageItem[],
  params: {
    requestId: string;
    messageId?: string;
    executionId?: string;
    delta: string;
    seq: number;
  },
): ChatMessageItem[] {
  const { requestId, messageId, executionId, delta, seq } = params;
  if (!delta) return current;

  const idx = current.findIndex(
    (m) =>
      m.role === "assistant" &&
      ((messageId && (m.serverId === messageId || m.id === messageId)) ||
        (requestId && m.requestId === requestId)),
  );
  if (idx < 0) {
    // Late/orphaned chunk arrived before assistant_start: create placeholder after user msg
    const created: ChatMessageItem = {
      localKey: `asst-${requestId}`,
      id: messageId || `temp-a-${requestId}`,
      serverId: messageId ?? null,
      clientMessageId: null,
      requestId,
      parentMessageId: null,
      executionId: executionId ?? null,
      role: "assistant",
      content: delta,
      sequenceNumber: null,
      localOrder: current.length * 2 + 1,
      status: "streaming",
      stageLabel: null,
      error: null,
      metadata: {},
      createdAt: new Date().toISOString(),
      lastDeltaSeq: seq,
    };
    return sortChatMessages([...current, created]);
  }

  const existing = current[idx]!;
  // Hard guards: drop late events after cancellation/completion & drop duplicate delta seqs
  if (existing.status === "cancelled" || existing.status === "completed") {
    return current;
  }
  if (seq > 0 && seq <= existing.lastDeltaSeq) {
    return current;
  }

  const next = [...current];
  next[idx] = {
    ...existing,
    content: existing.content + delta,
    status: "streaming",
    stageLabel: null,
    lastDeltaSeq: seq > 0 ? seq : existing.lastDeltaSeq,
  };
  return next;
}

export function applyAssistantComplete(
  current: ChatMessageItem[],
  msg: ServerAgentMessage,
  requestId: string,
): ChatMessageItem[] {
  const next = [...current];
  const incoming = serverToChatMessage(
    { ...msg, role: "assistant", request_id: msg.request_id ?? requestId, status: "completed" },
    next.length * 2 + 1,
  );
  const idx = findMatchingIndex(next, incoming);
  if (idx >= 0) {
    const existing = next[idx]!;
    // Never overwrite a user-cancelled message with a late completion event
    if (existing.status === "cancelled") {
      return next;
    }
    next[idx] = {
      ...existing,
      id: incoming.id,
      serverId: incoming.serverId,
      executionId: incoming.executionId ?? existing.executionId,
      sequenceNumber: incoming.sequenceNumber ?? existing.sequenceNumber,
      parentMessageId: incoming.parentMessageId ?? existing.parentMessageId,
      content: incoming.content,
      status: "completed",
      stageLabel: null,
      error: null,
      metadata: incoming.metadata,
      createdAt: incoming.createdAt,
    };
  } else {
    next.push(incoming);
  }
  return sortChatMessages(next);
}

export function applyAssistantCancelled(
  current: ChatMessageItem[],
  requestId: string,
  executionId?: string,
): ChatMessageItem[] {
  return current.map((m) => {
    if (m.role !== "assistant") return m;
    if (m.requestId !== requestId && (!executionId || m.executionId !== executionId)) return m;
    return {
      ...m,
      status: "cancelled",
      stageLabel: null,
    };
  });
}

export function applyTurnFailure(
  current: ChatMessageItem[],
  requestId: string,
  errorMessage: string,
  userAcked: boolean,
): ChatMessageItem[] {
  return current.map((m) => {
    if (m.requestId !== requestId) return m;
    if (m.role === "user") {
      return {
        ...m,
        status: userAcked ? "sent" : "failed",
        error: userAcked ? null : errorMessage,
      };
    }
    if (m.status === "cancelled" || m.status === "completed") return m;
    return {
      ...m,
      status: "failed",
      stageLabel: null,
      error: errorMessage,
    };
  });
}
