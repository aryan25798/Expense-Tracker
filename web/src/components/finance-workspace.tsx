"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, RefreshCw, Wallet } from "lucide-react";
import {
  apiClient,
  ApiError,
  type AccountResponse,
  type AccountType,
  type AccountsSummaryResponse,
  type TransactionResponse,
  type TransactionType,
  type TrialBalanceResponse,
  type UserResponse,
} from "@/lib/api-client";
import { clearTokens, getRefreshToken } from "@/lib/auth";
import { formatMoney } from "@/lib/format";
import { getLocalMeta, type LocalOutboxRecord } from "@/lib/local-db";
import { appMemoryCache } from "@/lib/memory-cache";
import { PreferencesProvider, usePreferences } from "@/lib/preferences";
import { useRealtimeSync } from "@/lib/realtime";
import { financeRepository } from "@/lib/repository";
import { useBulkSelection } from "@/lib/use-bulk-selection";
import { AccountDrawer } from "./account-drawer";
import { BulkActionToolbar, BulkConfirmModal, SelectionToggleButton } from "./ui/bulk-action-bar";
import { ALL_NAV_ITEMS, AppShell, type WorkspaceTab } from "./app-shell";
import { CommandPalette } from "./command-palette";
import { DashboardView } from "./dashboard-view";
import { GlobalAIAssistant } from "./global-ai-assistant";
import { NotificationCenterDrawer } from "./notification-center-drawer";
import { QuickActionsSheet, type QuickActionId } from "./quick-actions";
import { TransactionDrawer } from "./transaction-drawer";
import { TransactionsView } from "./transactions-view";
import {
  Badge,
  Button,
  Drawer,
  EmptyState,
  ErrorBanner,
  ErrorBoundary,
  Panel,
  SkeletonRows,
} from "./ui/primitives";
import { ToastProvider, useToast } from "./ui/toast";

const LoadingFallback = () => (
  <Panel>
    <SkeletonRows count={5} />
  </Panel>
);

const CreditCardsPanel = dynamic(
  () => import("./phase2-panels").then((m) => m.CreditCardsPanel),
  { loading: LoadingFallback },
);
const SubscriptionsPanel = dynamic(
  () => import("./phase2-panels").then((m) => m.SubscriptionsPanel),
  { loading: LoadingFallback },
);
const BudgetsPanel = dynamic(
  () => import("./phase2-panels").then((m) => m.BudgetsPanel),
  { loading: LoadingFallback },
);
const BillsPanel = dynamic(
  () => import("./phase2-panels").then((m) => m.BillsPanel),
  { loading: LoadingFallback },
);
const InvestmentsPanel = dynamic(
  () => import("./phase3-panels").then((m) => m.InvestmentsPanel),
  { loading: LoadingFallback },
);
const LoansPanel = dynamic(
  () => import("./phase3-panels").then((m) => m.LoansPanel),
  { loading: LoadingFallback },
);
const TaxPanel = dynamic(
  () => import("./phase3-panels").then((m) => m.TaxPanel),
  { loading: LoadingFallback },
);
const InsurancePanel = dynamic(
  () => import("./phase3-panels").then((m) => m.InsurancePanel),
  { loading: LoadingFallback },
);
const GoalsPanel = dynamic(
  () => import("./goals-panel").then((m) => m.GoalsPanel),
  { loading: LoadingFallback },
);
const NetWorthView = dynamic(
  () => import("./net-worth-view").then((m) => m.NetWorthView),
  { loading: LoadingFallback },
);
const SettingsView = dynamic(
  () => import("./settings-view").then((m) => m.SettingsView),
  { loading: LoadingFallback },
);
const AIAssistantPanel = dynamic(
  () => import("./ai-assistant-panel").then((m) => m.AIAssistantPanel),
  { loading: LoadingFallback },
);
const DocumentsPanel = dynamic(
  () => import("./documents-panel").then((m) => m.DocumentsPanel),
  { loading: LoadingFallback },
);
const AutomationMCPPanel = dynamic(
  () => import("./automation-mcp-panel").then((m) => m.AutomationMCPPanel),
  { loading: LoadingFallback },
);
const AnalyticsNotificationsPanel = dynamic(
  () => import("./analytics-notifications-panel").then((m) => m.AnalyticsNotificationsPanel),
  { loading: LoadingFallback },
);
const SystemStatusCard = dynamic(
  () => import("./system-status-card").then((m) => m.SystemStatusCard),
  { loading: LoadingFallback },
);
const TrashView = dynamic(
  () => import("./trash-view").then((m) => m.TrashView),
  { loading: LoadingFallback },
);

