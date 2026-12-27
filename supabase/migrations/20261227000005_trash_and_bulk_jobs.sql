-- Bulk operation jobs and central Trash vault with strict Row Level Security (RLS)

CREATE TABLE IF NOT EXISTS public.bulk_operation_jobs (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(128) NOT NULL,
  resource_type VARCHAR(48) NOT NULL,
  action VARCHAR(32) NOT NULL,
  selection_mode VARCHAR(24) NOT NULL DEFAULT 'ids',
  status VARCHAR(24) NOT NULL DEFAULT 'queued',
  total_count INTEGER NOT NULL DEFAULT 0,
  succeeded_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  item_results_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_bulk_jobs_user_idem UNIQUE (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS ix_bulk_jobs_user_created
  ON public.bulk_operation_jobs (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.trash_items (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  resource_type VARCHAR(48) NOT NULL,
  resource_id UUID NOT NULL,
  display_title VARCHAR(255) NOT NULL,
  display_subtitle VARCHAR(255),
  snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  parent_refs_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  deleted_by_user_id UUID NOT NULL,
  deleted_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  bulk_job_id UUID REFERENCES public.bulk_operation_jobs(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_trash_items_user_type_deleted
  ON public.trash_items (user_id, resource_type, deleted_at DESC);

CREATE INDEX IF NOT EXISTS ix_trash_items_user_expires
  ON public.trash_items (user_id, expires_at);

ALTER TABLE public.bulk_operation_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bulk_operation_jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.trash_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trash_items FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bulk_operation_jobs_owner_all ON public.bulk_operation_jobs;
CREATE POLICY bulk_operation_jobs_owner_all
  ON public.bulk_operation_jobs
  FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS trash_items_owner_all ON public.trash_items;
CREATE POLICY trash_items_owner_all
  ON public.trash_items
  FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
