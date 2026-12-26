# Security Threat Model — Personal Finance Command Center

## Assets to Protect
1. User financial records (accounts, transactions, ledger, loans, investments, tax documents).
2. Authentication sessions, JWT signing secrets, and MFA material.
3. User-provided AI API keys (OpenAI, Google Gemini — BYOK).
4. Uploaded financial documents (bank statements, Form 16, receipts).

## Primary Threats & Mitigations

| Threat | Boundary | Mitigation |
|---|---|---|
| Cross-user / tenant data leakage | API & Database | Authenticated `user_id` derived strictly from server context; mandatory `WHERE user_id = :auth_user_id` in all queries; no frontend-only filtering. |
| BYOK API key exposure | AI Gateway | Envelope encryption at rest using `KMS_MASTER_KEY_B64` / Cloud KMS; keys never returned in API responses, browser/mobile bundles, prompts, or logs. |
| Log secret leakage | Observability | Structured JSON logger automatically redacts `authorization`, `api_key`, `password`, `token`, `secret` fields. |
| Prompt injection via uploaded documents | Document Pipeline & Agents | Treat all PDF/CSV/XLSX/OCR content as untrusted data isolated from system instructions; structured output validation before review/import. |
| Unauthorized AI database writes | Agent & MCP | No unrestricted SQL tools. Every MCP/agent write uses typed schemas, explicit permission checks, idempotency keys, and goes through validated domain services. |
| Floating-point / balance manipulation | Financial Core | Fixed-precision `NUMERIC(19,4)` + `Decimal` (`ROUND_HALF_EVEN`); `float` rejected; balanced double-entry journal constraint; immutable audit logs. |
| Common web vulnerabilities (XSS, clickjacking, MIME sniffing) | HTTP Middleware | Security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`), strict CORS allowlist, Pydantic input validation. |
| SSRF / malicious uploads | Documents & External MCP | Strict allowlist of external MCP endpoints, file type/size validation, private object storage, malware scanning hook (Phase 6). |
