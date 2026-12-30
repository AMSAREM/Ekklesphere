// src/shared/finance.ts
// Browser-safe types, integer minor-unit arithmetic, FX helpers, formula-safe CSV utils,
// and state-machine rules for the Ekklesphere Church Finance & Stewardship Module.

export type FinanceCurrency = 'GHS' | 'USD' | 'GBP' | 'EUR' | 'NGN';

export const SUPPORTED_FINANCE_CURRENCIES: readonly FinanceCurrency[] = [
  'GHS',
  'USD',
  'GBP',
  'EUR',
  'NGN',
];

export type FinancePaymentMethod = 'cash' | 'momo' | 'bank' | 'card' | 'cheque';
export type FinanceIncomeStatus = 'pending' | 'paid' | 'failed' | 'voided';
export type FinanceIncomeSource = 'manual' | 'paystack';

export type FinanceVoucherStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'paid'
  | 'voided';

export type FinanceAccountType = 'cash' | 'bank' | 'momo' | 'card_settlement';
export type FinancePledgeFrequency = 'one_time' | 'monthly' | 'quarterly' | 'annual';
export type FinancePledgeStatus = 'active' | 'fulfilled' | 'cancelled';
export type FinanceBudgetPeriodType = 'annual' | 'quarterly';
export type FinanceVarianceState = 'under_budget' | 'near_limit' | 'over_budget';
export type FinanceReconStatus = 'in_progress' | 'reconciled';
export type FinanceReconMatchStatus = 'unmatched' | 'matched' | 'ignored';
export type FinanceReconDirection = 'in' | 'out';

export const DEFAULT_EXPENSE_CATEGORIES: readonly string[] = [
  'Utilities',
  'Salaries & Stipends',
  'Maintenance & Repairs',
  'Missions & Outreach',
  'Welfare & Benevolence',
  'Media & Tech',
  'Events & Hospitality',
  'Administration',
  'Transport',
  'Other',
];

export const DEFAULT_CHURCH_FUNDS: ReadonlyArray<{
  code: string;
  name: string;
  description: string;
  isRestricted: boolean;
}> = [
  { code: 'TITHE', name: 'General Tithe', description: 'Member tithes supporting core church ministry.', isRestricted: false },
  { code: 'OFFERING', name: 'Sunday Offering', description: 'Regular worship service offerings.', isRestricted: false },
  { code: 'THANKSGIVING', name: 'Thanksgiving', description: 'Special thanksgiving and seed gifts.', isRestricted: false },
  { code: 'BUILDING', name: 'Building Fund', description: 'Sanctuary construction, rent, and capital projects.', isRestricted: true },
  { code: 'MISSIONS', name: 'Missions', description: 'Local and international outreach missions.', isRestricted: true },
  { code: 'WELFARE', name: 'Welfare', description: 'Benevolence and congregation support fund.', isRestricted: true },
  { code: 'HARVEST', name: 'Harvest', description: 'Annual harvest and thanksgiving pledge campaigns.', isRestricted: true },
];

export interface FinanceSettings {
  organizationId: string;
  baseCurrency: FinanceCurrency;
  autoApproveBelowMinor: number;
  requireDualApproval: boolean;
  receiptPrefix: string;
  voucherPrefix: string;
  fiscalYearStartMonth: number;
  updatedBy?: string | null;
  updatedAt: string;
}

