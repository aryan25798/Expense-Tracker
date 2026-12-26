# Backup & Disaster Recovery Guide

## 1. Authoritative Data Stores
1. **PostgreSQL** (Neon / Supabase / self-hosted Docker): authoritative double-entry financial records, accounts, investments, loans, documents metadata, AI conversations, memories, and audit logs.
2. **Object Storage** (Cloudflare R2 / MinIO): original uploaded statements, receipts, and tax documents keyed by `users/{user_id}/documents/{sha256}.{ext}`.
3. **Critical Secrets** (NOT in Git): `JWT_SECRET_KEY` and `KMS_MASTER_KEY_B64`.
   > **Warning:** Losing `KMS_MASTER_KEY_B64` makes encrypted BYOK API keys unrecoverable (users would need to re-enter their OpenAI/Gemini keys). Back it up in a secure password manager or cloud secret store.

## 2. Automated PostgreSQL Backups
- **Neon / Supabase Free Tier**: Point-in-time recovery / daily snapshots are provided within free tier retention windows. Supplement with periodic `pg_dump` exports.
- **Manual / Cron Backup**:
  ```bash
  pg_dump "$DATABASE_URL" --format=custom --no-owner --file="pfcc_backup_$(date +%Y%m%d).dump"
  ```
- Encrypt backup archives before storing off-site:
  ```bash
  gpg --symmetric --cipher-algo AES256 pfcc_backup_YYYYMMDD.dump
  ```

## 3. Restore & Verification Procedure
1. Provision a clean PostgreSQL 16 database.
2. Restore:
   ```bash
   pg_restore --no-owner --dbname="$TARGET_DATABASE_URL" pfcc_backup_YYYYMMDD.dump
   ```
3. Run Alembic check:
   ```bash
   alembic upgrade head
   ```
4. Verify API readiness (`GET /ready`) and ledger integrity (`GET /api/v1/ledger/trial-balance` → `is_balanced: true`).

## 4. Personal Data Export
Authenticated users can export their complete non-secret financial snapshot anytime via:
```
GET /api/v1/governance/export
```
Exports strictly exclude `password_hash`, `encrypted_secret`, `encrypted_dek`, and all tokens.
