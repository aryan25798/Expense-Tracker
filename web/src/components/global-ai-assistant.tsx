"use client";

import React, {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronUp,
  Copy,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Minus,
  RotateCcw,
  Square,
  SquarePen,
  WifiOff,
  X,
} from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { useConversationChat, type ChatMessageItem } from "@/lib/chat-store";
import { getLocalMeta, setLocalMeta } from "@/lib/local-db";
import type { WorkspaceTab } from "./app-shell";
import { MarkdownMessage } from "./ui/markdown-message";

const PAGE_SIZE = 20;

const CONTEXT_PROMPTS: Record<string, string[]> = {
  overview: [
    "Summarize my net worth",
    "What needs my attention this week?",
    "Compare income vs expenses this month",
  ],
  analytics: [
    "Explain my savings rate trend",
    "Where did my spending grow most?",
    "Forecast my 30-day cash flow",
  ],
  transactions: [
    "Explain my top expenses",
    "Find unusual spending patterns",
    "Summarize spending by category",
  ],
  accounts: [
    "Compare my asset and liability balances",
    "Which accounts hold the most liquidity?",
    "Summarize cash across all accounts",
  ],
  cards: [
    "Analyze my card utilization",
    "When are my next card dues?",
    "Compare balances across cards",
  ],
  bills: [
    "List my upcoming bills and EMIs",
    "Any overdue obligations?",
    "Total cash needed for bills this month",
  ],
  subscriptions: [
    "What is my monthly subscription spend?",
    "Any subscriptions renewing soon?",
    "Highlight recent price changes",
  ],
  budgets: [
    "Which budgets are near limit?",
    "Suggest ways to trim spending",
    "Compare spend pace to last month",
  ],
  net_worth: [
    "Break down my assets vs liabilities",
    "Explain my net worth change",
    "How concentrated is my wealth?",
  ],
  investments: [
    "Summarize my portfolio allocation",
    "Review unrealized gains",
    "Which holdings carry the most risk?",
  ],
  loans: [
    "Summarize my total loan obligations",
    "Which loan has the highest interest rate?",
    "Estimate my upcoming EMI cash need",
  ],
  goals: [
    "Am I on track for my goals?",
    "How much should I save monthly?",
    "Prioritize my active savings targets",
  ],
  insurance: [
    "Summarize my active insurance cover",
    "Which policies renew next?",
    "What is my annual premium total?",
  ],
  tax: [
    "Compare Old vs New tax regime",
    "Summarize my recorded deductions",
    "Review STCG and LTCG exposure",
  ],
  documents: [
    "Summarize my recently uploaded statements",
    "How do I reconcile imported rows?",
    "Check for documents needing review",
  ],
  automation: [
    "Are any approvals waiting for me?",
    "Summarize my active automation rules",
    "Review recent scheduled runs",
  ],
  settings: [
    "Check my AI provider configuration",
    "How is my local data synced?",
    "Review my notification preferences",
  ],
  trash: [
    "What records can be restored from Trash?",
    "Explain how retention works",
    "How are posted transactions reversed?",
  ],
  system: [
    "Summarize system health status",
    "Check database and cache status",
    "Are there any sync issues to address?",
  ],
};

const MODULE_LABELS: Record<string, string> = {
  overview: "Dashboard",
  analytics: "Analytics",
  transactions: "Transactions",
  accounts: "Accounts",
  cards: "Credit Cards",
  bills: "Bills & EMIs",
  subscriptions: "Subscriptions",
  budgets: "Budgets",
  net_worth: "Net Worth",
  investments: "Investments",
  loans: "Loans",
  goals: "Goals",
  insurance: "Insurance",
  tax: "Tax",
  documents: "Documents",
  automation: "Automation",
  settings: "Settings",
  trash: "Trash",
  system: "System Status",
};

function draftMetaKey(userId: string): string {
  return `copilot_draft:${userId}`;
}

function convMetaKey(userId: string): string {
  return `copilot_conv:${userId}`;
}

/**
 * Globally mounted context-aware Ask AI launcher + responsive chat window.
 * Backed by the single authoritative `useConversationChat` store with instant
 * optimistic rendering, strict ordering, SSE delta streaming, and Stop Generation.
 */
