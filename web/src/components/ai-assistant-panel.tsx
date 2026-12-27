"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Brain,
  Check,
  CheckCircle2,
  Layers,
  Loader2,
  MessageSquare,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  apiClient,
  ApiError,
  type AgentMessageResponse,
  type AgentSpecResponse,
  type AutomationApprovalResponse,
  type ConversationResponse,
  type MemoryResponse,
} from "@/lib/api-client";
import { getAccessToken } from "@/lib/auth";
import { API_BASE_URL } from "@/lib/env";
import { useBulkSelection } from "@/lib/use-bulk-selection";
import { BulkActionToolbar, BulkConfirmModal, SelectionToggleButton } from "./ui/bulk-action-bar";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  FormField,
  Input,
  Panel,
  Select,
} from "./ui/primitives";
import { useToast } from "./ui/toast";

const SUGGESTED_PROMPTS = [
  "Summarize my net worth and account balances",
  "Review my upcoming bills and credit card due dates",
  "Analyze my spending this month vs my budgets",
];

interface TimelineStep {
  key: string;
  label: string;
  status: "active" | "done" | "error";
}

export function AIAssistantPanel({
  initialPrompt,
  onInitialPromptConsumed,
}: {
  initialPrompt?: string | null;
  onInitialPromptConsumed?: () => void;
}) {
  const toast = useToast();

  const [subTab, setSubTab] = useState<"chat" | "memory" | "agents">("chat");
  const [agents, setAgents] = useState<AgentSpecResponse[]>([]);
  const [conversations, setConversations] = useState<ConversationResponse[]>([]);
  const [approvals, setApprovals] = useState<AutomationApprovalResponse[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AgentMessageResponse[]>([]);
  const [memories, setMemories] = useState<MemoryResponse[]>([]);
  const [prompt, setPrompt] = useState("");
  const [lastPrompt, setLastPrompt] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [timeline, setTimeline] = useState<TimelineStep[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [confirmApproval, setConfirmApproval] = useState<AutomationApprovalResponse | null>(null);
  const [deciding, setDeciding] = useState(false);

  const [memKey, setMemKey] = useState("");
  const [memContent, setMemContent] = useState("");
  const [memCategory, setMemCategory] = useState("preference");
  const [convBulkOpen, setConvBulkOpen] = useState(false);
  const convSel = useBulkSelection(conversations.map((c) => c.id));
  const consumedPromptRef = useRef<string | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const MAX_UI_MESSAGES = 100;

  // Abort any in-flight SSE stream on unmount or conversation change
  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
    };
  }, [activeConvId]);

  const loadBase = useCallback(async () => {
    setError(null);
    try {
      const [agentRes, convRes, memRes, apprRes] = await Promise.all([
        apiClient.listAgents(),
        apiClient.listConversations(),
        apiClient.listMemories(),
        apiClient.listAutomationApprovals().catch(() => ({ data: [] as AutomationApprovalResponse[] })),
      ]);
      setAgents(agentRes.data);
      setConversations(convRes.data);
      setMemories(memRes.data);
      setApprovals(apprRes.data.filter((a) => a.status === "pending"));
      if (!activeConvId && convRes.data[0]) {
        setActiveConvId(convRes.data[0].id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load AI Copilot.");
    }
  }, [activeConvId]);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    apiClient
      .getConversation(activeConvId)
      .then((res) => setMessages(res.data.messages.slice(-MAX_UI_MESSAGES)))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load messages."));
  }, [activeConvId]);

  function upsertStep(key: string, label: string, status: TimelineStep["status"]) {
    setTimeline((prev) => {
      const updated = prev.map((s) =>
        s.status === "active" && s.key !== key ? { ...s, status: "done" as const } : s,
      );
      const idx = updated.findIndex((s) => s.key === key);
      if (idx >= 0) {
        updated[idx] = { key, label, status };
        return updated;
      }
      return [...updated, { key, label, status }];
    });
  }

  const sendPrompt = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      streamAbortRef.current?.abort();
      const controller = new AbortController();
      streamAbortRef.current = controller;
      setSending(true);
      setLastPrompt(clean);
      setError(null);
      setTimeline([{ key: "connect", label: "Connecting to orchestrator", status: "active" }]);

      try {
        let convId = activeConvId;
        if (!convId) {
          const created = await apiClient.createConversation(clean.slice(0, 60));
          convId = created.data.id;
          setConversations((prev) => [created.data, ...prev]);
          setActiveConvId(convId);
        }

        setPrompt("");
        const token = getAccessToken();
        let gotMessageEvent = false;
        let streamedOk = false;

        if (token) {
          const response = await fetch(
            `${API_BASE_URL}/api/v1/agents/conversations/${convId}/messages/stream`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
                Accept: "text/event-stream",
              },
              body: JSON.stringify({ content: clean }),
              signal: controller.signal,
            },
          );

          if (response.ok && response.body) {
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";

            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const chunks = buffer.split("\n\n");
              buffer = chunks.pop() ?? "";

              for (const chunk of chunks) {
                const lines = chunk.split("\n");
                let evName = "message";
                let dataRaw = "";
                for (const line of lines) {
                  if (line.startsWith("event:")) evName = line.slice(6).trim();
                  if (line.startsWith("data:")) dataRaw += line.slice(5).trim();
                }
                if (!dataRaw) continue;
                const parsed = JSON.parse(dataRaw) as Record<string, unknown>;

                if (evName === "error") {
                  const errMsg = String(parsed.message ?? "Agent execution failed.");
                  upsertStep("error", errMsg, "error");
                  throw new Error(errMsg);
                }
                if (evName === "stage") {
                  const node = String(parsed.node ?? "");
                  if (node === "load_context") {
                    upsertStep("load_context", "Loading your financial context", "active");
                  } else if (node === "route_and_plan") {
                    upsertStep("route_and_plan", "Planning", "active");
                  } else if (node === "execute_agent") {
                    const ag = String(parsed.agent ?? "specialist").replaceAll("_", " ");
                    upsertStep("execute_agent", `Running ${ag}`, "active");
                  }
                } else if (evName === "tool_call") {
                  const tool = String(parsed.tool_name ?? "tool").replaceAll("_", " ");
                  const st = String(parsed.status ?? "ok");
                  upsertStep(
                    `tool_${tool}_${Date.now()}`,
                    `Tool: ${tool} (${st})`,
                    st === "error" ? "error" : "done",
                  );
                } else if (evName === "message") {
                  upsertStep("verify", "Verifying result", "done");
                  const assistantMsg = parsed as unknown as AgentMessageResponse;
                  if (assistantMsg && assistantMsg.id) {
                    setMessages((prev) => [...prev, assistantMsg]);
                    gotMessageEvent = true;
                  }
                } else if (evName === "done") {
                  setTimeline((prev) => prev.map((s) => ({ ...s, status: s.status === "error" ? "error" : "done" })));
                  streamedOk = true;
                }
              }
            }

            if (streamedOk && !gotMessageEvent) {
              const refreshed = await apiClient.getConversation(convId);
              setMessages(refreshed.data.messages.slice(-MAX_UI_MESSAGES));
            } else if (gotMessageEvent) {
              // Ensure user message is also present
              const refreshed = await apiClient.getConversation(convId);
              setMessages(refreshed.data.messages.slice(-MAX_UI_MESSAGES));
            }
          }
        }

        if (!streamedOk && !controller.signal.aborted) {
          upsertStep("fallback", "Generating response", "active");
          const turn = await apiClient.sendAgentMessage(convId, clean);
          setMessages((prev) =>
            [...prev, turn.data.user_message, turn.data.assistant_message].slice(-MAX_UI_MESSAGES),
          );
          upsertStep("fallback", "Completed", "done");
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setError(err instanceof Error ? err.message : "Agent execution failed.");
      } finally {
        if (streamAbortRef.current === controller) {
          streamAbortRef.current = null;
          setSending(false);
        }
      }
    },
    [activeConvId],
  );

  useEffect(() => {
    if (initialPrompt && initialPrompt !== consumedPromptRef.current) {
      consumedPromptRef.current = initialPrompt;
      onInitialPromptConsumed?.();
      void sendPrompt(initialPrompt);
    }
  }, [initialPrompt, onInitialPromptConsumed, sendPrompt]);

  async function handleNewChat() {
    setError(null);
    setTimeline([]);
    try {
      const res = await apiClient.createConversation(
        `Consultation ${new Date().toLocaleDateString("en-IN")}`,
      );
      setConversations((prev) => [res.data, ...prev]);
      setActiveConvId(res.data.id);
      setMessages([]);
      setSubTab("chat");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create conversation.");
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await sendPrompt(prompt);
  }

  async function handleDecision(approval: AutomationApprovalResponse, decision: "approved" | "rejected") {
    setDeciding(true);
    try {
      await apiClient.decideApproval(approval.id, decision);
      toast.push({
        tone: decision === "approved" ? "success" : "info",
        message: `Action ${decision}.`,
      });
      setConfirmApproval(null);
      await loadBase();
    } catch (err) {
      toast.push({
        tone: "error",
        message: err instanceof ApiError ? err.message : "Failed to process approval.",
      });
    } finally {
      setDeciding(false);
    }
  }

  async function handleSaveMemory(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.saveMemory({ category: memCategory, key: memKey, content: memContent });
      setMemKey("");
      setMemContent("");
      setMemories((await apiClient.listMemories()).data);
      toast.push({ tone: "success", message: "Memory saved." });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save memory.");
    }
  }

  async function handleDeleteMemory(id: string) {
    try {
      await apiClient.deleteMemory(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to delete memory.");
    }
  }

  return (
    <div className="space-y-5">
      {/* Pending Approvals Strip */}
      {approvals.length > 0 && (
        <Panel
          title={`Pending Approvals (${approvals.length})`}
          subtitle="Review actions proposed by automations or agents before they execute"
          noPadding
        >
          <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
            {approvals.map((a) => (
              <li
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm"
                style={{ borderColor: "var(--border)" }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--warn-text)" }} />
                    <p className="truncate font-medium" style={{ color: "var(--text)" }}>
                      {a.description}
                    </p>
                  </div>
                  <p className="mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                    {a.action_type.replaceAll("_", " ")}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => void handleDecision(a, "rejected")}>
                    Reject
                  </Button>
                  <Button size="sm" onClick={() => setConfirmApproval(a)}>
                    Approve
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {error && (
        <ErrorBanner
          message={error}
          onRetry={lastPrompt ? () => void sendPrompt(lastPrompt) : undefined}
        />
      )}

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex rounded-lg border p-0.5"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          role="tablist"
        >
          {(
            [
              { id: "chat", label: "Copilot", icon: <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.75} /> },
              { id: "memory", label: `Memory (${memories.length})`, icon: <Brain className="h-3.5 w-3.5" strokeWidth={1.75} /> },
              { id: "agents", label: `Specialists (${agents.length})`, icon: <Layers className="h-3.5 w-3.5" strokeWidth={1.75} /> },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={subTab === t.id}
              onClick={() => setSubTab(t.id)}
              className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer"
              style={{
                backgroundColor: subTab === t.id ? "var(--accent)" : "transparent",
                color: subTab === t.id ? "var(--accent-fg)" : "var(--text-secondary)",
              }}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        <Button
          size="sm"
          variant="secondary"
          onClick={() => void handleNewChat()}
          icon={<Plus className="h-3.5 w-3.5" />}
        >
          New conversation
        </Button>
      </div>

      {/* Chat Workspace */}
      {subTab === "chat" && (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <Panel
              title="Conversations"
              subtitle="Synced across web & mobile"
              noPadding
              action={
                <SelectionToggleButton
                  active={convSel.selectionMode}
                  onToggle={convSel.toggleMode}
                  disabled={conversations.length === 0}
                />
              }
            >
              {conversations.length === 0 ? (
                <p className="p-5 text-xs" style={{ color: "var(--text-muted)" }}>
                  Start a conversation to review your finances.
                </p>
              ) : (
                <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
                  {conversations.map((c) => {
                    const active = c.id === activeConvId;
                    return (
                      <li key={c.id} className="flex items-center gap-2 px-3">
                        {convSel.selectionMode && (
                          <input
                            type="checkbox"
                            checked={convSel.selectedIds.has(c.id)}
                            onChange={() => convSel.toggle(c.id)}
                            aria-label={`Select ${c.title}`}
                            className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => setActiveConvId(c.id)}
                          className="flex min-w-0 flex-1 items-center justify-between gap-2 px-2 py-3 text-left text-sm cursor-pointer"
                          style={{
                            backgroundColor: active ? "var(--accent-soft)" : "transparent",
                            color: active ? "var(--accent)" : "var(--text)",
                            fontWeight: active ? 600 : 400,
                          }}
                        >
                          <span className="truncate">{c.title}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </div>

          <div className="lg:col-span-8">
            <Panel
              title="Financial Copilot"
              subtitle="Streaming multi-agent analysis backed by your real ledger"
              noPadding
            >
              <div className="max-h-[520px] min-h-[340px] space-y-4 overflow-y-auto overscroll-contain p-5">
                {messages.length === 0 ? (
                  <div className="space-y-4 py-8 text-center">
                    <div
                      className="mx-auto flex h-10 w-10 items-center justify-center rounded-full"
                      style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
                    >
                      <MessageSquare className="h-4 w-4" strokeWidth={1.75} />
                    </div>
                    <div>
                      <p className="text-sm font-medium" style={{ color: "var(--text)" }}>
                        Ask anything about your finances
                      </p>
                      <p className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
                        Add your OpenAI or Google Gemini key under Settings → AI Provider Keys for live reasoning.
                      </p>
                    </div>
                    <div className="flex flex-wrap justify-center gap-2 pt-2">
                      {SUGGESTED_PROMPTS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          disabled={sending}
                          onClick={() => void sendPrompt(p)}
                          className="rounded-lg border px-3 py-1.5 text-xs cursor-pointer"
                          style={{
                            backgroundColor: "var(--surface-subtle)",
                            borderColor: "var(--border)",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((m) => {
                    const isUser = m.role === "user";
                    const meta = (m.metadata_json ?? {}) as Record<string, unknown>;
                    const toolsCount = Number(meta.tools_executed ?? 0);
                    const hasVerifiedTools =
                      !isUser &&
                      (toolsCount > 0 ||
                        (Array.isArray(meta.tool_calls) && meta.tool_calls.length > 0));
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isUser ? "items-end" : "items-start"} gap-1`}
                      >
                        <div
                          className="max-w-[85%] rounded-xl border px-4 py-3 text-sm leading-relaxed"
                          style={{
                            backgroundColor: isUser ? "var(--accent)" : "var(--surface-subtle)",
                            color: isUser ? "var(--accent-fg)" : "var(--text)",
                            borderColor: isUser ? "transparent" : "var(--border)",
                          }}
                        >
                          <p className="whitespace-pre-wrap">{m.content}</p>
                        </div>
                        {!isUser && (
                          <div className="flex items-center gap-1.5 px-1">
                            {hasVerifiedTools ? (
                              <Badge tone="positive">
                                <ShieldCheck className="mr-1 h-3 w-3" />
                                Verified from ledger
                              </Badge>
                            ) : (
                              <Badge>AI analysis — verify before acting</Badge>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}

                {/* Live SSE Execution Timeline */}
                {timeline.length > 0 && (
                  <div
                    className="space-y-1.5 rounded-xl border p-3 text-xs"
                    style={{
                      backgroundColor: "var(--surface-subtle)",
                      borderColor: "var(--border)",
                    }}
                  >
                    {timeline.map((step) => (
                      <div key={step.key} className="flex items-center gap-2">
                        {step.status === "active" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: "var(--accent)" }} />
                        ) : step.status === "done" ? (
                          <CheckCircle2 className="h-3.5 w-3.5" style={{ color: "var(--pos-text)" }} />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5" style={{ color: "var(--neg-text)" }} />
                        )}
                        <span
                          style={{
                            color:
                              step.status === "error"
                                ? "var(--neg-text)"
                                : step.status === "active"
                                  ? "var(--text)"
                                  : "var(--text-secondary)",
                          }}
                        >
                          {step.label}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {error && lastPrompt && !sending && (
                  <div className="flex justify-start">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void sendPrompt(lastPrompt)}
                      icon={<RotateCcw className="h-3.5 w-3.5" />}
                    >
                      Retry last prompt
                    </Button>
                  </div>
                )}
              </div>

              <form
                onSubmit={(e) => void handleSubmit(e)}
                className="flex items-center gap-2 border-t p-4"
                style={{ borderColor: "var(--border)" }}
              >
                <Input
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Ask about balances, budgets, cash flow, or taxes…"
                  aria-label="Message AI Copilot"
                  disabled={sending}
                />
                <Button
                  type="submit"
                  loading={sending}
                  disabled={!prompt.trim()}
                  icon={<Send className="h-3.5 w-3.5" />}
                >
                  Send
                </Button>
              </form>
            </Panel>
          </div>
        </div>
      )}

      {subTab === "memory" && (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <Panel title="Add Memory" subtitle="Preferences used by your financial agents">
              <form onSubmit={(e) => void handleSaveMemory(e)} className="space-y-4">
                <FormField label="Category" htmlFor="mem-cat">
                  <Select id="mem-cat" value={memCategory} onChange={(e) => setMemCategory(e.target.value)}>
                    <option value="preference">Preference</option>
                    <option value="goal">Financial Goal</option>
                    <option value="context">Context</option>
                  </Select>
                </FormField>
                <FormField label="Key" htmlFor="mem-key">
                  <Input id="mem-key" required value={memKey} onChange={(e) => setMemKey(e.target.value)} placeholder="e.g. tax_regime" />
                </FormField>
                <FormField label="Content" htmlFor="mem-content">
                  <Input id="mem-content" required value={memContent} onChange={(e) => setMemContent(e.target.value)} placeholder="e.g. Prefer New Tax Regime" />
                </FormField>
                <Button type="submit" className="w-full" icon={<Check className="h-3.5 w-3.5" />}>
                  Save memory
                </Button>
              </form>
            </Panel>
          </div>
          <div className="lg:col-span-7">
            <Panel title="Saved Preferences" noPadding>
              {memories.length === 0 ? (
                <EmptyState
                  icon={<Brain className="h-4 w-4" />}
                  title="No saved memories"
                  description="Add financial preferences so your copilot tailors every recommendation."
                />
              ) : (
                <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
                  {memories.map((m) => (
                    <li
                      key={m.id}
                      className="flex items-start justify-between gap-3 px-5 py-3.5 text-sm"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-num text-xs font-semibold" style={{ color: "var(--text)" }}>
                            {m.key}
                          </span>
                          <Badge>{m.category}</Badge>
                        </div>
                        <p className="mt-1 text-xs" style={{ color: "var(--text-secondary)" }}>
                          {m.content}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteMemory(m.id)}
                        aria-label={`Delete ${m.key}`}
                        className="rounded-md p-1.5 cursor-pointer"
                        style={{ color: "var(--text-muted)" }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      )}

      {subTab === "agents" && (
        <Panel
          title="Specialized Financial Agents"
          subtitle="Permission-bounded agents coordinated by the central orchestrator"
          noPadding
        >
          <div className="grid divide-y sm:grid-cols-2 sm:divide-y-0" style={{ borderColor: "var(--border)" }}>
            {agents.map((a) => (
              <div key={a.name} className="border-b p-4 sm:odd:border-r" style={{ borderColor: "var(--border)" }}>
                <p className="text-sm font-semibold" style={{ color: "var(--text)" }}>
                  {a.display_name}
                </p>
                <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                  {a.responsibility}
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {a.allowed_tools.slice(0, 4).map((tool) => (
                    <Badge key={tool}>{tool}</Badge>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <ConfirmDialog
        open={confirmApproval !== null}
        title="Approve proposed action?"
        description={
          confirmApproval
            ? `Allow "${confirmApproval.description}" (${confirmApproval.action_type}) to proceed?`
            : ""
        }
        confirmLabel="Approve action"
        loading={deciding}
        onConfirm={() => {
          if (confirmApproval) {
            void handleDecision(confirmApproval, "approved");
          }
        }}
        onCancel={() => setConfirmApproval(null)}
      />
      <BulkActionToolbar
        count={convSel.count}
        allPageSelected={convSel.allPageSelected}
        onTogglePage={convSel.togglePage}
        onClear={convSel.clear}
        actions={[
          {
            id: "delete",
            label: "Delete selected",
            variant: "danger",
            onClick: () => setConvBulkOpen(true),
          },
        ]}
      />
      <BulkConfirmModal
        open={convBulkOpen}
        resourceType="ai_conversations"
        action="delete"
        ids={convSel.idsArray}
        onClose={() => setConvBulkOpen(false)}
        onCompleted={() => {
          convSel.exitMode();
          setActiveConvId(null);
          void loadBase();
        }}
      />
    </div>
  );
}
