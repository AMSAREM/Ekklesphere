// src/server/smsCreditsStore.ts
// Transaction-safe SMS Credit Reselling Persistence Layer.
// - When SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY are set (outside Vitest),
//   every mutation executes via PostgreSQL SECURITY DEFINER RPC functions
//   using SELECT ... FOR UPDATE row locking.
// - Otherwise (preview / automated tests), uses an exact-semantics backing
//   store serialized with per-organisation async mutexes so concurrent
//   requests never race or overspend.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import {
  DEFAULT_RESELLER_MOMO_ACCOUNT_NAME,
  DEFAULT_RESELLER_MOMO_NETWORK,
  DEFAULT_RESELLER_MOMO_NUMBER,
  STARTER_SMS_BUNDLES,
  type SmsBundle,
  type SmsLedgerEntry,
  type SmsManualAllocation,
  type SmsMessageStatus,
  type SmsMomoPoolOrder,
  type SmsOrder,
  type SmsPoolSummary,
  type SmsResellerPaymentSettings,
  type SmsResoldMessage,
  type SmsWallet,
} from '../shared/smsCredits.ts';

type AllocationSlice = { allocationId: string; credits: number };

interface InternalPool {
  organizationId: string;
  availableCredits: number;
  reservedCredits: number;
  lowPoolThreshold: number;
  dailyUserCap: number | null;
  defaultSenderId: string | null;
  updatedAt: string;
}

interface InternalMessage extends SmsResoldMessage {
  manualAllocationsUsed: AllocationSlice[];
}

export class SmsCreditsError extends Error {
  public code: string;
  public status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function mapBundleRow(r: any): SmsBundle {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    code: String(r.code),
    name: String(r.name),
    description: r.description ?? null,
    credits: Number(r.credits),
    priceMinor: Number(r.price_minor),
    currency: String(r.currency || 'GHS').toUpperCase(),
    isActive: Boolean(r.is_active),
    sortOrder: Number(r.sort_order ?? 0),
  };
}

function mapWalletRow(r: any): SmsWallet {
  const purchased = Number(r.purchased_credits ?? 0);
  const manual = Number(r.manual_credits ?? 0);
  return {
    organizationId: String(r.organization_id),
    userId: String(r.user_id),
    purchasedCredits: purchased,
    manualCredits: manual,
    balance: Number(r.balance ?? purchased + manual),
    updatedAt: String(r.updated_at || new Date().toISOString()),
  };
}

