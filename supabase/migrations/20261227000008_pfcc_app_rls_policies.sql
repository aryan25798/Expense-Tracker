-- Grant backend server role (pfcc_app) RLS access to purge, bulk job, and trash tables.
-- Keeps strict RLS enabled and enforced for anon/authenticated PostgREST roles while
-- allowing the authenticated FastAPI backend role (pfcc_app) to manage user-scoped rows.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pfcc_app') THEN
    GRANT ALL ON public.account_purge_jobs TO pfcc_app;
    GRANT ALL ON public.account_purge_tombstones TO pfcc_app;
    GRANT ALL ON public.bulk_operation_jobs TO pfcc_app;
    GRANT ALL ON public.trash_items TO pfcc_app;

    DROP POLICY IF EXISTS pfcc_app_server_access ON public.account_purge_jobs;
    CREATE POLICY pfcc_app_server_access ON public.account_purge_jobs
      FOR ALL TO pfcc_app USING (true) WITH CHECK (true);

    DROP POLICY IF EXISTS pfcc_app_server_access ON public.account_purge_tombstones;
    CREATE POLICY pfcc_app_server_access ON public.account_purge_tombstones
      FOR ALL TO pfcc_app USING (true) WITH CHECK (true);

    DROP POLICY IF EXISTS pfcc_app_server_access ON public.bulk_operation_jobs;
    CREATE POLICY pfcc_app_server_access ON public.bulk_operation_jobs
      FOR ALL TO pfcc_app USING (true) WITH CHECK (true);

    DROP POLICY IF EXISTS pfcc_app_server_access ON public.trash_items;
    CREATE POLICY pfcc_app_server_access ON public.trash_items
      FOR ALL TO pfcc_app USING (true) WITH CHECK (true);
  END IF;
END
$$;
