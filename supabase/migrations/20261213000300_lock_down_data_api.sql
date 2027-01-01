-- Forge never uses Supabase's auto-generated Data API (PostgREST) or GraphQL: all app data
-- lives in the private `forge` schema and is reached through /api/v1 on Cloudflare.
-- New hosted projects ship a SECURITY DEFINER helper in `public` that the Data API would
-- let anyone call. Close it, and keep anon/authenticated out of future `public` functions.
DO $lock$
BEGIN
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
  END IF;
END
$lock$;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
