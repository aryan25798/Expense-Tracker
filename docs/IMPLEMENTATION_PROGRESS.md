# Meridian — Implementation Progress Checklist

Derived from the full project analysis and audit report. Maintained across every implementation batch.

**Status legend:** `Not started` | `In progress` | `Implemented` | `Tests passed` | `Verified` | `Blocked`

---

## P0 — Critical (Security, Financial Calculations, Data Integrity)

| ID | Issue / Improvement | Affected Module(s) | Root Cause | Proposed Fix | Status | Verification |
|---|---|---|---|---|---|---|
| P0-01 | Concurrent 401 token refresh race condition & missing forced sign-out on expired refresh token | `web/src/lib/api-client.ts`, `web/src/components/finance-workspace.tsx` | `tryRefreshTokens()` lacks a single-flight mutex and does not emit an auth-expired event when refresh fails | Add `refreshInFlight` promise mutex; emit `pfcc:auth-expired` on failure; clear session & return to login cleanly | Verified | `tsc`, `eslint`, `next build` passed |
| P0-02 | Indian FY2025-26 tax summary omits Section 87A rebate, marginal relief, and special-rate STCG/LTCG | `backend/app/domains/tax/service.py`, `backend/tests/test_phase3.py`, `backend/tests/test_audit_improvements.py` | Slab calculation runs directly on taxable income without 87A rebate (`<= ₹12L` New / `<= ₹5L` Old), marginal relief, or separate STCG (20% u/s 111A) & LTCG (12.5% > ₹1.25L u/s 112A) | Add Sec 87A rebate + marginal relief + special-rate capital gains before 4% cess; bump `rule_version` to `IN-FY2025-26-v2` | Verified | `ruff`, `mypy`, `pytest` (75/75), browser QA (`IN-FY2025-26-v2` visible) |
| P0-03 | AI `record_transaction` writes execute directly without human approval gate | `backend/app/domains/agents/tools.py`, `backend/app/domains/automation/service.py`, `backend/tests/test_audit_improvements.py` | Agent tool calls ledger write immediately instead of queueing an approval record | Queue `AutomationApproval(action_type="ai_record_transaction")` and post the transaction when approved in `decide_approval` | Tests passed | `ruff`, `mypy`, `pytest` (75/75) |
| P0-04 | AI orchestrator hardcodes model and holds DB transaction open during slow LLM calls | `backend/app/domains/agents/orchestrator.py` | Model name hardcoded to `"gemini-2.5-flash"`; no `session.commit()` before outbound HTTP LLM request | Read user's `preferred_model` from `ai_gateway` preferences and commit DB session before slow LLM calls | Tests passed | `ruff`, `mypy`, `pytest` (75/75) |
| P0-05 | Negative credit card / liability balances displayed as `-₹X.XX` instead of explicit credit label | `web/src/components/dashboard-view.tsx`, `web/src/components/phase2-panels.tsx` | Raw signed formatting obscures overpayment/credit vs amount owed | Format negative liability/card balances as `₹X.XX credit` across Dashboard hero, Credit Card KPI, Accounts list, and Credit Cards panel | Verified | Browser QA caught KPI/hero oversight → fixed & rebuilt cleanly |

---

## P1 — High Priority (Unwired Backend Modules, Offline Reliability, Production Ops)

