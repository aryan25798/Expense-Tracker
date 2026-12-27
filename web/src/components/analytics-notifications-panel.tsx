"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, CheckCheck, RefreshCw } from "lucide-react";
import {
  apiClient,
  ApiError,
  type DashboardAnalyticsResponse,
  type NotificationsListResponse,
  type ScenarioSimulateResponse,
} from "@/lib/api-client";
import { CashFlowBarChart } from "./ui/charts";
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  FormField,
  Input,
  Panel,
  SkeletonRows,
} from "./ui/primitives";

function fmt(amount: string, currency: string): string {
  const num = Number(amount);
  if (!Number.isFinite(num)) return `${amount} ${currency}`;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function AnalyticsNotificationsPanel({ currency }: { currency: string }) {
  const [periodDays, setPeriodDays] = useState(30);
  const [analytics, setAnalytics] = useState<DashboardAnalyticsResponse | null>(null);
  const [notifs, setNotifs] = useState<NotificationsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [simMonthly, setSimMonthly] = useState("25000");
  const [simReturn, setSimReturn] = useState("11");
  const [simInflation, setSimInflation] = useState("6");
  const [simYears, setSimYears] = useState("15");
  const [simExpenses, setSimExpenses] = useState("50000");
  const [simResult, setSimResult] = useState<ScenarioSimulateResponse | null>(null);
  const [simBusy, setSimBusy] = useState(false);

  async function runSimulation() {
    setSimBusy(true);
    try {
      const res = await apiClient.simulateScenario({
        current_net_worth: analytics?.net_worth ?? "0",
        monthly_contribution: simMonthly || "0",
        annual_return_pct: simReturn || "0",
        inflation_pct: simInflation || "0",
        years: Math.max(1, Math.min(50, Number(simYears) || 15)),
        monthly_expenses_today: simExpenses ? simExpenses : null,
      });
      setSimResult(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to run simulation.");
    } finally {
      setSimBusy(false);
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [aRes, nRes] = await Promise.all([
        apiClient.getDashboardAnalytics(periodDays),
        apiClient.listNotifications(),
      ]);
      setAnalytics(aRes.data);
      setNotifs(nRes.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load analytics.");
    } finally {
      setLoading(false);
    }
  }, [periodDays]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleGenerate() {
    try {
      await apiClient.generateReminders();
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to generate reminders.");
    }
  }

  async function handleRead(id: string) {
    await apiClient.markNotificationRead(id);
    await load();
  }

  async function handleReadAll() {
    await apiClient.markAllNotificationsRead();
    await load();
  }

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold" style={{ color: "var(--text)" }}>
            Cash Flow &amp; Savings
          </h2>
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            Computed directly from posted ledger transactions
          </p>
        </div>
        <div
          className="inline-flex rounded-lg border p-0.5"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          role="group"
          aria-label="Analytics period"
        >
          {[30, 90, 365].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setPeriodDays(d)}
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
      </div>

      {loading && !analytics ? (
        <Panel>
          <SkeletonRows count={4} />
        </Panel>
      ) : (
        analytics && (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <Panel
                title={`Period Cash Flow (${analytics.period_days} days)`}
                subtitle="Verified inflows, outflows, and net surplus"
              >
                <CashFlowBarChart
                  income={Number(analytics.period_income)}
                  expenses={Number(analytics.period_expense)}
                  currency={currency}
                  periodLabel={`${analytics.period_days} days`}
                />
              </Panel>
            </div>
            <div className="lg:col-span-5">
              <Panel title="Key Ratios" subtitle="Derived from your active accounts and period flow">
                <dl className="divide-y" style={{ borderColor: "var(--border)" }}>
                  {[
                    { label: "Period Income", val: fmt(analytics.period_income, currency) },
                    { label: "Period Expenses", val: fmt(analytics.period_expense, currency) },
                    { label: "Net Cash Flow", val: fmt(analytics.net_cash_flow, currency) },
                    { label: "Savings Rate", val: `${analytics.savings_rate_pct}%` },
                  ].map((row) => (
                    <div
                      key={row.label}
                      className="flex items-center justify-between py-2.5 text-sm"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <dt style={{ color: "var(--text-secondary)" }}>{row.label}</dt>
                      <dd className="font-mono-num font-semibold" style={{ color: "var(--text)" }}>
                        {row.val}
                      </dd>
                    </div>
                  ))}
                </dl>
              </Panel>
            </div>
          </div>
        )
      )}

      {/* Notifications & Reminders */}
      <Panel
        title="Reminders & Alerts"
        subtitle={
          notifs
            ? `${notifs.unread_count} unread notification${notifs.unread_count === 1 ? "" : "s"}`
            : "Stay ahead of upcoming bills, cards, and renewals"
        }
        noPadding
        action={
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void handleGenerate()}
              icon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Scan reminders
            </Button>
            {notifs && notifs.unread_count > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void handleReadAll()}
                icon={<CheckCheck className="h-3.5 w-3.5" />}
              >
                Mark all read
              </Button>
            )}
          </div>
        }
      >
        {!notifs || notifs.notifications.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-4 w-4" />}
            title="All caught up"
            description="No active reminders. Scan reminders to check upcoming bills, EMIs, and policy renewals."
          />
        ) : (
          <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
            {notifs.notifications.map((n) => (
              <li
                key={n.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                style={{
                  borderColor: "var(--border)",
                  backgroundColor: n.is_read ? "transparent" : "var(--surface-subtle)",
                }}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium" style={{ color: "var(--text)" }}>
                      {n.title}
                    </p>
                    <Badge
                      tone={
                        n.severity === "critical"
                          ? "negative"
                          : n.severity === "warning"
                            ? "warning"
                            : "info"
                      }
                    >
                      {n.category.replaceAll("_", " ")}
                    </Badge>
                  </div>
                  <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                    {n.message}
                  </p>
                </div>
                {!n.is_read && (
                  <Button size="sm" variant="secondary" onClick={() => void handleRead(n.id)}>
                    Mark read
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        title="Wealth & FIRE Scenario Simulator"
        subtitle="Deterministic monthly compounding from your current net worth"
        action={<Badge tone="info">Projection · Estimate</Badge>}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <FormField label="Monthly invest" htmlFor="sim-monthly">
            <Input
              id="sim-monthly"
              type="number"
              min="0"
              value={simMonthly}
              onChange={(e) => setSimMonthly(e.target.value)}
              className="num-tabular h-9 text-xs"
            />
          </FormField>
          <FormField label="Annual return (%)" htmlFor="sim-return">
            <Input
              id="sim-return"
              type="number"
              step="0.5"
              min="0"
              max="30"
              value={simReturn}
              onChange={(e) => setSimReturn(e.target.value)}
              className="num-tabular h-9 text-xs"
            />
          </FormField>
          <FormField label="Inflation (%)" htmlFor="sim-inflation">
            <Input
              id="sim-inflation"
              type="number"
              step="0.5"
              min="0"
              max="15"
              value={simInflation}
              onChange={(e) => setSimInflation(e.target.value)}
              className="num-tabular h-9 text-xs"
            />
          </FormField>
          <FormField label="Horizon (years)" htmlFor="sim-years">
            <Input
              id="sim-years"
              type="number"
              min="1"
              max="50"
              value={simYears}
              onChange={(e) => setSimYears(e.target.value)}
              className="num-tabular h-9 text-xs"
            />
          </FormField>
          <FormField label="Monthly spend" htmlFor="sim-spend">
            <Input
              id="sim-spend"
              type="number"
              min="0"
              value={simExpenses}
              onChange={(e) => setSimExpenses(e.target.value)}
              className="num-tabular h-9 text-xs"
            />
          </FormField>
        </div>
        <div className="mt-3 flex justify-end">
          <Button size="sm" loading={simBusy} onClick={() => void runSimulation()}>
            Run projection
          </Button>
        </div>
        {simResult && (
          <div className="mt-4 space-y-4 border-t pt-4" style={{ borderColor: "var(--border)" }}>
            <div className="grid gap-3 sm:grid-cols-4">
              <div>
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>Nominal corpus</p>
                <p className="num-tabular text-base font-semibold" style={{ color: "var(--text)" }}>
                  {fmt(simResult.final_nominal_corpus, currency)}
                </p>
              </div>
              <div>
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>Real value (today&apos;s {currency})</p>
                <p className="num-tabular text-base font-semibold" style={{ color: "var(--pos-text)" }}>
                  {fmt(simResult.final_real_corpus, currency)}
                </p>
              </div>
              <div>
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>Total contributed</p>
                <p className="num-tabular text-base font-semibold" style={{ color: "var(--text)" }}>
                  {fmt(simResult.total_contributed, currency)}
                </p>
              </div>
              <div>
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>Projected FIRE year</p>
                <p className="num-tabular text-base font-semibold" style={{ color: "var(--accent)" }}>
                  {simResult.projected_fire_year ? `Year ${simResult.projected_fire_year}` : `>${simYears} yrs`}
                </p>
              </div>
            </div>
            <div className="flex h-28 items-end gap-1 pt-2" role="img" aria-label="Projected wealth growth bars">
              {simResult.points.map((pt) => {
                const maxVal = Math.max(Number(simResult.final_nominal_corpus), 1);
                const heightPct = Math.max(4, (Number(pt.nominal_corpus) / maxVal) * 100);
                return (
                  <div
                    key={pt.year}
                    title={`Year ${pt.year}: ${fmt(pt.nominal_corpus, currency)}`}
                    className="flex-1 rounded-t"
                    style={{ height: `${heightPct}%`, backgroundColor: "var(--accent)", opacity: 0.82 }}
                  />
                );
              })}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
