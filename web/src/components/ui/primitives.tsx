"use client";

import React, {
  Component,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { AlertCircle, X } from "lucide-react";

/* -------------------------------------------------------------------------- */
/* Button                                                                     */
/* -------------------------------------------------------------------------- */

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  icon,
  children,
  className = "",
  disabled,
  type = "button",
  style,
  ...props
}: ButtonProps) {
  const sizeClass =
    size === "sm"
      ? "h-8 px-3 text-xs gap-1.5"
      : "h-9 px-4 text-sm gap-2";

  const variantStyle: React.CSSProperties =
    variant === "primary"
      ? {
          backgroundColor: "var(--accent)",
          color: "var(--accent-fg)",
          border: "1px solid transparent",
        }
      : variant === "secondary"
        ? {
            backgroundColor: "var(--surface)",
            color: "var(--text)",
            border: "1px solid var(--border-strong)",
          }
        : variant === "danger"
          ? {
              backgroundColor: "var(--neg-bg)",
              color: "var(--neg-text)",
              border: "1px solid transparent",
            }
          : {
              backgroundColor: "transparent",
              color: "var(--text-secondary)",
              border: "1px solid transparent",
            };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex shrink-0 items-center justify-center rounded-lg font-medium whitespace-nowrap transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${sizeClass} ${className}`}
      style={{ ...variantStyle, ...style }}
      {...props}
    >
      {icon}
      {loading ? "Working…" : children}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Form controls                                                              */
/* -------------------------------------------------------------------------- */

interface FormFieldProps {
  label: string;
  hint?: string;
  error?: string;
  htmlFor?: string;
  children: ReactNode;
}

export function FormField({ label, hint, error, htmlFor, children }: FormFieldProps) {
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={htmlFor}
        className="block text-xs font-medium"
        style={{ color: "var(--text-secondary)" }}
      >
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-xs" style={{ color: "var(--neg-text)" }}>
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs" style={{ color: "var(--text-muted)" }}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function Input({ className = "", style, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`h-9 w-full rounded-lg border px-3 text-sm transition-colors ${className}`}
      style={{
        backgroundColor: "var(--surface)",
        borderColor: "var(--border-strong)",
        color: "var(--text)",
        ...style,
      }}
      {...props}
    />
  );
}

export function Select({ className = "", style, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`h-9 w-full rounded-lg border px-3 text-sm transition-colors ${className}`}
      style={{
        backgroundColor: "var(--surface)",
        borderColor: "var(--border-strong)",
        color: "var(--text)",
        ...style,
      }}
      {...props}
    >
      {children}
    </select>
  );
}

/* -------------------------------------------------------------------------- */
/* Badge                                                                      */
/* -------------------------------------------------------------------------- */

export type BadgeTone = "neutral" | "positive" | "negative" | "warning" | "info";

export function Badge({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  const styles: Record<BadgeTone, React.CSSProperties> = {
    neutral: { backgroundColor: "var(--surface-subtle)", color: "var(--text-secondary)" },
    positive: { backgroundColor: "var(--pos-bg)", color: "var(--pos-text)" },
    negative: { backgroundColor: "var(--neg-bg)", color: "var(--neg-text)" },
    warning: { backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" },
    info: { backgroundColor: "var(--info-bg)", color: "var(--info-text)" },
  };
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${className}`}
      style={styles[tone]}
    >
      {children}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Panel                                                                      */
/* -------------------------------------------------------------------------- */

interface PanelProps {
  title?: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  noPadding?: boolean;
}

