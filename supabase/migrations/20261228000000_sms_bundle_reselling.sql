-- ============================================================================
-- Migration: 20261228000000_sms_bundle_reselling.sql
-- Purpose:
--   Transaction-safe SMS credit reselling backed by Arkesel API v2 & Paystack:
--   - Central credit pool with reserved balance, daily cap, & low-pool alert
--   - Server-defined SMS bundles (no client-supplied price or credit amounts)
--   - Per-user wallets split into purchased & manual credits (never negative)
--   - Pending/reserved/paid/failed bundle orders with idempotency
--   - Manual allocations with per-grant remaining balance for unused-only reversals
--   - Outbound single-SMS messages with Arkesel ID & unknown state tracking
--   - Append-only immutable credit ledger
--   - Atomic SECURITY DEFINER RPC functions using SELECT ... FOR UPDATE
-- ============================================================================

begin;

-- 1. Central SMS credit pool (scoped per organisation)
create table if not exists public.sms_credit_pool (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  available_credits bigint not null default 0 check (available_credits >= 0),
  reserved_credits bigint not null default 0 check (reserved_credits >= 0),
  low_pool_threshold bigint not null default 500 check (low_pool_threshold >= 0),
  daily_user_cap integer check (daily_user_cap is null or daily_user_cap > 0),
  default_sender_id text check (default_sender_id is null or char_length(trim(default_sender_id)) between 1 and 11),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- 2. Server-defined SMS bundles
create table if not exists public.sms_bundles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null,
  name text not null check (char_length(trim(name)) between 1 and 120),
  description text,
  credits integer not null check (credits > 0),
  price_minor bigint not null check (price_minor > 0),
  currency text not null default 'GHS' check (char_length(currency) = 3),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code)
);

-- 3. Per-user SMS wallets (start at 0 credits; never negative)
create table if not exists public.sms_wallets (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id text not null,
  purchased_credits bigint not null default 0 check (purchased_credits >= 0),
  manual_credits bigint not null default 0 check (manual_credits >= 0),
  balance bigint generated always as (purchased_credits + manual_credits) stored,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);

-- 4. Bundle purchase orders (reserves credits from pool before checkout)
create table if not exists public.sms_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id text not null,
  bundle_id uuid not null references public.sms_bundles(id) on delete restrict,
  bundle_code text not null,
  credits integer not null check (credits > 0),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null default 'GHS' check (char_length(currency) = 3),
  reference text not null unique,
  idempotency_key text not null,
  provider text not null default 'paystack',
  authorization_url text,
  status text not null default 'reserved'
    check (status in ('pending', 'reserved', 'paid', 'failed')),
  provider_status text,
  provider_channel text,
  provider_metadata jsonb,
  reserved_at timestamptz not null default now(),
  paid_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, idempotency_key)
);

create index if not exists idx_sms_orders_org_user_created
  on public.sms_orders (organization_id, user_id, created_at desc);
create index if not exists idx_sms_orders_org_status
  on public.sms_orders (organization_id, status, created_at desc);

-- 5. Manual admin allocations (tracks unused remaining balance for safe reversal)
create table if not exists public.sms_manual_allocations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id text not null,
  admin_id text not null,
  admin_email text,
  credits integer not null check (credits > 0),
  remaining_credits integer not null check (remaining_credits >= 0 and remaining_credits <= credits),
  reversed_credits integer not null default 0 check (reversed_credits >= 0 and reversed_credits <= credits),
  reason text not null check (char_length(trim(reason)) between 2 and 300),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, idempotency_key),
  check (remaining_credits + reversed_credits <= credits)
);

create index if not exists idx_sms_manual_alloc_org_user
  on public.sms_manual_allocations (organization_id, user_id, created_at asc);

-- 6. Outbound single-recipient SMS messages
create table if not exists public.sms_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id text not null,
  recipient text not null,
  sender_id text not null check (char_length(trim(sender_id)) between 1 and 11),
  message text not null check (char_length(message) > 0),
  encoding text not null check (encoding in ('GSM-7', 'UCS-2')),
  segments integer not null check (segments > 0),
  credits_charged integer not null check (credits_charged = segments),
  manual_credits_used integer not null default 0 check (manual_credits_used >= 0),
  purchased_credits_used integer not null default 0 check (purchased_credits_used >= 0),
  manual_allocations_used jsonb not null default '[]'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'failed', 'unknown')),
  arkesel_message_id text,
  sandbox boolean not null default false,
  idempotency_key text not null,
  error_code text,
  error_message text,
  provider_response jsonb,
  resolved_by text,
  resolved_note text,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, idempotency_key),
  check (manual_credits_used + purchased_credits_used = credits_charged)
);

