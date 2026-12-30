-- Migration: 20261231000006_sms_momo_reseller_orders.sql
-- Adds Creator Mobile Money reseller payment settings (default 0551187045)
-- and direct MoMo SMS bundle purchase requests (works even when church pool = 0).

create table if not exists public.sms_reseller_payment_settings (
  id text primary key default 'default',
  momo_number text not null default '0551187045',
  momo_network text not null default 'MTN MoMo',
  momo_account_name text not null default 'Ekklesphere SMS Credits',
  instructions text,
  updated_at timestamptz not null default now()
);

insert into public.sms_reseller_payment_settings (id, momo_number, momo_network, momo_account_name)
values ('default', '0551187045', 'MTN MoMo', 'Ekklesphere SMS Credits')
on conflict (id) do nothing;

create table if not exists public.sms_momo_pool_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  organization_name text,
  requested_by_user_id text not null,
  requested_by_name text,
  requested_by_email text,
  bundle_id text not null,
  bundle_code text not null,
  bundle_name text not null,
  credits integer not null check (credits > 0),
  amount_minor integer not null check (amount_minor > 0),
  currency text not null default 'GHS',
  reference text not null unique,
  idempotency_key text not null,
  momo_number_sent_to text not null,
  momo_network text not null default 'MTN MoMo',
  momo_sender_phone text,
  momo_reference text not null,
  note text,
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed')),
  review_note text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, idempotency_key)
);

create index if not exists idx_sms_momo_pool_orders_org on public.sms_momo_pool_orders (organization_id, created_at desc);
create index if not exists idx_sms_momo_pool_orders_status on public.sms_momo_pool_orders (status, created_at desc);

alter table public.sms_reseller_payment_settings enable row level security;
alter table public.sms_momo_pool_orders enable row level security;
