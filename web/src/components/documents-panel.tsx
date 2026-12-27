"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowRight, FileText, Upload } from "lucide-react";
import {
  apiClient,
  ApiError,
  type AccountResponse,
  type DocumentDetailResponse,
  type DocumentResponse,
} from "@/lib/api-client";
import { useBulkSelection } from "@/lib/use-bulk-selection";
import { BulkActionToolbar, BulkConfirmModal, SelectionToggleButton } from "./ui/bulk-action-bar";
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  FormField,
  Panel,
  Select,
  SuccessBanner,
} from "./ui/primitives";

export function DocumentsPanel({
  accounts,
  onImported,
}: {
  accounts: AccountResponse[];
  onImported: () => Promise<void>;
}) {
  const [docs, setDocs] = useState<DocumentResponse[]>([]);
  const [selected, setSelected] = useState<DocumentDetailResponse | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState("bank_statement");
  const [assetId, setAssetId] = useState("");
  const [expenseId, setExpenseId] = useState("");
  const [incomeId, setIncomeId] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [docBulkOpen, setDocBulkOpen] = useState(false);
  const docSel = useBulkSelection(docs.map((d) => d.id));

  const loadDocs = useCallback(async () => {
    setError(null);
    try {
      setDocs((await apiClient.listDocuments()).data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load documents.");
    }
  }, []);

  useEffect(() => {
    void loadDocs();
  }, [loadDocs]);

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setUploading(true);
    setError(null);
    setMessage(null);
    try {
      const detail = await apiClient.uploadDocument(file, category);
      setSelected(detail);
      setFile(null);
      setMessage(`Extracted ${detail.items.length} rows from ${detail.document.filename}.`);
      await loadDocs();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  async function openDoc(id: string) {
    setError(null);
    try {
      setSelected((await apiClient.getDocument(id)).data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load document details.");
    }
  }

  async function setItemStatus(itemId: string, reviewStatus: "approved" | "rejected") {
    if (!selected) return;
    setError(null);
    try {
      await apiClient.reviewDocumentItem(selected.document.id, itemId, {
        review_status: reviewStatus,
      });
      setSelected((await apiClient.getDocument(selected.document.id)).data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update item status.");
    }
  }

  async function handleImport() {
    if (!selected || !assetId || !expenseId || !incomeId) {
      setError("Select asset, expense, and income accounts before importing.");
      return;
    }
    setError(null);
    setMessage(null);
    try {
      const res = await apiClient.importDocument(selected.document.id, {
        asset_account_id: assetId,
        expense_account_id: expenseId,
        income_account_id: incomeId,
      });
      setMessage(
        `Imported ${res.data.imported_count} approved rows (${res.data.skipped_count} skipped).`,
      );
      setSelected((await apiClient.getDocument(selected.document.id)).data);
      await loadDocs();
      await onImported();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Batch import failed.");
    }
  }

  const assets = accounts.filter((a) => a.account_type === "asset");
  const expenses = accounts.filter((a) => a.account_type === "expense");
  const incomes = accounts.filter((a) => a.account_type === "income");

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} />}
      {message && <SuccessBanner message={message} />}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title="Upload statement or receipt"
          subtitle="CSV, XLSX, PDF, JPEG, PNG (max 15 MB). Scanned and staged for review."
        >
          <form id="upload-statement-form" onSubmit={(e) => void handleUpload(e)} className="space-y-4">
            <FormField label="Document category" htmlFor="doc-category">
              <Select
                id="doc-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="bank_statement">Bank statement</option>
                <option value="credit_card_statement">Credit card statement</option>
                <option value="receipt">Receipt</option>
                <option value="tax_form">Tax form</option>
                <option value="insurance_policy">Insurance policy</option>
              </Select>
            </FormField>
            <FormField label="Select file" htmlFor="doc-file">
              <input
                id="doc-file"
                type="file"
                required
                accept=".csv,.xlsx,.pdf,.jpg,.jpeg,.png"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="w-full rounded-lg border px-3 py-2 text-xs"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text)",
                }}
              />
            </FormField>
            <Button
              type="submit"
              className="w-full"
              loading={uploading}
              disabled={!file}
              icon={<Upload className="h-3.5 w-3.5" strokeWidth={1.75} />}
            >
              {uploading ? "Scanning & extracting…" : "Upload & extract"}
            </Button>
          </form>
        </Panel>

        <Panel
          title="Uploaded documents"
          subtitle="Select a document to review extracted items before importing"
          className="lg:col-span-2"
          noPadding
          action={
            <SelectionToggleButton
              active={docSel.selectionMode}
              onToggle={docSel.toggleMode}
              disabled={docs.length === 0}
            />
          }
        >
          {docs.length === 0 ? (
            <EmptyState
              icon={<FileText className="h-4 w-4" strokeWidth={1.75} />}
              title="No documents uploaded"
              description="Upload a bank statement, card statement, or receipt to extract and reconcile transactions."
            />
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {docs.map((d) => (
                <li key={d.id} className="flex items-center gap-2 px-5 py-1">
                  {docSel.selectionMode && (
                    <input
                      type="checkbox"
                      checked={docSel.selectedIds.has(d.id)}
                      onChange={() => docSel.toggle(d.id)}
                      aria-label={`Select ${d.filename}`}
                      className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => void openDoc(d.id)}
                    className="flex min-w-0 flex-1 items-center justify-between gap-3 py-2.5 text-left transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium" style={{ color: "var(--text)" }}>
                        {d.filename}
                      </p>
                      <p className="num-tabular mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                        {d.file_format} · {d.status} · {d.extracted_row_count} extracted · {d.imported_row_count} imported
                      </p>
                    </div>
                    <span
                      className="inline-flex shrink-0 items-center gap-1 text-xs font-medium"
                      style={{ color: "var(--accent)" }}
                    >
                      Review
                      <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {selected && (
        <Panel
          title={`Review: ${selected.document.filename}`}
          subtitle={`Duplicates flagged: ${String(selected.document.reconciliation_summary.duplicate_count ?? 0)} · Ambiguous: ${String(selected.document.reconciliation_summary.ambiguous_count ?? 0)}`}
          noPadding
        >
          <div
            className="flex flex-wrap items-end gap-3 border-b px-5 py-3.5"
            style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border)" }}
          >
            <div className="min-w-[140px] flex-1">
              <FormField label="Asset account" htmlFor="imp-asset">
                <Select id="imp-asset" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
                  <option value="">Select…</option>
                  {assets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
              </FormField>
            </div>
            <div className="min-w-[140px] flex-1">
              <FormField label="Expense account" htmlFor="imp-expense">
                <Select id="imp-expense" value={expenseId} onChange={(e) => setExpenseId(e.target.value)}>
                  <option value="">Select…</option>
                  {expenses.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
              </FormField>
            </div>
            <div className="min-w-[140px] flex-1">
              <FormField label="Income account" htmlFor="imp-income">
                <Select id="imp-income" value={incomeId} onChange={(e) => setIncomeId(e.target.value)}>
                  <option value="">Select…</option>
                  {incomes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
              </FormField>
            </div>
            <Button size="sm" onClick={() => void handleImport()}>
              Import approved
            </Button>
          </div>

          <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
            {selected.items.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium" style={{ color: "var(--text)" }}>
                      #{item.row_index} {item.description}
                    </span>
                    <Badge tone={item.review_status === "approved" ? "positive" : item.review_status === "rejected" ? "negative" : "neutral"}>
                      {item.review_status}
                    </Badge>
                    {item.is_duplicate && <Badge tone="warning">Duplicate</Badge>}
                  </div>
                  <p className="num-tabular mt-0.5" style={{ color: "var(--text-muted)" }}>
                    {item.tx_type} · Confidence {item.confidence}
                  </p>
                  {item.validation_notes && (
                    <p className="mt-0.5" style={{ color: "var(--warn-text)" }}>
                      {item.validation_notes}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="num-tabular font-semibold" style={{ color: "var(--text)" }}>
                    {item.amount ? `${item.amount} ${item.currency}` : "—"}
                  </span>
                  {item.review_status !== "imported" && (
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void setItemStatus(item.id, "approved")}
                        style={{ color: "var(--pos-text)" }}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void setItemStatus(item.id, "rejected")}
                        style={{ color: "var(--neg-text)" }}
                      >
                        Reject
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <BulkActionToolbar
        count={docSel.count}
        allPageSelected={docSel.allPageSelected}
        onTogglePage={docSel.togglePage}
        onClear={docSel.clear}
        actions={[
          {
            id: "delete",
            label: "Delete selected",
            variant: "danger",
            onClick: () => setDocBulkOpen(true),
          },
        ]}
      />
      <BulkConfirmModal
        open={docBulkOpen}
        resourceType="documents"
        action="delete"
        ids={docSel.idsArray}
        onClose={() => setDocBulkOpen(false)}
        onCompleted={() => {
          docSel.exitMode();
          setSelected(null);
          void loadDocs();
        }}
      />
    </div>
  );
}
