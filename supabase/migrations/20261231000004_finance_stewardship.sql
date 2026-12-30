-- Additive migration for Ekklesphere Church Finance & Stewardship Module
-- All tables are strictly org-scoped via organization_id and enforce RLS.
-- Monetary amounts are stored as integer minor units (bigint) with explicit FX rates.

-- 1. Extend existing donations table (unified Income Ledger for Paystack + manual entries)
alter table if exists public.donations
  add column if not exists currency text not null default 'GHS',
  add column if not exists fx_rate_to_base numeric(18, 6) not null default 1.000000,
  add column if not exists base_amount_minor bigint,
  add column if not exists receipt_number text,
  add column if not exists service_id text,
  add column if not exists account_id uuid,
  add column if not exists source text not null default 'manual',
  add column if not exists notes text,
  add column if not exists recorded_by text,
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by text,
  add column if not exists void_reason text,
  add column if not exists reconciliation_line_id uuid;

create unique index if not exists idx_donations_org_receipt_unique
  on public.donations (organization_id, receipt_number)
  where receipt_number is not null;

create index if not exists idx_donations_org_paid_at
  on public.donations (organization_id, paid_at desc);

-- Backfill base_amount_minor safely where missing
update public.donations
set base_amount_minor = amount_minor
where base_amount_minor is null and amount_minor is not null;

-- 2. Finance Settings (per organisation)
create table if not exists public.finance_settings (
  organization_id uuid primary key,
  base_currency text not null default 'GHS',
  auto_approve_below_minor bigint not null default 0 check (auto_approve_below_minor >= 0),
  require_dual_approval boolean not null default true,
  receipt_prefix text not null default 'RCP',
  voucher_prefix text not null default 'VCH',
  fiscal_year_start_month integer not null default 1 check (fiscal_year_start_month between 1 and 12),
  next_receipt_seq integer not null default 1,
  next_voucher_seq integer not null default 1,
  updated_by text,
  updated_at timestamptz not null default now()
);

-- 3. Funds
create table if not exists public.finance_funds (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  name text not null,
  code text not null,
  description text,
  target_amount_minor bigint check (target_amount_minor is null or target_amount_minor >= 0),
  currency text not null default 'GHS',
  is_restricted boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code)
);

-- 4. Cash, Bank & MoMo Accounts
create table if not exists public.finance_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  name text not null,
  account_type text not null check (account_type in ('cash', 'bank', 'momo', 'card_settlement')),
  currency text not null default 'GHS',
  provider text,
  masked_number text,
  opening_balance_minor bigint not null default 0,
  active boolean not null default true,
  last_reconciled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. Manual Exchange Rates (relative to church base currency)
create table if not exists public.finance_fx_rates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  from_currency text not null,
  to_currency text not null,
  rate numeric(18, 6) not null check (rate > 0),
  effective_date date not null default current_date,
  updated_by text,
  created_at timestamptz not null default now(),
  unique (organization_id, from_currency, to_currency, effective_date)
);

-- 6. Expense Vouchers & Approvals
create table if not exists public.finance_expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  voucher_number text not null,
  payee_name text not null,
  category text not null,
  fund_id uuid references public.finance_funds(id) on delete set null,
  account_id uuid references public.finance_accounts(id) on delete set null,
  currency text not null default 'GHS',
  amount_minor bigint not null check (amount_minor > 0),
  fx_rate_to_base numeric(18, 6) not null default 1.000000 check (fx_rate_to_base > 0),
  base_amount_minor bigint not null check (base_amount_minor > 0),
  description text not null,
  receipt_reference text,
  payment_method text not null default 'bank' check (payment_method in ('cash', 'momo', 'bank', 'card', 'cheque')),
  status text not null default 'draft' check (status in ('draft', 'pending_approval', 'approved', 'rejected', 'paid', 'voided')),
  expense_date date not null default current_date,
  requested_by text not null,
  requested_by_name text,
  submitted_at timestamptz,
  approved_by text,
  approved_by_name text,
  approved_at timestamptz,
  rejection_reason text,
  paid_at timestamptz,
  paid_by text,
  payment_reference text,
  voided_at timestamptz,
  voided_by text,
  void_reason text,
  reconciliation_line_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, voucher_number)
);

