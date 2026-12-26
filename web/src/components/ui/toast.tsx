"use client";

import React, { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

export type ToastTone = "success" | "info" | "error";

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ToastOptions {
  tone?: ToastTone;
  message: string;
  detail?: string;
  durationMs?: number;
  action?: ToastAction;
}

interface ToastItem extends ToastOptions {
  id: string;
  tone: ToastTone;
}

interface ToastContextValue {
  push: (opts: ToastOptions) => void;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue>({
  push: () => undefined,
  dismiss: () => undefined,
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (opts: ToastOptions) => {
      const id = `toast-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      const tone: ToastTone = opts.tone ?? "info";
      const duration = opts.durationMs ?? (tone === "error" ? 8000 : 4000);
      setToasts((prev) => [...prev.slice(-3), { ...opts, id, tone }]);
      window.setTimeout(() => dismiss(id), duration);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ push, dismiss }}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-4 bottom-20 z-[70] flex flex-col items-end gap-2 sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-full sm:max-w-sm"
        role="status"
        aria-live="polite"
      >
        {toasts.map((t) => {
          const icon =
            t.tone === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: "var(--pos-text)" }} />
            ) : t.tone === "error" ? (
              <AlertCircle className="h-4 w-4 shrink-0" style={{ color: "var(--neg-text)" }} />
            ) : (
              <Info className="h-4 w-4 shrink-0" style={{ color: "var(--info-text)" }} />
            );
          return (
            <div
              key={t.id}
              className="pointer-events-auto flex w-full items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm"
              style={{
                backgroundColor: "var(--surface)",
                borderColor:
                  t.tone === "error"
                    ? "var(--neg-bar)"
                    : t.tone === "success"
                      ? "var(--pos-bar)"
                      : "var(--border-strong)",
                color: "var(--text)",
                boxShadow: "0 8px 24px rgba(0, 0, 0, 0.14)",
              }}
            >
              {icon}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold">{t.message}</p>
                {t.detail && (
                  <p className="mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                    {t.detail}
                  </p>
                )}
                {t.action && (
                  <button
                    type="button"
                    onClick={() => {
                      const fn = t.action!.onClick;
                      dismiss(t.id);
                      void fn();
                    }}
                    className="mt-1.5 text-xs font-semibold underline cursor-pointer"
                    style={{ color: "var(--accent)" }}
                  >
                    {t.action.label}
                  </button>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismiss(t.id)}
                className="rounded p-0.5 cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
