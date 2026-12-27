"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Bell, CheckCheck, ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import { apiClient, ApiError, type NotificationResponse } from "@/lib/api-client";
import { formatDate } from "@/lib/format";
import { usePreferences } from "@/lib/preferences";
import { useBulkSelection } from "@/lib/use-bulk-selection";
import type { WorkspaceTab } from "./app-shell";
import { BulkActionToolbar, BulkConfirmModal, SelectionToggleButton } from "./ui/bulk-action-bar";
import { PaginationBar } from "./ui/pagination";
import { Badge, Button, Drawer, EmptyState, ErrorBanner, SkeletonRows } from "./ui/primitives";
import { useToast } from "./ui/toast";

const CATEGORIES = ["", "bill", "budget", "credit_card", "insurance", "system"];

export function NotificationCenterDrawer({
  open,
  onClose,
  onNavigate,
  onUnreadChange,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (tab: WorkspaceTab) => void;
  onUnreadChange: (count: number) => void;
}) {
  const { prefs } = usePreferences();
  const toast = useToast();

  const [items, setItems] = useState<NotificationResponse[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [category, setCategory] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bulkAction, setBulkAction] = useState<"mark_read" | "delete" | null>(null);
  const sel = useBulkSelection(items.map((n) => n.id));

  const load = useCallback(
    async (cursor: string | null, replace: boolean) => {
      if (replace) setLoading(true);
      else setLoadingMore(true);
      setError(null);
      try {
        const res = await apiClient.listNotificationsPaged({
          limit: 20,
          cursor,
          category: category || undefined,
          unread_only: unreadOnly,
        });
        setItems((prev) =>
          replace ? res.data.notifications : [...prev, ...res.data.notifications],
        );
        setUnreadCount(res.data.unread_count);
        setNextCursor(res.data.next_cursor ?? null);
        setHasMore(Boolean(res.data.has_more));
        onUnreadChange(res.data.unread_count);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Failed to load notifications.");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [category, unreadOnly, onUnreadChange],
  );

  useEffect(() => {
    if (open) void load(null, true);
  }, [open, load]);

  async function handleGenerate() {
    try {
      await apiClient.generateReminders();
      toast.push({ tone: "success", message: "Reminders refreshed." });
      await load(null, true);
    } catch (err) {
      toast.push({
        tone: "error",
        message: err instanceof ApiError ? err.message : "Scan failed.",
      });
    }
  }

  async function handleRead(n: NotificationResponse) {
    if (!n.is_read) {
      await apiClient.markNotificationRead(n.id);
    }
    if (n.deep_link) {
      const tab = new URL(n.deep_link, "http://localhost").searchParams.get("tab");
      if (tab) {
        onNavigate(tab as WorkspaceTab);
        onClose();
        return;
      }
    }
    await load(null, true);
  }

  async function handleReadAll() {
    await apiClient.markAllNotificationsRead();
    await load(null, true);
  }

  async function handleDismiss(id: string) {
    try {
      await apiClient.dismissNotification(id);
      await load(null, true);
    } catch {
      toast.push({ tone: "error", message: "Could not dismiss notification." });
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Notifications"
      subtitle={`${unreadCount} unread alert${unreadCount === 1 ? "" : "s"}`}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void handleGenerate()}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Scan reminders
          </Button>
          {unreadCount > 0 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void handleReadAll()}
              icon={<CheckCheck className="h-3.5 w-3.5" />}
            >
              Mark all read
            </Button>
          )}
        </div>

        {/* Category + unread filters */}
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORIES.map((c) => (
            <button
              key={c || "all"}
              type="button"
              onClick={() => setCategory(c)}
              className="rounded-md px-2.5 py-1 text-[11px] font-medium capitalize cursor-pointer"
              style={{
                backgroundColor: category === c ? "var(--accent)" : "var(--surface-subtle)",
                color: category === c ? "var(--accent-fg)" : "var(--text-secondary)",
              }}
            >
              {c ? c.replace("_", " ") : "All"}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setUnreadOnly((v) => !v)}
            className="ml-auto rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer"
            style={{
              backgroundColor: unreadOnly ? "var(--accent-soft)" : "var(--surface)",
              borderColor: unreadOnly ? "var(--accent)" : "var(--border)",
              color: unreadOnly ? "var(--accent)" : "var(--text-secondary)",
            }}
          >
            Unread only
          </button>
          <SelectionToggleButton
            active={sel.selectionMode}
            onToggle={sel.toggleMode}
            disabled={items.length === 0}
          />
        </div>

        {error && <ErrorBanner message={error} onRetry={() => void load(null, true)} />}

        {loading && items.length === 0 ? (
          <SkeletonRows count={4} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-4 w-4" />}
            title="All caught up"
            description="No notifications match your current filter."
          />
        ) : (
          <div className="rounded-xl border overflow-hidden" style={{ borderColor: "var(--border)" }}>
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {items.map((n) => (
                <li
                  key={n.id}
                  className="space-y-1.5 p-3.5 text-sm"
                  style={{
                    borderColor: "var(--border)",
                    backgroundColor: n.is_read ? "transparent" : "var(--surface-subtle)",
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    {sel.selectionMode && (
                      <input
                        type="checkbox"
                        checked={sel.selectedIds.has(n.id)}
                        onChange={() => sel.toggle(n.id)}
                        aria-label={`Select ${n.title}`}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => void handleRead(n)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-medium text-xs" style={{ color: "var(--text)" }}>
                          {n.title}
                        </p>
                        <Badge
                          tone={
                            n.severity === "critical"
                              ? "negative"
                              : n.severity === "warning"
                                ? "warning"
                                : "info"
                          }
                        >
                          {n.category.replace("_", " ")}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs" style={{ color: "var(--text-secondary)" }}>
                        {n.message}
                      </p>
                      <p className="mt-1 inline-flex items-center gap-1 text-[10px]" style={{ color: "var(--text-muted)" }}>
                        {formatDate(n.created_at, prefs.date_format)} · Open <ExternalLink className="h-2.5 w-2.5" />
                      </p>
                    </button>
                    <button
                      type="button"
                      aria-label="Dismiss notification"
                      onClick={() => void handleDismiss(n.id)}
                      className="rounded p-1 cursor-pointer"
                      style={{ color: "var(--text-muted)" }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <PaginationBar
              itemCount={items.length}
              hasMore={hasMore}
              loading={loadingMore}
              onLoadMore={() => nextCursor && void load(nextCursor, false)}
              label="alerts"
            />
          </div>
        )}
        <BulkActionToolbar
          count={sel.count}
          allPageSelected={sel.allPageSelected}
          onTogglePage={sel.togglePage}
          onClear={sel.clear}
          actions={[
            {
              id: "mark_read",
              label: "Mark read",
              variant: "secondary",
              onClick: () => setBulkAction("mark_read"),
            },
            {
              id: "delete",
              label: "Delete",
              variant: "danger",
              onClick: () => setBulkAction("delete"),
            },
          ]}
        />
        <BulkConfirmModal
          open={bulkAction !== null}
          resourceType="notifications"
          action={bulkAction ?? "mark_read"}
          ids={sel.idsArray}
          onClose={() => setBulkAction(null)}
          onCompleted={() => {
            sel.exitMode();
            void load(null, true);
          }}
        />
      </div>
    </Drawer>
  );
}
