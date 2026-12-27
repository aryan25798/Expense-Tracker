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


## Responsive Global Ask AI Pill & Chat Window (Web + Android + Backend Pagination)
- **Backend (`backend/app/domains/agents/`):**
  - Extended `ConversationDetailResponse` with backward-compatible `has_more`, `total_messages`, and `oldest_message_id` fields (`schemas.py`).
  - Added optional `limit` and `before_id` cursor pagination query parameters to `GET /api/v1/agents/conversations/{conversation_id}` with strict `user_id` scoping (`router.py`).
  - Added automated regression tests in `backend/tests/test_agents_pagination.py` covering default full fetch, paginated backward traversal with zero duplicates/gaps, and cross-user 404 isolation.
- **Web (`web/`):**
  - Added `viewportFit: "cover"` + `width: "device-width"` + `initialScale: 1` in `src/app/layout.tsx`.
  - Upgraded `src/components/global-ai-assistant.tsx` to render via React Portal (`document.body`), wrapped in `React.memo`, visible across **all** screen sizes (`320px` to `1920px+`):
    - Mobile (`<640px`): compact `44×44px` icon-only floating button positioned above bottom nav + `env(safe-area-inset-bottom)`.
    - Tablet (`640px–1023px`): compact labeled `"Ask AI"` pill + slide-over drawer (`min(440px, 92vw)`).
    - Laptop & Desktop (`>=1024px`): refined institutional `"Ask AI"` pill + floating panel with expand/restore & minimize.
  - Added `visualViewport` keyboard tracking (`--copilot-vvh`, `--copilot-vvt`), safe-area insets, smart auto-scroll with `"Latest"` jump button, user-scoped IndexedDB draft & conversation ID persistence, incremental `"Load earlier messages"` pagination, `"New chat"` button, safe fenced code block & markdown table wrapping, offline/reconnection banner, `aria-modal` overlay switching, and Escape focus return.
  - Updated `src/components/finance-workspace.tsx` to pass `userId={user.id}`, route `ask_ai` quick actions / palette prompts into the global overlay via `meridian:open-copilot`, and document `Alt + A` in Keyboard Shortcuts.
  - Updated `src/components/app-shell.tsx` mobile bottom nav with `env(safe-area-inset-bottom)` and `<main>` bottom clearance (`pb-28`), and `src/components/ui/bulk-action-bar.tsx` clearance (`mr-14 sm:mr-28 lg:mr-32`).
  - Added `src/app/globals.css` responsive sizing rules (including short-landscape `max-height: 540px`) and overflow-safe message wrapping rules.
- **Android (`mobile/`):**
  - Added `src/lib/copilot-helpers.ts` (`getCopilotLayoutMode`, `mergePaginatedMessages`, `copilotMetaKey`, module context prompts) and `tests/copilot-helpers.test.mjs`.
  - Added typed agent conversation/message helpers in `src/lib/api-client.ts`.
  - Created `src/components/GlobalAICopilot.tsx` mounted once in `src/App.tsx` for authenticated sessions, adapting between icon-only pill (`<380dp`) and labeled `"Ask AI"` pill (`>=380dp`), shifting upward above the bulk action bar, opening full-screen on phones / sheet on tablets with `KeyboardAvoidingView`, Android status-bar clearance, SQLite user-scoped draft & conversation persistence, and incremental pagination.
- **Verification Results:**
  - **Backend:** `ruff check app tests` (`0`), `mypy app` (`0` issues / 160 files), isolated `pytest -q` (**84/84 passed**).
  - **Mobile:** `npm run typecheck` (`0`), `npm test` (**8/8 passed**).
  - **Web Build:** `tsc --noEmit` (`0`), `eslint .` (`0` errors, `1` minor ref-cleanup warning), `next build` (`/` `120 kB`, First Load JS `223 kB`).
  - **Playwright E2E (`--workers=1`):** **4/4 passed** (`bulk-trash.spec.ts`, `smoke.spec.ts`, `copilot-responsive.spec.ts` covering all 11 viewports `1920×1080`, `1440×900`, `1366×768`, `1280×800`, `1024×768`, `768×1024`, `430×932`, `390×844`, `360×800`, `320×568`, `844×390`, zoom `80%/100%/125%/150%`, dark theme, Escape focus return, rapid toggles, draft persistence, module context updates, and offline banner).
  - **Visual QA (Browser Subagent):** Verified Light & Dark themes across `1440×900`, `768×1024`, `390×844`, and `320×568` (closed & open) with zero clipping, zero horizontal overflow, and `12px` clearance above the mobile bottom bar.


