# Testing & Troubleshooting Guide

## 1. Running All Checks Locally

### Backend (FastAPI + SQLAlchemy + Alembic)
```powershell
cd backend
.\.venv\Scripts\ruff.exe check app tests
.\.venv\Scripts\mypy.exe app
.\.venv\Scripts\pytest.exe -v
```
Tests run against an isolated in-memory async SQLite database with `PRAGMA foreign_keys=ON`, and `test_migrations.py` runs full Alembic `upgrade head` and `downgrade base` across migrations `0001` through `0008`.

### Web (Next.js 15 + TypeScript Strict)
```powershell
cd web
npx tsc --noEmit
npm run lint
npm run build
```

### Android / Mobile (React Native / Expo + SQLite)
```powershell
cd mobile
npx tsc --noEmit
```

## 2. Common Issues & Fixes

| Symptom | Cause | Resolution |
|---|---|---|
| `503 degraded` on `/ready` | `DATABASE_URL` or `REDIS_URL` missing/unreachable | Verify `.env` or Render env vars; confirm Neon SSL (`?sslmode=require`) and Upstash TLS (`rediss://`). |
| Startup fails with `JWT_SECRET_KEY` / `KMS_MASTER_KEY_B64` error | Running `APP_ENV=production` with default/missing secrets | Generate a 48-byte `JWT_SECRET_KEY` and 32-byte base64 `KMS_MASTER_KEY_B64`. |
| `429 RATE_LIMIT_EXCEEDED` | Exceeded 20 req/min on `/api/v1/auth/*` or 120 req/min on API | Respect `Retry-After` header or tune `RATE_LIMIT_PER_MINUTE`. |
| Cold start delay (~30–50s) on Render Free | Free-tier PaaS spins down after 15 min idle | Expected on $0/month Render Free; switch to Oracle Cloud Always Free VM for always-on hosting. |
| AI Assistant returns `CREDENTIAL_NOT_FOUND` | No BYOK API key stored for selected provider | Open **AI & BYOK** tab and save/verify an OpenAI or Google Gemini API key. |
| Document upload returns `MALWARE_DETECTED` | File matched EICAR or executable binary header | Upload a genuine CSV, XLSX, PDF, JPEG, or PNG financial document. |