| ID | Issue / Improvement | Affected Module(s) | Root Cause | Proposed Fix | Status | Verification |
|---|---|---|---|---|---|---|
| P1-01 | Credit card statements & bill payment backend endpoints not wired in UI | `web/src/lib/api-client.ts`, `web/src/components/phase2-panels.tsx`, `web/src/components/finance-workspace.tsx` | Endpoints exist in `credit_cards/router.py` but no UI/client methods | Wire `listStatements`, `createStatement`, `payStatement` with inline expandable statements panel | Verified | Browser QA (`Statements & pay` expanded cleanly) |
| P1-02 | Loan amortization schedule & repayment endpoints not wired in UI | `web/src/lib/api-client.ts`, `web/src/components/phase3-panels.tsx`, `web/src/components/finance-workspace.tsx` | Endpoints exist in `loans/router.py` but not rendered | Wire `getLoanSchedule`, `recordLoanRepayment` with schedule table & repayment form | Verified | Browser QA (empty state clean, 0 errors) |
| P1-03 | Investment allocation bar & per-holding transaction logging missing in UI | `web/src/lib/api-client.ts`, `web/src/components/phase3-panels.tsx` | Endpoint exists in `investments/router.py` but UI lacks allocation breakdown & tx form | Wire `recordInvestmentTx`, add `<AllocationBar />` and per-holding log transaction form | Verified | Browser QA (`etf ₹2,650.00 100%` bar & inline `Log tx` form) |
| P1-04 | Tax panel lacks multi-FY selector, STCG/LTCG entry types, and tax records list | `web/src/lib/api-client.ts`, `web/src/components/phase3-panels.tsx` | UI locked to single FY and hides persisted tax records | Add FY selector (`FY2024-25`/`FY2025-26`/`FY2026-27`), STCG/LTCG types, and live records list | Verified | Browser QA (FY selector, STCG/LTCG, Tax records rendered) |
| P1-05 | Governance audit logs & JSON backup export not accessible in Settings UI | `web/src/lib/api-client.ts`, `web/src/components/settings-view.tsx` | Endpoints exist in `governance/router.py` without UI | Add "Data & Audit" tab in Settings with audit log table and JSON export download | Verified | Browser QA (16 audit entries & Download button rendered) |
| P1-06 | Offline Outbox & Conflicts queue lacks inspection/recovery drawer | `web/src/lib/local-db.ts`, `web/src/lib/repository.ts`, `web/src/components/finance-workspace.tsx` | Pending/failed IndexedDB outbox items have no dedicated UI to retry/discard | Add Offline Outbox & Conflicts Drawer with Retry/Discard controls | Implemented | `tsc`, `eslint`, `next build` passed |
| P1-07 | External cron tick endpoint missing for reliable free-tier scheduled automation | `backend/app/core/config.py`, `backend/app/api/v1/cron.py`, `backend/app/api/v1/router.py` | Free-tier hosting sleeps after inactivity; no idempotent secret-guarded cron endpoint | Add `POST /api/v1/internal/cron/tick` guarded by constant-time `X-Cron-Secret` + 60s Upstash Redis lock (skipped in `APP_ENV=test`) | Tests passed | `ruff`, `mypy`, `pytest` (75/75) |
| P1-08 | Rate limiting uses process-local memory only (does not coordinate across restarts/workers) | `backend/app/core/rate_limit.py` | Only in-memory counter implemented | Add Upstash Redis distributed `INCR`/`EXPIRE` path with in-memory fallback & `APP_ENV=test` isolation | Tests passed | `ruff`, `mypy`, `pytest` (75/75) |

---

## P2 — Medium Priority (Indian Banking UX, Analytics Insights, Mobile Polish)

| ID | Issue / Improvement | Affected Module(s) | Root Cause | Proposed Fix | Status | Verification |
|---|---|---|---|---|---|---|
| P2-01 | Statement parser lacks Indian bank column aliases & UPI narration merchant extraction | `backend/app/domains/documents/pipeline.py` | Generic column names miss HDFC/ICICI/SBI/Axis headers and `UPI/DR/...` narrations | Add Indian column aliases (`txn date`, `withdrawal amt.`, `deposit amt.`, `narration`) and UPI merchant parser | Tests passed | `ruff`, `mypy`, `pytest` (75/75) |
| P2-02 | No proactive cash-flow runway, recurring expense detection, or spend anomaly insights | `backend/app/domains/analytics/service.py`, `backend/app/domains/analytics/router.py`, `web/src/components/dashboard-view.tsx` | Analytics lacks derived insights endpoint | Add `GET /api/v1/analytics/insights` (30-day runway, probable recurring, >35% anomalies) + Dashboard card | Verified | Browser QA (real ₹71,750.00 / ₹70,552.00 runway rendered) |
| P2-03 | Android Quick-Add lacks account picker chips; biometric toggle label unclear on Expo Go | `mobile/src/App.tsx` | Users cannot easily switch source/dest accounts; toggle implies Expo Go native biometrics | Add horizontal Source/Destination account picker chips and clarify `"Require biometric lock (native build)"` | Implemented | `mobile` `npm run typecheck` passed (physical device EAS build not run) |
| P2-04 | Regression tests for all audit improvements | `backend/tests/test_audit_improvements.py` | New tax, AI gate, cron, UPI, and insights logic needs automated coverage | Add comprehensive pytest suite covering all Batch 1–3 fixes | Tests passed | 5/5 new tests passed (75/75 total) |

---

## P3 — Optional Enhancements

