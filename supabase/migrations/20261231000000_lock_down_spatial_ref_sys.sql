-- ============================================================================
-- Migration: 20261231000000_lock_down_spatial_ref_sys.sql
-- Addresses Supabase Security Advisor:
--   rls_disabled_in_public (0013_rls_disabled_in_public)
--   Table: public.spatial_ref_sys
--
-- Why this appears:
--   PostGIS was originally created with `create extension postgis;` (defaulting
--   to `public`) rather than `with schema extensions`. On hosted Supabase,
--   `public.spatial_ref_sys` is owned by `supabase_admin`, so the SQL Editor
--   `postgres` role receives `42501: must be owner of table spatial_ref_sys`
--   when attempting `ALTER TABLE`. PostGIS also does not support `SET SCHEMA`.
--
-- Safety:
--   - Does NOT run `DROP EXTENSION postgis CASCADE` (which would destroy
--     production `geography(Point, 4326)` columns in sites/organizations).
--   - Separates RLS enablement and privilege revokes into independent guarded
--     blocks so API-role restrictions still run even when ownership blocks RLS.
--   - Zero client code queries `public.spatial_ref_sys` directly.
-- ============================================================================

do $$
begin
  if to_regclass('public.spatial_ref_sys') is null then
    raise notice 'public.spatial_ref_sys does not exist (PostGIS is already outside public).';
    return;
  end if;

  -- 1. Try enabling RLS directly (succeeds if executed by extension owner / superuser)
  begin
    execute 'alter table public.spatial_ref_sys enable row level security';
    execute 'drop policy if exists "allow_read_spatial_ref_sys" on public.spatial_ref_sys';
    raise notice 'Enabled RLS on public.spatial_ref_sys and removed public read policy.';
  exception
    when insufficient_privilege then
      raise notice 'Could not enable RLS on public.spatial_ref_sys (owned by extension owner, e.g. supabase_admin).';
  end;

  -- 2. Separately revoke PostgREST API role access so anon/authenticated cannot query or mutate it
  begin
    execute 'revoke all on table public.spatial_ref_sys from public, anon, authenticated';
    raise notice 'Revoked all privileges on public.spatial_ref_sys from public, anon, authenticated.';
  exception
    when insufficient_privilege then
      begin
        execute 'revoke insert, update, delete, truncate on table public.spatial_ref_sys from anon, authenticated';
        raise notice 'Revoked write privileges on public.spatial_ref_sys from anon, authenticated.';
      exception
        when insufficient_privilege then
          raise notice 'Could not revoke privileges on public.spatial_ref_sys (owned by extension owner).';
      end;
  end;
end $$;
