"use client";

/**
 * Structured browser-side persistence via IndexedDB (`pfcc_local_v1`).
 *
 * - Reuses a single shared IDBDatabase connection (eliminates per-op open/close churn).
 * - Enforces bounded caches (`MAX_CACHED_TRANSACTIONS = 500`, `MAX_CACHED_CONVERSATIONS = 50`)
 *   while NEVER evicting `PENDING`, `FAILED`, or `CONFLICT` outbox items or drafts.
 * - Handles `QuotaExceededError` by pruning `SYNCED` cache entries and retrying once.
 * - Uses indexed reverse cursors instead of `getAll()` for transaction reads.
 * - Never stores provider API keys or authentication secrets.
 */

export const LOCAL_DB_NAME = "pfcc_local_v1";
export const LOCAL_DB_VERSION = 1;
export const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
export const MAX_CACHED_TRANSACTIONS = 500;
export const MAX_CACHED_CONVERSATIONS = 50;

export type OutboxState = "PENDING" | "PROCESSING" | "CONFIRMED" | "FAILED" | "CONFLICT";

export interface LocalMetaRecord {
  key: string;
  value: string;
  updated_at: string;
}

export interface LocalAccountCache {
  id: string;
  name: string;
  account_type: string;
  subtype: string;
  currency: string;
  balance: string;
  institution?: string | null;
  is_active: boolean;
  cached_at: string;
}

export interface LocalTransactionCache {
  local_id: string;
  server_id: string | null;
  tx_type: string;
  amount: string;
  currency: string;
  description: string;
  merchant?: string | null;
  occurred_at: string;
  status: string;
  sync_state: OutboxState | "SYNCED";
  updated_at: string;
}

export interface LocalDraftRecord {
  id: string;
  tx_type: string;
  amount: string;
  description: string;
  merchant?: string;
  source_account_id?: string;
  destination_account_id?: string;
  updated_at: string;
}