## Production-Grade AI Chat Messaging Architecture (Web + Android + Backend + Supabase)
- **Root Causes Fixed:**
  1. **5–6s delay before user message appeared:** Previously there was zero optimistic UI in Web/Android; the UI cleared the composer and waited for `run_orchestrated_turn()` (2 sequential non-streaming LLM calls) + a `getConversation()` refetch before displaying the user's message.
  2. **Assistant appearing before user message:** `ai-assistant-panel.tsx` appended only the assistant reply on SSE `event: message` while the user message waited for a post-stream refetch, and `ai_messages` lacked a monotonic `sequence_number` and `parent_message_id`.
  3. **No real token streaming:** `OpenAIAdapter` and `GeminiAdapter` only implemented non-streaming `complete()`.
  4. **Stop Generation didn't cancel backend work:** No cancellation registry, cancel endpoint, or disconnect task cancellation existed.
  5. **No idempotency or rapid-send queue:** No `client_message_id` / `request_id` deduplication; rapid consecutive sends were dropped or aborted earlier requests.
- **Database & Migrations:**
  - Updated `backend/app/domains/agents/models.py` (`AIMessage`: `sequence_number`, `client_message_id`, `request_id`, `parent_message_id`, `status`; `AIAgentExecution`: `request_id`, `user_message_id`, `assistant_message_id`, `cancelled_at`).
  - Added Alembic `0012_chat_messaging_architecture.py` and Supabase `20261227000006_chat_messaging_architecture.sql` (backfills monotonic `sequence_number`, adds partial unique index `uq_ai_messages_conv_client_id`). Applied live to Supabase `wycwovcfinqcrysubvuj` (`{"success":true}`).
- **Backend (`backend/app/domains/`):**
  - Added true SSE token streaming (`stream_complete` / `stream_complete_with_gateway`) in `ai_gateway/adapters.py` and `ai_gateway/service.py` for OpenAI and Gemini with cancellation checks and usage logging.
  - Created `agents/cancellation.py` (`GenerationCancellationRegistry`).
  - Upgraded `agents/orchestrator.py` to Phase A (`accept_user_message` immediate persistence + idempotency + monotonic `sequence_number` under per-conversation lock), Phase B (sequential per-conversation turn lock, `user_message_ack` → `assistant_message_start` → `stage` → `delta` streaming with `rAF`/throttle persistence), and Phase C (completion/failure/cancellation persistence + late-event safety).
  - Updated `agents/router.py` with `POST /messages/accept`, `GET /generations/{execution_id}`, `POST /generations/{execution_id}/cancel`, `X-Accel-Buffering: no` SSE headers, and client-disconnect cancellation.
- **Web (`web/`):**
  - Added `src/lib/chat-store-core.ts` (pure framework-free state transitions & deterministic sorting) and `src/lib/chat-store.ts` (`useConversationChat` hook with single authoritative array, sequential send queue, 200ms duplicate guard, `rAF`-batched delta flushing, Stop Generation, Retry with same idempotency keys, and reload recovery).
  - Refactored both `src/components/global-ai-assistant.tsx` and `src/components/ai-assistant-panel.tsx` onto `useConversationChat` with explicit message lifecycle states (`queued`, `sending`, `sent`, `retrying`, `thinking`, `streaming`, `completed`, `failed`, `cancelled`).
- **Android (`mobile/`):**
  - Extended `src/lib/copilot-helpers.ts` with `MobileChatMessage`, `sortMobileMessages`, `createOptimisticMobileTurn`, `reconcileMobileMessages`.
  - Extended `src/lib/api-client.ts` with `acceptAgentMessage`, `getGenerationStatus`, `cancelGeneration`, and idempotency keys on `sendAgentMessage`.
  - Upgraded `src/components/GlobalAICopilot.tsx` with synchronous optimistic rendering, sequential send queue, Phase A fast ack, Stop Generation, Retry, and recovery.
- **Verification Results:**
  - **Backend:** `ruff check app tests` (`0`), `mypy app` (`0` issues / 161 files), isolated `pytest -q` (**88/88 passed** including `test_chat_messaging_architecture.py`).
  - **Mobile:** `npm run typecheck` (`0`), `npm test` (**9/9 passed**).
  - **Web:** `node --test tests/*.test.mjs` (**5/5 passed**), `tsc --noEmit` (`0`), `eslint .` (`0` errors, `2` minor unused-var warnings), `next build` (`/` `123 kB`, First Load JS `226 kB`).
  - **Playwright E2E (`--workers=1`):** **6/6 passed** (`bulk-trash`, `chat-messaging`, `copilot-responsive`, `smoke`).
  - **Measured Latency:** Before: ~5,000–6,000ms (blocked on 2 sequential non-streaming LLM calls + history refetch). After: synchronous optimistic state update inside React (`< 16ms`); measured end-to-end Playwright CDP `Enter` → rendered DOM assertion was **191.5ms** even against an intentionally **1,500ms** delayed backend SSE stream.


