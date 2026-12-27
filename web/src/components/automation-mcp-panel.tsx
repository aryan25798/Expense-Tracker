"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Play, Plus, Trash2, Workflow } from "lucide-react";
import {
  apiClient,
  ApiError,
  type AutomationApprovalResponse,
  type AutomationRuleResponse,
  type AutomationRunResponse,
  type ExternalMCPResponse,
} from "@/lib/api-client";
import { useBulkSelection } from "@/lib/use-bulk-selection";
import { BulkActionToolbar, BulkConfirmModal, SelectionToggleButton } from "./ui/bulk-action-bar";
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  FormField,
  Input,
  Panel,
  Select,
  SuccessBanner,
} from "./ui/primitives";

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
  const [ruleBulkOpen, setRuleBulkOpen] = useState(false);
  const ruleSel = useBulkSelection(rules.map((r) => r.id));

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

  const pendingApprovals = approvals.filter((a) => a.status === "pending");

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} />}
      {message && <SuccessBanner message={message} />}

      {pendingApprovals.length > 0 && (
        <Panel
          title={`Pending approval queue (${pendingApprovals.length})`}
          subtitle="Approve or reject actions proposed by automations before execution"
          noPadding
        >
          <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
            {pendingApprovals.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm">
                <span style={{ color: "var(--text)" }}>{a.description}</span>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => void handleDecide(a.id, "approved")}>
                    Approve
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => void handleDecide(a.id, "rejected")}>
                    Reject
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title="Automation rules"
          subtitle="Scheduled checks and pre-authorized workflows"
          className="lg:col-span-2"
          noPadding
          action={
            <SelectionToggleButton
              active={ruleSel.selectionMode}
              onToggle={ruleSel.toggleMode}
              disabled={rules.length === 0}
            />
          }
        >
          {rules.length === 0 ? (
            <EmptyState
              icon={<Workflow className="h-4 w-4" strokeWidth={1.75} />}
              title="No automation rules configured"
              description="Create a rule to monitor upcoming bills, budgets, or unusual spending."
            />
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {rules.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm">
                  <div className="flex min-w-0 items-center gap-2.5">
                    {ruleSel.selectionMode && (
                      <input
                        type="checkbox"
                        checked={ruleSel.selectedIds.has(r.id)}
                        onChange={() => ruleSel.toggle(r.id)}
                        aria-label={`Select ${r.name}`}
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="truncate font-medium" style={{ color: "var(--text)" }}>
                          {r.name}
                        </p>
                        <Badge tone={r.status === "active" ? "positive" : "warning"}>{r.status}</Badge>
                      </div>
                      <p className="mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                        {r.workflow_type.replaceAll("_", " ")} · {r.automation_level.replace("_", " ")}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleRun(r.id)}
                      icon={<Play className="h-3.5 w-3.5" strokeWidth={1.75} />}
                    >
                      Run now
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void handleToggle(r)}>
                      {r.status === "active" ? "Pause" : "Resume"}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="New automation rule" subtitle="Configure workflow and approval level">
          <form onSubmit={(e) => void handleAddRule(e)} className="space-y-4">
            <FormField label="Rule name" htmlFor="rule-name">
              <Input
                id="rule-name"
                required
                placeholder="e.g. Monthly budget check"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
              />
            </FormField>
            <FormField label="Workflow" htmlFor="rule-workflow">
              <Select id="rule-workflow" value={workflow} onChange={(e) => setWorkflow(e.target.value)}>
                <option value="upcoming_payments_summary">Upcoming payments summary</option>
                <option value="budget_alert_check">Budget alert check</option>
                <option value="subscription_renewal_check">Subscription renewal check</option>
                <option value="unusual_spending_check">Unusual spending check</option>
                <option value="monthly_net_worth_snapshot">Monthly net worth snapshot</option>
              </Select>
            </FormField>
            <FormField label="Automation level" htmlFor="rule-level">
              <Select id="rule-level" value={level} onChange={(e) => setLevel(e.target.value)}>
                <option value="read_only">Read-only</option>
                <option value="suggested">Suggested (requires approval)</option>
                <option value="pre_authorized">Pre-authorized</option>
              </Select>
            </FormField>
            <Button
              type="submit"
              className="w-full"
              icon={<Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
            >
              Create rule
            </Button>
          </form>
        </Panel>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Recent execution history" subtitle="Last 8 automation runs" noPadding>
          {runs.length === 0 ? (
            <p className="p-5 text-xs" style={{ color: "var(--text-muted)" }}>
              No runs recorded yet.
            </p>
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {runs.slice(0, 8).map((run) => (
                <li key={run.id} className="flex items-start justify-between gap-3 px-5 py-3 text-xs">
                  <span style={{ color: "var(--text-secondary)" }}>{run.summary}</span>
                  <Badge tone={run.status === "completed" ? "positive" : run.status === "failed" ? "negative" : "neutral"}>
                    {run.status}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="External MCP allowlist" subtitle="HTTPS endpoints with SSRF guardrails">
          <div className="space-y-4">
            {mcpConns.length > 0 && (
              <ul className="divide-y rounded-lg border" style={{ borderColor: "var(--border)" }}>
                {mcpConns.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium" style={{ color: "var(--text)" }}>
                        {c.name}
                      </p>
                      <p className="truncate" style={{ color: "var(--text-muted)" }}>
                        {c.base_url}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleDeleteMCP(c.id)}
                      icon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                      aria-label={`Remove ${c.name}`}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={(e) => void handleAddMCP(e)} className="space-y-3 border-t pt-4" style={{ borderColor: "var(--border)" }}>
              <FormField label="Connection name" htmlFor="mcp-name">
                <Input
                  id="mcp-name"
                  required
                  placeholder="e.g. Portfolio Feed"
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                />
              </FormField>
              <FormField label="HTTPS endpoint" htmlFor="mcp-url">
                <Input
                  id="mcp-url"
                  required
                  type="url"
                  placeholder="https://mcp.example.com/rpc"
                  value={mcpUrl}
                  onChange={(e) => setMcpUrl(e.target.value)}
                />
              </FormField>
              <Button type="submit" size="sm" variant="secondary" className="w-full">
                Add approved MCP
              </Button>
            </form>
          </div>
        </Panel>
      </div>
      <BulkActionToolbar
        count={ruleSel.count}
        allPageSelected={ruleSel.allPageSelected}
        onTogglePage={ruleSel.togglePage}
        onClear={ruleSel.clear}
        actions={[
          {
            id: "delete",
            label: "Delete selected",
            variant: "danger",
            onClick: () => setRuleBulkOpen(true),
          },
        ]}
      />
      <BulkConfirmModal
        open={ruleBulkOpen}
        resourceType="automation_rules"
        action="delete"
        ids={ruleSel.idsArray}
        onClose={() => setRuleBulkOpen(false)}
        onCompleted={() => {
          ruleSel.exitMode();
          void load();
        }}
      />
    </div>
  );
}
