import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";

export type MobileRealtimeStatus = "connected" | "connecting" | "disabled" | "error";

export interface MobileRealtimeConfig {
  enabled: boolean;
  provider: "supabase";
  supabase_url: string | null;
  supabase_anon_key: string | null;
  channel: string | null;
  event: string;
}

export interface MobileRealtimeSubscriptionOptions {
  baseUrl: string;
  accessToken: string;
  onSyncEvent: () => void;
  onStatusChange?: (status: MobileRealtimeStatus) => void;
}

/**
 * Subscribe to the user's zero-PII Supabase Realtime broadcast channel.
 * On any invalidation signal, invokes `onSyncEvent` so the mobile app pulls
 * authoritative state from FastAPI.
 */
export function subscribeMobileRealtimeSync(
  options: MobileRealtimeSubscriptionOptions,
): () => void {
  const { baseUrl, accessToken, onSyncEvent, onStatusChange } = options;
  let cancelled = false;
  let client: SupabaseClient | null = null;
  let channel: RealtimeChannel | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const setStatus = (next: MobileRealtimeStatus) => {
    if (!cancelled && onStatusChange) {
      onStatusChange(next);
    }
  };

  async function start() {
    setStatus("connecting");
    try {
      const response = await fetch(`${baseUrl.replace(/\/$/, "")}/api/v1/sync/realtime-config`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (!response.ok || cancelled) {
        setStatus("error");
        return;
      }

      const cfg = (await response.json()) as MobileRealtimeConfig;
      if (!cfg.enabled || !cfg.supabase_url || !cfg.supabase_anon_key || !cfg.channel) {
        setStatus("disabled");
        return;
      }

      client = createClient(cfg.supabase_url, cfg.supabase_anon_key, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
      });

      channel = client.channel(cfg.channel);
      channel
        .on("broadcast", { event: cfg.event || "finance_sync" }, () => {
          if (cancelled) return;
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            if (!cancelled) onSyncEvent();
          }, 300);
        })
        .subscribe((status) => {
          if (cancelled) return;
          if (status === "SUBSCRIBED") {
            setStatus("connected");
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            setStatus("error");
          }
        });
    } catch {
      setStatus("error");
    }
  }

  void start();

  return () => {
    cancelled = true;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (client && channel) {
      void client.removeChannel(channel);
    }
  };
}
