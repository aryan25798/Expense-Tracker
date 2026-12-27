-- Account data purge status, resumable purge jobs, and deletion tombstones with strict RLS

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS purge_status VARCHAR(24) NOT NULL DEFAULT 'active';

CREATE TABLE IF NOT EXISTS public.account_purge_jobs (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  email_hash VARCHAR(64) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'accepted',
  current_stage VARCHAR(64) NOT NULL DEFAULT 'accepted',
  stages_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  deleted_counts_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  retained_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  verification_passed BOOLEAN NOT NULL DEFAULT FALSE,
  error_message TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_purge_jobs_user_idem UNIQUE (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS ix_purge_jobs_user_created
  ON public.account_purge_jobs (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.account_purge_tombstones (
  user_id UUID PRIMARY KEY,
  email_hash VARCHAR(64) NOT NULL,
  purge_job_id UUID NOT NULL,
  purged_at TIMESTAMPTZ NOT NULL,
  reason VARCHAR(64) NOT NULL DEFAULT 'user_requested'
);

CREATE INDEX IF NOT EXISTS ix_account_purge_tombstones_email_hash
  ON public.account_purge_tombstones (email_hash);

ALTER TABLE public.account_purge_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_purge_jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.account_purge_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_purge_tombstones FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_purge_jobs_owner_select ON public.account_purge_jobs;
CREATE POLICY account_purge_jobs_owner_select
  ON public.account_purge_jobs
  FOR SELECT
  USING (user_id = auth.uid());