export function Panel({ title, subtitle, action, children, className = "", noPadding = false }: PanelProps) {
  return (
    <section
      className={`rounded-xl border ${className}`}
      style={{
        backgroundColor: "var(--surface)",
        borderColor: "var(--border)",
        boxShadow: "var(--shadow-subtle)",
      }}
    >
      {(title || action) && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5"
          style={{ borderColor: "var(--border)" }}
        >
          <div className="min-w-0">
            {title && (
              <h2 className="text-sm font-semibold" style={{ color: "var(--text)" }}>
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                {subtitle}
              </p>
            )}
          </div>
          {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
        </div>
      )}
      <div className={noPadding ? "" : "p-5"}>{children}</div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Slide-over Drawer                                                          */
/* -------------------------------------------------------------------------- */

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
}

export function Drawer({ open, onClose, title, subtitle, children }: DrawerProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    openerRef.current = document.activeElement as HTMLElement | null;

    const focusFirst = () => {
      const root = panelRef.current;
      if (!root) return;
      const focusables = root.querySelectorAll<HTMLElement>(
        'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      const firstInput = root.querySelector<HTMLElement>(
        'input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
      );
      (firstInput ?? focusables[0])?.focus();
    };
    const raf = requestAnimationFrame(focusFirst);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "Tab" && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
      openerRef.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-end sm:items-stretch"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        className="pfcc-backdrop fixed inset-0"
        style={{ backgroundColor: "var(--backdrop)" }}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        className="pfcc-drawer-panel relative z-10 flex max-h-[90vh] w-full flex-col rounded-t-2xl border-t sm:h-full sm:max-h-none sm:max-w-md sm:rounded-none sm:border-l sm:border-t-0"
        style={{
          backgroundColor: "var(--surface)",
          borderColor: "var(--border)",
          boxShadow: "var(--shadow-drawer)",
        }}
      >
        <div
          className="flex items-start justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: "var(--border)" }}
        >
          <div>
            <h2 id={titleId} className="text-base font-semibold" style={{ color: "var(--text)" }}>
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="rounded-lg p-1.5 transition-colors cursor-pointer"
            style={{ color: "var(--text-muted)" }}
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-5">{children}</div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* ConfirmDialog                                                              */
/* -------------------------------------------------------------------------- */

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const titleId = useId();
  const descId = useId();
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
    >
      <div
        className="pfcc-backdrop fixed inset-0"
        style={{ backgroundColor: "var(--backdrop)" }}
        onClick={onCancel}
        aria-hidden="true"
      />
      <div
        className="relative z-10 w-full max-w-sm rounded-2xl border p-5"
        style={{
          backgroundColor: "var(--surface)",
          borderColor: "var(--border)",
          boxShadow: "0 16px 40px rgba(0,0,0,0.18)",
        }}
      >
        <h3 id={titleId} className="text-base font-semibold" style={{ color: "var(--text)" }}>
          {title}
        </h3>
        <p id={descId} className="mt-2 text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
          {description}
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="h-9 rounded-lg border px-4 text-sm font-medium cursor-pointer"
            style={{
              backgroundColor: "var(--surface)",
              borderColor: "var(--border-strong)",
              color: "var(--text)",
            }}
          >
            {cancelLabel}
          </button>
          <Button
            variant={danger ? "danger" : "primary"}
            loading={loading}
            onClick={() => void onConfirm()}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Empty State, Skeleton, Error Banner, Error Boundary                        */
/* -------------------------------------------------------------------------- */

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      {icon && (
        <div
          className="mb-3 flex h-10 w-10 items-center justify-center rounded-full"
          style={{ backgroundColor: "var(--surface-subtle)", color: "var(--text-muted)" }}
        >
          {icon}
        </div>
      )}
      <p className="text-sm font-medium" style={{ color: "var(--text)" }}>
        {title}
      </p>
      <p className="mt-1 max-w-sm text-xs" style={{ color: "var(--text-muted)" }}>
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function SkeletonRows({ count = 4 }: { count?: number }) {
  return (
    <div className="space-y-3 p-5" aria-busy="true" aria-label="Loading content">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="h-9 animate-pulse rounded-lg"
          style={{ backgroundColor: "var(--surface-subtle)" }}
        />
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* MetricCard                                                                 */
/* -------------------------------------------------------------------------- */

export type MetricTone = "neutral" | "positive" | "negative" | "warning" | "info";

export function MetricCard({
  label,
  value,
  subtitle,
  tone = "neutral",
  icon,
  onClick,
  className = "",
}: {
  label: string;
  value: ReactNode;
  subtitle?: ReactNode;
  tone?: MetricTone;
  icon?: ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  const valueColor =
    tone === "positive"
      ? "var(--pos-text)"
      : tone === "negative"
        ? "var(--neg-text)"
        : tone === "warning"
          ? "var(--warn-text)"
          : tone === "info"
            ? "var(--info-text)"
            : "var(--text)";

  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>
          {label}
        </span>
        {icon && (
          <span className="shrink-0" style={{ color: "var(--text-muted)" }}>
            {icon}
          </span>
        )}
      </div>
      <div
        className="num-tabular mt-1.5 text-xl font-semibold tracking-[-0.02em]"
        style={{ color: valueColor }}
      >
        {value}
      </div>
      {subtitle && (
        <div className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
          {subtitle}
        </div>
      )}
    </>
  );

  const baseStyle: React.CSSProperties = {
    backgroundColor: "var(--surface)",
    borderColor: "var(--border)",
    boxShadow: "var(--shadow-subtle)",
  };

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`w-full rounded-xl border p-4 text-left transition-colors hover:border-[var(--border-strong)] cursor-pointer ${className}`}
        style={baseStyle}
      >
        {content}
      </button>
    );
  }

  return (
    <div className={`rounded-xl border p-4 ${className}`} style={baseStyle}>
      {content}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* ErrorBanner & SuccessBanner                                                */
/* -------------------------------------------------------------------------- */

export function SuccessBanner({ message }: { message: string }) {
  return (
    <div
      role="status"
      className="flex items-center gap-2 rounded-lg border px-4 py-3 text-sm"
      style={{
        backgroundColor: "var(--pos-bg)",
        borderColor: "transparent",
        color: "var(--pos-text)",
      }}
    >
      <span>{message}</span>
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm"
      style={{
        backgroundColor: "var(--neg-bg)",
        borderColor: "transparent",
        color: "var(--neg-text)",
      }}
    >
      <div className="flex items-center gap-2">
        <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
        <span>{message}</span>
      </div>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<
  { children: ReactNode; moduleName?: string },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || "Unexpected rendering error." };
  }

  render() {
    if (this.state.hasError) {
      return (
        <ErrorBanner
          message={`${this.props.moduleName ?? "This section"} encountered an error: ${this.state.message}`}
          onRetry={() => this.setState({ hasError: false, message: "" })}
        />
      );
    }
    return this.props.children;
  }
}
