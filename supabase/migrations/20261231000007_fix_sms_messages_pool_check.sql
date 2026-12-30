-- ============================================================================
-- Migration: 20261231000007_fix_sms_messages_pool_check.sql
-- Purpose:
--   1. Fix `sms_messages_check1` violation when sending SMS directly from the
--      shared church SMS pool (`debit_source = 'pool'`), where
--      `manual_credits_used = 0` and `purchased_credits_used = 0`.
--   2. Allow `broadcast_debit` and `broadcast_refund` in
--      `sms_credit_ledger.entry_type` for service/broadcast SMS pool debits.
-- ============================================================================

begin;

-- 1. Drop legacy sms_messages check constraint requiring wallet split = credits_charged
alter table public.sms_messages
  drop constraint if exists sms_messages_check1;

do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select conname
    from pg_constraint
    where conrelid = 'public.sms_messages'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%manual_credits_used%purchased_credits_used%credits_charged%'
  loop
    execute format('alter table public.sms_messages drop constraint if exists %I', v_constraint.conname);
  end loop;
end $$;

-- Ensure debit_source exists (idempotent safety)
alter table public.sms_messages
  add column if not exists debit_source text not null default 'wallet'
    check (debit_source in ('wallet', 'pool'));

-- Add debit_source-aware check constraint
alter table public.sms_messages
  drop constraint if exists sms_messages_debit_source_credits_check;

alter table public.sms_messages
  add constraint sms_messages_debit_source_credits_check
  check (
    (debit_source = 'pool' and manual_credits_used = 0 and purchased_credits_used = 0)
    or (debit_source = 'wallet' and manual_credits_used + purchased_credits_used = credits_charged)
  );

-- 2. Expand sms_credit_ledger entry_type constraint to include broadcast_debit / broadcast_refund
do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select conname
    from pg_constraint
    where conrelid = 'public.sms_credit_ledger'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%entry_type%'
  loop
    execute format('alter table public.sms_credit_ledger drop constraint if exists %I', v_constraint.conname);
  end loop;
end $$;

alter table public.sms_credit_ledger
  add constraint sms_credit_ledger_entry_type_check
  check (
    entry_type in (
      'pool_topup',
      'order_reserve',
      'order_release',
      'purchase_credit',
      'manual_allocation',
      'manual_reversal',
      'send_debit',
      'send_refund',
      'unknown_resolve_refund',
      'broadcast_debit',
      'broadcast_refund'
    )
  );

commit;
