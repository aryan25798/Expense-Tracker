# System Architecture — Personal Finance Command Center

## 1. Architectural Overview

Personal Finance Command Center (PFCC) is a **modular monolith** backend paired with a responsive **Next.js** web client and an offline-first **React Native (Android)** client. It uses **PostgreSQL** as the authoritative double-entry financial source of truth, **Redis** for caching and rate limiting, **Temporal** for durable workflows (with a PostgreSQL outbox fallback for free-tier PaaS hosting), **LangGraph** for stateful multi-agent orchestration, and **MCP** for explicitly permissioned tool access.

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        Web["Web App (Next.js + TS Strict)"]
        Mobile["Android App (React Native + SQLite Outbox)"]
    end

    subgraph Edge["API & Security Boundary"]
        API["FastAPI Modular Monolith\n(Auth, RBAC, Correlation ID, Rate Limits, Security Headers)"]
    end

    subgraph Core["Deterministic Financial Core"]
        Ledger["Double-Entry Ledger Service\n(Decimal NUMERIC(19,4), Idempotency, Reversals)"]
        Domains["Domain Services\n(Accounts, Transactions, Cards, Subscriptions,\nBudgets, Bills, Loans, Investments, Tax, Insurance)"]
    end

    subgraph AI["AI & Automation Boundary (Optional for Core Ops)"]
        Gateway["AI Provider Gateway\n(OpenAI & Gemini, BYOK Encrypted Keys)"]
        Orch["LangGraph Orchestrator\n& Specialized Agents"]
        MCP["Internal & External MCP\n(Strict Schema + Auth Boundaries)"]
        Docs["Document Intelligence Pipeline\n(Untrusted Content Isolation)"]
    end

    subgraph Data["Data & Workflow Layer"]
        PG[("PostgreSQL\n(Authoritative Financial DB)")]
        Redis[("Redis\n(Cache, Rate Limit, Ephemeral State)")]
        S3[("Object Storage\n(MinIO / Cloudflare R2)")]
        Temporal["Temporal\n(Durable Workflows — optional on Free PaaS)"]
    end

    Web -->|REST / SSE| API
    Mobile -->|REST / Sync Outbox| API
    API --> Domains
    Domains --> Ledger
    Ledger --> PG
    Domains --> PG
    API --> Redis
    API --> Docs
    Docs --> S3
    API --> Orch
    Orch --> Gateway
    Orch --> MCP
    MCP --> Domains
    API --> Temporal
```

## 2. Core Architectural Invariants

1. **Deterministic Core Independence**: Core financial operations (account management, transactions, double-entry postings, reporting) never depend on an LLM or AI provider being reachable.
2. **Double-Entry Financial Integrity**: Every monetary mutation posts balanced journal entries (`SUM(debits) == SUM(credits)`) inside a database transaction using fixed-precision `NUMERIC(19, 4)` and Python `decimal.Decimal` (`ROUND_HALF_EVEN`). Floating-point arithmetic is forbidden for balances.
3. **Server-Side Ownership & Isolation**: Every user-owned query enforces authenticated user ownership derived from trusted server context—never from frontend filters or LLM parameters.
4. **AI Safety Boundary**: LLMs never write directly to PostgreSQL or compute authoritative balances. All writes flow through validated domain services with idempotency keys.
5. **BYOK Secret Isolation**: User-provided OpenAI and Gemini API keys are encrypted at rest via envelope encryption (`KMS_MASTER_KEY_B64` / Cloud KMS) and never leave the backend gateway.
6. **Offline-First Android Sync**: Android writes locally to SQLite with a durable `sync_outbox` using unique local IDs and idempotency keys; the server remains the single authoritative source of truth.

## 3. Modular Monolith Domain Boundaries

Planned backend modules under `backend/app/domains/`:

- `auth`, `users`, `accounts`, `transactions`, `ledger` (Phase 1)
- `credit_cards`, `subscriptions`, `budgets`, `bills` (Phase 2)
- `loans`, `investments`, `net_worth`, `tax`, `insurance` (Phase 3)
- `ai_gateway`, `agents`, `mcp`, `automation` (Phases 4–5, 7)
- `documents` (Phase 6)
- `notifications`, `analytics`, `audit`, `admin` (Phases 1, 9–10)

## 4. Observability Model

- Structured JSON logs on stdout with `correlation_id` injected via `contextvars.ContextVar`.
- Sensitive fields (`authorization`, `api_key`, `password`, `token`, `secret`) are automatically redacted before serialization.
- `X-Correlation-ID` is accepted or generated per request and echoed in every response header and structured error body.
- `/health` provides fast liveness checks; `/ready` checks live PostgreSQL and Redis connectivity and reports degraded dependencies truthfully (HTTP 503).
