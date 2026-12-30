-- ============================================================================
-- Migration: 20261231000001_harden_functions_and_rpc_privileges.sql
-- Purpose: Safe, app-verified SQL remediations from the Supabase Security
--          Advisor consolidated checklist.
--
-- Scope (ONLY safe, verified app-owned SQL changes):
--   1. Scope public-role RLS policies that call SECURITY DEFINER helpers to
--      `authenticated` so revoking `anon` execute never causes 42501 errors.
--   2. Pin explicit `search_path` (including `pg_temp`) on mutable or
--      pg_temp-missing app-owned functions.
--   3. Apply least-privilege EXECUTE grants by actual app usage:
--        - RLS / authenticated helpers: authenticated, service_role
--        - Triggers & server-only RPCs: service_role only
--
-- Intentionally NOT modified by this migration:
--   * 7 SMS tables (sms_bundles, sms_credit_ledger, sms_credit_pool,
--     sms_manual_allocations, sms_messages, sms_orders, sms_wallets):
--     RLS enabled with zero client policies is intentional (service_role only;
--     server enforces auth & RBAC in src/server/smsCreditsStore.ts).
--   * postgis, public.spatial_ref_sys, and 3 st_estimatedextent overloads:
--     Owned by supabase_admin. Do NOT run DROP EXTENSION postgis CASCADE.
--     Plan a supported PostGIS relocation out of `public` with Supabase support.
--   * citext extension in `public`:
--     Review live column dependencies before relocating via a supported move.
--   * Auth leaked-password protection:
--     Enable in Supabase Dashboard -> Authentication -> Settings (non-SQL).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Scope `public`-role RLS policies that invoke SECURITY DEFINER helpers to
--    `authenticated` (auth.uid() is NULL for `anon`, so these policies can
--    never grant access to anonymous callers anyway).
--    Public-read policies (e.g., landing_cms_public_read) are untouched.
-- ----------------------------------------------------------------------------
do $$
declare
  v_pol record;
begin
  for v_pol in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and roles = array['public']::name[]
      and (
        coalesce(qual, '') ~* '\m(is_platform_creator|has_organization_access|has_organization_any_role|has_canonical_organization_access|current_user_organization_ids|get_user_organization_role)\s*\('
        or coalesce(with_check, '') ~* '\m(is_platform_creator|has_organization_access|has_organization_any_role|has_canonical_organization_access|current_user_organization_ids|get_user_organization_role)\s*\('
      )
  loop
    execute format(
      'alter policy %I on %I.%I to authenticated',
      v_pol.policyname,
      v_pol.schemaname,
      v_pol.tablename
    );
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 2. Pin explicit immutable `search_path` (always ending with `pg_temp`) on
--    app-owned functions flagged by the Advisor or missing `pg_temp`.
-- ----------------------------------------------------------------------------
do $$
declare
  v_proc record;
begin
  -- Trigger helpers flagged as mutable search_path
  for v_proc in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('sync_events_timestamps', 'sms_ledger_immutable')
  loop
    execute format('alter function %s set search_path = public, pg_temp', v_proc.sig);
  end loop;

  -- Optional legacy/live-only helper flagged as mutable search_path
  for v_proc in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'has_canonical_organization_access'
  loop
    execute format(
      'alter function %s set search_path = public, auth, extensions, pg_temp',
      v_proc.sig
    );
  end loop;

  -- SECURITY DEFINER helpers/triggers previously missing trailing `pg_temp`
  for v_proc in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'current_user_organization_ids',
        'get_user_organization_role',
        'handle_new_organization',
        'is_platform_creator',
        'has_organization_access',
        'has_organization_any_role',
        'migrate_tenants_to_organizations'
      )
  loop
    execute format(
      'alter function %s set search_path = public, auth, extensions, pg_temp',
      v_proc.sig
    );
  end loop;

  for v_proc in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('import_members_batch')
  loop
    execute format('alter function %s set search_path = public, auth, pg_temp', v_proc.sig);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 3. Least-privilege EXECUTE grants for SECURITY DEFINER routines
--    (Matches actual application usage; avoids blanket revokes.)
-- ----------------------------------------------------------------------------
do $$
declare
  v_proc record;
begin
  -- A. Authenticated RLS helpers & pastor-checked batch import:
  --    revoke from PUBLIC and anon; keep authenticated + service_role.
  for v_proc in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'is_platform_creator',
        'has_organization_access',
        'has_organization_any_role',
        'has_canonical_organization_access',
        'current_user_organization_ids',
        'get_user_organization_role',
        'import_members_batch'
      )
  loop
    execute format('revoke all on function %s from public, anon', v_proc.sig);
    execute format('grant execute on function %s to authenticated, service_role', v_proc.sig);
  end loop;

  -- B. Trigger functions & server-only RPCs (invoked exclusively via
  --    service_role in src/server/platformStore.ts or DB triggers):
  --    revoke from PUBLIC, anon, and authenticated; keep service_role only.
  for v_proc in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'auto_issue_trial_license_for_org',
        'handle_new_organization',
        'sync_licenses_legacy_columns',
        'migrate_tenants_to_organizations',
        'rollup_usage_daily'
      )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', v_proc.sig);
    execute format('grant execute on function %s to service_role', v_proc.sig);
  end loop;
end $$;
