"use client";

import { useState, type FormEvent } from "react";
import { ShieldCheck, Lock, Layers } from "lucide-react";
import { apiClient, ApiError, type UserResponse } from "@/lib/api-client";
import { setTokens } from "@/lib/auth";
import { ThemeToggle } from "./theme-toggle";
import { Button, ErrorBanner, FormField, Input, Select } from "./ui/primitives";

interface AuthPanelProps {
  onAuthenticated: (user: UserResponse) => void;
}

export function AuthPanel({ onAuthenticated }: AuthPanelProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res =
        mode === "login"
          ? await apiClient.login({ email, password })
          : await apiClient.register({
              email,
              password,
              display_name: displayName,
              base_currency: currency,
            });
      setTokens(res.data.access_token, res.data.refresh_token);
      onAuthenticated(res.data.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--bg)" }}>
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2.5">
          <div
            className="flex h-8 w-8 items-center justify-center rounded-lg text-sm font-semibold tracking-tight"
            style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
            aria-hidden="true"
          >
            M
          </div>
          <span className="text-base font-semibold tracking-tight" style={{ color: "var(--text)" }}>
            Meridian
          </span>
        </div>
        <ThemeToggle />
      </header>

      <main
        id="main-content"
        className="mx-auto grid max-w-6xl items-center gap-12 px-6 pb-16 pt-6 lg:grid-cols-12 lg:pt-14"
      >
        {/* Editorial Left Column */}
        <div className="space-y-6 lg:col-span-6">
          <p
            className="text-xs font-medium"
            style={{ color: "var(--accent)" }}
          >
            Private wealth ledger
          </p>
          <h1
            className="type-display"
            style={{ color: "var(--text)" }}
          >
            Every account, liability, and investment in one balanced ledger.
          </h1>
          <p className="max-w-lg text-base leading-relaxed" style={{ color: "var(--text-secondary)" }}>
            A calm, private workspace built for daily financial clarity. Track cash flow, manage
            credit cycles, plan taxes, and collaborate with your AI copilot using your own keys.
          </p>

          <div
            className="grid gap-4 border-t pt-6 sm:grid-cols-3"
            style={{ borderColor: "var(--border)" }}
          >
            {[
              {
                icon: <Layers className="h-4 w-4" strokeWidth={1.75} />,
                title: "Balanced Accounting",
                desc: "Every entry reconciled to exact decimal precision.",
              },
              {
                icon: <ShieldCheck className="h-4 w-4" strokeWidth={1.75} />,
                title: "Private by Default",
                desc: "Row-level isolation and encrypted credentials.",
              },
              {
                icon: <Lock className="h-4 w-4" strokeWidth={1.75} />,
                title: "Local-First Sync",
                desc: "Works smoothly offline with durable sync recovery.",
              },
            ].map((item) => (
              <div key={item.title} className="space-y-1.5">
                <div style={{ color: "var(--accent)" }}>{item.icon}</div>
                <p className="text-xs font-semibold" style={{ color: "var(--text)" }}>
                  {item.title}
                </p>
                <p className="text-xs leading-relaxed" style={{ color: "var(--text-muted)" }}>
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Focused Sign-In Paper Card */}
        <div className="lg:col-span-5 lg:col-start-8">
          <section
            className="rounded-2xl border p-6 sm:p-8"
            style={{
              backgroundColor: "var(--surface)",
              borderColor: "var(--border)",
              boxShadow: "var(--shadow-subtle)",
            }}
          >
            <div className="mb-6">
              <h2 className="text-xl font-semibold" style={{ color: "var(--text)" }}>
                {mode === "login" ? "Sign in to Meridian" : "Create your ledger"}
              </h2>
              <p className="mt-1 text-sm" style={{ color: "var(--text-muted)" }}>
                {mode === "login"
                  ? "Enter your credentials to access your financial workspace."
                  : "Set up your private account with your preferred base currency."}
              </p>
            </div>

            <div
              className="mb-6 grid grid-cols-2 rounded-lg p-1"
              style={{ backgroundColor: "var(--surface-subtle)" }}
              role="tablist"
              aria-label="Authentication mode"
            >
              {(["login", "register"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={mode === tab}
                  onClick={() => {
                    setMode(tab);
                    setError(null);
                  }}
                  className="rounded-md py-1.5 text-sm font-medium transition-colors cursor-pointer"
                  style={{
                    backgroundColor: mode === tab ? "var(--surface)" : "transparent",
                    color: mode === tab ? "var(--text)" : "var(--text-muted)",
                    boxShadow: mode === tab ? "var(--shadow-subtle)" : undefined,
                  }}
                >
                  {tab === "login" ? "Sign in" : "Create account"}
                </button>
              ))}
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {mode === "register" && (
                <FormField label="Full name" htmlFor="auth-name">
                  <Input
                    id="auth-name"
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Aryan Sharma"
                    autoComplete="name"
                  />
                </FormField>
              )}

              <FormField label="Email address" htmlFor="auth-email">
                <Input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                />
              </FormField>

              <FormField label="Password" htmlFor="auth-password">
                <Input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === "register" ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "register" ? "At least 8 characters" : "Enter your password"}
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                />
              </FormField>

              {mode === "register" && (
                <FormField label="Base currency" htmlFor="auth-currency">
                  <Select
                    id="auth-currency"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                  >
                    <option value="INR">INR — Indian Rupee (₹)</option>
                    <option value="USD">USD — US Dollar ($)</option>
                    <option value="EUR">EUR — Euro (€)</option>
                    <option value="GBP">GBP — British Pound (£)</option>
                  </Select>
                </FormField>
              )}

              {error && <ErrorBanner message={error} />}

              <Button type="submit" loading={submitting} className="mt-2 h-10 w-full">
                {mode === "login" ? "Sign in" : "Create account"}
              </Button>
            </form>
          </section>
        </div>
      </main>
    </div>
  );
}
