-- ============================================================================
-- Proposed Supabase Migration: Church Service & Program Outlines Studio
-- File: supabase/migrations/20261220000000_program_outlines.sql
--
-- Multi-tenant service/program outlines scoped strictly by organization_id
-- with Row Level Security (RLS) matching Ekklesphere's church isolation model.
-- ============================================================================

create table if not exists public.program_outlines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  service_id text,
  title text not null check (char_length(trim(title)) between 1 and 180),
  subtitle text,
  theme text,
  scripture_verse text,
  date text not null default '',
  start_time text not null default '09:00',
  end_time text,
  venue text,
  officiating_minister text,
  template_id text not null default 'royal_navy',
  format text not null default 'a4_portrait',
  font_style text not null default 'editorial_serif',
  items jsonb not null default '[]'::jsonb,
  announcements jsonb not null default '[]'::jsonb,
  giving_note text,
  footer_blessing text,
  contact_line text,
  display_options jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'ready', 'archived')),
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_program_outlines_org_updated
  on public.program_outlines (organization_id, updated_at desc);

alter table public.program_outlines enable row level security;

revoke all on table public.program_outlines from public, anon;
grant select, insert, update, delete on table public.program_outlines to authenticated;
grant all on table public.program_outlines to service_role;

drop policy if exists "Org members can read program outlines" on public.program_outlines;
create policy "Org members can read program outlines"
  on public.program_outlines
  for select
  to authenticated
  using (
    public.is_platform_creator()
    or public.has_organization_access(organization_id)
  );

drop policy if exists "Org stewards can create program outlines" on public.program_outlines;
create policy "Org stewards can create program outlines"
  on public.program_outlines
  for insert
  to authenticated
  with check (
    public.is_platform_creator()
    or public.has_organization_any_role(organization_id, array['admin', 'pastor', 'owner', 'super_admin'])
  );

drop policy if exists "Org stewards can update program outlines" on public.program_outlines;
create policy "Org stewards can update program outlines"
  on public.program_outlines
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

drop policy if exists "Org stewards can delete program outlines" on public.program_outlines;
create policy "Org stewards can delete program outlines"
  on public.program_outlines
  for delete
  to authenticated
  using (
    public.is_platform_creator()
    or public.has_organization_any_role(organization_id, array['admin', 'pastor', 'owner', 'super_admin'])
  );

notify pgrst, 'reload schema';