const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  asset: "Assets",
  liability: "Liabilities",
  equity: "Equity",
  income: "Income Categories",
  expense: "Expense Categories",
};

interface FinanceWorkspaceProps {
  user: UserResponse;
  onSignedOut: () => void;
}

export function FinanceWorkspace(props: FinanceWorkspaceProps) {
  return (
    <ToastProvider>
      <PreferencesProvider>
        <WorkspaceInner {...props} />
      </PreferencesProvider>
    </ToastProvider>
  );
}

function WorkspaceInner({ user, onSignedOut }: FinanceWorkspaceProps) {
  const { prefs } = usePreferences();
  const toast = useToast();

  const [accountsData, setAccountsData] = useState<AccountsSummaryResponse | null>(null);
  const [trialBalance, setTrialBalance] = useState<TrialBalanceResponse | null>(null);
  const [recentTransactions, setRecentTransactions] = useState<TransactionResponse[]>([]);
  const [loadingCore, setLoadingCore] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dataSource, setDataSource] = useState<"live" | "cache">("live");
  const [cachedAt, setCachedAt] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("overview");
  const [txInitialSearch, setTxInitialSearch] = useState("");
  const [txRefreshToken, setTxRefreshToken] = useState(0);
  const [copilotInitialPrompt, setCopilotInitialPrompt] = useState<string | null>(null);

  const [isOnline, setIsOnline] = useState(true);
  const [outboxCounts, setOutboxCounts] = useState({ pending: 0, failed: 0, conflicts: 0 });
  const [syncingOutbox, setSyncingOutbox] = useState(false);

  // Overlays & quick actions
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickActionsOpen, setQuickActionsOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [outboxDrawerOpen, setOutboxDrawerOpen] = useState(false);
  const [outboxItems, setOutboxItems] = useState<LocalOutboxRecord[]>([]);
  const [accountBulkModalOpen, setAccountBulkModalOpen] = useState(false);
  const accountSelection = useBulkSelection(
    useMemo(() => (accountsData?.accounts ?? []).map((a) => a.id), [accountsData]),
  );

  const handleExpandCopilotFullPage = useCallback(() => {
    setActiveTab("assistant");
  }, []);

  const openOutboxDrawer = useCallback(async () => {
    setOutboxDrawerOpen(true);
    setOutboxItems(await financeRepository.listOutboxItems());
  }, []);
  const [accountDrawerOpen, setAccountDrawerOpen] = useState(false);
  const [txDrawerOpen, setTxDrawerOpen] = useState(false);
  const [txPresetType, setTxPresetType] = useState<TransactionType>("expense");
  const [pendingFocus, setPendingFocus] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoadingCore(true);
    setError(null);
    try {
      const [accRes, tbRes, txRes] = await Promise.all([
        apiClient.listAccounts(),
        apiClient.getTrialBalance(user.base_currency),
        apiClient.listTransactions({ limit: 8 }),
      ]);
      setAccountsData(accRes.data);
      setTrialBalance(tbRes.data);
      setRecentTransactions(txRes.data.items);
      setDataSource("live");
      setCachedAt(null);
      setTxRefreshToken((t) => t + 1);
      void financeRepository.syncAccountsCacheFromServer(accRes.data.accounts);
      void financeRepository.syncTransactionsCacheFromServer(txRes.data.items);
      void financeRepository.getOutboxSummary().then(setOutboxCounts);
    } catch (err) {
      const isNetwork = err instanceof TypeError || (err instanceof ApiError && err.status === 0);
      if (isNetwork) {
        const [cachedAccs, cachedTxs, lastSync] = await Promise.all([
          financeRepository.getCachedAccounts(),
          financeRepository.getCachedTransactions(12),
          getLocalMeta("last_accounts_sync"),
        ]);
        if (cachedAccs.length > 0 || cachedTxs.length > 0) {
          setAccountsData({
            accounts: cachedAccs.map((a) => ({
              id: a.id,
              name: a.name,
              account_type: a.account_type as AccountType,
              subtype: a.subtype,
              currency: a.currency,
              balance: a.balance,
              institution: a.institution ?? null,
              is_active: a.is_active,
              created_at: a.cached_at,
              updated_at: a.cached_at,
            })),
            summaries: [],
          });
          setRecentTransactions(
            cachedTxs.map((t) => ({
              id: t.server_id ?? t.local_id,
              tx_type: t.tx_type as TransactionType,
              amount: t.amount,
              currency: t.currency,
              description: t.description,
              merchant: t.merchant ?? null,
              occurred_at: t.occurred_at,
              status: (t.sync_state === "SYNCED" ? "posted" : "posted") as "posted" | "reversed",
              reversed_by_transaction_id: null,
              journal_entry_id: "",
              created_at: t.occurred_at,
              postings: [],
            })),
          );
          setDataSource("cache");
          setCachedAt(lastSync ? new Date(lastSync).toLocaleString("en-IN") : "earlier");
          void financeRepository.getOutboxSummary().then(setOutboxCounts);
          return;
        }
      }
      setError(err instanceof ApiError ? err.message : "Failed to load financial data.");
    } finally {
      setLoadingCore(false);
    }
  }, [user.base_currency]);

  useEffect(() => {
    void loadAll();
    void apiClient
      .listNotificationsPaged({ limit: 1 })
      .then((res) => setUnreadNotifications(res.data.unread_count))
      .catch(() => undefined);
  }, [loadAll]);

  // Dynamic page-specific browser title
  useEffect(() => {
    const label = ALL_NAV_ITEMS.find((item) => item.id === activeTab)?.label ?? "Dashboard";
    document.title = `${label} — Meridian`;
  }, [activeTab]);

  // Deep-link support (?tab=bills, etc.) for Push Notification clicks
  useEffect(() => {
    if (typeof window === "undefined") return;
    const applyFromUrl = () => {
      const tab = new URLSearchParams(window.location.search).get("tab");
      if (tab) {
        setActiveTab(tab as WorkspaceTab);
      }
    };
    applyFromUrl();
    window.addEventListener("popstate", applyFromUrl);
    return () => window.removeEventListener("popstate", applyFromUrl);
  }, []);

  // Resolve pendingFocus after lazy-loaded module mounts
  useEffect(() => {
    if (!pendingFocus) return;
    let attempts = 0;
    let rafId = 0;
    const tryFocus = () => {
      attempts += 1;
      const form = document.getElementById(pendingFocus);
      if (form) {
        form.scrollIntoView({ behavior: "smooth", block: "center" });
        const firstInput = form.querySelector<HTMLElement>("input, select, textarea");
        firstInput?.focus();
        setPendingFocus(null);
        return;
      }
      if (attempts < 120) {
        rafId = requestAnimationFrame(tryFocus);
      } else {
        setPendingFocus(null);
      }
    };
    rafId = requestAnimationFrame(tryFocus);
    return () => cancelAnimationFrame(rafId);
  }, [pendingFocus, activeTab]);

  // Global keyboard shortcuts
  const handleQuickAction = useCallback((id: QuickActionId) => {
    if (id === "expense") {
      setTxPresetType("expense");
      setTxDrawerOpen(true);
    } else if (id === "income") {
      setTxPresetType("income");
      setTxDrawerOpen(true);
    } else if (id === "transfer") {
      setTxPresetType("transfer");
      setTxDrawerOpen(true);
    } else if (id === "card_payment") {
      setTxPresetType("credit_card_payment");
      setTxDrawerOpen(true);
    } else if (id === "account") {
      setAccountDrawerOpen(true);
    } else if (id === "subscription") {
      setActiveTab("subscriptions");
      setPendingFocus("create-subscription-form");
    } else if (id === "bill") {
      setActiveTab("bills");
      setPendingFocus("create-bill-form");
    } else if (id === "investment") {
      setActiveTab("investments");
      setPendingFocus("create-holding-form");
    } else if (id === "goal") {
      setActiveTab("goals");
      setPendingFocus("create-goal-form");
    } else if (id === "statement") {
      setActiveTab("documents");
      setPendingFocus("upload-statement-form");
    } else if (id === "ask_ai") {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("meridian:open-copilot"));
      } else {
        setActiveTab("assistant");
      }
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      const target = e.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (inField || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "/") {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (e.key.toLowerCase() === "e") {
        e.preventDefault();
        handleQuickAction("expense");
      } else if (e.key.toLowerCase() === "i") {
        e.preventDefault();
        handleQuickAction("income");
      } else if (e.key.toLowerCase() === "t") {
        e.preventDefault();
        handleQuickAction("transfer");
      } else if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleQuickAction]);

  // Network listeners
  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOnline(navigator.onLine);
    const onOnline = () => {
      setIsOnline(true);
      void financeRepository.runWebSyncCycle().then(() => {
        void financeRepository.getOutboxSummary().then(setOutboxCounts);
        void loadAll();
      });
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const onAuthExpired = () => {
      clearTokens();
      appMemoryCache.clear();
      void financeRepository.clearOnLogout().finally(() => onSignedOut());
    };
    window.addEventListener("pfcc:auth-expired", onAuthExpired);
    const onStorage = (e: StorageEvent) => {
      if (e.key === "meridian:account-purged") {
        onAuthExpired();
      }
    };
    window.addEventListener("storage", onStorage);

    // Pause non-essential background work when hidden; refresh if returning after > 60s
    let hiddenAt: number | null = null;
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
      } else if (hiddenAt !== null && Date.now() - hiddenAt > 60_000) {
        hiddenAt = null;
        void loadAll();
      } else {
        hiddenAt = null;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("pfcc:auth-expired", onAuthExpired);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loadAll, onSignedOut]);

  const realtime = useRealtimeSync(true, () => {
    void loadAll();
  });

  async function handleSignOut() {
    const rt = getRefreshToken();
    if (rt) {
      try {
        await apiClient.logout(rt);
      } catch {
        // Proceed with local sign-out
      }
    }
    clearTokens();
    appMemoryCache.clear();
    await financeRepository.clearOnLogout();
    onSignedOut();
  }

  async function handleManualSync() {
    setSyncingOutbox(true);
    try {
      const res = await financeRepository.runWebSyncCycle();
      setOutboxCounts(await financeRepository.getOutboxSummary());
      if (res.confirmed > 0) {
        toast.push({ tone: "success", message: `Synced ${res.confirmed} queued entry(s).` });
      } else if (res.failed > 0 || res.conflicts > 0) {
        toast.push({
          tone: "error",
          message: `Sync finished: ${res.failed} failed, ${res.conflicts} conflicts.`,
        });
      }
      await loadAll();
    } finally {
      setSyncingOutbox(false);
    }
  }

  const accounts: AccountResponse[] = useMemo(() => accountsData?.accounts ?? [], [accountsData]);
  const primarySummary = accountsData?.summaries.find((s) => s.currency === user.base_currency);
  const pendingTotal = outboxCounts.pending;
  const failedTotal = outboxCounts.failed + outboxCounts.conflicts;

  const groupedAccounts = useMemo(() => {
    const order: AccountType[] = ["asset", "liability", "equity", "income", "expense"];
    return order
      .map((type) => ({
        type,
        label: ACCOUNT_TYPE_LABELS[type],
        items: accounts.filter((a) => a.account_type === type),
      }))
      .filter((g) => g.items.length > 0);
  }, [accounts]);

  return (
    <AppShell
      user={user}
      activeTab={activeTab}
      onSelectTab={(tab) => setActiveTab(tab)}
      onOpenPalette={() => setPaletteOpen(true)}
      onOpenQuickActions={() => setQuickActionsOpen(true)}
      onOpenNotifications={() => setNotificationsOpen(true)}
      unreadNotifications={unreadNotifications}
      onSignOut={() => void handleSignOut()}
      realtimeStatus={realtime.status}
      isOnline={isOnline}
      dataSource={dataSource}
      pendingCount={pendingTotal}
      failedCount={failedTotal}
    >
      <div className="space-y-5">
        {dataSource === "cache" && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-2.5 text-xs"
            style={{ backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" }}
          >
            <span className="inline-flex items-center gap-2 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Showing cached data from {cachedAt ?? "earlier"}. Balances may be out of date and are not confirmed.
            </span>
            <Button size="sm" variant="secondary" onClick={() => void loadAll()}>
              Retry
            </Button>
          </div>
        )}

        {(pendingTotal > 0 || failedTotal > 0) && (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-2.5 text-xs"
            style={{
              backgroundColor: failedTotal > 0 ? "var(--neg-bg)" : "var(--warn-bg)",
              color: failedTotal > 0 ? "var(--neg-text)" : "var(--warn-text)",
            }}
          >
            <span>
              Local outbox: {outboxCounts.pending} pending · {outboxCounts.failed} failed ·{" "}
              {outboxCounts.conflicts} conflicts
            </span>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => void openOutboxDrawer()}>
                Review queue
              </Button>
              <Button
                size="sm"
                variant="secondary"
                loading={syncingOutbox}
                onClick={() => void handleManualSync()}
                icon={<RefreshCw className="h-3 w-3" />}
              >
                Sync now
              </Button>
            </div>
          </div>
        )}

        {error && <ErrorBanner message={error} onRetry={() => void loadAll()} />}

        <ErrorBoundary moduleName={activeTab}>
          {activeTab === "overview" && (
            <DashboardView
              currency={user.base_currency}
              accounts={accounts}
              primarySummary={primarySummary}
              trialBalance={trialBalance}
              transactions={recentTransactions}
              loadingCore={loadingCore}
              refreshToken={txRefreshToken}
              onNavigate={setActiveTab}
              onNewAccount={() => setAccountDrawerOpen(true)}
              onNewTransaction={() => handleQuickAction("expense")}
            />
          )}

          {activeTab === "transactions" && (
            <TransactionsView
              accounts={accounts}
              initialSearch={txInitialSearch}
              refreshToken={txRefreshToken}
              onNewTransaction={() => handleQuickAction("expense")}
              onMutated={loadAll}
            />
          )}

          {activeTab === "accounts" && (
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                  Archive multiple accounts safely while preserving full ledger history.
                </p>
                <SelectionToggleButton
                  active={accountSelection.selectionMode}
                  onToggle={accountSelection.toggleMode}
                  disabled={accounts.length === 0}
                />
              </div>
              {groupedAccounts.length === 0 ? (
                <Panel>
                  <EmptyState
                    icon={<Wallet className="h-4 w-4" />}
                    title="No accounts created"
                    description="Add your bank accounts, credit cards, cash wallets, and categories."
                    action={
                      <Button size="sm" onClick={() => setAccountDrawerOpen(true)}>
                        New account
                      </Button>
                    }
                  />
                </Panel>
              ) : (
                groupedAccounts.map((group) => (
                  <Panel
                    key={group.type}
                    title={group.label}
                    subtitle={`${group.items.length} account${group.items.length === 1 ? "" : "s"}`}
                    noPadding
                  >
                    <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
                      {group.items.map((acc) => (
                        <li
                          key={acc.id}
                          className="row-pad flex items-center justify-between gap-3 px-5 text-sm"
                          style={{ borderColor: "var(--border)" }}
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            {accountSelection.selectionMode && (
                              <input
                                type="checkbox"
                                checked={accountSelection.selectedIds.has(acc.id)}
                                onChange={() => accountSelection.toggle(acc.id)}
                                aria-label={`Select ${acc.name}`}
                                className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-medium" style={{ color: "var(--text)" }}>
                                {acc.name}
                              </p>
                              <p className="text-xs capitalize" style={{ color: "var(--text-muted)" }}>
                                {acc.subtype.replace("_", " ")}
                                {acc.institution ? ` · ${acc.institution}` : ""}
                              </p>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="font-mono-num font-semibold" style={{ color: "var(--text)" }}>
                              {acc.account_type === "liability" && Number(acc.balance) < 0
                                ? `${formatMoney(Math.abs(Number(acc.balance)), acc.currency, prefs.number_locale)} credit`
                                : formatMoney(acc.balance, acc.currency, prefs.number_locale)}
                            </span>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                void (async () => {
                                  const nextName = window.prompt("Rename account", acc.name);
                                  if (!nextName || nextName.trim() === acc.name) return;
                                  await apiClient.updateAccount(acc.id, { name: nextName.trim() });
                                  await loadAll();
                                })()
                              }
                            >
                              Rename
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                void (async () => {
                                  if (!window.confirm(`Archive account "${acc.name}"? Ledger history is preserved.`)) return;
                                  await apiClient.updateAccount(acc.id, { is_active: false });
                                  await loadAll();
                                })()
                              }
                            >
                              Archive
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </Panel>
                ))
              )}
              <BulkActionToolbar
                count={accountSelection.count}
                allPageSelected={accountSelection.allPageSelected}
                onTogglePage={accountSelection.togglePage}
                onClear={accountSelection.clear}
                actions={[
                  {
                    id: "archive",
                    label: "Archive selected",
                    variant: "danger",
                    onClick: () => setAccountBulkModalOpen(true),
                  },
                ]}
              />
              <BulkConfirmModal
                open={accountBulkModalOpen}
                resourceType="accounts"
                action="archive"
                ids={accountSelection.idsArray}
                onClose={() => setAccountBulkModalOpen(false)}
                onCompleted={() => {
                  accountSelection.exitMode();
                  void loadAll();
                }}
              />
            </div>
          )}

          {activeTab === "analytics" && (
            <AnalyticsNotificationsPanel currency={user.base_currency} />
          )}
          {activeTab === "cards" && (
            <CreditCardsPanel accounts={accounts} currency={user.base_currency} onChanged={loadAll} />
          )}
          {activeTab === "subscriptions" && (
            <SubscriptionsPanel currency={user.base_currency} />
          )}
          {activeTab === "budgets" && (
            <BudgetsPanel accounts={accounts} currency={user.base_currency} />
          )}
          {activeTab === "bills" && (
            <BillsPanel accounts={accounts} currency={user.base_currency} onChanged={loadAll} />
          )}
          {activeTab === "net_worth" && <NetWorthView currency={user.base_currency} />}
          {activeTab === "investments" && <InvestmentsPanel currency={user.base_currency} />}
          {activeTab === "loans" && (
            <LoansPanel accounts={accounts} currency={user.base_currency} onChanged={loadAll} />
          )}
          {activeTab === "goals" && <GoalsPanel accounts={accounts} currency={user.base_currency} />}
          {activeTab === "tax" && <TaxPanel currency={user.base_currency} />}
          {activeTab === "insurance" && <InsurancePanel currency={user.base_currency} />}
          {activeTab === "documents" && (
            <DocumentsPanel accounts={accounts} onImported={loadAll} />
          )}
          {activeTab === "automation" && <AutomationMCPPanel />}
          {activeTab === "settings" && (
            <SettingsView accounts={accounts} onAccountPurged={onSignedOut} />
          )}
          {activeTab === "trash" && <TrashView onRestored={loadAll} />}
          {activeTab === "assistant" && (
            <AIAssistantPanel
              initialPrompt={copilotInitialPrompt}
              onInitialPromptConsumed={() => setCopilotInitialPrompt(null)}
            />
          )}
          {activeTab === "system" && <SystemStatusCard />}
        </ErrorBoundary>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={(tab, prefill) => {
          if (tab === "transactions") setTxInitialSearch(prefill ?? "");
          setActiveTab(tab);
        }}
        onAction={handleQuickAction}
        onAskCopilot={(prompt) => {
          if (activeTab === "assistant") {
            setCopilotInitialPrompt(prompt);
          } else if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("meridian:open-copilot", { detail: { prompt } }),
            );
          }
        }}
      />

      <QuickActionsSheet
        open={quickActionsOpen}
        onClose={() => setQuickActionsOpen(false)}
        onAction={handleQuickAction}
      />

      <TransactionDrawer
        open={txDrawerOpen}
        presetType={txPresetType}
        currency={user.base_currency}
        accounts={accounts}
        onClose={() => setTxDrawerOpen(false)}
        onSaved={loadAll}
        onRequestCreateAccount={() => {
          setTxDrawerOpen(false);
          setAccountDrawerOpen(true);
        }}
      />

      <AccountDrawer
        open={accountDrawerOpen}
        currency={user.base_currency}
        onClose={() => setAccountDrawerOpen(false)}
        onCreated={loadAll}
      />

      <NotificationCenterDrawer
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        onNavigate={(tab) => setActiveTab(tab)}
        onUnreadChange={setUnreadNotifications}
      />

      <GlobalAIAssistant
        activeTab={activeTab}
        userId={user.id}
        currency={user.base_currency}
        onExpandFullPage={handleExpandCopilotFullPage}
      />

      <Drawer
        open={outboxDrawerOpen}
        title="Offline Outbox & Conflicts"
        subtitle="Inspect, retry, or discard locally queued changes"
        onClose={() => setOutboxDrawerOpen(false)}
      >
        {outboxItems.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>
            Your offline queue is clear.
          </p>
        ) : (
          <ul className="space-y-3">
            {outboxItems.map((item) => (
              <li
                key={item.id}
                className="rounded-lg border p-3 text-xs"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "var(--border)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold" style={{ color: "var(--text)" }}>
                    {item.entity_type} · {item.operation}
                  </span>
                  <Badge
                    tone={
                      item.status === "CONFLICT" || item.status === "FAILED"
                        ? "negative"
                        : "warning"
                    }
                  >
                    {item.status}
                  </Badge>
                </div>
                {item.last_error && (
                  <p className="mt-1" style={{ color: "var(--neg-text)" }}>
                    {item.last_error}
                  </p>
                )}
                <p className="num-tabular mt-1" style={{ color: "var(--text-muted)" }}>
                  Retries: {item.retry_count} · {new Date(item.created_at).toLocaleString("en-IN")}
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      void (async () => {
                        await financeRepository.retryOutboxItem(item);
                        await financeRepository.runWebSyncCycle();
                        setOutboxItems(await financeRepository.listOutboxItems());
                        setOutboxCounts(await financeRepository.getOutboxSummary());
                        await loadAll();
                      })()
                    }
                  >
                    Retry
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() =>
                      void (async () => {
                        await financeRepository.discardOutboxItem(item.id);
                        setOutboxItems(await financeRepository.listOutboxItems());
                        setOutboxCounts(await financeRepository.getOutboxSummary());
                      })()
                    }
                  >
                    Discard
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Drawer>

      {shortcutsOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard shortcuts"
        >
          <div
            className="pfcc-backdrop fixed inset-0"
            style={{ backgroundColor: "var(--backdrop)" }}
            onClick={() => setShortcutsOpen(false)}
          />
          <div
            className="relative z-10 w-full max-w-sm rounded-2xl border p-5"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            <h2 className="text-base font-semibold" style={{ color: "var(--text)" }}>
              Keyboard shortcuts
            </h2>
            <dl className="mt-3 space-y-2 text-sm">
              {[
                ["Alt + A", "Open Ask AI Copilot"],
                ["⌘K / Ctrl+K or /", "Search & command palette"],
                ["E", "Add expense"],
                ["I", "Add income"],
                ["T", "Add transfer"],
                ["?", "Show this help"],
                ["Esc", "Close active overlay"],
              ].map(([key, label]) => (
                <div key={key} className="flex items-center justify-between gap-3">
                  <dt style={{ color: "var(--text-secondary)" }}>{label}</dt>
                  <dd>
                    <kbd
                      className="rounded border px-2 py-0.5 font-mono-num text-xs"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        borderColor: "var(--border)",
                      }}
                    >
                      {key}
                    </kbd>
                  </dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 flex justify-end">
              <Button size="sm" variant="secondary" onClick={() => setShortcutsOpen(false)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
