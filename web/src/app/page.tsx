"use client";

import { useEffect, useState } from "react";
import { AuthPanel } from "@/components/auth-panel";
import { FinanceWorkspace } from "@/components/finance-workspace";
import { apiClient, type UserResponse } from "@/lib/api-client";
import { clearTokens, getAccessToken } from "@/lib/auth";

export default function HomePage() {
  const [user, setUser] = useState<UserResponse | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    const token = getAccessToken();
    if (!token) {
      setCheckingSession(false);
      return;
    }
    apiClient
      .me()
      .then((res) => setUser(res.data))
      .catch(() => {
        clearTokens();
        setUser(null);
      })
      .finally(() => setCheckingSession(false));
  }, []);

  if (checkingSession) {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center gap-3"
        style={{ backgroundColor: "var(--bg)" }}
      >
        <div
          className="flex h-9 w-9 items-center justify-center rounded-lg text-base font-semibold tracking-tight"
          style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
        >
          M
        </div>
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>
          Restoring your ledger…
        </p>
      </div>
    );
  }

  if (!user) {
    return <AuthPanel onAuthenticated={(u) => setUser(u)} />;
  }

  return <FinanceWorkspace user={user} onSignedOut={() => setUser(null)} />;
}
