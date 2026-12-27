"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CreditCard,
  Landmark,
  Plus,
  Receipt,
  Repeat,
  SlidersHorizontal,
  Target,
  Wallet,
} from "lucide-react";
import {
  apiClient,
  ApiError,
  type AccountResponse,
  type AccountsSummaryResponse,
  type AnalyticsInsightsResponse,
  type DashboardAnalyticsResponse,
  type DashboardSectionsConfig,
  type GoalResponse,
  type TransactionResponse,
  type TrialBalanceResponse,
} from "@/lib/api-client";
import { formatDate, formatMoney } from "@/lib/format";
import { usePreferences } from "@/lib/preferences";
import type { WorkspaceTab } from "./app-shell";
import {
  AllocationBar,
  BreakdownList,
  MonthlyTrendChart,
  UtilizationMeter,
} from "./ui/charts";
import {
  Badge,
  Button,
  Drawer,
  EmptyState,
  ErrorBanner,
  Panel,
  SkeletonRows,
} from "./ui/primitives";
import { useToast } from "./ui/toast";

const SECTION_LABELS: Array<{ key: keyof DashboardSectionsConfig; label: string }> = [
  { key: "cash_flow", label: "Cash flow & trend" },
  { key: "obligations", label: "Upcoming obligations" },
  { key: "spending", label: "Spending breakdown" },
  { key: "investments", label: "Investments summary" },
  { key: "goals", label: "Financial goals" },
  { key: "accounts", label: "Accounts" },
  { key: "recent", label: "Recent transactions" },
];

