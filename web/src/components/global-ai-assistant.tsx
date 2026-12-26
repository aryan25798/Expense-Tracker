"use client";

import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  AlertTriangle,
  ArrowUp,
  ArrowUpRight,
  ChevronUp,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Minus,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import { apiClient, type AgentMessageResponse } from "@/lib/api-client";
import { getAccessToken } from "@/lib/auth";
import { API_BASE_URL } from "@/lib/env";
import type { WorkspaceTab } from "./app-shell";
import { Button } from "./ui/primitives";

const PAGE_SIZE = 20;

const CONTEXT_PROMPTS: Record<string, string[]> = {
  overview: [
    "Summarize my net worth",
    "What needs my attention this week?",
    "Compare income vs expenses this month",
  ],
  transactions: [
    "Explain my top expenses",
    "Find unusual spending patterns",
    "Summarize spending by category",
  ],
  cards: [
    "Analyze my card utilization",
    "When are my next card dues?",
    "Compare balances across cards",
  ],
  investments: [
    "Summarize my portfolio allocation",
    "Review unrealized gains",
    "Which holdings carry the most risk?",
  ],
  budgets: [
    "Which budgets are near limit?",
    "Suggest ways to trim spending",
    "Compare spend pace to last month",
  ],
  bills: [
    "List my upcoming bills and EMIs",
    "Any overdue obligations?",
    "Total cash needed for bills this month",
  ],
  goals: [
    "Am I on track for my goals?",
    "How much should I save monthly?",
    "Prioritize my active savings targets",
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
  system: "System Status",
};

/**
 * Globally mounted context-aware financial copilot launcher + responsive panel.
 * Adapts across mobile (full-screen 100dvh), tablet (slide-over drawer),
 * laptop/desktop (floating panel with expand/restore), and large desktop (>=1440px).
 * Preserves conversation state and unsent drafts across route/tab switches.
 */
export function GlobalAIAssistant({
  activeTab,
  currency,
  onExpandFullPage,
}: {
  activeTab: WorkspaceTab;
  currency: string;
  onExpandFullPage: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [convId, setConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AgentMessageResponse[]>([]);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [prompt, setPrompt] = useState("");
  const [lastPrompt, setLastPrompt] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [statusLabel, setStatusLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const prevMsgCountRef = useRef(0);

  // Alt+A toggles global copilot from any screen
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setOpen((prev) => {
          if (!prev) {
            setMinimized(false);
            return true;
          }
          if (minimized) {
            setMinimized(false);
            return true;
          }
          return false;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [minimized]);

  // Escape closes panel when open & not minimized
  useEffect(() => {
    if (!open || minimized) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, minimized]);

  // Lock viewport scroll on mobile/tablet (<1024px) while overlay is open
  useEffect(() => {
    if (!open || minimized) return;
    const mq = window.matchMedia("(max-width: 1023px)");
    const apply = () => {
      const value = mq.matches ? "hidden" : "";
      document.documentElement.style.overflow = value;
      document.body.style.overflow = value;
    };
    apply();
    mq.addEventListener("change", apply);
    return () => {
      mq.removeEventListener("change", apply);
      document.documentElement.style.overflow = "";
      document.body.style.overflow = "";
    };
  }, [open, minimized]);

  // Auto-resize multiline textarea up to max height (~112px)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [prompt, open, minimized]);

  // Scroll to bottom when new messages arrive or streaming status updates
  useEffect(() => {
    if (!open || minimized) return;
    const grew = messages.length > prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;
    if (grew || sending) {
      scrollEndRef.current?.scrollIntoView({ behavior: grew ? "smooth" : "auto" });
    }
  }, [messages.length, sending, statusLabel, open, minimized]);

  // Cleanup active stream on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
    setStatusLabel(null);
  }, []);

  const sendMessage = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean || sending) return;

      const controller = new AbortController();
      abortRef.current = controller;

      setSending(true);
      setLastPrompt(clean);
      setError(null);
      setStatusLabel("Connecting…");
      setPrompt("");
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }

      try {
        let activeId = convId;
        if (!activeId) {
          const created = await apiClient.createConversation(
            `${MODULE_LABELS[activeTab] ?? "Quick"} chat`,
          );
          if (controller.signal.aborted) return;
          activeId = created.data.id;
          setConvId(activeId);
        }

        const token = getAccessToken();
        const pageContext = { active_module: activeTab, currency };
        let completed = false;

        if (token) {
          const res = await fetch(
            `${API_BASE_URL}/api/v1/agents/conversations/${activeId}/messages/stream`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
                Accept: "text/event-stream",
              },
              body: JSON.stringify({ content: clean, page_context: pageContext }),
              signal: controller.signal,
            },
          );

          if (res.ok && res.body) {
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            while (true) {
              const { value, done } = await reader.read();
              if (done || controller.signal.aborted) break;
              buffer += decoder.decode(value, { stream: true });
              const chunks = buffer.split("\n\n");
              buffer = chunks.pop() ?? "";
              for (const chunk of chunks) {
                let ev = "message";
                let raw = "";
                for (const line of chunk.split("\n")) {
                  if (line.startsWith("event:")) ev = line.slice(6).trim();
                  if (line.startsWith("data:")) raw += line.slice(5).trim();
                }
                if (!raw) continue;
                const parsed = JSON.parse(raw) as Record<string, unknown>;
                if (ev === "error") {
                  throw new Error(String(parsed.message ?? "AI request failed."));
                }
                if (ev === "stage") {
                  setStatusLabel(
                    parsed.agent
                      ? `Running ${String(parsed.agent).replaceAll("_", " ")}…`
                      : "Analyzing context…",
                  );
                } else if (ev === "done") {
                  completed = true;
                }
              }
            }
          }
        }

        if (controller.signal.aborted) return;

        if (completed) {
          const detail = await apiClient.getConversation(activeId);
          setMessages(detail.data.messages);
        } else {
          const turn = await apiClient.sendAgentMessage(activeId, clean, pageContext);
          setMessages((prev) => [...prev, turn.data.user_message, turn.data.assistant_message]);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to reach AI copilot.");
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setSending(false);
          setStatusLabel(null);
        }
      }
    },
    [convId, activeTab, currency, sending],
  );

  const handleComposerKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void sendMessage(prompt);
    }
  };

  // Hide floating trigger when already viewing full-page Copilot tab
  if (activeTab === "assistant") return null;

  const moduleLabel = MODULE_LABELS[activeTab] ?? activeTab;
  const suggestions = CONTEXT_PROMPTS[activeTab] ?? CONTEXT_PROMPTS.overview!;
  const hasHiddenMessages = messages.length > visibleCount;
  const visibleMessages = hasHiddenMessages
    ? messages.slice(messages.length - visibleCount)
    : messages;
  const showLauncher = !open || minimized;
  const hasDraftOrMessages = messages.length > 0 || prompt.trim().length > 0;

  return (
    <>
      {/* Refined Launcher — Desktop (>=1024px) */}
      {showLauncher && (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setMinimized(false);
          }}
          aria-label={minimized && messages.length > 0 ? "Resume Meridian Copilot" : "Open Meridian Copilot"}
          title="Meridian Copilot (Alt+A)"
          className="fixed bottom-5 right-5 z-40 hidden h-10 items-center gap-2 rounded-full border px-3.5 text-xs font-medium transition-colors cursor-pointer lg:inline-flex"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border-strong)",
            color: "var(--text)",
            boxShadow: "0 4px 16px rgba(15, 23, 42, 0.08)",
          }}
        >
          <MessageSquare className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: "var(--accent)" }} />
          <span>{minimized && hasDraftOrMessages ? "Copilot · Resume" : "Copilot"}</span>
          {minimized && messages.length > 0 && (
            <span
              className="ml-0.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 font-mono-num text-[10px] font-semibold"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
            >
              {messages.length}
            </span>
          )}
        </button>
      )}

      {/* Refined Launcher — Mobile / Tablet (<1024px), clear of bottom nav + safe area */}
      {showLauncher && (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setMinimized(false);
          }}
          aria-label={minimized && messages.length > 0 ? "Resume Meridian Copilot" : "Ask Meridian Copilot"}
          className="fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors cursor-pointer lg:hidden"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border-strong)",
            color: "var(--text)",
            boxShadow: "0 4px 16px rgba(15, 23, 42, 0.12)",
          }}
        >
          <MessageSquare className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: "var(--accent)" }} />
          <span>Ask</span>
          {minimized && messages.length > 0 && (
            <span
              className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 font-mono-num text-[10px] font-semibold"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
            >
              {messages.length}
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

      {/* Responsive Assistant Window */}
      {open && !minimized && (
        <section
          role="dialog"
          aria-modal="false"
          aria-label="Meridian Copilot"
          className={[
            // Mobile (<768px): full-screen dynamic viewport height
            "fixed inset-0 z-[60] flex h-[100dvh] w-full flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]",
            // Tablet (768–1023px): right slide-over drawer
            "md:left-auto md:right-0 md:w-full md:max-w-[440px] md:border-l md:shadow-2xl",
            // Desktop (>=1024px) & Large Desktop (>=1440px): deterministic CSS sizing in globals.css
            expanded
              ? "copilot-panel-expanded lg:inset-auto lg:bottom-5 lg:right-5 lg:z-50 lg:rounded-2xl lg:border lg:pb-0"
              : "copilot-panel lg:inset-auto lg:bottom-5 lg:right-5 lg:z-50 lg:rounded-2xl lg:border lg:pb-0",
          ].join(" ")}
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border-strong)",
            boxShadow: "0 16px 40px rgba(15, 23, 42, 0.16)",
          }}
        >
          {/* 1. Compact Header */}
          <header
            className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-4"
            style={{ borderColor: "var(--border)" }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <MessageSquare
                className="h-4 w-4 shrink-0"
                strokeWidth={1.75}
                style={{ color: "var(--accent)" }}
              />
              <h2 className="truncate text-sm font-semibold" style={{ color: "var(--text)" }}>
                Copilot
              </h2>
              <span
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
              <button
                type="button"
                aria-label="Open full-page Copilot"
                title="Open full page"
                onClick={() => {
                  setOpen(false);
                  onExpandFullPage();
                }}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:opacity-80 cursor-pointer"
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
                className="inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:opacity-80 cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                <Minus className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                aria-label="Close Copilot"
                title="Close (Esc)"
                onClick={() => setOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:opacity-80 cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </header>

          {/* 2. Independently Scrollable Conversation Area */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4">
            {messages.length === 0 ? (
              <div className="flex h-full flex-col justify-between gap-4">
                <div className="space-y-3">
                  <p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                    Ask about your <strong style={{ color: "var(--text)" }}>{moduleLabel}</strong> data, cash flow, or ledger entries.
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {suggestions.slice(0, 3).map((s) => (
                      <button
                        key={s}
                        type="button"
                        disabled={sending}
                        onClick={() => void sendMessage(s)}
                        className="rounded-lg border px-3 py-2 text-left text-xs transition-colors cursor-pointer"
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
                  Uses your configured BYOK provider. Financial figures come from verified ledger tools.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {hasHiddenMessages && (
                  <div className="flex justify-center pb-1">
                    <button
                      type="button"
                      onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                      className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-medium cursor-pointer"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        borderColor: "var(--border)",
                        color: "var(--text-secondary)",
                      }}
                    >
                      <ChevronUp className="h-3 w-3" />
                      Load earlier messages ({messages.length - visibleCount})
                    </button>
                  </div>
                )}

                {visibleMessages.map((m) => {
                  const isUser = m.role === "user";
                  return (
                    <div
                      key={m.id}
                      className={`flex ${isUser ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className="max-w-[88%] rounded-xl px-3.5 py-2.5 text-[13px] leading-relaxed break-words"
                        style={{
                          backgroundColor: isUser ? "var(--accent)" : "var(--surface-subtle)",
                          color: isUser ? "var(--accent-fg)" : "var(--text)",
                          border: isUser ? "1px solid transparent" : "1px solid var(--border)",
                        }}
                      >
                        <p className="whitespace-pre-wrap">{m.content}</p>
                      </div>
                    </div>
                  );
                })}

                {sending && (
                  <div className="flex items-center gap-2 pt-1 text-xs" style={{ color: "var(--text-muted)" }}>
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" style={{ color: "var(--accent)" }} />
                    <span>{statusLabel ?? "Thinking…"}</span>
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="space-y-2 rounded-lg border p-3 text-xs"
                    style={{
                      backgroundColor: "var(--neg-bg)",
                      borderColor: "var(--neg-bar)",
                      color: "var(--neg-text)",
                    }}
                  >
                    <p className="flex items-start gap-1.5 font-medium">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{error}</span>
                    </p>
                    {lastPrompt && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void sendMessage(lastPrompt)}
                        icon={<RotateCcw className="h-3 w-3" />}
                      >
                        Retry
                      </Button>
                    )}
                  </div>
                )}

                <div ref={scrollEndRef} />
              </div>
            )}
          </div>

          {/* 3. Bottom-Anchored Multiline Composer */}
          <div
            className="shrink-0 border-t px-3.5 pb-3 pt-2.5"
            style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}
          >
            <div
              className="flex items-end gap-2 rounded-xl border px-3 py-2"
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
                disabled={sending}
                className="max-h-28 flex-1 resize-none bg-transparent text-sm leading-snug outline-none placeholder:text-[var(--text-muted)] placeholder:opacity-100"
                style={{ color: "var(--text)" }}
              />
              {sending ? (
                <button
                  type="button"
                  onClick={stopGeneration}
                  aria-label="Stop generation"
                  title="Stop generation"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-opacity hover:opacity-90 cursor-pointer"
                  style={{
                    backgroundColor: "var(--text)",
                    color: "var(--surface)",
                  }}
                >
                  <Square className="h-3 w-3 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void sendMessage(prompt)}
                  disabled={!prompt.trim()}
                  aria-label="Send message"
                  title="Send message"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-opacity disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                  style={{
                    backgroundColor: "var(--accent)",
                    color: "var(--accent-fg)",
                  }}
                >
                  <ArrowUp className="h-4 w-4" strokeWidth={1.75} />
                </button>
              )}
            </div>
            <p
              className="mt-1.5 hidden text-[10px] sm:block"
              style={{ color: "var(--text-muted)" }}
            >
              Enter to send · Shift+Enter for new line
            </p>
          </div>
        </section>
      )}
    </>
  );
}
