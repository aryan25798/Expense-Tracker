# Release Notes — v1.0.0 (Phases 0–10 Complete)

**Date**: 2026-12-26

## Summary
First complete production-ready release of **Personal Finance Command Center** across **FastAPI + PostgreSQL + Redis**, **Next.js (TypeScript strict)**, and **React Native (Android + SQLite offline outbox)** — engineered to run online for **$0/month**.

## Completed Phases
- **Phase 0**: Monorepo foundation, Docker Compose (dev + prod), Render Blueprint (`render.yaml`), CI workflow, architecture docs, ADRs, threat model, and free-hosting guide.
- **Phase 1**: Auth (`scrypt`, JWT + rotating refresh sessions), Accounts, Transactions, Idempotency-Key protection, Double-Entry Ledger (`NUMERIC(19,4)`, `Decimal` `ROUND_HALF_EVEN`, immutable reversals), trial balance proof.
- **Phase 2**: Credit Cards & Statements, Subscriptions (monthly/annual normalization & price-change tracking), Ledger-computed Budgets, Recurring Bills & EMIs.
- **Phase 3**: Investments (weighted-average cost basis, realized/unrealized gains, allocation), Loans & Amortization, Net Worth Snapshots, Indian FY Tax Engine (`IN-FY2025-26-v1`), Insurance Policies.
- **Phase 4**: AI Provider Gateway (OpenAI & Google Gemini adapters), AES-256-GCM BYOK Envelope Encryption Vault (`KMS_MASTER_KEY_B64`), failover routing, token & cost telemetry.
- **Phase 5**: Central Multi-Agent Orchestrator with checkpoints, 18 Specialized Agents, 15 permissioned tools, SSE streaming, conversation persistence, and user-controlled AI Memory.
- **Phase 6**: Statement Ingestion & Document Intelligence (CSV/XLSX/PDF/image validation, magic-byte check, EICAR/executable scan, duplicate detection, human review, idempotent batch ledger import).
- **Phase 7**: Internal MCP JSON-RPC 2.0 server, SSRF-hardened External MCP allowlist, Autonomous Automation Engine (`read_only`, `suggested` approval queue, `pre_authorized`).
- **Phase 8**: Android offline-first SQLite schema v2, durable `sync_outbox`, tombstone deletion, `/api/v1/sync/push` and `/api/v1/sync/pull` with conflict isolation.
- **Phase 9**: Cash-flow & savings-rate Analytics Dashboard API & UI, deduplicated financial Reminders & Notifications.
- **Phase 10**: Sliding-window rate limiting (`429`), enhanced security headers (`Permissions-Policy`, prod `HSTS`), fail-fast production config validation, Governance Audit Trail & secret-free Personal Data Export API.

## Known Operational Notes
- Docker is not installed on the authoring workstation; Dockerfiles and Compose files are provided and ready for CI/cloud builds.
- Starlette emits 1 benign deprecation warning in pytest regarding `httpx2` for `TestClient`.
