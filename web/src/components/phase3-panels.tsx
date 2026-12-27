"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Landmark, Plus, Shield, TrendingUp } from "lucide-react";
import {
  apiClient,
  ApiError,
  type AccountResponse,
  type LoanScheduleResponse,
  type LoansSummaryResponse,
  type PoliciesSummaryResponse,
  type PortfolioSummaryResponse,
  type TaxRecordResponse,
  type TaxSummaryResponse,
} from "@/lib/api-client";
import { useBulkSelection } from "@/lib/use-bulk-selection";
import { BulkActionToolbar, BulkConfirmModal, SelectionToggleButton } from "./ui/bulk-action-bar";
import { AllocationBar } from "./ui/charts";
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

export function InvestmentsPanel({ currency }: { currency: string }) {
  const [data, setData] = useState<PortfolioSummaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [assetClass, setAssetClass] = useState("mutual_fund");
  const [qty, setQty] = useState("");
  const [avgCost, setAvgCost] = useState("");
  const [currPrice, setCurrPrice] = useState("");
  const [source, setSource] = useState("manual");

  const [txHoldingId, setTxHoldingId] = useState<string | null>(null);
  const [txAction, setTxAction] = useState<"buy" | "sell" | "dividend" | "revalue">("buy");
  const [txQty, setTxQty] = useState("");
  const [txPrice, setTxPrice] = useState("");
  const [txTotal, setTxTotal] = useState("");

  const [invBulkOpen, setInvBulkOpen] = useState(false);
  const invSel = useBulkSelection((data?.holdings ?? []).map((h) => h.id));

  const load = useCallback(async () => {
    setError(null);
    try {
      setData((await apiClient.listHoldings()).data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load investments.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleLogTx(e: FormEvent, holdingId: string) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.recordInvestmentTx(holdingId, {
        action: txAction,
        quantity: txAction === "dividend" ? "0" : txQty || "0",
        unit_price: txAction === "dividend" ? "0" : txPrice || "0",
        total_amount: txAction === "dividend" ? txTotal || "0" : undefined,
      });
      setTxHoldingId(null);
      setTxQty("");
      setTxPrice("");
      setTxTotal("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to record investment transaction.");
    }
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createHolding({
        name,
        symbol: symbol.trim() || null,
        asset_class: assetClass,
        quantity: qty,
        average_cost: avgCost,
        current_price: currPrice || avgCost,
        valuation_source: source,
        currency,
      });
      setName("");
      setSymbol("");
      setQty("");
      setAvgCost("");
      setCurrPrice("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to add holding.");
    }
  }

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <MetricCard label="Cost basis" value={fmt(data.total_cost_basis, currency)} />
            <MetricCard label="Current value" value={fmt(data.total_current_value, currency)} />
            <MetricCard
              label="Unrealized gain"
              value={fmt(data.total_unrealized_gain, currency)}
              tone={Number(data.total_unrealized_gain) >= 0 ? "positive" : "negative"}
            />
          </div>
          {data.allocation.length > 0 && (
            <Panel title="Asset allocation" subtitle="Share of current portfolio value">
              <AllocationBar
                ariaLabel="Portfolio asset allocation"
                segments={data.allocation.map((s, idx) => {
                  const palette = ["#1d4ed8", "#0f766e", "#b45309", "#6d28d9", "#475569", "#0369a1"];
                  return {
                    label: s.asset_class.replace("_", " "),
                    value: Number(s.value),
                    color: palette[idx % palette.length]!,
                    formatted: fmt(s.value, currency),
                  };
                })}
              />
            </Panel>
          )}
        </>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title="Holdings"
          subtitle="Valuation source clearly distinguishes manual, estimated, and market prices"
          className="lg:col-span-2"
          noPadding
          action={
            <SelectionToggleButton
              active={invSel.selectionMode}
              onToggle={invSel.toggleMode}
              disabled={!data || data.holdings.length === 0}
            />
          }
        >
          {!data ? (
            <SkeletonRows count={3} />
          ) : data.holdings.length === 0 ? (
            <EmptyState
              icon={<TrendingUp className="h-4 w-4" strokeWidth={1.75} />}
              title="No holdings added"
              description="Add stocks, mutual funds, ETFs, deposits, or gold to track portfolio gains."
            />
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {data?.holdings.map((h) => (
                <li
                  key={h.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {invSel.selectionMode && (
                      <input
                        type="checkbox"
                        checked={invSel.selectedIds.has(h.id)}
                        onChange={() => invSel.toggle(h.id)}
                        aria-label={`Select ${h.name}`}
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-semibold" style={{ color: "var(--text)" }}>
                          {h.name}
                        </p>
                      <Badge tone={h.valuation_source === "verified_market" ? "positive" : "neutral"}>
                        {h.valuation_source.replace("_", " ")}
                      </Badge>
                    </div>
                    <p className="num-tabular mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                      {h.asset_class.replace("_", " ")} · {h.quantity} units
                    </p>
                  </div>
                  </div>
                  <div className="text-right">
                    <p className="num-tabular font-semibold" style={{ color: "var(--text)" }}>
                      {fmt(h.current_value, h.currency)}
                    </p>
                    <p
                      className="num-tabular text-xs font-medium"
                      style={{
                        color: Number(h.unrealized_gain) >= 0 ? "var(--pos-text)" : "var(--neg-text)",
                      }}
                    >
                      {fmt(h.unrealized_gain, h.currency)} ({h.unrealized_gain_pct}%)
                    </p>
                    <div className="mt-1 flex items-center justify-end gap-1">
                      {h.symbol && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={() =>
                            void (async () => {
                              setError(null);
                              try {
                                await apiClient.refreshHoldingPrice(h.id);
                                await load();
                              } catch (err) {
                                setError(err instanceof ApiError ? err.message : "Could not refresh quote.");
                              }
                            })()
                          }
                        >
                          Refresh quote
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => setTxHoldingId(txHoldingId === h.id ? null : h.id)}
                      >
                        {txHoldingId === h.id ? "Close" : "Log tx"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() =>
                          void (async () => {
                            if (!window.confirm(`Delete holding "${h.name}"?`)) return;
                            await apiClient.deleteHolding(h.id);
                            await load();
                          })()
                        }
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                  {txHoldingId === h.id && (
                    <form
                      onSubmit={(e) => void handleLogTx(e, h.id)}
                      className="mt-2 grid w-full gap-2 rounded-lg border p-3 sm:grid-cols-4"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        borderColor: "var(--border)",
                      }}
                    >
                      <Select
                        value={txAction}
                        onChange={(e) =>
                          setTxAction(e.target.value as "buy" | "sell" | "dividend" | "revalue")
                        }
                        className="h-8 text-xs"
                      >
                        <option value="buy">Buy</option>
                        <option value="sell">Sell</option>
                        <option value="dividend">Dividend</option>
                        <option value="revalue">Revalue</option>
                      </Select>
                      {txAction === "dividend" ? (
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          placeholder="Amount"
                          value={txTotal}
                          onChange={(e) => setTxTotal(e.target.value)}
                          className="num-tabular h-8 text-xs sm:col-span-2"
                        />
                      ) : (
                        <>
                          <Input
                            type="number"
                            step="0.0001"
                            min="0"
                            required
                            placeholder="Qty"
                            value={txQty}
                            onChange={(e) => setTxQty(e.target.value)}
                            className="num-tabular h-8 text-xs"
                          />
                          <Input
                            type="number"
                            step="0.01"
                            min="0"
                            required
                            placeholder="Unit price"
                            value={txPrice}
                            onChange={(e) => setTxPrice(e.target.value)}
                            className="num-tabular h-8 text-xs"
                          />
                        </>
                      )}
                      <Button size="sm" type="submit" className="h-8">
                        Save
                      </Button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Add holding" subtitle="Record a new investment position">
          <form id="create-holding-form" onSubmit={(e) => void handleCreate(e)} className="space-y-3.5">
            <FormField label="Holding name" htmlFor="inv-name">
              <Input
                id="inv-name"
                required
                placeholder="e.g. Nifty 50 ETF"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </FormField>
            <FormField label="Ticker / AMFI code (optional)" htmlFor="inv-symbol">
              <Input
                id="inv-symbol"
                placeholder="e.g. RELIANCE.NS or 120716"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
              />
            </FormField>
            <FormField label="Asset class" htmlFor="inv-class">
              <Select id="inv-class" value={assetClass} onChange={(e) => setAssetClass(e.target.value)}>
                <option value="stock">Stock</option>
                <option value="mutual_fund">Mutual fund</option>
                <option value="etf">ETF</option>
                <option value="fixed_deposit">Fixed deposit</option>
                <option value="epf">EPF</option>
                <option value="ppf">PPF</option>
                <option value="nps">NPS</option>
                <option value="gold">Gold</option>
                <option value="real_estate">Real estate</option>
                <option value="other">Other</option>
              </Select>
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Quantity" htmlFor="inv-qty">
                <Input
                  id="inv-qty"
                  required
                  type="number"
                  step="0.0001"
                  min="0"
                  placeholder="10"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  className="num-tabular"
                />
              </FormField>
              <FormField label="Avg cost" htmlFor="inv-cost">
                <Input
                  id="inv-cost"
                  required
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="250"
                  value={avgCost}
                  onChange={(e) => setAvgCost(e.target.value)}
                  className="num-tabular"
                />
              </FormField>
            </div>
            <FormField label="Current price (optional)" htmlFor="inv-price">
              <Input
                id="inv-price"
                type="number"
                step="0.01"
                min="0"
                placeholder="Defaults to avg cost"
                value={currPrice}
                onChange={(e) => setCurrPrice(e.target.value)}
                className="num-tabular"
              />
            </FormField>
            <FormField label="Valuation source" htmlFor="inv-source">
              <Select id="inv-source" value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="manual">Manual valuation</option>
                <option value="estimated">Estimated</option>
                <option value="verified_market">Verified market</option>
              </Select>
            </FormField>
            <Button
              type="submit"
              className="w-full"
              icon={<Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
            >
              Save holding
            </Button>
          </form>
        </Panel>
      </div>
      <BulkActionToolbar
        count={invSel.count}
        allPageSelected={invSel.allPageSelected}
        onTogglePage={invSel.togglePage}
        onClear={invSel.clear}
        actions={[
          {
            id: "delete",
            label: "Delete selected",
            variant: "danger",
            onClick: () => setInvBulkOpen(true),
          },
        ]}
      />
      <BulkConfirmModal
        open={invBulkOpen}
        resourceType="investments"
        action="delete"
        ids={invSel.idsArray}
        onClose={() => setInvBulkOpen(false)}
        onCompleted={() => {
          invSel.exitMode();
          void load();
        }}
      />
    </div>
  );
}

export function LoansPanel({
  accounts = [],
  currency,
  onChanged,
}: {
  accounts?: AccountResponse[];
  currency: string;
  onChanged: () => Promise<void>;
}) {
  const [data, setData] = useState<LoansSummaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lender, setLender] = useState("");
  const [loanName, setLoanName] = useState("");
  const [loanType, setLoanType] = useState("home");
  const [principal, setPrincipal] = useState("");
  const [rate, setRate] = useState("");
  const [tenure, setTenure] = useState("60");
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));

  const [expandedLoanId, setExpandedLoanId] = useState<string | null>(null);
  const [schedules, setSchedules] = useState<Record<string, LoanScheduleResponse>>({});
  const [repPrincipal, setRepPrincipal] = useState("");
  const [repInterest, setRepInterest] = useState("");
  const assetAccounts = accounts.filter((a) => a.account_type === "asset" && a.is_active);
  const [repSourceId, setRepSourceId] = useState(assetAccounts[0]?.id ?? "");
  const [loanBulkOpen, setLoanBulkOpen] = useState(false);
  const loanSel = useBulkSelection((data?.loans ?? []).map((l) => l.id));

  async function toggleSchedule(loanId: string) {
    if (expandedLoanId === loanId) {
      setExpandedLoanId(null);
      return;
    }
    setExpandedLoanId(loanId);
    try {
      const res = await apiClient.getLoanSchedule(loanId);
      setSchedules((prev) => ({ ...prev, [loanId]: res.data }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load amortization schedule.");
    }
  }

  async function handleRepay(e: FormEvent, loanId: string) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.recordLoanRepayment(loanId, {
        payment_date: new Date().toISOString().slice(0, 10),
        principal_component: repPrincipal,
        interest_component: repInterest || "0",
        source_account_id: repSourceId || assetAccounts[0]?.id || null,
      });
      setRepPrincipal("");
      setRepInterest("");
      const res = await apiClient.getLoanSchedule(loanId);
      setSchedules((prev) => ({ ...prev, [loanId]: res.data }));
      await load();
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to record repayment.");
    }
  }

  const load = useCallback(async () => {
    setError(null);
    try {
      setData((await apiClient.listLoans()).data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load loans.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createLoan({
        lender,
        loan_name: loanName,
        loan_type: loanType,
        principal_amount: principal,
        annual_interest_rate: rate,
        tenure_months: Number(tenure),
        currency,
        start_date: startDate,
      });
      setLender("");
      setLoanName("");
      setPrincipal("");
      setRate("");
      await load();
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to add loan.");
    }
  }

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {data && (
        <div className="grid gap-4 sm:grid-cols-2">
          <MetricCard
            label="Total loan outstanding"
            value={fmt(data.total_outstanding, currency)}
            tone={Number(data.total_outstanding) > 0 ? "negative" : "neutral"}
          />
          <MetricCard label="Total monthly EMI" value={fmt(data.total_monthly_emi, currency)} />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title="Loans & liabilities"
          subtitle="Principal balances, rates, tenures, and EMIs"
          className="lg:col-span-2"
          noPadding
          action={
            <SelectionToggleButton
              active={loanSel.selectionMode}
              onToggle={loanSel.toggleMode}
              disabled={!data || data.loans.length === 0}
            />
          }
        >
          {!data ? (
            <SkeletonRows count={3} />
          ) : data.loans.length === 0 ? (
            <EmptyState
              icon={<Landmark className="h-4 w-4" strokeWidth={1.75} />}
              title="No loans added"
              description="Track home, vehicle, education, or personal loans and EMI schedules."
            />
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {data?.loans.map((loan) => (
                <li
                  key={loan.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {loanSel.selectionMode && (
                      <input
                        type="checkbox"
                        checked={loanSel.selectedIds.has(loan.id)}
                        onChange={() => loanSel.toggle(loan.id)}
                        aria-label={`Select ${loan.loan_name}`}
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-semibold" style={{ color: "var(--text)" }}>
                          {loan.lender} {loan.loan_name}
                        </p>
                        <Badge>{loan.status}</Badge>
                      </div>
                      <p className="num-tabular mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                        {loan.loan_type} · {loan.annual_interest_rate}% · {loan.tenure_months} mo
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="num-tabular font-semibold" style={{ color: "var(--text)" }}>
                      {fmt(loan.outstanding_principal, loan.currency)}
                    </p>
                    <p className="num-tabular text-xs" style={{ color: "var(--text-muted)" }}>
                      EMI {fmt(loan.emi_amount, loan.currency)}
                    </p>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="mt-1 h-7 px-2 text-xs"
                      onClick={() => void toggleSchedule(loan.id)}
                    >
                      {expandedLoanId === loan.id ? "Hide schedule" : "Schedule & pay"}
                    </Button>
                  </div>
                  {expandedLoanId === loan.id && (
                    <div
                      className="mt-2 w-full space-y-3 rounded-lg border p-3"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        borderColor: "var(--border)",
                      }}
                    >
                      <form
                        onSubmit={(e) => void handleRepay(e, loan.id)}
                        className="grid gap-2 sm:grid-cols-4"
                      >
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          placeholder="Principal"
                          value={repPrincipal}
                          onChange={(e) => setRepPrincipal(e.target.value)}
                          className="num-tabular h-8 text-xs"
                        />
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Interest"
                          value={repInterest}
                          onChange={(e) => setRepInterest(e.target.value)}
                          className="num-tabular h-8 text-xs"
                        />
                        <Select
                          value={repSourceId || assetAccounts[0]?.id || ""}
                          onChange={(e) => setRepSourceId(e.target.value)}
                          className="h-8 text-xs"
                        >
                          <option value="">Track only (no bank debit)</option>
                          {assetAccounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </Select>
                        <Button size="sm" type="submit" className="h-8">
                          Record EMI
                        </Button>
                      </form>
                      {schedules[loan.id] && (
                        <div className="space-y-1.5">
                          <p className="num-tabular text-xs" style={{ color: "var(--text-secondary)" }}>
                            Total interest: {fmt(schedules[loan.id]!.total_interest, loan.currency)} · Total payable:{" "}
                            {fmt(schedules[loan.id]!.total_payable, loan.currency)}
                          </p>
                          <div className="overflow-x-auto rounded border" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}>
                            <table className="w-full text-left text-xs">
                              <thead>
                                <tr style={{ borderBottom: "1px solid var(--border)", color: "var(--text-muted)" }}>
                                  <th className="px-2.5 py-1.5">#</th>
                                  <th className="px-2.5 py-1.5">Date</th>
                                  <th className="px-2.5 py-1.5 text-right">Principal</th>
                                  <th className="px-2.5 py-1.5 text-right">Interest</th>
                                  <th className="px-2.5 py-1.5 text-right">Closing</th>
                                </tr>
                              </thead>
                              <tbody>
                                {schedules[loan.id]!.schedule.slice(0, 6).map((row) => (
                                  <tr key={row.installment_number} style={{ borderBottom: "1px solid var(--border)" }}>
                                    <td className="num-tabular px-2.5 py-1.5">{row.installment_number}</td>
                                    <td className="num-tabular px-2.5 py-1.5">{row.payment_date}</td>
                                    <td className="num-tabular px-2.5 py-1.5 text-right">{fmt(row.principal_component, loan.currency)}</td>
                                    <td className="num-tabular px-2.5 py-1.5 text-right">{fmt(row.interest_component, loan.currency)}</td>
                                    <td className="num-tabular px-2.5 py-1.5 text-right">{fmt(row.closing_balance, loan.currency)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Add loan" subtitle="Record principal, rate, and tenure">
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-3.5">
            <FormField label="Lender" htmlFor="loan-lender">
              <Input
                id="loan-lender"
                required
                placeholder="e.g. SBI"
                value={lender}
                onChange={(e) => setLender(e.target.value)}
              />
            </FormField>
            <FormField label="Loan name" htmlFor="loan-name">
              <Input
                id="loan-name"
                required
                placeholder="e.g. Home loan"
                value={loanName}
                onChange={(e) => setLoanName(e.target.value)}
              />
            </FormField>
            <FormField label="Loan type" htmlFor="loan-type">
              <Select id="loan-type" value={loanType} onChange={(e) => setLoanType(e.target.value)}>
                <option value="home">Home</option>
                <option value="vehicle">Vehicle</option>
                <option value="personal">Personal</option>
                <option value="education">Education</option>
                <option value="gold">Gold</option>
                <option value="other">Other</option>
              </Select>
            </FormField>
            <FormField label="Principal amount" htmlFor="loan-principal">
              <Input
                id="loan-principal"
                required
                type="number"
                step="0.01"
                min="1"
                placeholder="2500000"
                value={principal}
                onChange={(e) => setPrincipal(e.target.value)}
                className="num-tabular"
              />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Annual rate (%)" htmlFor="loan-rate">
                <Input
                  id="loan-rate"
                  required
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="8.5"
                  value={rate}
                  onChange={(e) => setRate(e.target.value)}
                  className="num-tabular"
                />
              </FormField>
              <FormField label="Tenure (mo)" htmlFor="loan-tenure">
                <Input
                  id="loan-tenure"
                  required
                  type="number"
                  min="1"
                  max="600"
                  value={tenure}
                  onChange={(e) => setTenure(e.target.value)}
                  className="num-tabular"
                />
              </FormField>
            </div>
            <FormField label="Start date" htmlFor="loan-start">
              <Input
                id="loan-start"
                required
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </FormField>
            <Button
              type="submit"
              className="w-full"
              icon={<Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
            >
              Create loan
            </Button>
          </form>
        </Panel>
      </div>
      <BulkActionToolbar
        count={loanSel.count}
        allPageSelected={loanSel.allPageSelected}
        onTogglePage={loanSel.togglePage}
        onClear={loanSel.clear}
        actions={[
          {
            id: "archive",
            label: "Archive / close selected",
            variant: "danger",
            onClick: () => setLoanBulkOpen(true),
          },
        ]}
      />
      <BulkConfirmModal
        open={loanBulkOpen}
        resourceType="loans"
        action="archive"
        ids={loanSel.idsArray}
        onClose={() => setLoanBulkOpen(false)}
        onCompleted={() => {
          loanSel.exitMode();
          void load();
          void onChanged();
        }}
      />
    </div>
  );
}

export function TaxPanel({ currency }: { currency: string }) {
  const [fy, setFy] = useState("FY2025-26");
  const [summary, setSummary] = useState<TaxSummaryResponse | null>(null);
  const [records, setRecords] = useState<TaxRecordResponse[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [recordType, setRecordType] = useState("income_salary");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [taxBulkOpen, setTaxBulkOpen] = useState(false);
  const taxSel = useBulkSelection(records.map((r) => r.id));

  const load = useCallback(async () => {
    setError(null);
    try {
      const [sumRes, recRes] = await Promise.all([
        apiClient.getTaxSummary(fy),
        apiClient.listTaxRecords(fy),
      ]);
      setSummary(sumRes.data);
      setRecords(recRes.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load tax summary.");
    }
  }, [fy]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createTaxRecord({
        financial_year: fy,
        record_type: recordType,
        title,
        amount,
        currency,
      });
      setTitle("");
      setAmount("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to add tax record.");
    }
  }

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title={`Indian tax summary (${fy})`}
          subtitle="Old vs New regime comparison with Sec 87A rebate, marginal relief & STCG/LTCG"
          className="lg:col-span-2"
          action={
            <Select value={fy} onChange={(e) => setFy(e.target.value)} className="h-8 w-32 text-xs">
              <option value="FY2024-25">FY2024-25</option>
              <option value="FY2025-26">FY2025-26</option>
              <option value="FY2026-27">FY2026-27</option>
            </Select>
          }
        >
          {!summary ? (
            <SkeletonRows count={3} />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <MetricCard label="Gross income" value={fmt(summary.gross_income, currency)} />
              <MetricCard label="Rule version" value={summary.rule_version} />
              <MetricCard
                label="New regime tax (incl. 4% cess)"
                value={fmt(summary.new_regime_tax, currency)}
              />
              <MetricCard
                label="Old regime tax (incl. 4% cess)"
                value={fmt(summary.old_regime_tax, currency)}
              />
              <MetricCard
                label="Recommended regime"
                value={summary.recommended_regime}
                tone="info"
              />
              <MetricCard
                label="Net tax payable (after TDS)"
                value={fmt(summary.net_tax_payable, currency)}
                tone={Number(summary.net_tax_payable) > 0 ? "warning" : "positive"}
              />
            </div>
          )}
        </Panel>

        <Panel title="Add tax record" subtitle={`Logged under ${fy}`}>
          <form onSubmit={(e) => void handleAdd(e)} className="space-y-3.5">
            <FormField label="Record type" htmlFor="tax-type">
              <Select id="tax-type" value={recordType} onChange={(e) => setRecordType(e.target.value)}>
                <option value="income_salary">Salary income</option>
                <option value="capital_gain_stcg">STCG (u/s 111A · 20%)</option>
                <option value="capital_gain_ltcg">LTCG (u/s 112A · 12.5% &gt; ₹1.25L)</option>
                <option value="deduction_80c">Deduction 80C</option>
                <option value="deduction_80d">Deduction 80D</option>
                <option value="deduction_nps">NPS 80CCD(1B)</option>
                <option value="hra">HRA exemption</option>
                <option value="tds">TDS paid</option>
                <option value="advance_tax">Advance tax</option>
              </Select>
            </FormField>
            <FormField label="Title" htmlFor="tax-title">
              <Input
                id="tax-title"
                required
                placeholder="e.g. Form 16 annual salary"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </FormField>
            <FormField label="Amount" htmlFor="tax-amount">
              <Input
                id="tax-amount"
                required
                type="number"
                step="0.01"
                min="0"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="num-tabular"
              />
            </FormField>
            <Button
              type="submit"
              className="w-full"
              icon={<Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
            >
              Save record
            </Button>
          </form>
        </Panel>
      </div>

      <Panel
        title={`Tax records (${records.length})`}
        subtitle={`Saved entries for ${fy}`}
        noPadding
        action={
          <SelectionToggleButton
            active={taxSel.selectionMode}
            onToggle={taxSel.toggleMode}
            disabled={records.length === 0}
          />
        }
      >
        {records.length === 0 ? (
          <p className="p-5 text-xs" style={{ color: "var(--text-muted)" }}>
            No tax records logged for {fy} yet.
          </p>
        ) : (
          <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
            {records.map((rec) => (
              <li
                key={rec.id}
                className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm"
                style={{ borderColor: "var(--border)" }}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {taxSel.selectionMode && (
                    <input
                      type="checkbox"
                      checked={taxSel.selectedIds.has(rec.id)}
                      onChange={() => taxSel.toggle(rec.id)}
                      aria-label={`Select ${rec.title}`}
                      className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-medium" style={{ color: "var(--text)" }}>
                      {rec.title}
                    </p>
                    <p className="text-xs capitalize" style={{ color: "var(--text-muted)" }}>
                      {rec.record_type.replaceAll("_", " ")}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="num-tabular font-semibold" style={{ color: "var(--text)" }}>
                    {fmt(rec.amount, rec.currency)}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      void (async () => {
                        if (!window.confirm(`Delete tax record "${rec.title}"?`)) return;
                        await apiClient.deleteTaxRecord(rec.id);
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
      <BulkActionToolbar
        count={taxSel.count}
        allPageSelected={taxSel.allPageSelected}
        onTogglePage={taxSel.togglePage}
        onClear={taxSel.clear}
        actions={[
          {
            id: "delete",
            label: "Delete selected",
            variant: "danger",
            onClick: () => setTaxBulkOpen(true),
          },
        ]}
      />
      <BulkConfirmModal
        open={taxBulkOpen}
        resourceType="tax_records"
        action="delete"
        ids={taxSel.idsArray}
        onClose={() => setTaxBulkOpen(false)}
        onCompleted={() => {
          taxSel.exitMode();
          void load();
        }}
      />
    </div>
  );
}

export function InsurancePanel({ currency }: { currency: string }) {
  const [data, setData] = useState<PoliciesSummaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [insurer, setInsurer] = useState("");
  const [policyName, setPolicyName] = useState("");
  const [maskedNo, setMaskedNo] = useState("");
  const [policyType, setPolicyType] = useState("health");
  const [sumAssured, setSumAssured] = useState("");
  const [premium, setPremium] = useState("");
  const [renewalDate, setRenewalDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [insBulkOpen, setInsBulkOpen] = useState(false);
  const insSel = useBulkSelection((data?.policies ?? []).map((p) => p.id));

  const load = useCallback(async () => {
    setError(null);
    try {
      setData((await apiClient.listPolicies()).data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load policies.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createPolicy({
        insurer,
        policy_name: policyName,
        policy_number_masked: maskedNo,
        policy_type: policyType,
        sum_assured: sumAssured,
        premium_amount: premium,
        premium_frequency: "annual",
        start_date: new Date().toISOString().slice(0, 10),
        renewal_date: renewalDate,
        currency,
      });
      setInsurer("");
      setPolicyName("");
      setMaskedNo("");
      setSumAssured("");
      setPremium("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to add policy.");
    }
  }

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {data && (
        <div className="grid gap-4 sm:grid-cols-3">
          <MetricCard label="Total coverage" value={fmt(data.total_sum_assured, currency)} />
          <MetricCard label="Annual premiums" value={fmt(data.total_annual_premium, currency)} />
          <MetricCard
            label="Renewals (60d)"
            value={String(data.renewals_due_60d)}
            tone={data.renewals_due_60d > 0 ? "warning" : "neutral"}
          />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title="Insurance policies"
          subtitle="Coverage amounts, annualized premiums, and renewal dates"
          className="lg:col-span-2"
          noPadding
          action={
            <SelectionToggleButton
              active={insSel.selectionMode}
              onToggle={insSel.toggleMode}
              disabled={!data || data.policies.length === 0}
            />
          }
        >
          {!data ? (
            <SkeletonRows count={3} />
          ) : data.policies.length === 0 ? (
            <EmptyState
              icon={<Shield className="h-4 w-4" strokeWidth={1.75} />}
              title="No policies added"
              description="Add health, term life, motor, or home insurance policies to track renewals."
            />
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {data?.policies.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {insSel.selectionMode && (
                      <input
                        type="checkbox"
                        checked={insSel.selectedIds.has(p.id)}
                        onChange={() => insSel.toggle(p.id)}
                        aria-label={`Select ${p.policy_name}`}
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="truncate font-semibold" style={{ color: "var(--text)" }}>
                        {p.insurer} — {p.policy_name}
                      </p>
                      <p className="num-tabular mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                        {p.policy_type.replace("_", " ")} · {p.policy_number_masked} · Renews {p.renewal_date}
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="num-tabular font-semibold" style={{ color: "var(--text)" }}>
                      {fmt(p.sum_assured, p.currency)}
                    </p>
                    <p className="num-tabular text-xs" style={{ color: "var(--text-muted)" }}>
                      {fmt(p.annualized_premium, p.currency)}/yr
                    </p>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="mt-1 h-7 px-2 text-xs"
                      onClick={() =>
                        void (async () => {
                          if (!window.confirm(`Delete policy "${p.policy_name}"?`)) return;
                          await apiClient.deletePolicy(p.id);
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

        <Panel title="Add policy" subtitle="Record coverage and renewal date">
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-3.5">
            <FormField label="Insurer" htmlFor="ins-insurer">
              <Input
                id="ins-insurer"
                required
                placeholder="e.g. HDFC Ergo"
                value={insurer}
                onChange={(e) => setInsurer(e.target.value)}
              />
            </FormField>
            <FormField label="Policy name" htmlFor="ins-name">
              <Input
                id="ins-name"
                required
                placeholder="e.g. Optima Secure"
                value={policyName}
                onChange={(e) => setPolicyName(e.target.value)}
              />
            </FormField>
            <FormField label="Masked policy number" htmlFor="ins-num">
              <Input
                id="ins-num"
                required
                placeholder="XXXX-1234"
                value={maskedNo}
                onChange={(e) => setMaskedNo(e.target.value)}
                className="font-code"
              />
            </FormField>
            <FormField label="Policy type" htmlFor="ins-type">
              <Select id="ins-type" value={policyType} onChange={(e) => setPolicyType(e.target.value)}>
                <option value="health">Health</option>
                <option value="term_life">Term life</option>
                <option value="motor">Motor</option>
                <option value="home">Home</option>
                <option value="travel">Travel</option>
                <option value="other">Other</option>
              </Select>
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Sum assured" htmlFor="ins-sum">
                <Input
                  id="ins-sum"
                  required
                  type="number"
                  step="0.01"
                  min="1"
                  placeholder="1000000"
                  value={sumAssured}
                  onChange={(e) => setSumAssured(e.target.value)}
                  className="num-tabular"
                />
              </FormField>
              <FormField label="Annual premium" htmlFor="ins-prem">
                <Input
                  id="ins-prem"
                  required
                  type="number"
                  step="0.01"
                  min="1"
                  placeholder="18000"
                  value={premium}
                  onChange={(e) => setPremium(e.target.value)}
                  className="num-tabular"
                />
              </FormField>
            </div>
            <FormField label="Renewal date" htmlFor="ins-renewal">
              <Input
                id="ins-renewal"
                required
                type="date"
                value={renewalDate}
                onChange={(e) => setRenewalDate(e.target.value)}
              />
            </FormField>
            <Button
              type="submit"
              className="w-full"
              icon={<Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
            >
              Save policy
            </Button>
          </form>
        </Panel>
      </div>
      <BulkActionToolbar
        count={insSel.count}
        allPageSelected={insSel.allPageSelected}
        onTogglePage={insSel.togglePage}
        onClear={insSel.clear}
        actions={[
          {
            id: "delete",
            label: "Delete selected",
            variant: "danger",
            onClick: () => setInsBulkOpen(true),
          },
        ]}
      />
      <BulkConfirmModal
        open={insBulkOpen}
        resourceType="insurance_policies"
        action="delete"
        ids={insSel.idsArray}
        onClose={() => setInsBulkOpen(false)}
        onCompleted={() => {
          insSel.exitMode();
          void load();
        }}
      />
    </div>
  );
}
