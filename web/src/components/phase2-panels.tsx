"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CreditCard, PieChart, Plus, Receipt, Repeat } from "lucide-react";
import {
  apiClient,
  ApiError,
  type AccountResponse,
  type BillingCycle,
  type BillsListResponse,
  type BudgetsListResponse,
  type CreditCardsSummaryResponse,
  type StatementResponse,
  type SubscriptionsSummaryResponse,
} from "@/lib/api-client";
import { useBulkSelection } from "@/lib/use-bulk-selection";
import { BulkActionToolbar, BulkConfirmModal, SelectionToggleButton } from "./ui/bulk-action-bar";
import { UtilizationMeter } from "./ui/charts";
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  FormField,
  Input,
  MetricCard,
  Panel,
  Select,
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

function fmtLiability(amount: string, currency: string): string {
  const num = Number(amount);
  if (!Number.isFinite(num)) return `${amount} ${currency}`;
  if (num < 0) return `${fmt(String(Math.abs(num)), currency)} credit`;
  return fmt(amount, currency);
}

export function CreditCardsPanel({
  accounts = [],
  currency,
  onChanged,
}: {
  accounts?: AccountResponse[];
  currency: string;
  onChanged: () => Promise<void>;
}) {
  const [data, setData] = useState<CreditCardsSummaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [issuer, setIssuer] = useState("");
  const [cardName, setCardName] = useState("");
  const [last4, setLast4] = useState("");
  const [limit, setLimit] = useState("");
  const [billingDay, setBillingDay] = useState("15");
  const [dueDay, setDueDay] = useState("5");

  const [expandedCardId, setExpandedCardId] = useState<string | null>(null);
  const [statements, setStatements] = useState<Record<string, StatementResponse[]>>({});
  const [stmtStart, setStmtStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [stmtEnd, setStmtEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [stmtDue, setStmtDue] = useState(() => new Date().toISOString().slice(0, 10));
  const [stmtBalance, setStmtBalance] = useState("");
  const [stmtMinDue, setStmtMinDue] = useState("");
  const assetAccounts = accounts.filter((a) => a.account_type === "asset" && a.is_active);
  const [paySourceId, setPaySourceId] = useState(assetAccounts[0]?.id ?? "");

  const loadStatements = useCallback(async (cardId: string) => {
    try {
      const res = await apiClient.listStatements(cardId);
      setStatements((prev) => ({ ...prev, [cardId]: res.data }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load statements.");
    }
  }, []);

  async function toggleStatements(cardId: string) {
    if (expandedCardId === cardId) {
      setExpandedCardId(null);
      return;
    }
    setExpandedCardId(cardId);
    await loadStatements(cardId);
  }

  async function handleAddStatement(e: FormEvent, cardId: string) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createStatement(cardId, {
        period_start: stmtStart,
        period_end: stmtEnd,
        due_date: stmtDue,
        statement_balance: stmtBalance,
        minimum_due: stmtMinDue || "0",
      });
      setStmtBalance("");
      setStmtMinDue("");
      await loadStatements(cardId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to add statement.");
    }
  }

  async function handlePayStatement(cardId: string, stmt: StatementResponse) {
    const sourceId = paySourceId || assetAccounts[0]?.id;
    if (!sourceId) {
      setError("Create or select a bank/asset account first to pay a statement.");
      return;
    }
    setError(null);
    try {
      await apiClient.payStatement(cardId, stmt.id, {
        source_account_id: sourceId,
        amount: stmt.remaining_due,
      });
      await loadStatements(cardId);
      await load();
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to pay statement.");
    }
  }

  const [bulkOpen, setBulkOpen] = useState(false);
  const sel = useBulkSelection((data?.cards ?? []).map((c) => c.id));

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiClient.listCreditCards();
      setData(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load credit cards.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createCreditCard({
        issuer,
        card_name: cardName,
        last4,
        credit_limit: limit,
        currency,
        billing_day: Number(billingDay),
        due_day: Number(dueDay),
      });
      setIssuer("");
      setCardName("");
      setLast4("");
      setLimit("");
      await load();
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create credit card.");
    }
  }

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {data && (
        <div className="grid gap-4 sm:grid-cols-3">
          <MetricCard label="Total credit limit" value={fmt(data.total_limit, currency)} />
          <MetricCard
            label="Total outstanding"
            value={fmtLiability(data.total_outstanding, currency)}
            tone={Number(data.total_outstanding) > 0 ? "negative" : Number(data.total_outstanding) < 0 ? "positive" : "neutral"}
          />
          <MetricCard
            label="Overall utilization"
            value={`${data.overall_utilization_pct}%`}
            tone={Number(data.overall_utilization_pct) >= 70 ? "warning" : "positive"}
          />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title="Credit cards"
          subtitle="Balances, credit limits, billing cycles, and utilization"
          className="lg:col-span-2"
          noPadding
          action={
            <SelectionToggleButton
              active={sel.selectionMode}
              onToggle={sel.toggleMode}
              disabled={!data || data.cards.length === 0}
            />
          }
        >
          {!data ? (
            <SkeletonRows count={3} />
          ) : data.cards.length === 0 ? (
            <EmptyState
              icon={<CreditCard className="h-4 w-4" strokeWidth={1.75} />}
              title="No credit cards added"
              description="Add your credit cards to track statements, utilization, and due dates."
            />
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {data?.cards.map((card) => (
                <li key={card.id} className="space-y-2.5 px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {sel.selectionMode && (
                        <input
                          type="checkbox"
                          checked={sel.selectedIds.has(card.id)}
                          onChange={() => sel.toggle(card.id)}
                          aria-label={`Select ${card.card_name}`}
                          className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold" style={{ color: "var(--text)" }}>
                          {card.issuer} {card.card_name} ••{card.last4}
                        </p>
                        <p className="num-tabular text-xs" style={{ color: "var(--text-muted)" }}>
                          Billing day {card.billing_day} · Due day {card.due_day}
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="num-tabular text-sm font-semibold" style={{ color: "var(--text)" }}>
                        {fmtLiability(card.current_outstanding, card.currency)}
                      </p>
                      <p className="num-tabular text-xs" style={{ color: "var(--text-muted)" }}>
                        of {fmt(card.credit_limit, card.currency)} ({card.utilization_pct}%)
                      </p>
                    </div>
                  </div>
                  <UtilizationMeter
                    value={Number(card.current_outstanding)}
                    max={Number(card.credit_limit)}
                    label={`${card.card_name} credit utilization`}
                  />
                  <div className="flex items-center justify-end">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void toggleStatements(card.id)}
                    >
                      {expandedCardId === card.id ? "Hide statements" : "Statements & pay"}
                    </Button>
                  </div>
                  {expandedCardId === card.id && (
                    <div
                      className="space-y-3 rounded-lg border p-3.5"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        borderColor: "var(--border)",
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold" style={{ color: "var(--text)" }}>
                          Billing statements
                        </p>
                        {assetAccounts.length > 0 && (
                          <Select
                            value={paySourceId || assetAccounts[0]?.id || ""}
                            onChange={(e) => setPaySourceId(e.target.value)}
                            className="h-8 max-w-[200px] text-xs"
                          >
                            {assetAccounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                Pay from: {a.name}
                              </option>
                            ))}
                          </Select>
                        )}
                      </div>
                      {(statements[card.id] ?? []).length === 0 ? (
                        <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                          No statements logged yet for this card.
                        </p>
                      ) : (
                        <ul className="divide-y rounded-md border" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}>
                          {(statements[card.id] ?? []).map((stmt) => (
                            <li
                              key={stmt.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                              style={{ borderColor: "var(--border)" }}
                            >
                              <div>
                                <p className="num-tabular font-medium" style={{ color: "var(--text)" }}>
                                  {stmt.period_start} → {stmt.period_end}
                                </p>
                                <p className="num-tabular" style={{ color: "var(--text-muted)" }}>
                                  Due {stmt.due_date} · Remaining {fmt(stmt.remaining_due, card.currency)}
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                <Badge tone={stmt.status === "paid" ? "positive" : "warning"}>
                                  {stmt.status}
                                </Badge>
                                {Number(stmt.remaining_due) > 0 && (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => void handlePayStatement(card.id, stmt)}
                                  >
                                    Pay
                                  </Button>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                      <form
                        onSubmit={(e) => void handleAddStatement(e, card.id)}
                        className="grid gap-2 sm:grid-cols-5"
                      >
                        <Input
                          type="date"
                          required
                          value={stmtStart}
                          onChange={(e) => setStmtStart(e.target.value)}
                          aria-label="Statement start date"
                          className="h-8 text-xs"
                        />
                        <Input
                          type="date"
                          required
                          value={stmtEnd}
                          onChange={(e) => setStmtEnd(e.target.value)}
                          aria-label="Statement end date"
                          className="h-8 text-xs"
                        />
                        <Input
                          type="date"
                          required
                          value={stmtDue}
                          onChange={(e) => setStmtDue(e.target.value)}
                          aria-label="Statement due date"
                          className="h-8 text-xs"
                        />
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          placeholder="Balance"
                          value={stmtBalance}
                          onChange={(e) => setStmtBalance(e.target.value)}
                          className="num-tabular h-8 text-xs"
                        />
                        <Button size="sm" type="submit" className="h-8">
                          Log stmt
                        </Button>
                      </form>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Add credit card" subtitle="Track billing cycle and payment due day">
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-3.5">
            <FormField label="Issuer" htmlFor="cc-issuer">
              <Input
                id="cc-issuer"
                required
                placeholder="e.g. HDFC"
                value={issuer}
                onChange={(e) => setIssuer(e.target.value)}
              />
            </FormField>
            <FormField label="Card name" htmlFor="cc-name">
              <Input
                id="cc-name"
                required
                placeholder="e.g. Regalia"
                value={cardName}
                onChange={(e) => setCardName(e.target.value)}
              />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Last 4 digits" htmlFor="cc-last4">
                <Input
                  id="cc-last4"
                  required
                  maxLength={4}
                  minLength={4}
                  inputMode="numeric"
                  placeholder="4321"
                  value={last4}
                  onChange={(e) => setLast4(e.target.value)}
                  className="num-tabular"
                />
              </FormField>
              <FormField label="Credit limit" htmlFor="cc-limit">
                <Input
                  id="cc-limit"
                  required
                  type="number"
                  min="1"
                  step="0.01"
                  placeholder="100000"
                  value={limit}
                  onChange={(e) => setLimit(e.target.value)}
                  className="num-tabular"
                />
              </FormField>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Billing day" htmlFor="cc-bill-day">
                <Input
                  id="cc-bill-day"
                  required
                  type="number"
                  min="1"
                  max="28"
                  value={billingDay}
                  onChange={(e) => setBillingDay(e.target.value)}
                  className="num-tabular"
                />
              </FormField>
              <FormField label="Due day" htmlFor="cc-due-day">
                <Input
                  id="cc-due-day"
                  required
                  type="number"
                  min="1"
                  max="28"
                  value={dueDay}
                  onChange={(e) => setDueDay(e.target.value)}
                  className="num-tabular"
                />
              </FormField>
            </div>
            <Button
              type="submit"
              className="w-full"
              icon={<Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
            >
              Add card
            </Button>
          </form>
        </Panel>
      </div>
      <BulkActionToolbar
        count={sel.count}
        allPageSelected={sel.allPageSelected}
        onTogglePage={sel.togglePage}
        onClear={sel.clear}
        actions={[
          {
            id: "archive",
            label: "Archive selected",
            variant: "danger",
            onClick: () => setBulkOpen(true),
          },
        ]}
      />
      <BulkConfirmModal
        open={bulkOpen}
        resourceType="credit_cards"
        action="archive"
        ids={sel.idsArray}
        onClose={() => setBulkOpen(false)}
        onCompleted={() => {
          sel.exitMode();
          void load();
          void onChanged();
        }}
      />
    </div>
  );
}

export function SubscriptionsPanel({ currency }: { currency: string }) {
  const [data, setData] = useState<SubscriptionsSummaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [provider, setProvider] = useState("");
  const [amount, setAmount] = useState("");
  const [cycle, setCycle] = useState<BillingCycle>("monthly");
  const [renewal, setRenewal] = useState(() => new Date().toISOString().slice(0, 10));

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiClient.listSubscriptions();
      setData(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load subscriptions.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createSubscription({
        provider,
        amount,
        currency,
        billing_cycle: cycle,
        next_renewal_date: renewal,
      });
      setProvider("");
      setAmount("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create subscription.");
    }
  }

  const [subBulkOpen, setSubBulkOpen] = useState(false);
  const subSel = useBulkSelection((data?.subscriptions ?? []).map((s) => s.id));

  async function toggleStatus(id: string, status: "active" | "cancelled") {
    try {
      await apiClient.updateSubscription(id, { status });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update subscription.");
    }
  }

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {data && (
        <div className="grid gap-4 sm:grid-cols-3">
          <MetricCard label="Active subscriptions" value={String(data.active_count)} />
          <MetricCard label="Monthly commitment" value={fmt(data.monthly_total, currency)} />
          <MetricCard label="Annual commitment" value={fmt(data.annual_total, currency)} />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title="Subscriptions"
          subtitle="Recurring services, renewals, and price changes"
          className="lg:col-span-2"
          noPadding
          action={
            <SelectionToggleButton
              active={subSel.selectionMode}
              onToggle={subSel.toggleMode}
              disabled={!data || data.subscriptions.length === 0}
            />
          }
        >
          {!data ? (
            <SkeletonRows count={3} />
          ) : data.subscriptions.length === 0 ? (
            <EmptyState
              icon={<Repeat className="h-4 w-4" strokeWidth={1.75} />}
              title="No subscriptions tracked"
              description="Track recurring services to monitor renewal dates and annual commitments."
            />
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {data?.subscriptions.map((sub) => (
                <li
                  key={sub.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {subSel.selectionMode && (
                      <input
                        type="checkbox"
                        checked={subSel.selectedIds.has(sub.id)}
                        onChange={() => subSel.toggle(sub.id)}
                        aria-label={`Select ${sub.provider}`}
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium" style={{ color: "var(--text)" }}>
                          {sub.provider}
                        </span>
                      <Badge tone={sub.status === "active" ? "positive" : "neutral"}>
                        {sub.status}
                      </Badge>
                      {sub.price_changed && sub.last_amount && (
                        <Badge tone="warning">was {fmt(sub.last_amount, sub.currency)}</Badge>
                      )}
                    </div>
                    <p className="num-tabular mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                      {sub.billing_cycle} · Renews {sub.next_renewal_date}
                    </p>
                  </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="num-tabular font-semibold" style={{ color: "var(--text)" }}>
                      {fmt(sub.amount, sub.currency)}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        void toggleStatus(sub.id, sub.status === "active" ? "cancelled" : "active")
                      }
                      style={{ color: sub.status === "active" ? "var(--neg-text)" : "var(--accent)" }}
                    >
                      {sub.status === "active" ? "Cancel" : "Reactivate"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        void (async () => {
                          if (!window.confirm(`Delete subscription "${sub.provider}"?`)) return;
                          await apiClient.deleteSubscription(sub.id);
                          await load();
                        })()
                      }
                    >
                      Delete
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Add subscription" subtitle="Record a recurring payment">
          <form id="create-subscription-form" onSubmit={(e) => void handleCreate(e)} className="space-y-3.5">
            <FormField label="Provider" htmlFor="sub-provider">
              <Input
                id="sub-provider"
                required
                placeholder="e.g. Cloud Drive"
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
              />
            </FormField>
            <FormField label="Amount" htmlFor="sub-amount">
              <Input
                id="sub-amount"
                required
                type="number"
                step="0.01"
                min="0.01"
                placeholder="499.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="num-tabular"
              />
            </FormField>
            <FormField label="Billing cycle" htmlFor="sub-cycle">
              <Select
                id="sub-cycle"
                value={cycle}
                onChange={(e) => setCycle(e.target.value as BillingCycle)}
              >
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="annual">Annual</option>
              </Select>
            </FormField>
            <FormField label="Next renewal date" htmlFor="sub-renewal">
              <Input
                id="sub-renewal"
                required
                type="date"
                value={renewal}
                onChange={(e) => setRenewal(e.target.value)}
              />
            </FormField>
            <Button
              type="submit"
              className="w-full"
              icon={<Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
            >
              Save subscription
            </Button>
          </form>
        </Panel>
      </div>
      <BulkActionToolbar
        count={subSel.count}
        allPageSelected={subSel.allPageSelected}
        onTogglePage={subSel.togglePage}
        onClear={subSel.clear}
        actions={[
          {
            id: "delete",
            label: "Delete selected",
            variant: "danger",
            onClick: () => setSubBulkOpen(true),
          },
        ]}
      />
      <BulkConfirmModal
        open={subBulkOpen}
        resourceType="subscriptions"
        action="delete"
        ids={subSel.idsArray}
        onClose={() => setSubBulkOpen(false)}
        onCompleted={() => {
          subSel.exitMode();
          void load();
        }}
      />
    </div>
  );
}

export function BudgetsPanel({ currency, accounts }: { currency: string; accounts: AccountResponse[] }) {
  const [data, setData] = useState<BudgetsListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [limit, setLimit] = useState("");
  const [expenseAccountId, setExpenseAccountId] = useState("");
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
  });
  const [endDate, setEndDate] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth() + 1, 0).toISOString().slice(0, 10);
  });

  const [budBulkOpen, setBudBulkOpen] = useState(false);
  const budSel = useBulkSelection((data?.budgets ?? []).map((b) => b.id));

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiClient.listBudgets();
      setData(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load budgets.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createBudget({
        name,
        amount_limit: limit,
        currency,
        expense_account_id: expenseAccountId || null,
        period: "monthly",
        start_date: startDate,
        end_date: endDate,
      });
      setName("");
      setLimit("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create budget.");
    }
  }

  const expenseAccounts = accounts.filter((a) => a.account_type === "expense");

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title="Budgets"
          subtitle="Spending limits computed directly from posted ledger entries"
          className="lg:col-span-2"
          noPadding
          action={
            <SelectionToggleButton
              active={budSel.selectionMode}
              onToggle={budSel.toggleMode}
              disabled={!data || data.budgets.length === 0}
            />
          }
        >
          {!data ? (
            <SkeletonRows count={3} />
          ) : data.budgets.length === 0 ? (
            <EmptyState
              icon={<PieChart className="h-4 w-4" strokeWidth={1.75} />}
              title="No budgets configured"
              description="Set category or total spending limits to monitor your pace each month."
            />
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {data?.budgets.map((b) => (
                <li key={b.id} className="space-y-2.5 px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {budSel.selectionMode && (
                        <input
                          type="checkbox"
                          checked={budSel.selectedIds.has(b.id)}
                          onChange={() => budSel.toggle(b.id)}
                          aria-label={`Select ${b.name}`}
                          className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-semibold" style={{ color: "var(--text)" }}>
                            {b.name}
                          </span>
                          {b.is_over_budget && <Badge tone="negative">Over budget</Badge>}
                        </div>
                        <p className="num-tabular text-xs" style={{ color: "var(--text-muted)" }}>
                          {b.start_date} to {b.end_date}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className="num-tabular font-semibold"
                        style={{ color: b.is_over_budget ? "var(--neg-text)" : "var(--text)" }}
                      >
                        {fmt(b.spent_amount, b.currency)} / {fmt(b.amount_limit, b.currency)} ({b.utilization_pct}%)
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void (async () => {
                            if (!window.confirm(`Delete budget "${b.name}"?`)) return;
                            await apiClient.deleteBudget(b.id);
                            await load();
                          })()
                        }
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                  <UtilizationMeter
                    value={Number(b.spent_amount)}
                    max={Number(b.amount_limit)}
                    label={`${b.name} budget utilization`}
                  />
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="New budget" subtitle="Create a monthly spending cap">
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-3.5">
            <FormField label="Budget name" htmlFor="bgt-name">
              <Input
                id="bgt-name"
                required
                placeholder="e.g. Dining & groceries"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </FormField>
            <FormField label="Limit amount" htmlFor="bgt-limit">
              <Input
                id="bgt-limit"
                required
                type="number"
                step="0.01"
                min="0.01"
                placeholder="15000"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                className="num-tabular"
              />
            </FormField>
            <FormField label="Expense category" htmlFor="bgt-cat">
              <Select
                id="bgt-cat"
                value={expenseAccountId}
                onChange={(e) => setExpenseAccountId(e.target.value)}
              >
                <option value="">All expense accounts</option>
                {expenseAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </Select>
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Start date" htmlFor="bgt-start">
                <Input
                  id="bgt-start"
                  required
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </FormField>
              <FormField label="End date" htmlFor="bgt-end">
                <Input
                  id="bgt-end"
                  required
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </FormField>
            </div>
            <Button
              type="submit"
              className="w-full"
              icon={<Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
            >
              Create budget
            </Button>
          </form>
        </Panel>
      </div>
      <BulkActionToolbar
        count={budSel.count}
        allPageSelected={budSel.allPageSelected}
        onTogglePage={budSel.togglePage}
        onClear={budSel.clear}
        actions={[
          {
            id: "delete",
            label: "Delete selected",
            variant: "danger",
            onClick: () => setBudBulkOpen(true),
          },
        ]}
      />
      <BulkConfirmModal
        open={budBulkOpen}
        resourceType="budgets"
        action="delete"
        ids={budSel.idsArray}
        onClose={() => setBudBulkOpen(false)}
        onCompleted={() => {
          budSel.exitMode();
          void load();
        }}
      />
    </div>
  );
}

export function BillsPanel({
  currency,
  accounts,
  onChanged,
}: {
  currency: string;
  accounts: AccountResponse[];
  onChanged: () => Promise<void>;
}) {
  const [data, setData] = useState<BillsListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("utility");
  const [recurrence, setRecurrence] = useState<"one_time" | "monthly" | "quarterly" | "annual">("monthly");
  const [dueDate, setDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paySourceId, setPaySourceId] = useState("");
  const [payExpenseId, setPayExpenseId] = useState("");

  const [billBulkOpen, setBillBulkOpen] = useState(false);
  const billSel = useBulkSelection((data?.bills ?? []).map((b) => b.id));

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiClient.listBills();
      setData(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load bills.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createBill({ title, category, amount, currency, due_date: dueDate, recurrence });
      setTitle("");
      setAmount("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create bill.");
    }
  }

  async function handlePay(billId: string) {
    if (!paySourceId || !payExpenseId) {
      setError("Select a source account and expense account above before paying a bill.");
      return;
    }
    setError(null);
    try {
      await apiClient.payBill(billId, {
        source_account_id: paySourceId,
        expense_account_id: payExpenseId,
      });
      await load();
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to pay bill.");
    }
  }

  const assetOrLiability = accounts.filter((a) => a.account_type === "asset" || a.account_type === "liability");
  const expenseAccounts = accounts.filter((a) => a.account_type === "expense");

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {data && (
        <div className="grid gap-4 sm:grid-cols-2">
          <MetricCard label="Upcoming / overdue total" value={fmt(data.upcoming_total, currency)} />
          <MetricCard
            label="Overdue bills"
            value={String(data.overdue_count)}
            tone={data.overdue_count > 0 ? "negative" : "positive"}
          />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title="Bills & EMIs"
          subtitle="Track due dates and post payments straight to your ledger"
          className="lg:col-span-2"
          noPadding
          action={
            <SelectionToggleButton
              active={billSel.selectionMode}
              onToggle={billSel.toggleMode}
              disabled={!data || data.bills.length === 0}
            />
          }
        >
          <div
            className="grid gap-3 border-b px-5 py-3.5 sm:grid-cols-2"
            style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border)" }}
          >
            <FormField label="Pay from account" htmlFor="bill-pay-src">
              <Select
                id="bill-pay-src"
                value={paySourceId}
                onChange={(e) => setPaySourceId(e.target.value)}
              >
                <option value="">Select account…</option>
                {assetOrLiability.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </Select>
            </FormField>
            <FormField label="Expense category" htmlFor="bill-pay-exp">
              <Select
                id="bill-pay-exp"
                value={payExpenseId}
                onChange={(e) => setPayExpenseId(e.target.value)}
              >
                <option value="">Select category…</option>
                {expenseAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </Select>
            </FormField>
          </div>

          {!data ? (
            <SkeletonRows count={3} />
          ) : data.bills.length === 0 ? (
            <EmptyState
              icon={<Receipt className="h-4 w-4" strokeWidth={1.75} />}
              title="No bills scheduled"
              description="Schedule utilities, rent, or EMIs to receive timely reminders."
            />
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {data?.bills.map((bill) => (
                <li
                  key={bill.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {billSel.selectionMode && (
                      <input
                        type="checkbox"
                        checked={billSel.selectedIds.has(bill.id)}
                        onChange={() => billSel.toggle(bill.id)}
                        aria-label={`Select ${bill.title}`}
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium" style={{ color: "var(--text)" }}>
                          {bill.title}
                        </span>
                        <Badge
                          tone={
                            bill.status === "paid"
                              ? "positive"
                              : bill.status === "overdue"
                                ? "negative"
                                : "warning"
                          }
                        >
                          {bill.status}
                        </Badge>
                      </div>
                      <p className="num-tabular mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                        {bill.category} · Due {bill.due_date} · {bill.recurrence.replace("_", " ")}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="num-tabular font-semibold" style={{ color: "var(--text)" }}>
                      {fmt(bill.amount, bill.currency)}
                    </span>
                    {bill.status !== "paid" && (
                      <>
                        <Button size="sm" onClick={() => void handlePay(bill.id)}>
                          Pay
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            void (async () => {
                              if (!window.confirm(`Delete unpaid bill "${bill.title}"?`)) return;
                              await apiClient.deleteBill(bill.id);
                              await load();
                            })()
                          }
                        >
                          Delete
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Add bill / EMI" subtitle="Schedule a new obligation">
          <form id="create-bill-form" onSubmit={(e) => void handleCreate(e)} className="space-y-3.5">
            <FormField label="Title" htmlFor="bill-title">
              <Input
                id="bill-title"
                required
                placeholder="e.g. Internet fiber"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </FormField>
            <FormField label="Amount" htmlFor="bill-amount">
              <Input
                id="bill-amount"
                required
                type="number"
                step="0.01"
                min="0.01"
                placeholder="999.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="num-tabular"
              />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Category" htmlFor="bill-cat">
                <Select id="bill-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="utility">Utility</option>
                  <option value="rent">Rent</option>
                  <option value="emi">EMI</option>
                  <option value="insurance">Insurance</option>
                  <option value="tax">Tax</option>
                  <option value="other">Other</option>
                </Select>
              </FormField>
              <FormField label="Recurrence" htmlFor="bill-rec">
                <Select
                  id="bill-rec"
                  value={recurrence}
                  onChange={(e) => setRecurrence(e.target.value as "one_time" | "monthly" | "quarterly" | "annual")}
                >
                  <option value="one_time">One-time</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="annual">Annual</option>
                </Select>
              </FormField>
            </div>
            <FormField label="Due date" htmlFor="bill-due">
              <Input
                id="bill-due"
                required
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </FormField>
            <Button
              type="submit"
              className="w-full"
              icon={<Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
            >
              Schedule bill
            </Button>
          </form>
        </Panel>
      </div>
      <BulkActionToolbar
        count={billSel.count}
        allPageSelected={billSel.allPageSelected}
        onTogglePage={billSel.togglePage}
        onClear={billSel.clear}
        actions={[
          {
            id: "delete",
            label: "Delete selected",
            variant: "danger",
            onClick: () => setBillBulkOpen(true),
          },
        ]}
      />
      <BulkConfirmModal
        open={billBulkOpen}
        resourceType="bills"
        action="delete"
        ids={billSel.idsArray}
        onClose={() => setBillBulkOpen(false)}
        onCompleted={() => {
          billSel.exitMode();
          void load();
          void onChanged();
        }}
      />
    </div>
  );
}