export interface FinanceFund {
  id: string;
  organizationId: string;
  name: string;
  code: string;
  description?: string | null;
  targetAmountMinor?: number | null;
  currency: FinanceCurrency;
  isRestricted: boolean;
  active: boolean;
  totalIncomeBaseMinor?: number;
  totalExpensesBaseMinor?: number;
  balanceBaseMinor?: number;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceAccount {
  id: string;
  organizationId: string;
  name: string;
  accountType: FinanceAccountType;
  currency: FinanceCurrency;
  provider?: string | null;
  maskedNumber?: string | null;
  openingBalanceMinor: number;
  currentBalanceMinor?: number;
  active: boolean;
  lastReconciledAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceFxRate {
  id: string;
  organizationId: string;
  fromCurrency: FinanceCurrency;
  toCurrency: FinanceCurrency;
  rate: number;
  effectiveDate: string;
  updatedBy?: string | null;
  createdAt: string;
}

export interface FinanceIncomeEntry {
  id: string;
  organizationId: string;
  personId?: string;
  personName: string;
  fundId: string;
  fundName: string;
  amountMinor: number;
  currency: FinanceCurrency;
  fxRateToBase: number;
  baseAmountMinor: number;
  method: FinancePaymentMethod;
  provider: string;
  status: FinanceIncomeStatus;
  source: FinanceIncomeSource;
  receiptNumber?: string | null;
  reference?: string | null;
  serviceId?: string | null;
  accountId?: string | null;
  notes?: string | null;
  recordedBy?: string | null;
  paidAt: string;
  voidedAt?: string | null;
  voidedBy?: string | null;
  voidReason?: string | null;
  reconciliationLineId?: string | null;
}

export interface FinanceExpenseVoucher {
  id: string;
  organizationId: string;
  voucherNumber: string;
  payeeName: string;
  category: string;
  fundId?: string | null;
  fundName?: string | null;
  accountId?: string | null;
  accountName?: string | null;
  currency: FinanceCurrency;
  amountMinor: number;
  fxRateToBase: number;
  baseAmountMinor: number;
  description: string;
  receiptReference?: string | null;
  paymentMethod: FinancePaymentMethod;
  status: FinanceVoucherStatus;
  expenseDate: string;
  requestedBy: string;
  requestedByName?: string | null;
  submittedAt?: string | null;
  approvedBy?: string | null;
  approvedByName?: string | null;
  approvedAt?: string | null;
  rejectionReason?: string | null;
  paidAt?: string | null;
  paidBy?: string | null;
  paymentReference?: string | null;
  voidedAt?: string | null;
  voidedBy?: string | null;
  voidReason?: string | null;
  reconciliationLineId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FinancePledgePayment {
  id: string;
  organizationId: string;
  pledgeId: string;
  donationId: string;
  amountMinor: number;
  currency: FinanceCurrency;
  fxRateToBase: number;
  baseAmountMinor: number;
  paidAt: string;
  recordedBy?: string | null;
  createdAt: string;
}

export interface FinancePledge {
  id: string;
  organizationId: string;
  memberId?: string | null;
  memberName: string;
  fundId?: string | null;
  fundName: string;
  campaignName: string;
  currency: FinanceCurrency;
  targetAmountMinor: number;
  fxRateToBase: number;
  baseTargetMinor: number;
  fulfilledBaseMinor: number;
  outstandingBaseMinor: number;
  progressPct: number;
  isOverdue: boolean;
  frequency: FinancePledgeFrequency;
  dueDate?: string | null;
  status: FinancePledgeStatus;
  notes?: string | null;
  payments: FinancePledgePayment[];
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceBudget {
  id: string;
  organizationId: string;
  fiscalYear: number;
  periodType: FinanceBudgetPeriodType;
  periodNumber: number;
  fundId?: string | null;
  fundName?: string | null;
  category: string;
  currency: FinanceCurrency;
  allocatedAmountMinor: number;
  actualSpentBaseMinor: number;
  remainingMinor: number;
  utilizationPct: number;
  varianceState: FinanceVarianceState;
  notes?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceReconciliationLine {
  id: string;
  organizationId: string;
  reconciliationId: string;
  txnDate: string;
  description: string;
  reference?: string | null;
  amountMinor: number;
  direction: FinanceReconDirection;
  matchStatus: FinanceReconMatchStatus;
  matchedEntityType?: 'donation' | 'expense' | null;
  matchedEntityId?: string | null;
  matchedLabel?: string | null;
  matchedBy?: string | null;
  matchedAt?: string | null;
  createdAt: string;
}

export interface FinanceReconciliation {
  id: string;
  organizationId: string;
  accountId: string;
  accountName?: string | null;
  periodStart: string;
  periodEnd: string;
  currency: FinanceCurrency;
  statementOpeningMinor: number;
  statementClosingMinor: number;
  matchedInMinor: number;
  matchedOutMinor: number;
  computedClosingMinor: number;
  differenceMinor: number;
  unmatchedCount: number;
  status: FinanceReconStatus;
  reconciledAt?: string | null;
  reconciledBy?: string | null;
  notes?: string | null;
  lines: FinanceReconciliationLine[];
  createdAt: string;
  updatedAt: string;
}

export interface FinanceActionItem {
  id: string;
  kind: 'voucher_approval' | 'unmatched_recon' | 'pledge_due';
  title: string;
  subtitle: string;
  amountMinor?: number;
  currency?: FinanceCurrency;
  targetTab: 'expenses' | 'reconciliation' | 'pledges';
  dueDate?: string | null;
}

export interface FinanceOverviewResponse {
  baseCurrency: FinanceCurrency;
  periodStart: string;
  periodEnd: string;
  kpis: {
    totalIncomeBaseMinor: number;
    totalExpensesBaseMinor: number;
    netSurplusBaseMinor: number;
    pendingApprovalsCount: number;
    pendingApprovalsBaseMinor: number;
    paidIncomeCount: number;
    paidExpenseCount: number;
    paystackIncomeBaseMinor: number;
    manualIncomeBaseMinor: number;
    unmatchedReconCount: number;
    overduePledgesCount: number;
  };
  monthlySeries: Array<{
    month: string;
    label: string;
    incomeMinor: number;
    expensesMinor: number;
  }>;
  fundBreakdown: Array<{
    fundName: string;
    incomeBaseMinor: number;
    expenseBaseMinor: number;
    netBaseMinor: number;
    sharePct: number;
  }>;
  actionQueue: FinanceActionItem[];
  settings: FinanceSettings;
}

export interface MemberGivingStatementResponse {
  memberId: string;
  memberName: string;
  periodStart: string;
  periodEnd: string;
  baseCurrency: FinanceCurrency;
  totalBaseMinor: number;
  entryCount: number;
  fundTotals: Array<{ fundName: string; totalBaseMinor: number; count: number }>;
  entries: FinanceIncomeEntry[];
}

export type FinanceReportType =
  | 'income_expenditure'
  | 'fund_summary'
  | 'budget_variance'
  | 'pledge_fulfillment'
  | 'detailed_ledger';

export interface FinanceReportResponse {
  reportType: FinanceReportType;
  baseCurrency: FinanceCurrency;
  periodStart: string;
  periodEnd: string;
  generatedAt: string;
  summary: Record<string, number | string>;
  rows: Array<Record<string, string | number | null>>;
  columns: Array<{ key: string; label: string; align?: 'left' | 'right' }>;
}

// =========================================================================
// Pure Helpers (Browser + Server Safe)
// =========================================================================

export function normalizeCurrencyCode(raw?: string | null): FinanceCurrency {
  const token = String(raw || 'GHS')
    .trim()
    .split(/\s+/)[0]
    .toUpperCase();
  if (SUPPORTED_FINANCE_CURRENCIES.includes(token as FinanceCurrency)) {
    return token as FinanceCurrency;
  }
  return 'GHS';
}

export function toMinorUnits(majorAmount: number | string): number {
  const parsed = typeof majorAmount === 'string' ? Number.parseFloat(majorAmount) : majorAmount;
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

export function fromMinorUnits(minor: number): number {
  if (!Number.isFinite(minor)) return 0;
  return minor / 100;
}

export function convertToBaseMinor(amountMinor: number, fxRateToBase: number): number {
  const safeMinor = Math.round(Number(amountMinor) || 0);
  const safeRate = Number(fxRateToBase);
  if (!Number.isFinite(safeRate) || safeRate <= 0) return safeMinor;
  return Math.round(safeMinor * safeRate);
}

export function formatFinanceMoney(
  amountMinor: number,
  currency: FinanceCurrency | string = 'GHS',
  options?: { signed?: boolean; compact?: boolean }
): string {
  const cur = normalizeCurrencyCode(currency);
  const major = fromMinorUnits(amountMinor);
  const absMajor = Math.abs(major);
  const formatted = absMajor.toLocaleString('en-US', {
    minimumFractionDigits: options?.compact && absMajor >= 1000 && Number.isInteger(absMajor) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  if (major < 0) return `-${cur} ${formatted}`;
  if (options?.signed && major > 0) return `+${cur} ${formatted}`;
  return `${cur} ${formatted}`;
}

/**
 * Neutralizes CSV spreadsheet formula injection prefixes (=, +, -, @, tab, CR)
 * and safely quotes values containing commas, quotes, or newlines.
 */
export function safeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function computeBudgetVariance(
  allocatedMinor: number,
  actualSpentMinor: number
): { remainingMinor: number; utilizationPct: number; varianceState: FinanceVarianceState } {
  const remainingMinor = allocatedMinor - actualSpentMinor;
  const utilizationPct =
    allocatedMinor > 0
      ? Math.round((actualSpentMinor / allocatedMinor) * 1000) / 10
      : actualSpentMinor > 0
      ? 100
      : 0;
  const varianceState: FinanceVarianceState =
    actualSpentMinor > allocatedMinor
      ? 'over_budget'
      : utilizationPct >= 80
      ? 'near_limit'
      : 'under_budget';
  return { remainingMinor, utilizationPct, varianceState };
}

export function getPeriodBounds(
  preset: 'this_month' | 'this_quarter' | 'ytd' | 'last_12_months',
  refDate: Date = new Date()
): { start: string; end: string } {
  const y = refDate.getUTCFullYear();
  const m = refDate.getUTCMonth();
  const pad = (n: number) => String(n).padStart(2, '0');
  const toIso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

  if (preset === 'this_month') {
    const start = new Date(Date.UTC(y, m, 1));
    const end = new Date(Date.UTC(y, m + 1, 0));
    return { start: toIso(start), end: toIso(end) };
  }
  if (preset === 'this_quarter') {
    const qStart = Math.floor(m / 3) * 3;
    const start = new Date(Date.UTC(y, qStart, 1));
    const end = new Date(Date.UTC(y, qStart + 3, 0));
    return { start: toIso(start), end: toIso(end) };
  }
  if (preset === 'last_12_months') {
    const start = new Date(Date.UTC(y, m - 11, 1));
    const end = new Date(Date.UTC(y, m + 1, 0));
    return { start: toIso(start), end: toIso(end) };
  }
  // ytd
  return { start: `${y}-01-01`, end: toIso(refDate) };
}

export const VOUCHER_ALLOWED_TRANSITIONS: Record<FinanceVoucherStatus, FinanceVoucherStatus[]> = {
  draft: ['pending_approval', 'approved', 'voided'],
  pending_approval: ['approved', 'rejected', 'voided'],
  approved: ['paid', 'rejected', 'voided'],
  rejected: ['draft', 'pending_approval', 'voided'],
  paid: ['voided'],
  voided: [],
};

export function isApproverRole(role?: string | null): boolean {
  return ['admin', 'pastor', 'super_admin', 'creator'].includes(String(role || '').toLowerCase());
}

export function canManageFinanceRole(role?: string | null): boolean {
  return ['admin', 'finance', 'pastor', 'super_admin', 'creator'].includes(
    String(role || '').toLowerCase()
  );
}

export function formatVoucherStatusLabel(status: FinanceVoucherStatus): string {
  switch (status) {
    case 'draft':
      return 'Draft';
    case 'pending_approval':
      return 'Pending Approval';
    case 'approved':
      return 'Approved';
    case 'rejected':
      return 'Rejected';
    case 'paid':
      return 'Paid';
    case 'voided':
      return 'Voided';
    default:
      return status;
  }
}

export function formatVarianceLabel(state: FinanceVarianceState): string {
  if (state === 'over_budget') return 'Over Budget';
  if (state === 'near_limit') return 'Near Limit';
  return 'Under Budget';
}
