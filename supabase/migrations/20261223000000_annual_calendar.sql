-- ============================================================================
-- Proposed Supabase Migration: Annual Calendar of Activities
-- File: supabase/migrations/20261223000000_annual_calendar.sql
--
-- Multi-tenant yearly calendar activities and year theme settings scoped
-- strictly by organization_id with Row Level Security (RLS).
-- ============================================================================

create table if not exists public.annual_calendar_activities (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 180),
  description text,
  category text not null default 'ministry_program',
  group_id text,
  group_name text,
  start_date text not null,
  end_date text,
  all_day boolean not null default false,
  start_time text,
  end_time text,
  venue text,
  lead_person text,
  visibility text not null default 'members' check (visibility in ('public', 'members', 'leaders')),
  status text not null default 'planned' check (status in ('planned', 'confirmed', 'cancelled')),
  recurrence jsonb not null default '{"frequency":"none"}'::jsonb,
  linked_service_id text,
  linked_outline_id text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_annual_calendar_org_start
  on public.annual_calendar_activities (organization_id, start_date asc);

alter table public.annual_calendar_activities enable row level security;

revoke all on table public.annual_calendar_activities from public, anon;
grant select, insert, update, delete on table public.annual_calendar_activities to authenticated;
grant all on table public.annual_calendar_activities to service_role;

drop policy if exists "Org members can read annual calendar activities" on public.annual_calendar_activities;
create policy "Org members can read annual calendar activities"
  on public.annual_calendar_activities
  for select
  to authenticated
  using (
    public.is_platform_creator()
    or public.has_organization_access(organization_id)
  );

drop policy if exists "Org stewards can create annual calendar activities" on public.annual_calendar_activities;
create policy "Org stewards can create annual calendar activities"
  on public.annual_calendar_activities
  for insert
  to authenticated
  with check (
    public.is_platform_creator()
    or public.has_organization_any_role(organization_id, array['admin', 'pastor', 'owner', 'super_admin'])
  );

drop policy if exists "Org stewards can update annual calendar activities" on public.annual_calendar_activities;
create policy "Org stewards can update annual calendar activities"
  on public.annual_calendar_activities
  for update
  to authenticated
  using (
    public.is_platform_creator()
    or public.has_organization_any_role(organization_id, array['admin', 'pastor', 'owner', 'super_admin'])
  )
  with check (
    public.is_platform_creator()
    or public.has_organization_any_role(organization_id, array['admin', 'pastor', 'owner', 'super_admin'])
  );

drop policy if exists "Org stewards can delete annual calendar activities" on public.annual_calendar_activities;
create policy "Org stewards can delete annual calendar activities"
  on public.annual_calendar_activities
  for delete
  to authenticated
  using (
    public.is_platform_creator()
    or public.has_organization_any_role(organization_id, array['admin', 'pastor', 'owner', 'super_admin'])
  );

create table if not exists public.annual_calendar_year_settings (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  year integer not null check (year between 2000 and 2100),
  theme_title text not null default '',
  scripture_verse text,
  pastoral_note text,
  updated_at timestamptz not null default now(),
  primary key (organization_id, year)
);

alter table public.annual_calendar_year_settings enable row level security;

revoke all on table public.annual_calendar_year_settings from public, anon;
grant select, insert, update, delete on table public.annual_calendar_year_settings to authenticated;
grant all on table public.annual_calendar_year_settings to service_role;

drop policy if exists "Org members can read annual calendar year settings" on public.annual_calendar_year_settings;
create policy "Org members can read annual calendar year settings"
  on public.annual_calendar_year_settings
  for select
  to authenticated
  using (
    public.is_platform_creator()
    or public.has_organization_access(organization_id)
  );

drop policy if exists "Org stewards can upsert annual calendar year settings" on public.annual_calendar_year_settings;
create policy "Org stewards can upsert annual calendar year settings"
  on public.annual_calendar_year_settings
  for all
  to authenticated
  using (
    public.is_platform_creator()
    or public.has_organization_any_role(organization_id, array['admin', 'pastor', 'owner', 'super_admin'])
  )
  with check (
    public.is_platform_creator()
    or public.has_organization_any_role(organization_id, array['admin', 'pastor', 'owner', 'super_admin'])
  );

notify pgrst, 'reload schema';
