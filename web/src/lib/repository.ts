"use client";

/**
 * Shared Repository / Data Access Layer for Web.
 *
 * UI -> financeRepository -> IndexedDB local cache & outbox -> FastAPI / Supabase
 */

import {
  apiClient,
  tryRefreshTokens,
  type AccountResponse,
  type TransactionType,
} from "./api-client";

export interface LocalFirstTransactionInput {
  tx_type: TransactionType;
  amount: string;
  currency: string;
  source_account_id: string;
  destination_account_id?: string | null;
  splits?: Array<{ destination_account_id: string; amount: string }>;
  description: string;
  merchant?: string | null;
  occurred_at?: string;
}
import { getAccessToken } from "./auth";
import { API_BASE_URL } from "./env";
import {
  clearUserLocalDatabase,
  deleteOutboxItem,
  getOutboxSummary,
  listCachedAccounts,
  listCachedTransactions,
  listOutboxItems,
  putOutboxItem,
  replaceCachedAccounts,
  setLocalMeta,
  upsertCachedTransactions,
  type LocalAccountCache,
  type LocalOutboxRecord,
  type LocalTransactionCache,
} from "./local-db";

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function nextBackoffIso(retryCount: number): string {
  const delayMs = Math.min(60_000, Math.pow(2, Math.min(retryCount, 6)) * 1000);
  return new Date(Date.now() + delayMs).toISOString();
}

export async function syncAccountsCacheFromServer(accounts: AccountResponse[]): Promise<void> {
  const now = new Date().toISOString();
  const cached: LocalAccountCache[] = accounts.map((a) => ({
    id: a.id,
    name: a.name,
    account_type: a.account_type,
    subtype: a.subtype,
    currency: a.currency,
    balance: a.balance,
    institution: a.institution,
    is_active: a.is_active,
    cached_at: now,
  }));
  await replaceCachedAccounts(cached);
  await setLocalMeta("last_accounts_sync", now);
}

export async function syncTransactionsCacheFromServer(
  items: Array<{
    id: string;
    tx_type: string;
    amount: string;
    currency: string;
    description: string;
    merchant?: string | null;
    occurred_at: string;
    status: string;
  }>,
): Promise<void> {
  const now = new Date().toISOString();
  const cached: LocalTransactionCache[] = items.map((t) => ({
    local_id: t.id,
    server_id: t.id,
    tx_type: t.tx_type,
    amount: t.amount,
    currency: t.currency,
    description: t.description,
    merchant: t.merchant,
    occurred_at: t.occurred_at,
    status: t.status,
    sync_state: "SYNCED",
    updated_at: now,
  }));
  await upsertCachedTransactions(cached);
  await setLocalMeta("last_transactions_sync", now);
}

export async function createTransactionLocalFirst(
  payload: LocalFirstTransactionInput,
): Promise<{
  mode: "online" | "queued_offline";
  idempotencyKey: string;
  serverTransactionId?: string;
}> {
  const idempotencyKey = makeId("web-idem");
  const isOnline = typeof navigator === "undefined" ? true : navigator.onLine;

  if (isOnline) {
    try {
      const res = await apiClient.createTransaction(payload, idempotencyKey);
      await syncTransactionsCacheFromServer([res.data]);
      return { mode: "online", idempotencyKey, serverTransactionId: res.data.id };
    } catch (err) {
      // Only queue offline on network/fetch failure, never on 4xx validation errors.
      const isNetworkFailure = err instanceof TypeError;
      if (!isNetworkFailure) {
        throw err;
      }
    }
  }

  const now = new Date().toISOString();
  const localId = makeId("web-loc");
  const outboxItem: LocalOutboxRecord = {
    id: makeId("web-out"),
    entity_type: "transaction",
    entity_id: localId,
    operation: "create",
    payload: { ...payload },
    idempotency_key: idempotencyKey,
    status: "PENDING",
    retry_count: 0,
    next_retry_at: now,
    last_error: null,
    created_at: now,
    updated_at: now,
  };

  await upsertCachedTransactions([
    {
      local_id: localId,
      server_id: null,
      tx_type: payload.tx_type,
      amount: payload.amount,
      currency: payload.currency,
      description: payload.description,
      merchant: payload.merchant,
      occurred_at: payload.occurred_at ?? now,
      status: "pending_sync",
      sync_state: "PENDING",
      updated_at: now,
    },
  ]);
  await putOutboxItem(outboxItem);
  return { mode: "queued_offline", idempotencyKey };
}

