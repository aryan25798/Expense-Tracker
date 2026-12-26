"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  apiClient,
  ApiError,
  type AccountResponse,
  type BillingCycle,
  type BillsListResponse,
  type BudgetsListResponse,
  type CreditCardsSummaryResponse,
  type SubscriptionsSummaryResponse,
} from "@/lib/api-client";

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

const inputStyle = {
  backgroundColor: "var(--surface-muted)",
  borderColor: "var(--border)",
  color: "var(--text)",
};

export function CreditCardsPanel({
  currency,
  onChanged,
}: {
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
      {error && (
        <p className="rounded-lg px-4 py-2 text-sm" style={{ backgroundColor: "var(--err-bg)", color: "var(--err-text)" }}>
          {error}
        </p>
      )}

      {data && (
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { label: "Total Credit Limit", val: fmt(data.total_limit, currency) },
            { label: "Total Outstanding", val: fmt(data.total_outstanding, currency) },
            { label: "Overall Utilization", val: `${data.overall_utilization_pct}%` },
          ].map((m) => (
            <div key={m.label} className="rounded-xl border p-4" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
              <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>{m.label}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{m.val}</p>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border p-5 lg:col-span-2" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Credit Cards</h3>
          <div className="mt-4 space-y-3">
            {data?.cards.map((card) => (
              <div key={card.id} className="rounded-lg border p-4" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">{card.issuer} {card.card_name} ••{card.last4}</p>
                    <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                      Billing day {card.billing_day} · Due day {card.due_day}
                    </p>
                  </div>
                  <div className="text-right tabular-nums">
                    <p className="font-bold">{fmt(card.current_outstanding, card.currency)}</p>
                    <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                      of {fmt(card.credit_limit, card.currency)} ({card.utilization_pct}%)
                    </p>
                  </div>
                </div>
                <div className="mt-2 h-2 w-full rounded-full overflow-hidden" style={{ backgroundColor: "var(--border)" }}>
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.min(100, Number(card.utilization_pct))}%`,
                      backgroundColor: Number(card.utilization_pct) > 70 ? "var(--err-text)" : "var(--accent)",
                    }}
                  />
                </div>
              </div>
            ))}
            {data && data.cards.length === 0 && (
              <p className="py-4 text-sm" style={{ color: "var(--text-muted)" }}>No credit cards added yet.</p>
            )}
          </div>
        </div>

        <form onSubmit={(e) => void handleCreate(e)} className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Add Credit Card</h3>
          <input required placeholder="Issuer (e.g. HDFC)" value={issuer} onChange={(e) => setIssuer(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <input required placeholder="Card name (e.g. Regalia)" value={cardName} onChange={(e) => setCardName(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <div className="grid grid-cols-2 gap-2">
            <input required maxLength={4} minLength={4} placeholder="Last 4" value={last4} onChange={(e) => setLast4(e.target.value)} className="rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
            <input required type="number" min="1" step="0.01" placeholder="Credit limit" value={limit} onChange={(e) => setLimit(e.target.value)} className="rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input required type="number" min="1" max="28" placeholder="Billing day" value={billingDay} onChange={(e) => setBillingDay(e.target.value)} className="rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
            <input required type="number" min="1" max="28" placeholder="Due day" value={dueDay} onChange={(e) => setDueDay(e.target.value)} className="rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
          </div>
          <button type="submit" className="w-full rounded-lg py-2 text-sm font-semibold cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>
            Add Card
          </button>
        </form>
      </div>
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
      {error && (
        <p className="rounded-lg px-4 py-2 text-sm" style={{ backgroundColor: "var(--err-bg)", color: "var(--err-text)" }}>
          {error}
        </p>
      )}
      {data && (
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { label: "Active Subscriptions", val: String(data.active_count) },
            { label: "Monthly Commitment", val: fmt(data.monthly_total, currency) },
            { label: "Annual Commitment", val: fmt(data.annual_total, currency) },
          ].map((m) => (
            <div key={m.label} className="rounded-xl border p-4" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
              <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>{m.label}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{m.val}</p>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border p-5 lg:col-span-2" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Subscriptions</h3>
          <div className="mt-4 space-y-2">
            {data?.subscriptions.map((sub) => (
              <div key={sub.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
                <div>
                  <span className="font-semibold">{sub.provider}</span>
                  <span className="ml-2 text-xs" style={{ color: "var(--text-muted)" }}>
                    {sub.billing_cycle} · {sub.status} · renews {sub.next_renewal_date}
                  </span>
                  {sub.price_changed && sub.last_amount && (
                    <span className="ml-2 text-xs font-medium" style={{ color: "var(--warn-text)" }}>
                      (was {fmt(sub.last_amount, sub.currency)})
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-semibold tabular-nums">{fmt(sub.amount, sub.currency)}</span>
                  <button
                    type="button"
                    onClick={() => void toggleStatus(sub.id, sub.status === "active" ? "cancelled" : "active")}
                    className="text-xs underline cursor-pointer"
                    style={{ color: sub.status === "active" ? "var(--err-text)" : "var(--accent)" }}
                  >
                    {sub.status === "active" ? "Cancel" : "Reactivate"}
                  </button>
                </div>
              </div>
            ))}
            {data && data.subscriptions.length === 0 && (
              <p className="py-4 text-sm" style={{ color: "var(--text-muted)" }}>No subscriptions tracked yet.</p>
            )}
          </div>
        </div>

        <form id="create-subscription-form" onSubmit={(e) => void handleCreate(e)} className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Add Subscription</h3>
          <input required placeholder="Provider (e.g. Netflix)" value={provider} onChange={(e) => setProvider(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <input required type="number" step="0.01" min="0.01" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
          <select value={cycle} onChange={(e) => setCycle(e.target.value as BillingCycle)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
            <option value="annual">Annual</option>
          </select>
          <input required type="date" value={renewal} onChange={(e) => setRenewal(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <button type="submit" className="w-full rounded-lg py-2 text-sm font-semibold cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>
            Save Subscription
          </button>
        </form>
      </div>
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
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="rounded-xl border p-5 lg:col-span-2" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
        <h3 className="text-base font-semibold">Budgets (Ledger-Computed Spend)</h3>
        {error && (
          <p className="mt-3 rounded-lg px-3 py-2 text-xs" style={{ backgroundColor: "var(--err-bg)", color: "var(--err-text)" }}>
            {error}
          </p>
        )}
        <div className="mt-4 space-y-3">
          {data?.budgets.map((b) => (
            <div key={b.id} className="rounded-lg border p-4" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <div>
                  <span className="font-semibold">{b.name}</span>
                  <span className="ml-2 text-xs" style={{ color: "var(--text-muted)" }}>
                    {b.start_date} to {b.end_date}
                  </span>
                </div>
                <span className="font-semibold tabular-nums" style={{ color: b.is_over_budget ? "var(--err-text)" : "var(--text)" }}>
                  {fmt(b.spent_amount, b.currency)} / {fmt(b.amount_limit, b.currency)} ({b.utilization_pct}%)
                </span>
              </div>
              <div className="mt-2 h-2 w-full rounded-full overflow-hidden" style={{ backgroundColor: "var(--border)" }}>
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.min(100, Number(b.utilization_pct))}%`,
                    backgroundColor: b.is_over_budget ? "var(--err-text)" : "var(--accent)",
                  }}
                />
              </div>
            </div>
          ))}
          {data && data.budgets.length === 0 && (
            <p className="py-4 text-sm" style={{ color: "var(--text-muted)" }}>No budgets configured yet.</p>
          )}
        </div>
      </div>

      <form onSubmit={(e) => void handleCreate(e)} className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
        <h3 className="text-base font-semibold">New Budget</h3>
        <input required placeholder="Budget name" value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
        <input required type="number" step="0.01" min="0.01" placeholder="Limit amount" value={limit} onChange={(e) => setLimit(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
        <select value={expenseAccountId} onChange={(e) => setExpenseAccountId(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
          <option value="">All expense accounts</option>
          {expenseAccounts.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
        <div className="grid grid-cols-2 gap-2">
          <input required type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="rounded-lg border px-3 py-2 text-xs" style={inputStyle} />
          <input required type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="rounded-lg border px-3 py-2 text-xs" style={inputStyle} />
        </div>
        <button type="submit" className="w-full rounded-lg py-2 text-sm font-semibold cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>
          Create Budget
        </button>
      </form>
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
      {error && (
        <p className="rounded-lg px-4 py-2 text-sm" style={{ backgroundColor: "var(--err-bg)", color: "var(--err-text)" }}>
          {error}
        </p>
      )}

      {data && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border p-4" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
            <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Upcoming / Overdue Total</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{fmt(data.upcoming_total, currency)}</p>
          </div>
          <div className="rounded-xl border p-4" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
            <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Overdue Bills</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{data.overdue_count}</p>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border p-5 lg:col-span-2 space-y-4" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">Bills &amp; EMIs</h3>
            <div className="flex flex-wrap gap-2">
              <select value={paySourceId} onChange={(e) => setPaySourceId(e.target.value)} className="rounded-lg border px-2 py-1 text-xs" style={inputStyle}>
                <option value="">Pay from account...</option>
                {assetOrLiability.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
              <select value={payExpenseId} onChange={(e) => setPayExpenseId(e.target.value)} className="rounded-lg border px-2 py-1 text-xs" style={inputStyle}>
                <option value="">Expense account...</option>
                {expenseAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-2">
            {data?.bills.map((bill) => (
              <div key={bill.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
                <div>
                  <span className="font-semibold">{bill.title}</span>
                  <span className="ml-2 text-xs font-medium" style={{ color: bill.status === "overdue" ? "var(--err-text)" : "var(--text-muted)" }}>
                    {bill.category} · {bill.status} · due {bill.due_date} · {bill.recurrence.replace("_", " ")}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-semibold tabular-nums">{fmt(bill.amount, bill.currency)}</span>
                  {bill.status !== "paid" && (
                    <button
                      type="button"
                      onClick={() => void handlePay(bill.id)}
                      className="rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer"
                      style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
                    >
                      Pay
                    </button>
                  )}
                </div>
              </div>
            ))}
            {data && data.bills.length === 0 && (
              <p className="py-4 text-sm" style={{ color: "var(--text-muted)" }}>No bills scheduled yet.</p>
            )}
          </div>
        </div>

        <form id="create-bill-form" onSubmit={(e) => void handleCreate(e)} className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Add Bill / EMI</h3>
          <input required placeholder="Title (e.g. Home Rent)" value={title} onChange={(e) => setTitle(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <input required type="number" step="0.01" min="0.01" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
          <div className="grid grid-cols-2 gap-2">
            <select value={category} onChange={(e) => setCategory(e.target.value)} className="rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
              <option value="utility">Utility</option>
              <option value="rent">Rent</option>
              <option value="emi">EMI</option>
              <option value="insurance">Insurance</option>
              <option value="tax">Tax</option>
              <option value="other">Other</option>
            </select>
            <select value={recurrence} onChange={(e) => setRecurrence(e.target.value as "one_time" | "monthly" | "quarterly" | "annual")} className="rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
              <option value="one_time">One-time</option>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="annual">Annual</option>
            </select>
          </div>
          <input required type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <button type="submit" className="w-full rounded-lg py-2 text-sm font-semibold cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>
            Schedule Bill
          </button>
        </form>
      </div>
    </div>
  );
}
