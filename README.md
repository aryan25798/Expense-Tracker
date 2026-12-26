# Personal Finance Command Center

AI-native, double-entry personal financial operating system across **Web** and **Android**, architected for **$0/month cloud hosting** and complete wealth management.

## Status: v1.0.0 — Phases 0–10 Complete

All 11 roadmap phases are implemented and verified with automated tests across Backend, Web, and Mobile. See [Release Notes](docs/RELEASE_NOTES.md) for the full changelog.

## Architecture Stack

| Layer | Technology |
|---|---|
| Backend | Python + FastAPI + Pydantic + SQLAlchemy (async) + Alembic (8 migrations) |
| Database | PostgreSQL (source of truth, double-entry ledger, `NUMERIC(19, 4)`) |
| Cache | Redis (TLS `rediss://` supported for Upstash) |
| Durable Workflows | Temporal (optional in free PaaS mode; full stack on Docker/VM) |
| AI Gateway & Agents | OpenAI & Google Gemini BYOK (AES-256-GCM envelope encryption), 18 specialized agents, checkpoints, SSE |
| MCP & Automation | Internal JSON-RPC 2.0 MCP server, SSRF-guarded external allowlist, approval-gated automation |
| Web Frontend | Next.js 15 + TypeScript (strict), responsive light/dark UI |
| Mobile (Android) | React Native (Expo) + SQLite local-first outbox & incremental sync |
| Security & Ops | Rate limiting, HSTS/CSP-safe headers, audit trail, safe data export, GitHub Actions CI |

## Verification Snapshot

- **Backend**: `ruff check app tests` (0 errors) · `mypy app` (0 errors) · `pytest -v` (passing across Phases 0–10 & Alembic `0001`→`0008`)
- **Web**: `npx tsc --noEmit` (0 errors) · `npm run lint` (0 errors) · `npm run build` (clean production build)
- **Mobile**: `npx tsc --noEmit` (0 errors)

## Key Documentation

- [System Architecture](docs/architecture/system-architecture.md)
- [Database ERD](docs/architecture/database-erd.md)
- [ADR-001: Double-Entry Ledger](docs/architecture/adr/ADR-001-double-entry-ledger.md)
- [ADR-002: Free-Tier Cloud Hosting](docs/architecture/adr/ADR-002-free-tier-cloud-hosting.md)
- [Security Threat Model](docs/security/threat-model.md)
- [$0/Month Online Hosting Guide](docs/deployment/free-hosting-guide.md)
- [Backup & Recovery Guide](docs/operations/backup-and-recovery.md)
- [Testing & Troubleshooting Guide](docs/operations/testing-and-troubleshooting.md)
