"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  apiClient,
  ApiError,
  type AccountResponse,
  type DocumentDetailResponse,
  type DocumentResponse,
} from "@/lib/api-client";

const inputStyle = {
  backgroundColor: "var(--surface-muted)",
  borderColor: "var(--border)",
  color: "var(--text)",
};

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
      {error && (
        <p className="rounded-lg px-4 py-2 text-sm" style={{ backgroundColor: "var(--err-bg)", color: "var(--err-text)" }}>
          {error}
        </p>
      )}
      {message && (
        <p className="rounded-lg px-4 py-2 text-sm" style={{ backgroundColor: "var(--ok-bg)", color: "var(--ok-text)" }}>
          {message}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <form id="upload-statement-form" onSubmit={(e) => void handleUpload(e)} className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Upload Statement / Receipt</h3>
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            CSV, XLSX, PDF, JPEG, PNG (max 10 MB). Scanned for malware and staged for review.
          </p>
          <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
            <option value="bank_statement">Bank Statement</option>
            <option value="credit_card_statement">Credit Card Statement</option>
            <option value="receipt">Receipt</option>
            <option value="tax_form">Tax Form</option>
            <option value="insurance_policy">Insurance Policy</option>
          </select>
          <input
            type="file"
            required
            accept=".csv,.xlsx,.pdf,.jpg,.jpeg,.png"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="w-full text-xs"
          />
          <button type="submit" disabled={uploading || !file} className="w-full rounded-lg py-2 text-sm font-semibold disabled:opacity-60 cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>
            {uploading ? "Scanning & extracting..." : "Upload & Extract"}
          </button>
        </form>

        <div className="rounded-xl border p-5 lg:col-span-2 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Uploaded Documents</h3>
          <div className="space-y-2">
            {docs.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => void openDoc(d.id)}
                className="flex w-full items-center justify-between rounded-lg border p-3 text-left text-sm cursor-pointer"
                style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}
              >
                <div>
                  <p className="font-semibold">{d.filename}</p>
                  <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                    {d.file_format} · {d.status} · {d.extracted_row_count} extracted · {d.imported_row_count} imported
                  </p>
                </div>
                <span className="text-xs font-semibold" style={{ color: "var(--accent)" }}>Review →</span>
              </button>
            ))}
            {docs.length === 0 && (
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>No documents uploaded yet.</p>
            )}
          </div>
        </div>
      </div>

      {selected && (
        <section className="rounded-xl border p-5 space-y-4" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold">Review: {selected.document.filename}</h3>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                Duplicates flagged: {String(selected.document.reconciliation_summary.duplicate_count ?? 0)} · Ambiguous: {String(selected.document.reconciliation_summary.ambiguous_count ?? 0)}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <select value={assetId} onChange={(e) => setAssetId(e.target.value)} className="rounded-lg border px-2 py-1 text-xs" style={inputStyle}>
                <option value="">Asset account...</option>
                {assets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <select value={expenseId} onChange={(e) => setExpenseId(e.target.value)} className="rounded-lg border px-2 py-1 text-xs" style={inputStyle}>
                <option value="">Expense account...</option>
                {expenses.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <select value={incomeId} onChange={(e) => setIncomeId(e.target.value)} className="rounded-lg border px-2 py-1 text-xs" style={inputStyle}>
                <option value="">Income account...</option>
                {incomes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <button type="button" onClick={() => void handleImport()} className="rounded-lg px-3 py-1 text-xs font-semibold cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>
                Import Approved
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {selected.items.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-xs" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
                <div>
                  <span className="font-semibold">#{item.row_index} {item.description}</span>
                  <span className="ml-2" style={{ color: "var(--text-muted)" }}>
                    {item.tx_type} · {item.review_status} · conf {item.confidence}
                  </span>
                  {item.is_duplicate && (
                    <span className="ml-2 font-bold" style={{ color: "var(--warn-text)" }}>DUPLICATE</span>
                  )}
                  {item.validation_notes && (
                    <p className="mt-0.5" style={{ color: "var(--warn-text)" }}>{item.validation_notes}</p>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-bold tabular-nums">{item.amount ? `${item.amount} ${item.currency}` : "—"}</span>
                  {item.review_status !== "imported" && (
                    <>
                      <button type="button" onClick={() => void setItemStatus(item.id, "approved")} className="underline cursor-pointer" style={{ color: "var(--ok-text)" }}>Approve</button>
                      <button type="button" onClick={() => void setItemStatus(item.id, "rejected")} className="underline cursor-pointer" style={{ color: "var(--err-text)" }}>Reject</button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
