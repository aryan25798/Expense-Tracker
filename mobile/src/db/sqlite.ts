/**
 * Local-first SQLite persistence engine for Android (schema v3).
 *
 * Maintains cached accounts, local/synced transactions with tombstone deletion,
 * drafts, bounded documents/conversations caches, and a durable idempotent
 * `sync_outbox` with exponential backoff. PostgreSQL/Supabase remains authoritative.
 */
import * as SQLite from "expo-sqlite";

const DB_NAME = "pfcc_local.db";

export type OutboxOperation = "create" | "reverse";
export type OutboxStatus = "pending" | "syncing" | "acked" | "conflict" | "failed";

export interface SyncOutboxRecord {
  id: string;
  entity_type: string;
  entity_id: string;
  operation: OutboxOperation;
  payload_json: string;
  idempotency_key: string;
  status: OutboxStatus;
  retry_count: number;
  next_retry_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface LocalAccountRecord {
  id: string;
  name: string;
  account_type: string;
  subtype: string;
  currency: string;
  balance: string;
  updated_at: string;
}

export interface LocalTransactionRecord {
  local_id: string;
  server_id: string | null;
  tx_type: string;
  amount: string;
  currency: string;
  source_account_id: string | null;
  destination_account_id: string | null;
  description: string;
  occurred_at: string;
  sync_state: "pending" | "synced" | "conflict";
  is_deleted: number;
  updated_at: string;
}

export async function initializeLocalDatabase(): Promise<{
  db: SQLite.SQLiteDatabase;
  pendingOutboxCount: number;
  conflictCount: number;
}> {
  const db = await SQLite.openDatabaseAsync(DB_NAME);

  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS local_meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_accounts (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL,
      subtype TEXT NOT NULL,
      currency TEXT NOT NULL,
      balance TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_transactions (
      local_id TEXT PRIMARY KEY NOT NULL,
      server_id TEXT UNIQUE,
      tx_type TEXT NOT NULL,
      amount TEXT NOT NULL,
      currency TEXT NOT NULL,
      source_account_id TEXT,
      destination_account_id TEXT,
      description TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      sync_state TEXT NOT NULL DEFAULT 'pending'
        CHECK (sync_state IN ('pending', 'synced', 'conflict')),
      is_deleted INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_outbox (
      id TEXT PRIMARY KEY NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      operation TEXT NOT NULL CHECK (operation IN ('create', 'reverse')),
      payload_json TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'syncing', 'acked', 'conflict', 'failed')),
      retry_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sync_outbox_status_created
      ON sync_outbox (status, created_at);

    CREATE TABLE IF NOT EXISTS local_drafts (
      id TEXT PRIMARY KEY NOT NULL,
      tx_type TEXT NOT NULL,
      amount TEXT NOT NULL,
      description TEXT NOT NULL,
      source_account_id TEXT,
      destination_account_id TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_documents_cache (
      id TEXT PRIMARY KEY NOT NULL,
      filename TEXT NOT NULL,
      file_format TEXT NOT NULL,
      status TEXT NOT NULL,
      extracted_row_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_conversations_cache (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Safe v2 -> v3 column migration for next_retry_at on sync_outbox
  const cols = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(sync_outbox);`);
  if (!cols.some((c) => c.name === "next_retry_at")) {
    await db.execAsync(`ALTER TABLE sync_outbox ADD COLUMN next_retry_at TEXT;`);
  }

  const now = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO local_meta (key, value, updated_at)
     VALUES ('schema_version', '3', ?)
     ON CONFLICT(key) DO UPDATE SET value = '3', updated_at = excluded.updated_at;`,
    [now],
  );

  const pendingRow = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM sync_outbox WHERE status IN ('pending', 'failed');`,
  );
  const conflictRow = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM sync_outbox WHERE status = 'conflict';`,
  );

  return {
    db,
    pendingOutboxCount: pendingRow?.count ?? 0,
    conflictCount: conflictRow?.count ?? 0,
  };
}

export async function getMeta(db: SQLite.SQLiteDatabase, key: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>(
    `SELECT value FROM local_meta WHERE key = ?;`,
    [key],
  );
  return row?.value ?? null;
}

export async function setMeta(
  db: SQLite.SQLiteDatabase,
  key: string,
  value: string,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO local_meta (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;`,
    [key, value, new Date().toISOString()],
  );
}

export async function listLocalAccounts(
  db: SQLite.SQLiteDatabase,
): Promise<LocalAccountRecord[]> {
  return await db.getAllAsync<LocalAccountRecord>(
    `SELECT id, name, account_type, subtype, currency, balance, updated_at
     FROM local_accounts ORDER BY account_type, name;`,
  );
}

export async function listLocalTransactions(
  db: SQLite.SQLiteDatabase,
): Promise<LocalTransactionRecord[]> {
  return await db.getAllAsync<LocalTransactionRecord>(
    `SELECT local_id, server_id, tx_type, amount, currency,
            source_account_id, destination_account_id, description,
            occurred_at, sync_state, is_deleted, updated_at
     FROM local_transactions
     WHERE is_deleted = 0
     ORDER BY occurred_at DESC
     LIMIT 50;`,
  );
}

/**
 * Safely wipe all user-specific SQLite tables on logout or account switch
 * so the next user on the same device never sees previous user data.
 */
export async function wipeAllUserData(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    DELETE FROM local_accounts;
    DELETE FROM local_transactions;
    DELETE FROM sync_outbox;
    DELETE FROM local_drafts;
    DELETE FROM local_documents_cache;
    DELETE FROM local_conversations_cache;
    DELETE FROM local_meta WHERE key != 'schema_version';
  `);
}

export async function listOutboxItems(
  db: SQLite.SQLiteDatabase,
): Promise<SyncOutboxRecord[]> {
  return await db.getAllAsync<SyncOutboxRecord>(
    `SELECT id, entity_type, entity_id, operation, payload_json,
            idempotency_key, status, retry_count, last_error, created_at, updated_at
     FROM sync_outbox
     ORDER BY created_at DESC
     LIMIT 50;`,
  );
}

/**
 * Prune oldest `synced` local transactions beyond `maxSyncedRows` to bound
 * Android SQLite storage & memory. Never deletes pending or conflicted rows.
 */
export async function pruneLocalTransactions(
  db: SQLite.SQLiteDatabase,
  maxSyncedRows = 500,
): Promise<void> {
  await db.runAsync(
    `DELETE FROM local_transactions
     WHERE sync_state = 'synced'
       AND local_id NOT IN (
         SELECT local_id FROM local_transactions
         WHERE sync_state = 'synced'
         ORDER BY occurred_at DESC
         LIMIT ?
       );`,
    [maxSyncedRows],
  );
}