create index if not exists idx_sms_messages_org_user_created
  on public.sms_messages (organization_id, user_id, created_at desc);
create index if not exists idx_sms_messages_org_status
  on public.sms_messages (organization_id, status, created_at desc);

-- 7. Immutable append-only credit ledger
create table if not exists public.sms_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  entry_type text not null check (
    entry_type in (
      'pool_topup',
      'order_reserve',
      'order_release',
      'purchase_credit',
      'manual_allocation',
      'manual_reversal',
      'send_debit',
      'send_refund',
      'unknown_resolve_refund'
    )
  ),
  actor_id text,
  target_user_id text,
  pool_available_delta bigint not null default 0,
  pool_reserved_delta bigint not null default 0,
  wallet_manual_delta bigint not null default 0,
  wallet_purchased_delta bigint not null default 0,
  pool_available_after bigint not null check (pool_available_after >= 0),
  pool_reserved_after bigint not null check (pool_reserved_after >= 0),
  wallet_balance_after bigint check (wallet_balance_after is null or wallet_balance_after >= 0),
  reference_type text not null,
  reference_id text not null,
  reason text,
  idempotency_key text,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_sms_ledger_org_idem_type
  on public.sms_credit_ledger (organization_id, idempotency_key, entry_type)
  where idempotency_key is not null;

create index if not exists idx_sms_ledger_org_created
  on public.sms_credit_ledger (organization_id, created_at desc);

-- Prevent UPDATE/DELETE on the immutable ledger
create or replace function public.sms_ledger_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'sms_credit_ledger is append-only';
end;
$$;

drop trigger if exists trg_sms_ledger_immutable on public.sms_credit_ledger;
create trigger trg_sms_ledger_immutable
  before update or delete on public.sms_credit_ledger
  for each row execute function public.sms_ledger_immutable();

-- 8. Row Level Security (strict service_role only; server enforces auth & RBAC)
alter table public.sms_credit_pool enable row level security;
alter table public.sms_bundles enable row level security;
alter table public.sms_wallets enable row level security;
alter table public.sms_orders enable row level security;
alter table public.sms_manual_allocations enable row level security;
alter table public.sms_messages enable row level security;
alter table public.sms_credit_ledger enable row level security;

revoke all on table
  public.sms_credit_pool,
  public.sms_bundles,
  public.sms_wallets,
  public.sms_orders,
  public.sms_manual_allocations,
  public.sms_messages,
  public.sms_credit_ledger
from public, anon, authenticated;

grant all on table
  public.sms_credit_pool,
  public.sms_bundles,
  public.sms_wallets,
  public.sms_orders,
  public.sms_manual_allocations,
  public.sms_messages,
  public.sms_credit_ledger
to service_role;

