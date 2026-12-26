# ADR-002: $0/Month Free-Tier Cloud Hosting Architecture

- **Status**: Accepted
- **Date**: 2026-12-26

## Context

The project requires a production-grade architecture (FastAPI, PostgreSQL, Redis, Temporal, Next.js, React Native, Docker) that can be hosted **online completely free ($0/month)** without silently replacing any core component.

## Options Evaluated

### Option A: Managed Free-Tier PaaS (Recommended Starting Path)
| Component | Free Provider | Key Limits / Trade-offs |
|---|---|---|
| Web (Next.js) | **Vercel Hobby** | Non-commercial/personal use, generous bandwidth, global edge CDN |
| Backend (FastAPI Docker) | **Render Free** (or Koyeb Free) | 512 MB RAM; spins down after 15 min idle (~30–50s cold start on first request) |
| PostgreSQL | **Neon Free** (or Supabase Free) | Serverless Postgres with SSL; generous dev/personal storage |
| Redis | **Upstash Free** | Serverless Redis with TLS (`rediss://`); daily/monthly command caps |
| Object Storage | **Cloudflare R2 Free** | 10 GB storage, S3-compatible, zero egress fees |
| Temporal | **Disabled (`TEMPORAL_ENABLED=false`)** initially | Falls back to PostgreSQL durable outbox table for Phase 0–6 jobs |

- **Pros**: Zero server maintenance, automatic HTTPS, Git-push deployments, zero credit-card surprise risk on services that cap instead of overage-bill.
- **Cons**: Cold starts on free FastAPI PaaS; Temporal server does not fit inside a 512 MB free web dyno.

### Option B: Self-Hosted Free VM (Full Stack Including Temporal)
| Component | Free Provider | Key Limits / Trade-offs |
|---|---|---|
| API + Postgres + Redis + Temporal | **Oracle Cloud Always Free ARM VM** (up to 4 OCPU / 24 GB RAM) | Requires credit card for identity check; ARM capacity availability varies by region; self-managed OS/backup updates |
| Web (Next.js) | **Vercel Hobby** | Fast global delivery |

- **Pros**: Zero cold starts; runs the complete `infra/docker-compose.prod.yml` including Temporal and Redis locally on the VM.
- **Cons**: Higher ops responsibility (SSH hardening, TLS via Caddy, automated `pg_dump` backups to Cloudflare R2).

## Decision

Support **both** paths natively via environment configuration:
- Ship `render.yaml` and SSL/TLS-ready `DATABASE_URL` / `REDIS_URL` normalization for **Option A** as the fastest $0/month online deployment.
- Ship `infra/docker-compose.prod.yml` for **Option B** when always-on Temporal workflows are needed without paying for Temporal Cloud.