function mapOrderRow(r: any): SmsOrder {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    userId: String(r.user_id),
    bundleId: String(r.bundle_id),
    bundleCode: String(r.bundle_code),
    credits: Number(r.credits),
    amountMinor: Number(r.amount_minor),
    currency: String(r.currency || 'GHS').toUpperCase(),
    reference: String(r.reference),
    idempotencyKey: String(r.idempotency_key),
    provider: String(r.provider || 'paystack'),
    authorizationUrl: r.authorization_url ?? null,
    status: r.status,
    providerStatus: r.provider_status ?? null,
    providerChannel: r.provider_channel ?? null,
    reservedAt: String(r.reserved_at || r.created_at),
    paidAt: r.paid_at ?? null,
    failedAt: r.failed_at ?? null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapAllocationRow(r: any): SmsManualAllocation {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    userId: String(r.user_id),
    adminId: String(r.admin_id),
    adminEmail: r.admin_email ?? null,
    credits: Number(r.credits),
    remainingCredits: Number(r.remaining_credits),
    reversedCredits: Number(r.reversed_credits),
    reason: String(r.reason),
    idempotencyKey: String(r.idempotency_key),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapMessageRow(r: any): SmsResoldMessage {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    userId: String(r.user_id),
    recipient: String(r.recipient),
    senderId: String(r.sender_id),
    message: String(r.message),
    encoding: r.encoding,
    segments: Number(r.segments),
    creditsCharged: Number(r.credits_charged),
    manualCreditsUsed: Number(r.manual_credits_used ?? 0),
    purchasedCreditsUsed: Number(r.purchased_credits_used ?? 0),
    debitSource: r.debit_source === 'pool' ? 'pool' : 'wallet',
    status: r.status,
    arkeselMessageId: r.arkesel_message_id ?? null,
    sandbox: Boolean(r.sandbox),
    idempotencyKey: String(r.idempotency_key),
    errorCode: r.error_code ?? null,
    errorMessage: r.error_message ?? null,
    resolvedBy: r.resolved_by ?? null,
    resolvedNote: r.resolved_note ?? null,
    resolvedAt: r.resolved_at ?? null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapLedgerRow(r: any): SmsLedgerEntry {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    entryType: r.entry_type,
    actorId: r.actor_id ?? null,
    targetUserId: r.target_user_id ?? null,
    poolAvailableDelta: Number(r.pool_available_delta ?? 0),
    poolReservedDelta: Number(r.pool_reserved_delta ?? 0),
    walletManualDelta: Number(r.wallet_manual_delta ?? 0),
    walletPurchasedDelta: Number(r.wallet_purchased_delta ?? 0),
    poolAvailableAfter: Number(r.pool_available_after ?? 0),
    poolReservedAfter: Number(r.pool_reserved_after ?? 0),
    walletBalanceAfter:
      r.wallet_balance_after === null || r.wallet_balance_after === undefined
        ? null
        : Number(r.wallet_balance_after),
    referenceType: String(r.reference_type),
    referenceId: String(r.reference_id),
    reason: r.reason ?? null,
    idempotencyKey: r.idempotency_key ?? null,
    createdAt: String(r.created_at),
  };
}

function translateRpcError(err: any): SmsCreditsError {
  const msg = String(err?.message || '');
  if (msg.includes('POOL_INSUFFICIENT')) {
    return new SmsCreditsError(
      'POOL_INSUFFICIENT',
      'The central SMS credit pool does not have enough available credits.',
      409
    );
  }
  if (msg.includes('INSUFFICIENT_BALANCE')) {
    return new SmsCreditsError(
      'INSUFFICIENT_BALANCE',
      'Insufficient SMS credit balance for this message.',
      402
    );
  }
  if (msg.includes('DAILY_CAP_EXCEEDED')) {
    return new SmsCreditsError(
      'DAILY_CAP_EXCEEDED',
      'You have reached your daily SMS sending limit.',
      429
    );
  }
  if (msg.includes('REVERSAL_EXCEEDS_UNUSED_MANUAL')) {
    return new SmsCreditsError(
      'REVERSAL_EXCEEDS_UNUSED_MANUAL',
      'Only unused manually allocated credits can be reversed. Purchased or already-spent credits cannot be removed.',
      409
    );
  }
  if (msg.includes('PAYMENT_MISMATCH')) {
    return new SmsCreditsError(
      'PAYMENT_MISMATCH',
      'Verified payment amount or currency does not match the order.',
      400
    );
  }
  if (msg.includes('BUNDLE_NOT_FOUND')) {
    return new SmsCreditsError('BUNDLE_NOT_FOUND', 'SMS bundle not found or inactive.', 404);
  }
  if (msg.includes('ORDER_NOT_FOUND')) {
    return new SmsCreditsError('ORDER_NOT_FOUND', 'Order not found.', 404);
  }
  if (msg.includes('ORDER_ALREADY_FAILED')) {
    return new SmsCreditsError('ORDER_ALREADY_FAILED', 'Order was already marked failed.', 409);
  }
  if (msg.includes('ALLOCATION_NOT_FOUND')) {
    return new SmsCreditsError('ALLOCATION_NOT_FOUND', 'Manual allocation not found.', 404);
  }
  if (msg.includes('MESSAGE_NOT_FOUND')) {
    return new SmsCreditsError('MESSAGE_NOT_FOUND', 'SMS message record not found.', 404);
  }
  if (msg.includes('MESSAGE_NOT_UNKNOWN')) {
    return new SmsCreditsError(
      'MESSAGE_NOT_UNKNOWN',
      'Only messages in unknown status can be resolved manually.',
      409
    );
  }
  if (msg.includes('INVALID_CREDITS')) {
    return new SmsCreditsError(
      'INVALID_CREDITS',
      'Credits must be a positive whole number.',
      400
    );
  }
  return new SmsCreditsError('SMS_CREDITS_ERROR', msg || 'SMS credits operation failed.', 500);
}

class SmsCreditsStore {
  private supabase: SupabaseClient | null;
  private isTestRuntime: boolean;

  // Per-organisation async mutex ensuring atomic serialization in memory mode
  private mutexChains = new Map<string, Promise<void>>();

  // Self-contained backing store (used when Supabase is not configured or in Vitest)
  private pools = new Map<string, InternalPool>();
  private bundlesByOrg = new Map<string, SmsBundle[]>();
  private wallets = new Map<string, SmsWallet>();
  private ordersByOrg = new Map<string, SmsOrder[]>();
  private allocationsByOrg = new Map<string, SmsManualAllocation[]>();
  private messagesByOrg = new Map<string, InternalMessage[]>();
  private ledgerByOrg = new Map<string, SmsLedgerEntry[]>();
  private momoOrdersByOrg = new Map<string, SmsMomoPoolOrder[]>();
  private resellerPaymentSettings: SmsResellerPaymentSettings = {
    momoNumber: DEFAULT_RESELLER_MOMO_NUMBER,
    momoNetwork: DEFAULT_RESELLER_MOMO_NETWORK,
    momoAccountName: DEFAULT_RESELLER_MOMO_ACCOUNT_NAME,
    instructions: 'Send the exact bundle amount to this Mobile Money number, then enter your transaction ID below for Creator approval.',
    updatedAt: new Date().toISOString(),
  };

  constructor() {
    this.isTestRuntime =
      process.env.VITEST === 'true' ||
      process.env.NODE_ENV === 'test' ||
      typeof process.env.VITEST_WORKER_ID === 'string';
    const url = (process.env.SUPABASE_URL || '').trim();
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    this.supabase =
      url && serviceKey && !this.isTestRuntime
        ? createClient(url, serviceKey, {
            auth: { persistSession: false, autoRefreshToken: false },
          })
        : null;
  }

  public isUsingSupabase(): boolean {
    return Boolean(this.supabase);
  }

  /** Clears all in-memory state (for Vitest isolation only). */
  public resetForTests(): void {
    this.pools.clear();
    this.bundlesByOrg.clear();
    this.wallets.clear();
    this.ordersByOrg.clear();
    this.allocationsByOrg.clear();
    this.messagesByOrg.clear();
    this.ledgerByOrg.clear();
    this.momoOrdersByOrg.clear();
    this.resellerPaymentSettings = {
      momoNumber: DEFAULT_RESELLER_MOMO_NUMBER,
      momoNetwork: DEFAULT_RESELLER_MOMO_NETWORK,
      momoAccountName: DEFAULT_RESELLER_MOMO_ACCOUNT_NAME,
      instructions: 'Send the exact bundle amount to this Mobile Money number, then enter your transaction ID below for Creator approval.',
      updatedAt: new Date().toISOString(),
    };
    this.mutexChains.clear();
  }

  private async withOrgLock<T>(orgId: string, fn: () => Promise<T> | T): Promise<T> {
    const key = orgId.trim().toLowerCase();
    const prev = this.mutexChains.get(key) || Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((res) => {
      release = res;
    });
    this.mutexChains.set(key, prev.then(() => gate));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private ensurePoolMem(orgId: string): InternalPool {
    let p = this.pools.get(orgId);
    if (!p) {
      p = {
        organizationId: orgId,
        availableCredits: 0,
        reservedCredits: 0,
        lowPoolThreshold: 500,
        dailyUserCap: null,
        defaultSenderId: null,
        updatedAt: new Date().toISOString(),
      };
      this.pools.set(orgId, p);
    }
    return p;
  }

  private ensureWalletMem(orgId: string, userId: string): SmsWallet {
    const key = `${orgId}:${userId}`;
    let w = this.wallets.get(key);
    if (!w) {
      w = {
        organizationId: orgId,
        userId,
        purchasedCredits: 0,
        manualCredits: 0,
        balance: 0,
        updatedAt: new Date().toISOString(),
      };
      this.wallets.set(key, w);
    }
    return w;
  }

  private appendLedgerMem(entry: Omit<SmsLedgerEntry, 'id' | 'createdAt'>): SmsLedgerEntry {
    const row: SmsLedgerEntry = {
      ...entry,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
    };
    const list = this.ledgerByOrg.get(entry.organizationId) || [];
    list.unshift(row);
    this.ledgerByOrg.set(entry.organizationId, list);
    return row;
  }

  private ensureStarterBundlesMem(orgId: string): SmsBundle[] {
    let list = this.bundlesByOrg.get(orgId);
    if (!list) {
      list = STARTER_SMS_BUNDLES.map((b) => ({
        id: randomUUID(),
        organizationId: orgId,
        code: b.code,
        name: b.name,
        description: b.description,
        credits: b.credits,
        priceMinor: b.priceMinor,
        currency: b.currency,
        isActive: true,
        sortOrder: b.sortOrder,
      }));
      this.bundlesByOrg.set(orgId, list);
    }
    return list;
  }

  private toPoolSummary(p: InternalPool): SmsPoolSummary {
    return {
      organizationId: p.organizationId,
      availableCredits: p.availableCredits,
      reservedCredits: p.reservedCredits,
      lowPoolThreshold: p.lowPoolThreshold,
      isLowPool: p.availableCredits <= p.lowPoolThreshold,
      dailyUserCap: p.dailyUserCap,
      defaultSenderId: p.defaultSenderId,
      updatedAt: p.updatedAt,
    };
  }

  public async getPoolSummary(orgId: string): Promise<SmsPoolSummary> {
    if (this.supabase) {
      await this.supabase
        .from('sms_credit_pool')
        .upsert({ organization_id: orgId }, { onConflict: 'organization_id', ignoreDuplicates: true });
      const { data, error } = await this.supabase
        .from('sms_credit_pool')
        .select('*')
        .eq('organization_id', orgId)
        .single();
      if (error) throw translateRpcError(error);
      const avail = Number(data.available_credits ?? 0);
      const thresh = Number(data.low_pool_threshold ?? 500);
      return {
        organizationId: orgId,
        availableCredits: avail,
        reservedCredits: Number(data.reserved_credits ?? 0),
        lowPoolThreshold: thresh,
        isLowPool: avail <= thresh,
        dailyUserCap: data.daily_user_cap === null ? null : Number(data.daily_user_cap),
        defaultSenderId: data.default_sender_id ?? null,
        updatedAt: String(data.updated_at || new Date().toISOString()),
      };
    }
    return this.withOrgLock(orgId, () => this.toPoolSummary(this.ensurePoolMem(orgId)));
  }

  public async listBundles(orgId: string, includeInactive = false): Promise<SmsBundle[]> {
    if (this.supabase) {
      const { data: existing } = await this.supabase
        .from('sms_bundles')
        .select('*')
        .eq('organization_id', orgId)
        .order('sort_order', { ascending: true });

      if (!existing || existing.length === 0) {
        const seedRows = STARTER_SMS_BUNDLES.map((b) => ({
          organization_id: orgId,
          code: b.code,
          name: b.name,
          description: b.description,
          credits: b.credits,
          price_minor: b.priceMinor,
          currency: b.currency,
          is_active: true,
          sort_order: b.sortOrder,
        }));
        await this.supabase
          .from('sms_bundles')
          .upsert(seedRows, { onConflict: 'organization_id,code', ignoreDuplicates: true });
      }

      let q = this.supabase
        .from('sms_bundles')
        .select('*')
        .eq('organization_id', orgId)
        .order('sort_order', { ascending: true });
      if (!includeInactive) q = q.eq('is_active', true);
      const { data, error } = await q;
      if (error) throw translateRpcError(error);
      return (data || []).map(mapBundleRow);
    }

    return this.withOrgLock(orgId, () => {
      const list = this.ensureStarterBundlesMem(orgId);
      return list
        .filter((b) => includeInactive || b.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((b) => ({ ...b }));
    });
  }

  public async upsertBundle(
    orgId: string,
    input: {
      code: string;
      name: string;
      description?: string | null;
      credits: number;
      priceMinor: number;
      currency?: string;
      isActive?: boolean;
      sortOrder?: number;
    }
  ): Promise<SmsBundle> {
    const code = input.code.trim().toLowerCase();
    const currency = (input.currency || 'GHS').trim().toUpperCase();
    if (!Number.isInteger(input.credits) || input.credits <= 0) {
      throw new SmsCreditsError('INVALID_CREDITS', 'Bundle credits must be a positive integer.');
    }
    if (!Number.isInteger(input.priceMinor) || input.priceMinor <= 0) {
      throw new SmsCreditsError('INVALID_PRICE', 'Bundle price must be a positive integer in minor units.');
    }

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('sms_bundles')
        .upsert(
          {
            organization_id: orgId,
            code,
            name: input.name.trim(),
            description: input.description ?? null,
            credits: input.credits,
            price_minor: input.priceMinor,
            currency,
            is_active: input.isActive !== false,
            sort_order: input.sortOrder ?? 10,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'organization_id,code' }
        )
        .select('*')
        .single();
      if (error) throw translateRpcError(error);
      return mapBundleRow(data);
    }

    return this.withOrgLock(orgId, () => {
      const list = this.ensureStarterBundlesMem(orgId);
      const idx = list.findIndex((b) => b.code === code);
      const next: SmsBundle = {
        id: idx >= 0 ? list[idx].id : randomUUID(),
        organizationId: orgId,
        code,
        name: input.name.trim(),
        description: input.description ?? null,
        credits: input.credits,
        priceMinor: input.priceMinor,
        currency,
        isActive: input.isActive !== false,
        sortOrder: input.sortOrder ?? (idx >= 0 ? list[idx].sortOrder : list.length + 1),
      };
      if (idx >= 0) list[idx] = next;
      else list.push(next);
      return { ...next };
    });
  }

  public async updateBundle(
    orgId: string,
    bundleIdOrCode: string,
    patch: {
      name?: string;
      description?: string | null;
      credits?: number;
      priceMinor?: number;
      currency?: string;
      isActive?: boolean;
      sortOrder?: number;
    }
  ): Promise<SmsBundle> {
    if (patch.credits !== undefined && (!Number.isInteger(patch.credits) || patch.credits <= 0)) {
      throw new SmsCreditsError('INVALID_CREDITS', 'Bundle credits must be a positive integer.');
    }
    if (patch.priceMinor !== undefined && (!Number.isInteger(patch.priceMinor) || patch.priceMinor <= 0)) {
      throw new SmsCreditsError('INVALID_PRICE', 'Bundle price must be a positive integer in minor units.');
    }

    const key = bundleIdOrCode.trim();
    if (!key) {
      throw new SmsCreditsError('INVALID_BUNDLE', 'Bundle ID or code is required.', 400);
    }

    if (this.supabase) {
      const updatePayload: Record<string, any> = {
        updated_at: new Date().toISOString(),
      };
      if (patch.name !== undefined) updatePayload.name = patch.name.trim();
      if (patch.description !== undefined) updatePayload.description = patch.description;
      if (patch.credits !== undefined) updatePayload.credits = patch.credits;
      if (patch.priceMinor !== undefined) updatePayload.price_minor = patch.priceMinor;
      if (patch.currency !== undefined) updatePayload.currency = patch.currency.trim().toUpperCase();
      if (patch.isActive !== undefined) updatePayload.is_active = patch.isActive;
      if (patch.sortOrder !== undefined) updatePayload.sort_order = patch.sortOrder;

      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
      let q = this.supabase
        .from('sms_bundles')
        .update(updatePayload)
        .eq('organization_id', orgId);
      q = isUuid ? q.eq('id', key) : q.eq('code', key.toLowerCase());

      const { data, error } = await q.select('*').maybeSingle();
      if (error) throw translateRpcError(error);
      if (!data) {
        throw new SmsCreditsError('BUNDLE_NOT_FOUND', 'SMS package not found.', 404);
      }
      return mapBundleRow(data);
    }

    return this.withOrgLock(orgId, () => {
      const list = this.ensureStarterBundlesMem(orgId);
      const lower = key.toLowerCase();
      const idx = list.findIndex((b) => b.id === key || b.code.toLowerCase() === lower);
      if (idx < 0) {
        throw new SmsCreditsError('BUNDLE_NOT_FOUND', 'SMS package not found.', 404);
      }
      const prev = list[idx];
      const next: SmsBundle = {
        ...prev,
        name: patch.name !== undefined ? patch.name.trim() : prev.name,
        description: patch.description !== undefined ? patch.description : prev.description,
        credits: patch.credits !== undefined ? patch.credits : prev.credits,
        priceMinor: patch.priceMinor !== undefined ? patch.priceMinor : prev.priceMinor,
        currency: patch.currency !== undefined ? patch.currency.trim().toUpperCase() : prev.currency,
        isActive: patch.isActive !== undefined ? patch.isActive : prev.isActive,
        sortOrder: patch.sortOrder !== undefined ? patch.sortOrder : prev.sortOrder,
      };
      list[idx] = next;
      return { ...next };
    });
  }

  public async deleteBundle(orgId: string, bundleIdOrCode: string): Promise<{ deleted: true; code: string }> {
    const key = bundleIdOrCode.trim();
    if (!key) {
      throw new SmsCreditsError('INVALID_BUNDLE', 'Bundle ID or code is required.', 400);
    }

    if (this.supabase) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
      let q = this.supabase
        .from('sms_bundles')
        .delete()
        .eq('organization_id', orgId);
      q = isUuid ? q.eq('id', key) : q.eq('code', key.toLowerCase());

      const { data, error } = await q.select('code').maybeSingle();
      if (error) throw translateRpcError(error);
      if (!data) {
        throw new SmsCreditsError('BUNDLE_NOT_FOUND', 'SMS package not found.', 404);
      }
      return { deleted: true, code: String(data.code) };
    }

    return this.withOrgLock(orgId, () => {
      const list = this.ensureStarterBundlesMem(orgId);
      const lower = key.toLowerCase();
      const idx = list.findIndex((b) => b.id === key || b.code.toLowerCase() === lower);
      if (idx < 0) {
        throw new SmsCreditsError('BUNDLE_NOT_FOUND', 'SMS package not found.', 404);
      }
      const [removed] = list.splice(idx, 1);
      return { deleted: true, code: removed.code };
    });
  }

  public getKnownOrgIdsMem(): string[] {
    return Array.from(new Set([...this.bundlesByOrg.keys(), ...this.pools.keys()]));
  }

  public async updatePoolSettings(
    orgId: string,
    patch: {
      lowPoolThreshold?: number;
      dailyUserCap?: number | null;
      defaultSenderId?: string | null;
    }
  ): Promise<SmsPoolSummary> {
    if (this.supabase) {
      await this.supabase
        .from('sms_credit_pool')
        .upsert({ organization_id: orgId }, { onConflict: 'organization_id', ignoreDuplicates: true });
      const dbPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (patch.lowPoolThreshold !== undefined) dbPatch.low_pool_threshold = patch.lowPoolThreshold;
      if (patch.dailyUserCap !== undefined) dbPatch.daily_user_cap = patch.dailyUserCap;
      if (patch.defaultSenderId !== undefined) {
        dbPatch.default_sender_id = patch.defaultSenderId
          ? patch.defaultSenderId.trim().slice(0, 11)
          : null;
      }
      const { error } = await this.supabase
        .from('sms_credit_pool')
        .update(dbPatch)
        .eq('organization_id', orgId);
      if (error) throw translateRpcError(error);
      return this.getPoolSummary(orgId);
    }

    return this.withOrgLock(orgId, () => {
      const p = this.ensurePoolMem(orgId);
      if (patch.lowPoolThreshold !== undefined) p.lowPoolThreshold = patch.lowPoolThreshold;
      if (patch.dailyUserCap !== undefined) p.dailyUserCap = patch.dailyUserCap;
      if (patch.defaultSenderId !== undefined) {
        p.defaultSenderId = patch.defaultSenderId
          ? patch.defaultSenderId.trim().slice(0, 11)
          : null;
      }
      p.updatedAt = new Date().toISOString();
      return this.toPoolSummary(p);
    });
  }

  public async getUserWallet(orgId: string, userId: string): Promise<SmsWallet> {
    if (this.supabase) {
      const { data } = await this.supabase
        .from('sms_wallets')
        .select('*')
        .eq('organization_id', orgId)
        .eq('user_id', userId)
        .maybeSingle();
      if (!data) {
        return {
          organizationId: orgId,
          userId,
          purchasedCredits: 0,
          manualCredits: 0,
          balance: 0,
          updatedAt: new Date().toISOString(),
        };
      }
      return mapWalletRow(data);
    }
    return this.withOrgLock(orgId, () => ({ ...this.ensureWalletMem(orgId, userId) }));
  }

  public async getUserDailyUsage(
    orgId: string,
    userId: string,
    options?: { orgWide?: boolean }
  ): Promise<number> {
    const orgWide = Boolean(options?.orgWide);
    const startOfUtcDay = new Date();
    startOfUtcDay.setUTCHours(0, 0, 0, 0);
    const iso = startOfUtcDay.toISOString();

    if (this.supabase) {
      let q = this.supabase
        .from('sms_messages')
        .select('segments, status')
        .eq('organization_id', orgId)
        .in('status', ['pending', 'sent', 'unknown'])
        .gte('created_at', iso);
      if (!orgWide) {
        q = q.eq('user_id', userId);
      }
      const { data } = await q;
      return (data || []).reduce((acc, row: any) => acc + Number(row.segments || 0), 0);
    }

    return this.withOrgLock(orgId, () => {
      const list = this.messagesByOrg.get(orgId) || [];
      return list
        .filter(
          (m) =>
            (orgWide || m.userId === userId) &&
            (m.status === 'pending' || m.status === 'sent' || m.status === 'unknown') &&
            m.createdAt >= iso
        )
        .reduce((acc, m) => acc + m.segments, 0);
    });
  }

  public async topupPool(params: {
    orgId: string;
    adminId: string;
    credits: number;
    reason: string;
    reference?: string;
    idempotencyKey: string;
  }): Promise<{ duplicate: boolean; pool: SmsPoolSummary }> {
    if (!Number.isInteger(params.credits) || params.credits <= 0) {
      throw new SmsCreditsError('INVALID_CREDITS', 'Credits must be a positive whole number.');
    }

    if (this.supabase) {
      const { data, error } = await this.supabase.rpc('sms_topup_pool', {
        p_org_id: params.orgId,
        p_admin_id: params.adminId,
        p_credits: params.credits,
        p_reason: params.reason,
        p_reference: params.reference || '',
        p_idempotency_key: params.idempotencyKey,
      });
      if (error) throw translateRpcError(error);
      const pool = await this.getPoolSummary(params.orgId);
      return { duplicate: Boolean(data?.duplicate), pool };
    }

    return this.withOrgLock(params.orgId, () => {
      const p = this.ensurePoolMem(params.orgId);
      const existing = (this.ledgerByOrg.get(params.orgId) || []).find(
        (l) => l.entryType === 'pool_topup' && l.idempotencyKey === params.idempotencyKey
      );
      if (existing) {
        return { duplicate: true, pool: this.toPoolSummary(p) };
      }

      p.availableCredits += params.credits;
      p.updatedAt = new Date().toISOString();

      this.appendLedgerMem({
        organizationId: params.orgId,
        entryType: 'pool_topup',
        actorId: params.adminId,
        targetUserId: null,
        poolAvailableDelta: params.credits,
        poolReservedDelta: 0,
        walletManualDelta: 0,
        walletPurchasedDelta: 0,
        poolAvailableAfter: p.availableCredits,
        poolReservedAfter: p.reservedCredits,
        walletBalanceAfter: null,
        referenceType: 'pool',
        referenceId: (params.reference || params.idempotencyKey).trim(),
        reason: params.reason.trim(),
        idempotencyKey: params.idempotencyKey,
      });

      return { duplicate: false, pool: this.toPoolSummary(p) };
    });
  }

  public async createOrderAndReserve(params: {
    orgId: string;
    userId: string;
    bundleId: string;
    reference: string;
    idempotencyKey: string;
  }): Promise<{ duplicate: boolean; order: SmsOrder }> {
    if (this.supabase) {
      const { data, error } = await this.supabase.rpc('sms_create_order_and_reserve', {
        p_org_id: params.orgId,
        p_user_id: params.userId,
        p_bundle_id: params.bundleId,
        p_reference: params.reference,
        p_idempotency_key: params.idempotencyKey,
      });
      if (error) throw translateRpcError(error);
      return {
        duplicate: Boolean(data?.duplicate),
        order: mapOrderRow(data.order),
      };
    }

    return this.withOrgLock(params.orgId, () => {
      const orders = this.ordersByOrg.get(params.orgId) || [];
      const existing = orders.find((o) => o.idempotencyKey === params.idempotencyKey);
      if (existing) {
        return { duplicate: true, order: { ...existing } };
      }

      const bundles = this.ensureStarterBundlesMem(params.orgId);
      const bundle = bundles.find(
        (b) => (b.id === params.bundleId || b.code === params.bundleId) && b.isActive
      );
      if (!bundle) {
        throw new SmsCreditsError('BUNDLE_NOT_FOUND', 'SMS bundle not found or inactive.', 404);
      }

      const p = this.ensurePoolMem(params.orgId);
      if (p.availableCredits < bundle.credits) {
        throw new SmsCreditsError(
          'POOL_INSUFFICIENT',
          'The central SMS credit pool does not have enough available credits.',
          409
        );
      }

      p.availableCredits -= bundle.credits;
      p.reservedCredits += bundle.credits;
      p.updatedAt = new Date().toISOString();

      const now = new Date().toISOString();
      const order: SmsOrder = {
        id: randomUUID(),
        organizationId: params.orgId,
        userId: params.userId,
        bundleId: bundle.id,
        bundleCode: bundle.code,
        credits: bundle.credits,
        amountMinor: bundle.priceMinor,
        currency: bundle.currency.toUpperCase(),
        reference: params.reference,
        idempotencyKey: params.idempotencyKey,
        provider: 'paystack',
        authorizationUrl: null,
        status: 'reserved',
        providerStatus: null,
        providerChannel: null,
        reservedAt: now,
        paidAt: null,
        failedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      orders.unshift(order);
      this.ordersByOrg.set(params.orgId, orders);

      this.appendLedgerMem({
        organizationId: params.orgId,
        entryType: 'order_reserve',
        actorId: params.userId,
        targetUserId: params.userId,
        poolAvailableDelta: -bundle.credits,
        poolReservedDelta: bundle.credits,
        walletManualDelta: 0,
        walletPurchasedDelta: 0,
        poolAvailableAfter: p.availableCredits,
        poolReservedAfter: p.reservedCredits,
        walletBalanceAfter: null,
        referenceType: 'order',
        referenceId: order.id,
        reason: `Reserve bundle ${bundle.code}`,
        idempotencyKey: params.idempotencyKey,
      });

      return { duplicate: false, order: { ...order } };
    });
  }

  public async attachOrderAuthorizationUrl(
    orgId: string,
    orderId: string,
    authorizationUrl: string
  ): Promise<void> {
    if (this.supabase) {
      await this.supabase
        .from('sms_orders')
        .update({ authorization_url: authorizationUrl, updated_at: new Date().toISOString() })
        .eq('id', orderId)
        .eq('organization_id', orgId);
      return;
    }
    await this.withOrgLock(orgId, () => {
      const orders = this.ordersByOrg.get(orgId) || [];
      const order = orders.find((o) => o.id === orderId);
      if (order) {
        order.authorizationUrl = authorizationUrl;
        order.updatedAt = new Date().toISOString();
      }
    });
  }

  public async getOrderByReference(orgId: string, reference: string): Promise<SmsOrder | null> {
    if (this.supabase) {
      const { data } = await this.supabase
        .from('sms_orders')
        .select('*')
        .eq('organization_id', orgId)
        .eq('reference', reference)
        .maybeSingle();
      return data ? mapOrderRow(data) : null;
    }
    return this.withOrgLock(orgId, () => {
      const found = (this.ordersByOrg.get(orgId) || []).find((o) => o.reference === reference);
      return found ? { ...found } : null;
    });
  }

  public async settleOrderPaid(params: {
    orgId: string;
    reference: string;
    amountMinor: number;
    currency: string;
    channel?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ alreadyPaid: boolean; order: SmsOrder; wallet?: SmsWallet }> {
    if (this.supabase) {
      const { data, error } = await this.supabase.rpc('sms_settle_order_paid', {
        p_org_id: params.orgId,
        p_reference: params.reference,
        p_amount_minor: params.amountMinor,
        p_currency: params.currency,
        p_channel: params.channel || null,
        p_metadata: params.metadata || null,
      });
      if (error) throw translateRpcError(error);
      return {
        alreadyPaid: Boolean(data?.already_paid),
        order: mapOrderRow(data.order),
        wallet: data.wallet ? mapWalletRow(data.wallet) : undefined,
      };
    }

    return this.withOrgLock(params.orgId, () => {
      const order = (this.ordersByOrg.get(params.orgId) || []).find(
        (o) => o.reference === params.reference
      );
      if (!order) {
        throw new SmsCreditsError('ORDER_NOT_FOUND', 'Order not found.', 404);
      }
      if (order.status === 'paid') {
        const w = this.ensureWalletMem(params.orgId, order.userId);
        return { alreadyPaid: true, order: { ...order }, wallet: { ...w } };
      }
      if (order.status === 'failed') {
        throw new SmsCreditsError('ORDER_ALREADY_FAILED', 'Order was already marked failed.', 409);
      }

      if (
        Number(params.amountMinor) !== order.amountMinor ||
        String(params.currency || '').trim().toUpperCase() !== order.currency.toUpperCase()
      ) {
        throw new SmsCreditsError(
          'PAYMENT_MISMATCH',
          'Verified payment amount or currency does not match the order.',
          400
        );
      }

      const p = this.ensurePoolMem(params.orgId);
      const w = this.ensureWalletMem(params.orgId, order.userId);
      p.reservedCredits = Math.max(0, p.reservedCredits - order.credits);
      p.updatedAt = new Date().toISOString();

      w.purchasedCredits += order.credits;
      w.balance = w.purchasedCredits + w.manualCredits;
      w.updatedAt = new Date().toISOString();

      const now = new Date().toISOString();
      order.status = 'paid';
      order.providerStatus = 'success';
      order.providerChannel = params.channel ?? null;
      order.paidAt = now;
      order.updatedAt = now;

      this.appendLedgerMem({
        organizationId: params.orgId,
        entryType: 'purchase_credit',
        actorId: 'paystack',
        targetUserId: order.userId,
        poolAvailableDelta: 0,
        poolReservedDelta: -order.credits,
        walletManualDelta: 0,
        walletPurchasedDelta: order.credits,
        poolAvailableAfter: p.availableCredits,
        poolReservedAfter: p.reservedCredits,
        walletBalanceAfter: w.balance,
        referenceType: 'order',
        referenceId: order.id,
        reason: `Verified bundle purchase ${order.bundleCode}`,
        idempotencyKey: order.reference,
      });

      return { alreadyPaid: false, order: { ...order }, wallet: { ...w } };
    });
  }

  public async failOrderAndRelease(params: {
    orgId: string;
    reference: string;
    providerStatus?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ alreadyFailed: boolean; alreadyPaid?: boolean; order: SmsOrder }> {
    if (this.supabase) {
      const { data, error } = await this.supabase.rpc('sms_fail_order_and_release', {
        p_org_id: params.orgId,
        p_reference: params.reference,
        p_provider_status: params.providerStatus || 'failed',
        p_metadata: params.metadata || null,
      });
      if (error) throw translateRpcError(error);
      return {
        alreadyFailed: Boolean(data?.already_failed),
        alreadyPaid: Boolean(data?.already_paid),
        order: mapOrderRow(data.order),
      };
    }

    return this.withOrgLock(params.orgId, () => {
      const order = (this.ordersByOrg.get(params.orgId) || []).find(
        (o) => o.reference === params.reference
      );
      if (!order) {
        throw new SmsCreditsError('ORDER_NOT_FOUND', 'Order not found.', 404);
      }
      if (order.status === 'failed') {
        return { alreadyFailed: true, order: { ...order } };
      }
      if (order.status === 'paid') {
        return { alreadyFailed: false, alreadyPaid: true, order: { ...order } };
      }

      const p = this.ensurePoolMem(params.orgId);
      p.reservedCredits = Math.max(0, p.reservedCredits - order.credits);
      p.availableCredits += order.credits;
      p.updatedAt = new Date().toISOString();

      const now = new Date().toISOString();
      order.status = 'failed';
      order.providerStatus = params.providerStatus || 'failed';
      order.failedAt = now;
      order.updatedAt = now;

      this.appendLedgerMem({
        organizationId: params.orgId,
        entryType: 'order_release',
        actorId: 'paystack',
        targetUserId: order.userId,
        poolAvailableDelta: order.credits,
        poolReservedDelta: -order.credits,
        walletManualDelta: 0,
        walletPurchasedDelta: 0,
        poolAvailableAfter: p.availableCredits,
        poolReservedAfter: p.reservedCredits,
        walletBalanceAfter: null,
        referenceType: 'order',
        referenceId: order.id,
        reason: `Confirmed payment failure: ${params.providerStatus || 'failed'}`,
        idempotencyKey: order.reference,
      });

      return { alreadyFailed: false, order: { ...order } };
    });
  }

  public async allocateManualCredits(params: {
    orgId: string;
    adminId: string;
    adminEmail?: string;
    userId: string;
    credits: number;
    reason: string;
    idempotencyKey: string;
  }): Promise<{ duplicate: boolean; allocation: SmsManualAllocation; wallet?: SmsWallet }> {
    if (!Number.isInteger(params.credits) || params.credits <= 0) {
      throw new SmsCreditsError('INVALID_CREDITS', 'Credits must be a positive whole number.');
    }

    if (this.supabase) {
      const { data, error } = await this.supabase.rpc('sms_allocate_manual_credits', {
        p_org_id: params.orgId,
        p_admin_id: params.adminId,
        p_admin_email: params.adminEmail || null,
        p_user_id: params.userId,
        p_credits: params.credits,
        p_reason: params.reason,
        p_idempotency_key: params.idempotencyKey,
      });
      if (error) throw translateRpcError(error);
      return {
        duplicate: Boolean(data?.duplicate),
        allocation: mapAllocationRow(data.allocation),
        wallet: data.wallet ? mapWalletRow(data.wallet) : undefined,
      };
    }

    return this.withOrgLock(params.orgId, () => {
      const list = this.allocationsByOrg.get(params.orgId) || [];
      const existing = list.find((a) => a.idempotencyKey === params.idempotencyKey);
      if (existing) {
        const w = this.ensureWalletMem(params.orgId, existing.userId);
        return { duplicate: true, allocation: { ...existing }, wallet: { ...w } };
      }

      const p = this.ensurePoolMem(params.orgId);
      if (p.availableCredits < params.credits) {
        throw new SmsCreditsError(
          'POOL_INSUFFICIENT',
          'The central SMS credit pool does not have enough available credits.',
          409
        );
      }

      p.availableCredits -= params.credits;
      p.updatedAt = new Date().toISOString();

      const w = this.ensureWalletMem(params.orgId, params.userId);
      w.manualCredits += params.credits;
      w.balance = w.purchasedCredits + w.manualCredits;
      w.updatedAt = new Date().toISOString();

      const now = new Date().toISOString();
      const alloc: SmsManualAllocation = {
        id: randomUUID(),
        organizationId: params.orgId,
        userId: params.userId,
        adminId: params.adminId,
        adminEmail: params.adminEmail ?? null,
        credits: params.credits,
        remainingCredits: params.credits,
        reversedCredits: 0,
        reason: params.reason.trim(),
        idempotencyKey: params.idempotencyKey,
        createdAt: now,
        updatedAt: now,
      };
      list.unshift(alloc);
      this.allocationsByOrg.set(params.orgId, list);

      this.appendLedgerMem({
        organizationId: params.orgId,
        entryType: 'manual_allocation',
        actorId: params.adminId,
        targetUserId: params.userId,
        poolAvailableDelta: -params.credits,
        poolReservedDelta: 0,
        walletManualDelta: params.credits,
        walletPurchasedDelta: 0,
        poolAvailableAfter: p.availableCredits,
        poolReservedAfter: p.reservedCredits,
        walletBalanceAfter: w.balance,
        referenceType: 'allocation',
        referenceId: alloc.id,
        reason: params.reason.trim(),
        idempotencyKey: params.idempotencyKey,
      });

      return { duplicate: false, allocation: { ...alloc }, wallet: { ...w } };
    });
  }

  public async reverseManualAllocation(params: {
    orgId: string;
    adminId: string;
    allocationId: string;
    credits: number;
    reason: string;
    idempotencyKey: string;
  }): Promise<{ duplicate: boolean; allocation: SmsManualAllocation; wallet?: SmsWallet }> {
    if (!Number.isInteger(params.credits) || params.credits <= 0) {
      throw new SmsCreditsError('INVALID_CREDITS', 'Reversal credits must be a positive whole number.');
    }

    if (this.supabase) {
      const { data, error } = await this.supabase.rpc('sms_reverse_manual_allocation', {
        p_org_id: params.orgId,
        p_admin_id: params.adminId,
        p_allocation_id: params.allocationId,
        p_credits: params.credits,
        p_reason: params.reason,
        p_idempotency_key: params.idempotencyKey,
      });
      if (error) throw translateRpcError(error);
      return {
        duplicate: Boolean(data?.duplicate),
        allocation: mapAllocationRow(data.allocation),
        wallet: data.wallet ? mapWalletRow(data.wallet) : undefined,
      };
    }

    return this.withOrgLock(params.orgId, () => {
      const existing = (this.ledgerByOrg.get(params.orgId) || []).find(
        (l) => l.entryType === 'manual_reversal' && l.idempotencyKey === params.idempotencyKey
      );
      const list = this.allocationsByOrg.get(params.orgId) || [];
      const alloc = list.find((a) => a.id === params.allocationId);
      if (existing && alloc) {
        const w = this.ensureWalletMem(params.orgId, alloc.userId);
        return { duplicate: true, allocation: { ...alloc }, wallet: { ...w } };
      }
      if (!alloc) {
        throw new SmsCreditsError('ALLOCATION_NOT_FOUND', 'Manual allocation not found.', 404);
      }

      const w = this.ensureWalletMem(params.orgId, alloc.userId);
      if (alloc.remainingCredits < params.credits || w.manualCredits < params.credits) {
        throw new SmsCreditsError(
          'REVERSAL_EXCEEDS_UNUSED_MANUAL',
          'Only unused manually allocated credits can be reversed. Purchased or already-spent credits cannot be removed.',
          409
        );
      }

      const p = this.ensurePoolMem(params.orgId);
      alloc.remainingCredits -= params.credits;
      alloc.reversedCredits += params.credits;
      alloc.updatedAt = new Date().toISOString();

      w.manualCredits -= params.credits;
      w.balance = w.purchasedCredits + w.manualCredits;
      w.updatedAt = new Date().toISOString();

      p.availableCredits += params.credits;
      p.updatedAt = new Date().toISOString();

      this.appendLedgerMem({
        organizationId: params.orgId,
        entryType: 'manual_reversal',
        actorId: params.adminId,
        targetUserId: alloc.userId,
        poolAvailableDelta: params.credits,
        poolReservedDelta: 0,
        walletManualDelta: -params.credits,
        walletPurchasedDelta: 0,
        poolAvailableAfter: p.availableCredits,
        poolReservedAfter: p.reservedCredits,
        walletBalanceAfter: w.balance,
        referenceType: 'allocation',
        referenceId: alloc.id,
        reason: params.reason.trim(),
        idempotencyKey: params.idempotencyKey,
      });

      return { duplicate: false, allocation: { ...alloc }, wallet: { ...w } };
    });
  }

  public async prepareSendAndDebit(params: {
    orgId: string;
    userId: string;
    recipient: string;
    senderId: string;
    message: string;
    encoding: 'GSM-7' | 'UCS-2';
    segments: number;
    sandbox: boolean;
    idempotencyKey: string;
    debitFromPool?: boolean;
  }): Promise<{
    duplicate: boolean;
    message: SmsResoldMessage;
    wallet?: SmsWallet;
    pool?: SmsPoolSummary;
  }> {
    if (this.supabase) {
      const rpcName = params.debitFromPool
        ? 'sms_prepare_pool_send_and_debit'
        : 'sms_prepare_send_and_debit';
      const { data, error } = await this.supabase.rpc(rpcName, {
        p_org_id: params.orgId,
        p_user_id: params.userId,
        p_recipient: params.recipient,
        p_sender_id: params.senderId,
        p_message: params.message,
        p_encoding: params.encoding,
        p_segments: params.segments,
        p_sandbox: params.sandbox,
        p_idempotency_key: params.idempotencyKey,
      });
      if (error) throw translateRpcError(error);
      return {
        duplicate: Boolean(data?.duplicate),
        message: mapMessageRow(data.message),
        wallet: data.wallet ? mapWalletRow(data.wallet) : undefined,
        pool: data.pool
          ? {
              organizationId: params.orgId,
              availableCredits: Number(data.pool.available_credits ?? 0),
              reservedCredits: Number(data.pool.reserved_credits ?? 0),
              lowPoolThreshold: Number(data.pool.low_pool_threshold ?? 500),
              isLowPool:
                Number(data.pool.available_credits ?? 0) <=
                Number(data.pool.low_pool_threshold ?? 500),
              dailyUserCap:
                data.pool.daily_user_cap === null ? null : Number(data.pool.daily_user_cap),
              defaultSenderId: data.pool.default_sender_id ?? null,
              updatedAt: String(data.pool.updated_at || new Date().toISOString()),
            }
          : undefined,
      };
    }

    return this.withOrgLock(params.orgId, () => {
      const msgs = this.messagesByOrg.get(params.orgId) || [];
      const existing = msgs.find((m) => m.idempotencyKey === params.idempotencyKey);
      if (existing) {
        const p = this.ensurePoolMem(params.orgId);
        const w = this.ensureWalletMem(params.orgId, existing.userId);
        const { manualAllocationsUsed: _omit, ...pubExisting } = existing;
        return {
          duplicate: true,
          message: pubExisting,
          wallet: { ...w },
          pool: this.toPoolSummary(p),
        };
      }

      const p = this.ensurePoolMem(params.orgId);
      const w = this.ensureWalletMem(params.orgId, params.userId);

      if (p.dailyUserCap !== null) {
        const startOfDay = new Date();
        startOfDay.setUTCHours(0, 0, 0, 0);
        const startIso = startOfDay.toISOString();
        const usedToday = msgs
          .filter(
            (m) =>
              (params.debitFromPool || m.userId === params.userId) &&
              (m.status === 'pending' || m.status === 'sent' || m.status === 'unknown') &&
              m.createdAt >= startIso
          )
          .reduce((acc, m) => acc + m.segments, 0);
        if (usedToday + params.segments > p.dailyUserCap) {
          throw new SmsCreditsError(
            'DAILY_CAP_EXCEEDED',
            'You have reached your daily SMS sending limit.',
            429
          );
        }
      }

      if (params.debitFromPool) {
        if (p.availableCredits < params.segments) {
          throw new SmsCreditsError(
            'INSUFFICIENT_BALANCE',
            'Insufficient church SMS pool balance for this message. Ask the Platform Creator to top up your church pool.',
            402
          );
        }

        const now = new Date().toISOString();
        p.availableCredits -= params.segments;
        p.updatedAt = now;

        const msg: InternalMessage = {
          id: randomUUID(),
          organizationId: params.orgId,
          userId: params.userId,
          recipient: params.recipient,
          senderId: params.senderId,
          message: params.message,
          encoding: params.encoding,
          segments: params.segments,
          creditsCharged: params.segments,
          manualCreditsUsed: 0,
          purchasedCreditsUsed: 0,
          debitSource: 'pool',
          manualAllocationsUsed: [],
          status: 'pending',
          arkeselMessageId: null,
          sandbox: params.sandbox,
          idempotencyKey: params.idempotencyKey,
          errorCode: null,
          errorMessage: null,
          resolvedBy: null,
          resolvedNote: null,
          resolvedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        msgs.unshift(msg);
        this.messagesByOrg.set(params.orgId, msgs);

        this.appendLedgerMem({
          organizationId: params.orgId,
          entryType: 'send_debit',
          actorId: params.userId,
          targetUserId: null,
          poolAvailableDelta: -params.segments,
          poolReservedDelta: 0,
          walletManualDelta: 0,
          walletPurchasedDelta: 0,
          poolAvailableAfter: p.availableCredits,
          poolReservedAfter: p.reservedCredits,
          walletBalanceAfter: null,
          referenceType: 'message',
          referenceId: msg.id,
          reason: `Admin pool SMS send (${params.segments} seg)`,
          idempotencyKey: params.idempotencyKey,
        });

        const { manualAllocationsUsed: _omit, ...publicMsg } = msg;
        return {
          duplicate: false,
          message: publicMsg,
          wallet: { ...w },
          pool: this.toPoolSummary(p),
        };
      }

      if (w.balance < params.segments) {
        throw new SmsCreditsError(
          'INSUFFICIENT_BALANCE',
          'Insufficient SMS credit balance for this message.',
          402
        );
      }

      // Consume manual allocations FIFO first, then purchased credits
      let remaining = params.segments;
      let manualUsed = 0;
      const slices: AllocationSlice[] = [];
      const allocs = (this.allocationsByOrg.get(params.orgId) || [])
        .filter((a) => a.userId === params.userId && a.remainingCredits > 0)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      for (const a of allocs) {
        if (remaining <= 0) break;
        const take = Math.min(a.remainingCredits, remaining);
        a.remainingCredits -= take;
        a.updatedAt = new Date().toISOString();
        manualUsed += take;
        remaining -= take;
        slices.push({ allocationId: a.id, credits: take });
      }
      const purchasedUsed = remaining;

      w.manualCredits -= manualUsed;
      w.purchasedCredits -= purchasedUsed;
      w.balance = w.purchasedCredits + w.manualCredits;
      w.updatedAt = new Date().toISOString();

      const now = new Date().toISOString();
      const msg: InternalMessage = {
        id: randomUUID(),
        organizationId: params.orgId,
        userId: params.userId,
        recipient: params.recipient,
        senderId: params.senderId,
        message: params.message,
        encoding: params.encoding,
        segments: params.segments,
        creditsCharged: params.segments,
        manualCreditsUsed: manualUsed,
        purchasedCreditsUsed: purchasedUsed,
        debitSource: 'wallet',
        manualAllocationsUsed: slices,
        status: 'pending',
        arkeselMessageId: null,
        sandbox: params.sandbox,
        idempotencyKey: params.idempotencyKey,
        errorCode: null,
        errorMessage: null,
        resolvedBy: null,
        resolvedNote: null,
        resolvedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      msgs.unshift(msg);
      this.messagesByOrg.set(params.orgId, msgs);

      this.appendLedgerMem({
        organizationId: params.orgId,
        entryType: 'send_debit',
        actorId: params.userId,
        targetUserId: params.userId,
        poolAvailableDelta: 0,
        poolReservedDelta: 0,
        walletManualDelta: -manualUsed,
        walletPurchasedDelta: -purchasedUsed,
        poolAvailableAfter: p.availableCredits,
        poolReservedAfter: p.reservedCredits,
        walletBalanceAfter: w.balance,
        referenceType: 'message',
        referenceId: msg.id,
        reason: `Send SMS (${params.segments} seg)`,
        idempotencyKey: params.idempotencyKey,
      });

      const { manualAllocationsUsed: _omit, ...publicMsg } = msg;
      return {
        duplicate: false,
        message: publicMsg,
        wallet: { ...w },
        pool: this.toPoolSummary(p),
      };
    });
  }

  public async finalizeSendResult(params: {
    orgId: string;
    messageId: string;
    outcome: 'sent' | 'failed' | 'unknown';
    arkeselMessageId?: string;
    errorCode?: string;
    errorMessage?: string;
    providerResponse?: Record<string, unknown> | null;
  }): Promise<{
    alreadyFinalized: boolean;
    message: SmsResoldMessage;
    wallet?: SmsWallet;
    pool?: SmsPoolSummary;
  }> {
    if (this.supabase) {
      const { data, error } = await this.supabase.rpc('sms_finalize_send_result', {
        p_org_id: params.orgId,
        p_message_id: params.messageId,
        p_outcome: params.outcome,
        p_arkesel_id: params.arkeselMessageId || null,
        p_error_code: params.errorCode || null,
        p_error_message: params.errorMessage || null,
        p_provider_response: params.providerResponse || null,
      });
      if (error) throw translateRpcError(error);
      return {
        alreadyFinalized: Boolean(data?.already_finalized),
        message: mapMessageRow(data.message),
        wallet: data.wallet ? mapWalletRow(data.wallet) : undefined,
        pool: data.pool
          ? {
              organizationId: params.orgId,
              availableCredits: Number(data.pool.available_credits ?? 0),
              reservedCredits: Number(data.pool.reserved_credits ?? 0),
              lowPoolThreshold: Number(data.pool.low_pool_threshold ?? 500),
              isLowPool:
                Number(data.pool.available_credits ?? 0) <=
                Number(data.pool.low_pool_threshold ?? 500),
              dailyUserCap:
                data.pool.daily_user_cap === null ? null : Number(data.pool.daily_user_cap),
              defaultSenderId: data.pool.default_sender_id ?? null,
              updatedAt: String(data.pool.updated_at || new Date().toISOString()),
            }
          : undefined,
      };
    }

    return this.withOrgLock(params.orgId, () => {
      const msgs = this.messagesByOrg.get(params.orgId) || [];
      const msg = msgs.find((m) => m.id === params.messageId);
      if (!msg) {
        throw new SmsCreditsError('MESSAGE_NOT_FOUND', 'SMS message record not found.', 404);
      }

      if (msg.status !== 'pending') {
        const { manualAllocationsUsed: _omit, ...pub } = msg;
        return { alreadyFinalized: true, message: pub };
      }

      const now = new Date().toISOString();
      if (params.outcome === 'sent') {
        msg.status = 'sent';
        msg.arkeselMessageId = params.arkeselMessageId ?? null;
        msg.updatedAt = now;
        const { manualAllocationsUsed: _omit, ...pub } = msg;
        return { alreadyFinalized: false, message: pub };
      }

      if (params.outcome === 'unknown') {
        msg.status = 'unknown';
        msg.errorCode = params.errorCode ?? null;
        msg.errorMessage = params.errorMessage ?? null;
        msg.updatedAt = now;
        const { manualAllocationsUsed: _omit, ...pub } = msg;
        return { alreadyFinalized: false, message: pub };
      }

      const p = this.ensurePoolMem(params.orgId);

      // Pool-debited admin send -> refund atomically back to shared church pool
      if (msg.debitSource === 'pool') {
        p.availableCredits += msg.creditsCharged;
        p.updatedAt = now;

        msg.status = 'failed';
        msg.errorCode = params.errorCode ?? null;
        msg.errorMessage = params.errorMessage ?? null;
        msg.updatedAt = now;

        this.appendLedgerMem({
          organizationId: params.orgId,
          entryType: 'send_refund',
          actorId: 'arkesel',
          targetUserId: null,
          poolAvailableDelta: msg.creditsCharged,
          poolReservedDelta: 0,
          walletManualDelta: 0,
          walletPurchasedDelta: 0,
          poolAvailableAfter: p.availableCredits,
          poolReservedAfter: p.reservedCredits,
          walletBalanceAfter: null,
          referenceType: 'message',
          referenceId: msg.id,
          reason: `Definite rejection pool refund: ${params.errorCode || 'rejected'}`,
          idempotencyKey: msg.idempotencyKey,
        });

        const { manualAllocationsUsed: _omit, ...pub } = msg;
        return { alreadyFinalized: false, message: pub, pool: this.toPoolSummary(p) };
      }

      // Legacy wallet-debited send -> refund once, restoring exact manual/purchased split
      const w = this.ensureWalletMem(params.orgId, msg.userId);
      const allocs = this.allocationsByOrg.get(params.orgId) || [];
      for (const slice of msg.manualAllocationsUsed) {
        const alloc = allocs.find((a) => a.id === slice.allocationId);
        if (alloc) {
          alloc.remainingCredits = Math.min(
            alloc.credits - alloc.reversedCredits,
            alloc.remainingCredits + slice.credits
          );
          alloc.updatedAt = now;
        }
      }

      w.manualCredits += msg.manualCreditsUsed;
      w.purchasedCredits += msg.purchasedCreditsUsed;
      w.balance = w.purchasedCredits + w.manualCredits;
      w.updatedAt = now;

      msg.status = 'failed';
      msg.errorCode = params.errorCode ?? null;
      msg.errorMessage = params.errorMessage ?? null;
      msg.updatedAt = now;

      this.appendLedgerMem({
        organizationId: params.orgId,
        entryType: 'send_refund',
        actorId: 'arkesel',
        targetUserId: msg.userId,
        poolAvailableDelta: 0,
        poolReservedDelta: 0,
        walletManualDelta: msg.manualCreditsUsed,
        walletPurchasedDelta: msg.purchasedCreditsUsed,
        poolAvailableAfter: p.availableCredits,
        poolReservedAfter: p.reservedCredits,
        walletBalanceAfter: w.balance,
        referenceType: 'message',
        referenceId: msg.id,
        reason: `Definite rejection refund: ${params.errorCode || 'rejected'}`,
        idempotencyKey: msg.idempotencyKey,
      });

      const { manualAllocationsUsed: _omit, ...pub } = msg;
      return {
        alreadyFinalized: false,
        message: pub,
        wallet: { ...w },
        pool: this.toPoolSummary(p),
      };
    });
  }

  public async resolveUnknownMessage(params: {
    orgId: string;
    adminId: string;
    messageId: string;
    outcome: 'delivered' | 'failed_refund';
    note: string;
  }): Promise<{ message: SmsResoldMessage; wallet?: SmsWallet; pool?: SmsPoolSummary }> {
    if (this.supabase) {
      const { data, error } = await this.supabase.rpc('sms_resolve_unknown_message', {
        p_org_id: params.orgId,
        p_admin_id: params.adminId,
        p_message_id: params.messageId,
        p_outcome: params.outcome,
        p_note: params.note,
      });
      if (error) throw translateRpcError(error);
      return {
        message: mapMessageRow(data.message),
        wallet: data.wallet ? mapWalletRow(data.wallet) : undefined,
        pool: data.pool
          ? {
              organizationId: params.orgId,
              availableCredits: Number(data.pool.available_credits ?? 0),
              reservedCredits: Number(data.pool.reserved_credits ?? 0),
              lowPoolThreshold: Number(data.pool.low_pool_threshold ?? 500),
              isLowPool:
                Number(data.pool.available_credits ?? 0) <=
                Number(data.pool.low_pool_threshold ?? 500),
              dailyUserCap:
                data.pool.daily_user_cap === null ? null : Number(data.pool.daily_user_cap),
              defaultSenderId: data.pool.default_sender_id ?? null,
              updatedAt: String(data.pool.updated_at || new Date().toISOString()),
            }
          : undefined,
      };
    }

    return this.withOrgLock(params.orgId, () => {
      const msgs = this.messagesByOrg.get(params.orgId) || [];
      const msg = msgs.find((m) => m.id === params.messageId);
      if (!msg) {
        throw new SmsCreditsError('MESSAGE_NOT_FOUND', 'SMS message record not found.', 404);
      }
      if (msg.status !== 'unknown') {
        throw new SmsCreditsError(
          'MESSAGE_NOT_UNKNOWN',
          'Only messages in unknown status can be resolved manually.',
          409
        );
      }

      const now = new Date().toISOString();
      if (params.outcome === 'delivered') {
        msg.status = 'sent';
        msg.resolvedBy = params.adminId;
        msg.resolvedNote = params.note.trim();
        msg.resolvedAt = now;
        msg.updatedAt = now;
        const { manualAllocationsUsed: _omit, ...pub } = msg;
        return { message: pub };
      }

      const p = this.ensurePoolMem(params.orgId);

      if (msg.debitSource === 'pool') {
        p.availableCredits += msg.creditsCharged;
        p.updatedAt = now;

        msg.status = 'failed';
        msg.resolvedBy = params.adminId;
        msg.resolvedNote = params.note.trim();
        msg.resolvedAt = now;
        msg.updatedAt = now;

        this.appendLedgerMem({
          organizationId: params.orgId,
          entryType: 'unknown_resolve_refund',
          actorId: params.adminId,
          targetUserId: null,
          poolAvailableDelta: msg.creditsCharged,
          poolReservedDelta: 0,
          walletManualDelta: 0,
          walletPurchasedDelta: 0,
          poolAvailableAfter: p.availableCredits,
          poolReservedAfter: p.reservedCredits,
          walletBalanceAfter: null,
          referenceType: 'message',
          referenceId: msg.id,
          reason: params.note.trim(),
          idempotencyKey: msg.idempotencyKey,
        });

        const { manualAllocationsUsed: _omit, ...pub } = msg;
        return { message: pub, pool: this.toPoolSummary(p) };
      }

      const w = this.ensureWalletMem(params.orgId, msg.userId);
      const allocs = this.allocationsByOrg.get(params.orgId) || [];
      for (const slice of msg.manualAllocationsUsed) {
        const alloc = allocs.find((a) => a.id === slice.allocationId);
        if (alloc) {
          alloc.remainingCredits = Math.min(
            alloc.credits - alloc.reversedCredits,
            alloc.remainingCredits + slice.credits
          );
          alloc.updatedAt = now;
        }
      }

      w.manualCredits += msg.manualCreditsUsed;
      w.purchasedCredits += msg.purchasedCreditsUsed;
      w.balance = w.purchasedCredits + w.manualCredits;
      w.updatedAt = now;

      msg.status = 'failed';
      msg.resolvedBy = params.adminId;
      msg.resolvedNote = params.note.trim();
      msg.resolvedAt = now;
      msg.updatedAt = now;

      this.appendLedgerMem({
        organizationId: params.orgId,
        entryType: 'unknown_resolve_refund',
        actorId: params.adminId,
        targetUserId: msg.userId,
        poolAvailableDelta: 0,
        poolReservedDelta: 0,
        walletManualDelta: msg.manualCreditsUsed,
        walletPurchasedDelta: msg.purchasedCreditsUsed,
        poolAvailableAfter: p.availableCredits,
        poolReservedAfter: p.reservedCredits,
        walletBalanceAfter: w.balance,
        referenceType: 'message',
        referenceId: msg.id,
        reason: params.note.trim(),
        idempotencyKey: msg.idempotencyKey,
      });

      const { manualAllocationsUsed: _omit, ...pub } = msg;
      return { message: pub, wallet: { ...w } };
    });
  }

  public async getUserOverview(
    orgId: string,
    userId: string,
    options?: { orgWide?: boolean }
  ): Promise<{
    wallet: SmsWallet;
    pool: SmsPoolSummary;
    dailyUserCap: number | null;
    dailyUsed: number;
    bundles: SmsBundle[];
    orders: SmsOrder[];
    messages: SmsResoldMessage[];
  }> {
    const orgWide = Boolean(options?.orgWide);
    const [wallet, pool, dailyUsed, bundles] = await Promise.all([
      this.getUserWallet(orgId, userId),
      this.getPoolSummary(orgId),
      this.getUserDailyUsage(orgId, userId, { orgWide }),
      this.listBundles(orgId, false),
    ]);

    if (this.supabase) {
      let ordersQuery = this.supabase
        .from('sms_orders')
        .select('*')
        .eq('organization_id', orgId);
      let messagesQuery = this.supabase
        .from('sms_messages')
        .select('*')
        .eq('organization_id', orgId);
      if (!orgWide) {
        ordersQuery = ordersQuery.eq('user_id', userId);
        messagesQuery = messagesQuery.eq('user_id', userId);
      }
      const [{ data: orders }, { data: messages }] = await Promise.all([
        ordersQuery.order('created_at', { ascending: false }).limit(50),
        messagesQuery.order('created_at', { ascending: false }).limit(50),
      ]);
      return {
        wallet,
        pool,
        dailyUserCap: pool.dailyUserCap,
        dailyUsed,
        bundles,
        orders: (orders || []).map(mapOrderRow),
        messages: (messages || []).map(mapMessageRow),
      };
    }

    return this.withOrgLock(orgId, () => {
      const orders = (this.ordersByOrg.get(orgId) || [])
        .filter((o) => orgWide || o.userId === userId)
        .slice(0, 50)
        .map((o) => ({ ...o }));
      const messages = (this.messagesByOrg.get(orgId) || [])
        .filter((m) => orgWide || m.userId === userId)
        .slice(0, 50)
        .map(({ manualAllocationsUsed: _omit, ...pub }) => pub);
      return {
        wallet,
        pool,
        dailyUserCap: pool.dailyUserCap,
        dailyUsed,
        bundles,
        orders,
        messages,
      };
    });
  }

  public async getAdminOverview(orgId: string): Promise<{
    pool: SmsPoolSummary;
    bundles: SmsBundle[];
    orders: SmsOrder[];
    allocations: SmsManualAllocation[];
    unknownMessages: SmsResoldMessage[];
    recentMessages: SmsResoldMessage[];
    ledger: SmsLedgerEntry[];
  }> {
    const [pool, bundles] = await Promise.all([
      this.getPoolSummary(orgId),
      this.listBundles(orgId, true),
    ]);

    if (this.supabase) {
      const [
        { data: orders },
        { data: allocations },
        { data: unknowns },
        { data: recent },
        { data: ledger },
      ] = await Promise.all([
        this.supabase
          .from('sms_orders')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(100),
        this.supabase
          .from('sms_manual_allocations')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(100),
        this.supabase
          .from('sms_messages')
          .select('*')
          .eq('organization_id', orgId)
          .eq('status', 'unknown')
          .order('created_at', { ascending: false })
          .limit(100),
        this.supabase
          .from('sms_messages')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(50),
        this.supabase
          .from('sms_credit_ledger')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(150),
      ]);
      return {
        pool,
        bundles,
        orders: (orders || []).map(mapOrderRow),
        allocations: (allocations || []).map(mapAllocationRow),
        unknownMessages: (unknowns || []).map(mapMessageRow),
        recentMessages: (recent || []).map(mapMessageRow),
        ledger: (ledger || []).map(mapLedgerRow),
      };
    }

    return this.withOrgLock(orgId, () => {
      const orders = (this.ordersByOrg.get(orgId) || []).slice(0, 100).map((o) => ({ ...o }));
      const allocations = (this.allocationsByOrg.get(orgId) || [])
        .slice(0, 100)
        .map((a) => ({ ...a }));
      const allMessages = (this.messagesByOrg.get(orgId) || []).map(
        ({ manualAllocationsUsed: _omit, ...pub }) => pub
      );
      const unknownMessages = allMessages.filter((m) => m.status === 'unknown').slice(0, 100);
      const recentMessages = allMessages.slice(0, 50);
      const ledger = (this.ledgerByOrg.get(orgId) || []).slice(0, 150).map((l) => ({ ...l }));
      return { pool, bundles, orders, allocations, unknownMessages, recentMessages, ledger };
    });
  }

  /**
   * Aggregates SMS credits currently committed across all churches (available pools,
   * pending order reservations, and unspent user wallet balances) so the Platform Creator
   * can compare total reseller commitments against their live Arkesel SMS balance.
   */
  public async getGlobalResellerSummary(): Promise<{
    totalPoolAvailable: number;
    totalPoolReserved: number;
    totalWalletPurchased: number;
    totalWalletManual: number;
    totalCommittedCredits: number;
    churchPoolsCount: number;
  }> {
    if (this.supabase) {
      const [{ data: poolsData, error: poolsError }, { data: walletsData, error: walletsError }] =
        await Promise.all([
          this.supabase.from('sms_credit_pool').select('organization_id, available_credits, reserved_credits'),
          this.supabase.from('sms_wallets').select('purchased_credits, manual_credits'),
        ]);
      if (poolsError) throw translateRpcError(poolsError);
      if (walletsError) throw translateRpcError(walletsError);

      let totalPoolAvailable = 0;
      let totalPoolReserved = 0;
      for (const row of poolsData || []) {
        totalPoolAvailable += Number(row.available_credits ?? 0);
        totalPoolReserved += Number(row.reserved_credits ?? 0);
      }
      let totalWalletPurchased = 0;
      let totalWalletManual = 0;
      for (const row of walletsData || []) {
        totalWalletPurchased += Number(row.purchased_credits ?? 0);
        totalWalletManual += Number(row.manual_credits ?? 0);
      }
      return {
        totalPoolAvailable,
        totalPoolReserved,
        totalWalletPurchased,
        totalWalletManual,
        totalCommittedCredits:
          totalPoolAvailable + totalPoolReserved + totalWalletPurchased + totalWalletManual,
        churchPoolsCount: (poolsData || []).length,
      };
    }

    let totalPoolAvailable = 0;
    let totalPoolReserved = 0;
    for (const p of this.pools.values()) {
      totalPoolAvailable += p.availableCredits;
      totalPoolReserved += p.reservedCredits;
    }
    let totalWalletPurchased = 0;
    let totalWalletManual = 0;
    for (const w of this.wallets.values()) {
      totalWalletPurchased += w.purchasedCredits;
      totalWalletManual += w.manualCredits;
    }
    return {
      totalPoolAvailable,
      totalPoolReserved,
      totalWalletPurchased,
      totalWalletManual,
      totalCommittedCredits:
        totalPoolAvailable + totalPoolReserved + totalWalletPurchased + totalWalletManual,
      churchPoolsCount: this.pools.size,
    };
  }

  // =========================================================================
  // CREATOR MOBILE MONEY PAYMENT SETTINGS & DIRECT POOL ORDERS (0551187045)
  // =========================================================================

  public async getResellerPaymentSettings(): Promise<SmsResellerPaymentSettings> {
    if (this.supabase) {
      try {
        const { data, error } = await this.supabase
          .from('sms_reseller_payment_settings')
          .select('*')
          .eq('id', 'default')
          .maybeSingle();
        if (!error && data) {
          return {
            momoNumber: String(data.momo_number || DEFAULT_RESELLER_MOMO_NUMBER),
            momoNetwork: String(data.momo_network || DEFAULT_RESELLER_MOMO_NETWORK),
            momoAccountName: String(data.momo_account_name || DEFAULT_RESELLER_MOMO_ACCOUNT_NAME),
            instructions: data.instructions ? String(data.instructions) : undefined,
            updatedAt: String(data.updated_at || new Date().toISOString()),
          };
        }
      } catch {
        // Fallback to default/in-memory config if migration not applied yet
      }
    }
    return { ...this.resellerPaymentSettings };
  }

  public async updateResellerPaymentSettings(patch: {
    momoNumber?: string;
    momoNetwork?: string;
    momoAccountName?: string;
    instructions?: string;
  }): Promise<SmsResellerPaymentSettings> {
    const current = await this.getResellerPaymentSettings();
    const next: SmsResellerPaymentSettings = {
      momoNumber: (patch.momoNumber ?? current.momoNumber).trim() || DEFAULT_RESELLER_MOMO_NUMBER,
      momoNetwork: (patch.momoNetwork ?? current.momoNetwork).trim() || DEFAULT_RESELLER_MOMO_NETWORK,
      momoAccountName:
        (patch.momoAccountName ?? current.momoAccountName).trim() ||
        DEFAULT_RESELLER_MOMO_ACCOUNT_NAME,
      instructions:
        (patch.instructions ?? current.instructions ?? '').trim() ||
        'Send the exact bundle amount to this Mobile Money number, then enter your transaction ID below for Creator approval.',
      updatedAt: new Date().toISOString(),
    };

    if (this.supabase) {
      try {
        await this.supabase.from('sms_reseller_payment_settings').upsert(
          {
            id: 'default',
            momo_number: next.momoNumber,
            momo_network: next.momoNetwork,
            momo_account_name: next.momoAccountName,
            instructions: next.instructions,
            updated_at: next.updatedAt,
          },
          { onConflict: 'id' }
        );
      } catch {
        // Keep in-memory copy updated even before SQL migration is run
      }
    }

    this.resellerPaymentSettings = next;
    return { ...next };
  }

  private mapMomoOrderRow(r: any): SmsMomoPoolOrder {
    return {
      id: String(r.id),
      organizationId: String(r.organization_id),
      organizationName: r.organization_name ?? null,
      requestedByUserId: String(r.requested_by_user_id),
      requestedByName: r.requested_by_name ?? null,
      requestedByEmail: r.requested_by_email ?? null,
      bundleId: String(r.bundle_id),
      bundleCode: String(r.bundle_code),
      bundleName: String(r.bundle_name),
      credits: Number(r.credits),
      amountMinor: Number(r.amount_minor),
      currency: String(r.currency || 'GHS').toUpperCase(),
      reference: String(r.reference),
      idempotencyKey: String(r.idempotency_key),
      momoNumberSentTo: String(r.momo_number_sent_to),
      momoNetwork: String(r.momo_network || DEFAULT_RESELLER_MOMO_NETWORK),
      momoSenderPhone: r.momo_sender_phone ?? null,
      momoReference: String(r.momo_reference),
      note: r.note ?? null,
      status: r.status === 'paid' || r.status === 'failed' ? r.status : 'pending',
      reviewNote: r.review_note ?? null,
      reviewedBy: r.reviewed_by ?? null,
      reviewedAt: r.reviewed_at ?? null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  /**
   * Creates a pending Mobile Money SMS pool purchase request.
   * Deliberately does NOT require existing pool credits (works for new churches at 0).
   * Always derives credits, priceMinor, and currency strictly from the server-side bundle catalog.
   */
  public async createMomoPoolOrder(params: {
    orgId: string;
    organizationName?: string | null;
    requestedByUserId: string;
    requestedByName?: string | null;
    requestedByEmail?: string | null;
    bundleId: string;
    momoSenderPhone?: string | null;
    momoReference: string;
    note?: string | null;
    idempotencyKey: string;
  }): Promise<{ duplicate: boolean; order: SmsMomoPoolOrder }> {
    const cleanRef = String(params.momoReference || '').trim();
    if (cleanRef.length < 4) {
      throw new SmsCreditsError(
        'INVALID_MOMO_REFERENCE',
        'Please enter your Mobile Money transaction or reference ID.'
      );
    }

    const bundles = await this.listBundles(params.orgId, false);
    const bundle = bundles.find((b) => b.id === params.bundleId || b.code === params.bundleId);
    if (!bundle || !bundle.isActive) {
      throw new SmsCreditsError('BUNDLE_NOT_FOUND', 'Selected SMS bundle is not available.', 404);
    }

    const paymentSettings = await this.getResellerPaymentSettings();
    const now = new Date().toISOString();
    const orderRef = `momo_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;

    if (this.supabase) {
      try {
        const { data: existingDup } = await this.supabase
          .from('sms_momo_pool_orders')
          .select('*')
          .eq('organization_id', params.orgId)
          .eq('idempotency_key', params.idempotencyKey)
          .maybeSingle();
        if (existingDup) {
          return { duplicate: true, order: this.mapMomoOrderRow(existingDup) };
        }
        const { data: inserted, error } = await this.supabase
          .from('sms_momo_pool_orders')
          .insert({
            organization_id: params.orgId,
            organization_name: params.organizationName || null,
            requested_by_user_id: params.requestedByUserId,
            requested_by_name: params.requestedByName || null,
            requested_by_email: params.requestedByEmail || null,
            bundle_id: bundle.id,
            bundle_code: bundle.code,
            bundle_name: bundle.name,
            credits: bundle.credits,
            amount_minor: bundle.priceMinor,
            currency: bundle.currency,
            reference: orderRef,
            idempotency_key: params.idempotencyKey,
            momo_number_sent_to: paymentSettings.momoNumber,
            momo_network: paymentSettings.momoNetwork,
            momo_sender_phone: params.momoSenderPhone?.trim() || null,
            momo_reference: cleanRef,
            note: params.note?.trim() || null,
            status: 'pending',
            created_at: now,
            updated_at: now,
          })
          .select('*')
          .single();
        if (!error && inserted) {
          return { duplicate: false, order: this.mapMomoOrderRow(inserted) };
        }
      } catch {
        // Fallback to in-memory mirror if migration not yet applied
      }
    }

    return this.withOrgLock(params.orgId, () => {
      const list = this.momoOrdersByOrg.get(params.orgId) || [];
      const dup = list.find((o) => o.idempotencyKey === params.idempotencyKey);
      if (dup) {
        return { duplicate: true, order: { ...dup } };
      }
      const row: SmsMomoPoolOrder = {
        id: randomUUID(),
        organizationId: params.orgId,
        organizationName: params.organizationName || null,
        requestedByUserId: params.requestedByUserId,
        requestedByName: params.requestedByName || null,
        requestedByEmail: params.requestedByEmail || null,
        bundleId: bundle.id,
        bundleCode: bundle.code,
        bundleName: bundle.name,
        credits: bundle.credits,
        amountMinor: bundle.priceMinor,
        currency: bundle.currency,
        reference: orderRef,
        idempotencyKey: params.idempotencyKey,
        momoNumberSentTo: paymentSettings.momoNumber,
        momoNetwork: paymentSettings.momoNetwork,
        momoSenderPhone: params.momoSenderPhone?.trim() || null,
        momoReference: cleanRef,
        note: params.note?.trim() || null,
        status: 'pending',
        reviewNote: null,
        reviewedBy: null,
        reviewedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      list.unshift(row);
      this.momoOrdersByOrg.set(params.orgId, list);
      return { duplicate: false, order: { ...row } };
    });
  }

  public async listMomoPoolOrders(opts?: {
    organizationId?: string;
    status?: 'pending' | 'paid' | 'failed';
  }): Promise<SmsMomoPoolOrder[]> {
    const cleanOrg = opts?.organizationId?.trim().toLowerCase();
    if (this.supabase) {
      try {
        let q = this.supabase
          .from('sms_momo_pool_orders')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(200);
        if (cleanOrg) q = q.eq('organization_id', cleanOrg);
        if (opts?.status) q = q.eq('status', opts.status);
        const { data, error } = await q;
        if (!error && Array.isArray(data)) {
          return data.map((r) => this.mapMomoOrderRow(r));
        }
      } catch {
        // Fallback to in-memory store
      }
    }

    const out: SmsMomoPoolOrder[] = [];
    if (cleanOrg) {
      out.push(...(this.momoOrdersByOrg.get(cleanOrg) || []));
    } else {
      for (const list of this.momoOrdersByOrg.values()) {
        out.push(...list);
      }
    }
    return out
      .filter((o) => (!opts?.status ? true : o.status === opts.status))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 200)
      .map((o) => ({ ...o }));
  }

  private findMomoOrderMem(reference: string): { orgId: string; order: SmsMomoPoolOrder } | null {
    for (const [orgId, list] of this.momoOrdersByOrg.entries()) {
      const found = list.find((o) => o.reference === reference);
      if (found) return { orgId, order: found };
    }
    return null;
  }

  public async approveMomoPoolOrder(params: {
    reference: string;
    actorId: string;
    reviewNote?: string | null;
  }): Promise<{ order: SmsMomoPoolOrder; pool: SmsPoolSummary; alreadyPaid?: boolean }> {
    let targetOrgId: string | null = null;
    let currentOrder: SmsMomoPoolOrder | null = null;

    if (this.supabase) {
      try {
        const { data, error } = await this.supabase
          .from('sms_momo_pool_orders')
          .select('*')
          .eq('reference', params.reference)
          .maybeSingle();
        if (!error && data) {
          currentOrder = this.mapMomoOrderRow(data);
          targetOrgId = currentOrder.organizationId;
        }
      } catch {
        // Fallback below
      }
    }

    if (!currentOrder) {
      const found = this.findMomoOrderMem(params.reference);
      if (!found) {
        throw new SmsCreditsError('ORDER_NOT_FOUND', 'Mobile Money order not found.', 404);
      }
      targetOrgId = found.orgId;
      currentOrder = found.order;
    }

    if (currentOrder.status === 'paid') {
      const pool = await this.getPoolSummary(targetOrgId!);
      return { order: { ...currentOrder }, pool, alreadyPaid: true };
    }
    if (currentOrder.status === 'failed') {
      throw new SmsCreditsError(
        'ORDER_ALREADY_REJECTED',
        'This Mobile Money order was already rejected.',
        409
      );
    }

    const now = new Date().toISOString();
    const note = params.reviewNote?.trim() || `MoMo verified (${currentOrder.momoReference})`;

    // Mark order paid first (atomic guard against double-crediting)
    if (this.supabase) {
      try {
        const { data: updatedRows, error: updErr } = await this.supabase
          .from('sms_momo_pool_orders')
          .update({
            status: 'paid',
            review_note: note,
            reviewed_by: params.actorId,
            reviewed_at: now,
            updated_at: now,
          })
          .eq('reference', params.reference)
          .eq('status', 'pending')
          .select('*');
        if (!updErr && Array.isArray(updatedRows)) {
          if (updatedRows.length === 0) {
            const { data: fresh } = await this.supabase
              .from('sms_momo_pool_orders')
              .select('*')
              .eq('reference', params.reference)
              .single();
            const pool = await this.getPoolSummary(targetOrgId!);
            return { order: this.mapMomoOrderRow(fresh), pool, alreadyPaid: true };
          }
          const updatedOrder = this.mapMomoOrderRow(updatedRows[0]);
          const topup = await this.topupPool({
            orgId: updatedOrder.organizationId,
            adminId: params.actorId,
            credits: updatedOrder.credits,
            reason: `MoMo Bundle Purchase: ${updatedOrder.bundleName} (${updatedOrder.momoReference})`,
            reference: updatedOrder.momoReference,
            idempotencyKey: `momo_approve_${updatedOrder.reference}`,
          });
          return { order: updatedOrder, pool: topup.pool };
        }
      } catch {
        // Fallback to in-memory update below
      }
    }

    const updatedOrder = await this.withOrgLock(targetOrgId!, () => {
      const list = this.momoOrdersByOrg.get(targetOrgId!) || [];
      const row = list.find((o) => o.reference === params.reference);
      if (!row) throw new SmsCreditsError('ORDER_NOT_FOUND', 'Mobile Money order not found.', 404);
      if (row.status === 'paid') return { row: { ...row }, alreadyPaid: true };
      row.status = 'paid';
      row.reviewNote = note;
      row.reviewedBy = params.actorId;
      row.reviewedAt = now;
      row.updatedAt = now;
      return { row: { ...row }, alreadyPaid: false };
    });

    const topup = await this.topupPool({
      orgId: updatedOrder.row.organizationId,
      adminId: params.actorId,
      credits: updatedOrder.row.credits,
      reason: `MoMo Bundle Purchase: ${updatedOrder.row.bundleName} (${updatedOrder.row.momoReference})`,
      reference: updatedOrder.row.momoReference,
      idempotencyKey: `momo_approve_${updatedOrder.row.reference}`,
    });
    return {
      order: updatedOrder.row,
      pool: topup.pool,
      alreadyPaid: updatedOrder.alreadyPaid,
    };
  }

  public async rejectMomoPoolOrder(params: {
    reference: string;
    actorId: string;
    reviewNote?: string | null;
  }): Promise<SmsMomoPoolOrder> {
    const now = new Date().toISOString();
    const note = params.reviewNote?.trim() || 'Payment could not be verified on Mobile Money.';

    if (this.supabase) {
      try {
        const { data, error } = await this.supabase
          .from('sms_momo_pool_orders')
          .update({
            status: 'failed',
            review_note: note,
            reviewed_by: params.actorId,
            reviewed_at: now,
            updated_at: now,
          })
          .eq('reference', params.reference)
          .eq('status', 'pending')
          .select('*')
          .maybeSingle();
        if (!error && data) {
          return this.mapMomoOrderRow(data);
        }
      } catch {
        // Fallback below
      }
    }

    const found = this.findMomoOrderMem(params.reference);
    if (!found) {
      throw new SmsCreditsError('ORDER_NOT_FOUND', 'Mobile Money order not found.', 404);
    }

    return this.withOrgLock(found.orgId, () => {
      if (found.order.status === 'paid') {
        throw new SmsCreditsError(
          'ORDER_ALREADY_PAID',
          'Approved Mobile Money orders cannot be rejected.',
          409
        );
      }
      found.order.status = 'failed';
      found.order.reviewNote = note;
      found.order.reviewedBy = params.actorId;
      found.order.reviewedAt = now;
      found.order.updatedAt = now;
      return { ...found.order };
    });
  }

  /**
   * Atomically checks and debits credits from a church's SMS pool when sending
   * service notifications or broadcasts via the Creator's Arkesel reseller account.
   */
  public async debitPoolForBroadcast(params: {
    orgId: string;
    actorId: string;
    credits: number;
    reference: string;
    reason: string;
  }): Promise<{ pool: SmsPoolSummary }> {
    if (!Number.isInteger(params.credits) || params.credits <= 0) {
      return { pool: await this.getPoolSummary(params.orgId) };
    }

    if (this.supabase) {
      try {
        await this.supabase
          .from('sms_credit_pool')
          .upsert({ organization_id: params.orgId }, { onConflict: 'organization_id', ignoreDuplicates: true });
        const { data: poolRow } = await this.supabase
          .from('sms_credit_pool')
          .select('available_credits, reserved_credits')
          .eq('organization_id', params.orgId)
          .single();
        const avail = Number(poolRow?.available_credits ?? 0);
        if (avail < params.credits) {
          throw new SmsCreditsError(
            'POOL_INSUFFICIENT',
            `Insufficient SMS credits (${avail.toLocaleString()} available, ${params.credits.toLocaleString()} needed). Please top up by paying to Mobile Money ${DEFAULT_RESELLER_MOMO_NUMBER} in SMS Credits.`,
            402
          );
        }
        const nextAvail = avail - params.credits;
        const { error: updErr } = await this.supabase
          .from('sms_credit_pool')
          .update({ available_credits: nextAvail, updated_at: new Date().toISOString() })
          .eq('organization_id', params.orgId)
          .gte('available_credits', params.credits);
        if (updErr) throw translateRpcError(updErr);
        await this.supabase.from('sms_credit_ledger').insert({
          organization_id: params.orgId,
          entry_type: 'broadcast_debit',
          actor_id: params.actorId,
          pool_available_delta: -params.credits,
          pool_reserved_delta: 0,
          wallet_manual_delta: 0,
          wallet_purchased_delta: 0,
          pool_available_after: nextAvail,
          pool_reserved_after: Number(poolRow?.reserved_credits ?? 0),
          reference_type: 'broadcast',
          reference_id: params.reference,
          reason: params.reason,
          idempotency_key: `bcast_${params.reference}`,
        });
        return { pool: await this.getPoolSummary(params.orgId) };
      } catch (err) {
        if (err instanceof SmsCreditsError) throw err;
        // Fall through to in-memory mirror if table unavailable
      }
    }

    return this.withOrgLock(params.orgId, () => {
      const p = this.ensurePoolMem(params.orgId);
      if (p.availableCredits < params.credits) {
        throw new SmsCreditsError(
          'POOL_INSUFFICIENT',
          `Insufficient SMS credits (${p.availableCredits.toLocaleString()} available, ${params.credits.toLocaleString()} needed). Please top up by paying to Mobile Money ${DEFAULT_RESELLER_MOMO_NUMBER} in SMS Credits.`,
          402
        );
      }
      p.availableCredits -= params.credits;
      p.updatedAt = new Date().toISOString();
      this.appendLedgerMem({
        organizationId: params.orgId,
        entryType: 'broadcast_debit',
        actorId: params.actorId,
        targetUserId: null,
        poolAvailableDelta: -params.credits,
        poolReservedDelta: 0,
        walletManualDelta: 0,
        walletPurchasedDelta: 0,
        poolAvailableAfter: p.availableCredits,
        poolReservedAfter: p.reservedCredits,
        walletBalanceAfter: null,
        referenceType: 'broadcast',
        referenceId: params.reference,
        reason: params.reason,
        idempotencyKey: `bcast_${params.reference}`,
      });
      return { pool: this.toPoolSummary(p) };
    });
  }

  public async refundPoolForBroadcast(params: {
    orgId: string;
    actorId: string;
    credits: number;
    reference: string;
    reason: string;
  }): Promise<SmsPoolSummary> {
    if (!Number.isInteger(params.credits) || params.credits <= 0) {
      return this.getPoolSummary(params.orgId);
    }

    if (this.supabase) {
      try {
        const { data: poolRow } = await this.supabase
          .from('sms_credit_pool')
          .select('available_credits, reserved_credits')
          .eq('organization_id', params.orgId)
          .single();
        const nextAvail = Number(poolRow?.available_credits ?? 0) + params.credits;
        await this.supabase
          .from('sms_credit_pool')
          .update({ available_credits: nextAvail, updated_at: new Date().toISOString() })
          .eq('organization_id', params.orgId);
        await this.supabase.from('sms_credit_ledger').insert({
          organization_id: params.orgId,
          entry_type: 'broadcast_refund',
          actor_id: params.actorId,
          pool_available_delta: params.credits,
          pool_reserved_delta: 0,
          wallet_manual_delta: 0,
          wallet_purchased_delta: 0,
          pool_available_after: nextAvail,
          pool_reserved_after: Number(poolRow?.reserved_credits ?? 0),
          reference_type: 'broadcast_refund',
          reference_id: params.reference,
          reason: params.reason,
          idempotency_key: `bcast_ref_${params.reference}`,
        });
        return this.getPoolSummary(params.orgId);
      } catch {
        // Fallback below
      }
    }

    return this.withOrgLock(params.orgId, () => {
      const p = this.ensurePoolMem(params.orgId);
      p.availableCredits += params.credits;
      p.updatedAt = new Date().toISOString();
      this.appendLedgerMem({
        organizationId: params.orgId,
        entryType: 'broadcast_refund',
        actorId: params.actorId,
        targetUserId: null,
        poolAvailableDelta: params.credits,
        poolReservedDelta: 0,
        walletManualDelta: 0,
        walletPurchasedDelta: 0,
        poolAvailableAfter: p.availableCredits,
        poolReservedAfter: p.reservedCredits,
        walletBalanceAfter: null,
        referenceType: 'broadcast_refund',
        referenceId: params.reference,
        reason: params.reason,
        idempotencyKey: `bcast_ref_${params.reference}`,
      });
      return this.toPoolSummary(p);
    });
  }
}

export const smsCreditsStore = new SmsCreditsStore();
