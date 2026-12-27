-- ============================================================================
-- Migration: 20261225000000_platform_gateway_secrets.sql
-- Purpose:
--   Dedicated platform-wide encrypted secret store for the Creator Console's
--   Arkesel SMS & Resend Email API keys used for Landing Leads outreach,
--   test sends, and platform fallback delivery.
-- Security:
--   Strict RLS enabled; direct anon/authenticated access revoked so only the
--   backend server (service_role) or verified platform creator policy applies.
-- ============================================================================

begin;

create table if not exists public.platform_gateway_secrets (
  id text primary key default 'default' check (id = 'default'),
  arkesel_api_key_enc text,
  arkesel_api_key_masked text,
  arkesel_sender_id text,
  resend_api_key_enc text,
  resend_api_key_masked text,
  resend_from_email text,
  resend_from_name text,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table public.platform_gateway_secrets enable row level security;

revoke all on table public.platform_gateway_secrets from public, anon, authenticated;
grant select, insert, update, delete on table public.platform_gateway_secrets to service_role;

drop policy if exists "platform_gateway_secrets_creator_all" on public.platform_gateway_secrets;
create policy "platform_gateway_secrets_creator_all"
  on public.platform_gateway_secrets
  for all
  to authenticated
  using (public.is_platform_creator())
  with check (public.is_platform_creator());

commit;

notify pgrst, 'reload schema';