export interface LocalOutboxRecord {
  id: string;
  entity_type: "transaction";
  entity_id: string;
  operation: "create" | "reverse";
  payload: Record<string, unknown>;
  idempotency_key: string;
  status: OutboxState;
  retry_count: number;
  next_retry_at: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface LocalConversationCache {
  id: string;
  title: string;
  updated_at: string;
}

export interface LocalStorageStats {
  accounts: number;
  transactions: number;
  drafts: number;
  outbox: number;
  conversations: number;
}

function isIndexedDBAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

let cachedDbPromise: Promise<IDBDatabase | null> | null = null;

function openDB(): Promise<IDBDatabase | null> {
  if (!isIndexedDBAvailable()) {
    return Promise.resolve(null);
  }
  if (cachedDbPromise) {
    return cachedDbPromise;
  }

  cachedDbPromise = new Promise((resolve) => {
    const request = window.indexedDB.open(LOCAL_DB_NAME, LOCAL_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains("accounts")) {
        const store = db.createObjectStore("accounts", { keyPath: "id" });
        store.createIndex("account_type", "account_type", { unique: false });
        store.createIndex("currency", "currency", { unique: false });
      }
      if (!db.objectStoreNames.contains("transactions")) {
        const store = db.createObjectStore("transactions", { keyPath: "local_id" });
        store.createIndex("server_id", "server_id", { unique: false });
        store.createIndex("occurred_at", "occurred_at", { unique: false });
        store.createIndex("sync_state", "sync_state", { unique: false });
      }
      if (!db.objectStoreNames.contains("drafts")) {
        const store = db.createObjectStore("drafts", { keyPath: "id" });
        store.createIndex("updated_at", "updated_at", { unique: false });
      }
      if (!db.objectStoreNames.contains("outbox")) {
        const store = db.createObjectStore("outbox", { keyPath: "id" });
        store.createIndex("status", "status", { unique: false });
        store.createIndex("next_retry_at", "next_retry_at", { unique: false });
        store.createIndex("idempotency_key", "idempotency_key", { unique: true });
      }
      if (!db.objectStoreNames.contains("conversations")) {
        const store = db.createObjectStore("conversations", { keyPath: "id" });
        store.createIndex("updated_at", "updated_at", { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      db.onclose = () => {
        cachedDbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      cachedDbPromise = null;
      resolve(null);
    };
    request.onblocked = () => {
      cachedDbPromise = null;
      resolve(null);
    };
  });

  return cachedDbPromise;
}

function isQuotaError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    (err as { name: string }).name === "QuotaExceededError"
  );
}

async function runTx<T>(
  storeNames: string | string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction) => Promise<T>,
  allowQuotaRetry = true,
): Promise<T | null> {
  const db = await openDB();
  if (!db) return null;
  try {
    const tx = db.transaction(storeNames, mode);
    return await executor(tx);
  } catch (err) {
    if (allowQuotaRetry && isQuotaError(err)) {
      await evictSyncedCache(Math.floor(MAX_CACHED_TRANSACTIONS / 2));
      return runTx(storeNames, mode, executor, false);
    }
    return null;
  }
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Evict oldest `SYNCED` transactions beyond `keepMax` while strictly preserving
 * `PENDING`, `FAILED`, and `CONFLICT` entries so no user work is ever lost.
 */
export async function evictSyncedCache(keepMax = MAX_CACHED_TRANSACTIONS): Promise<number> {
  const deleted = await runTx(
    "transactions",
    "readwrite",
    async (tx) => {
      const store = tx.objectStore("transactions");
      const index = store.index("occurred_at");
      let seenSynced = 0;
      let removed = 0;

      await new Promise<void>((resolve, reject) => {
        const req = index.openCursor(null, "prev");
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve();
            return;
          }
          const rec = cursor.value as LocalTransactionCache;
          if (rec.sync_state === "SYNCED") {
            seenSynced += 1;
            if (seenSynced > keepMax) {
              cursor.delete();
              removed += 1;
            }
          }
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      });

      return removed;
    },
    false,
  );
  return deleted ?? 0;
}

export async function setLocalMeta(key: string, value: string): Promise<void> {
  const record: LocalMetaRecord = { key, value, updated_at: new Date().toISOString() };
  await runTx("meta", "readwrite", async (tx) => {
    await reqPromise(tx.objectStore("meta").put(record));
  });
}

export async function getLocalMeta(key: string): Promise<string | null> {
  const res = await runTx("meta", "readonly", async (tx) => {
    return (await reqPromise(tx.objectStore("meta").get(key))) as LocalMetaRecord | undefined;
  });
  return res?.value ?? null;
}

export async function replaceCachedAccounts(accounts: LocalAccountCache[]): Promise<void> {
  await runTx("accounts", "readwrite", async (tx) => {
    const store = tx.objectStore("accounts");
    await reqPromise(store.clear());
    for (const acc of accounts) {
      await reqPromise(store.put(acc));
    }
  });
}

export async function listCachedAccounts(): Promise<LocalAccountCache[]> {
  const res = await runTx("accounts", "readonly", async (tx) => {
    return (await reqPromise(tx.objectStore("accounts").getAll())) as LocalAccountCache[];
  });
  return res ?? [];
}

export async function upsertCachedTransactions(items: LocalTransactionCache[]): Promise<void> {
  await runTx("transactions", "readwrite", async (tx) => {
    const store = tx.objectStore("transactions");
    for (const item of items) {
      await reqPromise(store.put(item));
    }
  });
  void evictSyncedCache(MAX_CACHED_TRANSACTIONS);
}

/**
 * Indexed reverse-cursor read: loads only `limit` records into JS RAM instead of `getAll()`.
 */
export async function listCachedTransactions(limit = 50): Promise<LocalTransactionCache[]> {
  const res = await runTx("transactions", "readonly", async (tx) => {
    const store = tx.objectStore("transactions");
    const index = store.index("occurred_at");
    const collected: LocalTransactionCache[] = [];

    await new Promise<void>((resolve, reject) => {
      const req = index.openCursor(null, "prev");
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor || collected.length >= limit) {
          resolve();
          return;
        }
        collected.push(cursor.value as LocalTransactionCache);
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });

    return collected;
  });
  return res ?? [];
}

