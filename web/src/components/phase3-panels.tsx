"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  apiClient,
  ApiError,
  type LoansSummaryResponse,
  type PoliciesSummaryResponse,
  type PortfolioSummaryResponse,
  type TaxSummaryResponse,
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
      {error && (
        <p className="rounded-lg px-4 py-2 text-sm" style={{ backgroundColor: "var(--err-bg)", color: "var(--err-text)" }}>{error}</p>
      )}
      {data && (
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { label: "Cost Basis", val: fmt(data.total_cost_basis, currency) },
            { label: "Current Value", val: fmt(data.total_current_value, currency) },
            { label: "Unrealized Gain", val: fmt(data.total_unrealized_gain, currency) },
          ].map((m) => (
            <div key={m.label} className="rounded-xl border p-4" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
              <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>{m.label}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{m.val}</p>
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border p-5 lg:col-span-2 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Holdings</h3>
          {data?.holdings.map((h) => (
            <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
              <div>
                <p className="font-semibold">{h.name}</p>
                <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                  {h.asset_class.replace("_", " ")} · {h.quantity} units · {h.valuation_source.replace("_", " ")}
                </p>
              </div>
              <div className="text-right tabular-nums">
                <p className="font-bold">{fmt(h.current_value, h.currency)}</p>
                <p className="text-xs" style={{ color: Number(h.unrealized_gain) >= 0 ? "var(--ok-text)" : "var(--err-text)" }}>
                  {fmt(h.unrealized_gain, h.currency)} ({h.unrealized_gain_pct}%)
                </p>
              </div>
            </div>
          ))}
          {data && data.holdings.length === 0 && (
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>No holdings added yet.</p>
          )}
        </div>
        <form id="create-holding-form" onSubmit={(e) => void handleCreate(e)} className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Add Holding</h3>
          <input required placeholder="Name (e.g. Nifty 50 ETF)" value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <select value={assetClass} onChange={(e) => setAssetClass(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
            <option value="stock">Stock</option>
            <option value="mutual_fund">Mutual Fund</option>
            <option value="etf">ETF</option>
            <option value="fixed_deposit">Fixed Deposit</option>
            <option value="epf">EPF</option>
            <option value="ppf">PPF</option>
            <option value="nps">NPS</option>
            <option value="gold">Gold</option>
            <option value="real_estate">Real Estate</option>
            <option value="other">Other</option>
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input required type="number" step="0.0001" min="0" placeholder="Quantity" value={qty} onChange={(e) => setQty(e.target.value)} className="rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
            <input required type="number" step="0.01" min="0" placeholder="Avg cost" value={avgCost} onChange={(e) => setAvgCost(e.target.value)} className="rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
          </div>
          <input type="number" step="0.01" min="0" placeholder="Current price (optional)" value={currPrice} onChange={(e) => setCurrPrice(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
          <select value={source} onChange={(e) => setSource(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
            <option value="manual">Manual valuation</option>
            <option value="estimated">Estimated</option>
            <option value="verified_market">Verified market</option>
          </select>
          <button type="submit" className="w-full rounded-lg py-2 text-sm font-semibold cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>Save Holding</button>
        </form>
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
      {error && (
        <p className="rounded-lg px-4 py-2 text-sm" style={{ backgroundColor: "var(--err-bg)", color: "var(--err-text)" }}>{error}</p>
      )}
      {data && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border p-4" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
            <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Total Loan Outstanding</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{fmt(data.total_outstanding, currency)}</p>
          </div>
          <div className="rounded-xl border p-4" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
            <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Total Monthly EMI</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{fmt(data.total_monthly_emi, currency)}</p>
          </div>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border p-5 lg:col-span-2 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Loans &amp; Liabilities</h3>
          {data?.loans.map((loan) => (
            <div key={loan.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
              <div>
                <p className="font-semibold">{loan.lender} {loan.loan_name}</p>
                <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                  {loan.loan_type} · {loan.annual_interest_rate}% · {loan.tenure_months}m · {loan.status}
                </p>
              </div>
              <div className="text-right tabular-nums">
                <p className="font-bold">{fmt(loan.outstanding_principal, loan.currency)}</p>
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>EMI {fmt(loan.emi_amount, loan.currency)}</p>
              </div>
            </div>
          ))}
          {data && data.loans.length === 0 && (
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>No loans added yet.</p>
          )}
        </div>
        <form onSubmit={(e) => void handleCreate(e)} className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Add Loan</h3>
          <input required placeholder="Lender (e.g. SBI)" value={lender} onChange={(e) => setLender(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <input required placeholder="Loan name" value={loanName} onChange={(e) => setLoanName(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <select value={loanType} onChange={(e) => setLoanType(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
            <option value="home">Home</option>
            <option value="vehicle">Vehicle</option>
            <option value="personal">Personal</option>
            <option value="education">Education</option>
            <option value="gold">Gold</option>
            <option value="other">Other</option>
          </select>
          <input required type="number" step="0.01" min="1" placeholder="Principal amount" value={principal} onChange={(e) => setPrincipal(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
          <div className="grid grid-cols-2 gap-2">
            <input required type="number" step="0.01" min="0" placeholder="Rate (%)" value={rate} onChange={(e) => setRate(e.target.value)} className="rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
            <input required type="number" min="1" max="600" placeholder="Tenure (mo)" value={tenure} onChange={(e) => setTenure(e.target.value)} className="rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
          </div>
          <input required type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <button type="submit" className="w-full rounded-lg py-2 text-sm font-semibold cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>Create Loan</button>
        </form>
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
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="rounded-xl border p-5 lg:col-span-2 space-y-4" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
        <h3 className="text-base font-semibold">Indian Tax Summary ({fy})</h3>
        {error && <p className="rounded-lg px-3 py-2 text-xs" style={{ backgroundColor: "var(--err-bg)", color: "var(--err-text)" }}>{error}</p>}
        {summary && (
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { label: "Gross Income", val: fmt(summary.gross_income, currency) },
              { label: "Rule Version", val: summary.rule_version },
              { label: "New Regime Tax (incl. 4% cess)", val: fmt(summary.new_regime_tax, currency) },
              { label: "Old Regime Tax (incl. 4% cess)", val: fmt(summary.old_regime_tax, currency) },
              { label: "Recommended Regime", val: summary.recommended_regime.toUpperCase() },
              { label: "Net Tax Payable (after TDS)", val: fmt(summary.net_tax_payable, currency) },
            ].map((row) => (
              <div key={row.label} className="rounded-lg border p-3" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>{row.label}</p>
                <p className="mt-1 font-semibold tabular-nums">{row.val}</p>
              </div>
            ))}
          </div>
        )}
      </div>
      <form onSubmit={(e) => void handleAdd(e)} className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
        <h3 className="text-base font-semibold">Add Tax Record</h3>
        <select value={recordType} onChange={(e) => setRecordType(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
          <option value="income_salary">Salary Income</option>
          <option value="deduction_80c">Deduction 80C</option>
          <option value="deduction_80d">Deduction 80D</option>
          <option value="deduction_nps">NPS 80CCD(1B)</option>
          <option value="hra">HRA Exemption</option>
          <option value="tds">TDS Paid</option>
          <option value="advance_tax">Advance Tax</option>
        </select>
        <input required placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
        <input required type="number" step="0.01" min="0" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
        <button type="submit" className="w-full rounded-lg py-2 text-sm font-semibold cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>Save Record</button>
      </form>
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
      {error && <p className="rounded-lg px-4 py-2 text-sm" style={{ backgroundColor: "var(--err-bg)", color: "var(--err-text)" }}>{error}</p>}
      {data && (
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { label: "Total Coverage", val: fmt(data.total_sum_assured, currency) },
            { label: "Annual Premiums", val: fmt(data.total_annual_premium, currency) },
            { label: "Renewals (60d)", val: String(data.renewals_due_60d) },
          ].map((m) => (
            <div key={m.label} className="rounded-xl border p-4" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
              <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>{m.label}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{m.val}</p>
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border p-5 lg:col-span-2 space-y-2" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Insurance Policies</h3>
          {data?.policies.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
              <div>
                <p className="font-semibold">{p.insurer} — {p.policy_name}</p>
                <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                  {p.policy_type.replace("_", " ")} · {p.policy_number_masked} · renews {p.renewal_date}
                </p>
              </div>
              <div className="text-right tabular-nums">
                <p className="font-bold">{fmt(p.sum_assured, p.currency)}</p>
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>{fmt(p.annualized_premium, p.currency)}/yr</p>
              </div>
            </div>
          ))}
          {data && data.policies.length === 0 && (
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>No policies added yet.</p>
          )}
        </div>
        <form onSubmit={(e) => void handleCreate(e)} className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Add Policy</h3>
          <input required placeholder="Insurer" value={insurer} onChange={(e) => setInsurer(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <input required placeholder="Policy name" value={policyName} onChange={(e) => setPolicyName(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <input required placeholder="Masked number (XXXX-1234)" value={maskedNo} onChange={(e) => setMaskedNo(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <select value={policyType} onChange={(e) => setPolicyType(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
            <option value="health">Health</option>
            <option value="term_life">Term Life</option>
            <option value="motor">Motor</option>
            <option value="home">Home</option>
            <option value="travel">Travel</option>
            <option value="other">Other</option>
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input required type="number" step="0.01" min="1" placeholder="Sum assured" value={sumAssured} onChange={(e) => setSumAssured(e.target.value)} className="rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
            <input required type="number" step="0.01" min="1" placeholder="Annual premium" value={premium} onChange={(e) => setPremium(e.target.value)} className="rounded-lg border px-3 py-2 text-sm tabular-nums" style={inputStyle} />
          </div>
          <input required type="date" value={renewalDate} onChange={(e) => setRenewalDate(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <button type="submit" className="w-full rounded-lg py-2 text-sm font-semibold cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>Save Policy</button>
        </form>
      </div>
    </div>
  );
}