export function DashboardView({
  currency,
  accounts,
  primarySummary,
  trialBalance,
  transactions,
  loadingCore,
  refreshToken = 0,
  onNavigate,
  onNewAccount,
  onNewTransaction,
}: {
  currency: string;
  accounts: AccountResponse[];
  primarySummary?: AccountsSummaryResponse["summaries"][number];
  trialBalance: TrialBalanceResponse | null;
  transactions: TransactionResponse[];
  loadingCore: boolean;
  refreshToken?: number;
  onNavigate: (tab: WorkspaceTab) => void;
  onNewAccount: () => void;
  onNewTransaction: () => void;
}) {
  const { prefs, update } = usePreferences();
  const toast = useToast();

  const [analytics, setAnalytics] = useState<DashboardAnalyticsResponse | null>(null);
  const [insights, setInsights] = useState<AnalyticsInsightsResponse | null>(null);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const [goals, setGoals] = useState<GoalResponse[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);

  const periodDays = prefs.dashboard_period_days;

  const loadAnalytics = useCallback(async () => {
    setAnalyticsError(null);
    try {
      const [aRes, gRes, iRes] = await Promise.all([
        apiClient.getDashboardAnalytics(periodDays),
        apiClient.listGoals().catch(() => ({ data: [] as GoalResponse[] })),
        apiClient.getAnalyticsInsights(currency).catch(() => ({ data: null as AnalyticsInsightsResponse | null })),
      ]);
      setAnalytics(aRes.data);
      setGoals(gRes.data);
      setInsights(iRes.data);
      setUpdatedAt(new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }));
    } catch (err) {
      setAnalyticsError(err instanceof ApiError ? err.message : "Failed to load analytics.");
    }
  }, [periodDays, currency]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, refreshToken]);

  async function handlePeriodChange(days: 30 | 90 | 365) {
    try {
      await update({ ...prefs, dashboard_period_days: days });
    } catch {
      toast.push({ tone: "error", message: "Could not save period preference." });
    }
  }

  async function toggleSection(key: keyof DashboardSectionsConfig) {
    const next = {
      ...prefs,
      dashboard_sections: {
        ...prefs.dashboard_sections,
        [key]: !prefs.dashboard_sections[key],
      },
    };
    try {
      await update(next);
      toast.push({ tone: "success", message: "Dashboard layout saved." });
    } catch {
      toast.push({ tone: "error", message: "Failed to save dashboard layout." });
    }
  }

  async function toggleDensity(density: "comfortable" | "compact") {
    try {
      await update({ ...prefs, density });
      toast.push({ tone: "success", message: `Switched to ${density} view.` });
    } catch {
      toast.push({ tone: "error", message: "Failed to save density preference." });
    }
  }

  const fmt = (val: string | number | null | undefined) =>
    formatMoney(val, currency, prefs.number_locale);

  const totalAssets = Number(primarySummary?.total_assets ?? analytics?.total_assets ?? 0);
  const totalLiabilities = Number(
    primarySummary?.total_liabilities ?? analytics?.total_liabilities ?? 0,
  );
  const netWorth = primarySummary?.net_worth ?? analytics?.net_worth ?? "0.00";
  const sec = prefs.dashboard_sections;

  // Compute month-over-month delta only when >= 2 real points exist
  let momDelta: string | null = null;
  if (analytics && analytics.monthly_trend.length >= 2) {
    const prev = Number(analytics.monthly_trend[analytics.monthly_trend.length - 2]!.expense);
    const curr = Number(analytics.monthly_trend[analytics.monthly_trend.length - 1]!.expense);
    const diff = curr - prev;
    if (prev > 0) {
      const pct = ((diff / prev) * 100).toFixed(1);
      momDelta = `${diff >= 0 ? "+" : ""}${pct}% expense vs previous month`;
    }
  }

  return (
    <div className="space-y-6">
      {/* Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex rounded-lg border p-0.5"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          role="group"
          aria-label="Dashboard period"
        >
          {([30, 90, 365] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => void handlePeriodChange(d)}
              className="rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer"
              style={{
                backgroundColor: periodDays === d ? "var(--accent)" : "transparent",
                color: periodDays === d ? "var(--accent-fg)" : "var(--text-secondary)",
              }}
            >
              {d === 365 ? "1Y" : `${d}D`}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          {updatedAt && (
            <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              Updated {updatedAt}
            </span>
          )}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setCustomizeOpen(true)}
            icon={<SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.75} />}
          >
            Customize
          </Button>
        </div>
      </div>

      {/* Hero Net Worth */}
      <section
        className="rounded-2xl border p-5 sm:p-6"
        style={{
          backgroundColor: "var(--surface)",
          borderColor: "var(--border)",
          boxShadow: "var(--shadow-subtle)",
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="space-y-1">
            <p
              className="text-xs font-medium"
              style={{ color: "var(--text-muted)" }}
            >
              Net worth ({currency})
            </p>
            <p
              className="num-tabular text-3xl font-semibold tracking-[-0.025em] sm:text-4xl"
              style={{ color: "var(--text)" }}
            >
              {loadingCore && !primarySummary ? "—" : fmt(netWorth)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-6 sm:gap-8">
            <div>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                Total Assets
              </p>
              <p className="mt-0.5 font-mono-num text-lg font-semibold" style={{ color: "var(--pos-text)" }}>
                {fmt(totalAssets)}
              </p>
            </div>
            <div>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                Total Liabilities
              </p>
              <p
                className="mt-0.5 font-mono-num text-lg font-semibold"
                style={{
                  color:
                    totalLiabilities > 0
                      ? "var(--neg-text)"
                      : totalLiabilities < 0
                        ? "var(--pos-text)"
                        : "var(--text)",
                }}
              >
                {totalLiabilities < 0
                  ? `${fmt(Math.abs(totalLiabilities))} credit`
                  : fmt(totalLiabilities)}
              </p>
            </div>
            {trialBalance && (
              <div>
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                  Ledger Status
                </p>
                <div className="mt-1">
                  <Badge tone={trialBalance.is_balanced ? "positive" : "negative"}>
                    {trialBalance.is_balanced ? "Balanced" : "Review needed"}
                  </Badge>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="mt-6 border-t pt-5" style={{ borderColor: "var(--border)" }}>
          <AllocationBar
            ariaLabel="Assets versus Liabilities breakdown"
            segments={[
              { label: "Assets", value: totalAssets, color: "var(--accent)", formatted: fmt(totalAssets) },
              {
                label: "Liabilities",
                value: totalLiabilities,
                color: "var(--neg-bar)",
                formatted:
                  totalLiabilities < 0
                    ? `${fmt(Math.abs(totalLiabilities))} credit`
                    : fmt(totalLiabilities),
              },
            ]}
          />
        </div>
      </section>

      {analyticsError && <ErrorBanner message={analyticsError} onRetry={() => void loadAnalytics()} />}

      {/* Cash Flow & Trend */}
      {sec.cash_flow && (
        <Panel
          title={`Cash Flow (${periodDays === 365 ? "1Y" : `${periodDays}D`})`}
          subtitle={
            momDelta
              ? `${momDelta} — change vs previous month (from posted ledger)`
              : "Income versus expenditure from posted ledger entries"
          }
          action={
            <Button size="sm" variant="ghost" onClick={() => onNavigate("analytics")}>
              Details <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </Button>
          }
        >
          {!analytics ? (
            <SkeletonRows count={3} />
          ) : (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-4">
                <div>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>Income</p>
                  <p className="font-mono-num text-base font-semibold" style={{ color: "var(--pos-text)" }}>
                    {fmt(analytics.period_income)}
                  </p>
                </div>
                <div>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>Expense</p>
                  <p className="font-mono-num text-base font-semibold" style={{ color: "var(--neg-text)" }}>
                    {fmt(analytics.period_expense)}
                  </p>
                </div>
                <div>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>Net Cash Flow</p>
                  <p className="font-mono-num text-base font-semibold" style={{ color: "var(--text)" }}>
                    {fmt(analytics.net_cash_flow)}
                  </p>
                </div>
                <div>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>Savings Rate</p>
                  <p className="font-mono-num text-base font-semibold" style={{ color: "var(--text)" }}>
                    {analytics.savings_rate_pct}%
                  </p>
                </div>
              </div>
              <MonthlyTrendChart points={analytics.monthly_trend} currency={currency} />
            </div>
          )}
        </Panel>
      )}

      {/* Obligations Strip */}
      {sec.obligations && analytics && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => onNavigate("cards")}
            className="rounded-xl border p-4 text-left transition-colors cursor-pointer"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            <div className="flex items-center justify-between text-xs" style={{ color: "var(--text-muted)" }}>
              <span>Credit Card Due</span>
              <CreditCard className="h-3.5 w-3.5" />
            </div>
            <p
              className="mt-1 font-mono-num text-lg font-semibold"
              style={{
                color:
                  Number(analytics.credit_card_outstanding) < 0
                    ? "var(--pos-text)"
                    : "var(--text)",
              }}
            >
              {Number(analytics.credit_card_outstanding) < 0
                ? `${fmt(Math.abs(Number(analytics.credit_card_outstanding)))} credit`
                : fmt(analytics.credit_card_outstanding)}
            </p>
            <div className="mt-2">
              <UtilizationMeter
                value={Number(analytics.credit_card_utilization_pct)}
                max={100}
                label="Credit card utilization"
              />
              <p className="mt-1 text-[11px]" style={{ color: "var(--text-muted)" }}>
                {analytics.credit_card_utilization_pct}% utilization
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("bills")}
            className="rounded-xl border p-4 text-left transition-colors cursor-pointer"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            <div className="flex items-center justify-between text-xs" style={{ color: "var(--text-muted)" }}>
              <span>Upcoming Bills</span>
              <Receipt className="h-3.5 w-3.5" />
            </div>
            <p className="mt-1 font-mono-num text-lg font-semibold" style={{ color: "var(--text)" }}>
              {fmt(analytics.upcoming_bills_total)}
            </p>
            <div className="mt-2">
              <Badge tone={analytics.overdue_bills_count > 0 ? "negative" : "neutral"}>
                {analytics.overdue_bills_count > 0
                  ? `${analytics.overdue_bills_count} overdue`
                  : "None overdue"}
              </Badge>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("loans")}
            className="rounded-xl border p-4 text-left transition-colors cursor-pointer"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            <div className="flex items-center justify-between text-xs" style={{ color: "var(--text-muted)" }}>
              <span>Monthly EMI</span>
              <Landmark className="h-3.5 w-3.5" />
            </div>
            <p className="mt-1 font-mono-num text-lg font-semibold" style={{ color: "var(--text)" }}>
              {fmt(analytics.total_monthly_emi)}
            </p>
            <p className="mt-2 text-[11px]" style={{ color: "var(--text-muted)" }}>
              Loan balance: {fmt(analytics.total_loan_outstanding)}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("subscriptions")}
            className="rounded-xl border p-4 text-left transition-colors cursor-pointer"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            <div className="flex items-center justify-between text-xs" style={{ color: "var(--text-muted)" }}>
              <span>Subscriptions / mo</span>
              <Repeat className="h-3.5 w-3.5" />
            </div>
            <p className="mt-1 font-mono-num text-lg font-semibold" style={{ color: "var(--text)" }}>
              {fmt(analytics.monthly_subscriptions)}
            </p>
            <div className="mt-2">
              <Badge tone={analytics.over_budget_count > 0 ? "warning" : "neutral"}>
                {analytics.over_budget_count > 0
                  ? `${analytics.over_budget_count} over budget`
                  : "Budgets on track"}
              </Badge>
            </div>
          </button>
        </div>
      )}

      {/* Financial Insights & 30-Day Runway */}
      {insights && (
        <Panel
          title="Financial Insights & 30-Day Runway"
          subtitle="Deterministic projection from liquid balances, upcoming bills, subscriptions, and spending history"
        >
          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>Liquid balance</p>
              <p className="font-mono-num mt-0.5 text-base font-semibold" style={{ color: "var(--text)" }}>
                {fmt(insights.current_liquid_balance)}
              </p>
            </div>
            <div>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>Upcoming bills (30d)</p>
              <p className="font-mono-num mt-0.5 text-base font-semibold" style={{ color: "var(--text)" }}>
                {fmt(insights.upcoming_bills_30d)}
              </p>
            </div>
            <div>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>Subscriptions (30d)</p>
              <p className="font-mono-num mt-0.5 text-base font-semibold" style={{ color: "var(--text)" }}>
                {fmt(insights.recurring_subscriptions_30d)}
              </p>
            </div>
            <div>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>Projected 30d balance</p>
              <p
                className="font-mono-num mt-0.5 text-base font-semibold"
                style={{
                  color:
                    Number(insights.projected_30d_balance) < 0
                      ? "var(--neg-text)"
                      : "var(--pos-text)",
                }}
              >
                {fmt(insights.projected_30d_balance)}
              </p>
            </div>
          </div>

          <div
            className="mt-4 grid gap-4 border-t pt-4 sm:grid-cols-2"
            style={{ borderColor: "var(--border)" }}
          >
            <div>
              <p className="text-xs font-semibold" style={{ color: "var(--text)" }}>
                Probable recurring expenses
              </p>
              {insights.probable_recurring.length === 0 ? (
                <p className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
                  No repeating monthly patterns detected yet.
                </p>
              ) : (
                <ul className="mt-1.5 space-y-1 text-xs">
                  {insights.probable_recurring.map((r) => (
                    <li key={r.merchant} className="flex items-center justify-between gap-2">
                      <span className="truncate" style={{ color: "var(--text-secondary)" }}>
                        {r.merchant} ({r.occurrences}× · ~{r.avg_interval_days}d)
                      </span>
                      <span className="font-mono-num shrink-0 font-medium" style={{ color: "var(--text)" }}>
                        {fmt(r.estimated_amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="text-xs font-semibold" style={{ color: "var(--text)" }}>
                Spend anomalies (&gt;35% vs prior 30d)
              </p>
              {insights.spend_anomalies.length === 0 ? (
                <p className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
                  No unusual category spikes detected.
                </p>
              ) : (
                <ul className="mt-1.5 space-y-1 text-xs">
                  {insights.spend_anomalies.map((a) => (
                    <li key={a.category} className="flex items-center justify-between gap-2">
                      <span className="truncate" style={{ color: "var(--text-secondary)" }}>
                        {a.category} (+{a.delta_pct}%)
                      </span>
                      <span className="font-mono-num shrink-0 font-medium" style={{ color: "var(--neg-text)" }}>
                        {fmt(a.current_30d)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Panel>
      )}

      {/* Spending Breakdown + Investments & Goals */}
      <div className="grid gap-6 lg:grid-cols-12">
        {sec.spending && analytics && (
          <div className="lg:col-span-6">
            <Panel
              title="Spending Breakdown"
              subtitle="By expense category"
              action={
                <Button size="sm" variant="ghost" onClick={() => onNavigate("budgets")}>
                  Budgets <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              }
            >
              <BreakdownList items={analytics.expense_breakdown} currency={currency} />
            </Panel>
          </div>
        )}

        <div className="space-y-6 lg:col-span-6">
          {sec.investments && analytics && (
            <Panel
              title="Investments"
              subtitle="Portfolio valuation"
              action={
                <Button size="sm" variant="ghost" onClick={() => onNavigate("investments")}>
                  Portfolio <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              }
            >
              <p className="font-mono-num text-2xl font-semibold" style={{ color: "var(--text)" }}>
                {fmt(analytics.investment_value)}
              </p>
              <p className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
                Includes manual, estimated, and market-tracked holdings.
              </p>
            </Panel>
          )}

          {sec.goals && (
            <Panel
              title="Goals"
              subtitle="Top savings targets"
              action={
                <Button size="sm" variant="ghost" onClick={() => onNavigate("goals")}>
                  Manage <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              }
            >
              {goals.length === 0 ? (
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                    No goals created yet.
                  </p>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onNavigate("goals")}
                    icon={<Target className="h-3.5 w-3.5" />}
                  >
                    Add goal
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  {goals.slice(0, 3).map((g) => (
                    <div key={g.id} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="truncate font-medium" style={{ color: "var(--text)" }}>
                          {g.name}
                        </span>
                        <span className="font-mono-num" style={{ color: "var(--text-secondary)" }}>
                          {g.progress_pct}% ·{" "}
                          <span style={{ color: "var(--text-muted)" }}>
                            {g.progress_source === "linked_account" ? "Linked" : "Manual"}
                          </span>
                        </span>
                      </div>
                      <UtilizationMeter
                        value={Number(g.progress_pct)}
                        max={100}
                        label={`${g.name} progress`}
                      />
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          )}
        </div>
      </div>

      {/* Accounts + Recent Transactions */}
      <div className="grid gap-6 lg:grid-cols-12">
        {sec.accounts && (
          <div className="lg:col-span-5">
            <Panel
              title="Accounts"
              subtitle={`${accounts.length} ledger accounts`}
              noPadding
              action={
                <Button size="sm" variant="ghost" onClick={() => onNavigate("accounts")}>
                  Manage <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              }
            >
              {loadingCore && accounts.length === 0 ? (
                <SkeletonRows count={4} />
              ) : accounts.length === 0 ? (
                <EmptyState
                  icon={<Wallet className="h-4 w-4" />}
                  title="No accounts yet"
                  description="Create your first bank, cash, or credit card account."
                  action={<Button size="sm" onClick={onNewAccount}>New account</Button>}
                />
              ) : (
                <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
                  {accounts.slice(0, 6).map((acc) => (
                    <li
                      key={acc.id}
                      className="row-pad flex items-center justify-between gap-3 px-5 text-sm"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium" style={{ color: "var(--text)" }}>
                          {acc.name}
                        </p>
                        <p className="text-xs capitalize" style={{ color: "var(--text-muted)" }}>
                          {acc.account_type} · {acc.subtype.replace("_", " ")}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono-num font-medium" style={{ color: "var(--text)" }}>
                        {acc.account_type === "liability" && Number(acc.balance) < 0
                          ? `${formatMoney(Math.abs(Number(acc.balance)), acc.currency, prefs.number_locale)} credit`
                          : formatMoney(acc.balance, acc.currency, prefs.number_locale)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        )}

        {sec.recent && (
          <div className={sec.accounts ? "lg:col-span-7" : "lg:col-span-12"}>
            <Panel
              title="Recent Transactions"
              subtitle="Latest posted entries"
              noPadding
              action={
                <Button size="sm" variant="ghost" onClick={() => onNavigate("transactions")}>
                  View all <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              }
            >
              {loadingCore && transactions.length === 0 ? (
                <SkeletonRows count={5} />
              ) : transactions.length === 0 ? (
                <EmptyState
                  icon={<Plus className="h-4 w-4" />}
                  title="No transactions recorded"
                  description="Record an expense, income, or transfer to populate your ledger."
                  action={
                    <Button size="sm" onClick={onNewTransaction}>
                      Record transaction
                    </Button>
                  }
                />
              ) : (
                <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
                  {transactions.slice(0, 6).map((tx) => {
                    const isIncome = tx.tx_type === "income";
                    const isExpense = tx.tx_type === "expense";
                    return (
                      <li
                        key={tx.id}
                        className="row-pad flex items-center justify-between gap-3 px-5 text-sm"
                        style={{ borderColor: "var(--border)" }}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                            style={{
                              backgroundColor: isIncome
                                ? "var(--pos-bg)"
                                : isExpense
                                  ? "var(--neg-bg)"
                                  : "var(--surface-subtle)",
                              color: isIncome
                                ? "var(--pos-text)"
                                : isExpense
                                  ? "var(--neg-text)"
                                  : "var(--text-secondary)",
                            }}
                          >
                            {isIncome ? (
                              <ArrowDownLeft className="h-4 w-4" />
                            ) : (
                              <ArrowUpRight className="h-4 w-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate font-medium" style={{ color: "var(--text)" }}>
                              {tx.description}
                            </p>
                            <p className="truncate text-xs" style={{ color: "var(--text-muted)" }}>
                              {formatDate(tx.occurred_at, prefs.date_format)}
                              {tx.merchant ? ` · ${tx.merchant}` : ""}
                            </p>
                          </div>
                        </div>
                        <span
                          className="shrink-0 font-mono-num font-semibold"
                          style={{
                            color: isIncome ? "var(--pos-text)" : "var(--text)",
                          }}
                        >
                          {isIncome ? "+" : isExpense ? "−" : ""}
                          {formatMoney(tx.amount, tx.currency, prefs.number_locale)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </div>
        )}
      </div>

      {/* Customize Drawer */}
      <Drawer
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        title="Customize dashboard"
        subtitle="Changes sync across all your devices"
      >
        <div className="space-y-6">
          <div>
            <p className="mb-2 text-xs font-medium" style={{ color: "var(--text-muted)" }}>
              Information density
            </p>
            <div className="grid grid-cols-2 gap-2">
              {(["comfortable", "compact"] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => void toggleDensity(d)}
                  className="rounded-lg border py-2 text-xs font-medium capitalize cursor-pointer"
                  style={{
                    backgroundColor: prefs.density === d ? "var(--accent-soft)" : "var(--surface)",
                    borderColor: prefs.density === d ? "var(--accent)" : "var(--border)",
                    color: prefs.density === d ? "var(--accent)" : "var(--text-secondary)",
                  }}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>
              Visible sections
            </p>
            {SECTION_LABELS.map((item) => (
              <label
                key={item.key}
                className="flex cursor-pointer items-center justify-between rounded-lg border px-3.5 py-2.5 text-sm"
                style={{ borderColor: "var(--border)", color: "var(--text)" }}
              >
                <span>{item.label}</span>
                <input
                  type="checkbox"
                  checked={prefs.dashboard_sections[item.key]}
                  onChange={() => void toggleSection(item.key)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
            ))}
          </div>
        </div>
      </Drawer>
    </div>
  );
}