export const GlobalAIAssistant = memo(function GlobalAIAssistant({
  activeTab,
  userId,
  currency,
  onExpandFullPage,
}: {
  activeTab: WorkspaceTab;
  userId: string;
  currency: string;
  onExpandFullPage: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [isOverlayViewport, setIsOverlayViewport] = useState(false);
  const [isOnline, setIsOnline] = useState(true);

  const [convId, setConvId] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const loadedConvIdRef = useRef<string | null>(null);
  const isNearBottomRef = useRef(true);
  const prevMsgCountRef = useRef(0);
  const restoredForUserRef = useRef<string | null>(null);
  const wasOpenRef = useRef(false);

  const ensureConversation = useCallback(async () => {
    const created = await apiClient.createConversation(
      `${MODULE_LABELS[activeTab] ?? "Quick"} chat`,
    );
    const id = created.data.id;
    setConvId(id);
    loadedConvIdRef.current = id;
    if (userId) void setLocalMeta(convMetaKey(userId), id);
    return id;
  }, [activeTab, userId]);

  const chat = useConversationChat({
    conversationId: convId,
    onEnsureConversation: ensureConversation,
    pageSize: PAGE_SIZE,
  });

  const {
    messages,
    hasMore: hasMoreHistory,
    totalMessages,
    loadingHistory,
    isGenerating: sending,
    error,
    loadInitial,
    loadEarlier,
    sendMessage: enqueueMessage,
    retryTurn,
    regenerateTurn,
    stopGeneration,
    resetMessages,
  } = chat;

  // Client mount gate for safe React Portal
  useEffect(() => {
    setMounted(true);
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Track whether viewport is mobile/tablet overlay (<1024px)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 1023px)");
    const sync = () => setIsOverlayViewport(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Restore user-scoped draft & active conversation ID on login / user switch
  useEffect(() => {
    if (!userId || restoredForUserRef.current === userId) return;
    restoredForUserRef.current = userId;
    loadedConvIdRef.current = null;
    resetMessages();
    setConvId(null);
    setPrompt("");

    let cancelled = false;
    void Promise.all([
      getLocalMeta(draftMetaKey(userId)),
      getLocalMeta(convMetaKey(userId)),
    ]).then(([savedDraft, savedConvId]) => {
      if (cancelled) return;
      if (savedDraft) setPrompt(savedDraft);
      if (savedConvId) setConvId(savedConvId);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, resetMessages]);

  // Persist unsent draft to IndexedDB (debounced, never stores secrets)
  useEffect(() => {
    if (!userId || restoredForUserRef.current !== userId) return;
    const timer = window.setTimeout(() => {
      void setLocalMeta(draftMetaKey(userId), prompt);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [prompt, userId]);

  // Load latest page of an existing restored conversation once when opened
  useEffect(() => {
    if (!open || minimized || !convId) return;
    if (loadedConvIdRef.current === convId || messages.length > 0) return;
    loadedConvIdRef.current = convId;
    void loadInitial(convId).then((exists) => {
      if (!exists) {
        setConvId(null);
        loadedConvIdRef.current = null;
        if (userId) void setLocalMeta(convMetaKey(userId), "");
      }
    });
  }, [open, minimized, convId, messages.length, loadInitial, userId]);

  const handleLoadEarlier = useCallback(async () => {
    const el = scrollContainerRef.current;
    const prevHeight = el?.scrollHeight ?? 0;
    const prevTop = el?.scrollTop ?? 0;
    await loadEarlier();
    requestAnimationFrame(() => {
      const nextEl = scrollContainerRef.current;
      if (nextEl) {
        nextEl.scrollTop = nextEl.scrollHeight - prevHeight + prevTop;
      }
    });
  }, [loadEarlier]);

  // VisualViewport tracking keeps mobile chat composer strictly above soft keyboard
  useEffect(() => {
    if (!open || minimized || !isOverlayViewport) return;
    const vv = window.visualViewport;
    const panelEl = panelRef.current;
    if (!vv || !panelEl) return;

    const applyViewport = () => {
      panelEl.style.setProperty("--copilot-vvh", `${Math.round(vv.height)}px`);
      panelEl.style.setProperty("--copilot-vvt", `${Math.round(vv.offsetTop)}px`);
    };

    applyViewport();
    vv.addEventListener("resize", applyViewport);
    vv.addEventListener("scroll", applyViewport);
    return () => {
      vv.removeEventListener("resize", applyViewport);
      vv.removeEventListener("scroll", applyViewport);
      panelEl.style.removeProperty("--copilot-vvh");
      panelEl.style.removeProperty("--copilot-vvt");
    };
  }, [open, minimized, isOverlayViewport]);

  // Lock background scroll on mobile/tablet overlay (<1024px) while open
  useEffect(() => {
    if (!open || minimized || !isOverlayViewport) return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [open, minimized, isOverlayViewport]);

  // Focus composer on open; restore focus to launcher pill on close
  useEffect(() => {
    const isNowVisible = open && !minimized;
    if (isNowVisible && !wasOpenRef.current) {
      requestAnimationFrame(() => {
        textareaRef.current?.focus({ preventScroll: true });
      });
    } else if (!isNowVisible && wasOpenRef.current) {
      requestAnimationFrame(() => {
        launcherRef.current?.focus({ preventScroll: true });
      });
    }
    wasOpenRef.current = isNowVisible;
  }, [open, minimized]);

  // Alt+A toggles global copilot from any screen
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        if (activeTab === "assistant") return;
        setOpen((prev) => {
          if (!prev || minimized) {
            setMinimized(false);
            return true;
          }
          return false;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [minimized, activeTab]);

  // Escape closes panel when open & not minimized
  useEffect(() => {
    if (!open || minimized) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, minimized]);

  // Auto-resize multiline textarea up to max height (112px)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [prompt, open, minimized]);

  // Smart auto-scroll
  const handleMessagesScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 72;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) setShowJumpToLatest(false);
  }, []);

  useEffect(() => {
    if (!open || minimized) return;
    const grew = messages.length > prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;
    if (grew) {
      if (isNearBottomRef.current) {
        scrollEndRef.current?.scrollIntoView({ behavior: "auto" });
        setShowJumpToLatest(false);
      } else {
        setShowJumpToLatest(true);
      }
    } else if (sending && isNearBottomRef.current) {
      scrollEndRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [messages, sending, open, minimized]);

  const startNewChat = useCallback(() => {
    resetMessages();
    setConvId(null);
    loadedConvIdRef.current = null;
    setShowJumpToLatest(false);
    if (userId) void setLocalMeta(convMetaKey(userId), "");
    requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
  }, [resetMessages, userId]);

  const submitPrompt = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      isNearBottomRef.current = true;
      setShowJumpToLatest(false);
      const accepted = enqueueMessage(clean, { active_module: activeTab, currency });
      if (accepted) {
        setPrompt("");
        if (userId) void setLocalMeta(draftMetaKey(userId), "");
        if (textareaRef.current) textareaRef.current.style.height = "auto";
      }
    },
    [enqueueMessage, activeTab, currency, userId],
  );

  // Listen to custom open event from Quick Actions / Command Palette
  useEffect(() => {
    const onOpenEvent = (ev: Event) => {
      const custom = ev as CustomEvent<{ prompt?: string }>;
      setOpen(true);
      setMinimized(false);
      const incoming = custom.detail?.prompt?.trim();
      if (incoming) {
        submitPrompt(incoming);
      }
    };
    window.addEventListener("meridian:open-copilot", onOpenEvent);
    return () => window.removeEventListener("meridian:open-copilot", onOpenEvent);
  }, [submitPrompt]);

  const handleComposerKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submitPrompt(prompt);
    }
  };

  if (!mounted || activeTab === "assistant") return null;

  const moduleLabel = MODULE_LABELS[activeTab] ?? activeTab;
  const suggestions = CONTEXT_PROMPTS[activeTab] ?? CONTEXT_PROMPTS.overview!;
  const showLauncher = !open || minimized;
  const hasDraftOrMessages = messages.length > 0 || prompt.trim().length > 0;
  const badgeCount = messages.length;

  const failedUserReqIds = new Set(
    messages.filter((m) => m.role === "user" && m.status === "failed").map((m) => m.requestId),
  );

  const renderMessageBubble = (m: ChatMessageItem) => {
    const isUser = m.role === "user";
    if (!isUser && m.status === "failed" && failedUserReqIds.has(m.requestId)) {
      return null;
    }
    return (
      <div
        key={m.localKey}
        data-testid={isUser ? "chat-msg-user" : "chat-msg-assistant"}
        data-status={m.status}
        className={`flex min-w-0 flex-col gap-1 ${isUser ? "items-end" : "items-start"}`}
      >
        <div
          className="max-w-[90%] min-w-0 rounded-xl px-3 py-2 text-[13px] leading-relaxed sm:max-w-[86%] sm:px-3.5 sm:py-2.5"
          style={{
            backgroundColor: isUser ? "var(--accent)" : "var(--surface-subtle)",
            color: isUser ? "var(--accent-fg)" : "var(--text)",
            border: isUser ? "1px solid transparent" : "1px solid var(--border)",
          }}
        >
          {isUser ? (
            <p className="copilot-message-content whitespace-pre-wrap">{m.content}</p>
          ) : m.content ? (
            <div className="min-w-0">
              <MarkdownMessage content={m.content} isStreaming={m.status === "streaming"} />
              {m.status === "streaming" && (
                <span
                  aria-hidden="true"
                  className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse align-middle rounded-sm"
                  style={{ backgroundColor: "var(--accent)" }}
                />
              )}
            </div>
          ) : m.status === "queued" || m.status === "thinking" ? (
            <span
              className="inline-flex items-center gap-2 text-xs"
              style={{ color: "var(--text-muted)" }}
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" style={{ color: "var(--accent)" }} />
              <span>{m.stageLabel ?? "Thinking…"}</span>
            </span>
          ) : m.status === "cancelled" ? (
            <span className="text-xs italic" style={{ color: "var(--text-muted)" }}>
              Generation stopped.
            </span>
          ) : m.status === "failed" ? (
            <span className="inline-flex items-start gap-1.5 text-xs" style={{ color: "var(--neg-text)" }}>
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{m.error ?? "Failed to generate response."}</span>
            </span>
          ) : null}
        </div>

        {/* Subtle lifecycle metadata */}
        {isUser && m.status === "sending" && (
          <span className="px-1 text-[10px]" style={{ color: "var(--text-muted)" }}>
            Sending…
          </span>
        )}
        {isUser && m.status === "retrying" && (
          <span className="px-1 text-[10px]" style={{ color: "var(--text-muted)" }}>
            Retrying…
          </span>
        )}
        {isUser && m.status === "failed" && (
          <div className="flex items-center gap-2 px-1">
            <span className="text-[10px]" style={{ color: "var(--neg-text)" }}>
              Failed to send
            </span>
            <button
              type="button"
              onClick={() => retryTurn(m.requestId, { active_module: activeTab, currency })}
              className="inline-flex items-center gap-1 text-[10px] font-semibold underline cursor-pointer"
              style={{ color: "var(--accent)" }}
            >
              <RotateCcw className="h-2.5 w-2.5" />
              Retry
            </button>
          </div>
        )}
        {!isUser && m.status === "completed" && m.content && (
          <div className="flex items-center gap-2.5 px-1">
            <button
              type="button"
              onClick={() => {
                if (typeof navigator !== "undefined" && navigator.clipboard) {
                  void navigator.clipboard.writeText(m.content).then(() => {
                    setCopiedId(m.localKey);
                    window.setTimeout(() => setCopiedId(null), 1500);
                  });
                }
              }}
              aria-label="Copy response"
              className="inline-flex items-center gap-1 text-[10px] hover:opacity-80 cursor-pointer"
              style={{ color: "var(--text-muted)" }}
            >
              {copiedId === m.localKey ? (
                <>
                  <Check className="h-2.5 w-2.5" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-2.5 w-2.5" />
                  Copy
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => regenerateTurn(m.requestId, { active_module: activeTab, currency })}
              aria-label="Regenerate response"
              className="inline-flex items-center gap-1 text-[10px] hover:opacity-80 cursor-pointer"
              style={{ color: "var(--text-muted)" }}
            >
              <RotateCcw className="h-2.5 w-2.5" />
              Regenerate
            </button>
          </div>
        )}
        {!isUser && m.status === "cancelled" && m.content && (
          <span className="px-1 text-[10px]" style={{ color: "var(--text-muted)" }}>
            Stopped
          </span>
        )}
        {!isUser && m.status === "failed" && (
          <button
            type="button"
            onClick={() => retryTurn(m.requestId, { active_module: activeTab, currency })}
            className="inline-flex items-center gap-1 px-1 text-[10px] font-semibold underline cursor-pointer"
            style={{ color: "var(--accent)" }}
          >
            <RotateCcw className="h-2.5 w-2.5" />
            Retry
          </button>
        )}
      </div>
    );
  };

  const ui = (
    <>
      {/* Global Responsive Ask AI Pill */}
      {showLauncher && (
        <button
          ref={launcherRef}
          type="button"
          data-testid="global-ai-pill"
          onClick={() => {
            setOpen(true);
            setMinimized(false);
          }}
          aria-label={
            minimized && hasDraftOrMessages
              ? `Resume Ask AI Copilot (${badgeCount} messages)`
              : "Ask AI — Open Meridian Copilot"
          }
          title="Ask AI (Alt+A)"
          className={[
            "fixed z-40 inline-flex items-center justify-center gap-2 rounded-full border text-xs font-semibold transition-colors cursor-pointer select-none",
            "right-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] h-11 min-h-[44px] w-11 min-w-[44px] p-0",
            "sm:right-4 sm:w-auto sm:px-3.5",
            "lg:bottom-5 lg:right-5 lg:h-11 lg:px-4",
          ].join(" ")}
          style={{
            backgroundColor: "var(--nav-bg)",
            borderColor: "var(--nav-border)",
            color: "var(--nav-text)",
            boxShadow: "0 6px 20px rgba(11, 31, 58, 0.22)",
          }}
        >
          <MessageSquare
            className="h-4 w-4 shrink-0"
            strokeWidth={1.75}
            style={{ color: "var(--nav-active-indicator)" }}
          />
          <span className="hidden whitespace-nowrap sm:inline">
            {minimized && hasDraftOrMessages ? "Ask AI · Resume" : "Ask AI"}
          </span>
          {minimized && badgeCount > 0 && (
            <span
              className="absolute -right-1 -top-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 num-tabular text-[10px] font-semibold sm:static sm:ml-0.5"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
            >
              {badgeCount > 99 ? "99+" : badgeCount}
            </span>
          )}
        </button>
      )}

      {/* Tablet Backdrop (768px–1023px) */}
      {open && !minimized && (
        <div
          className="fixed inset-0 z-[55] hidden md:block lg:hidden"
          style={{ backgroundColor: "var(--backdrop)" }}
          onClick={() => setOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Responsive Assistant Chat Window */}
      {open && !minimized && (
        <section
          ref={panelRef}
          role="dialog"
          data-testid="global-ai-panel"
          aria-modal={isOverlayViewport}
          aria-label="Ask AI — Meridian Copilot"
          className={[
            "fixed inset-x-0 top-0 z-[60] flex w-full flex-col overflow-hidden",
            "pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]",
            "md:left-auto md:right-0 md:border-l md:shadow-2xl",
            expanded
              ? "copilot-panel-expanded lg:bottom-5 lg:right-5 lg:z-50 lg:rounded-2xl lg:border lg:pt-0 lg:pb-0"
              : "copilot-panel lg:bottom-5 lg:right-5 lg:z-50 lg:rounded-2xl lg:border lg:pt-0 lg:pb-0",
          ].join(" ")}
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border-strong)",
            boxShadow: "0 16px 40px rgba(15, 23, 42, 0.18)",
          }}
        >
          {/* 1. Fixed Header */}
          <header
            className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-3 sm:px-4"
            style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <MessageSquare
                className="h-4 w-4 shrink-0"
                strokeWidth={1.75}
                style={{ color: "var(--accent)" }}
              />
              <h2 className="truncate text-sm font-semibold" style={{ color: "var(--text)" }}>
                Ask AI
              </h2>
              <span
                data-testid="global-ai-context"
                className="truncate rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "var(--border)",
                  color: "var(--text-secondary)",
                }}
              >
                {moduleLabel}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              {messages.length > 0 && (
                <button
                  type="button"
                  aria-label="New conversation"
                  title="New chat"
                  onClick={startNewChat}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-md transition-colors hover:opacity-80 sm:h-8 sm:w-8 cursor-pointer"
                  style={{ color: "var(--text-muted)" }}
                >
                  <SquarePen className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              )}
              <button
                type="button"
                aria-label="Open full-page Copilot"
                title="Open full page"
                onClick={() => {
                  setOpen(false);
                  onExpandFullPage();
                }}
                className="inline-flex h-10 w-10 items-center justify-center rounded-md transition-colors hover:opacity-80 sm:h-8 sm:w-8 cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                aria-label={expanded ? "Restore Copilot size" : "Expand Copilot"}
                title={expanded ? "Restore size" : "Expand"}
                onClick={() => setExpanded((v) => !v)}
                className="hidden h-8 w-8 items-center justify-center rounded-md transition-colors hover:opacity-80 cursor-pointer lg:inline-flex"
                style={{ color: "var(--text-muted)" }}
              >
                {expanded ? (
                  <Minimize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
              </button>
              <button
                type="button"
                aria-label="Minimize Copilot"
                title="Minimize"
                onClick={() => setMinimized(true)}
                className="hidden h-8 w-8 items-center justify-center rounded-md transition-colors hover:opacity-80 cursor-pointer sm:inline-flex"
                style={{ color: "var(--text-muted)" }}
              >
                <Minus className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                aria-label="Close Copilot"
                title="Close (Esc)"
                onClick={() => setOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-md transition-colors hover:opacity-80 sm:h-8 sm:w-8 cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </header>

          {/* Offline / Reconnecting status strip */}
          {!isOnline && (
            <div
              role="status"
              data-testid="global-ai-offline"
              className="flex shrink-0 items-center gap-2 border-b px-3.5 py-2 text-xs font-medium"
              style={{
                backgroundColor: "var(--warn-bg)",
                borderColor: "var(--warn-bar)",
                color: "var(--warn-text)",
              }}
            >
              <WifiOff className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Offline — waiting to reconnect. Your draft is saved.</span>
            </div>
          )}

          {/* 2. Independently Scrollable Conversation Area */}
          <div className="relative flex-1 min-h-0">
            <div
              ref={scrollContainerRef}
              onScroll={handleMessagesScroll}
              className="h-full overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-3.5 sm:px-4"
            >
              {loadingHistory && messages.length === 0 ? (
                <div
                  className="flex h-full items-center justify-center gap-2 text-xs"
                  style={{ color: "var(--text-muted)" }}
                >
                  <Loader2 className="h-4 w-4 animate-spin" style={{ color: "var(--accent)" }} />
                  <span>Loading conversation…</span>
                </div>
              ) : messages.length === 0 ? (
                <div className="flex h-full flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                      Ask about your{" "}
                      <strong style={{ color: "var(--text)" }}>{moduleLabel}</strong> data, cash
                      flow, or verified ledger entries.
                    </p>
                    <div className="flex flex-col gap-1.5">
                      {suggestions.slice(0, 3).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => submitPrompt(s)}
                          className="min-h-[40px] rounded-lg border px-3 py-2 text-left text-xs transition-colors cursor-pointer"
                          style={{
                            backgroundColor: "var(--surface-subtle)",
                            borderColor: "var(--border)",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                    Uses your configured BYOK provider. Financial figures come from verified ledger
                    tools.
                  </p>
                </div>
              ) : (
                <div className="space-y-3" aria-live="polite">
                  {hasMoreHistory && (
                    <div className="flex justify-center pb-1">
                      <button
                        type="button"
                        disabled={loadingHistory}
                        onClick={() => void handleLoadEarlier()}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-60"
                        style={{
                          backgroundColor: "var(--surface-subtle)",
                          borderColor: "var(--border)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        {loadingHistory ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <ChevronUp className="h-3 w-3" />
                        )}
                        Load earlier messages
                        {totalMessages > messages.length
                          ? ` (${totalMessages - messages.length})`
                          : ""}
                      </button>
                    </div>
                  )}

                  {messages.map(renderMessageBubble)}

                  {error && messages.every((m) => m.status !== "failed") && (
                    <div
                      role="alert"
                      className="flex items-start gap-1.5 rounded-lg border p-3 text-xs"
                      style={{
                        backgroundColor: "var(--neg-bg)",
                        borderColor: "var(--neg-bar)",
                        color: "var(--neg-text)",
                      }}
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span className="copilot-message-content">{error}</span>
                    </div>
                  )}

                  <div ref={scrollEndRef} />
                </div>
              )}
            </div>

            {showJumpToLatest && messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  isNearBottomRef.current = true;
                  setShowJumpToLatest(false);
                  scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
                }}
                aria-label="Scroll to latest message"
                className="absolute bottom-2 right-3 inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium shadow-sm cursor-pointer"
                style={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text)",
                }}
              >
                <ArrowDown className="h-3 w-3" strokeWidth={1.75} />
                Latest
              </button>
            )}
          </div>

          {/* 3. Bottom-Anchored Multiline Composer (never disabled during generation so consecutive sends queue instantly) */}
          <div
            className="shrink-0 border-t px-3 pb-2.5 pt-2 sm:px-3.5 sm:pb-3 sm:pt-2.5"
            style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}
          >
            <div
              className="flex items-end gap-2 rounded-xl border px-3 py-1.5 sm:py-2"
              style={{
                backgroundColor: "var(--surface-subtle)",
                borderColor: "var(--border-strong)",
              }}
            >
              <textarea
                ref={textareaRef}
                rows={1}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder={`Ask about ${moduleLabel.toLowerCase()}…`}
                aria-label="Message Meridian Copilot"
                className="max-h-28 flex-1 min-w-0 resize-none bg-transparent py-1 text-sm leading-snug outline-none placeholder:text-[var(--text-muted)] placeholder:opacity-100"
                style={{ color: "var(--text)" }}
              />
              {sending && !prompt.trim() ? (
                <button
                  type="button"
                  onClick={stopGeneration}
                  aria-label="Stop generation"
                  title="Stop generation"
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-opacity hover:opacity-90 sm:h-8 sm:w-8 cursor-pointer"
                  style={{
                    backgroundColor: "var(--text)",
                    color: "var(--surface)",
                  }}
                >
                  <Square className="h-3 w-3 fill-current" />
                </button>
              ) : (
                <div className="flex shrink-0 items-center gap-1">
                  {sending && (
                    <button
                      type="button"
                      onClick={stopGeneration}
                      aria-label="Stop generation"
                      title="Stop generation"
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-opacity hover:opacity-90 sm:h-8 sm:w-8 cursor-pointer"
                      style={{
                        backgroundColor: "var(--text)",
                        color: "var(--surface)",
                      }}
                    >
                      <Square className="h-3 w-3 fill-current" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => submitPrompt(prompt)}
                    disabled={!prompt.trim()}
                    aria-label="Send message"
                    title="Send message"
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-opacity disabled:opacity-40 sm:h-8 sm:w-8 cursor-pointer disabled:cursor-not-allowed"
                    style={{
                      backgroundColor: "var(--accent)",
                      color: "var(--accent-fg)",
                    }}
                  >
                    <ArrowUp className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                </div>
              )}
            </div>
            <p
              className="mt-1.5 hidden text-[10px] sm:block"
              style={{ color: "var(--text-muted)" }}
            >
              Enter to send · Shift+Enter for new line · Alt+A to toggle
            </p>
          </div>
        </section>
      )}
    </>
  );

  return createPortal(ui, document.body);
});
