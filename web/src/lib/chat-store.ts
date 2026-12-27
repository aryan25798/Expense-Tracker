"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient, ApiError, tryRefreshTokens, type AgentMessageResponse } from "./api-client";
import { getAccessToken, getRefreshToken } from "./auth";
import {
  applyAssistantCancelled,
  applyAssistantComplete,
  applyAssistantDelta,
  applyAssistantStart,
  applyAssistantStage,
  applyTurnFailure,
  applyUserAck,
  createOptimisticTurnPair,
  reconcileServerMessages,
  type ChatMessageItem,
} from "./chat-store-core";
import { API_BASE_URL } from "./env";

export type { ChatMessageItem, ChatMessageStatus } from "./chat-store-core";

const DEFAULT_PAGE_SIZE = 20;

interface QueuedTurn {
  content: string;
  clientMessageId: string;
  requestId: string;
  pageContext?: Record<string, unknown>;
}

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function stageLabelForEvent(node: string, agent?: string): string {
  if (node === "queued") return "Queued behind earlier message…";
  if (node === "load_context") return "Loading your financial context…";
  if (node === "route_and_plan") return "Planning…";
  if (node === "execute_agent") {
    return agent ? `Running ${agent.replaceAll("_", " ")}…` : "Analyzing context…";
  }
  return "Thinking…";
}

export interface UseConversationChatOptions {
  conversationId: string | null;
  onEnsureConversation?: (firstMessageText: string) => Promise<string>;
  onStageEvent?: (evName: string, data: Record<string, unknown>) => void;
  pageSize?: number;
}

/**
 * Single authoritative client-side chat controller shared by both the Global Ask AI
 * overlay and the full-page AI Copilot view.
 *
 * Guarantees:
 * - Immediate synchronous optimistic user message + assistant placeholder (<20ms)
 * - Strict deterministic user-before-assistant ordering
 * - Per-conversation sequential send queue (never drops or aborts rapid consecutive sends)
 * - Double-click / repeated Enter idempotency (200ms guard + clientMessageId/requestId)
 * - Smooth rAF-batched SSE delta streaming into the SAME assistant message bubble
 * - Real Stop Generation cancellation (abort + backend /cancel + late-event guard)
 * - Automatic retry & reload recovery for in-progress generations
 */
