-- ============================================================================
-- Migration: 20261231000003_platform_alert_recipients.sql
-- Purpose: Store Creator-configured Email & SMS alert recipient targets for
--          real-time church/organisation signup and onboarding notifications.
-- ============================================================================

alter table public.platform_gateway_secrets
  add column if not exists alert_email text,
  add column if not exists alert_phone text;

notify pgrst, 'reload schema';