create index if not exists idx_finance_expenses_org_status
  on public.finance_expenses (organization_id, status, expense_date desc);

-- 7. Pledges & Harvest Campaigns
create table if not exists public.finance_pledges (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  member_id text,
  member_name text not null,
  fund_id uuid references public.finance_funds(id) on delete set null,
  fund_name text not null,
  campaign_name text not null,
  currency text not null default 'GHS',
  target_amount_minor bigint not null check (target_amount_minor > 0),
  fx_rate_to_base numeric(18, 6) not null default 1.000000 check (fx_rate_to_base > 0),
  base_target_minor bigint not null check (base_target_minor > 0),
  frequency text not null default 'one_time' check (frequency in ('one_time', 'monthly', 'quarterly', 'annual')),
  due_date date,
  status text not null default 'active' check (status in ('active', 'fulfilled', 'cancelled')),
  notes text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.finance_pledge_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  pledge_id uuid not null references public.finance_pledges(id) on delete cascade,
  donation_id text not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null default 'GHS',
  fx_rate_to_base numeric(18, 6) not null default 1.000000 check (fx_rate_to_base > 0),
  base_amount_minor bigint not null check (base_amount_minor > 0),
  paid_at date not null default current_date,
  recorded_by text,
  created_at timestamptz not null default now()
);

-- 8. Budgets
create table if not exists public.finance_budgets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  fiscal_year integer not null check (fiscal_year between 2000 and 2100),
  period_type text not null default 'annual' check (period_type in ('annual', 'quarterly')),
  period_number integer not null default 0 check (period_number between 0 and 4),
  fund_id uuid references public.finance_funds(id) on delete set null,
  fund_name text,
  category text not null,
  currency text not null default 'GHS',
  allocated_amount_minor bigint not null check (allocated_amount_minor >= 0),
  notes text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 9. Bank & MoMo Reconciliations
create table if not exists public.finance_reconciliations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  account_id uuid not null references public.finance_accounts(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  currency text not null default 'GHS',
  statement_opening_minor bigint not null default 0,
  statement_closing_minor bigint not null default 0,
  status text not null default 'in_progress' check (status in ('in_progress', 'reconciled')),
  reconciled_at timestamptz,
  reconciled_by text,
  notes text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.finance_reconciliation_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  reconciliation_id uuid not null references public.finance_reconciliations(id) on delete cascade,
  txn_date date not null,
  description text not null,
  reference text,
  amount_minor bigint not null check (amount_minor > 0),
  direction text not null check (direction in ('in', 'out')),
  match_status text not null default 'unmatched' check (match_status in ('unmatched', 'matched', 'ignored')),
  matched_entity_type text check (matched_entity_type is null or matched_entity_type in ('donation', 'expense')),
  matched_entity_id text,
  matched_by text,
  matched_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_finance_recon_lines_session
  on public.finance_reconciliation_lines (organization_id, reconciliation_id, txn_date);

-- 10. Row-Level Security (Strict Org Isolation)
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'finance_settings',
    'finance_funds',
    'finance_accounts',
    'finance_fx_rates',
    'finance_expenses',
    'finance_pledges',
    'finance_pledge_payments',
    'finance_budgets',
    'finance_reconciliations',
    'finance_reconciliation_lines'
  ] loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format('drop policy if exists %I on public.%I', tbl || '_service_role_all', tbl);
    execute format(
      'create policy %I on public.%I for all to service_role using (true) with check (true)',
      tbl || '_service_role_all',
      tbl
    );
    execute format('drop policy if exists %I on public.%I', tbl || '_org_select', tbl);
    execute format(
      'create policy %I on public.%I for select to authenticated using (organization_id::text = coalesce(auth.jwt() ->> ''organization_id'', auth.jwt() -> ''app_metadata'' ->> ''organization_id'', ''''))',
      tbl || '_org_select',
      tbl
    );
  end loop;
end $$;