-- 9. Atomic RPC: Pool Top-Up
create or replace function public.sms_topup_pool(
  p_org_id uuid,
  p_admin_id text,
  p_credits bigint,
  p_reason text,
  p_reference text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.sms_credit_ledger%rowtype;
  v_pool public.sms_credit_pool%rowtype;
begin
  if p_credits <= 0 then
    raise exception 'INVALID_CREDITS' using errcode = '22023';
  end if;

  insert into public.sms_credit_pool (organization_id)
  values (p_org_id)
  on conflict (organization_id) do nothing;

  select * into v_pool
  from public.sms_credit_pool
  where organization_id = p_org_id
  for update;

  select * into v_existing
  from public.sms_credit_ledger
  where organization_id = p_org_id
    and entry_type = 'pool_topup'
    and idempotency_key = p_idempotency_key;

  if found then
    return jsonb_build_object(
      'duplicate', true,
      'available_credits', v_pool.available_credits,
      'reserved_credits', v_pool.reserved_credits,
      'ledger_id', v_existing.id
    );
  end if;

  update public.sms_credit_pool
  set available_credits = available_credits + p_credits,
      updated_at = now()
  where organization_id = p_org_id
  returning * into v_pool;

  insert into public.sms_credit_ledger (
    organization_id, entry_type, actor_id, pool_available_delta,
    pool_available_after, pool_reserved_after, reference_type,
    reference_id, reason, idempotency_key
  ) values (
    p_org_id, 'pool_topup', p_admin_id, p_credits,
    v_pool.available_credits, v_pool.reserved_credits, 'pool',
    coalesce(nullif(trim(p_reference), ''), p_idempotency_key),
    trim(p_reason), p_idempotency_key
  );

  return jsonb_build_object(
    'duplicate', false,
    'available_credits', v_pool.available_credits,
    'reserved_credits', v_pool.reserved_credits
  );
end;
$$;

-- 10. Atomic RPC: Create Order & Reserve Credits From Pool
create or replace function public.sms_create_order_and_reserve(
  p_org_id uuid,
  p_user_id text,
  p_bundle_id uuid,
  p_reference text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.sms_orders%rowtype;
  v_bundle public.sms_bundles%rowtype;
  v_pool public.sms_credit_pool%rowtype;
  v_order public.sms_orders%rowtype;
begin
  select * into v_existing
  from public.sms_orders
  where organization_id = p_org_id and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('duplicate', true, 'order', to_jsonb(v_existing));
  end if;

  select * into v_bundle
  from public.sms_bundles
  where id = p_bundle_id and organization_id = p_org_id and is_active = true;
  if not found then
    raise exception 'BUNDLE_NOT_FOUND' using errcode = 'P0002';
  end if;

  insert into public.sms_credit_pool (organization_id)
  values (p_org_id)
  on conflict (organization_id) do nothing;

  select * into v_pool
  from public.sms_credit_pool
  where organization_id = p_org_id
  for update;

  if v_pool.available_credits < v_bundle.credits then
    raise exception 'POOL_INSUFFICIENT' using errcode = 'P0001';
  end if;

  update public.sms_credit_pool
  set available_credits = available_credits - v_bundle.credits,
      reserved_credits = reserved_credits + v_bundle.credits,
      updated_at = now()
  where organization_id = p_org_id
  returning * into v_pool;

  insert into public.sms_orders (
    organization_id, user_id, bundle_id, bundle_code, credits,
    amount_minor, currency, reference, idempotency_key, status
  ) values (
    p_org_id, p_user_id, v_bundle.id, v_bundle.code, v_bundle.credits,
    v_bundle.price_minor, upper(v_bundle.currency), p_reference,
    p_idempotency_key, 'reserved'
  )
  returning * into v_order;

  insert into public.sms_credit_ledger (
    organization_id, entry_type, actor_id, target_user_id,
    pool_available_delta, pool_reserved_delta,
    pool_available_after, pool_reserved_after,
    reference_type, reference_id, reason, idempotency_key
  ) values (
    p_org_id, 'order_reserve', p_user_id, p_user_id,
    -v_bundle.credits, v_bundle.credits,
    v_pool.available_credits, v_pool.reserved_credits,
    'order', v_order.id::text, 'Reserve bundle ' || v_bundle.code,
    p_idempotency_key
  );

  return jsonb_build_object('duplicate', false, 'order', to_jsonb(v_order));
end;
$$;

-- 11. Atomic RPC: Settle Paid Order Once
create or replace function public.sms_settle_order_paid(
  p_org_id uuid,
  p_reference text,
  p_amount_minor bigint,
  p_currency text,
  p_channel text,
  p_metadata jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.sms_orders%rowtype;
  v_pool public.sms_credit_pool%rowtype;
  v_wallet public.sms_wallets%rowtype;
begin
  select * into v_order
  from public.sms_orders
  where organization_id = p_org_id and reference = p_reference
  for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_order.status = 'paid' then
    return jsonb_build_object('already_paid', true, 'order', to_jsonb(v_order));
  end if;
  if v_order.status = 'failed' then
    raise exception 'ORDER_ALREADY_FAILED' using errcode = 'P0001';
  end if;

  if p_amount_minor <> v_order.amount_minor or upper(p_currency) <> upper(v_order.currency) then
    raise exception 'PAYMENT_MISMATCH' using errcode = '22023';
  end if;

  select * into v_pool
  from public.sms_credit_pool
  where organization_id = p_org_id
  for update;

  update public.sms_credit_pool
  set reserved_credits = reserved_credits - v_order.credits,
      updated_at = now()
  where organization_id = p_org_id
  returning * into v_pool;

  insert into public.sms_wallets (organization_id, user_id)
  values (p_org_id, v_order.user_id)
  on conflict (organization_id, user_id) do nothing;

  update public.sms_wallets
  set purchased_credits = purchased_credits + v_order.credits,
      updated_at = now()
  where organization_id = p_org_id and user_id = v_order.user_id
  returning * into v_wallet;

  update public.sms_orders
  set status = 'paid',
      provider_status = 'success',
      provider_channel = p_channel,
      provider_metadata = p_metadata,
      paid_at = now(),
      updated_at = now()
  where id = v_order.id
  returning * into v_order;

  insert into public.sms_credit_ledger (
    organization_id, entry_type, actor_id, target_user_id,
    pool_reserved_delta, wallet_purchased_delta,
    pool_available_after, pool_reserved_after, wallet_balance_after,
    reference_type, reference_id, reason, idempotency_key
  ) values (
    p_org_id, 'purchase_credit', 'paystack', v_order.user_id,
    -v_order.credits, v_order.credits,
    v_pool.available_credits, v_pool.reserved_credits, v_wallet.balance,
    'order', v_order.id::text, 'Verified bundle purchase ' || v_order.bundle_code,
    v_order.reference
  );

  return jsonb_build_object('already_paid', false, 'order', to_jsonb(v_order), 'wallet', to_jsonb(v_wallet));
end;
$$;

-- 12. Atomic RPC: Fail Order & Release Reservation Once
create or replace function public.sms_fail_order_and_release(
  p_org_id uuid,
  p_reference text,
  p_provider_status text,
  p_metadata jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.sms_orders%rowtype;
  v_pool public.sms_credit_pool%rowtype;
begin
  select * into v_order
  from public.sms_orders
  where organization_id = p_org_id and reference = p_reference
  for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_order.status = 'failed' then
    return jsonb_build_object('already_failed', true, 'order', to_jsonb(v_order));
  end if;
  if v_order.status = 'paid' then
    return jsonb_build_object('already_paid', true, 'order', to_jsonb(v_order));
  end if;

  select * into v_pool
  from public.sms_credit_pool
  where organization_id = p_org_id
  for update;

  update public.sms_credit_pool
  set reserved_credits = reserved_credits - v_order.credits,
      available_credits = available_credits + v_order.credits,
      updated_at = now()
  where organization_id = p_org_id
  returning * into v_pool;

  update public.sms_orders
  set status = 'failed',
      provider_status = p_provider_status,
      provider_metadata = p_metadata,
      failed_at = now(),
      updated_at = now()
  where id = v_order.id
  returning * into v_order;

  insert into public.sms_credit_ledger (
    organization_id, entry_type, actor_id, target_user_id,
    pool_available_delta, pool_reserved_delta,
    pool_available_after, pool_reserved_after,
    reference_type, reference_id, reason, idempotency_key
  ) values (
    p_org_id, 'order_release', 'paystack', v_order.user_id,
    v_order.credits, -v_order.credits,
    v_pool.available_credits, v_pool.reserved_credits,
    'order', v_order.id::text, 'Confirmed payment failure: ' || coalesce(p_provider_status, 'failed'),
    v_order.reference
  );

  return jsonb_build_object('already_failed', false, 'order', to_jsonb(v_order));
end;
$$;

-- 13. Atomic RPC: Manual Admin Allocation
create or replace function public.sms_allocate_manual_credits(
  p_org_id uuid,
  p_admin_id text,
  p_admin_email text,
  p_user_id text,
  p_credits integer,
  p_reason text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.sms_manual_allocations%rowtype;
  v_pool public.sms_credit_pool%rowtype;
  v_wallet public.sms_wallets%rowtype;
  v_alloc public.sms_manual_allocations%rowtype;
begin
  if p_credits <= 0 then
    raise exception 'INVALID_CREDITS' using errcode = '22023';
  end if;

  select * into v_existing
  from public.sms_manual_allocations
  where organization_id = p_org_id and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('duplicate', true, 'allocation', to_jsonb(v_existing));
  end if;

  insert into public.sms_credit_pool (organization_id)
  values (p_org_id)
  on conflict (organization_id) do nothing;

  select * into v_pool
  from public.sms_credit_pool
  where organization_id = p_org_id
  for update;

  if v_pool.available_credits < p_credits then
    raise exception 'POOL_INSUFFICIENT' using errcode = 'P0001';
  end if;

  update public.sms_credit_pool
  set available_credits = available_credits - p_credits,
      updated_at = now()
  where organization_id = p_org_id
  returning * into v_pool;

  insert into public.sms_wallets (organization_id, user_id)
  values (p_org_id, p_user_id)
  on conflict (organization_id, user_id) do nothing;

  update public.sms_wallets
  set manual_credits = manual_credits + p_credits,
      updated_at = now()
  where organization_id = p_org_id and user_id = p_user_id
  returning * into v_wallet;

  insert into public.sms_manual_allocations (
    organization_id, user_id, admin_id, admin_email,
    credits, remaining_credits, reason, idempotency_key
  ) values (
    p_org_id, p_user_id, p_admin_id, p_admin_email,
    p_credits, p_credits, trim(p_reason), p_idempotency_key
  )
  returning * into v_alloc;

  insert into public.sms_credit_ledger (
    organization_id, entry_type, actor_id, target_user_id,
    pool_available_delta, wallet_manual_delta,
    pool_available_after, pool_reserved_after, wallet_balance_after,
    reference_type, reference_id, reason, idempotency_key
  ) values (
    p_org_id, 'manual_allocation', p_admin_id, p_user_id,
    -p_credits, p_credits,
    v_pool.available_credits, v_pool.reserved_credits, v_wallet.balance,
    'allocation', v_alloc.id::text, trim(p_reason), p_idempotency_key
  );

  return jsonb_build_object('duplicate', false, 'allocation', to_jsonb(v_alloc), 'wallet', to_jsonb(v_wallet));
end;
$$;

-- 14. Atomic RPC: Reverse Unused Manually Allocated Credits Only
create or replace function public.sms_reverse_manual_allocation(
  p_org_id uuid,
  p_admin_id text,
  p_allocation_id uuid,
  p_credits integer,
  p_reason text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.sms_credit_ledger%rowtype;
  v_alloc public.sms_manual_allocations%rowtype;
  v_pool public.sms_credit_pool%rowtype;
  v_wallet public.sms_wallets%rowtype;
begin
  if p_credits <= 0 then
    raise exception 'INVALID_CREDITS' using errcode = '22023';
  end if;

  select * into v_existing
  from public.sms_credit_ledger
  where organization_id = p_org_id
    and entry_type = 'manual_reversal'
    and idempotency_key = p_idempotency_key;
  if found then
    select * into v_alloc from public.sms_manual_allocations where id = p_allocation_id;
    return jsonb_build_object('duplicate', true, 'allocation', to_jsonb(v_alloc));
  end if;

  select * into v_alloc
  from public.sms_manual_allocations
  where id = p_allocation_id and organization_id = p_org_id
  for update;
  if not found then
    raise exception 'ALLOCATION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_alloc.remaining_credits < p_credits then
    raise exception 'REVERSAL_EXCEEDS_UNUSED_MANUAL' using errcode = 'P0001';
  end if;

  select * into v_wallet
  from public.sms_wallets
  where organization_id = p_org_id and user_id = v_alloc.user_id
  for update;
  if not found or v_wallet.manual_credits < p_credits then
    raise exception 'REVERSAL_EXCEEDS_UNUSED_MANUAL' using errcode = 'P0001';
  end if;

  select * into v_pool
  from public.sms_credit_pool
  where organization_id = p_org_id
  for update;

  update public.sms_manual_allocations
  set remaining_credits = remaining_credits - p_credits,
      reversed_credits = reversed_credits + p_credits,
      updated_at = now()
  where id = v_alloc.id
  returning * into v_alloc;

  update public.sms_wallets
  set manual_credits = manual_credits - p_credits,
      updated_at = now()
  where organization_id = p_org_id and user_id = v_alloc.user_id
  returning * into v_wallet;

  update public.sms_credit_pool
  set available_credits = available_credits + p_credits,
      updated_at = now()
  where organization_id = p_org_id
  returning * into v_pool;

  insert into public.sms_credit_ledger (
    organization_id, entry_type, actor_id, target_user_id,
    pool_available_delta, wallet_manual_delta,
    pool_available_after, pool_reserved_after, wallet_balance_after,
    reference_type, reference_id, reason, idempotency_key
  ) values (
    p_org_id, 'manual_reversal', p_admin_id, v_alloc.user_id,
    p_credits, -p_credits,
    v_pool.available_credits, v_pool.reserved_credits, v_wallet.balance,
    'allocation', v_alloc.id::text, trim(p_reason), p_idempotency_key
  );

  return jsonb_build_object('duplicate', false, 'allocation', to_jsonb(v_alloc), 'wallet', to_jsonb(v_wallet));
end;
$$;

-- 15. Atomic RPC: Prepare Outbound SMS & Debit Wallet (Idempotent)
create or replace function public.sms_prepare_send_and_debit(
  p_org_id uuid,
  p_user_id text,
  p_recipient text,
  p_sender_id text,
  p_message text,
  p_encoding text,
  p_segments integer,
  p_sandbox boolean,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.sms_messages%rowtype;
  v_pool public.sms_credit_pool%rowtype;
  v_wallet public.sms_wallets%rowtype;
  v_today_used bigint;
  v_remaining integer := p_segments;
  v_manual_used integer := 0;
  v_purchased_used integer := 0;
  v_alloc_breakdown jsonb := '[]'::jsonb;
  v_alloc record;
  v_take integer;
  v_msg public.sms_messages%rowtype;
begin
  select * into v_existing
  from public.sms_messages
  where organization_id = p_org_id and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('duplicate', true, 'message', to_jsonb(v_existing));
  end if;

  insert into public.sms_credit_pool (organization_id)
  values (p_org_id)
  on conflict (organization_id) do nothing;

  select * into v_pool from public.sms_credit_pool where organization_id = p_org_id;

  insert into public.sms_wallets (organization_id, user_id)
  values (p_org_id, p_user_id)
  on conflict (organization_id, user_id) do nothing;

  select * into v_wallet
  from public.sms_wallets
  where organization_id = p_org_id and user_id = p_user_id
  for update;

  if v_pool.daily_user_cap is not null then
    select coalesce(sum(segments), 0) into v_today_used
    from public.sms_messages
    where organization_id = p_org_id
      and user_id = p_user_id
      and status in ('pending', 'sent', 'unknown')
      and created_at >= date_trunc('day', now() at time zone 'UTC');
    if v_today_used + p_segments > v_pool.daily_user_cap then
      raise exception 'DAILY_CAP_EXCEEDED' using errcode = 'P0001';
    end if;
  end if;

  if v_wallet.balance < p_segments then
    raise exception 'INSUFFICIENT_BALANCE' using errcode = 'P0001';
  end if;

  -- Consume manual allocations FIFO first, then purchased credits
  for v_alloc in
    select id, remaining_credits
    from public.sms_manual_allocations
    where organization_id = p_org_id
      and user_id = p_user_id
      and remaining_credits > 0
    order by created_at asc
    for update
  loop
    exit when v_remaining <= 0;
    v_take := least(v_alloc.remaining_credits, v_remaining);
    update public.sms_manual_allocations
    set remaining_credits = remaining_credits - v_take,
        updated_at = now()
    where id = v_alloc.id;
    v_manual_used := v_manual_used + v_take;
    v_remaining := v_remaining - v_take;
    v_alloc_breakdown := v_alloc_breakdown || jsonb_build_object('allocation_id', v_alloc.id, 'credits', v_take);
  end loop;

  if v_remaining > 0 then
    v_purchased_used := v_remaining;
  end if;

  update public.sms_wallets
  set manual_credits = manual_credits - v_manual_used,
      purchased_credits = purchased_credits - v_purchased_used,
      updated_at = now()
  where organization_id = p_org_id and user_id = p_user_id
  returning * into v_wallet;

  insert into public.sms_messages (
    organization_id, user_id, recipient, sender_id, message, encoding,
    segments, credits_charged, manual_credits_used, purchased_credits_used,
    manual_allocations_used, status, sandbox, idempotency_key
  ) values (
    p_org_id, p_user_id, p_recipient, p_sender_id, p_message, p_encoding,
    p_segments, p_segments, v_manual_used, v_purchased_used,
    v_alloc_breakdown, 'pending', p_sandbox, p_idempotency_key
  )
  returning * into v_msg;

  insert into public.sms_credit_ledger (
    organization_id, entry_type, actor_id, target_user_id,
    wallet_manual_delta, wallet_purchased_delta,
    pool_available_after, pool_reserved_after, wallet_balance_after,
    reference_type, reference_id, reason, idempotency_key
  ) values (
    p_org_id, 'send_debit', p_user_id, p_user_id,
    -v_manual_used, -v_purchased_used,
    v_pool.available_credits, v_pool.reserved_credits, v_wallet.balance,
    'message', v_msg.id::text, 'Send SMS (' || p_segments || ' seg)',
    p_idempotency_key
  );

  return jsonb_build_object('duplicate', false, 'message', to_jsonb(v_msg), 'wallet', to_jsonb(v_wallet));
end;
$$;

-- 16. Atomic RPC: Finalize Send Result (sent / failed+refund / unknown)
create or replace function public.sms_finalize_send_result(
  p_org_id uuid,
  p_message_id uuid,
  p_outcome text,
  p_arkesel_id text,
  p_error_code text,
  p_error_message text,
  p_provider_response jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_msg public.sms_messages%rowtype;
  v_pool public.sms_credit_pool%rowtype;
  v_wallet public.sms_wallets%rowtype;
  v_item jsonb;
begin
  select * into v_msg
  from public.sms_messages
  where id = p_message_id and organization_id = p_org_id
  for update;
  if not found then
    raise exception 'MESSAGE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_msg.status <> 'pending' then
    return jsonb_build_object('already_finalized', true, 'message', to_jsonb(v_msg));
  end if;

  if p_outcome = 'sent' then
    update public.sms_messages
    set status = 'sent',
        arkesel_message_id = p_arkesel_id,
        provider_response = p_provider_response,
        updated_at = now()
    where id = v_msg.id
    returning * into v_msg;
    return jsonb_build_object('already_finalized', false, 'message', to_jsonb(v_msg));
  end if;

  if p_outcome = 'unknown' then
    update public.sms_messages
    set status = 'unknown',
        error_code = p_error_code,
        error_message = p_error_message,
        provider_response = p_provider_response,
        updated_at = now()
    where id = v_msg.id
    returning * into v_msg;
    return jsonb_build_object('already_finalized', false, 'message', to_jsonb(v_msg));
  end if;

  select * into v_pool from public.sms_credit_pool where organization_id = p_org_id;
  select * into v_wallet
  from public.sms_wallets
  where organization_id = p_org_id and user_id = v_msg.user_id
  for update;

  for v_item in select * from jsonb_array_elements(v_msg.manual_allocations_used)
  loop
    update public.sms_manual_allocations
    set remaining_credits = least(credits - reversed_credits, remaining_credits + (v_item->>'credits')::integer),
        updated_at = now()
    where id = (v_item->>'allocation_id')::uuid;
  end loop;

  update public.sms_wallets
  set manual_credits = manual_credits + v_msg.manual_credits_used,
      purchased_credits = purchased_credits + v_msg.purchased_credits_used,
      updated_at = now()
  where organization_id = p_org_id and user_id = v_msg.user_id
  returning * into v_wallet;

  update public.sms_messages
  set status = 'failed',
      error_code = p_error_code,
      error_message = p_error_message,
      provider_response = p_provider_response,
      updated_at = now()
  where id = v_msg.id
  returning * into v_msg;

  insert into public.sms_credit_ledger (
    organization_id, entry_type, actor_id, target_user_id,
    wallet_manual_delta, wallet_purchased_delta,
    pool_available_after, pool_reserved_after, wallet_balance_after,
    reference_type, reference_id, reason, idempotency_key
  ) values (
    p_org_id, 'send_refund', 'arkesel', v_msg.user_id,
    v_msg.manual_credits_used, v_msg.purchased_credits_used,
    v_pool.available_credits, v_pool.reserved_credits, v_wallet.balance,
    'message', v_msg.id::text, 'Definite rejection refund: ' || coalesce(p_error_code, 'rejected'),
    v_msg.idempotency_key
  );

  return jsonb_build_object('already_finalized', false, 'message', to_jsonb(v_msg), 'wallet', to_jsonb(v_wallet));
end;
$$;

-- 17. Atomic RPC: Admin Resolution of Unknown Message
create or replace function public.sms_resolve_unknown_message(
  p_org_id uuid,
  p_admin_id text,
  p_message_id uuid,
  p_outcome text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_msg public.sms_messages%rowtype;
  v_pool public.sms_credit_pool%rowtype;
  v_wallet public.sms_wallets%rowtype;
  v_item jsonb;
begin
  select * into v_msg
  from public.sms_messages
  where id = p_message_id and organization_id = p_org_id
  for update;
  if not found then
    raise exception 'MESSAGE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_msg.status <> 'unknown' then
    raise exception 'MESSAGE_NOT_UNKNOWN' using errcode = 'P0001';
  end if;

  if p_outcome = 'delivered' then
    update public.sms_messages
    set status = 'sent',
        resolved_by = p_admin_id,
        resolved_note = trim(p_note),
        resolved_at = now(),
        updated_at = now()
    where id = v_msg.id
    returning * into v_msg;
    return jsonb_build_object('message', to_jsonb(v_msg));
  end if;

  select * into v_pool from public.sms_credit_pool where organization_id = p_org_id;
  select * into v_wallet
  from public.sms_wallets
  where organization_id = p_org_id and user_id = v_msg.user_id
  for update;

  for v_item in select * from jsonb_array_elements(v_msg.manual_allocations_used)
  loop
    update public.sms_manual_allocations
    set remaining_credits = least(credits - reversed_credits, remaining_credits + (v_item->>'credits')::integer),
        updated_at = now()
    where id = (v_item->>'allocation_id')::uuid;
  end loop;

  update public.sms_wallets
  set manual_credits = manual_credits + v_msg.manual_credits_used,
      purchased_credits = purchased_credits + v_msg.purchased_credits_used,
      updated_at = now()
  where organization_id = p_org_id and user_id = v_msg.user_id
  returning * into v_wallet;

  update public.sms_messages
  set status = 'failed',
      resolved_by = p_admin_id,
      resolved_note = trim(p_note),
      resolved_at = now(),
      updated_at = now()
  where id = v_msg.id
  returning * into v_msg;

  insert into public.sms_credit_ledger (
    organization_id, entry_type, actor_id, target_user_id,
    wallet_manual_delta, wallet_purchased_delta,
    pool_available_after, pool_reserved_after, wallet_balance_after,
    reference_type, reference_id, reason, idempotency_key
  ) values (
    p_org_id, 'unknown_resolve_refund', p_admin_id, v_msg.user_id,
    v_msg.manual_credits_used, v_msg.purchased_credits_used,
    v_pool.available_credits, v_pool.reserved_credits, v_wallet.balance,
    'message', v_msg.id::text, trim(p_note),
    v_msg.idempotency_key
  );

  return jsonb_build_object('message', to_jsonb(v_msg), 'wallet', to_jsonb(v_wallet));
end;
$$;

revoke all on function
  public.sms_topup_pool(uuid, text, bigint, text, text, text),
  public.sms_create_order_and_reserve(uuid, text, uuid, text, text),
  public.sms_settle_order_paid(uuid, text, bigint, text, text, jsonb),
  public.sms_fail_order_and_release(uuid, text, text, jsonb),
  public.sms_allocate_manual_credits(uuid, text, text, text, integer, text, text),
  public.sms_reverse_manual_allocation(uuid, text, uuid, integer, text, text),
  public.sms_prepare_send_and_debit(uuid, text, text, text, text, text, integer, boolean, text),
  public.sms_finalize_send_result(uuid, uuid, text, text, text, text, jsonb),
  public.sms_resolve_unknown_message(uuid, text, uuid, text, text)
from public, anon, authenticated;

grant execute on function
  public.sms_topup_pool(uuid, text, bigint, text, text, text),
  public.sms_create_order_and_reserve(uuid, text, uuid, text, text),
  public.sms_settle_order_paid(uuid, text, bigint, text, text, jsonb),
  public.sms_fail_order_and_release(uuid, text, text, jsonb),
  public.sms_allocate_manual_credits(uuid, text, text, text, integer, text, text),
  public.sms_reverse_manual_allocation(uuid, text, uuid, integer, text, text),
  public.sms_prepare_send_and_debit(uuid, text, text, text, text, text, integer, boolean, text),
  public.sms_finalize_send_result(uuid, uuid, text, text, text, text, jsonb),
  public.sms_resolve_unknown_message(uuid, text, uuid, text, text)
to service_role;

commit;

notify pgrst, 'reload schema';