export function useConversationChat({
  conversationId,
  onEnsureConversation,
  onStageEvent,
  pageSize = DEFAULT_PAGE_SIZE,
}: UseConversationChatOptions) {
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [totalMessages, setTotalMessages] = useState(0);
  const [oldestMessageId, setOldestMessageId] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const convIdRef = useRef<string | null>(conversationId);
  const orderCounterRef = useRef(1000);
  const queueRef = useRef<QueuedTurn[]>([]);
  const processingRef = useRef(false);
  const activeAbortRef = useRef<AbortController | null>(null);
  const activeRequestIdRef = useRef<string | null>(null);
  const activeExecIdRef = useRef<string | null>(null);
  const cancelledRequestsRef = useRef<Set<string>>(new Set());
  const lastSendSigRef = useRef<{ text: string; at: number } | null>(null);
  const mountedRef = useRef(true);
  const onEnsureRef = useRef(onEnsureConversation);
  const onStageRef = useRef(onStageEvent);

  useEffect(() => {
    convIdRef.current = conversationId;
  }, [conversationId]);

  useEffect(() => {
    onEnsureRef.current = onEnsureConversation;
  }, [onEnsureConversation]);

  useEffect(() => {
    onStageRef.current = onStageEvent;
  }, [onStageEvent]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeAbortRef.current?.abort();
    };
  }, []);

  const resetMessages = useCallback(() => {
    activeAbortRef.current?.abort();
    activeAbortRef.current = null;
    queueRef.current = [];
    processingRef.current = false;
    activeRequestIdRef.current = null;
    activeExecIdRef.current = null;
    setMessages([]);
    setHasMore(false);
    setTotalMessages(0);
    setOldestMessageId(null);
    setError(null);
    setIsGenerating(false);
  }, []);

  const loadInitial = useCallback(
    async (targetConvId: string): Promise<boolean> => {
      setLoadingHistory(true);
      setError(null);
      try {
        const res = await apiClient.getConversation(targetConvId, { limit: pageSize });
        if (!mountedRef.current) return false;
        setMessages((prev) => reconcileServerMessages(prev, res.data.messages));
        setHasMore(Boolean(res.data.has_more));
        setTotalMessages(res.data.total_messages ?? res.data.messages.length);
        setOldestMessageId(res.data.oldest_message_id ?? res.data.messages[0]?.id ?? null);

        // Recover any in-progress generation left running across reload/reconnect
        const inProgress = res.data.messages.find(
          (m) =>
            m.role === "assistant" &&
            m.execution_id &&
            (m.status === "queued" || m.status === "thinking" || m.status === "streaming"),
        );
        if (inProgress?.execution_id) {
          void apiClient
            .getGenerationStatus(targetConvId, inProgress.execution_id)
            .then((st) => {
              if (!mountedRef.current) return;
              const msgs: AgentMessageResponse[] = [];
              if (st.data.user_message) msgs.push(st.data.user_message);
              if (st.data.assistant_message) msgs.push(st.data.assistant_message);
              if (msgs.length > 0) {
                setMessages((prev) => reconcileServerMessages(prev, msgs));
              }
            })
            .catch(() => undefined);
        }
        return true;
      } catch (err) {
        if (!mountedRef.current) return false;
        if (err instanceof ApiError && err.status === 404) {
          return false;
        }
        setError(err instanceof Error ? err.message : "Could not load conversation history.");
        return true;
      } finally {
        if (mountedRef.current) setLoadingHistory(false);
      }
    },
    [pageSize],
  );

  const loadEarlier = useCallback(async () => {
    const targetConvId = convIdRef.current;
    if (!targetConvId || !oldestMessageId || loadingHistory || !hasMore) return;
    setLoadingHistory(true);
    setError(null);
    try {
      const res = await apiClient.getConversation(targetConvId, {
        limit: pageSize,
        beforeId: oldestMessageId,
      });
      if (!mountedRef.current) return;
      setMessages((prev) => reconcileServerMessages(prev, res.data.messages));
      setHasMore(Boolean(res.data.has_more));
      setTotalMessages((n) => res.data.total_messages ?? n);
      setOldestMessageId(res.data.oldest_message_id ?? res.data.messages[0]?.id ?? oldestMessageId);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "Failed to load earlier messages.");
      }
    } finally {
      if (mountedRef.current) setLoadingHistory(false);
    }
  }, [oldestMessageId, loadingHistory, hasMore, pageSize]);

  const processSingleTurn = useCallback(async (turn: QueuedTurn) => {
    const { content, clientMessageId, requestId, pageContext } = turn;
    if (cancelledRequestsRef.current.has(requestId)) return;

    const controller = new AbortController();
    activeAbortRef.current = controller;
    activeRequestIdRef.current = requestId;
    activeExecIdRef.current = null;
    let userAcked = false;
    let completed = false;

    // rAF-batched delta buffer to avoid per-token React re-render thrashing
    let pendingDeltaText = "";
    let pendingDeltaSeq = 0;
    let pendingDeltaMsgId: string | undefined;
    let pendingDeltaExecId: string | undefined;
    let rafId: number | null = null;

    const flushPendingDelta = () => {
      rafId = null;
      if (!pendingDeltaText || cancelledRequestsRef.current.has(requestId)) {
        pendingDeltaText = "";
        return;
      }
      const text = pendingDeltaText;
      const seq = pendingDeltaSeq;
      const messageId = pendingDeltaMsgId;
      const executionId = pendingDeltaExecId;
      pendingDeltaText = "";
      if (!mountedRef.current) return;
      setMessages((prev) =>
        applyAssistantDelta(prev, { requestId, messageId, executionId, delta: text, seq }),
      );
    };

    try {
      let targetConvId = convIdRef.current;
      if (!targetConvId) {
        if (!onEnsureRef.current) {
          throw new Error("No active conversation.");
        }
        targetConvId = await onEnsureRef.current(content);
        convIdRef.current = targetConvId;
      }

      if (controller.signal.aborted || cancelledRequestsRef.current.has(requestId)) {
        return;
      }

      let token = getAccessToken();
      if (!token && getRefreshToken()) {
        const refreshed = await tryRefreshTokens();
        if (refreshed) token = getAccessToken();
      }

      if (token) {
        const streamPayload = JSON.stringify({
          content,
          client_message_id: clientMessageId,
          request_id: requestId,
          ...(pageContext ? { page_context: pageContext } : {}),
        });
        const doStreamFetch = (authToken: string) =>
          fetch(
            `${API_BASE_URL}/api/v1/agents/conversations/${targetConvId}/messages/stream`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${authToken}`,
                Accept: "text/event-stream",
              },
              body: streamPayload,
              signal: controller.signal,
            },
          );

        let res = await doStreamFetch(token);
        if (res.status === 401) {
          const refreshed = await tryRefreshTokens();
          const freshToken = getAccessToken();
          if (refreshed && freshToken) {
            res = await doStreamFetch(freshToken);
          } else {
            throw new Error("Session expired — please sign in again.");
          }
        }

        if (!res.ok) {
          let errMsg = `Assistant request failed (HTTP ${res.status}).`;
          try {
            const body = (await res.json()) as { error?: { message?: string } };
            if (body?.error?.message) errMsg = body.error.message;
          } catch {
            // Keep default message
          }
          throw new Error(errMsg);
        }

        if (res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";

          while (true) {
            const { value, done } = await reader.read();
            if (done || controller.signal.aborted || cancelledRequestsRef.current.has(requestId)) {
              break;
            }
            buffer += decoder.decode(value, { stream: true });
            const chunks = buffer.split("\n\n");
            buffer = chunks.pop() ?? "";

            for (const chunk of chunks) {
              if (cancelledRequestsRef.current.has(requestId)) break;
              let evName = "message";
              let raw = "";
              for (const line of chunk.split("\n")) {
                if (line.startsWith("event:")) evName = line.slice(6).trim();
                if (line.startsWith("data:")) raw += line.slice(5).trim();
              }
              if (!raw) continue;
              const parsed = JSON.parse(raw) as Record<string, unknown>;

              if (evName === "user_message_ack") {
                userAcked = true;
                const execId = String(parsed.execution_id ?? "");
                if (execId) activeExecIdRef.current = execId;
                const msg = parsed.message as AgentMessageResponse | undefined;
                if (msg && mountedRef.current) {
                  setMessages((prev) => applyUserAck(prev, msg, execId, requestId));
                }
              } else if (evName === "assistant_message_start") {
                const execId = String(parsed.execution_id ?? "");
                if (execId) activeExecIdRef.current = execId;
                const msg = parsed.message as AgentMessageResponse | undefined;
                if (msg && mountedRef.current) {
                  setMessages((prev) => applyAssistantStart(prev, msg, execId, requestId));
                }
              } else if (evName === "stage") {
                const node = String(parsed.node ?? "");
                const agent = parsed.agent ? String(parsed.agent) : undefined;
                const label = stageLabelForEvent(node, agent);
                if (mountedRef.current) {
                  setMessages((prev) => applyAssistantStage(prev, requestId, label));
                }
                onStageRef.current?.(evName, parsed);
              } else if (evName === "tool_call") {
                onStageRef.current?.(evName, parsed);
              } else if (evName === "delta") {
                const deltaChunk = String(parsed.delta ?? "");
                const seq = Number(parsed.seq ?? 0);
                pendingDeltaText += deltaChunk;
                pendingDeltaSeq = seq;
                pendingDeltaMsgId = parsed.message_id ? String(parsed.message_id) : undefined;
                pendingDeltaExecId = parsed.execution_id ? String(parsed.execution_id) : undefined;
                if (rafId === null) {
                  rafId = requestAnimationFrame(flushPendingDelta);
                }
              } else if (evName === "message") {
                if (rafId !== null) {
                  cancelAnimationFrame(rafId);
                  flushPendingDelta();
                }
                const assistantMsg = parsed as unknown as AgentMessageResponse;
                if (assistantMsg?.id && mountedRef.current) {
                  setMessages((prev) => applyAssistantComplete(prev, assistantMsg, requestId));
                  onStageRef.current?.(evName, parsed);
                }
              } else if (evName === "cancelled") {
                if (rafId !== null) {
                  cancelAnimationFrame(rafId);
                  rafId = null;
                }
                cancelledRequestsRef.current.add(requestId);
                if (mountedRef.current) {
                  setMessages((prev) =>
                    applyAssistantCancelled(prev, requestId, activeExecIdRef.current ?? undefined),
                  );
                }
                completed = true;
              } else if (evName === "error") {
                throw new Error(String(parsed.message ?? "AI request failed."));
              } else if (evName === "done") {
                completed = true;
                onStageRef.current?.(evName, parsed);
              }
            }
          }
        }
      }

      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        flushPendingDelta();
      }

      // Fallback to Phase A accept + sync turn if SSE stream was unavailable
      if (!completed && !controller.signal.aborted && !cancelledRequestsRef.current.has(requestId)) {
        const turnRes = await apiClient.sendAgentMessage(targetConvId, content, pageContext, {
          clientMessageId,
          requestId,
        });
        userAcked = true;
        if (mountedRef.current && !cancelledRequestsRef.current.has(requestId)) {
          setMessages((prev) => {
            const withUser = applyUserAck(prev, turnRes.data.user_message, turnRes.data.execution_id, requestId);
            return applyAssistantComplete(withUser, turnRes.data.assistant_message, requestId);
          });
        }
      }
    } catch (err) {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (
        cancelledRequestsRef.current.has(requestId) ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        if (mountedRef.current) {
          setMessages((prev) =>
            applyAssistantCancelled(prev, requestId, activeExecIdRef.current ?? undefined),
          );
        }
        return;
      }
      const message = err instanceof Error ? err.message : "Failed to reach AI copilot.";
      if (mountedRef.current) {
        setError(message);
        setMessages((prev) => applyTurnFailure(prev, requestId, message, userAcked));
      }
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
        activeRequestIdRef.current = null;
        activeExecIdRef.current = null;
      }
    }
  }, []);

  const drainQueue = useCallback(async () => {
    if (processingRef.current) return;
    processingRef.current = true;
    if (mountedRef.current) setIsGenerating(true);

    try {
      while (queueRef.current.length > 0 && mountedRef.current) {
        const nextTurn = queueRef.current.shift()!;
        await processSingleTurn(nextTurn);
      }
    } finally {
      processingRef.current = false;
      if (mountedRef.current) setIsGenerating(false);
    }
  }, [processSingleTurn]);

  const sendMessage = useCallback(
    (rawText: string, pageContext?: Record<string, unknown>): boolean => {
      const clean = rawText.trim();
      if (!clean) return false;

      // Double-click / rapid identical Enter guard (200ms)
      const now = Date.now();
      const last = lastSendSigRef.current;
      if (last && last.text === clean && now - last.at < 200) {
        return false;
      }
      lastSendSigRef.current = { text: clean, at: now };

      const clientMessageId = makeId("cmsg");
      const requestId = makeId("req");
      const baseOrder = orderCounterRef.current;
      orderCounterRef.current += 2;

      const { userMessage, assistantMessage } = createOptimisticTurnPair({
        content: clean,
        clientMessageId,
        requestId,
        baseOrder,
        nowIso: new Date().toISOString(),
      });

      // Synchronous optimistic append: user message + queued placeholder appear immediately (<20ms)
      setError(null);
      setMessages((prev) => [...prev, userMessage, assistantMessage]);
      setTotalMessages((n) => n + 2);

      queueRef.current.push({ content: clean, clientMessageId, requestId, pageContext });
      void drainQueue();
      return true;
    },
    [drainQueue],
  );

  const retryTurn = useCallback(
    (requestId: string, pageContext?: Record<string, unknown>) => {
      const userMsg = messages.find((m) => m.requestId === requestId && m.role === "user");
      if (!userMsg) return;
      const clientMessageId = userMsg.clientMessageId ?? makeId("cmsg");
      cancelledRequestsRef.current.delete(requestId);

      setError(null);
      setMessages((prev) =>
        prev.map((m) => {
          if (m.requestId !== requestId) return m;
          if (m.role === "user") {
            return { ...m, status: "retrying", error: null };
          }
          return {
            ...m,
            content: "",
            status: "queued",
            stageLabel: "Retrying…",
            error: null,
            lastDeltaSeq: 0,
          };
        }),
      );

      queueRef.current.push({
        content: userMsg.content,
        clientMessageId,
        requestId,
        pageContext,
      });
      void drainQueue();
    },
    [messages, drainQueue],
  );

  const regenerateTurn = useCallback(
    (requestId: string, pageContext?: Record<string, unknown>) => {
      const userMsg = messages.find((m) => m.requestId === requestId && m.role === "user");
      if (!userMsg) return;
      sendMessage(userMsg.content, pageContext);
    },
    [messages, sendMessage],
  );

  const stopGeneration = useCallback(() => {
    const reqId = activeRequestIdRef.current;
    const execId = activeExecIdRef.current;
    const convId = convIdRef.current;

    if (reqId) {
      cancelledRequestsRef.current.add(reqId);
      setMessages((prev) => applyAssistantCancelled(prev, reqId, execId ?? undefined));
    }
    // Cancel any queued future turns? No — stop only the active generation!
    activeAbortRef.current?.abort();
    activeAbortRef.current = null;

    if (convId && execId) {
      void apiClient.cancelGeneration(convId, execId).catch(() => undefined);
    }
  }, []);

  return {
    messages,
    hasMore,
    totalMessages,
    loadingHistory,
    isGenerating,
    error,
    setError,
    loadInitial,
    loadEarlier,
    sendMessage,
    retryTurn,
    regenerateTurn,
    stopGeneration,
    resetMessages,
  };
}
