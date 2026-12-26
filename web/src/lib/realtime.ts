"use client";

import { useEffect, useRef, useState } from "react";
import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { apiClient } from "./api-client";

export type RealtimeSyncStatus = "connected" | "connecting" | "disabled" | "error";

export interface RealtimeSyncPayload {
  domain: string;
  action: string;
  entity_id?: string | null;
  timestamp?: string;
}

export interface RealtimeSyncState {
  status: RealtimeSyncStatus;
  lastEventAt: string | null;
}

export function useRealtimeSync(
  enabled: boolean,
  onSyncEvent: (payload: RealtimeSyncPayload) => void,
): RealtimeSyncState {
  const [status, setStatus] = useState<RealtimeSyncStatus>(enabled ? "connecting" : "disabled");
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const callbackRef = useRef(onSyncEvent);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    callbackRef.current = onSyncEvent;
  }, [onSyncEvent]);

  useEffect(() => {
    if (!enabled) {
      setStatus("disabled");
      return;
    }

    let cancelled = false;
    let client: SupabaseClient | null = null;
    let channel: RealtimeChannel | null = null;

    async function connect() {
      setStatus("connecting");
      try {
        const res = await apiClient.getRealtimeConfig();
        if (cancelled) return;
        const cfg = res.data;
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
          .on("broadcast", { event: cfg.event || "finance_sync" }, (message) => {
            if (cancelled) return;
            const payload = (message.payload ?? {}) as RealtimeSyncPayload;
            setLastEventAt(payload.timestamp ?? new Date().toISOString());
            if (debounceTimerRef.current) {
              clearTimeout(debounceTimerRef.current);
            }
            debounceTimerRef.current = setTimeout(() => {
              if (!cancelled) {
                callbackRef.current(payload);
              }
            }, 250);
          })
          .subscribe((channelStatus) => {
            if (cancelled) return;
            if (channelStatus === "SUBSCRIBED") {
              setStatus("connected");
            } else if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
              setStatus("error");
            }
          });
      } catch {
        if (!cancelled) {
          setStatus("error");
        }
      }
    }

    void connect();

    return () => {
      cancelled = true;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (client && channel) {
        void client.removeChannel(channel);
      }
    };
  }, [enabled]);

  return { status, lastEventAt };
}
