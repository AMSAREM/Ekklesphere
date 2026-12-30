// src/server/financeStore.ts
// Org-scoped persistence layer for Ekklesphere Church Finance & Stewardship Module.
// Uses Supabase Postgres when configured (outside Vitest) with a complete in-memory
// mirror protected by per-organisation async mutexes for preview/test environments.
// Unifies manual income and Paystack online giving directly inside `donations`.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import {
  DEFAULT_CHURCH_FUNDS,
  VOUCHER_ALLOWED_TRANSITIONS,
  computeBudgetVariance,
  convertToBaseMinor,
  normalizeCurrencyCode,
  type FinanceAccount,
  type FinanceAccountType,
  type FinanceActionItem,
  type FinanceBudget,
  type FinanceBudgetPeriodType,
  type FinanceCurrency,
  type FinanceExpenseVoucher,
  type FinanceFund,
  type FinanceFxRate,
  type FinanceIncomeEntry,
  type FinanceOverviewResponse,
  type FinancePaymentMethod,
  type FinancePledge,
  type FinancePledgeFrequency,
  type FinancePledgePayment,
  type FinanceReconDirection,
  type FinanceReconciliation,
  type FinanceReconciliationLine,
  type FinanceReportResponse,
  type FinanceReportType,
  type FinanceSettings,
  type FinanceVoucherStatus,
  type MemberGivingStatementResponse,
} from '../shared/finance.ts';
import type { Donation } from '../types/ekklesphere.ts';
import { platformStore } from './platformStore.ts';

export class FinanceStoreError extends Error {
  public code: string;
  public status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

interface InternalSettings extends FinanceSettings {
  nextReceiptSeq: number;
  nextVoucherSeq: number;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function providerFromMethod(method: FinancePaymentMethod): Donation['provider'] {
  switch (method) {
    case 'cash':
      return 'Cash';
    case 'card':
      return 'Card';
    case 'bank':
      return 'Bank Transfer';
    case 'cheque':
      return 'Cheque';
    default:
      return 'MTN MoMo';
  }
}

function mapDonationToIncome(
  orgId: string,
  d: Donation,
  baseCurrency: FinanceCurrency
): FinanceIncomeEntry {
  const currency = normalizeCurrencyCode(d.currency || baseCurrency);
  const fxRateToBase =
    currency === baseCurrency
      ? 1
      : d.fxRateToBase && d.fxRateToBase > 0
      ? d.fxRateToBase
      : 1;
  const baseAmountMinor =
    d.baseAmountMinor && d.baseAmountMinor > 0
      ? d.baseAmountMinor
      : convertToBaseMinor(d.amountMinor, fxRateToBase);

  return {
    id: d.id,
    organizationId: orgId,
    personId: d.personId,
    personName: d.personName || 'Anonymous / Visitor',
    fundId: d.fundId,
    fundName: d.fundName,
    amountMinor: d.amountMinor,
    currency,
    fxRateToBase,
    baseAmountMinor,
    method: d.method,
    provider: d.provider,
    status: d.status,
    source: d.source || (d.reference?.startsWith('EKK-') ? 'paystack' : 'manual'),
    receiptNumber: d.receiptNumber || null,
    reference: d.reference || null,
    serviceId: d.serviceId || null,
    accountId: d.accountId || null,
    notes: d.notes || null,
    recordedBy: d.recordedBy || null,
    paidAt: d.paidAt,
    voidedAt: d.voidedAt || null,
    voidedBy: d.voidedBy || null,
    voidReason: d.voidReason || null,
    reconciliationLineId: d.reconciliationLineId || null,
  };
}

function isDateInRange(dateStr: string, start?: string, end?: string): boolean {
  const clean = String(dateStr || '').slice(0, 10);
  if (!clean) return true;
  if (start && clean < start) return false;
  if (end && clean > end) return false;
  return true;
}

class FinanceStore {
  private supabase: SupabaseClient | null;
  private mutexChains = new Map<string, Promise<void>>();

  private settingsByOrg = new Map<string, InternalSettings>();
  private fundsByOrg = new Map<string, FinanceFund[]>();
  private accountsByOrg = new Map<string, FinanceAccount[]>();
  private fxRatesByOrg = new Map<string, FinanceFxRate[]>();
  private expensesByOrg = new Map<string, FinanceExpenseVoucher[]>();
  private pledgesByOrg = new Map<string, Omit<FinancePledge, 'fulfilledBaseMinor' | 'outstandingBaseMinor' | 'progressPct' | 'isOverdue' | 'payments'>[]>();
  private pledgePaymentsByOrg = new Map<string, FinancePledgePayment[]>();
  private budgetsByOrg = new Map<string, Omit<FinanceBudget, 'actualSpentBaseMinor' | 'remainingMinor' | 'utilizationPct' | 'varianceState'>[]>();
  private reconsByOrg = new Map<string, Omit<FinanceReconciliation, 'matchedInMinor' | 'matchedOutMinor' | 'computedClosingMinor' | 'differenceMinor' | 'unmatchedCount' | 'lines'>[]>();
  private reconLinesByOrg = new Map<string, FinanceReconciliationLine[]>();

  constructor() {
    const isTest =
      process.env.VITEST === 'true' ||
      process.env.NODE_ENV === 'test' ||
      Boolean(process.env.VITEST_WORKER_ID);
    const url = process.env.SUPABASE_URL?.trim();
    const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '').trim();
    this.supabase = !isTest && url && key ? createClient(url, key, { auth: { persistSession: false } }) : null;
  }

  public resetForTests(): void {
    this.settingsByOrg.clear();
    this.fundsByOrg.clear();
    this.accountsByOrg.clear();
    this.fxRatesByOrg.clear();
    this.expensesByOrg.clear();
    this.pledgesByOrg.clear();
    this.pledgePaymentsByOrg.clear();
    this.budgetsByOrg.clear();
    this.reconsByOrg.clear();
    this.reconLinesByOrg.clear();
  }

  private async withOrgLock<T>(orgId: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = this.mutexChains.get(orgId) || Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    this.mutexChains.set(orgId, prev.then(() => gate));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private async resolveDefaultCurrency(orgId: string): Promise<FinanceCurrency> {
    try {
      const res = await platformStore.getSystemSettings(orgId);
      return normalizeCurrencyCode(res?.settings?.currency);
    } catch {
      return 'GHS';
    }
  }

  private isMissingTable(err: any): boolean {
    return /does not exist|schema cache|42P01|PGRST205/i.test(String(err?.message || ''));
  }

  private async audit(entry: {
    orgId: string;
    actorId?: string | null;
    actorEmail?: string;
    actorRole?: string;
    action: string;
    targetType: string;
    targetId?: string | null;
    reason?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await platformStore.appendAuditLog({
        organizationId: entry.orgId,
        actorId: entry.actorId || null,
        actorEmail: entry.actorEmail || 'finance@ekklesphere.church',
        actorRole: entry.actorRole || 'finance',
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId || null,
        reason: entry.reason || null,
        metadata: entry.metadata,
      });
    } catch {
      // Never block committed financial records if audit sink is temporarily unreachable
    }
  }

  // =========================================================================
  // SETTINGS & SEQUENTIAL NUMBERS
  // =========================================================================

  private async ensureSettingsInternal(orgId: string): Promise<InternalSettings> {
    const cleanOrg = orgId.trim().toLowerCase();
    if (this.supabase && UUID_REGEX.test(cleanOrg)) {
      const { data, error } = await this.supabase
        .from('finance_settings')
        .select('*')
        .eq('organization_id', cleanOrg)
        .maybeSingle();
      if (!error && data) {
        return {
          organizationId: cleanOrg,
          baseCurrency: normalizeCurrencyCode(data.base_currency),
          autoApproveBelowMinor: Number(data.auto_approve_below_minor || 0),
          requireDualApproval: data.require_dual_approval !== false,
          receiptPrefix: String(data.receipt_prefix || 'RCP'),
          voucherPrefix: String(data.voucher_prefix || 'VCH'),
          fiscalYearStartMonth: Number(data.fiscal_year_start_month || 1),
          nextReceiptSeq: Number(data.next_receipt_seq || 1),
          nextVoucherSeq: Number(data.next_voucher_seq || 1),
          updatedBy: data.updated_by || null,
          updatedAt: String(data.updated_at || new Date().toISOString()),
        };
      }
      if (!error) {
        const baseCurrency = await this.resolveDefaultCurrency(cleanOrg);
        const now = new Date().toISOString();
        await this.supabase.from('finance_settings').upsert({
          organization_id: cleanOrg,
          base_currency: baseCurrency,
          auto_approve_below_minor: 0,
          require_dual_approval: true,
          receipt_prefix: 'RCP',
          voucher_prefix: 'VCH',
          fiscal_year_start_month: 1,
          next_receipt_seq: 1,
          next_voucher_seq: 1,
          updated_at: now,
        });
        return {
          organizationId: cleanOrg,
          baseCurrency,
          autoApproveBelowMinor: 0,
          requireDualApproval: true,
          receiptPrefix: 'RCP',
          voucherPrefix: 'VCH',
          fiscalYearStartMonth: 1,
          nextReceiptSeq: 1,
          nextVoucherSeq: 1,
          updatedAt: now,
        };
      }
    }

    let existing = this.settingsByOrg.get(cleanOrg);
    if (!existing) {
      const baseCurrency = await this.resolveDefaultCurrency(cleanOrg);
      existing = {
        organizationId: cleanOrg,
        baseCurrency,
        autoApproveBelowMinor: 0,
        requireDualApproval: true,
        receiptPrefix: 'RCP',
        voucherPrefix: 'VCH',
        fiscalYearStartMonth: 1,
        nextReceiptSeq: 1,
        nextVoucherSeq: 1,
        updatedAt: new Date().toISOString(),
      };
      this.settingsByOrg.set(cleanOrg, existing);
    }
    return existing;
  }

  public async getSettings(orgId: string): Promise<FinanceSettings> {
    const s = await this.ensureSettingsInternal(orgId);
    const { nextReceiptSeq: _r, nextVoucherSeq: _v, ...pub } = s;
    return pub;
  }

  public async updateSettings(
    orgId: string,
    patch: {
      baseCurrency?: FinanceCurrency;
      autoApproveBelowMinor?: number;
      requireDualApproval?: boolean;
      receiptPrefix?: string;
      voucherPrefix?: string;
      fiscalYearStartMonth?: number;
    },
    actor: { id: string; email: string; role: string }
  ): Promise<FinanceSettings> {
    const cleanOrg = orgId.trim().toLowerCase();
    return this.withOrgLock(cleanOrg, async () => {
      const cur = await this.ensureSettingsInternal(cleanOrg);
      const now = new Date().toISOString();
      const next: InternalSettings = {
        ...cur,
        baseCurrency: patch.baseCurrency ? normalizeCurrencyCode(patch.baseCurrency) : cur.baseCurrency,
        autoApproveBelowMinor:
          patch.autoApproveBelowMinor !== undefined
            ? Math.max(0, Math.round(patch.autoApproveBelowMinor))
            : cur.autoApproveBelowMinor,
        requireDualApproval:
          patch.requireDualApproval !== undefined ? patch.requireDualApproval : cur.requireDualApproval,
        receiptPrefix: patch.receiptPrefix
          ? patch.receiptPrefix.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8) || 'RCP'
          : cur.receiptPrefix,
        voucherPrefix: patch.voucherPrefix
          ? patch.voucherPrefix.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8) || 'VCH'
          : cur.voucherPrefix,
        fiscalYearStartMonth:
          patch.fiscalYearStartMonth !== undefined
            ? Math.min(12, Math.max(1, Math.round(patch.fiscalYearStartMonth)))
            : cur.fiscalYearStartMonth,
        updatedBy: actor.id,
        updatedAt: now,
      };

      if (this.supabase && UUID_REGEX.test(cleanOrg)) {
        const { error } = await this.supabase
          .from('finance_settings')
          .upsert({
            organization_id: cleanOrg,
            base_currency: next.baseCurrency,
            auto_approve_below_minor: next.autoApproveBelowMinor,
            require_dual_approval: next.requireDualApproval,
            receipt_prefix: next.receiptPrefix,
            voucher_prefix: next.voucherPrefix,
            fiscal_year_start_month: next.fiscalYearStartMonth,
            next_receipt_seq: next.nextReceiptSeq,
            next_voucher_seq: next.nextVoucherSeq,
            updated_by: actor.id,
            updated_at: now,
          });
        if (error && !this.isMissingTable(error)) {
          throw new FinanceStoreError('SETTINGS_UPDATE_FAILED', error.message, 500);
        }
      }

      this.settingsByOrg.set(cleanOrg, next);
      await this.audit({
        orgId: cleanOrg,
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'finance.settings_updated',
        targetType: 'finance_settings',
        targetId: cleanOrg,
        metadata: {
          baseCurrency: next.baseCurrency,
          autoApproveBelowMinor: next.autoApproveBelowMinor,
          requireDualApproval: next.requireDualApproval,
        },
      });
      const { nextReceiptSeq: _r, nextVoucherSeq: _v, ...pub } = next;
      return pub;
    });
  }

