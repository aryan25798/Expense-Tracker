/**
 * Durable offline-first synchronization engine for Android.
 *
 * Guarantees idempotent outbox retries, explicit conflict preservation
 * (no silent overwrites), tombstone deletion, and server-authoritative pulls.
 */
import type * as SQLite from "expo-sqlite";
import { getMeta, setMeta, type SyncOutboxRecord } from "../db/sqlite";
import { syncPull, syncPush, type SyncPushItem } from "../lib/api-client";

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export interface OfflineTransactionInput {
  txType: "expense" | "income" | "transfer";
  amount: string;
  currency: string;
  sourceAccountId: string;
  destinationAccountId: string;
  description: string;
}

export async function enqueueOfflineTransaction(
  db: SQLite.SQLiteDatabase,
  input: OfflineTransactionInput,
): Promise<{ localId: string; idempotencyKey: string }> {
  const now = new Date().toISOString();
  const localId = makeId("loc");
  const outboxId = makeId("out");
  const idempotencyKey = makeId("idem");

  const payload = {
    tx_type: input.txType,
    amount: input.amount,
    currency: input.currency,
    source_account_id: input.sourceAccountId,
    destination_account_id: input.destinationAccountId,
    description: input.description,
    occurred_at: now,
  };

  await db.runAsync(
    `INSERT INTO local_transactions
      (local_id, server_id, tx_type, amount, currency, source_account_id,
       destination_account_id, description, occurred_at, sync_state, is_deleted, updated_at)
     VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?);`,
    [
      localId,
      input.txType,
      input.amount,
      input.currency,
      input.sourceAccountId,
      input.destinationAccountId,
      input.description,
      now,
      now,
    ],
  );

  await db.runAsync(
    `INSERT INTO sync_outbox
      (id, entity_type, entity_id, operation, payload_json, idempotency_key,
       status, retry_count, last_error, created_at, updated_at)
     VALUES (?, 'transaction', ?, 'create', ?, ?, 'pending', 0, NULL, ?, ?);`,
    [outboxId, localId, JSON.stringify(payload), idempotencyKey, now, now],
  );

  return { localId, idempotencyKey };
}

export async function markLocalTombstone(
  db: SQLite.SQLiteDatabase,
  localId: string,
  reason = "Deleted offline",
): Promise<void> {
  const now = new Date().toISOString();
  const row = await db.getFirstAsync<{ server_id: string | null }>(
    `SELECT server_id FROM local_transactions WHERE local_id = ?;`,
    [localId],
  );
  if (!row) return;

  await db.runAsync(
    `UPDATE local_transactions SET is_deleted = 1, updated_at = ? WHERE local_id = ?;`,
    [now, localId],
  );

  if (!row.server_id) {
    // Unsynced local-only record: cancel any pending create outbox item.
    await db.runAsync(
      `UPDATE sync_outbox SET status = 'acked', updated_at = ?
       WHERE entity_id = ? AND status = 'pending';`,
      [now, localId],
    );
    return;
  }

  await db.runAsync(
    `INSERT INTO sync_outbox
      (id, entity_type, entity_id, operation, payload_json, idempotency_key,
       status, retry_count, last_error, created_at, updated_at)
     VALUES (?, 'transaction', ?, 'reverse', ?, ?, 'pending', 0, NULL, ?, ?);`,
    [
      makeId("out"),
      localId,
      JSON.stringify({ transaction_id: row.server_id, reason }),
      makeId("idem-rev"),
      now,
      now,
    ],
  );
}

/**
 * Bulk-mark selected local transactions as tombstones safely:
 * - Unsynced local-only items cancel their pending `create` outbox mutation.
 * - Synced server entries enqueue idempotent `reverse` mutations (never hard-deleted).
 */
export async function bulkMarkLocalTombstones(
  db: SQLite.SQLiteDatabase,
  localIds: string[],
  reason = "Bulk reversal from Android",
): Promise<{ queued: number; cancelled: number }> {
  let queued = 0;
  let cancelled = 0;
  for (const id of localIds) {
    const row = await db.getFirstAsync<{ server_id: string | null }>(
      `SELECT server_id FROM local_transactions WHERE local_id = ?;`,
      [id],
    );
    if (!row) continue;
    await markLocalTombstone(db, id, reason);
    if (row.server_id) queued += 1;
    else cancelled += 1;
  }
  return { queued, cancelled };
}

export interface SyncCycleResult {
  acked: number;
  conflicts: number;
  pulledAccounts: number;
  pulledTransactions: number;
  lastSyncAt: string;
}

