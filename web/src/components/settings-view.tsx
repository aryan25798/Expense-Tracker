"use client";

import React, { useCallback, useEffect, useState } from "react";
import { BellRing, Download, Trash2 } from "lucide-react";
import {
  apiClient,
  ApiError,
  type AccountResponse,
  type AuditLogResponse,
  type PushDeviceResponse,
  type UserPreferences,
} from "@/lib/api-client";
import { usePreferences } from "@/lib/preferences";
import { AccountPurgeModal } from "./account-purge-modal";
import { AISettingsPanel } from "./ai-settings-panel";
import { ThemeToggle } from "./theme-toggle";
import { Badge, Button, ErrorBanner, FormField, Input, Panel, Select } from "./ui/primitives";
import { useToast } from "./ui/toast";

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const out = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    out[i] = rawData.charCodeAt(i);
  }
  return out.buffer as ArrayBuffer;
}

export function SettingsView({
  accounts,
  onAccountPurged,
}: {
  accounts: AccountResponse[];
  onAccountPurged?: () => void;
}) {
  const { prefs, update } = usePreferences();
  const toast = useToast();

  const [draft, setDraft] = useState<UserPreferences>(prefs);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState<"preferences" | "push" | "ai" | "audit">("preferences");
  const [auditLogs, setAuditLogs] = useState<AuditLogResponse[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [purgeModalOpen, setPurgeModalOpen] = useState(false);

  const loadAuditLogs = useCallback(async () => {
    setAuditLoading(true);
    try {
      setAuditLogs((await apiClient.listAuditLogs(50)).data);
    } catch {
      toast.push({ tone: "error", message: "Could not load audit trail." });
    } finally {
      setAuditLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (section === "audit") void loadAuditLogs();
  }, [section, loadAuditLogs]);

  async function handleExportJson() {
    setExporting(true);
    try {
      const res = await apiClient.exportGovernanceData();
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `meridian-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.push({ tone: "success", message: "JSON backup downloaded." });
    } catch {
      toast.push({ tone: "error", message: "Export failed." });
    } finally {
      setExporting(false);
    }
  }

  const [devices, setDevices] = useState<PushDeviceResponse[]>([]);
  const [permission, setPermission] = useState<string>("unsupported");
  const [subscribing, setSubscribing] = useState(false);
  const [testingPush, setTestingPush] = useState(false);

  useEffect(() => {
    setDraft(prefs);
  }, [prefs]);

  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setPermission(Notification.permission);
    }
  }, []);

  const loadDevices = useCallback(async () => {
    try {
      setDevices((await apiClient.listPushDevices()).data);
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    if (section === "push") void loadDevices();
  }, [section, loadDevices]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(prefs);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await update(draft);
      toast.push({ tone: "success", message: "Preferences saved and synced." });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save preferences.");
    } finally {
      setSaving(false);
    }
  }

  async function handleEnableWebPush() {
    if (
      typeof window === "undefined" ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window) ||
      !("Notification" in window)
    ) {
      toast.push({ tone: "error", message: "This browser does not support Web Push." });
      return;
    }
    if (Notification.permission === "denied") {
      toast.push({
        tone: "info",
        message: "Notifications are blocked in browser settings. Enable them there first.",
      });
      return;
    }

    setSubscribing(true);
    try {
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== "granted") {
        toast.push({ tone: "info", message: "Notification permission was not granted." });
        return;
      }

      const vapid = (await apiClient.getVapidPublicKey()).data;
      if (!vapid.configured || !vapid.public_key) {
        toast.push({ tone: "error", message: "VAPID public key not configured on server." });
        return;
      }

      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapid.public_key),
      });
      const json = sub.toJSON();
      await apiClient.registerPushDevice({
        platform: "web",
        device_label: navigator.userAgent.includes("Chrome") ? "Chrome Browser" : "Web Browser",
        endpoint: json.endpoint,
        p256dh: json.keys?.p256dh,
        auth_secret: json.keys?.auth,
      });
      toast.push({ tone: "success", message: "Web Push enabled for this browser." });
      await loadDevices();
    } catch (err) {
      toast.push({
        tone: "error",
        message: err instanceof Error ? err.message : "Failed to enable Web Push.",
      });
    } finally {
      setSubscribing(false);
    }
  }

  async function handleTestPush() {
    setTestingPush(true);
    try {
      const res = await apiClient.sendTestPush();
      toast.push({
        tone: "success",
        message: `Test notification queued (${res.data.deliveries.length} device delivery attempt(s)).`,
      });
    } catch (err) {
      toast.push({
        tone: "error",
        message: err instanceof ApiError ? err.message : "Test push failed.",
      });
    } finally {
      setTestingPush(false);
    }
  }

  async function handleRemoveDevice(id: string) {
    try {
      await apiClient.removePushDevice(id);
      toast.push({ tone: "success", message: "Device removed." });
      await loadDevices();
    } catch {
      toast.push({ tone: "error", message: "Could not remove device." });
    }
  }

  const assets = accounts.filter((a) => a.account_type === "asset");
  const expenses = accounts.filter((a) => a.account_type === "expense");
  const incomes = accounts.filter((a) => a.account_type === "income");

  return (
    <div className="space-y-6">
      <div
        className="inline-flex flex-wrap rounded-lg border p-0.5"
        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        role="tablist"
      >
        {(
          [
            ["preferences", "Display & Alerts"],
            ["push", "Push & Devices"],
            ["ai", "AI Provider Keys (BYOK)"],
            ["audit", "Data & Privacy"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={section === id}
            onClick={() => setSection(id)}
            className="rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer"
            style={{
              backgroundColor: section === id ? "var(--accent)" : "transparent",
              color: section === id ? "var(--accent-fg)" : "var(--text-secondary)",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {section === "ai" ? (
        <AISettingsPanel />
      ) : section === "audit" ? (
        <div className="space-y-6">
          <Panel
            title="Export your financial data"
            subtitle="Download a complete, machine-readable JSON snapshot of your ledger and modules"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                Includes accounts, transactions, cards, subscriptions, budgets, bills, investments, loans, tax records, and insurance. Never includes API keys or passwords.
              </p>
              <Button
                size="sm"
                loading={exporting}
                onClick={() => void handleExportJson()}
                icon={<Download className="h-3.5 w-3.5" strokeWidth={1.75} />}
              >
                Download JSON backup
              </Button>
            </div>
          </Panel>

          <Panel title={`Recent audit trail (${auditLogs.length})`} noPadding>
            {auditLoading ? (
              <p className="p-5 text-xs" style={{ color: "var(--text-muted)" }}>
                Loading audit events…
              </p>
            ) : auditLogs.length === 0 ? (
              <p className="p-5 text-xs" style={{ color: "var(--text-muted)" }}>
                No audit events recorded yet.
              </p>
            ) : (
              <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
                {auditLogs.map((log) => (
                  <li
                    key={log.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <div className="min-w-0">
                      <p className="font-medium" style={{ color: "var(--text)" }}>
                        {log.action}
                      </p>
                      <p style={{ color: "var(--text-muted)" }}>
                        {log.resource_type}
                        {log.resource_id ? ` · ${log.resource_id.slice(0, 8)}` : ""}
                      </p>
                    </div>
                    <span className="num-tabular" style={{ color: "var(--text-muted)" }}>
                      {new Date(log.created_at).toLocaleString("en-IN")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            title="Danger Zone — Delete All Account Data"
            subtitle="Permanently erase your account, financial records, uploads, AI history, and BYOK keys"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-xl text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                Requires password reauthentication and typing{" "}
                <strong className="font-code">DELETE MY ACCOUNT DATA</strong>. Local browser and
                mobile caches are wiped upon completion.
              </p>
              <Button
                size="sm"
                variant="danger"
                onClick={() => setPurgeModalOpen(true)}
                icon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
              >
                Delete All Account Data
              </Button>
            </div>
          </Panel>

          <AccountPurgeModal
            open={purgeModalOpen}
            onClose={() => setPurgeModalOpen(false)}
            onPurged={() => {
              setPurgeModalOpen(false);
              onAccountPurged?.();
            }}
          />
        </div>
      ) : section === "push" ? (
        <div className="space-y-6">
          <Panel
            title="Web & Android Push Notifications"
            subtitle="Privacy-safe lock-screen previews and quiet-hours scheduling"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-sm font-medium" style={{ color: "var(--text)" }}>
                  Browser notification permission:{" "}
                  <Badge
                    tone={
                      permission === "granted"
                        ? "positive"
                        : permission === "denied"
                          ? "negative"
                          : "neutral"
                    }
                  >
                    {permission}
                  </Badge>
                </p>
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                  Enable push to receive bill, card due date, and security alerts even when Meridian is closed.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  loading={subscribing}
                  onClick={() => void handleEnableWebPush()}
                  icon={<BellRing className="h-3.5 w-3.5" />}
                >
                  Enable Web Push
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={testingPush}
                  onClick={() => void handleTestPush()}
                >
                  Send test alert
                </Button>
              </div>
            </div>

            <div className="mt-5 grid gap-4 border-t pt-5 sm:grid-cols-2 lg:grid-cols-4" style={{ borderColor: "var(--border)" }}>
              <label className="flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-xs" style={{ borderColor: "var(--border)" }}>
                <span>Push enabled</span>
                <input
                  type="checkbox"
                  checked={draft.push_enabled ?? true}
                  onChange={(e) => setDraft({ ...draft, push_enabled: e.target.checked })}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-xs" style={{ borderColor: "var(--border)" }}>
                <span>Mask lock-screen amounts</span>
                <input
                  type="checkbox"
                  checked={draft.privacy_mask_previews ?? true}
                  onChange={(e) => setDraft({ ...draft, privacy_mask_previews: e.target.checked })}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
              <FormField label="Quiet hours start" htmlFor="quiet-start">
                <Input
                  id="quiet-start"
                  type="time"
                  value={draft.quiet_hours_start ?? ""}
                  onChange={(e) => setDraft({ ...draft, quiet_hours_start: e.target.value || null })}
                />
              </FormField>
              <FormField label="Quiet hours end" htmlFor="quiet-end">
                <Input
                  id="quiet-end"
                  type="time"
                  value={draft.quiet_hours_end ?? ""}
                  onChange={(e) => setDraft({ ...draft, quiet_hours_end: e.target.value || null })}
                />
              </FormField>
            </div>

            <div className="mt-4 flex justify-end">
              <Button disabled={!dirty} loading={saving} onClick={() => void handleSave()}>
                Save push settings
              </Button>
            </div>
          </Panel>

          <Panel title={`Registered Devices (${devices.length})`} noPadding>
            {devices.length === 0 ? (
              <p className="p-5 text-xs" style={{ color: "var(--text-muted)" }}>
                No push devices registered yet. Click &ldquo;Enable Web Push&rdquo; above or sign in on Android.
              </p>
            ) : (
              <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
                {devices.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm" style={{ borderColor: "var(--border)" }}>
                    <div>
                      <p className="font-medium" style={{ color: "var(--text)" }}>
                        {d.device_label}{" "}
                        <Badge tone={d.is_active ? "positive" : "warning"}>
                          {d.platform} · {d.is_active ? "active" : "expired"}
                        </Badge>
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => void handleRemoveDevice(d.id)}
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            title="Danger Zone — Delete All Account Data"
            subtitle="Permanently erase your account, financial records, uploads, AI history, and BYOK keys"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-xl text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                Requires password reauthentication and typing{" "}
                <strong className="font-code">DELETE MY ACCOUNT DATA</strong>. Local browser and
                mobile caches are wiped upon completion.
              </p>
              <Button
                size="sm"
                variant="danger"
                onClick={() => setPurgeModalOpen(true)}
                icon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
              >
                Delete All Account Data
              </Button>
            </div>
          </Panel>

          <AccountPurgeModal
            open={purgeModalOpen}
            onClose={() => setPurgeModalOpen(false)}
            onPurged={() => {
              setPurgeModalOpen(false);
              onAccountPurged?.();
            }}
          />
        </div>
      ) : (
        <div className="space-y-6">
          {error && <ErrorBanner message={error} />}

          <Panel
            title="Display & Appearance"
            subtitle="Synced preferences persist across web and mobile. Theme stays local to this device."
          >
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <FormField label="Information density" htmlFor="pref-density">
                <Select
                  id="pref-density"
                  value={draft.density}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      density: e.target.value as "comfortable" | "compact",
                    })
                  }
                >
                  <option value="comfortable">Comfortable</option>
                  <option value="compact">Compact</option>
                </Select>
              </FormField>

              <FormField label="Date format" htmlFor="pref-date">
                <Select
                  id="pref-date"
                  value={draft.date_format}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      date_format: e.target.value as UserPreferences["date_format"],
                    })
                  }
                >
                  <option value="DD MMM YYYY">27 Dec 2026</option>
                  <option value="DD/MM/YYYY">27/12/2026</option>
                  <option value="YYYY-MM-DD">2026-12-27</option>
                </Select>
              </FormField>

              <FormField label="Number locale" htmlFor="pref-locale">
                <Select
                  id="pref-locale"
                  value={draft.number_locale}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      number_locale: e.target.value as UserPreferences["number_locale"],
                    })
                  }
                >
                  <option value="en-IN">en-IN (1,00,000.00)</option>
                  <option value="en-US">en-US (100,000.00)</option>
                  <option value="en-GB">en-GB (100,000.00)</option>
                </Select>
              </FormField>

              <FormField label="Default dashboard period" htmlFor="pref-period">
                <Select
                  id="pref-period"
                  value={String(draft.dashboard_period_days)}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      dashboard_period_days: Number(e.target.value) as 30 | 90 | 365,
                    })
                  }
                >
                  <option value="30">Last 30 days</option>
                  <option value="90">Last 90 days</option>
                  <option value="365">Last 1 year</option>
                </Select>
              </FormField>
            </div>

            <div className="mt-5 flex items-center justify-between border-t pt-4" style={{ borderColor: "var(--border)" }}>
              <div>
                <p className="text-sm font-medium" style={{ color: "var(--text)" }}>Theme</p>
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>Stored locally on this browser</p>
              </div>
              <ThemeToggle />
            </div>
          </Panel>

          <Panel
            title="Default Accounts"
            subtitle="Optional defaults pre-filled in the Record Transaction drawer"
          >
            <div className="grid gap-4 sm:grid-cols-3">
              <FormField label="Default source (asset)" htmlFor="pref-src">
                <Select
                  id="pref-src"
                  value={draft.default_source_account_id ?? ""}
                  onChange={(e) =>
                    setDraft({ ...draft, default_source_account_id: e.target.value || null })
                  }
                >
                  <option value="">None</option>
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Default expense category" htmlFor="pref-exp">
                <Select
                  id="pref-exp"
                  value={draft.default_expense_account_id ?? ""}
                  onChange={(e) =>
                    setDraft({ ...draft, default_expense_account_id: e.target.value || null })
                  }
                >
                  <option value="">None</option>
                  {expenses.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Default income source" htmlFor="pref-inc">
                <Select
                  id="pref-inc"
                  value={draft.default_income_account_id ?? ""}
                  onChange={(e) =>
                    setDraft({ ...draft, default_income_account_id: e.target.value || null })
                  }
                >
                  <option value="">None</option>
                  {incomes.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </Select>
              </FormField>
            </div>
          </Panel>

          <Panel
            title="Reminder Notifications"
            subtitle="Controls which alert categories are generated when scanning reminders"
          >
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["notify_bills", "Bills & EMIs"],
                  ["notify_budgets", "Budget alerts"],
                  ["notify_credit_cards", "Credit card utilization"],
                  ["notify_insurance", "Insurance renewals"],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center justify-between rounded-lg border px-3.5 py-2.5 text-sm"
                  style={{ borderColor: "var(--border)", color: "var(--text)" }}
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={draft[key]}
                    onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>
              ))}
            </div>
          </Panel>

          <div className="flex justify-end">
            <Button disabled={!dirty} loading={saving} onClick={() => void handleSave()}>
              Save preferences
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