## Intelligent AI Relevance Guardrails, ChatGPT/Claude Markdown Rendering & Complete Account Data Purge
- **Part A — Intelligent AI Relevance & Scope Guardrails:**
  - Created `backend/app/domains/agents/relevance.py` (`RELEVANCE_PROMPT_VERSION = "2026-12-27.v1"`): provider-independent structured LLM evaluation (`evaluate_relevance` tool) via the user's configured BYOK OpenAI or Gemini key, bounded 4-turn conversation context + active UI module, zero hardcoded keyword/regex rules, bounded 1 retry on malformed output, safe conservative fallback on timeout/outage, and prompt-injection defense (`<untrusted_user_message>` wrapping + authoritative system policies).
  - Wired into `backend/app/domains/agents/orchestrator.py` (with `evaluate_relevance` checkpoint and direct redirect/refusal/clarification handling without exposing internal scores/reasoning).
  - Verified with `backend/tests/test_ai_relevance.py` (**4/4 passed** across OpenAI & Gemini fixtures: greeting, finance education, contextual follow-up, app assistance, out-of-scope redirect, prompt injection refusal, malformed-output retry + safe fallback, timeout fallback, and orchestrator end-to-end redirect).
- **Part B — ChatGPT/Claude-Quality Markdown Message Rendering (Web + Android):**
  - Web: installed `react-markdown`, `remark-gfm`, `rehype-sanitize`, `rehype-highlight`, `highlight.js`. Created `src/lib/markdown-utils.ts` (`stabilizeStreamingMarkdown`, strict `sanitizeUrl`) and `src/components/ui/markdown-message.tsx` (no `rehype-raw`, `MarkdownErrorBoundary`, language-labeled fenced code blocks with Copy button, responsive scrollable GFM tables, nested lists, blockquotes, light/dark `.hljs-*` tokens in `globals.css`). Added Copy & Regenerate controls in `global-ai-assistant.tsx` and `ai-assistant-panel.tsx`.
  - Android: installed `marked` and created `src/components/MarkdownMessage.tsx` wired into `src/components/GlobalAICopilot.tsx` for formatted headings, bold/italic/strikethrough, inline code, lists, blockquotes, code blocks, and scrollable tables.
  - Verified: `web/tests/markdown-utils.test.mjs` + `chat-store.test.mjs` (**7/7 passed**), `eslint` (`0` errors, `0` warnings), `next build` (`/` `223 kB`, First Load JS `326 kB`), `mobile` `typecheck` (`0`) + tests (**9/9 passed**), Playwright Markdown/XSS E2E passed.
- **Part C — Complete Account Data Purge (DB + Supabase + Backend + Web + Android):**
  - Added `User.purge_status`, `AccountPurgeJob`, `AccountPurgeTombstone` (`backend/app/domains/purge/models.py`), Alembic `0013_account_purge_system.py`, and Supabase `20261227000007_account_purge_system.sql` — applied live to `wycwovcfinqcrysubvuj` (`{"success":true}`) with strict `ENABLE` + `FORCE ROW LEVEL SECURITY`.
  - Added `cancellation_registry.cancel_all_for_user()`, `delete_private_documents()`, and `ACCOUNT_PURGED` enforcement in `auth/dependencies.py`, `sync/service.py` (`410`), and `api/v1/cron.py`.
  - Implemented `backend/app/domains/purge/` (`GET /preview`, `POST /`, `GET /{job_id}`, `POST /{job_id}/resume`) using dialect-safe typed SQLAlchemy deletes in strict FK order (clearing self-FKs on `ledger_journal_entries`, `transactions`, and `ai_messages`; deleting `ledger_postings` & `ledger_journal_entries` before `transactions`, and `user_preferences` / `document_extracted_items` before `financial_accounts` / `transactions`) across all **40 user-owned tables**, followed by orphan-count verification before removing the `users` row.
  - Built multi-step **Data & Privacy → Delete All Account Data** confirmation UI on Web (`account-purge-modal.tsx`, `settings-view.tsx`, cross-tab `storage` purge broadcast in `finance-workspace.tsx`) and Android (`mobile/src/App.tsx`).
  - Verified: `backend/tests/test_account_purge.py` passed (`preview`, `422` wrong phrase, `401` wrong password, complete populated purge, **0 orphaned rows across all 40 tables**, `401` post-purge token rejection, User B 100% intact). Backend full suite: `ruff` (`0`), `mypy` (`0` issues / 167 files), `pytest -q` (**93/93 passed** in 16.95s).