export async function saveDraft(draft: LocalDraftRecord): Promise<void> {
  await runTx("drafts", "readwrite", async (tx) => {
    await reqPromise(tx.objectStore("drafts").put(draft));
  });
}

export async function listDrafts(): Promise<LocalDraftRecord[]> {
  const res = await runTx("drafts", "readonly", async (tx) => {
    return (await reqPromise(tx.objectStore("drafts").getAll())) as LocalDraftRecord[];
  });
  return (res ?? []).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
}

export async function deleteDraft(id: string): Promise<void> {
  await runTx("drafts", "readwrite", async (tx) => {
    await reqPromise(tx.objectStore("drafts").delete(id));
  });
}

export async function putOutboxItem(item: LocalOutboxRecord): Promise<void> {
  await runTx("outbox", "readwrite", async (tx) => {
    await reqPromise(tx.objectStore("outbox").put(item));
  });
}

export async function deleteOutboxItem(id: string): Promise<void> {
  await runTx("outbox", "readwrite", async (tx) => {
    await reqPromise(tx.objectStore("outbox").delete(id));
  });
}

export async function listOutboxItems(statuses?: OutboxState[]): Promise<LocalOutboxRecord[]> {
  const res = await runTx("outbox", "readonly", async (tx) => {
    return (await reqPromise(tx.objectStore("outbox").getAll())) as LocalOutboxRecord[];
  });
  const items = res ?? [];
  const filtered = statuses ? items.filter((item) => statuses.includes(item.status)) : items;
  return filtered.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
}

export async function getOutboxSummary(): Promise<{
  pending: number;
  failed: number;
  conflicts: number;
}> {
  const items = await listOutboxItems();
  return {
    pending: items.filter((i) => i.status === "PENDING" || i.status === "PROCESSING").length,
    failed: items.filter((i) => i.status === "FAILED").length,
    conflicts: items.filter((i) => i.status === "CONFLICT").length,
  };
}

export async function cacheConversationsBounded(
  conversations: LocalConversationCache[],
  maxItems = MAX_CACHED_CONVERSATIONS,
): Promise<void> {
  const bounded = [...conversations]
    .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))
    .slice(0, maxItems);
  await runTx("conversations", "readwrite", async (tx) => {
    const store = tx.objectStore("conversations");
    await reqPromise(store.clear());
    for (const item of bounded) {
      await reqPromise(store.put(item));
    }
  });
}

export async function getLocalStorageStats(): Promise<LocalStorageStats> {
  const res = await runTx(
    ["accounts", "transactions", "drafts", "outbox", "conversations"],
    "readonly",
    async (tx) => {
      const [accounts, transactions, drafts, outbox, conversations] = await Promise.all([
        reqPromise(tx.objectStore("accounts").count()),
        reqPromise(tx.objectStore("transactions").count()),
        reqPromise(tx.objectStore("drafts").count()),
        reqPromise(tx.objectStore("outbox").count()),
        reqPromise(tx.objectStore("conversations").count()),
      ]);
      return { accounts, transactions, drafts, outbox, conversations };
    },
  );
  return res ?? { accounts: 0, transactions: 0, drafts: 0, outbox: 0, conversations: 0 };
}

/**
 * Safely wipe all user-specific IndexedDB stores on logout or account switch.
 */
export async function clearUserLocalDatabase(): Promise<void> {
  await runTx(
    ["meta", "accounts", "transactions", "drafts", "outbox", "conversations"],
    "readwrite",
    async (tx) => {
      for (const name of ["meta", "accounts", "transactions", "drafts", "outbox", "conversations"]) {
        await reqPromise(tx.objectStore(name).clear());
      }
    },
  );
}