  public async allocateNextReceiptNumber(orgId: string): Promise<string> {
    const cleanOrg = orgId.trim().toLowerCase();
    return this.withOrgLock(cleanOrg, async () => {
      const s = await this.ensureSettingsInternal(cleanOrg);
      const seq = s.nextReceiptSeq;
      s.nextReceiptSeq = seq + 1;
      const year = new Date().getUTCFullYear();
      const code = `${s.receiptPrefix}-${year}-${String(seq).padStart(4, '0')}`;
      if (this.supabase && UUID_REGEX.test(cleanOrg)) {
        await this.supabase
          .from('finance_settings')
          .update({ next_receipt_seq: s.nextReceiptSeq, updated_at: new Date().toISOString() })
          .eq('organization_id', cleanOrg);
      } else {
        this.settingsByOrg.set(cleanOrg, s);
      }
      return code;
    });
  }

  private async allocateNextVoucherNumber(orgId: string): Promise<string> {
    const cleanOrg = orgId.trim().toLowerCase();
    const s = await this.ensureSettingsInternal(cleanOrg);
    const seq = s.nextVoucherSeq;
    s.nextVoucherSeq = seq + 1;
    const year = new Date().getUTCFullYear();
    const code = `${s.voucherPrefix}-${year}-${String(seq).padStart(4, '0')}`;
    if (this.supabase && UUID_REGEX.test(cleanOrg)) {
      await this.supabase
        .from('finance_settings')
        .update({ next_voucher_seq: s.nextVoucherSeq, updated_at: new Date().toISOString() })
        .eq('organization_id', cleanOrg);
    } else {
      this.settingsByOrg.set(cleanOrg, s);
    }
    return code;
  }

  // =========================================================================
  // FUNDS
  // =========================================================================

  private async ensureDefaultFunds(orgId: string): Promise<FinanceFund[]> {
    const cleanOrg = orgId.trim().toLowerCase();
    const settings = await this.ensureSettingsInternal(cleanOrg);

    if (this.supabase && UUID_REGEX.test(cleanOrg)) {
      const { data, error } = await this.supabase
        .from('finance_funds')
        .select('*')
        .eq('organization_id', cleanOrg)
        .order('name', { ascending: true });
      if (!error && data && data.length > 0) {
        return data.map((r: any) => ({
          id: String(r.id),
          organizationId: cleanOrg,
          name: String(r.name),
          code: String(r.code),
          description: r.description || null,
          targetAmountMinor: r.target_amount_minor !== null ? Number(r.target_amount_minor) : null,
          currency: normalizeCurrencyCode(r.currency),
          isRestricted: Boolean(r.is_restricted),
          active: r.active !== false,
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
        }));
      }
      if (!error) {
        const now = new Date().toISOString();
        const rows = DEFAULT_CHURCH_FUNDS.map((f) => ({
          organization_id: cleanOrg,
          name: f.name,
          code: f.code,
          description: f.description,
          currency: settings.baseCurrency,
          is_restricted: f.isRestricted,
          active: true,
          created_at: now,
          updated_at: now,
        }));
        const inserted = await this.supabase.from('finance_funds').insert(rows).select('*');
        if (!inserted.error && inserted.data) {
          return inserted.data.map((r: any) => ({
            id: String(r.id),
            organizationId: cleanOrg,
            name: String(r.name),
            code: String(r.code),
            description: r.description || null,
            targetAmountMinor: r.target_amount_minor !== null ? Number(r.target_amount_minor) : null,
            currency: normalizeCurrencyCode(r.currency),
            isRestricted: Boolean(r.is_restricted),
            active: r.active !== false,
            createdAt: String(r.created_at),
            updatedAt: String(r.updated_at),
          }));
        }
      }
    }

    let list = this.fundsByOrg.get(cleanOrg);
    if (!list || list.length === 0) {
      const now = new Date().toISOString();
      list = DEFAULT_CHURCH_FUNDS.map((f) => ({
        id: randomUUID(),
        organizationId: cleanOrg,
        name: f.name,
        code: f.code,
        description: f.description,
        targetAmountMinor: null,
        currency: settings.baseCurrency,
        isRestricted: f.isRestricted,
        active: true,
        createdAt: now,
        updatedAt: now,
      }));
      this.fundsByOrg.set(cleanOrg, list);
    }
    return list;
  }

  public async listFunds(orgId: string, includeArchived = true): Promise<FinanceFund[]> {
    const cleanOrg = orgId.trim().toLowerCase();
    const [funds, income, expenses] = await Promise.all([
      this.ensureDefaultFunds(cleanOrg),
      this.listIncome(cleanOrg),
      this.listExpenses(cleanOrg),
    ]);

    const enriched = funds
      .filter((f) => includeArchived || f.active)
      .map((f) => {
        const matchIncome = income
          .filter(
            (i) =>
              i.status === 'paid' &&
              (i.fundId === f.id ||
                i.fundId.toLowerCase() === f.code.toLowerCase() ||
                i.fundName.toLowerCase() === f.name.toLowerCase())
          )
          .reduce((acc, i) => acc + i.baseAmountMinor, 0);
        const matchExpenses = expenses
          .filter(
            (e) =>
              e.status === 'paid' &&
              (e.fundId === f.id ||
                (e.fundName && e.fundName.toLowerCase() === f.name.toLowerCase()))
          )
          .reduce((acc, e) => acc + e.baseAmountMinor, 0);
        return {
          ...f,
          totalIncomeBaseMinor: matchIncome,
          totalExpensesBaseMinor: matchExpenses,
          balanceBaseMinor: matchIncome - matchExpenses,
        };
      });

    return enriched;
  }

  public async upsertFund(
    orgId: string,
    input: {
      id?: string;
      name: string;
      code: string;
      description?: string | null;
      targetAmountMinor?: number | null;
      currency?: FinanceCurrency;
      isRestricted?: boolean;
      active?: boolean;
    },
    actor: { id: string; email: string; role: string }
  ): Promise<FinanceFund> {
    const cleanOrg = orgId.trim().toLowerCase();
    return this.withOrgLock(cleanOrg, async () => {
      const settings = await this.ensureSettingsInternal(cleanOrg);
      const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_').slice(0, 32);
      const now = new Date().toISOString();
      const currency = input.currency ? normalizeCurrencyCode(input.currency) : settings.baseCurrency;

      if (this.supabase && UUID_REGEX.test(cleanOrg)) {
        const row: Record<string, unknown> = {
          ...(input.id && UUID_REGEX.test(input.id) ? { id: input.id } : {}),
          organization_id: cleanOrg,
          name: input.name.trim(),
          code,
          description: input.description || null,
          target_amount_minor:
            input.targetAmountMinor !== undefined && input.targetAmountMinor !== null
              ? Math.max(0, Math.round(input.targetAmountMinor))
              : null,
          currency,
          is_restricted: Boolean(input.isRestricted),
          active: input.active !== false,
          updated_at: now,
        };
        const { data, error } = await this.supabase
          .from('finance_funds')
          .upsert(row, { onConflict: 'organization_id,code' })
          .select('*')
          .single();
        if (error && !this.isMissingTable(error)) {
          throw new FinanceStoreError('FUND_SAVE_FAILED', error.message, 500);
        }
        if (data) {
          return {
            id: String(data.id),
            organizationId: cleanOrg,
            name: String(data.name),
            code: String(data.code),
            description: data.description || null,
            targetAmountMinor: data.target_amount_minor !== null ? Number(data.target_amount_minor) : null,
            currency: normalizeCurrencyCode(data.currency),
            isRestricted: Boolean(data.is_restricted),
            active: data.active !== false,
            createdAt: String(data.created_at),
            updatedAt: String(data.updated_at),
          };
        }
      }

      const list = await this.ensureDefaultFunds(cleanOrg);
      const idx = list.findIndex((f) => (input.id && f.id === input.id) || f.code === code);
      const saved: FinanceFund = {
        id: idx >= 0 ? list[idx].id : randomUUID(),
        organizationId: cleanOrg,
        name: input.name.trim(),
        code,
        description: input.description ?? null,
        targetAmountMinor:
          input.targetAmountMinor !== undefined && input.targetAmountMinor !== null
            ? Math.max(0, Math.round(input.targetAmountMinor))
            : null,
        currency,
        isRestricted: Boolean(input.isRestricted),
        active: input.active !== false,
        createdAt: idx >= 0 ? list[idx].createdAt : now,
        updatedAt: now,
      };
      const next = [...list];
      if (idx >= 0) next[idx] = saved;
      else next.push(saved);
      this.fundsByOrg.set(cleanOrg, next);

      await this.audit({
        orgId: cleanOrg,
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: idx >= 0 ? 'finance.fund_updated' : 'finance.fund_created',
        targetType: 'finance_fund',
        targetId: saved.id,
        metadata: { code: saved.code, name: saved.name },
      });
      return saved;
    });
  }

  // =========================================================================
  // ACCOUNTS (CASH, BANK, MOMO)
  // =========================================================================

  private async listRawAccounts(orgId: string): Promise<FinanceAccount[]> {
    const cleanOrg = orgId.trim().toLowerCase();
    if (this.supabase && UUID_REGEX.test(cleanOrg)) {
      const { data, error } = await this.supabase
        .from('finance_accounts')
        .select('*')
        .eq('organization_id', cleanOrg)
        .order('created_at', { ascending: true });
      if (!error && data) {
        return data.map((r: any) => ({
          id: String(r.id),
          organizationId: cleanOrg,
          name: String(r.name),
          accountType: r.account_type as FinanceAccountType,
          currency: normalizeCurrencyCode(r.currency),
          provider: r.provider || null,
          maskedNumber: r.masked_number || null,
          openingBalanceMinor: Number(r.opening_balance_minor || 0),
          active: r.active !== false,
          lastReconciledAt: r.last_reconciled_at || null,
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
        }));
      }
    }
    return [...(this.accountsByOrg.get(cleanOrg) || [])];
  }

  public async listAccounts(orgId: string): Promise<FinanceAccount[]> {
    const cleanOrg = orgId.trim().toLowerCase();
    const [accounts, income, expenses] = await Promise.all([
      this.listRawAccounts(cleanOrg),
      this.listIncome(cleanOrg),
      this.listExpenses(cleanOrg),
    ]);
    return accounts.map((acc) => {
      const inflows = income
        .filter((i) => i.status === 'paid' && i.accountId === acc.id)
        .reduce((s, i) => s + (i.currency === acc.currency ? i.amountMinor : i.baseAmountMinor), 0);
      const outflows = expenses
        .filter((e) => e.status === 'paid' && e.accountId === acc.id)
        .reduce((s, e) => s + (e.currency === acc.currency ? e.amountMinor : e.baseAmountMinor), 0);
      return {
        ...acc,
        currentBalanceMinor: acc.openingBalanceMinor + inflows - outflows,
      };
    });
  }

