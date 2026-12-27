"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import {
  apiClient,
  ApiError,
  type AIProvider,
  type CredentialResponse,
  type PreferencesResponse,
  type ProviderCatalogResponse,
  type UsageSummaryResponse,
} from "@/lib/api-client";
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  FormField,
  Input,
  MetricCard,
  Panel,
  Select,
  SuccessBanner,
} from "./ui/primitives";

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
      {error && <ErrorBanner message={error} />}
      {message && <SuccessBanner message={message} />}

      {usage && (
        <div className="grid gap-4 sm:grid-cols-3">
          <MetricCard label="Total AI requests" value={String(usage.total_requests)} />
          <MetricCard label="Total tokens" value={usage.total_tokens.toLocaleString()} />
          <MetricCard label="Estimated cost (USD)" value={`$${usage.total_estimated_cost_usd}`} />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title="BYOK credential vault (AES-256-GCM)"
          subtitle="Keys are envelope-encrypted at rest and never returned to the browser"
        >
          <div className="space-y-4">
            {credentials.length === 0 ? (
              <EmptyState
                icon={<KeyRound className="h-4 w-4" strokeWidth={1.75} />}
                title="No provider API keys stored"
                description="Add your OpenAI or Google Gemini key to enable live multi-agent reasoning."
              />
            ) : (
              <ul className="divide-y rounded-lg border" style={{ borderColor: "var(--border)" }}>
                {credentials.map((cred) => (
                  <li key={cred.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold capitalize" style={{ color: "var(--text)" }}>
                        {cred.provider}
                      </span>
                      <span className="font-code text-xs" style={{ color: "var(--text-muted)" }}>
                        {cred.key_hint}
                      </span>
                      <Badge tone={cred.is_verified ? "positive" : "warning"}>
                        {cred.is_verified ? "Verified" : "Unverified"}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void handleVerify(cred.provider)}
                        icon={<ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.75} />}
                      >
                        Verify
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void handleRevoke(cred.provider)}
                        style={{ color: "var(--neg-text)" }}
                      >
                        Revoke
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={(e) => void handleSaveKey(e)} className="space-y-3 border-t pt-4" style={{ borderColor: "var(--border)" }}>
              <FormField label="Provider" htmlFor="byok-provider">
                <Select
                  id="byok-provider"
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as AIProvider)}
                >
                  <option value="gemini">Google Gemini</option>
                  <option value="openai">OpenAI</option>
                </Select>
              </FormField>
              <FormField label="API key" htmlFor="byok-key">
                <Input
                  id="byok-key"
                  type="password"
                  required
                  minLength={10}
                  placeholder="Paste API key (encrypted immediately on backend)"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                />
              </FormField>
              <Button type="submit" className="w-full">
                Encrypt &amp; save key
              </Button>
            </form>
          </div>
        </Panel>

        <Panel
          title="Provider & fallback routing"
          subtitle={
            prefs
              ? `Current: ${prefs.preferred_provider.toUpperCase()} / ${prefs.preferred_model}`
              : "Loading preferences…"
          }
        >
          <form onSubmit={(e) => void handleSavePrefs(e)} className="space-y-4">
            <FormField label="Preferred provider" htmlFor="pref-provider">
              <Select
                id="pref-provider"
                value={prefProvider}
                onChange={(e) => {
                  const p = e.target.value as AIProvider;
                  setPrefProvider(p);
                  const first = modelsFor(p)[0];
                  if (first) setPrefModel(first.id);
                }}
              >
                <option value="gemini">Google Gemini</option>
                <option value="openai">OpenAI</option>
              </Select>
            </FormField>
            <FormField label="Preferred model" htmlFor="pref-model">
              <Select
                id="pref-model"
                value={prefModel}
                onChange={(e) => setPrefModel(e.target.value)}
              >
                {modelsFor(prefProvider).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name} (${m.input_cost_per_1m_usd}/1M in)
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Fallback provider (optional)" htmlFor="fb-provider">
              <Select
                id="fb-provider"
                value={fbProvider}
                onChange={(e) => {
                  const p = e.target.value as AIProvider | "";
                  setFbProvider(p);
                  const first = modelsFor(p)[0];
                  setFbModel(first ? first.id : "");
                }}
              >
                <option value="">None</option>
                <option value="gemini">Google Gemini</option>
                <option value="openai">OpenAI</option>
              </Select>
            </FormField>
            {fbProvider && (
              <FormField label="Fallback model" htmlFor="fb-model">
                <Select
                  id="fb-model"
                  value={fbModel}
                  onChange={(e) => setFbModel(e.target.value)}
                >
                  {modelsFor(fbProvider).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.display_name}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}
            <Button type="submit" className="w-full">
              Save routing preferences
            </Button>
          </form>
        </Panel>
      </div>
    </div>
  );
}
