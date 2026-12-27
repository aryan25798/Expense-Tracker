export type MobileTabId = "home" | "ledger" | "add" | "accounts" | "more";

export interface CopilotLayoutMode {
  pillMode: "icon" | "pill";
  modalMode: "fullscreen" | "sheet";
  sheetMaxWidth: number;
  isLandscape: boolean;
}

/**
 * Computes responsive layout decisions for the Android floating Ask AI pill
 * and chat modal across compact phones (320dp), standard/large phones,
 * landscape orientation, and tablets (>=768dp).
 */
export function getCopilotLayoutMode(width: number, height: number): CopilotLayoutMode {
  const isLandscape = width > height;
  const isTablet = width >= 768;
  const pillMode: "icon" | "pill" = width < 380 ? "icon" : "pill";
  const modalMode: "fullscreen" | "sheet" = isTablet ? "sheet" : "fullscreen";
  const sheetMaxWidth = isTablet ? Math.min(480, Math.round(width * 0.62)) : width;
  return { pillMode, modalMode, sheetMaxWidth, isLandscape };
}

/**
 * Prepends earlier paginated messages without duplicating IDs already in memory.
 */
export function mergePaginatedMessages<T extends { id: string }>(
  earlier: T[],
  current: T[],
): T[] {
  const existingIds = new Set(current.map((m) => m.id));
  const uniqueEarlier = earlier.filter((m) => !existingIds.has(m.id));
  return [...uniqueEarlier, ...current];
}

/**
 * User-scoped SQLite `app_meta` key so drafts and conversation IDs remain
 * strictly isolated between signed-in accounts.
 */
export function copilotMetaKey(userId: string, kind: "draft" | "conv"): string {
  const safeUser = userId.trim() || "anon";
  return `copilot_${kind}:${safeUser}`;
}

export interface MobileChatMessage {
  localKey: string;
  id: string;
  serverId: string | null;
  clientMessageId: string | null;
  requestId: string;
  executionId: string | null;
  role: "user" | "assistant";
  content: string;
  sequenceNumber: number | null;
  localOrder: number;
  status:
    | "queued"
    | "sending"
    | "sent"
    | "retrying"
    | "thinking"
    | "streaming"
    | "completed"
    | "failed"
    | "cancelled";
  error: string | null;
  createdAt: string;
}

export function sortMobileMessages(messages: MobileChatMessage[]): MobileChatMessage[] {
  return [...messages].sort((a, b) => {
    if (a.requestId && b.requestId && a.requestId === b.requestId && a.role !== b.role) {
      return a.role === "user" ? -1 : 1;
    }
    const aSeq = a.sequenceNumber && a.sequenceNumber > 0 ? a.sequenceNumber : null;
    const bSeq = b.sequenceNumber && b.sequenceNumber > 0 ? b.sequenceNumber : null;
    if (aSeq !== null && bSeq !== null && aSeq !== bSeq) return aSeq - bSeq;
    if (aSeq !== null && bSeq === null) return -1;
    if (aSeq === null && bSeq !== null) return 1;
    if (a.localOrder !== b.localOrder) return a.localOrder - b.localOrder;
    return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
  });
}

export function createOptimisticMobileTurn(params: {
  content: string;
  clientMessageId: string;
  requestId: string;
  baseOrder: number;
  nowIso: string;
}): { userMessage: MobileChatMessage; assistantMessage: MobileChatMessage } {
  const { content, clientMessageId, requestId, baseOrder, nowIso } = params;
  return {
    userMessage: {
      localKey: clientMessageId,
      id: `temp-u-${clientMessageId}`,
      serverId: null,
      clientMessageId,
      requestId,
      executionId: null,
      role: "user",
      content,
      sequenceNumber: null,
      localOrder: baseOrder,
      status: "sending",
      error: null,
      createdAt: nowIso,
    },
    assistantMessage: {
      localKey: `asst-${requestId}`,
      id: `temp-a-${requestId}`,
      serverId: null,
      clientMessageId: null,
      requestId,
      executionId: null,
      role: "assistant",
      content: "",
      sequenceNumber: null,
      localOrder: baseOrder + 1,
      status: "queued",
      error: null,
      createdAt: nowIso,
    },
  };
}

export function reconcileMobileMessages(
  current: MobileChatMessage[],
  incoming: Array<{
    id: string;
    role: string;
    content: string;
    execution_id: string | null;
    sequence_number?: number;
    client_message_id?: string | null;
    request_id?: string | null;
    status?: string;
    created_at: string;
  }>,
): MobileChatMessage[] {
  const next = [...current];
  for (let i = 0; i < incoming.length; i++) {
    const raw = incoming[i]!;
    const role: "user" | "assistant" = raw.role === "user" ? "user" : "assistant";
    const reqId = raw.request_id || raw.execution_id || raw.id;
    const item: MobileChatMessage = {
      localKey: raw.client_message_id || raw.id,
      id: raw.id,
      serverId: raw.id,
      clientMessageId: raw.client_message_id ?? null,
      requestId: reqId,
      executionId: raw.execution_id,
      role,
      content: raw.content ?? "",
      sequenceNumber:
        typeof raw.sequence_number === "number" && raw.sequence_number > 0
          ? raw.sequence_number
          : null,
      localOrder: i * 2,
      status:
        (raw.status as MobileChatMessage["status"]) ||
        (role === "user" ? "sent" : "completed"),
      error: null,
      createdAt: raw.created_at,
    };
    const idx = next.findIndex(
      (e) =>
        (item.serverId && e.serverId === item.serverId) ||
        (item.clientMessageId && e.role === item.role && e.clientMessageId === item.clientMessageId) ||
        (item.requestId && e.requestId === item.requestId && e.role === item.role) ||
        e.localKey === item.localKey,
    );
    if (idx >= 0) {
      const existing = next[idx]!;
      const keepCancelled =
        existing.status === "cancelled" &&
        (item.status === "queued" || item.status === "thinking" || item.status === "streaming");
      next[idx] = {
        ...item,
        localKey: existing.localKey,
        localOrder: Math.min(existing.localOrder, item.localOrder),
        status: keepCancelled ? "cancelled" : item.status,
      };
    } else {
      next.push(item);
    }
  }
  return sortMobileMessages(next);
}

export const MODULE_CONTEXT_LABELS: Record<MobileTabId, string> = {
  home: "Home",
  ledger: "Ledger",
  add: "Add Entry",
  accounts: "Accounts",
  more: "More",
};

export const MODULE_CONTEXT_PROMPTS: Record<MobileTabId, string[]> = {
  home: [
    "Summarize my net worth",
    "Compare income vs expenses",
    "What needs my attention?",
  ],
  ledger: [
    "Explain my top expenses",
    "Find unusual transactions",
    "Summarize spending by category",
  ],
  add: [
    "Which category fits this expense?",
    "Check my recent duplicate entries",
    "Compare spend against my budget",
  ],
  accounts: [
    "Summarize cash across accounts",
    "Compare assets vs liabilities",
    "Which account has highest balance?",
  ],
  more: [
    "Check my sync and trash status",
    "Summarize upcoming obligations",
    "Review my savings goals",
  ],
};
