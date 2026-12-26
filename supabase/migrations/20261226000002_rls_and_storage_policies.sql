-- ============================================================================
-- PFCC Security Migration: Deny-All RLS Lockdown & Private Storage Bucket
-- ============================================================================
-- FastAPI connects via the privileged server-side PostgreSQL role and enforces
-- authenticated JWT + user_id tenant isolation on every query.
-- Direct PostgREST access via `anon` or `authenticated` keys is denied.

DO $$
DECLARE
    tbl RECORD;
BEGIN
    FOR tbl IN
        SELECT tablename
        FROM pg_tables
        WHERE schemaname = 'public'
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl.tablename);
    END LOOP;
END
$$;

-- Private bucket for financial documents (statements, receipts, tax proofs)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'pfcc-documents',
    'pfcc-documents',
    false,
    15728640,
    ARRAY[
        'application/pdf',
        'text/csv',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'image/jpeg',
        'image/png'
    ]
)
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Restrict storage.objects for pfcc-documents:
-- `anon` has zero access; if Supabase Auth is ever adopted, `authenticated`
-- users may only touch objects prefixed with `users/<auth.uid()>/`.
DROP POLICY IF EXISTS pfcc_docs_select_own ON storage.objects;
DROP POLICY IF EXISTS pfcc_docs_insert_own ON storage.objects;
DROP POLICY IF EXISTS pfcc_docs_update_own ON storage.objects;
DROP POLICY IF EXISTS pfcc_docs_delete_own ON storage.objects;

CREATE POLICY pfcc_docs_select_own
    ON storage.objects FOR SELECT
    TO authenticated
    USING (
        bucket_id = 'pfcc-documents'
        AND (storage.foldername(name))[1] = 'users'
        AND (storage.foldername(name))[2] = auth.uid()::text
    );

CREATE POLICY pfcc_docs_insert_own
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'pfcc-documents'
        AND (storage.foldername(name))[1] = 'users'
        AND (storage.foldername(name))[2] = auth.uid()::text
    );

CREATE POLICY pfcc_docs_update_own
    ON storage.objects FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'pfcc-documents'
        AND (storage.foldername(name))[1] = 'users'
        AND (storage.foldername(name))[2] = auth.uid()::text
    )
    WITH CHECK (
        bucket_id = 'pfcc-documents'
        AND (storage.foldername(name))[1] = 'users'
        AND (storage.foldername(name))[2] = auth.uid()::text
    );

CREATE POLICY pfcc_docs_delete_own
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'pfcc-documents'
        AND (storage.foldername(name))[1] = 'users'
        AND (storage.foldername(name))[2] = auth.uid()::text
    );
