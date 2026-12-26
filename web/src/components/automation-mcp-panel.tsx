"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  apiClient,
  ApiError,
  type AutomationApprovalResponse,
  type AutomationRuleResponse,
  type AutomationRunResponse,
  type ExternalMCPResponse,
} from "@/lib/api-client";

const inputStyle = {
  backgroundColor: "var(--surface-muted)",
  borderColor: "var(--border)",
  color: "var(--text)",
};

export function AutomationMCPPanel() {
  const [rules, setRules] = useState<AutomationRuleResponse[]>([]);
  const [runs, setRuns] = useState<AutomationRunResponse[]>([]);
  const [approvals, setApprovals] = useState<AutomationApprovalResponse[]>([]);
  const [mcpConns, setMcpConns] = useState<ExternalMCPResponse[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [ruleName, setRuleName] = useState("");
  const [workflow, setWorkflow] = useState("upcoming_payments_summary");
  const [level, setLevel] = useState("suggested");
  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");

  const load = useCallback(async () => {
    setError(null);
    try {
      const [rRes, runRes, appRes, mcpRes] = await Promise.all([
        apiClient.listAutomationRules(),
        apiClient.listAutomationRuns(),
        apiClient.listAutomationApprovals(),
        apiClient.listMCPConnections(),
      ]);
      setRules(rRes.data);
      setRuns(runRes.data);
      setApprovals(appRes.data);
      setMcpConns(mcpRes.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load automation data.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAddRule(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await apiClient.createAutomationRule({
        name: ruleName,
        workflow_type: workflow,
        automation_level: level,
      });
      setRuleName("");
      setMessage("Automation rule created.");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create rule.");
    }
  }

  async function handleRun(ruleId: string) {
    setError(null);
    setMessage(null);
    try {
      const res = await apiClient.runAutomationRule(ruleId);
      setMessage(`Run finished (${res.data.status}): ${res.data.summary}`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to run rule.");
    }
  }

  async function handleToggle(rule: AutomationRuleResponse) {
    try {
      await apiClient.toggleAutomationRule(rule.id, rule.status === "active" ? "paused" : "active");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update rule.");
    }
  }

  async function handleDecide(id: string, decision: "approved" | "rejected") {
    try {
      await apiClient.decideApproval(id, decision);
      setMessage(`Approval ${decision}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to process approval.");
    }
  }

  async function handleAddMCP(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await apiClient.createMCPConnection(mcpName, mcpUrl);
      setMcpName("");
      setMcpUrl("");
      setMessage("External MCP connection allowlisted.");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to add MCP connection.");
    }
  }

  async function handleDeleteMCP(id: string) {
    try {
      await apiClient.deleteMCPConnection(id);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to delete MCP connection.");
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <p className="rounded-lg px-4 py-2 text-sm" style={{ backgroundColor: "var(--err-bg)", color: "var(--err-text)" }}>{error}</p>
      )}
      {message && (
        <p className="rounded-lg px-4 py-2 text-sm" style={{ backgroundColor: "var(--ok-bg)", color: "var(--ok-text)" }}>{message}</p>
      )}

      {/* Pending Approvals */}
      {approvals.some((a) => a.status === "pending") && (
        <section className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Pending Approval Queue</h3>
          {approvals.filter((a) => a.status === "pending").map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
              <span>{a.description}</span>
              <div className="flex gap-2">
                <button type="button" onClick={() => void handleDecide(a.id, "approved")} className="rounded px-2.5 py-1 text-xs font-semibold cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>Approve</button>
                <button type="button" onClick={() => void handleDecide(a.id, "rejected")} className="rounded px-2.5 py-1 text-xs font-semibold cursor-pointer" style={{ backgroundColor: "var(--err-bg)", color: "var(--err-text)" }}>Reject</button>
              </div>
            </div>
          ))}
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border p-5 lg:col-span-2 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Automation Rules</h3>
          {rules.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
              <div>
                <p className="font-semibold">{r.name}</p>
                <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                  {r.workflow_type.replaceAll("_", " ")} · {r.automation_level.replace("_", " ")} · {r.status}
                </p>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => void handleRun(r.id)} className="text-xs font-semibold underline cursor-pointer" style={{ color: "var(--accent)" }}>Run now</button>
                <button type="button" onClick={() => void handleToggle(r)} className="text-xs underline cursor-pointer" style={{ color: "var(--text-muted)" }}>
                  {r.status === "active" ? "Pause" : "Resume"}
                </button>
              </div>
            </div>
          ))}
          {rules.length === 0 && <p className="text-sm" style={{ color: "var(--text-muted)" }}>No automation rules configured yet.</p>}
        </div>

        <form onSubmit={(e) => void handleAddRule(e)} className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">New Automation Rule</h3>
          <input required placeholder="Rule name" value={ruleName} onChange={(e) => setRuleName(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle} />
          <select value={workflow} onChange={(e) => setWorkflow(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
            <option value="upcoming_payments_summary">Upcoming Payments Summary</option>
            <option value="budget_alert_check">Budget Alert Check</option>
            <option value="subscription_renewal_check">Subscription Renewal Check</option>
            <option value="unusual_spending_check">Unusual Spending Check</option>
            <option value="monthly_net_worth_snapshot">Monthly Net Worth Snapshot</option>
          </select>
          <select value={level} onChange={(e) => setLevel(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
            <option value="read_only">Read-only</option>
            <option value="suggested">Suggested (Requires Approval)</option>
            <option value="pre_authorized">Pre-authorized</option>
          </select>
          <button type="submit" className="w-full rounded-lg py-2 text-sm font-semibold cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>Create Rule</button>
        </form>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border p-5 space-y-2" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Recent Execution History</h3>
          {runs.slice(0, 8).map((run) => (
            <div key={run.id} className="rounded-lg border p-2.5 text-xs" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
              <span className="font-semibold">{run.status}</span> — {run.summary}
            </div>
          ))}
          {runs.length === 0 && <p className="text-xs" style={{ color: "var(--text-muted)" }}>No runs recorded yet.</p>}
        </div>

        <div className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">External MCP Allowlist (HTTPS / SSRF-Guarded)</h3>
          {mcpConns.map((c) => (
            <div key={c.id} className="flex items-center justify-between rounded-lg border p-2.5 text-xs" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
              <div>
                <p className="font-semibold">{c.name}</p>
                <p style={{ color: "var(--text-muted)" }}>{c.base_url}</p>
              </div>
              <button type="button" onClick={() => void handleDeleteMCP(c.id)} className="underline cursor-pointer" style={{ color: "var(--err-text)" }}>Remove</button>
            </div>
          ))}
          <form onSubmit={(e) => void handleAddMCP(e)} className="space-y-2 border-t pt-3" style={{ borderColor: "var(--border)" }}>
            <input required placeholder="Connection name" value={mcpName} onChange={(e) => setMcpName(e.target.value)} className="w-full rounded-lg border px-3 py-1.5 text-xs" style={inputStyle} />
            <input required type="url" placeholder="https://mcp.example.com/rpc" value={mcpUrl} onChange={(e) => setMcpUrl(e.target.value)} className="w-full rounded-lg border px-3 py-1.5 text-xs" style={inputStyle} />
            <button type="submit" className="w-full rounded-lg py-1.5 text-xs font-semibold cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>Add Approved MCP</button>
          </form>
        </div>
      </div>
    </div>
  );
}
