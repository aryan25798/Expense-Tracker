"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, CheckSquare, RotateCcw, Trash2, X } from "lucide-react";
import {
  apiClient,
  ApiError,
  type BulkActionResponse,
  type BulkActionType,
  type BulkPreviewResponse,
  type BulkResourceType,
} from "@/lib/api-client";
import { Badge, Button, Input } from "./primitives";

export function SelectionToggleButton({
  active,
  onToggle,
  disabled,
}: {
  active: boolean;
  onToggle: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      size="sm"
      variant={active ? "secondary" : "ghost"}
      onClick={onToggle}
      disabled={disabled}
      icon={<CheckSquare className="h-3.5 w-3.5" strokeWidth={1.75} />}
    >
      {active ? "Done" : "Select"}
    </Button>
  );
}

export interface BulkToolbarAction {
  id: string;
  label: string;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  onClick: () => void;
}

export function BulkActionToolbar({
  count,
  selectAllMatching = false,
  allPageSelected = false,
  hasMore = false,
  onSelectAllMatching,
  onTogglePage,
  onClear,
  actions,
}: {
  count: number;
  selectAllMatching?: boolean;
  allPageSelected?: boolean;
  hasMore?: boolean;
  onSelectAllMatching?: () => void;
  onTogglePage?: () => void;
  onClear: () => void;
  actions: BulkToolbarAction[];
}) {
  if (count === 0 && !selectAllMatching) return null;

  return (
    <div
      role="region"
      aria-label="Bulk actions"
      className="sticky bottom-20 z-30 mr-14 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 sm:mr-28 lg:bottom-4 lg:mr-32"
      style={{
        backgroundColor: "var(--nav-bg)",
        borderColor: "var(--nav-border)",
        color: "var(--nav-text)",
        boxShadow: "0 10px 28px rgba(11, 31, 58, 0.28)",
      }}
    >
      <div className="flex flex-wrap items-center gap-2.5 text-xs">
        <span className="num-tabular font-semibold">
          {selectAllMatching ? "All matching records selected" : `${count} selected`}
        </span>
        {onTogglePage && (
          <button
            type="button"
            onClick={onTogglePage}
            className="underline cursor-pointer"
            style={{ color: "var(--nav-active-indicator)" }}
          >
            {allPageSelected ? "Deselect page" : "Select page"}
          </button>
        )}
        {allPageSelected && hasMore && !selectAllMatching && onSelectAllMatching && (
          <button
            type="button"
            onClick={onSelectAllMatching}
            className="rounded-md px-2 py-0.5 font-medium cursor-pointer"
            style={{ backgroundColor: "rgba(96, 165, 250, 0.2)", color: "#bfdbfe" }}
          >
            Select all matching filter
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {actions.map((act) => (
          <Button
            key={act.id}
            size="sm"
            variant={act.variant ?? "secondary"}
            onClick={act.onClick}
          >
            {act.label}
          </Button>
        ))}
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear selection"
          className="rounded-md p-1.5 cursor-pointer"
          style={{ color: "var(--nav-text-muted)" }}
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
}

export function BulkConfirmModal({
  open,
  resourceType,
  action,
  ids,
  selectAllMatching = false,
  filters = {},
  onClose,
  onCompleted,
}: {
  open: boolean;
  resourceType: BulkResourceType;
  action: BulkActionType;
  ids: string[];
  selectAllMatching?: boolean;
  filters?: Record<string, unknown>;
  onClose: () => void;
  onCompleted: (result: BulkActionResponse) => void;
}) {
  const [preview, setPreview] = useState<BulkPreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [typedConfirm, setTypedConfirm] = useState("");
  const [result, setResult] = useState<BulkActionResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setPreview(null);
      setResult(null);
      setError(null);
      setTypedConfirm("");
      return;
    }
    let cancelled = false;
    setLoadingPreview(true);
    setError(null);
    void apiClient
      .previewBulkAction({
        resource_type: resourceType,
        action,
        ids,
        select_all_matching: selectAllMatching,
        filters,
      })
      .then((res) => {
        if (!cancelled) setPreview(res.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : "Could not preview bulk action.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, resourceType, action, ids, selectAllMatching, filters]);

  if (!open) return null;

  const needsTyped = Boolean(preview?.requires_typed_confirmation);
  const canConfirm =
    Boolean(preview) &&
    !executing &&
    (preview?.eligible_count ?? 0) > 0 &&
    (!needsTyped || typedConfirm.trim().toUpperCase() === "DELETE");

  async function handleExecute() {
    if (!canConfirm) return;
    setExecuting(true);
    setError(null);
    try {
      const res = await apiClient.executeBulkAction({
        resource_type: resourceType,
        action,
        ids,
        select_all_matching: selectAllMatching,
        filters,
        confirm_permanent: action === "permanent_delete",
      });
      setResult(res.data);
      onCompleted(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Bulk operation failed.");
    } finally {
      setExecuting(false);
    }
  }

  const label = resourceType.replaceAll("_", " ");
  const actionTitle =
    preview?.strategy === "reverse"
      ? `Reverse selected ${label}?`
      : preview?.strategy === "archive"
        ? `Archive selected ${label}?`
        : preview?.strategy === "mark_read"
          ? `Mark selected ${label} read?`
          : preview?.strategy === "permanent_delete"
            ? `Permanently delete ${label}?`
            : `Delete selected ${label}?`;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Confirm bulk action"
    >
      <div
        className="pfcc-backdrop fixed inset-0"
        style={{ backgroundColor: "var(--backdrop)" }}
        onClick={() => !executing && onClose()}
      />
      <div
        className="relative z-10 w-full max-w-md space-y-4 rounded-2xl border p-5"
        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
      >
        {result ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0"
                style={{ color: result.failed_count > 0 ? "var(--warn-text)" : "var(--pos-text)" }}
              />
              <div>
                <h2 className="text-base font-semibold" style={{ color: "var(--text)" }}>
                  Bulk action complete
                </h2>
                <p className="mt-1 text-sm" style={{ color: "var(--text-secondary)" }}>
                  {result.message}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge tone="positive">{result.succeeded_count} succeeded</Badge>
              {result.skipped_count > 0 && (
                <Badge tone="warning">{result.skipped_count} skipped</Badge>
              )}
              {result.failed_count > 0 && (
                <Badge tone="negative">{result.failed_count} failed</Badge>
              )}
            </div>
            <div className="flex justify-end">
              <Button size="sm" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                {preview?.strategy === "mark_read" || preview?.strategy === "restore" ? (
                  <RotateCcw className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--accent)" }} />
                ) : (
                  <Trash2 className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--neg-text)" }} />
                )}
                <div>
                  <h2 className="text-base font-semibold" style={{ color: "var(--text)" }}>
                    {loadingPreview ? "Checking selected records…" : actionTitle}
                  </h2>
                  {preview && (
                    <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                      {preview.explanation}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                disabled={executing}
                onClick={onClose}
                className="rounded p-1 cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {error && (
              <div
                className="rounded-lg px-3 py-2 text-xs"
                style={{ backgroundColor: "var(--neg-bg)", color: "var(--neg-text)" }}
              >
                {error}
              </div>
            )}

            {preview && (
              <div className="space-y-3">
                <div
                  className="grid grid-cols-3 gap-2 rounded-xl border p-3 text-center"
                  style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border)" }}
                >
                  <div>
                    <p className="num-tabular text-base font-semibold" style={{ color: "var(--text)" }}>
                      {preview.total_matched}
                    </p>
                    <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                      Matched
                    </p>
                  </div>
                  <div>
                    <p className="num-tabular text-base font-semibold" style={{ color: "var(--pos-text)" }}>
                      {preview.eligible_count}
                    </p>
                    <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                      Affected
                    </p>
                  </div>
                  <div>
                    <p className="num-tabular text-base font-semibold" style={{ color: "var(--warn-text)" }}>
                      {preview.ineligible_count}
                    </p>
                    <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                      Skipped
                    </p>
                  </div>
                </div>

                {preview.warnings.length > 0 && (
                  <div
                    className="space-y-1 rounded-lg px-3 py-2 text-xs"
                    style={{ backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" }}
                  >
                    {preview.warnings.map((w) => (
                      <p key={w} className="flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>{w}</span>
                      </p>
                    ))}
                  </div>
                )}

                <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                  Reversible:{" "}
                  <strong style={{ color: "var(--text)" }}>
                    {preview.is_reversible ? "Yes" : "No (creates permanent audit trail)"}
                  </strong>
                </p>

                {needsTyped && (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium" style={{ color: "var(--text)" }}>
                      Type <strong>DELETE</strong> to confirm this sensitive bulk operation
                    </label>
                    <Input
                      value={typedConfirm}
                      onChange={(e) => setTypedConfirm(e.target.value)}
                      placeholder="DELETE"
                      autoFocus
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="secondary" disabled={executing} onClick={onClose}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant={preview?.strategy === "mark_read" ? "primary" : "danger"}
                loading={executing}
                disabled={!canConfirm}
                onClick={() => void handleExecute()}
              >
                {executing ? "Processing…" : "Confirm"}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
