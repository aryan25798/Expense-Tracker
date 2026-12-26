# $0/Month Online Hosting Guide

This guide deploys **Personal Finance Command Center** online for **$0/month** using free-tier managed services (Option A), or on a single Always Free VM (Option B).

---

## Option A: Managed Free-Tier PaaS ($0/month)

### 1. PostgreSQL + Realtime Sync — Supabase Free Tier (Primary)
1. Create a free Supabase project (e.g. `personal-finance-dev` in `ap-south-1`).
2. Copy the **Transaction Pooler** (`:6543`) connection string from **Settings → Database**:
   `postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres?sslmode=require`
3. The backend automatically converts `postgresql://` to `postgresql+psycopg://` and disables server-side prepared statements (`prepare_threshold=None`) for Supavisor pooler compatibility.
4. Set Realtime env vars on the backend (zero-PII invalidation signals only — financial values are never broadcast):
   - `SUPABASE_URL=https://<project-ref>.supabase.co`
   - `SUPABASE_ANON_KEY=<anon-key>`
   - `SUPABASE_SERVICE_ROLE_KEY=<service-role-key>` *(optional server-only)*
   - `SUPABASE_REALTIME_ENABLED=true`
5. All `public.*` tables have Row Level Security (RLS) enabled with no permissive `anon`/`authenticated` policies so PostgREST cannot bypass FastAPI authorization.

> **Alternative:** **Neon Free Tier** (`https://neon.tech`) can also be used as a drop-in PostgreSQL replacement with `SUPABASE_REALTIME_ENABLED=false`.

### 2. Redis — Upstash Free Tier
1. Create a free account at `https://upstash.com` and create a Redis database.
2. Copy the TLS URL (`rediss://default:...@...upstash.io:6379`).
3. Set `REDIS_ENABLED=true` and `REDIS_URL=<your-upstash-url>`.

### 3. Object Storage — Cloudflare R2 Free Tier (Phase 6+)
1. Create a free Cloudflare R2 bucket named `pfcc-documents` (10 GB free, zero egress).
2. Generate an S3-compatible API token and set `S3_ENDPOINT_URL`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET_NAME`, `S3_REGION=auto`.

### 4. Backend (FastAPI Docker) — Render Free Tier
1. Push this repository to GitHub.
2. In Render (`https://render.com`), choose **New → Blueprint** and select the repo. Render reads `render.yaml`.
3. Fill in the prompted env vars (`DATABASE_URL`, `REDIS_URL`, `CORS_ORIGINS` set to your Vercel URL).
4. Once deployed, note your backend URL (e.g., `https://pfcc-api.onrender.com`).
5. Verify:
   - `GET https://pfcc-api.onrender.com/health` → `200 OK`
   - `GET https://pfcc-api.onrender.com/ready` → `200 OK` with live Postgres & Redis latency.

> **Free-tier note:** Render Free sleeps after 15 minutes of inactivity. The first request after sleep takes ~30–50 seconds. Core financial data remains safely persisted in Neon PostgreSQL.

### 5. Web Frontend (Next.js) — Vercel Hobby
1. Import the GitHub repo in Vercel (`https://vercel.com`).
2. Set **Root Directory** to `web`.
3. Set environment variable:
   `NEXT_PUBLIC_API_URL=https://pfcc-api.onrender.com`
4. Deploy. Open your Vercel URL and confirm the **System Status** card displays live backend, PostgreSQL, and Redis health.

---

## Option B: Self-Hosted Full Docker Stack (Oracle Cloud Always Free ARM VM)

If you want **zero cold starts** and **Temporal running continuously**:
1. Provision an Oracle Cloud Always Free Ampere A1 VM (Ubuntu, up to 4 OCPU / 24 GB RAM).
2. Install Docker & Docker Compose plugin.
3. Clone this repo, create `.env` from `.env.example` with strong random passwords (`POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET_KEY`).
4. Run:
   ```bash
   docker compose -f infra/docker-compose.prod.yml up -d --build
   ```
5. Put Caddy or Cloudflare Tunnel in front of `127.0.0.1:8000` for HTTPS.
6. Point Vercel's `NEXT_PUBLIC_API_URL` at your HTTPS API domain.
