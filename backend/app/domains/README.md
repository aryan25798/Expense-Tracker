# Backend Domain Boundaries

Each domain module introduced in Phases 1–10 will live in its own subpackage with:
- `models.py` (SQLAlchemy ORM models)
- `schemas.py` (Pydantic request/response contracts)
- `service.py` (domain logic enforcing authorization and accounting invariants)
- `router.py` (FastAPI endpoints mounted under `/api/v1`)

Planned boundaries (22):
1. `auth` — Authentication, MFA, sessions
2. `users` — Profile, currency, timezone preferences
3. `accounts` — Bank, cash, asset, liability, equity, income, expense accounts
4. `transactions` — Manual, natural-language, and imported transaction lifecycle
5. `ledger` — Double-entry journal entries, postings, reversals, balance proofs
6. `credit_cards` — Cards, billing cycles, statements, utilization
7. `subscriptions` — Recurring providers, renewals, trial & price-change tracking
8. `budgets` — Monthly, weekly, annual, custom budgets
9. `bills` — Bills and EMI obligations
10. `loans` — Principal, interest, amortization, prepayments
11. `investments` — Stocks, MF, ETF, FD, RD, EPF, PPF, NPS, gold, real estate
12. `net_worth` — Historical asset/liability snapshots
13. `tax` — Indian FY tax rules, Form 16, capital gains
14. `insurance` — Policies, premiums, renewals, coverage
15. `documents` — Upload validation, malware scan, extraction, reconciliation
16. `ai_gateway` — OpenAI & Gemini adapters, BYOK envelope encryption, usage/cost
17. `agents` — LangGraph central orchestrator and specialized agents
18. `mcp` — Internal and explicitly approved external MCP tools
19. `automation` — Temporal workflows / Postgres outbox fallback, approvals
20. `notifications` — Reminders, alerts, push notifications
21. `analytics` — Read-only aggregations and reporting
22. `audit` & `admin` — Immutable audit trail and least-privilege governance
