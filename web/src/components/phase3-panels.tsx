"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Landmark, Plus, Shield, TrendingUp } from "lucide-react";
import {
  apiClient,
  ApiError,
  type LoansSummaryResponse,
  type PoliciesSummaryResponse,
  type PortfolioSummaryResponse,
  type TaxSummaryResponse,
} from "@/lib/api-client";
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
  const [assetClass, setAssetClass] = useState("mutual_fund");
  const [qty, setQty] = useState("");
  const [avgCost, setAvgCost] = useState("");
  const [currPrice, setCurrPrice] = useState("");
  const [source, setSource] = useState("manual");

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

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createHolding({
        name,
        asset_class: assetClass,
        quantity: qty,
        average_cost: avgCost,
        current_price: currPrice || avgCost,
        valuation_source: source,
        currency,
      });
      setName("");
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
        <div className="grid gap-4 sm:grid-cols-3">
          <MetricCard label="Cost basis" value={fmt(data.total_cost_basis, currency)} />
          <MetricCard label="Current value" value={fmt(data.total_current_value, currency)} />
          <MetricCard
            label="Unrealized gain"
            value={fmt(data.total_unrealized_gain, currency)}
            tone={Number(data.total_unrealized_gain) >= 0 ? "positive" : "negative"}
          />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title="Holdings"
          subtitle="Valuation source clearly distinguishes manual, estimated, and market prices"
          className="lg:col-span-2"
          noPadding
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
                  </div>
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
    </div>
  );
}

export function LoansPanel({ currency, onChanged }: { currency: string; onChanged: () => Promise<void> }) {
  const [data, setData] = useState<LoansSummaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lender, setLender] = useState("");
  const [loanName, setLoanName] = useState("");
  const [loanType, setLoanType] = useState("home");
  const [principal, setPrincipal] = useState("");
  const [rate, setRate] = useState("");
  const [tenure, setTenure] = useState("60");
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));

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
                  <div className="text-right">
                    <p className="num-tabular font-semibold" style={{ color: "var(--text)" }}>
                      {fmt(loan.outstanding_principal, loan.currency)}
                    </p>
                    <p className="num-tabular text-xs" style={{ color: "var(--text-muted)" }}>
                      EMI {fmt(loan.emi_amount, loan.currency)}
                    </p>
                  </div>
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
    </div>
  );
}

export function TaxPanel({ currency }: { currency: string }) {
  const [fy] = useState("FY2025-26");
  const [summary, setSummary] = useState<TaxSummaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recordType, setRecordType] = useState("income_salary");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");

  const load = useCallback(async () => {
    setError(null);
    try {
      setSummary((await apiClient.getTaxSummary(fy)).data);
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
          subtitle="Old vs New regime comparison with versioned rule engine"
          className="lg:col-span-2"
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
                  <div className="min-w-0">
                    <p className="truncate font-semibold" style={{ color: "var(--text)" }}>
                      {p.insurer} — {p.policy_name}
                    </p>
                    <p className="num-tabular mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                      {p.policy_type.replace("_", " ")} · {p.policy_number_masked} · Renews {p.renewal_date}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="num-tabular font-semibold" style={{ color: "var(--text)" }}>
                      {fmt(p.sum_assured, p.currency)}
                    </p>
                    <p className="num-tabular text-xs" style={{ color: "var(--text-muted)" }}>
                      {fmt(p.annualized_premium, p.currency)}/yr
                    </p>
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
    </div>
  );
}
