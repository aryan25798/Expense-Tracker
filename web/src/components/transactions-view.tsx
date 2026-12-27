"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Paperclip, Search } from "lucide-react";
import {
  apiClient,
  ApiError,
  type AccountResponse,
  type DocumentResponse,
  type TransactionResponse,
  type TransactionType,
} from "@/lib/api-client";
import { formatDate, formatMoney, formatRelativeDayGroup } from "@/lib/format";
import { usePreferences } from "@/lib/preferences";
import { BulkActionToolbar, BulkConfirmModal } from "./ui/bulk-action-bar";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Input,
  Panel,
  Select,
  SkeletonRows,
} from "./ui/primitives";
import { useToast } from "./ui/toast";

function accountPath(tx: TransactionResponse): string {
  const credit = tx.postings.find((p) => p.direction === "credit")?.account_name;
  const debit = tx.postings.find((p) => p.direction === "debit")?.account_name;
  if (credit && debit) return `${credit} → ${debit}`;
  return "—";
}

export function TransactionsView({
  accounts,
  initialSearch = "",
  refreshToken = 0,
  onNewTransaction,
  onMutated,
}: {
  accounts: AccountResponse[];
  initialSearch?: string;
  refreshToken?: number;
  onNewTransaction: () => void;
  onMutated: () => Promise<void>;
}) {
  const { prefs } = usePreferences();
  const toast = useToast();

  const [search, setSearch] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [txTypeFilter, setTxTypeFilter] = useState<"" | TransactionType>("");
  const [accountFilter, setAccountFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | "posted" | "reversed">("");

  const [items, setItems] = useState<TransactionResponse[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmReverseId, setConfirmReverseId] = useState<string | null>(null);
  const [receiptsByTx, setReceiptsByTx] = useState<Record<string, DocumentResponse[]>>({});
  const [uploadingReceiptTx, setUploadingReceiptTx] = useState<string | null>(null);

  const loadReceipts = useCallback(async (txId: string) => {
    try {
      const res = await apiClient.listTransactionReceipts(txId);
      setReceiptsByTx((prev) => ({ ...prev, [txId]: res.data }));
    } catch {
      // Non-blocking
    }
  }, []);

  async function handleAttachReceipt(txId: string, file: File | null) {
    if (!file) return;
    setUploadingReceiptTx(txId);
    try {
      await apiClient.attachTransactionReceipt(txId, file);
      toast.push({ tone: "success", message: "Receipt attached." });
      await loadReceipts(txId);
    } catch (err) {
      toast.push({
        tone: "error",
        message: err instanceof ApiError ? err.message : "Failed to attach receipt.",
      });
    } finally {
      setUploadingReceiptTx(null);
    }
  }

  async function handleOpenReceipt(docId: string) {
    try {
      const res = await apiClient.getDocumentSignedUrl(docId);
      if (res.data.available && res.data.signed_url) {
        window.open(res.data.signed_url, "_blank", "noopener,noreferrer");
      } else {
        toast.push({ tone: "info", message: "Receipt metadata saved (storage URL unavailable in this environment)." });
      }
    } catch {
      toast.push({ tone: "error", message: "Could not open receipt." });
    }
  }
  const [confirmBulkOpen, setConfirmBulkOpen] = useState(false);
  const [selectAllMatching, setSelectAllMatching] = useState(false);
  const [reversing, setReversing] = useState(false);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const fetchReqIdRef = useRef(0);
  const MAX_IN_MEMORY_TX = 250;

  useEffect(() => {
    setSearch(initialSearch);
    setDebouncedSearch(initialSearch);
  }, [initialSearch]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const fetchPage = useCallback(
    async (cursor: string | null, replace: boolean) => {
      const reqId = ++fetchReqIdRef.current;
      if (replace) {
        setLoading(true);
        setError(null);
      } else {
        setLoadingMore(true);
      }
      try {
        const res = await apiClient.listTransactions({
          limit: 25,
          cursor,
          search: debouncedSearch,
          tx_type: txTypeFilter || undefined,
          account_id: accountFilter || undefined,
          status: statusFilter || undefined,
        });
        if (reqId !== fetchReqIdRef.current) return;
        setItems((prev) => {
          if (replace) return res.data.items;
          const merged = [...prev, ...res.data.items];
          return merged.length > MAX_IN_MEMORY_TX
            ? merged.slice(merged.length - MAX_IN_MEMORY_TX)
            : merged;
        });
        setNextCursor(res.data.next_cursor);
        setHasMore(res.data.has_more);
        if (replace) setSelectedIds(new Set());
      } catch (err) {
        if (reqId !== fetchReqIdRef.current) return;
        setError(err instanceof ApiError ? err.message : "Failed to load transactions.");
      } finally {
        if (reqId === fetchReqIdRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [debouncedSearch, txTypeFilter, accountFilter, statusFilter],
  );

  useEffect(() => {
    void fetchPage(null, true);
  }, [fetchPage, refreshToken]);

  // Infinite scroll sentinel
  useEffect(() => {
    if (!hasMore || loadingMore || loading || !sentinelRef.current) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && nextCursor) {
          void fetchPage(nextCursor, false);
        }
      },
      { rootMargin: "120px" },
    );
    obs.observe(sentinelRef.current);
    return () => obs.disconnect();
  }, [hasMore, loadingMore, loading, nextCursor, fetchPage]);

  async function handleConfirmReverse() {
    if (!confirmReverseId) return;
    setReversing(true);
    try {
      await apiClient.reverseTransaction(confirmReverseId, "Reversed from transaction ledger");
      toast.push({ tone: "success", message: "Reversal entry posted." });
      setConfirmReverseId(null);
      await fetchPage(null, true);
      await onMutated();
    } catch (err) {
      toast.push({
        tone: "error",
        message: err instanceof ApiError ? err.message : "Failed to reverse transaction.",
      });
    } finally {
      setReversing(false);
    }
  }

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const mobileGroups = useMemo(() => {
    const map = new Map<string, TransactionResponse[]>();
    for (const tx of items) {
      const key = formatRelativeDayGroup(tx.occurred_at, prefs.date_format);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(tx);
    }
    return Array.from(map.entries());
  }, [items, prefs.date_format]);

  return (
    <div className="space-y-4">
      {error && <ErrorBanner message={error} onRetry={() => void fetchPage(null, true)} />}

      <Panel
        title="Transaction Ledger"
        subtitle="Newest first · Server-side filtered and cursor-paginated"
        noPadding
      >
        {/* Server-side Filter Bar */}
        <div
          className="flex flex-col gap-3 border-b px-5 py-3.5"
          style={{ borderColor: "var(--border)" }}
        >
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: "var(--text-muted)" }}
                aria-hidden="true"
              />
              <Input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search description or merchant…"
                aria-label="Search transactions"
                className="pl-9"
              />
            </div>
            <Select
              aria-label="Filter by account"
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
              className="sm:w-48"
            >
              <option value="">All accounts</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "" | "posted" | "reversed")}
              className="sm:w-36"
            >
              <option value="">All statuses</option>
              <option value="posted">Posted</option>
              <option value="reversed">Reversed</option>
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by type">
            {(
              [
                ["", "All"],
                ["expense", "Expense"],
                ["income", "Income"],
                ["transfer", "Transfer"],
                ["credit_card_payment", "Card payment"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={label}
                type="button"
                onClick={() => setTxTypeFilter(val)}
                className="rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer"
                style={{
                  backgroundColor:
                    txTypeFilter === val ? "var(--accent)" : "var(--surface-subtle)",
                  color:
                    txTypeFilter === val ? "var(--accent-fg)" : "var(--text-secondary)",
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Sticky Bulk Action Bar */}
        <BulkActionToolbar
          count={selectedIds.size}
          selectAllMatching={selectAllMatching}
          allPageSelected={
            items.length > 0 &&
            items.filter((t) => t.status !== "reversed").every((t) => selectedIds.has(t.id))
          }
          hasMore={hasMore}
          onTogglePage={() => {
            setSelectAllMatching(false);
            const eligible = items.filter((t) => t.status !== "reversed").map((t) => t.id);
            const allChecked = eligible.length > 0 && eligible.every((id) => selectedIds.has(id));
            setSelectedIds((prev) => {
              const next = new Set(prev);
              if (allChecked) eligible.forEach((id) => next.delete(id));
              else eligible.forEach((id) => next.add(id));
              return next;
            });
          }}
          onSelectAllMatching={() => setSelectAllMatching(true)}
          onClear={() => {
            setSelectedIds(new Set());
            setSelectAllMatching(false);
          }}
          actions={[
            {
              id: "reverse",
              label: "Reverse selected",
              variant: "danger",
              onClick: () => setConfirmBulkOpen(true),
            },
          ]}
        />

        {loading && items.length === 0 ? (
          <SkeletonRows count={6} />
        ) : items.length === 0 ? (
          <EmptyState
            title="No matching transactions"
            description="Try adjusting your filters or record a new transaction."
            action={<Button size="sm" onClick={onNewTransaction}>Record transaction</Button>}
          />
        ) : (
          <>
            {/* Desktop Semantic Table (>= md) */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead
                  className="sticky top-0 z-10 border-b text-xs font-medium"
                  style={{
                    backgroundColor: "var(--surface-subtle)",
                    borderColor: "var(--border)",
                    color: "var(--text-muted)",
                  }}
                >
                  <tr>
                    <th className="w-10 px-4 py-2.5">
                      <span className="sr-only">Select</span>
                    </th>
                    <th className="px-3 py-2.5 font-semibold">Date</th>
                    <th className="px-3 py-2.5 font-semibold">Description</th>
                    <th className="px-3 py-2.5 font-semibold">Type</th>
                    <th className="px-3 py-2.5 font-semibold">Accounts</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Amount</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="w-12 px-3 py-2.5">
                      <span className="sr-only">Details</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: "var(--border)" }}>
                  {items.map((tx) => {
                    const isExpanded = expandedId === tx.id;
                    const isIncome = tx.tx_type === "income";
                    const isExpense = tx.tx_type === "expense";
                    const isPending = (tx.status as string) === "pending_sync";
                    return (
                      <React.Fragment key={tx.id}>
                        <tr className="tx-row-virtual" style={{ borderColor: "var(--border)" }}>
                          <td className="px-4 row-pad">
                            <input
                              type="checkbox"
                              disabled={tx.status === "reversed" || isPending}
                              checked={selectedIds.has(tx.id)}
                              onChange={() => toggleSelected(tx.id)}
                              aria-label={`Select ${tx.description}`}
                              className="h-4 w-4 accent-[var(--accent)]"
                            />
                          </td>
                          <td
                            className="whitespace-nowrap px-3 row-pad text-xs"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {formatDate(tx.occurred_at, prefs.date_format)}
                          </td>
                          <td className="max-w-[240px] px-3 row-pad">
                            <p className="truncate font-medium" style={{ color: "var(--text)" }}>
                              {tx.description}
                            </p>
                            {tx.merchant && (
                              <p className="truncate text-xs" style={{ color: "var(--text-muted)" }}>
                                {tx.merchant}
                              </p>
                            )}
                          </td>
                          <td className="px-3 row-pad">
                            <Badge
                              tone={isIncome ? "positive" : isExpense ? "neutral" : "info"}
                            >
                              {tx.tx_type.replaceAll("_", " ")}
                            </Badge>
                          </td>
                          <td
                            className="max-w-[220px] truncate px-3 row-pad text-xs"
                            style={{ color: "var(--text-secondary)" }}
                          >
                            {accountPath(tx)}
                          </td>
                          <td
                            className="whitespace-nowrap px-3 row-pad text-right font-mono-num font-semibold"
                            style={{ color: isIncome ? "var(--pos-text)" : "var(--text)" }}
                          >
                            {isIncome ? "+" : isExpense ? "−" : ""}
                            {formatMoney(tx.amount, tx.currency, prefs.number_locale)}
                          </td>
                          <td className="px-3 row-pad">
                            <Badge
                              tone={
                                tx.status === "reversed"
                                  ? "warning"
                                  : isPending
                                    ? "info"
                                    : "positive"
                              }
                            >
                              {isPending ? "Pending sync" : tx.status}
                            </Badge>
                          </td>
                          <td className="px-3 row-pad text-right">
                            <button
                              type="button"
                              onClick={() => {
                                const nextId = isExpanded ? null : tx.id;
                                setExpandedId(nextId);
                                if (nextId && !isPending) void loadReceipts(nextId);
                              }}
                              aria-expanded={isExpanded}
                              aria-label="Toggle postings"
                              className="rounded p-1 cursor-pointer"
                              style={{ color: "var(--text-secondary)" }}
                            >
                              {isExpanded ? (
                                <ChevronUp className="h-4 w-4" />
                              ) : (
                                <ChevronDown className="h-4 w-4" />
                              )}
                            </button>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr style={{ backgroundColor: "var(--surface-subtle)" }}>
                            <td colSpan={8} className="px-6 py-4 text-xs">
                              <div className="space-y-2">
                                <p className="font-semibold" style={{ color: "var(--text-secondary)" }}>
                                  Double-entry postings
                                </p>
                                {tx.postings.map((p) => (
                                  <div key={p.id} className="flex items-center justify-between gap-4">
                                    <span>
                                      <span className="mr-2 font-medium" style={{ color: "var(--text-muted)" }}>
                                        {p.direction}
                                      </span>
                                      {p.account_name}
                                    </span>
                                    <span className="font-mono-num">
                                      {formatMoney(p.amount, p.currency, prefs.number_locale)}
                                    </span>
                                  </div>
                                ))}
                                {!isPending && (
                                  <div
                                    className="mt-3 space-y-1.5 border-t pt-2.5"
                                    style={{ borderColor: "var(--border)" }}
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span
                                        className="inline-flex items-center gap-1 font-semibold"
                                        style={{ color: "var(--text-secondary)" }}
                                      >
                                        <Paperclip className="h-3.5 w-3.5" strokeWidth={1.75} />
                                        Receipts ({(receiptsByTx[tx.id] ?? []).length})
                                      </span>
                                      <label className="cursor-pointer font-medium underline" style={{ color: "var(--accent)" }}>
                                        {uploadingReceiptTx === tx.id ? "Uploading…" : "Attach receipt (PNG/JPG/PDF)"}
                                        <input
                                          type="file"
                                          accept="image/png,image/jpeg,application/pdf"
                                          className="sr-only"
                                          disabled={uploadingReceiptTx === tx.id}
                                          onChange={(e) => {
                                            void handleAttachReceipt(tx.id, e.target.files?.[0] ?? null);
                                            e.target.value = "";
                                          }}
                                        />
                                      </label>
                                    </div>
                                    {(receiptsByTx[tx.id] ?? []).length > 0 && (
                                      <ul className="space-y-1">
                                        {(receiptsByTx[tx.id] ?? []).map((doc) => (
                                          <li key={doc.id} className="flex items-center justify-between gap-2">
                                            <span className="truncate" style={{ color: "var(--text)" }}>
                                              {doc.filename}
                                            </span>
                                            <button
                                              type="button"
                                              onClick={() => void handleOpenReceipt(doc.id)}
                                              className="shrink-0 font-medium underline cursor-pointer"
                                              style={{ color: "var(--accent)" }}
                                            >
                                              Open
                                            </button>
                                          </li>
                                        ))}
                                      </ul>
                                    )}
                                  </div>
                                )}
                                <div
                                  className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5"
                                  style={{ borderColor: "var(--border)" }}
                                >
                                  <span style={{ color: "var(--text-muted)" }}>
                                    Edits are made via reversal + new entry to preserve the audit trail.
                                  </span>
                                  {tx.status !== "reversed" && !isPending && (
                                    <Button
                                      size="sm"
                                      variant="danger"
                                      onClick={() => setConfirmReverseId(tx.id)}
                                    >
                                      Reverse entry
                                    </Button>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Date-Grouped List (< md) */}
            <div className="divide-y md:hidden" style={{ borderColor: "var(--border)" }}>
              {mobileGroups.map(([dayLabel, groupItems]) => (
                <div key={dayLabel}>
                  <p
                    className="px-4 py-1.5 text-xs font-medium"
                    style={{ backgroundColor: "var(--surface-subtle)", color: "var(--text-muted)" }}
                  >
                    {dayLabel}
                  </p>
                  <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
                    {groupItems.map((tx) => {
                      const isExpanded = expandedId === tx.id;
                      const isIncome = tx.tx_type === "income";
                      const isExpense = tx.tx_type === "expense";
                      return (
                        <li key={tx.id} className="tx-row-virtual px-4 row-pad">
                          <button
                            type="button"
                            onClick={() => {
                              const nextId = isExpanded ? null : tx.id;
                              setExpandedId(nextId);
                              if (nextId) void loadReceipts(nextId);
                            }}
                            className="flex w-full items-center justify-between gap-3 text-left cursor-pointer"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium" style={{ color: "var(--text)" }}>
                                {tx.description}
                              </p>
                              <p className="truncate text-xs" style={{ color: "var(--text-muted)" }}>
                                {tx.tx_type.replaceAll("_", " ")}
                                {tx.merchant ? ` · ${tx.merchant}` : ""}
                              </p>
                            </div>
                            <span
                              className="shrink-0 font-mono-num text-sm font-semibold"
                              style={{ color: isIncome ? "var(--pos-text)" : "var(--text)" }}
                            >
                              {isIncome ? "+" : isExpense ? "−" : ""}
                              {formatMoney(tx.amount, tx.currency, prefs.number_locale)}
                            </span>
                          </button>
                          {isExpanded && (
                            <div
                              className="mt-2.5 rounded-lg border p-3 text-xs space-y-1.5"
                              style={{
                                backgroundColor: "var(--surface-subtle)",
                                borderColor: "var(--border)",
                              }}
                            >
                              <p style={{ color: "var(--text-secondary)" }}>{accountPath(tx)}</p>
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                <span
                                  className="inline-flex items-center gap-1 font-semibold"
                                  style={{ color: "var(--text-secondary)" }}
                                >
                                  <Paperclip className="h-3.5 w-3.5" strokeWidth={1.75} />
                                  Receipts ({(receiptsByTx[tx.id] ?? []).length})
                                </span>
                                <label className="cursor-pointer font-medium underline" style={{ color: "var(--accent)" }}>
                                  {uploadingReceiptTx === tx.id ? "Uploading…" : "Attach receipt (PNG/JPG/PDF)"}
                                  <input
                                    type="file"
                                    accept="image/png,image/jpeg,application/pdf"
                                    className="sr-only"
                                    disabled={uploadingReceiptTx === tx.id}
                                    onChange={(e) => {
                                      void handleAttachReceipt(tx.id, e.target.files?.[0] ?? null);
                                      e.target.value = "";
                                    }}
                                  />
                                </label>
                              </div>
                              {(receiptsByTx[tx.id] ?? []).map((doc) => (
                                <div key={doc.id} className="flex items-center justify-between gap-2">
                                  <span className="truncate" style={{ color: "var(--text)" }}>
                                    {doc.filename}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenReceipt(doc.id)}
                                    className="shrink-0 font-medium underline cursor-pointer"
                                    style={{ color: "var(--accent)" }}
                                  >
                                    Open
                                  </button>
                                </div>
                              ))}
                              <p style={{ color: "var(--text-muted)" }}>
                                Edits are made via reversal + new entry to preserve the audit trail.
                              </p>
                              {tx.status !== "reversed" && (
                                <Button
                                  size="sm"
                                  variant="danger"
                                  onClick={() => setConfirmReverseId(tx.id)}
                                >
                                  Reverse entry
                                </Button>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Infinite scroll sentinel + button fallback */}
        {hasMore && (
          <div
            ref={sentinelRef}
            className="flex justify-center border-t p-4"
            style={{ borderColor: "var(--border)" }}
          >
            <Button
              variant="secondary"
              size="sm"
              loading={loadingMore}
              onClick={() => nextCursor && void fetchPage(nextCursor, false)}
            >
              Load more
            </Button>
          </div>
        )}
      </Panel>

      <ConfirmDialog
        open={confirmReverseId !== null}
        title="Post reversal entry?"
        description="This posts an offsetting reversal journal entry to preserve your immutable double-entry audit trail."
        confirmLabel="Post reversal"
        danger
        loading={reversing}
        onConfirm={handleConfirmReverse}
        onCancel={() => setConfirmReverseId(null)}
      />

      <BulkConfirmModal
        open={confirmBulkOpen}
        resourceType="transactions"
        action="reverse"
        ids={Array.from(selectedIds)}
        selectAllMatching={selectAllMatching}
        filters={{
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
          ...(txTypeFilter ? { tx_type: txTypeFilter } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
        }}
        onClose={() => setConfirmBulkOpen(false)}
        onCompleted={() => {
          setSelectedIds(new Set());
          setSelectAllMatching(false);
          void fetchPage(null, true);
          void onMutated();
        }}
      />
    </div>
  );
}
