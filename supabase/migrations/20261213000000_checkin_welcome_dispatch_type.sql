-- ============================================================================
-- Migration: 20261213000000_checkin_welcome_dispatch_type.sql
-- Purpose:
--   Allow 'checkin_welcome' dispatch_type in public.pastoral_care_dispatches
--   for automated member & visitor attendance welcome messages.
-- ============================================================================

do $$
declare
  c_name text;
begin
  if to_regclass('public.pastoral_care_dispatches') is not null then
    for c_name in
      select conname
      from pg_constraint
      where conrelid = 'public.pastoral_care_dispatches'::regclass
        and contype = 'c'
        and pg_get_constraintdef(oid) like '%dispatch_type%'
    loop
      execute format('alter table public.pastoral_care_dispatches drop constraint if exists %I', c_name);
    end loop;

    alter table public.pastoral_care_dispatches
      add constraint pastoral_care_dispatches_dispatch_type_check
      check (dispatch_type in ('absent_member_alert', 'leader_reminder', 'checkin_welcome'));
  end if;
end
$$;

notify pgrst, 'reload schema';
