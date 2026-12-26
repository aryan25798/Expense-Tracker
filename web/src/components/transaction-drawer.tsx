"use client";

import React, { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  apiClient,
  ApiError,
  type AccountResponse,
  type TransactionType,
} from "@/lib/api-client";
import { currencySymbol } from "@/lib/format";
import { deleteDraft, listDrafts, saveDraft } from "@/lib/local-db";
import { usePreferences } from "@/lib/preferences";
import { financeRepository } from "@/lib/repository";
import { Button, Drawer, ErrorBanner, FormField, Input, Select } from "./ui/primitives";
import { useToast } from "./ui/toast";

const DRAFT_ID = "quick-tx";
const AMOUNT_RE = /^\d+(\.\d{1,4})?$/;

const TYPE_OPTIONS: Array<{ value: TransactionType; label: string }> = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
  { value: "transfer", label: "Transfer" },
  { value: "credit_card_payment", label: "Card payment" },
];

export function TransactionDrawer({
  open,
  presetType = "expense",
  currency,
  accounts,
  onClose,
  onSaved,
  onRequestCreateAccount,
}: {
  open: boolean;
  presetType?: TransactionType;
  currency: string;
  accounts: AccountResponse[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onRequestCreateAccount: () => void;
}) {
  const { prefs } = usePreferences();
  const toast = useToast();

  const [txType, setTxType] = useState<TransactionType>(presetType);
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [destId, setDestId] = useState("");
  const [showMore, setShowMore] = useState(false);
  const [occurredDate, setOccurredDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [merchant, setMerchant] = useState("");
  const [draftRestored, setDraftRestored] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Filtered accounts by transaction type
  const { sourceOptions, destOptions } = useMemo(() => {
    const assets = accounts.filter((a) => a.account_type === "asset");
    const liabilities = accounts.filter((a) => a.account_type === "liability");
    const creditCards = liabilities.filter((a) => a.subtype === "credit_card");
    const expenses = accounts.filter((a) => a.account_type === "expense");
    const incomes = accounts.filter((a) => a.account_type === "income");

    if (txType === "income") {
      return { sourceOptions: incomes, destOptions: assets };
    }
    if (txType === "transfer") {
      return { sourceOptions: assets, destOptions: [...assets, ...liabilities] };
    }
    if (txType === "credit_card_payment") {
      return { sourceOptions: assets, destOptions: creditCards };
    }
    return { sourceOptions: [...assets, ...liabilities], destOptions: expenses };
  }, [accounts, txType]);

  // Apply preset & restore draft on open
  useEffect(() => {
    if (!open) return;
    setServerError(null);
    setFieldErrors({});
    setTxType(presetType);
    setDraftRestored(false);
    setOccurredDate(new Date().toISOString().slice(0, 10));

    let cancelled = false;
    void listDrafts().then((drafts) => {
      if (cancelled) return;
      const existing = drafts.find((d) => d.id === DRAFT_ID);
      if (existing && (existing.amount || existing.description)) {
        setTxType((existing.tx_type as TransactionType) || presetType);
        setAmount(existing.amount);
        setDescription(existing.description);
        setMerchant(existing.merchant ?? "");
        setSourceId(existing.source_account_id ?? "");
        setDestId(existing.destination_account_id ?? "");
        setDraftRestored(true);
      } else {
        setAmount("");
        setDescription("");
        setMerchant("");
        setSourceId(
          presetType === "income"
            ? prefs.default_income_account_id ?? ""
            : prefs.default_source_account_id ?? "",
        );
        setDestId(
          presetType === "expense"
            ? prefs.default_expense_account_id ?? ""
            : presetType === "income"
              ? prefs.default_source_account_id ?? ""
              : "",
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, presetType, prefs]);

  // Auto-save draft to IndexedDB (debounced 500ms)
  useEffect(() => {
    if (!open) return;
    if (!amount.trim() && !description.trim() && !merchant.trim()) return;
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      void saveDraft({
        id: DRAFT_ID,
        tx_type: txType,
        amount,
        description,
        merchant,
        source_account_id: sourceId,
        destination_account_id: destId,
        updated_at: new Date().toISOString(),
      });
    }, 500);
    return () => {
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    };
  }, [open, txType, amount, description, merchant, sourceId, destId]);

  function validate(): boolean {
    const errs: Record<string, string> = {};
    const trimmedAmt = amount.trim();
    if (!AMOUNT_RE.test(trimmedAmt) || Number(trimmedAmt) <= 0) {
      errs.amount = "Enter a valid positive amount (up to 4 decimal places).";
    }
    if (!description.trim()) {
      errs.description = "Description is required.";
    }
    if (!sourceId) {
      errs.source = "Select a source account.";
    }
    if (!destId) {
      errs.dest = "Select a destination account.";
    }
    if (sourceId && destId && sourceId === destId) {
      errs.dest = "Source and destination must be different accounts.";
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function handleDiscardDraft() {
    await deleteDraft(DRAFT_ID);
    setAmount("");
    setDescription("");
    setMerchant("");
    setSourceId("");
    setDestId("");
    setDraftRestored(false);
    setFieldErrors({});
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    if (!validate()) return;

    setSubmitting(true);
    try {
      const occurredIso = new Date(`${occurredDate}T12:00:00Z`).toISOString();
      const result = await financeRepository.createTransactionLocalFirst({
        tx_type: txType,
        amount: amount.trim(),
        currency,
        source_account_id: sourceId,
        destination_account_id: destId,
        description: description.trim(),
        merchant: merchant.trim() || null,
        occurred_at: occurredIso,
      });

      await deleteDraft(DRAFT_ID);
      setDraftRestored(false);
      onClose();

      if (result.mode === "queued_offline") {
        toast.push({
          tone: "info",
          message: "Saved offline · will sync automatically",
          detail: "Stored securely in your local outbox until connectivity returns.",
        });
        await onSaved();
      } else {
        const savedId = result.serverTransactionId;
        toast.push({
          tone: "success",
          message: "Transaction recorded",
          detail: savedId ? "Balanced entry posted. Undo posts a reversal entry." : undefined,
          action: savedId
            ? {
                label: "Undo (post reversal)",
                onClick: async () => {
                  try {
                    await apiClient.reverseTransaction(savedId, "Undo from toast");
                    toast.push({ tone: "info", message: "Reversal entry posted." });
                    await onSaved();
                  } catch (revErr) {
                    toast.push({
                      tone: "error",
                      message: revErr instanceof ApiError ? revErr.message : "Failed to reverse.",
                    });
                  }
                },
              }
            : undefined,
        });
        await onSaved();
      }
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : "Failed to save transaction.");
    } finally {
      setSubmitting(false);
    }
  }

  const symbol = currencySymbol(currency);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Record transaction"
      subtitle="Creates a balanced ledger entry. Auto-saves drafts and works offline."
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
        {draftRestored && (
          <div
            className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs"
            style={{ backgroundColor: "var(--info-bg)", color: "var(--info-text)" }}
          >
            <span>Draft restored</span>
            <button
              type="button"
              onClick={() => void handleDiscardDraft()}
              className="font-semibold underline cursor-pointer"
            >
              Discard
            </button>
          </div>
        )}

        {serverError && <ErrorBanner message={serverError} />}

        {/* Type segmented control */}
        <div
          className="grid grid-cols-2 gap-1 rounded-lg p-1 sm:grid-cols-4"
          style={{ backgroundColor: "var(--surface-subtle)" }}
          role="radiogroup"
          aria-label="Transaction type"
        >
          {TYPE_OPTIONS.map((opt) => {
            const active = txType === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setTxType(opt.value);
                  setSourceId("");
                  setDestId("");
                  setFieldErrors({});
                }}
                className="rounded-md px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer"
                style={{
                  backgroundColor: active ? "var(--surface)" : "transparent",
                  color: active ? "var(--text)" : "var(--text-muted)",
                  boxShadow: active ? "var(--shadow-subtle)" : undefined,
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <FormField
          label={`Amount (${currency})`}
          htmlFor="tx-amount"
          error={fieldErrors.amount}
        >
          <div className="relative">
            <span
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium"
              style={{ color: "var(--text-muted)" }}
              aria-hidden="true"
            >
              {symbol}
            </span>
            <Input
              id="tx-amount"
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              onBlur={validate}
              placeholder="0.00"
              className="pl-8 font-mono-num"
            />
          </div>
        </FormField>

        <FormField
          label="Description"
          htmlFor="tx-desc"
          error={fieldErrors.description}
        >
          <Input
            id="tx-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={validate}
            placeholder="e.g. Monthly groceries"
          />
        </FormField>

        <FormField label="From" htmlFor="tx-source" error={fieldErrors.source}>
          {sourceOptions.length === 0 ? (
            <p className="text-xs" style={{ color: "var(--warn-text)" }}>
              No matching accounts available.{" "}
              <button
                type="button"
                onClick={onRequestCreateAccount}
                className="font-semibold underline cursor-pointer"
              >
                Create account
              </button>
            </p>
          ) : (
            <Select
              id="tx-source"
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
            >
              <option value="">Select…</option>
              {sourceOptions.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.subtype})
                </option>
              ))}
            </Select>
          )}
        </FormField>

        <FormField
          label={txType === "credit_card_payment" ? "To credit card" : "To"}
          htmlFor="tx-dest"
          error={fieldErrors.dest}
        >
          {destOptions.length === 0 ? (
            <p className="text-xs" style={{ color: "var(--warn-text)" }}>
              {txType === "credit_card_payment"
                ? "No credit card liability account found. "
                : "No matching accounts available. "}
              <button
                type="button"
                onClick={onRequestCreateAccount}
                className="font-semibold underline cursor-pointer"
              >
                Create account
              </button>
            </p>
          ) : (
            <Select
              id="tx-dest"
              value={destId}
              onChange={(e) => setDestId(e.target.value)}
            >
              <option value="">Select…</option>
              {destOptions.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.subtype})
                </option>
              ))}
            </Select>
          )}
        </FormField>

        {/* Progressive Disclosure: Date & Merchant */}
        <button
          type="button"
          onClick={() => setShowMore((v) => !v)}
          aria-expanded={showMore}
          className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
          style={{ color: "var(--text-secondary)" }}
        >
          {showMore ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          More details (date, merchant)
        </button>

        {showMore && (
          <div className="space-y-4 rounded-xl border p-3.5" style={{ borderColor: "var(--border)" }}>
            <FormField label="Date" htmlFor="tx-date">
              <Input
                id="tx-date"
                type="date"
                value={occurredDate}
                onChange={(e) => setOccurredDate(e.target.value)}
              />
            </FormField>
            <FormField label="Merchant" htmlFor="tx-merchant" hint="Optional">
              <Input
                id="tx-merchant"
                value={merchant}
                onChange={(e) => setMerchant(e.target.value)}
                placeholder="e.g. Fresh Market"
              />
            </FormField>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-3">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={submitting}>
            Save transaction
          </Button>
        </div>
      </form>
    </Drawer>
  );
}
