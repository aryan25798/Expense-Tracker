"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert, X } from "lucide-react";
import {
  apiClient,
  ApiError,
  type PurgeJobResponse,
  type PurgePreviewResponse,
} from "@/lib/api-client";
import { clearTokens } from "@/lib/auth";
import { clearUserLocalDatabase } from "@/lib/local-db";
import { appMemoryCache } from "@/lib/memory-cache";
import { Button, FormField, Input } from "./ui/primitives";

const REQUIRED_PHRASE = "DELETE MY ACCOUNT DATA";

export function AccountPurgeModal({
  open,
  onClose,
  onPurged,
}: {
  open: boolean;
  onClose: () => void;
  onPurged: () => void;
}) {
  const [step, setStep] = useState<"preview" | "confirm" | "progress" | "done">("preview");
  const [preview, setPreview] = useState<PurgePreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [password, setPassword] = useState("");
  const [phrase, setPhrase] = useState("");
  const [executing, setExecuting] = useState(false);
  const [job, setJob] = useState<PurgeJobResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setStep("preview");
      setPassword("");
      setPhrase("");
      setError(null);
      setJob(null);
      return;
    }
    let cancelled = false;
    setLoadingPreview(true);
    setError(null);
    void apiClient
      .getPurgePreview()
      .then((res) => {
        if (!cancelled) setPreview(res.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : "Could not load account data summary.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const phraseMatches = phrase.trim() === (preview?.confirmation_phrase ?? REQUIRED_PHRASE);
  const canExecute = phraseMatches && password.length > 0 && !executing;

  async function handleExecute() {
    if (!canExecute) return;
    setExecuting(true);
    setError(null);
    setStep("progress");
    try {
      const res = await apiClient.executeAccountPurge({
        password,
        confirmation_phrase: phrase.trim(),
        idempotency_key: `web-purge-${Date.now()}`,
      });
      setJob(res.data);

      // Wipe all local browser data and broadcast to other open tabs
      appMemoryCache.clear();
      await clearUserLocalDatabase();
      clearTokens();
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem("meridian:account-purged", String(Date.now()));
          window.localStorage.removeItem("meridian:account-purged");
        } catch {
          // ignore storage restrictions
        }
      }
      setStep("done");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Account purge failed.");
      setStep("confirm");
    } finally {
      setExecuting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Delete All Account Data"
    >
      <div
        className="pfcc-backdrop fixed inset-0"
        style={{ backgroundColor: "var(--backdrop)" }}
        onClick={() => {
          if (!executing && step !== "done") onClose();
        }}
      />
      <div
        className="relative z-10 max-h-[90dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl border p-5 space-y-4"
        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border-strong)" }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 shrink-0" style={{ color: "var(--neg-text)" }} />
            <h2 className="text-base font-semibold" style={{ color: "var(--text)" }}>
              Delete All Account Data
            </h2>
          </div>
          {!executing && step !== "done" && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close delete account dialog"
              className="rounded-md p-1 cursor-pointer"
              style={{ color: "var(--text-muted)" }}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border p-3 text-xs"
            style={{
              backgroundColor: "var(--neg-bg)",
              borderColor: "var(--neg-bar)",
              color: "var(--neg-text)",
            }}
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {step === "preview" && (
          <div className="space-y-4 text-xs">
            <p className="leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              This action permanently deletes your Meridian account and all associated data across
              the database, private file storage, AI history, BYOK keys, and local devices.{" "}
              <strong style={{ color: "var(--neg-text)" }}>This cannot be undone.</strong>
            </p>

            {loadingPreview ? (
              <div className="flex items-center gap-2 py-4" style={{ color: "var(--text-muted)" }}>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Calculating account data inventory…</span>
              </div>
            ) : preview ? (
              <>
                <div
                  className="divide-y rounded-xl border"
                  style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-subtle)" }}
                >
                  {preview.categories.map((cat) => (
                    <div
                      key={cat.key}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <span style={{ color: "var(--text)" }}>{cat.label}</span>
                      <span className="num-tabular shrink-0 font-semibold" style={{ color: "var(--text)" }}>
                        {cat.count}
                      </span>
                    </div>
                  ))}
                  <div
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 font-semibold"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <span style={{ color: "var(--text)" }}>Private storage objects</span>
                    <span className="num-tabular" style={{ color: "var(--text)" }}>
                      {preview.storage_object_count}
                    </span>
                  </div>
                </div>

                <div
                  className="space-y-1.5 rounded-lg border p-3"
                  style={{ borderColor: "var(--border)", color: "var(--text-secondary)" }}
                >
                  <p className="font-semibold" style={{ color: "var(--text)" }}>
                    Retention &amp; external provider notices
                  </p>
                  <ul className="list-disc space-y-1 pl-4">
                    {preview.retained_notice.map((n, i) => (
                      <li key={`ret-${i}`}>{n}</li>
                    ))}
                    {preview.external_notice.map((n, i) => (
                      <li key={`ext-${i}`}>{n}</li>
                    ))}
                  </ul>
                  <p className="pt-1 text-[11px]" style={{ color: "var(--text-muted)" }}>
                    {preview.backup_notice}
                  </p>
                </div>
              </>
            ) : null}

            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={loadingPreview || !preview}
                onClick={() => setStep("confirm")}
              >
                Continue to confirmation
              </Button>
            </div>
          </div>
        )}

        {step === "confirm" && (
          <div className="space-y-4 text-xs">
            <p className="leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              Reauthenticate with your current password and type{" "}
              <strong className="font-code" style={{ color: "var(--text)" }}>
                {REQUIRED_PHRASE}
              </strong>{" "}
              to permanently delete all account data.
            </p>
            <FormField label="Current password" htmlFor="purge-password">
              <Input
                id="purge-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                autoComplete="current-password"
              />
            </FormField>
            <FormField label={`Type "${REQUIRED_PHRASE}"`} htmlFor="purge-phrase">
              <Input
                id="purge-phrase"
                type="text"
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                placeholder={REQUIRED_PHRASE}
                autoComplete="off"
              />
            </FormField>
            <div className="flex justify-between gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={() => setStep("preview")}>
                Back
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={!canExecute}
                onClick={() => void handleExecute()}
              >
                Permanently delete everything
              </Button>
            </div>
          </div>
        )}

        {step === "progress" && (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <Loader2 className="h-6 w-6 animate-spin" style={{ color: "var(--neg-text)" }} />
            <p className="text-sm font-medium" style={{ color: "var(--text)" }}>
              Purging account data and verifying zero remaining records…
            </p>
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              Do not close this tab until verification finishes.
            </p>
          </div>
        )}

        {step === "done" && job && (
          <div className="space-y-4 text-xs">
            <div className="flex items-start gap-2.5">
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0"
                style={{ color: job.verification_passed ? "var(--pos-text)" : "var(--warn-text)" }}
              />
              <div>
                <p className="text-sm font-semibold" style={{ color: "var(--text)" }}>
                  {job.verification_passed
                    ? "Account data permanently deleted"
                    : "Account purge partially completed"}
                </p>
                <p className="mt-0.5" style={{ color: "var(--text-muted)" }}>
                  Purge Job ID: <span className="font-code">{job.job_id}</span>
                </p>
              </div>
            </div>

            <div
              className="divide-y rounded-xl border"
              style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-subtle)" }}
            >
              {job.stages.map((st) => (
                <div
                  key={st.stage}
                  className="flex items-center justify-between gap-2 px-3 py-2"
                  style={{ borderColor: "var(--border)" }}
                >
                  <span style={{ color: "var(--text)" }}>{st.label}</span>
                  <span
                    className="font-medium capitalize"
                    style={{
                      color: st.status === "completed" ? "var(--pos-text)" : "var(--warn-text)",
                    }}
                  >
                    {st.status}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <Button size="sm" onClick={onPurged}>
                Return to sign in
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
