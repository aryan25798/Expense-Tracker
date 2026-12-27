"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RotateCcw, Search, Trash2 } from "lucide-react";
import { apiClient, ApiError, type TrashItemResponse } from "@/lib/api-client";
import { formatDate } from "@/lib/format";
import { usePreferences } from "@/lib/preferences";
import { useBulkSelection } from "@/lib/use-bulk-selection";
import { BulkActionToolbar } from "./ui/bulk-action-bar";
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  Input,
  Panel,
  Select,
  SkeletonRows,
} from "./ui/primitives";
import { useToast } from "./ui/toast";

const RESOURCE_FILTERS = [
  "",
  "subscriptions",
  "bills",
  "budgets",
  "goals",
  "investments",
  "tax_records",
  "insurance_policies",
  "documents",
  "notifications",
  "ai_conversations",
  "ai_memories",
  "automation_rules",
  "net_worth_snapshots",
];

export function TrashView({ onRestored }: { onRestored?: () => Promise<void> }) {
  const { prefs } = usePreferences();
  const toast = useToast();

  const [items, setItems] = useState<TrashItemResponse[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [resourceFilter, setResourceFilter] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search), 250);
    return () => window.clearTimeout(t);
  }, [search]);

  const load = useCallback(
    async (cursor: string | null, replace: boolean) => {
      if (replace) setLoading(true);
      setError(null);
      try {
        const res = await apiClient.listTrash({
          resource_type: resourceFilter || undefined,
          search: debouncedSearch || undefined,
          cursor,
          limit: 30,
        });
        setItems((prev) => (replace ? res.data.items : [...prev, ...res.data.items]));
        setTotalCount(res.data.total_count);
        setNextCursor(res.data.next_cursor ?? null);
        setHasMore(Boolean(res.data.has_more));
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Failed to load Trash.");
      } finally {
        setLoading(false);
      }
    },
    [resourceFilter, debouncedSearch],
  );

  useEffect(() => {
    void load(null, true);
  }, [load]);

  const visibleIds = useMemo(() => items.map((i) => i.id), [items]);
  const selection = useBulkSelection(visibleIds);

  async function handleRestore(ids: string[]) {
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const res = await apiClient.restoreTrash(ids);
      toast.push({ tone: "success", message: `Restored: ${res.data.message}` });
      selection.clear();
      await load(null, true);
      if (onRestored) await onRestored();
    } catch (err) {
      toast.push({
        tone: "error",
        message: err instanceof ApiError ? err.message : "Restore failed.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handlePurge(ids: string[]) {
    if (ids.length === 0) return;
    if (
      !window.confirm(
        `Permanently delete ${ids.length} item(s) from Trash? This cannot be undone.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.purgeTrash(ids, true);
      toast.push({ tone: "info", message: `Permanently removed: ${res.data.message}` });
      selection.clear();
      await load(null, true);
    } catch (err) {
      toast.push({
        tone: "error",
        message: err instanceof ApiError ? err.message : "Permanent delete failed.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleEmptyTrash() {
    if (totalCount === 0) return;
    const typed = window.prompt(
      `Type DELETE to permanently empty all ${totalCount} item(s) from Trash:`,
    );
    if (typed?.trim().toUpperCase() !== "DELETE") return;
    setBusy(true);
    try {
      const res = await apiClient.emptyTrash(true);
      toast.push({ tone: "info", message: `Trash emptied (${res.data.succeeded_count} removed).` });
      selection.clear();
      await load(null, true);
    } catch (err) {
      toast.push({
        tone: "error",
        message: err instanceof ApiError ? err.message : "Failed to empty Trash.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {error && <ErrorBanner message={error} onRetry={() => void load(null, true)} />}

      <Panel
        title={`Trash / Recently Deleted (${totalCount})`}
        subtitle="Soft-deleted items are kept for 30 days before permanent removal. Posted ledger entries are reversed instead of placed here."
        action={
          <Button
            size="sm"
            variant="danger"
            disabled={totalCount === 0 || busy}
            onClick={() => void handleEmptyTrash()}
            icon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
          >
            Empty Trash
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="relative sm:col-span-2">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: "var(--text-muted)" }}
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search deleted items…"
              className="pl-9"
            />
          </div>
          <Select value={resourceFilter} onChange={(e) => setResourceFilter(e.target.value)}>
            <option value="">All modules</option>
            {RESOURCE_FILTERS.filter(Boolean).map((rf) => (
              <option key={rf} value={rf}>
                {rf.replaceAll("_", " ")}
              </option>
            ))}
          </Select>
        </div>
      </Panel>

      <Panel noPadding>
        {loading ? (
          <SkeletonRows count={4} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Trash2 className="h-4 w-4" strokeWidth={1.75} />}
            title="Trash is empty"
            description="Deleted subscriptions, bills, budgets, goals, documents, and other records appear here for 30 days."
          />
        ) : (
          <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
            <li
              className="flex items-center gap-3 px-5 py-2 text-xs font-medium"
              style={{ backgroundColor: "var(--surface-subtle)", color: "var(--text-muted)" }}
            >
              <input
                type="checkbox"
                checked={selection.allPageSelected}
                onChange={selection.togglePage}
                aria-label="Select all items on page"
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Select all on page</span>
            </li>
            {items.map((item) => {
              const checked = selection.selectedIds.has(item.id);
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm"
                  style={{ borderColor: "var(--border)" }}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => selection.toggle(item.id)}
                      aria-label={`Select ${item.display_title}`}
                      className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-medium" style={{ color: "var(--text)" }}>
                          {item.display_title}
                        </p>
                        <Badge>{item.resource_type.replaceAll("_", " ")}</Badge>
                      </div>
                      <p className="num-tabular text-xs" style={{ color: "var(--text-muted)" }}>
                        {item.display_subtitle ? `${item.display_subtitle} · ` : ""}
                        Deleted {formatDate(item.deleted_at, prefs.date_format)} · Expires{" "}
                        {formatDate(item.expires_at, prefs.date_format)}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => void handleRestore([item.id])}
                      icon={<RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />}
                    >
                      Restore
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void handlePurge([item.id])}
                      style={{ color: "var(--neg-text)" }}
                    >
                      Delete forever
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {hasMore && nextCursor && (
          <div className="flex justify-center border-t p-3" style={{ borderColor: "var(--border)" }}>
            <Button size="sm" variant="secondary" onClick={() => void load(nextCursor, false)}>
              Load more
            </Button>
          </div>
        )}
      </Panel>

      <BulkActionToolbar
        count={selection.count}
        allPageSelected={selection.allPageSelected}
        onTogglePage={selection.togglePage}
        onClear={selection.clear}
        actions={[
          {
            id: "restore",
            label: "Restore selected",
            variant: "secondary",
            onClick: () => void handleRestore(selection.idsArray),
          },
          {
            id: "purge",
            label: "Delete permanently",
            variant: "danger",
            onClick: () => void handlePurge(selection.idsArray),
          },
        ]}
      />
    </div>
  );
}