  public async createAccount(
    orgId: string,
    input: {
      name: string;
      accountType: FinanceAccountType;
      currency?: FinanceCurrency;
      provider?: string | null;
      maskedNumber?: string | null;
      openingBalanceMinor?: number;
    },
    actor: { id: string; email: string; role: string }
  ): Promise<FinanceAccount> {
    const cleanOrg = orgId.trim().toLowerCase();
    return this.withOrgLock(cleanOrg, async () => {
      const settings = await this.ensureSettingsInternal(cleanOrg);
      const now = new Date().toISOString();
      const currency = input.currency ? normalizeCurrencyCode(input.currency) : settings.baseCurrency;
      const opening = Math.round(Number(input.openingBalanceMinor || 0));

      if (this.supabase && UUID_REGEX.test(cleanOrg)) {
        const { data, error } = await this.supabase
          .from('finance_accounts')
          .insert({
            organization_id: cleanOrg,
            name: input.name.trim(),
            account_type: input.accountType,
            currency,
            provider: input.provider || null,
            masked_number: input.maskedNumber || null,
            opening_balance_minor: opening,
            active: true,
            created_at: now,
            updated_at: now,
          })
          .select('*')
          .single();
        if (error && !this.isMissingTable(error)) {
          throw new FinanceStoreError('ACCOUNT_SAVE_FAILED', error.message, 500);
        }
        if (data) {
          return {
            id: String(data.id),
            organizationId: cleanOrg,
            name: String(data.name),
            accountType: data.account_type as FinanceAccountType,
            currency: normalizeCurrencyCode(data.currency),
            provider: data.provider || null,
            maskedNumber: data.masked_number || null,
            openingBalanceMinor: Number(data.opening_balance_minor || 0),
            currentBalanceMinor: Number(data.opening_balance_minor || 0),
            active: true,
            lastReconciledAt: null,
            createdAt: String(data.created_at),
            updatedAt: String(data.updated_at),
          };
        }
      }

      const acc: FinanceAccount = {
        id: randomUUID(),
        organizationId: cleanOrg,
        name: input.name.trim(),
        accountType: input.accountType,
        currency,
        provider: input.provider || null,
        maskedNumber: input.maskedNumber || null,
        openingBalanceMinor: opening,
        currentBalanceMinor: opening,
        active: true,
        lastReconciledAt: null,
        createdAt: now,
        updatedAt: now,
      };
      const existing = this.accountsByOrg.get(cleanOrg) || [];
      this.accountsByOrg.set(cleanOrg, [...existing, acc]);
      await this.audit({
        orgId: cleanOrg,
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'finance.account_created',
        targetType: 'finance_account',
        targetId: acc.id,
        metadata: { name: acc.name, accountType: acc.accountType, currency: acc.currency },
      });
      return acc;
    });
  }

  // =========================================================================
  // FX RATES
  // =========================================================================

  public async listFxRates(orgId: string): Promise<FinanceFxRate[]> {
    const cleanOrg = orgId.trim().toLowerCase();
    if (this.supabase && UUID_REGEX.test(cleanOrg)) {
      const { data, error } = await this.supabase
        .from('finance_fx_rates')
        .select('*')
        .eq('organization_id', cleanOrg)
        .order('effective_date', { ascending: false });
      if (!error && data) {
        return data.map((r: any) => ({
          id: String(r.id),
          organizationId: cleanOrg,
          fromCurrency: normalizeCurrencyCode(r.from_currency),
          toCurrency: normalizeCurrencyCode(r.to_currency),
          rate: Number(r.rate),
          effectiveDate: String(r.effective_date).slice(0, 10),
          updatedBy: r.updated_by || null,
          createdAt: String(r.created_at),
        }));
      }
    }
    return [...(this.fxRatesByOrg.get(cleanOrg) || [])].sort((a, b) =>
      b.effectiveDate.localeCompare(a.effectiveDate)
    );
  }

  public async upsertFxRate(
    orgId: string,
    input: {
      fromCurrency: FinanceCurrency;
      toCurrency: FinanceCurrency;
      rate: number;
      effectiveDate?: string;
    },
    actor: { id: string; email: string; role: string }
  ): Promise<FinanceFxRate> {
    const cleanOrg = orgId.trim().toLowerCase();
    const fromCur = normalizeCurrencyCode(input.fromCurrency);
    const toCur = normalizeCurrencyCode(input.toCurrency);
    const rate = Number(input.rate);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new FinanceStoreError('INVALID_FX_RATE', 'Exchange rate must be greater than zero.', 400);
    }
    const effectiveDate = (input.effectiveDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const now = new Date().toISOString();

    return this.withOrgLock(cleanOrg, async () => {
      if (this.supabase && UUID_REGEX.test(cleanOrg)) {
        const { data, error } = await this.supabase
          .from('finance_fx_rates')
          .upsert(
            {
              organization_id: cleanOrg,
              from_currency: fromCur,
              to_currency: toCur,
              rate,
              effective_date: effectiveDate,
              updated_by: actor.id,
              created_at: now,
            },
            { onConflict: 'organization_id,from_currency,to_currency,effective_date' }
          )
          .select('*')
          .single();
        if (error && !this.isMissingTable(error)) {
          throw new FinanceStoreError('FX_RATE_SAVE_FAILED', error.message, 500);
        }
        if (data) {
          return {
            id: String(data.id),
            organizationId: cleanOrg,
            fromCurrency: normalizeCurrencyCode(data.from_currency),
            toCurrency: normalizeCurrencyCode(data.to_currency),
            rate: Number(data.rate),
            effectiveDate: String(data.effective_date).slice(0, 10),
            updatedBy: data.updated_by || null,
            createdAt: String(data.created_at),
          };
        }
      }

      const list = this.fxRatesByOrg.get(cleanOrg) || [];
      const idx = list.findIndex(
        (r) => r.fromCurrency === fromCur && r.toCurrency === toCur && r.effectiveDate === effectiveDate
      );
      const saved: FinanceFxRate = {
        id: idx >= 0 ? list[idx].id : randomUUID(),
        organizationId: cleanOrg,
        fromCurrency: fromCur,
        toCurrency: toCur,
        rate,
        effectiveDate,
        updatedBy: actor.id,
        createdAt: idx >= 0 ? list[idx].createdAt : now,
      };
      const next = [...list];
      if (idx >= 0) next[idx] = saved;
      else next.unshift(saved);
      this.fxRatesByOrg.set(cleanOrg, next);
      await this.audit({
        orgId: cleanOrg,
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'finance.fx_rate_updated',
        targetType: 'finance_fx_rate',
        targetId: saved.id,
        metadata: { fromCurrency: fromCur, toCurrency: toCur, rate, effectiveDate },
      });
      return saved;
    });
  }

  public async resolveFxRate(
    orgId: string,
    fromCurrency: FinanceCurrency,
    toCurrency: FinanceCurrency
  ): Promise<number> {
    if (fromCurrency === toCurrency) return 1;
    const rates = await this.listFxRates(orgId);
    const direct = rates.find((r) => r.fromCurrency === fromCurrency && r.toCurrency === toCurrency);
    if (direct && direct.rate > 0) return direct.rate;
    const inverse = rates.find((r) => r.fromCurrency === toCurrency && r.toCurrency === fromCurrency);
    if (inverse && inverse.rate > 0) return Math.round((1 / inverse.rate) * 1_000_000) / 1_000_000;
    return 1;
  }

  // =========================================================================
  // INCOME LEDGER (UNIFIED WITH `donations`)
  // =========================================================================

  public async listIncome(
    orgId: string,
    filters?: {
      startDate?: string;
      endDate?: string;
      fund?: string;
      method?: string;
      source?: string;
      status?: string;
      currency?: string;
      search?: string;
      personId?: string;
    }
  ): Promise<FinanceIncomeEntry[]> {
    const cleanOrg = orgId.trim().toLowerCase();
    const [settings, donations] = await Promise.all([
      this.ensureSettingsInternal(cleanOrg),
      platformStore.listDonations(cleanOrg, filters?.personId ? { personId: filters.personId } : undefined),
    ]);

    let entries = donations.map((d) => mapDonationToIncome(cleanOrg, d, settings.baseCurrency));

    if (filters?.startDate || filters?.endDate) {
      entries = entries.filter((e) => isDateInRange(e.paidAt, filters.startDate, filters.endDate));
    }
    if (filters?.fund && filters.fund !== 'all') {
      const fLower = filters.fund.toLowerCase();
      entries = entries.filter(
        (e) => e.fundId.toLowerCase() === fLower || e.fundName.toLowerCase() === fLower
      );
    }
    if (filters?.method && filters.method !== 'all') {
      entries = entries.filter((e) => e.method === filters.method);
    }
    if (filters?.source && filters.source !== 'all') {
      entries = entries.filter((e) => e.source === filters.source);
    }
    if (filters?.status && filters.status !== 'all') {
      entries = entries.filter((e) => e.status === filters.status);
    }
    if (filters?.currency && filters.currency !== 'all') {
      entries = entries.filter((e) => e.currency === normalizeCurrencyCode(filters.currency));
    }
    if (filters?.search && filters.search.trim()) {
      const q = filters.search.trim().toLowerCase();
      entries = entries.filter(
        (e) =>
          e.personName.toLowerCase().includes(q) ||
          e.fundName.toLowerCase().includes(q) ||
          String(e.reference || '').toLowerCase().includes(q) ||
          String(e.receiptNumber || '').toLowerCase().includes(q) ||
          String(e.notes || '').toLowerCase().includes(q)
      );
    }

    return entries.sort((a, b) => b.paidAt.localeCompare(a.paidAt));
  }

  public async recordIncome(
    orgId: string,
    input: {
      personId?: string;
      personName?: string;
      fundId?: string;
      fundName: string;
      amountMinor: number;
      currency?: FinanceCurrency;
      fxRateToBase?: number;
      method: FinancePaymentMethod;
      provider?: Donation['provider'];
      reference?: string;
      serviceId?: string;
      accountId?: string;
      notes?: string;
      paidAt?: string;
      pledgeId?: string;
      source?: 'manual' | 'paystack';
    },
    actor: { id: string; email: string; role: string }
  ): Promise<FinanceIncomeEntry> {
    const cleanOrg = orgId.trim().toLowerCase();
    const settings = await this.ensureSettingsInternal(cleanOrg);
    const currency = input.currency ? normalizeCurrencyCode(input.currency) : settings.baseCurrency;
    const fxRateToBase =
      currency === settings.baseCurrency
        ? 1
        : input.fxRateToBase && input.fxRateToBase > 0
        ? input.fxRateToBase
        : await this.resolveFxRate(cleanOrg, currency, settings.baseCurrency);
    const amountMinor = Math.round(Number(input.amountMinor || 0));
    if (amountMinor <= 0) {
      throw new FinanceStoreError('INVALID_AMOUNT', 'Amount must be greater than zero.', 400);
    }
    const baseAmountMinor = convertToBaseMinor(amountMinor, fxRateToBase);
    const receiptNumber = await this.allocateNextReceiptNumber(cleanOrg);

    const created = await platformStore.createDonation(cleanOrg, {
      personId: input.personId,
      personName: (input.personName || '').trim() || 'Anonymous / Visitor',
      fundId: input.fundId,
      fundName: input.fundName.trim(),
      amountMinor,
      currency,
      fxRateToBase,
      baseAmountMinor,
      method: input.method,
      provider: input.provider || providerFromMethod(input.method),
      status: 'paid',
      source: input.source || 'manual',
      receiptNumber,
      serviceId: input.serviceId,
      accountId: input.accountId,
      notes: input.notes,
      recordedBy: actor.id,
      paidAt: input.paidAt || new Date().toISOString().slice(0, 10),
      reference: input.reference || receiptNumber,
    });

    const entry = mapDonationToIncome(cleanOrg, created, settings.baseCurrency);

    if (input.pledgeId) {
      await this.linkPledgePaymentInternal(cleanOrg, input.pledgeId, entry, actor.id);
    }

    await this.audit({
      orgId: cleanOrg,
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'finance.income_recorded',
      targetType: 'donation',
      targetId: entry.id,
      metadata: {
        receiptNumber,
        amountMinor,
        currency,
        baseAmountMinor,
        fundName: entry.fundName,
        method: entry.method,
      },
    });
    return entry;
  }

  public async voidIncome(
    orgId: string,
    donationId: string,
    reason: string,
    actor: { id: string; email: string; role: string }
  ): Promise<FinanceIncomeEntry> {
    const cleanOrg = orgId.trim().toLowerCase();
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      throw new FinanceStoreError('REASON_REQUIRED', 'A reversal/void reason is required.', 400);
    }
    const existing = (await this.listIncome(cleanOrg)).find((i) => i.id === donationId);
    if (!existing) {
      throw new FinanceStoreError('INCOME_NOT_FOUND', 'Income entry not found.', 404);
    }
    if (existing.status === 'voided') {
      throw new FinanceStoreError('ALREADY_VOIDED', 'This income entry has already been voided.', 409);
    }

    const updated = await platformStore.updateDonationById(cleanOrg, donationId, {
      status: 'voided',
      voidedAt: new Date().toISOString(),
      voidedBy: actor.id,
      voidReason: cleanReason,
    });
    if (!updated) {
      throw new FinanceStoreError('VOID_FAILED', 'Unable to void income entry.', 500);
    }

