"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  apiClient,
  ApiError,
  type AIProvider,
  type CredentialResponse,
  type PreferencesResponse,
  type ProviderCatalogResponse,
  type UsageSummaryResponse,
} from "@/lib/api-client";

const inputStyle = {
  backgroundColor: "var(--surface-muted)",
  borderColor: "var(--border)",
  color: "var(--text)",
};

export function AISettingsPanel() {
  const [catalog, setCatalog] = useState<ProviderCatalogResponse | null>(null);
  const [credentials, setCredentials] = useState<CredentialResponse[]>([]);
  const [prefs, setPrefs] = useState<PreferencesResponse | null>(null);
  const [usage, setUsage] = useState<UsageSummaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [provider, setProvider] = useState<AIProvider>("gemini");
  const [apiKey, setApiKey] = useState("");
  const [prefProvider, setPrefProvider] = useState<AIProvider>("gemini");
  const [prefModel, setPrefModel] = useState("gemini-2.5-flash");
  const [fbProvider, setFbProvider] = useState<AIProvider | "">("");
  const [fbModel, setFbModel] = useState("");

  const load = useCallback(async () => {
    setError(null);
    try {
      const [catRes, credRes, prefRes, usageRes] = await Promise.all([
        apiClient.getAIProviders(),
        apiClient.listAICredentials(),
        apiClient.getAIPreferences(),
        apiClient.getAIUsage(),
      ]);
      setCatalog(catRes.data);
      setCredentials(credRes.data);
      setPrefs(prefRes.data);
      setUsage(usageRes.data);
      setPrefProvider(prefRes.data.preferred_provider);
      setPrefModel(prefRes.data.preferred_model);
      setFbProvider(prefRes.data.fallback_provider ?? "");
      setFbModel(prefRes.data.fallback_model ?? "");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load AI settings.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSaveKey(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await apiClient.saveAICredential(provider, apiKey);
      setApiKey("");
      setMessage(`Encrypted ${provider.toUpperCase()} API key stored in vault.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save API key.");
    }
  }

  async function handleVerify(p: AIProvider) {
    setError(null);
    setMessage(null);
    try {
      const res = await apiClient.verifyAICredential(p);
      setMessage(
        res.data.is_verified
          ? `${p.toUpperCase()} API key verified successfully.`
          : `${p.toUpperCase()} API key verification failed.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Verification failed.");
    }
  }

  async function handleRevoke(p: AIProvider) {
    setError(null);
    setMessage(null);
    try {
      await apiClient.revokeAICredential(p);
      setMessage(`${p.toUpperCase()} API key revoked.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to revoke key.");
    }
  }

  async function handleSavePrefs(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await apiClient.updateAIPreferences({
        preferred_provider: prefProvider,
        preferred_model: prefModel,
        fallback_provider: fbProvider || null,
        fallback_model: fbProvider ? fbModel : null,
      });
      setMessage("AI provider preferences updated.");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update preferences.");
    }
  }

  const modelsFor = (p: AIProvider | "") =>
    catalog?.providers.find((x) => x.provider === p)?.models ?? [];

  return (
    <div className="space-y-6">
      {error && (
        <p className="rounded-lg px-4 py-2 text-sm" style={{ backgroundColor: "var(--err-bg)", color: "var(--err-text)" }}>{error}</p>
      )}
      {message && (
        <p className="rounded-lg px-4 py-2 text-sm" style={{ backgroundColor: "var(--ok-bg)", color: "var(--ok-text)" }}>{message}</p>
      )}

      {usage && (
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { label: "Total AI Requests", val: String(usage.total_requests) },
            { label: "Total Tokens", val: usage.total_tokens.toLocaleString() },
            { label: "Estimated Cost (USD)", val: `$${usage.total_estimated_cost_usd}` },
          ].map((m) => (
            <div key={m.label} className="rounded-xl border p-4" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
              <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>{m.label}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{m.val}</p>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border p-5 space-y-4" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <div>
            <h3 className="text-base font-semibold">BYOK Credential Vault (AES-256-GCM)</h3>
            <p className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
              Keys are envelope-encrypted at rest and never returned to the browser.
            </p>
          </div>

          <div className="space-y-2">
            {credentials.map((cred) => (
              <div key={cred.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm" style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}>
                <div>
                  <span className="font-semibold">{cred.provider}</span>
                  <span className="ml-2 font-mono text-xs" style={{ color: "var(--text-muted)" }}>{cred.key_hint}</span>
                  <span
                    className="ml-2 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                    style={{
                      backgroundColor: cred.is_verified ? "var(--ok-bg)" : "var(--warn-bg)",
                      color: cred.is_verified ? "var(--ok-text)" : "var(--warn-text)",
                    }}
                  >
                    {cred.is_verified ? "Verified" : "Unverified"}
                  </span>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => void handleVerify(cred.provider)} className="text-xs underline cursor-pointer" style={{ color: "var(--accent)" }}>Verify</button>
                  <button type="button" onClick={() => void handleRevoke(cred.provider)} className="text-xs underline cursor-pointer" style={{ color: "var(--err-text)" }}>Revoke</button>
                </div>
              </div>
            ))}
            {credentials.length === 0 && (
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>No provider API keys stored yet.</p>
            )}
          </div>

          <form onSubmit={(e) => void handleSaveKey(e)} className="space-y-3 border-t pt-4" style={{ borderColor: "var(--border)" }}>
            <select value={provider} onChange={(e) => setProvider(e.target.value as AIProvider)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
              <option value="gemini">Google Gemini</option>
              <option value="openai">OpenAI</option>
            </select>
            <input
              type="password"
              required
              minLength={10}
              placeholder="Paste API key (encrypted immediately on backend)"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              className="w-full rounded-lg border px-3 py-2 text-sm"
              style={inputStyle}
            />
            <button type="submit" className="w-full rounded-lg py-2 text-sm font-semibold cursor-pointer" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>
              Encrypt &amp; Save Key
            </button>
          </form>
        </div>

        <form onSubmit={(e) => void handleSavePrefs(e)} className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <h3 className="text-base font-semibold">Provider &amp; Fallback Routing</h3>
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            Current: {prefs ? `${prefs.preferred_provider.toUpperCase()} / ${prefs.preferred_model}` : "Loading..."}
          </p>
          <label className="block text-xs font-medium" style={{ color: "var(--text-muted)" }}>Preferred Provider</label>
          <select
            value={prefProvider}
            onChange={(e) => {
              const p = e.target.value as AIProvider;
              setPrefProvider(p);
              const first = modelsFor(p)[0];
              if (first) setPrefModel(first.id);
            }}
            className="w-full rounded-lg border px-3 py-2 text-sm"
            style={inputStyle}
          >
            <option value="gemini">Google Gemini</option>
            <option value="openai">OpenAI</option>
          </select>
          <label className="block text-xs font-medium" style={{ color: "var(--text-muted)" }}>Preferred Model</label>
          <select value={prefModel} onChange={(e) => setPrefModel(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
            {modelsFor(prefProvider).map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name} (${m.input_cost_per_1m_usd}/1M in)
              </option>
            ))}
          </select>

          <label className="block text-xs font-medium pt-2" style={{ color: "var(--text-muted)" }}>Fallback Provider (Optional)</label>
          <select
            value={fbProvider}
            onChange={(e) => {
              const p = e.target.value as AIProvider | "";
              setFbProvider(p);
              const first = modelsFor(p)[0];
              setFbModel(first ? first.id : "");
            }}
            className="w-full rounded-lg border px-3 py-2 text-sm"
            style={inputStyle}
          >
            <option value="">None</option>
            <option value="gemini">Google Gemini</option>
            <option value="openai">OpenAI</option>
          </select>
          {fbProvider && (
            <select value={fbModel} onChange={(e) => setFbModel(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={inputStyle}>
              {modelsFor(fbProvider).map((m) => (
                <option key={m.id} value={m.id}>{m.display_name}</option>
              ))}
            </select>
          )}
          <button type="submit" className="w-full rounded-lg py-2 text-sm font-semibold cursor-pointer mt-2" style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}>
            Save Routing Preferences
          </button>
        </form>
      </div>
    </div>
  );
}
