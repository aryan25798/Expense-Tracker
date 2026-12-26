"use client";

import { useCallback, useEffect, useState } from "react";
import {
  apiClient,
  ApiError,
  type HealthResponse,
  type MetaResponse,
  type ReadinessResponse,
} from "@/lib/api-client";
import { API_BASE_URL } from "@/lib/env";
import { getLocalStorageStats, type LocalStorageStats } from "@/lib/local-db";
import { getClientPerfSnapshot, type ClientPerfSnapshot } from "@/lib/perf-monitor";

interface StatusSnapshot {
  health: HealthResponse;
  readiness: ReadinessResponse;
  meta: MetaResponse;
  localStats: LocalStorageStats;
  clientPerf: ClientPerfSnapshot;
  checkedAt: string;
}

function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  let bg = "var(--warn-bg)";
  let fg = "var(--warn-text)";

  if (normalized === "ok" || normalized === "ready" || normalized === "enabled") {
    bg = "var(--ok-bg)";
    fg = "var(--ok-text)";
  } else if (normalized === "unhealthy" || normalized === "degraded") {
    bg = "var(--err-bg)";
    fg = "var(--err-text)";
  }

  return (
    <span
      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium"
      style={{ backgroundColor: bg, color: fg }}
    >
      {status}
    </span>
  );
}

export function SystemStatusCard() {
  const [snapshot, setSnapshot] = useState<StatusSnapshot | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [healthRes, readyRes, metaRes, localStats] = await Promise.all([
        apiClient.getHealth(),
        apiClient.getReadiness(),
        apiClient.getMeta(),
        getLocalStorageStats(),
      ]);
      setSnapshot({
        health: healthRes.data,
        readiness: readyRes.data,
        meta: metaRes.data,
        localStats,
        clientPerf: getClientPerfSnapshot(),
        checkedAt: new Date().toLocaleTimeString(),
      });
    } catch (err) {
      setSnapshot(null);
      if (err instanceof ApiError) {
        setError(err);
      } else {
        setError(new ApiError(0, "UNKNOWN", "Failed to fetch backend status."));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  return (
    <section
      className="rounded-xl border p-6"
      style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-4" style={{ borderColor: "var(--border)" }}>
        <div>
          <h2 className="text-base font-semibold">Live Backend &amp; Infrastructure Telemetry</h2>
          <p className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
            Endpoint: <code className="rounded px-1.5 py-0.5" style={{ backgroundColor: "var(--surface-muted)" }}>{API_BASE_URL}</code>
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loading}
          className="rounded-lg px-3.5 py-1.5 text-sm font-medium transition-opacity disabled:opacity-60 cursor-pointer"
          style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
        >
          {loading ? "Checking..." : "Refresh status"}
        </button>
      </div>

      {loading && !snapshot && (
        <p className="mt-5 text-sm" style={{ color: "var(--text-muted)" }}>
          Querying /health, /ready, and /api/v1/meta...
        </p>
      )}

      {error && (
        <div
          className="mt-5 rounded-lg border p-4 text-sm"
          style={{ backgroundColor: "var(--err-bg)", color: "var(--err-text)", borderColor: "transparent" }}
        >
          <p className="font-semibold">Backend unreachable ({error.code})</p>
          <p className="mt-1">{error.message}</p>
          {error.correlationId && (
            <p className="mt-2 text-xs opacity-80">Correlation ID: {error.correlationId}</p>
          )}
        </div>
      )}

      {snapshot && (
        <div className="mt-5 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border p-4" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>API Liveness</span>
                <StatusBadge status={snapshot.health.status} />
              </div>
              <p className="mt-2 text-sm font-semibold tabular-nums">v{snapshot.health.version}</p>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>{snapshot.health.environment}</p>
            </div>

            <div className="rounded-lg border p-4" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>PostgreSQL</span>
                <StatusBadge status={snapshot.readiness.dependencies.postgres.status} />
              </div>
              <p className="mt-2 text-sm font-semibold tabular-nums">
                {snapshot.readiness.dependencies.postgres.latency_ms != null
                  ? `${snapshot.readiness.dependencies.postgres.latency_ms} ms`
                  : "—"}
              </p>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>Authoritative ledger DB</p>
            </div>

            <div className="rounded-lg border p-4" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Redis</span>
                <StatusBadge status={snapshot.readiness.dependencies.redis.status} />
              </div>
              <p className="mt-2 text-sm font-semibold tabular-nums">
                {snapshot.readiness.dependencies.redis.latency_ms != null
                  ? `${snapshot.readiness.dependencies.redis.latency_ms} ms`
                  : "—"}
              </p>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>Cache &amp; rate limiting</p>
            </div>

            <div className="rounded-lg border p-4" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Temporal</span>
                <StatusBadge status={snapshot.readiness.dependencies.temporal.status} />
              </div>
              <p className="mt-2 text-sm font-semibold">{snapshot.meta.default_currency}</p>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>{snapshot.meta.default_timezone}</p>
            </div>
          </div>

          {snapshot.readiness.resources && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border p-4" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
                <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Backend RSS Memory</span>
                <p className="mt-2 text-sm font-semibold tabular-nums">
                  {snapshot.readiness.resources.rss_mb != null
                    ? `${snapshot.readiness.resources.rss_mb} MB`
                    : "—"}
                </p>
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                  Pool: {snapshot.readiness.resources.db_pool.checkedout ?? 0} active / {snapshot.readiness.resources.db_pool.size ?? 0}
                </p>
              </div>

              <div className="rounded-lg border p-4" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
                <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Concurrency Slots</span>
                <p className="mt-2 text-sm font-semibold tabular-nums">
                  Agents {snapshot.readiness.resources.concurrency.agent_slots_available}/{snapshot.readiness.resources.concurrency.agent_slots_max}
                </p>
                <p className="text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
                  Docs {snapshot.readiness.resources.concurrency.doc_slots_available}/{snapshot.readiness.resources.concurrency.doc_slots_max}
                </p>
              </div>

              <div className="rounded-lg border p-4" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
                <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Browser Heap &amp; Cache</span>
                <p className="mt-2 text-sm font-semibold tabular-nums">
                  {snapshot.clientPerf.jsHeapUsedMb != null
                    ? `${snapshot.clientPerf.jsHeapUsedMb} MB`
                    : "Unsupported"}
                </p>
                <p className="text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
                  LRU: {snapshot.clientPerf.cache.size}/{snapshot.clientPerf.cache.maxEntries} · Long tasks: {snapshot.clientPerf.longTaskCount}
                </p>
              </div>

              <div className="rounded-lg border p-4" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
                <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>IndexedDB Persistence</span>
                <p className="mt-2 text-sm font-semibold tabular-nums">
                  {snapshot.localStats.transactions} tx · {snapshot.localStats.accounts} accts
                </p>
                <p className="text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
                  {snapshot.localStats.drafts} drafts · {snapshot.localStats.outbox} outbox
                </p>
              </div>
            </div>
          )}

          <p className="text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
            Last checked at {snapshot.checkedAt} · Phase {snapshot.meta.phase}: {snapshot.meta.phase_label}
          </p>
        </div>
      )}
    </section>
  );
}
