-- ============================================================================
-- Scope account_credentials.phone_e164 uniqueness per organization (tenant)
-- Matches public.members_org_phone_idx so the same phone number:
--   - cannot be duplicated inside the same church (organization)
--   - can exist in different churches with separate login accounts
-- Platform creator accounts without an organization_id stay globally unique
-- on phone_e164.
-- ============================================================================

do $$
declare
  constraint_rec record;
  index_rec record;
begin
  -- Drop any single-column UNIQUE constraint on public.account_credentials(phone_e164)
  for constraint_rec in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'account_credentials'
      and c.contype = 'u'
      and array_length(c.conkey, 1) = 1
      and exists (
        select 1
        from pg_attribute a
        where a.attrelid = t.oid
          and a.attnum = c.conkey[1]
          and a.attname = 'phone_e164'
      )
  loop
    execute format('alter table public.account_credentials drop constraint if exists %I', constraint_rec.conname);
  end loop;

  -- Drop any standalone single-column UNIQUE index on public.account_credentials(phone_e164)
  for index_rec in
    select i.relname as index_name
    from pg_index ix
    join pg_class t on t.oid = ix.indrelid
    join pg_namespace n on n.oid = t.relnamespace
    join pg_class i on i.oid = ix.indexrelid
    where n.nspname = 'public'
      and t.relname = 'account_credentials'
      and ix.indisunique
      and not ix.indisprimary
      and ix.indnatts = 1
      and ix.indpred is null
      and exists (
        select 1
        from pg_attribute a
        where a.attrelid = t.oid
          and a.attnum = ix.indkey[0]
          and a.attname = 'phone_e164'
      )
  loop
    execute format('drop index if exists public.%I', index_rec.index_name);
  end loop;
end $$;

create unique index if not exists account_credentials_org_phone_uq
  on public.account_credentials (organization_id, phone_e164)
  where organization_id is not null and phone_e164 is not null;

create unique index if not exists account_credentials_creator_phone_uq
  on public.account_credentials (phone_e164)
  where organization_id is null and phone_e164 is not null;
