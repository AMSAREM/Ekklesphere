-- ============================================================================
-- Migration: 20261229000000_sms_pool_admin_send.sql
-- Purpose:
--   Allow church administrative roles to send SMS directly from the church's
--   shared sms_credit_pool without assigning credits to individual user wallets.
--   Definite rejections and admin-resolved failed unknown messages refund
--   atomically back into sms_credit_pool.available_credits.
-- ============================================================================

begin;

alter table public.sms_messages
  add column if not exists debit_source text not null default 'wallet'
    check (debit_source in ('wallet', 'pool'));

-- Atomic RPC: debit directly from shared church SMS credit pool
create or replace function public.sms_prepare_pool_send_and_debit(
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
  v_today_used bigint;
  v_msg public.sms_messages%rowtype;
begin
  select * into v_existing
  from public.sms_messages
  where organization_id = p_org_id and idempotency_key = p_idempotency_key;
  if found then
    select * into v_pool from public.sms_credit_pool where organization_id = p_org_id;
    return jsonb_build_object('duplicate', true, 'message', to_jsonb(v_existing), 'pool', to_jsonb(v_pool));
  end if;

  insert into public.sms_credit_pool (organization_id)
  values (p_org_id)
  on conflict (organization_id) do nothing;

  select * into v_pool
  from public.sms_credit_pool
  where organization_id = p_org_id
  for update;

  if v_pool.daily_user_cap is not null then
    select coalesce(sum(segments), 0) into v_today_used
    from public.sms_messages
    where organization_id = p_org_id
      and status in ('pending', 'sent', 'unknown')
      and created_at >= date_trunc('day', now() at time zone 'UTC');
    if v_today_used + p_segments > v_pool.daily_user_cap then
      raise exception 'DAILY_CAP_EXCEEDED' using errcode = 'P0001';
    end if;
  end if;

  if v_pool.available_credits < p_segments then
    raise exception 'INSUFFICIENT_BALANCE' using errcode = 'P0001';
  end if;

  update public.sms_credit_pool
  set available_credits = available_credits - p_segments,
      updated_at = now()
  where organization_id = p_org_id
  returning * into v_pool;

  insert into public.sms_messages (
    organization_id, user_id, recipient, sender_id, message, encoding,
    segments, credits_charged, manual_credits_used, purchased_credits_used,
    manual_allocations_used, debit_source, status, sandbox, idempotency_key
  ) values (
    p_org_id, p_user_id, p_recipient, p_sender_id, p_message, p_encoding,
    p_segments, p_segments, 0, 0,
    '[]'::jsonb, 'pool', 'pending', p_sandbox, p_idempotency_key
  )
  returning * into v_msg;

  insert into public.sms_credit_ledger (
    organization_id, entry_type, actor_id, target_user_id,
    pool_available_delta, pool_reserved_delta,
    wallet_manual_delta, wallet_purchased_delta,
    pool_available_after, pool_reserved_after, wallet_balance_after,
    reference_type, reference_id, reason, idempotency_key
  ) values (
    p_org_id, 'send_debit', p_user_id, null,
    -p_segments, 0,
    0, 0,
    v_pool.available_credits, v_pool.reserved_credits, null,
    'message', v_msg.id::text, 'Admin pool SMS send (' || p_segments || ' seg)',
    p_idempotency_key
  );

  return jsonb_build_object('duplicate', false, 'message', to_jsonb(v_msg), 'pool', to_jsonb(v_pool));
end;
$$;

-- Update sms_finalize_send_result to refund pool debits back to sms_credit_pool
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

  if v_msg.debit_source = 'pool' then
    select * into v_pool
    from public.sms_credit_pool
    where organization_id = p_org_id
    for update;

    update public.sms_credit_pool
    set available_credits = available_credits + v_msg.credits_charged,
        updated_at = now()
    where organization_id = p_org_id
    returning * into v_pool;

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
      pool_available_delta, pool_reserved_delta,
      wallet_manual_delta, wallet_purchased_delta,
      pool_available_after, pool_reserved_after, wallet_balance_after,
      reference_type, reference_id, reason, idempotency_key
    ) values (
      p_org_id, 'send_refund', 'arkesel', null,
      v_msg.credits_charged, 0,
      0, 0,
      v_pool.available_credits, v_pool.reserved_credits, null,
      'message', v_msg.id::text, 'Definite rejection pool refund: ' || coalesce(p_error_code, 'rejected'),
      v_msg.idempotency_key
    );

    return jsonb_build_object('already_finalized', false, 'message', to_jsonb(v_msg), 'pool', to_jsonb(v_pool));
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

-- Update sms_resolve_unknown_message to refund pool debits back to sms_credit_pool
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

  if v_msg.debit_source = 'pool' then
    select * into v_pool
    from public.sms_credit_pool
    where organization_id = p_org_id
    for update;

    update public.sms_credit_pool
    set available_credits = available_credits + v_msg.credits_charged,
        updated_at = now()
    where organization_id = p_org_id
    returning * into v_pool;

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
      pool_available_delta, pool_reserved_delta,
      wallet_manual_delta, wallet_purchased_delta,
      pool_available_after, pool_reserved_after, wallet_balance_after,
      reference_type, reference_id, reason, idempotency_key
    ) values (
      p_org_id, 'unknown_resolve_refund', p_admin_id, null,
      v_msg.credits_charged, 0,
      0, 0,
      v_pool.available_credits, v_pool.reserved_credits, null,
      'message', v_msg.id::text, trim(p_note),
      v_msg.idempotency_key
    );

    return jsonb_build_object('message', to_jsonb(v_msg), 'pool', to_jsonb(v_pool));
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
  public.sms_prepare_pool_send_and_debit(uuid, text, text, text, text, text, integer, boolean, text)
from public, anon, authenticated;

grant execute on function
  public.sms_prepare_pool_send_and_debit(uuid, text, text, text, text, text, integer, boolean, text)
to service_role;

commit;

notify pgrst, 'reload schema';