export interface WebSyncCycleResult {
  confirmed: number;
  failed: number;
  conflicts: number;
  skipped: number;
}

export async function runWebSyncCycle(): Promise<WebSyncCycleResult> {
  const accessToken = getAccessToken();
  if (!accessToken) {
    return { confirmed: 0, failed: 0, conflicts: 0, skipped: 0 };
  }

  const nowIso = new Date().toISOString();
  const candidates = await listOutboxItems(["PENDING", "FAILED"]);
  const due = candidates.filter((item) => item.next_retry_at <= nowIso);
  if (due.length === 0) {
    return { confirmed: 0, failed: 0, conflicts: 0, skipped: candidates.length };
  }

  for (const item of due) {
    await putOutboxItem({ ...item, status: "PROCESSING", updated_at: nowIso });
  }

  let confirmed = 0;
  let failed = 0;
  let conflicts = 0;

  try {
    const pushPayload = JSON.stringify({
      items: due.map((item) => ({
        client_mutation_id: item.id,
        idempotency_key: item.idempotency_key,
        entity_type: item.entity_type,
        operation: item.operation,
        payload: item.payload,
      })),
    });
    let response = await fetch(`${API_BASE_URL}/api/v1/sync/push`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: pushPayload,
    });
    if (response.status === 401) {
      const refreshed = await tryRefreshTokens();
      const freshToken = getAccessToken();
      if (refreshed && freshToken) {
        response = await fetch(`${API_BASE_URL}/api/v1/sync/push`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${freshToken}`,
          },
          body: pushPayload,
        });
      }
    }

    if (!response.ok) {
      for (const item of due) {
        const retryCount = item.retry_count + 1;
        await putOutboxItem({
          ...item,
          status: "FAILED",
          retry_count: retryCount,
          next_retry_at: nextBackoffIso(retryCount),
          last_error: `HTTP ${response.status}`,
          updated_at: new Date().toISOString(),
        });
        failed += 1;
      }
      return { confirmed, failed, conflicts, skipped: candidates.length - due.length };
    }

    const body = (await response.json()) as {
      results: Array<{
        client_mutation_id: string;
        status: "acked" | "conflict" | "error";
        server_entity_id?: string | null;
        conflict_reason?: string | null;
      }>;
    };
    const byId = new Map(due.map((i) => [i.id, i]));

    for (const ack of body.results) {
      const original = byId.get(ack.client_mutation_id);
      if (!original) continue;
      const ts = new Date().toISOString();

      if (ack.status === "acked") {
        confirmed += 1;
        await putOutboxItem({
          ...original,
          status: "CONFIRMED",
          last_error: null,
          updated_at: ts,
        });
      } else if (ack.status === "conflict") {
        conflicts += 1;
        await putOutboxItem({
          ...original,
          status: "CONFLICT",
          retry_count: original.retry_count + 1,
          last_error: ack.conflict_reason ?? "Server conflict",
          updated_at: ts,
        });
      } else {
        failed += 1;
        const retryCount = original.retry_count + 1;
        await putOutboxItem({
          ...original,
          status: "FAILED",
          retry_count: retryCount,
          next_retry_at: nextBackoffIso(retryCount),
          last_error: ack.conflict_reason ?? "Sync error",
          updated_at: ts,
        });
      }
    }
  } catch (err) {
    for (const item of due) {
      const retryCount = item.retry_count + 1;
      await putOutboxItem({
        ...item,
        status: "FAILED",
        retry_count: retryCount,
        next_retry_at: nextBackoffIso(retryCount),
        last_error: err instanceof Error ? err.message : "Network error",
        updated_at: new Date().toISOString(),
      });
      failed += 1;
    }
  }

  return { confirmed, failed, conflicts, skipped: candidates.length - due.length };
}

export const financeRepository = {
  getCachedAccounts: listCachedAccounts,
  getCachedTransactions: listCachedTransactions,
  getOutboxSummary,
  listOutboxItems,
  retryOutboxItem: async (item: LocalOutboxRecord): Promise<void> => {
    await putOutboxItem({
      ...item,
      status: "PENDING",
      next_retry_at: new Date().toISOString(),
      last_error: null,
      updated_at: new Date().toISOString(),
    });
  },
  discardOutboxItem: deleteOutboxItem,
  syncAccountsCacheFromServer,
  syncTransactionsCacheFromServer,
  createTransactionLocalFirst,
  runWebSyncCycle,
  clearOnLogout: clearUserLocalDatabase,
};