    await this.audit({
      orgId: cleanOrg,
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'finance.income_voided',
      targetType: 'donation',
      targetId: donationId,
      reason: cleanReason,
      metadata: {
        receiptNumber: existing.receiptNumber,
        baseAmountMinor: existing.baseAmountMinor,
      },
    });
    const settings = await this.ensureSettingsInternal(cleanOrg);
    return mapDonationToIncome(cleanOrg, updated, settings.baseCurrency);
  }

  // =========================================================================
  // EXPENSE VOUCHERS & DUAL-CONTROL APPROVALS
  // =========================================================================

  private mapExpenseRow(r: any, orgId: string): FinanceExpenseVoucher {
    return {
      id: String(r.id),
      organizationId: orgId,
      voucherNumber: String(r.voucher_number),
      payeeName: String(r.payee_name),
      category: String(r.category),
      fundId: r.fund_id || null,
      fundName: r.fund_name || null,
      accountId: r.account_id || null,
      accountName: r.account_name || null,
      currency: normalizeCurrencyCode(r.currency),
      amountMinor: Number(r.amount_minor || 0),
      fxRateToBase: Number(r.fx_rate_to_base || 1),
      baseAmountMinor: Number(r.base_amount_minor || r.amount_minor || 0),
      description: String(r.description || ''),
      receiptReference: r.receipt_reference || null,
      paymentMethod: r.payment_method as FinancePaymentMethod,
      status: r.status as FinanceVoucherStatus,
      expenseDate: String(r.expense_date || '').slice(0, 10),
      requestedBy: String(r.requested_by),
      requestedByName: r.requested_by_name || null,
      submittedAt: r.submitted_at || null,
      approvedBy: r.approved_by || null,
      approvedByName: r.approved_by_name || null,
      approvedAt: r.approved_at || null,
      rejectionReason: r.rejection_reason || null,
      paidAt: r.paid_at || null,
      paidBy: r.paid_by || null,
      paymentReference: r.payment_reference || null,
      voidedAt: r.voided_at || null,
      voidedBy: r.voided_by || null,
      voidReason: r.void_reason || null,
      reconciliationLineId: r.reconciliation_line_id || null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public async listExpenses(
    orgId: string,
    filters?: { status?: string; startDate?: string; endDate?: string; category?: string; search?: string }
  ): Promise<FinanceExpenseVoucher[]> {
    const cleanOrg = orgId.trim().toLowerCase();
    let list: FinanceExpenseVoucher[];

    if (this.supabase && UUID_REGEX.test(cleanOrg)) {
      const { data, error } = await this.supabase
        .from('finance_expenses')
        .select('*')
        .eq('organization_id', cleanOrg)
        .order('expense_date', { ascending: false })
        .order('created_at', { ascending: false });
      if (!error && data) {
        const funds = await this.ensureDefaultFunds(cleanOrg);
        const accounts = await this.listRawAccounts(cleanOrg);
        list = data.map((r: any) => {
          const v = this.mapExpenseRow(r, cleanOrg);
          v.fundName = funds.find((f) => f.id === v.fundId)?.name || v.fundName || null;
          v.accountName = accounts.find((a) => a.id === v.accountId)?.name || v.accountName || null;
          return v;
        });
      } else {
        list = [...(this.expensesByOrg.get(cleanOrg) || [])];
      }
    } else {
      list = [...(this.expensesByOrg.get(cleanOrg) || [])];
    }

    if (filters?.status && filters.status !== 'all') {
      list = list.filter((e) => e.status === filters.status);
    }
    if (filters?.category && filters.category !== 'all') {
      list = list.filter((e) => e.category.toLowerCase() === filters.category!.toLowerCase());
    }
    if (filters?.startDate || filters?.endDate) {
      list = list.filter((e) => isDateInRange(e.expenseDate, filters.startDate, filters.endDate));
    }
    if (filters?.search && filters.search.trim()) {
      const q = filters.search.trim().toLowerCase();
      list = list.filter(
        (e) =>
          e.voucherNumber.toLowerCase().includes(q) ||
          e.payeeName.toLowerCase().includes(q) ||
          e.description.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q)
      );
    }

    return list.sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));
  }

  private async saveExpenseRecord(cleanOrg: string, voucher: FinanceExpenseVoucher): Promise<void> {
    if (this.supabase && UUID_REGEX.test(cleanOrg)) {
      const { error } = await this.supabase
        .from('finance_expenses')
        .upsert({
          id: voucher.id,
          organization_id: cleanOrg,
          voucher_number: voucher.voucherNumber,
          payee_name: voucher.payeeName,
          category: voucher.category,
          fund_id: voucher.fundId && UUID_REGEX.test(voucher.fundId) ? voucher.fundId : null,
          account_id: voucher.accountId && UUID_REGEX.test(voucher.accountId) ? voucher.accountId : null,
          currency: voucher.currency,
          amount_minor: voucher.amountMinor,
          fx_rate_to_base: voucher.fxRateToBase,
          base_amount_minor: voucher.baseAmountMinor,
          description: voucher.description,
          receipt_reference: voucher.receiptReference || null,
          payment_method: voucher.paymentMethod,
          status: voucher.status,
          expense_date: voucher.expenseDate,
          requested_by: voucher.requestedBy,
          requested_by_name: voucher.requestedByName || null,
          submitted_at: voucher.submittedAt || null,
          approved_by: voucher.approvedBy || null,
          approved_by_name: voucher.approvedByName || null,
          approved_at: voucher.approvedAt || null,
          rejection_reason: voucher.rejectionReason || null,
          paid_at: voucher.paidAt || null,
          paid_by: voucher.paidBy || null,
          payment_reference: voucher.paymentReference || null,
          voided_at: voucher.voidedAt || null,
          voided_by: voucher.voidedBy || null,
          void_reason: voucher.voidReason || null,
          reconciliation_line_id:
            voucher.reconciliationLineId && UUID_REGEX.test(voucher.reconciliationLineId)
              ? voucher.reconciliationLineId
              : null,
          created_at: voucher.createdAt,
          updated_at: voucher.updatedAt,
        });
      if (error && !this.isMissingTable(error)) {
        throw new FinanceStoreError('VOUCHER_SAVE_FAILED', error.message, 500);
      }
      return;
    }

    const existing = this.expensesByOrg.get(cleanOrg) || [];
    const idx = existing.findIndex((e) => e.id === voucher.id);
    const next = [...existing];
    if (idx >= 0) next[idx] = voucher;
    else next.unshift(voucher);
    this.expensesByOrg.set(cleanOrg, next);
  }

  public async createExpenseVoucher(
    orgId: string,
    input: {
      payeeName: string;
      category: string;
      fundId?: string | null;
      fundName?: string | null;
      accountId?: string | null;
      currency?: FinanceCurrency;
      amountMinor: number;
      fxRateToBase?: number;
      description: string;
      receiptReference?: string | null;
      paymentMethod: FinancePaymentMethod;
      expenseDate?: string;
      submitNow?: boolean;
    },
    actor: { id: string; name: string; email: string; role: string }
  ): Promise<FinanceExpenseVoucher> {
    const cleanOrg = orgId.trim().toLowerCase();
    return this.withOrgLock(cleanOrg, async () => {
      const settings = await this.ensureSettingsInternal(cleanOrg);
      const currency = input.currency ? normalizeCurrencyCode(input.currency) : settings.baseCurrency;
      const fxRateToBase =
        currency === settings.baseCurrency
          ? 1
          : input.fxRateToBase && input.fxRateToBase > 0
          ? input.fxRateToBase
          : await this.resolveFxRate(cleanOrg, currency, settings.baseCurrency);
      const amountMinor = Math.round(Number(input.amountMinor || 0));
      if (amountMinor <= 0) {
        throw new FinanceStoreError('INVALID_AMOUNT', 'Voucher amount must be greater than zero.', 400);
      }
      const baseAmountMinor = convertToBaseMinor(amountMinor, fxRateToBase);
      const voucherNumber = await this.allocateNextVoucherNumber(cleanOrg);
      const now = new Date().toISOString();

      const funds = await this.ensureDefaultFunds(cleanOrg);
      const accounts = await this.listRawAccounts(cleanOrg);
      const resolvedFund = input.fundId
        ? funds.find((f) => f.id === input.fundId || f.code === input.fundId)
        : undefined;
      const resolvedAccount = input.accountId
        ? accounts.find((a) => a.id === input.accountId)
        : undefined;

      let status: FinanceVoucherStatus = 'draft';
      let approvedBy: string | null = null;
      let approvedByName: string | null = null;
      let approvedAt: string | null = null;
      let submittedAt: string | null = null;

      if (input.submitNow) {
        submittedAt = now;
        if (settings.autoApproveBelowMinor > 0 && baseAmountMinor <= settings.autoApproveBelowMinor) {
          status = 'approved';
          approvedBy = 'auto_policy';
          approvedByName = 'Auto-Approve Policy';
          approvedAt = now;
        } else {
          status = 'pending_approval';
        }
      }

      const voucher: FinanceExpenseVoucher = {
        id: randomUUID(),
        organizationId: cleanOrg,
        voucherNumber,
        payeeName: input.payeeName.trim(),
        category: input.category.trim(),
        fundId: resolvedFund?.id || input.fundId || null,
        fundName: resolvedFund?.name || input.fundName || null,
        accountId: resolvedAccount?.id || input.accountId || null,
        accountName: resolvedAccount?.name || null,
        currency,
        amountMinor,
        fxRateToBase,
        baseAmountMinor,
        description: input.description.trim(),
        receiptReference: input.receiptReference || null,
        paymentMethod: input.paymentMethod,
        status,
        expenseDate: (input.expenseDate || now.slice(0, 10)).slice(0, 10),
        requestedBy: actor.id,
        requestedByName: actor.name,
        submittedAt,
        approvedBy,
        approvedByName,
        approvedAt,
        createdAt: now,
        updatedAt: now,
      };

      await this.saveExpenseRecord(cleanOrg, voucher);
      await this.audit({
        orgId: cleanOrg,
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'finance.voucher_created',
        targetType: 'finance_expense',
        targetId: voucher.id,
        metadata: { voucherNumber, payeeName: voucher.payeeName, baseAmountMinor, status },
      });
      return voucher;
    });
  }

  private async transitionVoucher(
    orgId: string,
    voucherId: string,
    targetStatus: FinanceVoucherStatus,
    actor: { id: string; name: string; email: string; role: string },
    extra?: { reason?: string; paymentReference?: string; accountId?: string; paidAt?: string }
  ): Promise<FinanceExpenseVoucher> {
    const cleanOrg = orgId.trim().toLowerCase();
    return this.withOrgLock(cleanOrg, async () => {
      const list = await this.listExpenses(cleanOrg);
      const existing = list.find((v) => v.id === voucherId);
      if (!existing) {
        throw new FinanceStoreError('VOUCHER_NOT_FOUND', 'Expense voucher not found.', 404);
      }

      const allowed = VOUCHER_ALLOWED_TRANSITIONS[existing.status] || [];
      if (!allowed.includes(targetStatus)) {
        throw new FinanceStoreError(
          'INVALID_VOUCHER_TRANSITION',
          `Cannot move voucher from '${existing.status}' to '${targetStatus}'.`,
          409
        );
      }

      const settings = await this.ensureSettingsInternal(cleanOrg);
      const now = new Date().toISOString();
      const updated: FinanceExpenseVoucher = { ...existing, updatedAt: now };

      if (targetStatus === 'pending_approval') {
        updated.submittedAt = now;
        updated.rejectionReason = null;
        if (settings.autoApproveBelowMinor > 0 && existing.baseAmountMinor <= settings.autoApproveBelowMinor) {
          updated.status = 'approved';
          updated.approvedBy = 'auto_policy';
          updated.approvedByName = 'Auto-Approve Policy';
          updated.approvedAt = now;
        } else {
          updated.status = 'pending_approval';
        }
      } else if (targetStatus === 'approved') {
        if (settings.requireDualApproval && existing.requestedBy === actor.id) {
          throw new FinanceStoreError(
            'SELF_APPROVAL_BLOCKED',
            'Dual-control approval is active. A different authorised officer must approve your own voucher.',
            403
          );
        }
        updated.status = 'approved';
        updated.approvedBy = actor.id;
        updated.approvedByName = actor.name;
        updated.approvedAt = now;
        updated.rejectionReason = null;
      } else if (targetStatus === 'rejected') {
        if (!extra?.reason || extra.reason.trim().length < 3) {
          throw new FinanceStoreError('REASON_REQUIRED', 'A rejection reason is required.', 400);
        }
        updated.status = 'rejected';
        updated.rejectionReason = extra.reason.trim();
        updated.approvedBy = actor.id;
        updated.approvedByName = actor.name;
        updated.approvedAt = now;
      } else if (targetStatus === 'paid') {
        updated.status = 'paid';
        updated.paidAt = extra?.paidAt ? new Date(extra.paidAt).toISOString() : now;
        updated.paidBy = actor.id;
        updated.paymentReference = extra?.paymentReference?.trim() || updated.paymentReference || null;
        if (extra?.accountId) updated.accountId = extra.accountId;
      } else if (targetStatus === 'voided') {
        if (!extra?.reason || extra.reason.trim().length < 3) {
          throw new FinanceStoreError('REASON_REQUIRED', 'A void/reversal reason is required.', 400);
        }
        updated.status = 'voided';
        updated.voidedAt = now;
        updated.voidedBy = actor.id;
        updated.voidReason = extra.reason.trim();
      }

      await this.saveExpenseRecord(cleanOrg, updated);
      await this.audit({
        orgId: cleanOrg,
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: `finance.voucher_${updated.status}`,
        targetType: 'finance_expense',
        targetId: updated.id,
        reason: extra?.reason || null,
        metadata: { voucherNumber: updated.voucherNumber, baseAmountMinor: updated.baseAmountMinor },
      });
      return updated;
    });
  }

  public submitVoucher(orgId: string, id: string, actor: { id: string; name: string; email: string; role: string }) {
    return this.transitionVoucher(orgId, id, 'pending_approval', actor);
  }
  public approveVoucher(orgId: string, id: string, actor: { id: string; name: string; email: string; role: string }) {
    return this.transitionVoucher(orgId, id, 'approved', actor);
  }
  public rejectVoucher(orgId: string, id: string, reason: string, actor: { id: string; name: string; email: string; role: string }) {
    return this.transitionVoucher(orgId, id, 'rejected', actor, { reason });
  }
  public payVoucher(
    orgId: string,
    id: string,
    meta: { paymentReference?: string; accountId?: string; paidAt?: string },
    actor: { id: string; name: string; email: string; role: string }
  ) {
    return this.transitionVoucher(orgId, id, 'paid', actor, meta);
  }
  public voidVoucher(orgId: string, id: string, reason: string, actor: { id: string; name: string; email: string; role: string }) {
    return this.transitionVoucher(orgId, id, 'voided', actor, { reason });
  }

  // =========================================================================
  // PLEDGES & HARVEST CAMPAIGNS
  // =========================================================================

  private async linkPledgePaymentInternal(
    orgId: string,
    pledgeId: string,
    income: FinanceIncomeEntry,
    actorId: string
  ): Promise<void> {
    const cleanOrg = orgId.trim().toLowerCase();
    const now = new Date().toISOString();
    const payment: FinancePledgePayment = {
      id: randomUUID(),
      organizationId: cleanOrg,
      pledgeId,
      donationId: income.id,
      amountMinor: income.amountMinor,
      currency: income.currency,
      fxRateToBase: income.fxRateToBase,
      baseAmountMinor: income.baseAmountMinor,
      paidAt: income.paidAt,
      recordedBy: actorId,
      createdAt: now,
    };

    if (this.supabase && UUID_REGEX.test(cleanOrg) && UUID_REGEX.test(pledgeId)) {
      await this.supabase.from('finance_pledge_payments').insert({
        id: payment.id,
        organization_id: cleanOrg,
        pledge_id: pledgeId,
        donation_id: payment.donationId,
        amount_minor: payment.amountMinor,
        currency: payment.currency,
        fx_rate_to_base: payment.fxRateToBase,
        base_amount_minor: payment.baseAmountMinor,
        paid_at: payment.paidAt,
        recorded_by: actorId,
        created_at: now,
      });
    } else {
      const existing = this.pledgePaymentsByOrg.get(cleanOrg) || [];
      this.pledgePaymentsByOrg.set(cleanOrg, [...existing, payment]);
    }

    // Re-evaluate fulfillment status
    const pledges = await this.listPledges(cleanOrg);
    const target = pledges.find((p) => p.id === pledgeId);
    if (target && target.status === 'active' && target.fulfilledBaseMinor >= target.baseTargetMinor) {
      if (this.supabase && UUID_REGEX.test(cleanOrg) && UUID_REGEX.test(pledgeId)) {
        await this.supabase
          .from('finance_pledges')
          .update({ status: 'fulfilled', updated_at: now })
          .eq('organization_id', cleanOrg)
          .eq('id', pledgeId);
      } else {
        const rawList = this.pledgesByOrg.get(cleanOrg) || [];
        const idx = rawList.findIndex((p) => p.id === pledgeId);
        if (idx >= 0) {
          rawList[idx] = { ...rawList[idx], status: 'fulfilled', updatedAt: now };
          this.pledgesByOrg.set(cleanOrg, rawList);
        }
      }
    }
  }

  public async listPledges(orgId: string): Promise<FinancePledge[]> {
    const cleanOrg = orgId.trim().toLowerCase();
    const today = new Date().toISOString().slice(0, 10);

    let rawPledges: Array<
      Omit<FinancePledge, 'fulfilledBaseMinor' | 'outstandingBaseMinor' | 'progressPct' | 'isOverdue' | 'payments'>
    > = [];
    let payments: FinancePledgePayment[] = [];

    if (this.supabase && UUID_REGEX.test(cleanOrg)) {
      const [pRes, payRes] = await Promise.all([
        this.supabase
          .from('finance_pledges')
          .select('*')
          .eq('organization_id', cleanOrg)
          .order('created_at', { ascending: false }),
        this.supabase
          .from('finance_pledge_payments')
          .select('*')
          .eq('organization_id', cleanOrg)
          .order('paid_at', { ascending: false }),
      ]);
      if (!pRes.error && pRes.data) {
        rawPledges = pRes.data.map((r: any) => ({
          id: String(r.id),
          organizationId: cleanOrg,
          memberId: r.member_id || null,
          memberName: String(r.member_name),
          fundId: r.fund_id || null,
          fundName: String(r.fund_name),
          campaignName: String(r.campaign_name),
          currency: normalizeCurrencyCode(r.currency),
          targetAmountMinor: Number(r.target_amount_minor || 0),
          fxRateToBase: Number(r.fx_rate_to_base || 1),
          baseTargetMinor: Number(r.base_target_minor || 0),
          frequency: r.frequency as FinancePledgeFrequency,
          dueDate: r.due_date ? String(r.due_date).slice(0, 10) : null,
          status: r.status,
          notes: r.notes || null,
          createdBy: r.created_by || null,
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
        }));
      }
      if (!payRes.error && payRes.data) {
        payments = payRes.data.map((r: any) => ({
          id: String(r.id),
          organizationId: cleanOrg,
          pledgeId: String(r.pledge_id),
          donationId: String(r.donation_id),
          amountMinor: Number(r.amount_minor || 0),
          currency: normalizeCurrencyCode(r.currency),
          fxRateToBase: Number(r.fx_rate_to_base || 1),
          baseAmountMinor: Number(r.base_amount_minor || 0),
          paidAt: String(r.paid_at).slice(0, 10),
          recordedBy: r.recorded_by || null,
          createdAt: String(r.created_at),
        }));
      }
    } else {
      rawPledges = [...(this.pledgesByOrg.get(cleanOrg) || [])];
      payments = [...(this.pledgePaymentsByOrg.get(cleanOrg) || [])];
    }

    return rawPledges.map((p) => {
      const pPayments = payments.filter((pay) => pay.pledgeId === p.id);
      const fulfilledBaseMinor = pPayments.reduce((s, pay) => s + pay.baseAmountMinor, 0);
      const outstandingBaseMinor = Math.max(0, p.baseTargetMinor - fulfilledBaseMinor);
      const progressPct =
        p.baseTargetMinor > 0 ? Math.min(100, Math.round((fulfilledBaseMinor / p.baseTargetMinor) * 1000) / 10) : 0;
      const isOverdue = Boolean(
        p.status === 'active' && p.dueDate && p.dueDate < today && outstandingBaseMinor > 0
      );
      return {
        ...p,
        status: fulfilledBaseMinor >= p.baseTargetMinor && p.status === 'active' ? 'fulfilled' : p.status,
        fulfilledBaseMinor,
        outstandingBaseMinor,
        progressPct,
        isOverdue,
        payments: pPayments,
      };
    });
  }

  public async createPledge(
    orgId: string,
    input: {
      memberId?: string | null;
      memberName: string;
      fundId?: string | null;
      fundName: string;
      campaignName: string;
      currency?: FinanceCurrency;
      targetAmountMinor: number;
      fxRateToBase?: number;
      frequency?: FinancePledgeFrequency;
      dueDate?: string | null;
      notes?: string | null;
    },
    actor: { id: string; email: string; role: string }
  ): Promise<FinancePledge> {
    const cleanOrg = orgId.trim().toLowerCase();
    const settings = await this.ensureSettingsInternal(cleanOrg);
    const currency = input.currency ? normalizeCurrencyCode(input.currency) : settings.baseCurrency;
    const fxRateToBase =
      currency === settings.baseCurrency
        ? 1
        : input.fxRateToBase && input.fxRateToBase > 0
        ? input.fxRateToBase
        : await this.resolveFxRate(cleanOrg, currency, settings.baseCurrency);
    const targetAmountMinor = Math.round(Number(input.targetAmountMinor || 0));
    if (targetAmountMinor <= 0) {
      throw new FinanceStoreError('INVALID_AMOUNT', 'Pledge amount must be greater than zero.', 400);
    }
    const baseTargetMinor = convertToBaseMinor(targetAmountMinor, fxRateToBase);
    const now = new Date().toISOString();
    const id = randomUUID();

    if (this.supabase && UUID_REGEX.test(cleanOrg)) {
      const { error } = await this.supabase.from('finance_pledges').insert({
        id,
        organization_id: cleanOrg,
        member_id: input.memberId || null,
        member_name: input.memberName.trim(),
        fund_id: input.fundId && UUID_REGEX.test(input.fundId) ? input.fundId : null,
        fund_name: input.fundName.trim(),
        campaign_name: input.campaignName.trim(),
        currency,
        target_amount_minor: targetAmountMinor,
        fx_rate_to_base: fxRateToBase,
        base_target_minor: baseTargetMinor,
        frequency: input.frequency || 'one_time',
        due_date: input.dueDate || null,
        status: 'active',
        notes: input.notes || null,
        created_by: actor.id,
        created_at: now,
        updated_at: now,
      });
      if (error && !this.isMissingTable(error)) {
        throw new FinanceStoreError('PLEDGE_SAVE_FAILED', error.message, 500);
      }
    } else {
      const list = this.pledgesByOrg.get(cleanOrg) || [];
      this.pledgesByOrg.set(cleanOrg, [
        {
          id,
          organizationId: cleanOrg,
          memberId: input.memberId || null,
          memberName: input.memberName.trim(),
          fundId: input.fundId || null,
          fundName: input.fundName.trim(),
          campaignName: input.campaignName.trim(),
          currency,
          targetAmountMinor,
          fxRateToBase,
          baseTargetMinor,
          frequency: input.frequency || 'one_time',
          dueDate: input.dueDate || null,
          status: 'active',
          notes: input.notes || null,
          createdBy: actor.id,
          createdAt: now,
          updatedAt: now,
        },
        ...list,
      ]);
    }

    await this.audit({
      orgId: cleanOrg,
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'finance.pledge_created',
      targetType: 'finance_pledge',
      targetId: id,
      metadata: { memberName: input.memberName, campaignName: input.campaignName, baseTargetMinor },
    });

    const all = await this.listPledges(cleanOrg);
    return all.find((p) => p.id === id)!;
  }

  public async recordPledgeFulfillment(
    orgId: string,
    pledgeId: string,
    input: {
      amountMinor: number;
      currency?: FinanceCurrency;
      fxRateToBase?: number;
      method: FinancePaymentMethod;
      reference?: string;
      accountId?: string;
      paidAt?: string;
      notes?: string;
    },
    actor: { id: string; email: string; role: string }
  ): Promise<{ pledge: FinancePledge; income: FinanceIncomeEntry }> {
    const cleanOrg = orgId.trim().toLowerCase();
    const pledge = (await this.listPledges(cleanOrg)).find((p) => p.id === pledgeId);
    if (!pledge) {
      throw new FinanceStoreError('PLEDGE_NOT_FOUND', 'Pledge not found.', 404);
    }
    const income = await this.recordIncome(
      cleanOrg,
      {
        personId: pledge.memberId || undefined,
        personName: pledge.memberName,
        fundId: pledge.fundId || undefined,
        fundName: pledge.fundName,
        amountMinor: input.amountMinor,
        currency: input.currency || pledge.currency,
        fxRateToBase: input.fxRateToBase,
        method: input.method,
        reference: input.reference,
        accountId: input.accountId,
        paidAt: input.paidAt,
        notes: input.notes || `Pledge payment: ${pledge.campaignName}`,
        pledgeId,
      },
      actor
    );
    const updated = (await this.listPledges(cleanOrg)).find((p) => p.id === pledgeId)!;
    return { pledge: updated, income };
  }

  // =========================================================================
  // BUDGETS & VARIANCE
  // =========================================================================

  public async listBudgets(orgId: string, fiscalYear?: number): Promise<FinanceBudget[]> {
    const cleanOrg = orgId.trim().toLowerCase();
    const year = fiscalYear || new Date().getUTCFullYear();
    let raw: Array<Omit<FinanceBudget, 'actualSpentBaseMinor' | 'remainingMinor' | 'utilizationPct' | 'varianceState'>> = [];

    if (this.supabase && UUID_REGEX.test(cleanOrg)) {
      const { data, error } = await this.supabase
        .from('finance_budgets')
        .select('*')
        .eq('organization_id', cleanOrg)
        .eq('fiscal_year', year)
        .order('category', { ascending: true });
      if (!error && data) {
        raw = data.map((r: any) => ({
          id: String(r.id),
          organizationId: cleanOrg,
          fiscalYear: Number(r.fiscal_year),
          periodType: r.period_type as FinanceBudgetPeriodType,
          periodNumber: Number(r.period_number || 0),
          fundId: r.fund_id || null,
          fundName: r.fund_name || null,
          category: String(r.category),
          currency: normalizeCurrencyCode(r.currency),
          allocatedAmountMinor: Number(r.allocated_amount_minor || 0),
          notes: r.notes || null,
          createdBy: r.created_by || null,
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
        }));
      }
    } else {
      raw = (this.budgetsByOrg.get(cleanOrg) || []).filter((b) => b.fiscalYear === year);
    }

    const expenses = await this.listExpenses(cleanOrg, {
      status: 'paid',
      startDate: `${year}-01-01`,
      endDate: `${year}-12-31`,
    });

    return raw.map((b) => {
      const actualSpentBaseMinor = expenses
        .filter((e) => {
          if (e.category.toLowerCase() !== b.category.toLowerCase()) return false;
          if (b.fundId && e.fundId && b.fundId !== e.fundId) return false;
          if (b.periodType === 'quarterly' && b.periodNumber >= 1 && b.periodNumber <= 4) {
            const month = Number(e.expenseDate.slice(5, 7));
            const q = Math.ceil(month / 3);
            if (q !== b.periodNumber) return false;
          }
          return true;
        })
        .reduce((s, e) => s + e.baseAmountMinor, 0);
      const v = computeBudgetVariance(b.allocatedAmountMinor, actualSpentBaseMinor);
      return { ...b, actualSpentBaseMinor, ...v };
    });
  }

  public async upsertBudget(
    orgId: string,
    input: {
      id?: string;
      fiscalYear: number;
      periodType?: FinanceBudgetPeriodType;
      periodNumber?: number;
      fundId?: string | null;
      fundName?: string | null;
      category: string;
      allocatedAmountMinor: number;
      notes?: string | null;
    },
    actor: { id: string; email: string; role: string }
  ): Promise<FinanceBudget> {
    const cleanOrg = orgId.trim().toLowerCase();
    const settings = await this.ensureSettingsInternal(cleanOrg);
    const now = new Date().toISOString();
    const periodType: FinanceBudgetPeriodType = input.periodType || 'annual';
    const periodNumber = periodType === 'annual' ? 0 : Math.min(4, Math.max(1, input.periodNumber || 1));
    const allocated = Math.max(0, Math.round(Number(input.allocatedAmountMinor || 0)));
    const id = input.id || randomUUID();

    if (this.supabase && UUID_REGEX.test(cleanOrg)) {
      const { error } = await this.supabase.from('finance_budgets').upsert({
        id,
        organization_id: cleanOrg,
        fiscal_year: input.fiscalYear,
        period_type: periodType,
        period_number: periodNumber,
        fund_id: input.fundId && UUID_REGEX.test(input.fundId) ? input.fundId : null,
        fund_name: input.fundName || null,
        category: input.category.trim(),
        currency: settings.baseCurrency,
        allocated_amount_minor: allocated,
        notes: input.notes || null,
        created_by: actor.id,
        created_at: now,
        updated_at: now,
      });
      if (error && !this.isMissingTable(error)) {
        throw new FinanceStoreError('BUDGET_SAVE_FAILED', error.message, 500);
      }
    } else {
      const list = this.budgetsByOrg.get(cleanOrg) || [];
      const idx = list.findIndex(
        (b) =>
          b.id === id ||
          (b.fiscalYear === input.fiscalYear &&
            b.periodType === periodType &&
            b.periodNumber === periodNumber &&
            b.category.toLowerCase() === input.category.trim().toLowerCase() &&
            (b.fundId || '') === (input.fundId || ''))
      );
      const saved = {
        id: idx >= 0 ? list[idx].id : id,
        organizationId: cleanOrg,
        fiscalYear: input.fiscalYear,
        periodType,
        periodNumber,
        fundId: input.fundId || null,
        fundName: input.fundName || null,
        category: input.category.trim(),
        currency: settings.baseCurrency,
        allocatedAmountMinor: allocated,
        notes: input.notes || null,
        createdBy: actor.id,
        createdAt: idx >= 0 ? list[idx].createdAt : now,
        updatedAt: now,
      };
      const next = [...list];
      if (idx >= 0) next[idx] = saved;
      else next.push(saved);
      this.budgetsByOrg.set(cleanOrg, next);
    }

    await this.audit({
      orgId: cleanOrg,
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'finance.budget_saved',
      targetType: 'finance_budget',
      targetId: id,
      metadata: { fiscalYear: input.fiscalYear, category: input.category, allocatedAmountMinor: allocated },
    });

    const refreshed = await this.listBudgets(cleanOrg, input.fiscalYear);
    return refreshed.find((b) => b.id === id || b.category.toLowerCase() === input.category.trim().toLowerCase())!;
  }

  // =========================================================================
  // BANK / MOMO RECONCILIATION
  // =========================================================================

  private computeReconciliationView(
    base: Omit<FinanceReconciliation, 'matchedInMinor' | 'matchedOutMinor' | 'computedClosingMinor' | 'differenceMinor' | 'unmatchedCount' | 'lines'>,
    lines: FinanceReconciliationLine[],
    accounts: FinanceAccount[]
  ): FinanceReconciliation {
    const matchedInMinor = lines
      .filter((l) => l.matchStatus === 'matched' && l.direction === 'in')
      .reduce((s, l) => s + l.amountMinor, 0);
    const matchedOutMinor = lines
      .filter((l) => l.matchStatus === 'matched' && l.direction === 'out')
      .reduce((s, l) => s + l.amountMinor, 0);
    const computedClosingMinor = base.statementOpeningMinor + matchedInMinor - matchedOutMinor;
    const differenceMinor = base.statementClosingMinor - computedClosingMinor;
    const unmatchedCount = lines.filter((l) => l.matchStatus === 'unmatched').length;
    return {
      ...base,
      accountName: accounts.find((a) => a.id === base.accountId)?.name || base.accountName || null,
      matchedInMinor,
      matchedOutMinor,
      computedClosingMinor,
      differenceMinor,
      unmatchedCount,
      lines: [...lines].sort((a, b) => a.txnDate.localeCompare(b.txnDate)),
    };
  }

  public async listReconciliations(orgId: string): Promise<FinanceReconciliation[]> {
    const cleanOrg = orgId.trim().toLowerCase();
    const accounts = await this.listRawAccounts(cleanOrg);

    if (this.supabase && UUID_REGEX.test(cleanOrg)) {
      const [rRes, lRes] = await Promise.all([
        this.supabase
          .from('finance_reconciliations')
          .select('*')
          .eq('organization_id', cleanOrg)
          .order('created_at', { ascending: false }),
        this.supabase
          .from('finance_reconciliation_lines')
          .select('*')
          .eq('organization_id', cleanOrg),
      ]);
      if (!rRes.error && rRes.data) {
        const allLines: FinanceReconciliationLine[] = (lRes.data || []).map((l: any) => ({
          id: String(l.id),
          organizationId: cleanOrg,
          reconciliationId: String(l.reconciliation_id),
          txnDate: String(l.txn_date).slice(0, 10),
          description: String(l.description),
          reference: l.reference || null,
          amountMinor: Number(l.amount_minor || 0),
          direction: l.direction as FinanceReconDirection,
          matchStatus: l.match_status,
          matchedEntityType: l.matched_entity_type || null,
          matchedEntityId: l.matched_entity_id || null,
          matchedBy: l.matched_by || null,
          matchedAt: l.matched_at || null,
          createdAt: String(l.created_at),
        }));
        return rRes.data.map((r: any) =>
          this.computeReconciliationView(
            {
              id: String(r.id),
              organizationId: cleanOrg,
              accountId: String(r.account_id),
              periodStart: String(r.period_start).slice(0, 10),
              periodEnd: String(r.period_end).slice(0, 10),
              currency: normalizeCurrencyCode(r.currency),
              statementOpeningMinor: Number(r.statement_opening_minor || 0),
              statementClosingMinor: Number(r.statement_closing_minor || 0),
              status: r.status,
              reconciledAt: r.reconciled_at || null,
              reconciledBy: r.reconciled_by || null,
              notes: r.notes || null,
              createdAt: String(r.created_at),
              updatedAt: String(r.updated_at),
            },
            allLines.filter((l) => l.reconciliationId === String(r.id)),
            accounts
          )
        );
      }
    }

    const sessions = this.reconsByOrg.get(cleanOrg) || [];
    const lines = this.reconLinesByOrg.get(cleanOrg) || [];
    return sessions.map((s) =>
      this.computeReconciliationView(
        s,
        lines.filter((l) => l.reconciliationId === s.id),
        accounts
      )
    );
  }

  public async createReconciliation(
    orgId: string,
    input: {
      accountId: string;
      periodStart: string;
      periodEnd: string;
      statementOpeningMinor: number;
      statementClosingMinor: number;
      notes?: string | null;
      lines?: Array<{
        txnDate: string;
        description: string;
        reference?: string | null;
        amountMinor: number;
        direction: FinanceReconDirection;
      }>;
    },
    actor: { id: string; email: string; role: string }
  ): Promise<FinanceReconciliation> {
    const cleanOrg = orgId.trim().toLowerCase();
    const accounts = await this.listRawAccounts(cleanOrg);
    const account = accounts.find((a) => a.id === input.accountId);
    if (!account) {
      throw new FinanceStoreError('ACCOUNT_NOT_FOUND', 'Selected bank/MoMo account not found.', 404);
    }
    const now = new Date().toISOString();
    const id = randomUUID();

    if (this.supabase && UUID_REGEX.test(cleanOrg)) {
      const { error } = await this.supabase.from('finance_reconciliations').insert({
        id,
        organization_id: cleanOrg,
        account_id: account.id,
        period_start: input.periodStart,
        period_end: input.periodEnd,
        currency: account.currency,
        statement_opening_minor: Math.round(input.statementOpeningMinor),
        statement_closing_minor: Math.round(input.statementClosingMinor),
        status: 'in_progress',
        notes: input.notes || null,
        created_by: actor.id,
        created_at: now,
        updated_at: now,
      });
      if (error && !this.isMissingTable(error)) {
        throw new FinanceStoreError('RECON_CREATE_FAILED', error.message, 500);
      }
    } else {
      const list = this.reconsByOrg.get(cleanOrg) || [];
      this.reconsByOrg.set(cleanOrg, [
        {
          id,
          organizationId: cleanOrg,
          accountId: account.id,
          accountName: account.name,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          currency: account.currency,
          statementOpeningMinor: Math.round(input.statementOpeningMinor),
          statementClosingMinor: Math.round(input.statementClosingMinor),
          status: 'in_progress',
          notes: input.notes || null,
          createdAt: now,
          updatedAt: now,
        },
        ...list,
      ]);
    }

    if (input.lines && input.lines.length > 0) {
      await this.addReconciliationLines(cleanOrg, id, input.lines);
    }

    await this.audit({
      orgId: cleanOrg,
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'finance.reconciliation_created',
      targetType: 'finance_reconciliation',
      targetId: id,
      metadata: { accountName: account.name, lineCount: input.lines?.length || 0 },
    });

    const all = await this.listReconciliations(cleanOrg);
    return all.find((r) => r.id === id)!;
  }

  public async addReconciliationLines(
    orgId: string,
    reconciliationId: string,
    lines: Array<{
      txnDate: string;
      description: string;
      reference?: string | null;
      amountMinor: number;
      direction: FinanceReconDirection;
    }>
  ): Promise<FinanceReconciliationLine[]> {
    const cleanOrg = orgId.trim().toLowerCase();
    const now = new Date().toISOString();
    const built: FinanceReconciliationLine[] = lines
      .filter((l) => l.amountMinor > 0)
      .map((l) => ({
        id: randomUUID(),
        organizationId: cleanOrg,
        reconciliationId,
        txnDate: l.txnDate.slice(0, 10),
        description: l.description.trim().slice(0, 240),
        reference: l.reference ? l.reference.trim().slice(0, 120) : null,
        amountMinor: Math.round(l.amountMinor),
        direction: l.direction,
        matchStatus: 'unmatched',
        matchedEntityType: null,
        matchedEntityId: null,
        matchedBy: null,
        matchedAt: null,
        createdAt: now,
      }));

    if (built.length === 0) return [];

    if (this.supabase && UUID_REGEX.test(cleanOrg) && UUID_REGEX.test(reconciliationId)) {
      const { error } = await this.supabase.from('finance_reconciliation_lines').insert(
        built.map((l) => ({
          id: l.id,
          organization_id: cleanOrg,
          reconciliation_id: reconciliationId,
          txn_date: l.txnDate,
          description: l.description,
          reference: l.reference,
          amount_minor: l.amountMinor,
          direction: l.direction,
          match_status: 'unmatched',
          created_at: now,
        }))
      );
      if (error && !this.isMissingTable(error)) {
        throw new FinanceStoreError('RECON_LINES_FAILED', error.message, 500);
      }
      return built;
    }

    const existing = this.reconLinesByOrg.get(cleanOrg) || [];
    this.reconLinesByOrg.set(cleanOrg, [...existing, ...built]);
    return built;
  }

  public async autoSuggestMatches(
    orgId: string,
    reconciliationId: string
  ): Promise<
    Array<{
      lineId: string;
      entityType: 'donation' | 'expense';
      entityId: string;
      label: string;
      confidence: 'high' | 'medium';
    }>
  > {
    const cleanOrg = orgId.trim().toLowerCase();
    const session = (await this.listReconciliations(cleanOrg)).find((r) => r.id === reconciliationId);
    if (!session) throw new FinanceStoreError('RECON_NOT_FOUND', 'Reconciliation session not found.', 404);

    const [income, expenses] = await Promise.all([
      this.listIncome(cleanOrg, { status: 'paid' }),
      this.listExpenses(cleanOrg, { status: 'paid' }),
    ]);

    const usedDonations = new Set(
      session.lines.filter((l) => l.matchedEntityType === 'donation' && l.matchedEntityId).map((l) => l.matchedEntityId!)
    );
    const usedExpenses = new Set(
      session.lines.filter((l) => l.matchedEntityType === 'expense' && l.matchedEntityId).map((l) => l.matchedEntityId!)
    );

    const dayDiff = (a: string, b: string) =>
      Math.abs(new Date(a).getTime() - new Date(b).getTime()) / (1000 * 60 * 60 * 24);

    const suggestions: Array<{
      lineId: string;
      entityType: 'donation' | 'expense';
      entityId: string;
      label: string;
      confidence: 'high' | 'medium';
    }> = [];

    for (const line of session.lines) {
      if (line.matchStatus !== 'unmatched') continue;
      if (line.direction === 'in') {
        const candidate = income.find((d) => {
          if (usedDonations.has(d.id)) return false;
          if (d.amountMinor !== line.amountMinor && d.baseAmountMinor !== line.amountMinor) return false;
          const refHit =
            line.reference &&
            d.reference &&
            d.reference.toLowerCase().includes(line.reference.toLowerCase());
          return Boolean(refHit) || dayDiff(d.paidAt, line.txnDate) <= 3;
        });
        if (candidate) {
          usedDonations.add(candidate.id);
          const refHit = Boolean(
            line.reference &&
              candidate.reference &&
              candidate.reference.toLowerCase().includes(line.reference.toLowerCase())
          );
          suggestions.push({
            lineId: line.id,
            entityType: 'donation',
            entityId: candidate.id,
            label: `${candidate.receiptNumber || candidate.reference || 'Income'} · ${candidate.personName} (${candidate.fundName})`,
            confidence: refHit ? 'high' : 'medium',
          });
        }
      } else {
        const candidate = expenses.find((e) => {
          if (usedExpenses.has(e.id)) return false;
          if (e.amountMinor !== line.amountMinor && e.baseAmountMinor !== line.amountMinor) return false;
          const refHit =
            line.reference &&
            (e.voucherNumber.toLowerCase().includes(line.reference.toLowerCase()) ||
              String(e.paymentReference || '').toLowerCase().includes(line.reference.toLowerCase()));
          return Boolean(refHit) || dayDiff(e.expenseDate, line.txnDate) <= 3;
        });
        if (candidate) {
          usedExpenses.add(candidate.id);
          suggestions.push({
            lineId: line.id,
            entityType: 'expense',
            entityId: candidate.id,
            label: `${candidate.voucherNumber} · ${candidate.payeeName} (${candidate.category})`,
            confidence: line.reference ? 'high' : 'medium',
          });
        }
      }
    }

    return suggestions;
  }

  public async updateReconLineMatch(
    orgId: string,
    reconciliationId: string,
    lineId: string,
    action: {
      matchStatus: 'matched' | 'unmatched' | 'ignored';
      matchedEntityType?: 'donation' | 'expense' | null;
      matchedEntityId?: string | null;
    },
    actor: { id: string; email: string; role: string }
  ): Promise<FinanceReconciliation> {
    const cleanOrg = orgId.trim().toLowerCase();
    const now = new Date().toISOString();

    if (this.supabase && UUID_REGEX.test(cleanOrg) && UUID_REGEX.test(lineId)) {
      const { error } = await this.supabase
        .from('finance_reconciliation_lines')
        .update({
          match_status: action.matchStatus,
          matched_entity_type: action.matchStatus === 'matched' ? action.matchedEntityType || null : null,
          matched_entity_id: action.matchStatus === 'matched' ? action.matchedEntityId || null : null,
          matched_by: action.matchStatus === 'matched' ? actor.id : null,
          matched_at: action.matchStatus === 'matched' ? now : null,
        })
        .eq('organization_id', cleanOrg)
        .eq('reconciliation_id', reconciliationId)
        .eq('id', lineId);
      if (error && !this.isMissingTable(error)) {
        throw new FinanceStoreError('RECON_MATCH_FAILED', error.message, 500);
      }
    } else {
      const list = this.reconLinesByOrg.get(cleanOrg) || [];
      const idx = list.findIndex((l) => l.reconciliationId === reconciliationId && l.id === lineId);
      if (idx < 0) throw new FinanceStoreError('LINE_NOT_FOUND', 'Statement line not found.', 404);
      const next = [...list];
      next[idx] = {
        ...next[idx],
        matchStatus: action.matchStatus,
        matchedEntityType: action.matchStatus === 'matched' ? action.matchedEntityType || null : null,
        matchedEntityId: action.matchStatus === 'matched' ? action.matchedEntityId || null : null,
        matchedBy: action.matchStatus === 'matched' ? actor.id : null,
        matchedAt: action.matchStatus === 'matched' ? now : null,
      };
      this.reconLinesByOrg.set(cleanOrg, next);
    }

    if (action.matchStatus === 'matched' && action.matchedEntityType === 'donation' && action.matchedEntityId) {
      await platformStore.updateDonationById(cleanOrg, action.matchedEntityId, { reconciliationLineId: lineId });
    }

    const all = await this.listReconciliations(cleanOrg);
    const updated = all.find((r) => r.id === reconciliationId);
    if (!updated) throw new FinanceStoreError('RECON_NOT_FOUND', 'Reconciliation session not found.', 404);
    return updated;
  }

  public async finalizeReconciliation(
    orgId: string,
    reconciliationId: string,
    actor: { id: string; email: string; role: string }
  ): Promise<FinanceReconciliation> {
    const cleanOrg = orgId.trim().toLowerCase();
    const session = (await this.listReconciliations(cleanOrg)).find((r) => r.id === reconciliationId);
    if (!session) throw new FinanceStoreError('RECON_NOT_FOUND', 'Reconciliation session not found.', 404);
    const now = new Date().toISOString();

    if (this.supabase && UUID_REGEX.test(cleanOrg) && UUID_REGEX.test(reconciliationId)) {
      await this.supabase
        .from('finance_reconciliations')
        .update({ status: 'reconciled', reconciled_at: now, reconciled_by: actor.id, updated_at: now })
        .eq('organization_id', cleanOrg)
        .eq('id', reconciliationId);
      await this.supabase
        .from('finance_accounts')
        .update({ last_reconciled_at: now, updated_at: now })
        .eq('organization_id', cleanOrg)
        .eq('id', session.accountId);
    } else {
      const list = this.reconsByOrg.get(cleanOrg) || [];
      const idx = list.findIndex((r) => r.id === reconciliationId);
      if (idx >= 0) {
        list[idx] = { ...list[idx], status: 'reconciled', reconciledAt: now, reconciledBy: actor.id, updatedAt: now };
        this.reconsByOrg.set(cleanOrg, list);
      }
      const accs = this.accountsByOrg.get(cleanOrg) || [];
      const aIdx = accs.findIndex((a) => a.id === session.accountId);
      if (aIdx >= 0) {
        accs[aIdx] = { ...accs[aIdx], lastReconciledAt: now, updatedAt: now };
        this.accountsByOrg.set(cleanOrg, accs);
      }
    }

    await this.audit({
      orgId: cleanOrg,
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'finance.reconciliation_finalized',
      targetType: 'finance_reconciliation',
      targetId: reconciliationId,
      metadata: { differenceMinor: session.differenceMinor, unmatchedCount: session.unmatchedCount },
    });

    const all = await this.listReconciliations(cleanOrg);
    return all.find((r) => r.id === reconciliationId)!;
  }

  // =========================================================================
  // OVERVIEW, REPORTS & MEMBER GIVING STATEMENTS
  // =========================================================================

  public async getOverview(
    orgId: string,
    periodStart: string,
    periodEnd: string
  ): Promise<FinanceOverviewResponse> {
    const cleanOrg = orgId.trim().toLowerCase();
    const [settings, incomeAll, expensesAll, pledges, recons] = await Promise.all([
      this.getSettings(cleanOrg),
      this.listIncome(cleanOrg),
      this.listExpenses(cleanOrg),
      this.listPledges(cleanOrg),
      this.listReconciliations(cleanOrg),
    ]);

    const periodIncome = incomeAll.filter(
      (i) => i.status === 'paid' && isDateInRange(i.paidAt, periodStart, periodEnd)
    );
    const periodExpenses = expensesAll.filter(
      (e) => e.status === 'paid' && isDateInRange(e.expenseDate, periodStart, periodEnd)
    );
    const pendingVouchers = expensesAll.filter((e) => e.status === 'pending_approval');

    const totalIncomeBaseMinor = periodIncome.reduce((s, i) => s + i.baseAmountMinor, 0);
    const totalExpensesBaseMinor = periodExpenses.reduce((s, e) => s + e.baseAmountMinor, 0);
    const paystackIncomeBaseMinor = periodIncome
      .filter((i) => i.source === 'paystack')
      .reduce((s, i) => s + i.baseAmountMinor, 0);
    const manualIncomeBaseMinor = totalIncomeBaseMinor - paystackIncomeBaseMinor;
    const unmatchedReconCount = recons.reduce((s, r) => s + r.unmatchedCount, 0);
    const overduePledges = pledges.filter((p) => p.isOverdue);

    // Build 6-month trend series ending at periodEnd
    const endDate = new Date(`${periodEnd}T00:00:00Z`);
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthlySeries: FinanceOverviewResponse['monthlySeries'] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth() - i, 1));
      const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      monthlySeries.push({
        month: ym,
        label: `${monthNames[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`,
        incomeMinor: incomeAll
          .filter((inc) => inc.status === 'paid' && inc.paidAt.startsWith(ym))
          .reduce((s, inc) => s + inc.baseAmountMinor, 0),
        expensesMinor: expensesAll
          .filter((exp) => exp.status === 'paid' && exp.expenseDate.startsWith(ym))
          .reduce((s, exp) => s + exp.baseAmountMinor, 0),
      });
    }

    // Fund breakdown for period
    const fundMap = new Map<string, { income: number; expense: number }>();
    for (const i of periodIncome) {
      const k = i.fundName || 'General Tithe';
      const cur = fundMap.get(k) || { income: 0, expense: 0 };
      cur.income += i.baseAmountMinor;
      fundMap.set(k, cur);
    }
    for (const e of periodExpenses) {
      const k = e.fundName || e.category || 'General';
      const cur = fundMap.get(k) || { income: 0, expense: 0 };
      cur.expense += e.baseAmountMinor;
      fundMap.set(k, cur);
    }
    const fundBreakdown = Array.from(fundMap.entries())
      .map(([fundName, v]) => ({
        fundName,
        incomeBaseMinor: v.income,
        expenseBaseMinor: v.expense,
        netBaseMinor: v.income - v.expense,
        sharePct:
          totalIncomeBaseMinor > 0 ? Math.round((v.income / totalIncomeBaseMinor) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.incomeBaseMinor - a.incomeBaseMinor);

    // Action Required queue
    const actionQueue: FinanceActionItem[] = [
      ...pendingVouchers.slice(0, 4).map((v) => ({
        id: `vch_${v.id}`,
        kind: 'voucher_approval' as const,
        title: `${v.voucherNumber} · ${v.payeeName}`,
        subtitle: `${v.category} awaiting approval`,
        amountMinor: v.baseAmountMinor,
        currency: settings.baseCurrency,
        targetTab: 'expenses' as const,
        dueDate: v.expenseDate,
      })),
      ...recons
        .filter((r) => r.unmatchedCount > 0)
        .slice(0, 2)
        .map((r) => ({
          id: `rec_${r.id}`,
          kind: 'unmatched_recon' as const,
          title: `${r.accountName || 'Account'} reconciliation`,
          subtitle: `${r.unmatchedCount} unmatched statement line(s)`,
          targetTab: 'reconciliation' as const,
          dueDate: r.periodEnd,
        })),
      ...overduePledges.slice(0, 3).map((p) => ({
        id: `plg_${p.id}`,
        kind: 'pledge_due' as const,
        title: `${p.memberName} · ${p.campaignName}`,
        subtitle: `Overdue pledge (${p.progressPct}% fulfilled)`,
        amountMinor: p.outstandingBaseMinor,
        currency: settings.baseCurrency,
        targetTab: 'pledges' as const,
        dueDate: p.dueDate,
      })),
    ];

    return {
      baseCurrency: settings.baseCurrency,
      periodStart,
      periodEnd,
      kpis: {
        totalIncomeBaseMinor,
        totalExpensesBaseMinor,
        netSurplusBaseMinor: totalIncomeBaseMinor - totalExpensesBaseMinor,
        pendingApprovalsCount: pendingVouchers.length,
        pendingApprovalsBaseMinor: pendingVouchers.reduce((s, v) => s + v.baseAmountMinor, 0),
        paidIncomeCount: periodIncome.length,
        paidExpenseCount: periodExpenses.length,
        paystackIncomeBaseMinor,
        manualIncomeBaseMinor,
        unmatchedReconCount,
        overduePledgesCount: overduePledges.length,
      },
      monthlySeries,
      fundBreakdown,
      actionQueue,
      settings,
    };
  }

  public async buildReport(
    orgId: string,
    reportType: FinanceReportType,
    periodStart: string,
    periodEnd: string,
    fiscalYear?: number
  ): Promise<FinanceReportResponse> {
    const cleanOrg = orgId.trim().toLowerCase();
    const settings = await this.getSettings(cleanOrg);
    const year = fiscalYear || Number(periodStart.slice(0, 4)) || new Date().getUTCFullYear();
    const generatedAt = new Date().toISOString();

    if (reportType === 'fund_summary') {
      const funds = await this.listFunds(cleanOrg, true);
      return {
        reportType,
        baseCurrency: settings.baseCurrency,
        periodStart,
        periodEnd,
        generatedAt,
        summary: {
          totalFunds: funds.length,
          totalBalanceMinor: funds.reduce((s, f) => s + (f.balanceBaseMinor || 0), 0),
        },
        columns: [
          { key: 'code', label: 'Code' },
          { key: 'name', label: 'Fund' },
          { key: 'type', label: 'Type' },
          { key: 'income', label: `Income (${settings.baseCurrency})`, align: 'right' },
          { key: 'expenses', label: `Expenses (${settings.baseCurrency})`, align: 'right' },
          { key: 'balance', label: `Net Balance (${settings.baseCurrency})`, align: 'right' },
        ],
        rows: funds.map((f) => ({
          code: f.code,
          name: f.name,
          type: f.isRestricted ? 'Restricted' : 'Unrestricted',
          income: ((f.totalIncomeBaseMinor || 0) / 100).toFixed(2),
          expenses: ((f.totalExpensesBaseMinor || 0) / 100).toFixed(2),
          balance: ((f.balanceBaseMinor || 0) / 100).toFixed(2),
        })),
      };
    }

    if (reportType === 'budget_variance') {
      const budgets = await this.listBudgets(cleanOrg, year);
      const totalAllocated = budgets.reduce((s, b) => s + b.allocatedAmountMinor, 0);
      const totalSpent = budgets.reduce((s, b) => s + b.actualSpentBaseMinor, 0);
      return {
        reportType,
        baseCurrency: settings.baseCurrency,
        periodStart: `${year}-01-01`,
        periodEnd: `${year}-12-31`,
        generatedAt,
        summary: {
          fiscalYear: year,
          totalAllocatedMinor: totalAllocated,
          totalSpentMinor: totalSpent,
          varianceMinor: totalAllocated - totalSpent,
        },
        columns: [
          { key: 'category', label: 'Category' },
          { key: 'period', label: 'Period' },
          { key: 'allocated', label: `Budget (${settings.baseCurrency})`, align: 'right' },
          { key: 'actual', label: `Actual (${settings.baseCurrency})`, align: 'right' },
          { key: 'remaining', label: `Variance (${settings.baseCurrency})`, align: 'right' },
          { key: 'status', label: 'Status' },
        ],
        rows: budgets.map((b) => ({
          category: b.category,
          period: b.periodType === 'annual' ? `${b.fiscalYear} Annual` : `${b.fiscalYear} Q${b.periodNumber}`,
          allocated: (b.allocatedAmountMinor / 100).toFixed(2),
          actual: (b.actualSpentBaseMinor / 100).toFixed(2),
          remaining: (b.remainingMinor / 100).toFixed(2),
          status:
            b.varianceState === 'over_budget'
              ? 'Over Budget'
              : b.varianceState === 'near_limit'
              ? 'Near Limit'
              : 'Under Budget',
        })),
      };
    }

    if (reportType === 'pledge_fulfillment') {
      const pledges = await this.listPledges(cleanOrg);
      return {
        reportType,
        baseCurrency: settings.baseCurrency,
        periodStart,
        periodEnd,
        generatedAt,
        summary: {
          totalPledgedMinor: pledges.reduce((s, p) => s + p.baseTargetMinor, 0),
          totalFulfilledMinor: pledges.reduce((s, p) => s + p.fulfilledBaseMinor, 0),
          outstandingMinor: pledges.reduce((s, p) => s + p.outstandingBaseMinor, 0),
        },
        columns: [
          { key: 'member', label: 'Member' },
          { key: 'campaign', label: 'Campaign' },
          { key: 'fund', label: 'Fund' },
          { key: 'pledged', label: `Pledged (${settings.baseCurrency})`, align: 'right' },
          { key: 'fulfilled', label: `Fulfilled (${settings.baseCurrency})`, align: 'right' },
          { key: 'outstanding', label: `Outstanding (${settings.baseCurrency})`, align: 'right' },
          { key: 'status', label: 'Status' },
        ],
        rows: pledges.map((p) => ({
          member: p.memberName,
          campaign: p.campaignName,
          fund: p.fundName,
          pledged: (p.baseTargetMinor / 100).toFixed(2),
          fulfilled: (p.fulfilledBaseMinor / 100).toFixed(2),
          outstanding: (p.outstandingBaseMinor / 100).toFixed(2),
          status: p.isOverdue ? 'Overdue' : p.status,
        })),
      };
    }

    const [income, expenses] = await Promise.all([
      this.listIncome(cleanOrg, { startDate: periodStart, endDate: periodEnd, status: 'paid' }),
      this.listExpenses(cleanOrg, { startDate: periodStart, endDate: periodEnd, status: 'paid' }),
    ]);
    const totalIncome = income.reduce((s, i) => s + i.baseAmountMinor, 0);
    const totalExpenses = expenses.reduce((s, e) => s + e.baseAmountMinor, 0);

    if (reportType === 'income_expenditure') {
      const rows: FinanceReportResponse['rows'] = [];
      const incByFund = new Map<string, number>();
      income.forEach((i) => incByFund.set(i.fundName, (incByFund.get(i.fundName) || 0) + i.baseAmountMinor));
      for (const [k, v] of incByFund.entries()) {
        rows.push({ section: 'Income', item: k, amount: (v / 100).toFixed(2) });
      }
      const expByCat = new Map<string, number>();
      expenses.forEach((e) => expByCat.set(e.category, (expByCat.get(e.category) || 0) + e.baseAmountMinor));
      for (const [k, v] of expByCat.entries()) {
        rows.push({ section: 'Expenditure', item: k, amount: (-v / 100).toFixed(2) });
      }
      return {
        reportType,
        baseCurrency: settings.baseCurrency,
        periodStart,
        periodEnd,
        generatedAt,
        summary: {
          totalIncomeMinor: totalIncome,
          totalExpensesMinor: totalExpenses,
          netSurplusMinor: totalIncome - totalExpenses,
        },
        columns: [
          { key: 'section', label: 'Section' },
          { key: 'item', label: 'Fund / Category' },
          { key: 'amount', label: `Amount (${settings.baseCurrency})`, align: 'right' },
        ],
        rows,
      };
    }

    // detailed_ledger
    const combined = [
      ...income.map((i) => ({
        date: i.paidAt,
        ref: i.receiptNumber || i.reference || i.id.slice(0, 8),
        type: 'Income',
        party: i.personName,
        category: i.fundName,
        method: i.provider,
        amount: (i.baseAmountMinor / 100).toFixed(2),
      })),
      ...expenses.map((e) => ({
        date: e.expenseDate,
        ref: e.voucherNumber,
        type: 'Expense',
        party: e.payeeName,
        category: e.category,
        method: e.paymentMethod.toUpperCase(),
        amount: (-e.baseAmountMinor / 100).toFixed(2),
      })),
    ].sort((a, b) => b.date.localeCompare(a.date));

    return {
      reportType: 'detailed_ledger',
      baseCurrency: settings.baseCurrency,
      periodStart,
      periodEnd,
      generatedAt,
      summary: {
        totalIncomeMinor: totalIncome,
        totalExpensesMinor: totalExpenses,
        netSurplusMinor: totalIncome - totalExpenses,
        rowCount: combined.length,
      },
      columns: [
        { key: 'date', label: 'Date' },
        { key: 'ref', label: 'Receipt / Voucher' },
        { key: 'type', label: 'Type' },
        { key: 'party', label: 'Donor / Payee' },
        { key: 'category', label: 'Fund / Category' },
        { key: 'method', label: 'Method' },
        { key: 'amount', label: `Amount (${settings.baseCurrency})`, align: 'right' },
      ],
      rows: combined,
    };
  }

  public async getMemberStatement(
    orgId: string,
    memberId: string,
    periodStart: string,
    periodEnd: string,
    fallbackName?: string
  ): Promise<MemberGivingStatementResponse> {
    const cleanOrg = orgId.trim().toLowerCase();
    const settings = await this.getSettings(cleanOrg);
    const entries = await this.listIncome(cleanOrg, {
      personId: memberId,
      status: 'paid',
      startDate: periodStart,
      endDate: periodEnd,
    });
    const fundMap = new Map<string, { total: number; count: number }>();
    for (const e of entries) {
      const cur = fundMap.get(e.fundName) || { total: 0, count: 0 };
      cur.total += e.baseAmountMinor;
      cur.count += 1;
      fundMap.set(e.fundName, cur);
    }
    return {
      memberId,
      memberName: entries[0]?.personName || fallbackName || 'Church Member',
      periodStart,
      periodEnd,
      baseCurrency: settings.baseCurrency,
      totalBaseMinor: entries.reduce((s, e) => s + e.baseAmountMinor, 0),
      entryCount: entries.length,
      fundTotals: Array.from(fundMap.entries()).map(([fundName, v]) => ({
        fundName,
        totalBaseMinor: v.total,
        count: v.count,
      })),
      entries,
    };
  }
}

export const financeStore = new FinanceStore();
