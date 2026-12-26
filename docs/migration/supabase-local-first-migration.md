# Supabase Database Migration & Local-First Storage Architecture

## 1. Existing Database Architecture Assessment
- **Local dev DB:** SQLite (`backend/pfcc_local_dev.db`, migrated through Alembic `0008_phase9_notifications`).
- **ORM / Migrations:** Async SQLAlchemy 2.0 + Alembic (`0001`–`0008`, 37 normalized tables).
- **Ledger:** Strict double-entry (`ledger_journal_entries` + `ledger_postings`), `NUMERIC(19,4)`, `Decimal` (`ROUND_HALF_EVEN`), idempotency table (`idempotency_records`), and audit logs (`audit_logs`).
- **Auth:** FastAPI JWT access tokens + `scrypt` password hashing + rotating DB-backed refresh sessions (`refresh_sessions`).

## 2. Supabase Target Architecture
- **Project:** `personal-finance-dev` (`wycwovcfinqcrysubvuj`, region `ap-south-1`, PostgreSQL 17).
- **Primary DB:** Supabase PostgreSQL (pooler-safe via `prepare_threshold=None` in `backend/app/core/database.py` for Supavisor `:6543`).
- **Auth decision:** Retain FastAPI JWT + rotating DB-backed refresh sessions as the primary identity layer (compatible with offline sync, BYOK vault AAD binding, and existing multi-agent authorization). Supabase Auth can be layered in later without breaking existing contracts.
- **Storage:** Private bucket `pfcc-documents` (`public = false`, 15 MB max, strict MIME allowlist) accessed only through server-side signed URLs.
- **Realtime:** Zero-PII broadcast invalidation signals on per-user HMAC-SHA256 channel (`pfcc:user:<digest>`). No balances, amounts, or PII are ever broadcast.

## 3. Database Schema & ERD
All **37 tables** (including `alembic_version` at `0008_phase9_notifications`) are deployed on Supabase PostgreSQL with UUID primary keys, foreign keys, check constraints (`amount > 0`, valid posting directions), unique constraints, and composite indexes. Full ERD lives in `docs/architecture/database-erd.md`.

## 4. Version-Controlled SQL Migrations
- `supabase/migrations/20261226000001_pfcc_core_schema.sql` — full PostgreSQL DDL generated from Alembic `0001`→`0008`.
- `supabase/migrations/20261226000002_rls_and_storage_policies.sql` — deny-all RLS lockdown across all 37 `public.*` tables + private `pfcc-documents` bucket + owner-scoped `storage.objects` policies.

## 5. Data Migration & Rollback Scripts
- Script: `backend/scripts/migrate_to_supabase.py`
  - Copies rows in topological FK dependency order while preserving UUIDs, timestamps, and `NUMERIC(19,4)` precision.
  - Validates exact row counts, `SUM(debit) == SUM(credit)` per journal entry, and per-account net balance reconciliation.
  - Writes a JSON verification/rollback manifest (`--rollback-manifest`).
  - **Never deletes the source database.** Rollback is pointing `DATABASE_URL` back to the source DB.

## 6. RLS Policies
- RLS is **enabled on all 37 `public.*` tables** with zero permissive `anon`/`authenticated` policies.
- Direct PostgREST reads/writes are blocked; FastAPI serves all financial operations as the authoritative server-side gateway with JWT + `user_id` scoping on every query.

## 7. Storage Policies (`pfcc-documents`)
- Private bucket (`public = false`), `file_size_limit = 15728640` bytes (15 MB), allowed MIME types: PDF, CSV, XLSX, JPEG, PNG.
- `storage.objects` policies restrict `authenticated` users strictly to `users/<auth.uid()>/...` (`anon` has zero access).
- FastAPI issues short-lived signed URLs via `GET /api/v1/documents/{document_id}/signed-url` only after checking `user_id == current_user.id`.

## 8. Web IndexedDB Implementation (`web/src/lib/local-db.ts`)
- Database: `pfcc_local_v1` (versioned schema v1 with safe `onupgradeneeded` migrations).
- Stores: `meta`, `accounts`, `transactions`, `drafts`, `outbox` (unique `idempotency_key` index), `conversations` (bounded to 20).
- Never stores provider API keys or auth refresh secrets.
- Note: IndexedDB is **not** encrypted automatically by browsers; all stores are wiped on logout/account switch via `clearUserLocalDatabase()`.

## 9. Android SQLite + SecureStore Implementation
- `mobile/src/db/sqlite.ts` upgraded to **schema v3** (`local_meta`, `local_accounts`, `local_transactions` with tombstones, `sync_outbox` with `next_retry_at`, `local_drafts`, `local_documents_cache`, `local_conversations_cache`).
- `mobile/src/lib/secure-store.ts` stores `access_token`, `refresh_token`, and `user_id` in hardware-backed **Expo SecureStore** (never plain SQLite/AsyncStorage).
- `wipeAllUserData(db)` + `clearSecureSession()` execute together on Sign Out.

## 10. Shared Repository / Data Access Contracts
- Web: `UI → financeRepository (web/src/lib/repository.ts) → IndexedDB/Outbox → FastAPI/Supabase`.
- Mobile: `UI → sync-engine.ts + sqlite.ts + secure-store.ts → FastAPI/Supabase`.

## 11. Synchronization Engine & State Machine
- Explicit outbox states:
  - Web: `PENDING → PROCESSING → CONFIRMED | FAILED | CONFLICT`
  - Mobile: `pending → syncing → acked | failed | conflict`
- Exponential backoff (`min(60s, 2^retry_count * 1000ms)`) on transient network errors.
- Idempotency keys guarantee duplicate retries never create duplicate ledger entries.

## 12. Conflict Resolution Strategy
- **Never last-write-wins for ledger entries.**
- Server validates every write atomically inside a DB transaction.
- Conflicts are preserved in the outbox (`CONFLICT` / `conflict`) with `last_error` surfaced to the user — never silently discarded.
- Deletions use tombstones + explicit reversal journal entries.

## 13. Authentication & Multi-Device Logout
- On logout: stop Realtime subscription, revoke refresh session server-side (best-effort), clear auth tokens / SecureStore, and wipe IndexedDB / SQLite user tables so the next device user cannot access prior records.

## 14. Automated Tests & 15. Performance Results
- Covered in `backend/tests/test_supabase_migration_and_scale.py`, `backend/tests/test_realtime_sync.py`, and `backend/tests/test_phase8_sync.py`:
  - Migration count, ledger balance (`SUM(debit) == SUM(credit)`), and account balance reconciliation.
  - Cross-user IDOR isolation on document signed URLs (`404`).
  - Zero-PII Realtime broadcast & service-role key exclusion.
  - Cursor pagination across 500 seeded transactions verifying 0 duplicates/skips and low latency (`p95 < 500 ms` in-memory test DB).

## 16. Security Assessment
- `SUPABASE_SERVICE_ROLE_KEY` is server-side only; never returned by APIs or bundled into web/mobile.
- PostgREST direct access is locked down by deny-all RLS on all 37 tables.
- Private document bucket enforces MIME allowlist, size limit, malware scan, and owner-scoped signed URLs.

## 17. Migration Verification Report
- **Supabase `wycwovcfinqcrysubvuj`:** 37/37 tables deployed, RLS enabled on 37/37 tables, `pfcc-documents` private bucket created (`public = false`).
- **Source local SQLite:** Preserved untouched at `backend/pfcc_local_dev.db`.
