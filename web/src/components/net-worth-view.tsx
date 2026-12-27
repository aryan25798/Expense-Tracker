"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Camera, Scale } from "lucide-react";
import {
  apiClient,
  ApiError,
  type FxRatesResponse,
  type NetWorthSnapshotResponse,
  type NetWorthSummaryResponse,
} from "@/lib/api-client";
import { formatDate, formatMoney } from "@/lib/format";
import { usePreferences } from "@/lib/preferences";
import { useBulkSelection } from "@/lib/use-bulk-selection";
import { BulkActionToolbar, BulkConfirmModal, SelectionToggleButton } from "./ui/bulk-action-bar";
import { AllocationBar } from "./ui/charts";
import { Button, EmptyState, ErrorBanner, Panel, SkeletonRows } from "./ui/primitives";
import { useToast } from "./ui/toast";

export function NetWorthView({ currency }: { currency: string }) {
  const { prefs } = usePreferences();
  const toast = useToast();

  const [current, setCurrent] = useState<NetWorthSummaryResponse | null>(null);
  const [snapshots, setSnapshots] = useState<NetWorthSnapshotResponse[]>([]);
  const [fx, setFx] = useState<FxRatesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [snapBulkOpen, setSnapBulkOpen] = useState(false);
  const snapSel = useBulkSelection(snapshots.map((s) => s.id));

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, sRes, fxRes] = await Promise.all([
        apiClient.getCurrentNetWorth(currency),
        apiClient.getNetWorthSnapshots(currency),
        apiClient.getFxRates(currency).catch(() => ({ data: null as FxRatesResponse | null })),
      ]);
      setCurrent(cRes.data);
      setSnapshots(sRes.data);
      setFx(fxRes.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load net worth.");
    } finally {
      setLoading(false);
    }
  }, [currency]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCapture() {
    setCapturing(true);
    try {
      await apiClient.captureNetWorthSnapshot(currency);
      toast.push({ tone: "success", message: "Net worth snapshot captured." });
      await load();
    } catch (err) {
      toast.push({
        tone: "error",
        message: err instanceof ApiError ? err.message : "Failed to capture snapshot.",
      });
    } finally {
      setCapturing(false);
    }
  }

  const fmt = (v: string | number) => formatMoney(v, currency, prefs.number_locale);

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <Panel
        title="Net Worth Breakdown"
        subtitle="Consolidated from your double-entry ledger and portfolio holdings (no double counting)"
        action={
          <Button
            size="sm"
            loading={capturing}
            onClick={() => void handleCapture()}
            icon={<Camera className="h-3.5 w-3.5" />}
          >
            Capture snapshot
          </Button>
        }
      >
        {loading || !current ? (
          <SkeletonRows count={3} />
        ) : (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {[
                { label: "Ledger Assets", value: fmt(current.ledger_assets) },
                { label: "Investments", value: fmt(current.investment_value) },
                { label: "Total Assets", value: fmt(current.total_assets) },
                {
                  label: "Liabilities",
                  value:
                    Number(current.total_liabilities) < 0
                      ? `${fmt(Math.abs(Number(current.total_liabilities)))} credit`
                      : fmt(current.total_liabilities),
                },
                { label: "Net Worth", value: fmt(current.net_worth), hero: true },
              ].map((m) => (
                <div
                  key={m.label}
                  className="rounded-xl border p-3.5"
                  style={{
                    backgroundColor: m.hero ? "var(--accent-soft)" : "var(--surface-subtle)",
                    borderColor: m.hero ? "var(--accent)" : "var(--border)",
                  }}
                >
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                    {m.label}
                  </p>
                  <p
                    className="mt-1 font-mono-num text-base font-semibold"
                    style={{ color: m.hero ? "var(--accent)" : "var(--text)" }}
                  >
                    {m.value}
                  </p>
                </div>
              ))}
            </div>

            <AllocationBar
              ariaLabel="Asset mix versus liabilities"
              segments={[
                {
                  label: "Ledger Assets",
                  value: Number(current.ledger_assets),
                  color: "var(--accent)",
                  formatted: fmt(current.ledger_assets),
                },
                {
                  label: "Investments",
                  value: Number(current.investment_value),
                  color: "var(--pos-bar)",
                  formatted: fmt(current.investment_value),
                },
                {
                  label: "Liabilities",
                  value: Number(current.total_liabilities),
                  color: "var(--neg-bar)",
                  formatted: fmt(current.total_liabilities),
                },
              ]}
            />
          </div>
        )}
      </Panel>

      {current && fx && (
        <Panel
          title="Multi-Currency Snapshot"
          subtitle={`Reference FX from ${fx.source === "ecb_frankfurter" ? `ECB / Frankfurter (${fx.date})` : "static fallback"}`}
        >
          <div className="grid gap-3 sm:grid-cols-5">
            {["USD", "EUR", "GBP", "SGD", "AED"]
              .filter((code) => code !== currency && fx.rates[code] !== undefined)
              .map((code) => {
                const converted = (Number(current.net_worth) || 0) * fx.rates[code]!;
                return (
                  <div
                    key={code}
                    className="rounded-lg border p-3"
                    style={{
                      backgroundColor: "var(--surface-subtle)",
                      borderColor: "var(--border)",
                    }}
                  >
                    <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                      {code} {fx.stale ? "(est.)" : ""}
                    </p>
                    <p className="num-tabular mt-0.5 text-sm font-semibold" style={{ color: "var(--text)" }}>
                      {new Intl.NumberFormat("en-US", {
                        style: "currency",
                        currency: code,
                        maximumFractionDigits: 0,
                      }).format(converted)}
                    </p>
                  </div>
                );
              })}
          </div>
        </Panel>
      )}

      <Panel
        title="Snapshot History"
        subtitle="Captured daily valuations stored in PostgreSQL"
        noPadding
        action={
          <SelectionToggleButton
            active={snapSel.selectionMode}
            onToggle={snapSel.toggleMode}
            disabled={snapshots.length === 0}
          />
        }
      >
        {snapshots.length === 0 ? (
          <EmptyState
            icon={<Scale className="h-4 w-4" />}
            title="No snapshots recorded yet"
            description="Capture a snapshot today to start building your historical net worth timeline."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead
                className="border-b text-xs font-medium"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "var(--border)",
                  color: "var(--text-muted)",
                }}
              >
                <tr>
                  <th className="px-5 py-2.5 font-semibold">Date</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Ledger Assets</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Investments</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Liabilities</th>
                  <th className="px-5 py-2.5 text-right font-semibold">Net Worth</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: "var(--border)" }}>
                {snapshots.map((s) => (
                  <tr key={s.id} style={{ borderColor: "var(--border)" }}>
                    <td className="px-5 row-pad text-xs" style={{ color: "var(--text-muted)" }}>
                      <div className="flex items-center gap-2">
                        {snapSel.selectionMode && (
                          <input
                            type="checkbox"
                            checked={snapSel.selectedIds.has(s.id)}
                            onChange={() => snapSel.toggle(s.id)}
                            aria-label={`Select snapshot ${s.snapshot_date}`}
                            className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                          />
                        )}
                        <span>{formatDate(s.snapshot_date, prefs.date_format)}</span>
                      </div>
                    </td>
                    <td className="px-4 row-pad text-right font-mono-num">{fmt(s.ledger_assets)}</td>
                    <td className="px-4 row-pad text-right font-mono-num">{fmt(s.investment_value)}</td>
                    <td className="px-4 row-pad text-right font-mono-num">{fmt(s.total_liabilities)}</td>
                    <td className="px-5 row-pad text-right font-mono-num font-semibold" style={{ color: "var(--text)" }}>
                      {fmt(s.net_worth)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <BulkActionToolbar
        count={snapSel.count}
        allPageSelected={snapSel.allPageSelected}
        onTogglePage={snapSel.togglePage}
        onClear={snapSel.clear}
        actions={[
          {
            id: "delete",
            label: "Delete selected",
            variant: "danger",
            onClick: () => setSnapBulkOpen(true),
          },
        ]}
      />
      <BulkConfirmModal
        open={snapBulkOpen}
        resourceType="net_worth_snapshots"
        action="delete"
        ids={snapSel.idsArray}
        onClose={() => setSnapBulkOpen(false)}
        onCompleted={() => {
          snapSel.exitMode();
          void load();
        }}
      />
    </div>
  );
}