| ID | Feature / Enhancement | Affected Module(s) | Status | Verification |
|---|---|---|---|---|
| P3-01 | Split transactions (exact Decimal sum check, atomic multi-posting journal entry) | `backend/app/domains/transactions/schemas.py`, `service.py`, `web/src/components/transaction-drawer.tsx`, `web/src/lib/repository.ts` | Verified | `pytest` (79/79), browser QA (split rows & live Remaining counter) |
| P3-02 | Transaction receipt attachments (PNG/JPG/PDF, malware scan, signed download URL) | `backend/app/domains/documents/service.py`, `backend/app/domains/transactions/router.py`, `web/src/components/transactions-view.tsx` | Verified | `pytest` (79/79 including tenant isolation 404); added mobile expanded row Receipts UI |
| P3-03 | BYOK Vision/OCR receipt extraction (Gemini/OpenAI encrypted key, safe fallback) | `backend/app/domains/documents/vision.py`, `backend/app/domains/documents/service.py` | Implemented | `ruff`, `mypy`, `pytest` (graceful fallback when key unset / `APP_ENV=test`) |
| P3-04 | Complete Edit & Delete CRUD across Accounts, Credit Cards, Subscriptions, Budgets, Bills (unpaid only), Investments, Tax, Insurance | `backend/app/domains/*/service.py`, `router.py`, `web/src/components/finance-workspace.tsx`, `phase2-panels.tsx`, `phase3-panels.tsx` | Verified | `pytest` (79/79), browser QA (Delete & Ticker fields visible) |
| P3-05 | Live FX rates (ECB / Frankfurter + 6h cache + fallback) & live quote refresh (AMFI `mfapi.in` + Yahoo Finance v8 chart) | `backend/app/domains/market/*`, `backend/app/domains/investments/service.py`, `web/src/components/net-worth-view.tsx`, `phase3-panels.tsx` | Verified | `pytest` (79/79), Playwright E2E, browser QA (USD/EUR/GBP/SGD/AED rendered; Liabilities credit label fixed) |
| P3-06 | Wealth & FIRE Scenario Simulator (monthly compounding + 4% safe withdrawal rule) | `backend/app/domains/analytics/schemas.py`, `service.py`, `router.py`, `web/src/components/analytics-notifications-panel.tsx` | Verified | `pytest` (79/79), Playwright E2E, browser QA (mobile 5-col grid fixed to `grid-cols-1 sm:grid-cols-2 lg:grid-cols-5`) |
| P3-07 | Automated Playwright E2E (`web/e2e/smoke.spec.ts`) & Mobile unit tests (`mobile/tests/sync-logic.test.mjs`) | `web/playwright.config.ts`, `web/e2e/smoke.spec.ts`, `mobile/tests/sync-logic.test.mjs` | Tests passed | Playwright E2E `1 passed (19.3s)` via Edge; mobile `2/2 passed` |

---

## Bulk Selection, Bulk Actions & Central Trash System (Web + Android + Backend/Supabase RLS)

**Database migrations:** `backend/alembic/versions/0011_trash_and_bulk_jobs.py` & `supabase/migrations/20261227000005_trash_and_bulk_jobs.sql` (applied live to Supabase `wycwovcfinqcrysubvuj` with `ENABLE` + `FORCE ROW LEVEL SECURITY` policies on `bulk_operation_jobs` and `trash_items`).

| Module | Strategy | Reversible / Trash | Notes | Status |
|---|---|---|---|---|
| `transactions` | `reverse` | Balanced reversal entry (never hard-deleted) | Skips already-reversed; supports `select_all_matching` across filters & cross-page selection | Verified |
| `accounts` | `archive` | `is_active = false` (restorable) | Preserves full ledger history | Verified |
| `credit_cards` | `archive` | `is_active = false` (restorable) | Preserves statements & card payments | Verified |
| `loans` | `archive` | `status = 'closed'` (restorable) | Preserves amortization & repayments | Verified |
| `bills` | `soft_delete` | Trash (30-day retention) | Unpaid only; paid bills skipped (`Linked to posted payment transaction`) | Verified |
| `subscriptions` | `soft_delete` | Trash (30-day retention) | Full snapshot restore | Verified |
| `budgets` | `soft_delete` | Trash (30-day retention) | Validates/clears deleted `expense_account_id` on restore | Verified |
| `goals` | `soft_delete` | Trash (30-day retention) | Validates/clears deleted `linked_account_id` on restore | Verified |
| `investments` | `soft_delete` | Trash (30-day retention) | Serializes & restores child `investment_transactions` | Verified |
| `tax_records` | `soft_delete` | Trash (30-day retention) | Full snapshot restore | Verified |
| `insurance_policies` | `soft_delete` | Trash (30-day retention) | Full snapshot restore | Verified |
| `documents` | `soft_delete` | Trash (30-day retention) | Captures extracted items; preserves already-imported ledger transactions | Verified |
| `notifications` | `mark_read` / `soft_delete` | Trash (30-day retention) | Supports bulk mark read & bulk delete | Verified |
| `ai_conversations` | `soft_delete` | Trash (30-day retention) | Captures & restores child `ai_messages` | Verified |
| `ai_memories` | `soft_delete` | Trash (30-day retention) | Full snapshot restore | Verified |
| `automation_rules` | `soft_delete` | Trash (30-day retention) | Protects internal `ai_action` approval anchor rule | Verified |
| `net_worth_snapshots` | `soft_delete` | Trash (30-day retention) | Full snapshot restore | Verified |

**Automated Test Results:**
- **Backend:** `ruff check app tests` (`0`), `mypy app` (`0` issues / 160 files), `pytest -q` (**83/83 passed**, including 4 new tests in `backend/tests/test_bulk_and_trash.py`).
- **Web:** `tsc --noEmit` (`0`), `eslint .` (`0` errors, `0` warnings), `next build` (`/` `116 kB`, First Load JS `219 kB`), **Playwright E2E** (`bulk-trash.spec.ts` + `smoke.spec.ts` → **2/2 passed**).
- **Mobile:** `npm run typecheck` (`0`), `npm test` (**5/5 passed**, including 3 new tests in `mobile/tests/bulk-selection.test.mjs`).