function nextBackoffIso(retryCount: number): string {
  const delayMs = Math.min(60_000, Math.pow(2, Math.min(retryCount, 6)) * 1000);
  return new Date(Date.now() + delayMs).toISOString();
}

export async function runSyncCycle(
  db: SQLite.SQLiteDatabase,
  options: { baseUrl: string; accessToken: string },
): Promise<SyncCycleResult> {
  const now = new Date().toISOString();
  const outboxRows = await db.getAllAsync<SyncOutboxRecord>(
    `SELECT id, entity_type, entity_id, operation, payload_json,
            idempotency_key, status, retry_count, next_retry_at, last_error, created_at, updated_at
     FROM sync_outbox
     WHERE status IN ('pending', 'failed')
       AND (next_retry_at IS NULL OR next_retry_at <= ?)
     ORDER BY created_at ASC
     LIMIT 100;`,
    [now],
  );

  let acked = 0;
  let conflicts = 0;

  if (outboxRows.length > 0) {
    // Explicit state transition: pending/failed -> syncing
    for (const row of outboxRows) {
      await db.runAsync(
        `UPDATE sync_outbox SET status = 'syncing', updated_at = ? WHERE id = ?;`,
        [now, row.id],
      );
    }
    const items: SyncPushItem[] = outboxRows.map((row) => ({
      client_mutation_id: row.id,
      idempotency_key: row.idempotency_key,
      entity_type: "transaction",
      operation: row.operation,
      payload: JSON.parse(row.payload_json) as Record<string, unknown>,
    }));

    const pushRes = await syncPush(options.baseUrl, options.accessToken, items);
    const byId = new Map(outboxRows.map((r) => [r.id, r]));

    for (const ack of pushRes.results) {
      const original = byId.get(ack.client_mutation_id);
      if (!original) continue;

      if (ack.status === "acked") {
        acked += 1;
        await db.runAsync(
          `UPDATE sync_outbox SET status = 'acked', last_error = NULL, updated_at = ? WHERE id = ?;`,
          [now, original.id],
        );
        if (original.operation === "create" && ack.server_entity_id) {
          await db.runAsync(
            `UPDATE local_transactions
             SET server_id = ?, sync_state = 'synced', updated_at = ?
             WHERE local_id = ?;`,
            [ack.server_entity_id, now, original.entity_id],
          );
        }
      } else {
        conflicts += 1;
        const nextStatus = ack.status === "conflict" ? "conflict" : "failed";
        const nextRetry = nextStatus === "failed" ? nextBackoffIso(original.retry_count + 1) : null;
        await db.runAsync(
          `UPDATE sync_outbox
           SET status = ?, retry_count = retry_count + 1, next_retry_at = ?, last_error = ?, updated_at = ?
           WHERE id = ?;`,
          [nextStatus, nextRetry, ack.conflict_reason ?? "Sync conflict", now, original.id],
        );
        await db.runAsync(
          `UPDATE local_transactions SET sync_state = 'conflict', updated_at = ? WHERE local_id = ?;`,
          [now, original.entity_id],
        );
      }
    }
  }

  const lastSync = await getMeta(db, "last_sync_at");
  const pullRes = await syncPull(options.baseUrl, options.accessToken, lastSync);

  for (const acc of pullRes.accounts) {
    await db.runAsync(
      `INSERT INTO local_accounts (id, name, account_type, subtype, currency, balance, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         balance = excluded.balance,
         updated_at = excluded.updated_at;`,
      [acc.id, acc.name, acc.account_type, acc.subtype, acc.currency, acc.balance, now],
    );
  }

  for (const tx of pullRes.transactions) {
    await db.runAsync(
      `INSERT INTO local_transactions
        (local_id, server_id, tx_type, amount, currency, source_account_id,
         destination_account_id, description, occurred_at, sync_state, is_deleted, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, 'synced', 0, ?)
       ON CONFLICT(server_id) DO UPDATE SET
         description = excluded.description,
         amount = excluded.amount,
         sync_state = 'synced',
         updated_at = excluded.updated_at;`,
      [tx.id, tx.id, tx.tx_type, tx.amount, tx.currency, tx.description, tx.occurred_at, now],
    );
  }

  await setMeta(db, "last_sync_at", pullRes.server_timestamp);
  return {
    acked,
    conflicts,
    pulledAccounts: pullRes.accounts.length,
    pulledTransactions: pullRes.transactions.length,
    lastSyncAt: pullRes.server_timestamp,
  };
}
