"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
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
import {
  Badge,
  Button,
  ErrorBanner,
  MetricCard,
  Panel,
  SkeletonRows,
  type BadgeTone,
} from "./ui/primitives";

interface StatusSnapshot {
  health: HealthResponse;
  readiness: ReadinessResponse;
  meta: MetaResponse;
  localStats: LocalStorageStats;
  clientPerf: ClientPerfSnapshot;
  checkedAt: string;
}

function statusTone(status: string): BadgeTone {
  const n = status.toLowerCase();
  if (n === "ok" || n === "ready" || n === "enabled") return "positive";
  if (n === "unhealthy" || n === "degraded") return "negative";
  return "warning";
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
    <Panel
      title="Live Backend & Infrastructure Telemetry"
      subtitle={`Endpoint: ${API_BASE_URL}`}
      action={
        <Button
          size="sm"
          onClick={() => void loadStatus()}
          loading={loading}
          icon={<RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />}
        >
          Refresh status
        </Button>
      }
    >
      {loading && !snapshot && <SkeletonRows count={3} />}

      {error && (
        <ErrorBanner
          message={`Backend unreachable (${error.code}): ${error.message}`}
          onRetry={() => void loadStatus()}
        />
      )}

      {snapshot && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="API liveness"
              value={<span className="text-base">v{snapshot.health.version}</span>}
              subtitle={
                <div className="flex items-center justify-between gap-2">
                  <span>{snapshot.health.environment}</span>
                  <Badge tone={statusTone(snapshot.health.status)}>{snapshot.health.status}</Badge>
                </div>
              }
            />
            <MetricCard
              label="PostgreSQL"
              value={
                snapshot.readiness.dependencies.postgres.latency_ms != null
                  ? `${snapshot.readiness.dependencies.postgres.latency_ms} ms`
                  : "—"
              }
              subtitle={
                <div className="flex items-center justify-between gap-2">
                  <span>Authoritative DB</span>
                  <Badge tone={statusTone(snapshot.readiness.dependencies.postgres.status)}>
                    {snapshot.readiness.dependencies.postgres.status}
                  </Badge>
                </div>
              }
            />
            <MetricCard
              label="Redis cache"
              value={
                snapshot.readiness.dependencies.redis.latency_ms != null
                  ? `${snapshot.readiness.dependencies.redis.latency_ms} ms`
                  : "—"
              }
              subtitle={
                <div className="flex items-center justify-between gap-2">
                  <span>Cache &amp; limits</span>
                  <Badge tone={statusTone(snapshot.readiness.dependencies.redis.status)}>
                    {snapshot.readiness.dependencies.redis.status}
                  </Badge>
                </div>
              }
            />
            <MetricCard
              label="Temporal workflows"
              value={<span className="text-base">{snapshot.meta.default_currency}</span>}
              subtitle={
                <div className="flex items-center justify-between gap-2">
                  <span>{snapshot.meta.default_timezone}</span>
                  <Badge tone={statusTone(snapshot.readiness.dependencies.temporal.status)}>
                    {snapshot.readiness.dependencies.temporal.status}
                  </Badge>
                </div>
              }
            />
          </div>

          {snapshot.readiness.resources && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard
                label="Backend RSS memory"
                value={
                  snapshot.readiness.resources.rss_mb != null
                    ? `${snapshot.readiness.resources.rss_mb} MB`
                    : "—"
                }
                subtitle={`Pool: ${snapshot.readiness.resources.db_pool.checkedout ?? 0} active / ${snapshot.readiness.resources.db_pool.size ?? 0}`}
              />
              <MetricCard
                label="Concurrency slots"
                value={
                  <span className="text-base">
                    Agents {snapshot.readiness.resources.concurrency.agent_slots_available}/
                    {snapshot.readiness.resources.concurrency.agent_slots_max}
                  </span>
                }
                subtitle={`Docs ${snapshot.readiness.resources.concurrency.doc_slots_available}/${snapshot.readiness.resources.concurrency.doc_slots_max}`}
              />
              <MetricCard
                label="Browser heap & cache"
                value={
                  snapshot.clientPerf.jsHeapUsedMb != null
                    ? `${snapshot.clientPerf.jsHeapUsedMb} MB`
                    : "Unsupported"
                }
                subtitle={`LRU: ${snapshot.clientPerf.cache.size}/${snapshot.clientPerf.cache.maxEntries} · Long tasks: ${snapshot.clientPerf.longTaskCount}`}
              />
              <MetricCard
                label="IndexedDB persistence"
                value={
                  <span className="text-base">
                    {snapshot.localStats.transactions} tx · {snapshot.localStats.accounts} accts
                  </span>
                }
                subtitle={`${snapshot.localStats.drafts} drafts · ${snapshot.localStats.outbox} outbox`}
              />
            </div>
          )}

          <p className="num-tabular text-xs" style={{ color: "var(--text-muted)" }}>
            Last checked at {snapshot.checkedAt} · Phase {snapshot.meta.phase}: {snapshot.meta.phase_label}
          </p>
        </div>
      )}
    </Panel>
  );
}
