-- ============================================================================
-- Migration: 20261202000000_tenant_resend_gateway_key.sql
-- Purpose:
--   Add per-tenant AES-256-GCM encrypted Resend Email API key columns to
--   public.tenant_gateway_secrets so each church can activate Resend directly
--   from System Settings -> SMS, Email & Payment Gateways.
-- ============================================================================

begin;

do $$
begin
  if to_regclass('public.tenant_gateway_secrets') is not null then
    alter table public.tenant_gateway_secrets
      add column if not exists resend_api_key_enc text,
      add column if not exists resend_api_key_masked text;
  end if;
end
$$;

commit;

notify pgrst, 'reload schema';
