"use client";

import React, { useCallback, useEffect, useState, type FormEvent } from "react";
import { Pause, Play, Plus, Target, Trash2, Trophy } from "lucide-react";
import {
  apiClient,
  ApiError,
  type AccountResponse,
  type GoalResponse,
  type GoalType,
} from "@/lib/api-client";
import { formatDate, formatMoney } from "@/lib/format";
import { usePreferences } from "@/lib/preferences";
import { useBulkSelection } from "@/lib/use-bulk-selection";
import { BulkActionToolbar, BulkConfirmModal, SelectionToggleButton } from "./ui/bulk-action-bar";
import { UtilizationMeter } from "./ui/charts";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  FormField,
  Input,
  Panel,
  Select,
  SkeletonRows,
} from "./ui/primitives";
import { useToast } from "./ui/toast";

export function GoalsPanel({
  accounts,
  currency,
}: {
  accounts: AccountResponse[];
  currency: string;
}) {
  const { prefs } = usePreferences();
  const toast = useToast();

  const [goals, setGoals] = useState<GoalResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [goalType, setGoalType] = useState<GoalType>("emergency_fund");
  const [targetAmount, setTargetAmount] = useState("");
  const [savedAmount, setSavedAmount] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [linkedAccountId, setLinkedAccountId] = useState("");
  const [creating, setCreating] = useState(false);

  const [contribAmounts, setContribAmounts] = useState<Record<string, string>>({});
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const sel = useBulkSelection(goals.map((g) => g.id));

  const assetAccounts = accounts.filter((a) => a.account_type === "asset");

  const loadGoals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setGoals((await apiClient.listGoals()).data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load goals.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGoals();
  }, [loadGoals]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      await apiClient.createGoal({
        name: name.trim(),
        goal_type: goalType,
        target_amount: targetAmount.trim(),
        saved_amount: linkedAccountId ? "0" : savedAmount.trim() || "0",
        currency,
        target_date: targetDate || null,
        linked_account_id: linkedAccountId || null,
      });
      setName("");
      setTargetAmount("");
      setSavedAmount("");
      setTargetDate("");
      setLinkedAccountId("");
      toast.push({ tone: "success", message: "Goal created." });
      await loadGoals();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create goal.");
    } finally {
      setCreating(false);
    }
  }

  async function handleContribute(goalId: string) {
    const raw = (contribAmounts[goalId] ?? "").trim();
    if (!raw || Number(raw) <= 0) return;
    try {
      await apiClient.contributeGoal(goalId, raw);
      setContribAmounts((prev) => ({ ...prev, [goalId]: "" }));
      toast.push({ tone: "success", message: "Contribution added." });
      await loadGoals();
    } catch (err) {
      toast.push({
        tone: "error",
        message: err instanceof ApiError ? err.message : "Contribution failed.",
      });
    }
  }

  async function handleStatus(goal: GoalResponse, status: "active" | "paused" | "achieved") {
    try {
      await apiClient.updateGoal(goal.id, { status });
      toast.push({ tone: "success", message: `Goal marked ${status}.` });
      await loadGoals();
    } catch (err) {
      toast.push({
        tone: "error",
        message: err instanceof ApiError ? err.message : "Update failed.",
      });
    }
  }

  async function handleConfirmDelete() {
    if (!deleteId) return;
    setDeleting(true);
    try {
      await apiClient.deleteGoal(deleteId);
      setDeleteId(null);
      toast.push({ tone: "success", message: "Goal deleted." });
      await loadGoals();
    } catch (err) {
      toast.push({
        tone: "error",
        message: err instanceof ApiError ? err.message : "Delete failed.",
      });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="lg:col-span-4">
        <Panel title="Create goal" subtitle="Track manually or link to an asset account">
          <form id="create-goal-form" onSubmit={(e) => void handleCreate(e)} className="space-y-4">
            <FormField label="Goal name" htmlFor="goal-name">
              <Input
                id="goal-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Emergency Fund"
              />
            </FormField>
            <FormField label="Type" htmlFor="goal-type">
              <Select
                id="goal-type"
                value={goalType}
                onChange={(e) => setGoalType(e.target.value as GoalType)}
              >
                <option value="emergency_fund">Emergency fund</option>
                <option value="retirement">Retirement</option>
                <option value="home">Home purchase</option>
                <option value="vehicle">Vehicle</option>
                <option value="travel">Travel</option>
                <option value="education">Education</option>
                <option value="custom">Custom</option>
              </Select>
            </FormField>
            <FormField label={`Target amount (${currency})`} htmlFor="goal-target">
              <Input
                id="goal-target"
                required
                inputMode="decimal"
                value={targetAmount}
                onChange={(e) => setTargetAmount(e.target.value)}
                placeholder="100000.00"
                className="font-mono-num"
              />
            </FormField>
            <FormField label="Target date" htmlFor="goal-date" hint="Optional">
              <Input
                id="goal-date"
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
              />
            </FormField>
            <FormField
              label="Link asset account"
              htmlFor="goal-link"
              hint="Optional. Progress will mirror the ledger balance."
            >
              <Select
                id="goal-link"
                value={linkedAccountId}
                onChange={(e) => setLinkedAccountId(e.target.value)}
              >
                <option value="">Track manually</option>
                {assetAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatMoney(a.balance, a.currency, prefs.number_locale)})
                  </option>
                ))}
              </Select>
            </FormField>
            {!linkedAccountId && (
              <FormField label={`Starting saved (${currency})`} htmlFor="goal-saved">
                <Input
                  id="goal-saved"
                  inputMode="decimal"
                  value={savedAmount}
                  onChange={(e) => setSavedAmount(e.target.value)}
                  placeholder="0.00"
                  className="font-mono-num"
                />
              </FormField>
            )}
            <Button type="submit" loading={creating} className="w-full" icon={<Plus className="h-3.5 w-3.5" />}>
              Create goal
            </Button>
          </form>
        </Panel>
      </div>

      <div className="space-y-4 lg:col-span-8">
        {error && <ErrorBanner message={error} onRetry={() => void loadGoals()} />}

        <Panel
          title="Financial Goals"
          subtitle={`${goals.length} target${goals.length === 1 ? "" : "s"}`}
          noPadding
          action={
            <SelectionToggleButton
              active={sel.selectionMode}
              onToggle={sel.toggleMode}
              disabled={goals.length === 0}
            />
          }
        >
          {loading ? (
            <SkeletonRows count={4} />
          ) : goals.length === 0 ? (
            <EmptyState
              icon={<Target className="h-4 w-4" />}
              title="No goals yet"
              description="Set a savings or wealth target to track your monthly required pace."
            />
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {goals.map((g) => (
                <li key={g.id} className="space-y-3 p-5" style={{ borderColor: "var(--border)" }}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      {sel.selectionMode && (
                        <input
                          type="checkbox"
                          checked={sel.selectedIds.has(g.id)}
                          onChange={() => sel.toggle(g.id)}
                          aria-label={`Select ${g.name}`}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                        />
                      )}
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold" style={{ color: "var(--text)" }}>
                            {g.name}
                          </p>
                          <Badge tone={g.status === "achieved" ? "positive" : g.status === "paused" ? "warning" : "info"}>
                            {g.status}
                          </Badge>
                          <Badge>
                            {g.progress_source === "linked_account"
                              ? `Linked: ${g.linked_account_name ?? "Account"}`
                              : "Manual"}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                          {g.goal_type.replaceAll("_", " ")}
                          {g.target_date ? ` · Target ${formatDate(g.target_date, prefs.date_format)}` : ""}
                          {g.monthly_required
                            ? ` · Needs ${formatMoney(g.monthly_required, g.currency, prefs.number_locale)}/mo`
                            : ""}
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="font-mono-num text-sm font-semibold" style={{ color: "var(--text)" }}>
                        {formatMoney(g.current_amount, g.currency, prefs.number_locale)} /{" "}
                        {formatMoney(g.target_amount, g.currency, prefs.number_locale)}
                      </p>
                      <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                        Remaining: {formatMoney(g.remaining_amount, g.currency, prefs.number_locale)} ({g.progress_pct}%)
                      </p>
                    </div>
                  </div>

                  <UtilizationMeter value={Number(g.progress_pct)} max={100} label={`${g.name} progress`} />

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {g.progress_source === "manual" && g.status === "active" ? (
                      <div className="flex items-center gap-2">
                        <Input
                          inputMode="decimal"
                          value={contribAmounts[g.id] ?? ""}
                          onChange={(e) =>
                            setContribAmounts((prev) => ({ ...prev, [g.id]: e.target.value }))
                          }
                          placeholder="Amount"
                          aria-label={`Add contribution to ${g.name}`}
                          className="h-8 w-32 font-mono-num text-xs"
                        />
                        <Button size="sm" variant="secondary" onClick={() => void handleContribute(g.id)}>
                          Add contribution
                        </Button>
                      </div>
                    ) : (
                      <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                        {g.progress_source === "linked_account"
                          ? "Synced from linked ledger account balance."
                          : "Resume goal to add contributions."}
                      </span>
                    )}

                    <div className="flex items-center gap-1.5">
                      {g.status === "active" ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleStatus(g, "paused")}
                          icon={<Pause className="h-3.5 w-3.5" />}
                        >
                          Pause
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleStatus(g, "active")}
                          icon={<Play className="h-3.5 w-3.5" />}
                        >
                          Resume
                        </Button>
                      )}
                      {g.status !== "achieved" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleStatus(g, "achieved")}
                          icon={<Trophy className="h-3.5 w-3.5" />}
                        >
                          Achieved
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="danger"
                        aria-label={`Delete ${g.name}`}
                        onClick={() => setDeleteId(g.id)}
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <ConfirmDialog
        open={deleteId !== null}
        title="Delete goal?"
        description="Moves this goal to Trash for 30 days. Linked ledger accounts and transactions are untouched."
        confirmLabel="Delete goal"
        danger
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteId(null)}
      />

      <BulkActionToolbar
        count={sel.count}
        allPageSelected={sel.allPageSelected}
        onTogglePage={sel.togglePage}
        onClear={sel.clear}
        actions={[
          {
            id: "delete",
            label: "Delete selected",
            variant: "danger",
            onClick: () => setBulkOpen(true),
          },
        ]}
      />
      <BulkConfirmModal
        open={bulkOpen}
        resourceType="goals"
        action="delete"
        ids={sel.idsArray}
        onClose={() => setBulkOpen(false)}
        onCompleted={() => {
          sel.exitMode();
          void loadGoals();
        }}
      />
    </div>
  );
}
