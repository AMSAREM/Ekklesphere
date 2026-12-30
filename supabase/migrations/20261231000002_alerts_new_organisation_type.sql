-- ============================================================================
-- Migration: 20261231000002_alerts_new_organisation_type.sql
-- Purpose: Allow 'new_organisation' alert_type in public.alerts so Platform
--          Creators receive alerts whenever a church or organisation signs up
--          or is onboarded.
-- ============================================================================

do $$
declare
  v_con record;
begin
  -- Drop any existing check constraint(s) on public.alerts.alert_type
  for v_con in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'alerts'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%alert_type%'
  loop
    execute format('alter table public.alerts drop constraint %I', v_con.conname);
  end loop;

  alter table public.alerts
    add constraint alerts_alert_type_check check (
      alert_type in (
        'expiring_license',
        'limit_exceeded',
        'usage_drop',
        'high_spoofing_rate',
        'geofence_not_configured',
        'comms_not_configured',
        'new_organisation'
      )
    );
end $$;
