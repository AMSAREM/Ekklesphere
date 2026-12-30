import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { useEkklesphere } from '../../context/EkklesphereContext';
import {
  DEFAULT_EXPENSE_CATEGORIES,
  SUPPORTED_FINANCE_CURRENCIES,
  canManageFinanceRole,
  getPeriodBounds,
  toMinorUnits,
  type FinanceAccount,
  type FinanceBudget,
  type FinanceCurrency,
  type FinanceExpenseVoucher,
  type FinanceFund,
  type FinanceFxRate,
  type FinanceIncomeEntry,
  type FinanceOverviewResponse,
  type FinancePaymentMethod,
  type FinancePledge,
  type FinanceReconciliation,
  type FinanceReportResponse,
  type FinanceReportType,
  type FinanceSettings,
  type MemberGivingStatementResponse,
} from '../../shared/finance';
import type { ChurchPrintHeader } from '../../utils/financeExports';
import { FinanceOverviewTab } from './FinanceOverviewTab';
import { FinanceIncomeTab } from './FinanceIncomeTab';
import { FinanceExpensesTab } from './FinanceExpensesTab';
import { FinancePledgesTab } from './FinancePledgesTab';
import { FinanceBudgetsReportsTab } from './FinanceBudgetsReportsTab';
import { FinanceStatementsTab } from './FinanceStatementsTab';
import { FinanceReconciliationTab, type MatchSuggestion } from './FinanceReconciliationTab';

type FinanceTab =
  | 'overview'
  | 'income'
  | 'expenses'
  | 'pledges'
  | 'budgets'
  | 'statements'
  | 'reconciliation';

type PeriodPreset = 'this_month' | 'this_quarter' | 'ytd' | 'custom';

const TABS: Array<{ id: FinanceTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'income', label: 'Income' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'pledges', label: 'Pledges & Funds' },
  { id: 'budgets', label: 'Budgets & Reports' },
  { id: 'statements', label: 'Statements' },
  { id: 'reconciliation', label: 'Reconciliation' },
];

export const FinanceWorkspace: React.FC = () => {
  const { currentUser, systemSettings, showToast } = useEkklesphere();
  const [activeTab, setActiveTab] = useState<FinanceTab>('overview');
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('this_month');
  const initialBounds = useMemo(() => getPeriodBounds('this_month'), []);
  const [startDate, setStartDate] = useState(initialBounds.start);
  const [endDate, setEndDate] = useState(initialBounds.end);
  const [fiscalYear, setFiscalYear] = useState(new Date().getUTCFullYear());

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [overview, setOverview] = useState<FinanceOverviewResponse | null>(null);
  const [settings, setSettings] = useState<FinanceSettings | null>(null);
  const [funds, setFunds] = useState<FinanceFund[]>([]);
  const [accounts, setAccounts] = useState<FinanceAccount[]>([]);
  const [fxRates, setFxRates] = useState<FinanceFxRate[]>([]);
  const [incomeEntries, setIncomeEntries] = useState<FinanceIncomeEntry[]>([]);
  const [vouchers, setVouchers] = useState<FinanceExpenseVoucher[]>([]);
  const [pledges, setPledges] = useState<FinancePledge[]>([]);
  const [budgets, setBudgets] = useState<FinanceBudget[]>([]);
  const [reconciliations, setReconciliations] = useState<FinanceReconciliation[]>([]);
  const [members, setMembers] = useState<Array<{ id: string; name: string; email?: string | null }>>([]);

  // Record Income modal state
  const [showIncomeModal, setShowIncomeModal] = useState(false);
  const [incMemberId, setIncMemberId] = useState('');
  const [incMemberName, setIncMemberName] = useState('');
  const [incFundName, setIncFundName] = useState('General Tithe');
  const [incAccountId, setIncAccountId] = useState('');
  const [incMethod, setIncMethod] = useState<FinancePaymentMethod>('cash');
  const [incCurrency, setIncCurrency] = useState<FinanceCurrency>('GHS');
  const [incAmountMajor, setIncAmountMajor] = useState('');
  const [incFxRate, setIncFxRate] = useState('1');
  const [incReference, setIncReference] = useState('');
  const [incDate, setIncDate] = useState(new Date().toISOString().slice(0, 10));
  const [incNotes, setIncNotes] = useState('');
  const [submittingIncome, setSubmittingIncome] = useState(false);

  // New Voucher modal state
  const [showVoucherModal, setShowVoucherModal] = useState(false);
  const [vchPayee, setVchPayee] = useState('');
  const [vchCategory, setVchCategory] = useState<string>(DEFAULT_EXPENSE_CATEGORIES[0]);
  const [vchFundName, setVchFundName] = useState('');
  const [vchAccountId, setVchAccountId] = useState('');
  const [vchMethod, setVchMethod] = useState<FinancePaymentMethod>('bank');
  const [vchCurrency, setVchCurrency] = useState<FinanceCurrency>('GHS');
  const [vchAmountMajor, setVchAmountMajor] = useState('');
  const [vchFxRate, setVchFxRate] = useState('1');
  const [vchDesc, setVchDesc] = useState('');
  const [vchReceiptRef, setVchReceiptRef] = useState('');
  const [vchDate, setVchDate] = useState(new Date().toISOString().slice(0, 10));
  const [vchSubmitNow, setVchSubmitNow] = useState(true);
  const [submittingVoucher, setSubmittingVoucher] = useState(false);

  const allowed = canManageFinanceRole(currentUser?.role);
  const canEditSettings = ['admin', 'super_admin', 'creator'].includes(
    String(currentUser?.role || '').toLowerCase()
  );

  const baseCurrency: FinanceCurrency =
    settings?.baseCurrency || overview?.baseCurrency || 'GHS';

  const churchHeader: ChurchPrintHeader = useMemo(
    () => ({
      churchName: systemSettings?.churchName || 'Ekklesphere Church',
      email: systemSettings?.contactEmail || undefined,
      phone: systemSettings?.contactPhone || undefined,
      address: systemSettings?.campusAddress || undefined,
    }),
    [systemSettings]
  );

  const authHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (currentUser?.token) headers.Authorization = `Bearer ${currentUser.token}`;
    const orgId = currentUser?.organization_id || currentUser?.tenant_id;
    if (orgId) headers['X-Organization-Id'] = orgId;
    return headers;
  }, [currentUser?.organization_id, currentUser?.tenant_id, currentUser?.token]);

  const apiJson = useCallback(
    async <T,>(url: string, init?: RequestInit): Promise<T> => {
      const res = await fetch(url, {
        ...init,
        headers: { ...authHeaders(), ...(init?.headers as Record<string, string> | undefined) },
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.message || payload?.error || `Request failed (${res.status})`);
      }
      return payload as T;
    },
    [authHeaders]
  );

  const loadAll = useCallback(async () => {
    if (!allowed || !currentUser?.token) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const qs = `startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}`;
      const [
        ovRes,
        setRes,
        fundRes,
        accRes,
        fxRes,
        incRes,
        expRes,
        plgRes,
        bdgRes,
        recRes,
        memRes,
      ] = await Promise.all([
        apiJson<FinanceOverviewResponse>(`/api/finance/overview?${qs}`),
        apiJson<{ settings: FinanceSettings }>('/api/finance/settings'),
        apiJson<{ funds: FinanceFund[] }>('/api/finance/funds'),
        apiJson<{ accounts: FinanceAccount[] }>('/api/finance/accounts'),
        apiJson<{ rates: FinanceFxRate[] }>('/api/finance/fx-rates'),
        apiJson<{ entries: FinanceIncomeEntry[] }>(`/api/finance/income?${qs}`),
        apiJson<{ vouchers: FinanceExpenseVoucher[] }>('/api/finance/expenses'),
        apiJson<{ pledges: FinancePledge[] }>('/api/finance/pledges'),
        apiJson<{ budgets: FinanceBudget[] }>(`/api/finance/budgets?fiscalYear=${fiscalYear}`),
        apiJson<{ reconciliations: FinanceReconciliation[] }>('/api/finance/reconciliations'),
        apiJson<{ members: Array<{ id: string; name: string; email?: string | null }> }>(
          '/api/finance/members'
        ),
      ]);
      setOverview(ovRes);
      setSettings(setRes.settings);
      setFunds(fundRes.funds || []);
      setAccounts(accRes.accounts || []);
      setFxRates(fxRes.rates || []);
      setIncomeEntries(incRes.entries || []);
      setVouchers(expRes.vouchers || []);
      setPledges(plgRes.pledges || []);
      setBudgets(bdgRes.budgets || []);
      setReconciliations(recRes.reconciliations || []);
      setMembers(memRes.members || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load church finance records.');
    } finally {
      setLoading(false);
    }
  }, [allowed, apiJson, currentUser?.token, endDate, fiscalYear, startDate]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handlePeriodPreset = (next: PeriodPreset) => {
    setPeriodPreset(next);
    if (next !== 'custom') {
      const b = getPeriodBounds(next);
      setStartDate(b.start);
      setEndDate(b.end);
    }
  };

  const resolveFxRate = (cur: FinanceCurrency): string => {
    if (cur === baseCurrency) return '1';
    const match = fxRates.find((r) => r.fromCurrency === cur && r.toCurrency === baseCurrency);
    return match ? String(match.rate) : '1';
  };

  const handleOpenRecordIncome = () => {
    setIncCurrency(baseCurrency);
    setIncFxRate('1');
    if (funds.length > 0 && !funds.some((f) => f.name === incFundName)) {
      setIncFundName(funds[0].name);
    }
    setShowIncomeModal(true);
  };

  const handleOpenNewVoucher = () => {
    setVchCurrency(baseCurrency);
    setVchFxRate('1');
    setShowVoucherModal(true);
  };

  const handleRecordIncomeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountMinor = toMinorUnits(incAmountMajor);
    if (amountMinor <= 0) return;
    const fxRateToBase = Number(incFxRate) > 0 ? Number(incFxRate) : 1;
    const matchedFund = funds.find((f) => f.name === incFundName);
    const chosenMember = members.find((m) => m.id === incMemberId);
    setSubmittingIncome(true);
    try {
      await apiJson('/api/finance/income', {
        method: 'POST',
        body: JSON.stringify({
          personId: incMemberId || undefined,
          personName: incMemberName.trim() || chosenMember?.name || 'Anonymous / Visitor',
          fundId: matchedFund?.id || undefined,
          fundName: incFundName,
          amountMinor,
          currency: incCurrency,
          fxRateToBase,
          method: incMethod,
          accountId: incAccountId || undefined,
          reference: incReference.trim() || undefined,
          paidAt: incDate,
          notes: incNotes.trim() || undefined,
        }),
      });
      showToast('Income recorded and receipt issued.');
      setShowIncomeModal(false);
      setIncAmountMajor('');
      setIncReference('');
      setIncNotes('');
      setIncMemberId('');
      setIncMemberName('');
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to record income.');
    } finally {
      setSubmittingIncome(false);
    }
  };

  const handleCreateVoucherSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountMinor = toMinorUnits(vchAmountMajor);
    if (amountMinor <= 0 || !vchPayee.trim() || !vchDesc.trim()) return;
    const fxRateToBase = Number(vchFxRate) > 0 ? Number(vchFxRate) : 1;
    const matchedFund = funds.find((f) => f.name === vchFundName);
    setSubmittingVoucher(true);
    try {
      await apiJson('/api/finance/expenses', {
        method: 'POST',
        body: JSON.stringify({
          payeeName: vchPayee.trim(),
          category: vchCategory,
          fundId: matchedFund?.id || null,
          fundName: vchFundName || null,
          accountId: vchAccountId || null,
          currency: vchCurrency,
          amountMinor,
          fxRateToBase,
          description: vchDesc.trim(),
          receiptReference: vchReceiptRef.trim() || null,
          paymentMethod: vchMethod,
          expenseDate: vchDate,
          submitNow: vchSubmitNow,
        }),
      });
      showToast(vchSubmitNow ? 'Voucher submitted for approval.' : 'Voucher saved as draft.');
      setShowVoucherModal(false);
      setVchPayee('');
      setVchAmountMajor('');
      setVchDesc('');
      setVchReceiptRef('');
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create voucher.');
    } finally {
      setSubmittingVoucher(false);
    }
  };

  const runAction = async (fn: () => Promise<unknown>, successMessage: string) => {
    try {
      await fn();
      showToast(successMessage);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed.');
    }
  };

  if (!allowed) {
    return (
      <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-8 text-center">
        <h2 className="text-base font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
          Finance Access Restricted
        </h2>
        <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-1">
          Only Admins, Finance Officers, and Senior Pastors can access the church ledger.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Compact Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-medium text-[#666A86] dark:text-[#A9ACC8]">
            Admin / Finance &amp; Stewardship
          </div>
          <div className="flex flex-wrap items-baseline gap-2.5 mt-0.5">
            <h1 className="text-xl sm:text-2xl font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
              Finance Ledger
            </h1>
            <span className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
              Reporting in {baseCurrency}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={periodPreset}
            onChange={(e) => handlePeriodPreset(e.target.value as PeriodPreset)}
            className="px-2.5 py-2 rounded-lg text-xs bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
          >
            <option value="this_month">This Month</option>
            <option value="this_quarter">This Quarter</option>
            <option value="ytd">Year to Date</option>
            <option value="custom">Custom Range</option>
          </select>

          {periodPreset === 'custom' && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="px-2 py-2 rounded-lg text-xs bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              />
              <span className="text-xs text-[#666A86] dark:text-[#A9ACC8]">to</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="px-2 py-2 rounded-lg text-xs bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => void loadAll()}
            aria-label="Refresh finance ledger"
            className="p-2 rounded-lg bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8] cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleOpenNewVoucher}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Voucher
          </button>

          <button
            type="button"
            onClick={handleOpenRecordIncome}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Record Income
          </button>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-[#E9EBF5] dark:border-[#2D2D55]">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`px-3.5 py-2 text-xs font-medium rounded-t-lg border-b-2 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              activeTab === t.id
                ? 'border-[#6D5CF2] text-[#6D5CF2] dark:text-[#9D90FF] font-semibold'
                : 'border-transparent text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-[#F2F2FA]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {activeTab === 'overview' && (
        <FinanceOverviewTab
          overview={overview}
          loading={loading}
          onNavigateTab={(tab) => setActiveTab(tab)}
          onOpenRecordIncome={handleOpenRecordIncome}
          onOpenNewVoucher={handleOpenNewVoucher}
        />
      )}

      {activeTab === 'income' && (
        <FinanceIncomeTab
          entries={incomeEntries}
          funds={funds}
          accounts={accounts}
          baseCurrency={baseCurrency}
          churchHeader={churchHeader}
          loading={loading}
          onOpenRecordIncome={handleOpenRecordIncome}
          onVoidIncome={async (id, reason) => {
            await runAction(
              () =>
                apiJson(`/api/finance/income/${encodeURIComponent(id)}/void`, {
                  method: 'POST',
                  body: JSON.stringify({ reason }),
                }),
              'Income entry voided with audit log.'
            );
          }}
          showToast={showToast}
        />
      )}

      {activeTab === 'expenses' && (
        <FinanceExpensesTab
          vouchers={vouchers}
          accounts={accounts}
          baseCurrency={baseCurrency}
          currentUserId={currentUser?.id || ''}
          requireDualApproval={settings?.requireDualApproval ?? true}
          loading={loading}
          onOpenNewVoucher={handleOpenNewVoucher}
          onSubmitVoucher={(id) =>
            runAction(
              () => apiJson(`/api/finance/expenses/${encodeURIComponent(id)}/submit`, { method: 'POST' }),
              'Voucher submitted for approval.'
            )
          }
          onApproveVoucher={(id) =>
            runAction(
              () => apiJson(`/api/finance/expenses/${encodeURIComponent(id)}/approve`, { method: 'POST' }),
              'Voucher approved.'
            )
          }
          onRejectVoucher={(id, reason) =>
            runAction(
              () =>
                apiJson(`/api/finance/expenses/${encodeURIComponent(id)}/reject`, {
                  method: 'POST',
                  body: JSON.stringify({ reason }),
                }),
              'Voucher rejected.'
            )
          }
          onPayVoucher={(id, payload) =>
            runAction(
              () =>
                apiJson(`/api/finance/expenses/${encodeURIComponent(id)}/pay`, {
                  method: 'POST',
                  body: JSON.stringify(payload),
                }),
              'Voucher marked as paid.'
            )
          }
          onVoidVoucher={(id, reason) =>
            runAction(
              () =>
                apiJson(`/api/finance/expenses/${encodeURIComponent(id)}/void`, {
                  method: 'POST',
                  body: JSON.stringify({ reason }),
                }),
              'Voucher voided with audit log.'
            )
          }
        />
      )}

      {activeTab === 'pledges' && (
        <FinancePledgesTab
          funds={funds}
          pledges={pledges}
          accounts={accounts}
          members={members}
          baseCurrency={baseCurrency}
          onSaveFund={(payload) =>
            runAction(
              () =>
                apiJson('/api/finance/funds', {
                  method: 'POST',
                  body: JSON.stringify(payload),
                }),
              'Church fund saved.'
            )
          }
          onCreatePledge={(payload) =>
            runAction(
              () =>
                apiJson('/api/finance/pledges', {
                  method: 'POST',
                  body: JSON.stringify(payload),
                }),
              'Pledge commitment saved.'
            )
          }
          onRecordPayment={(pledgeId, payload) =>
            runAction(
              () =>
                apiJson(`/api/finance/pledges/${encodeURIComponent(pledgeId)}/payments`, {
                  method: 'POST',
                  body: JSON.stringify(payload),
                }),
              'Pledge payment recorded in Income Ledger.'
            )
          }
        />
      )}

      {activeTab === 'budgets' && (
        <FinanceBudgetsReportsTab
          budgets={budgets}
          funds={funds}
          fiscalYear={fiscalYear}
          baseCurrency={baseCurrency}
          settings={settings}
          canEditSettings={canEditSettings}
          churchHeader={churchHeader}
          defaultStart={startDate}
          defaultEnd={endDate}
          onChangeFiscalYear={setFiscalYear}
          onSaveBudget={(payload) =>
            runAction(
              () =>
                apiJson('/api/finance/budgets', {
                  method: 'POST',
                  body: JSON.stringify(payload),
                }),
              'Budget saved.'
            )
          }
          onGenerateReport={async (reportType: FinanceReportType, s, e, fy) => {
            try {
              return await apiJson<FinanceReportResponse>(
                `/api/finance/reports?type=${encodeURIComponent(reportType)}&startDate=${encodeURIComponent(s)}&endDate=${encodeURIComponent(e)}&fiscalYear=${fy}`
              );
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Unable to generate report.');
              return null;
            }
          }}
          onSaveSettings={(payload) =>
            runAction(
              () =>
                apiJson('/api/finance/settings', {
                  method: 'PATCH',
                  body: JSON.stringify(payload),
                }),
              'Finance controls updated.'
            )
          }
        />
      )}

      {activeTab === 'statements' && (
        <FinanceStatementsTab
          members={members}
          churchHeader={churchHeader}
          defaultStart={startDate}
          defaultEnd={endDate}
          onFetchStatement={async (memberId, memberName, s, e) => {
            try {
              return await apiJson<MemberGivingStatementResponse>(
                `/api/finance/members/${encodeURIComponent(memberId)}/statement?startDate=${encodeURIComponent(s)}&endDate=${encodeURIComponent(e)}&memberName=${encodeURIComponent(memberName)}`
              );
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Unable to load statement.');
              return null;
            }
          }}
        />
      )}

      {activeTab === 'reconciliation' && (
        <FinanceReconciliationTab
          accounts={accounts}
          fxRates={fxRates}
          reconciliations={reconciliations}
          baseCurrency={baseCurrency}
          onCreateAccount={(payload) =>
            runAction(
              () =>
                apiJson('/api/finance/accounts', {
                  method: 'POST',
                  body: JSON.stringify(payload),
                }),
              'Account created.'
            )
          }
          onUpsertFxRate={(payload) =>
            runAction(
              () =>
                apiJson('/api/finance/fx-rates', {
                  method: 'POST',
                  body: JSON.stringify(payload),
                }),
              'Exchange rate updated.'
            )
          }
          onCreateReconciliation={async (payload) => {
            try {
              const res = await apiJson<{ reconciliation: FinanceReconciliation }>(
                '/api/finance/reconciliations',
                {
                  method: 'POST',
                  body: JSON.stringify(payload),
                }
              );
              showToast('Reconciliation session created.');
              await loadAll();
              return res.reconciliation;
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Could not create reconciliation.');
              return null;
            }
          }}
          onAddReconLines={(reconId, lines) =>
            runAction(
              () =>
                apiJson(`/api/finance/reconciliations/${encodeURIComponent(reconId)}/lines`, {
                  method: 'POST',
                  body: JSON.stringify({ lines }),
                }),
              `Added ${lines.length} statement line(s).`
            )
          }
          onSuggestMatches={async (reconId) => {
            try {
              const res = await apiJson<{ suggestions: MatchSuggestion[] }>(
                `/api/finance/reconciliations/${encodeURIComponent(reconId)}/suggest`,
                { method: 'POST' }
              );
              showToast(`Found ${res.suggestions.length} suggested match(es).`);
              return res.suggestions;
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Unable to suggest matches.');
              return [];
            }
          }}
          onUpdateLineMatch={(reconId, lineId, payload) =>
            runAction(
              () =>
                apiJson(
                  `/api/finance/reconciliations/${encodeURIComponent(reconId)}/lines/${encodeURIComponent(lineId)}`,
                  {
                    method: 'PATCH',
                    body: JSON.stringify(payload),
                  }
                ),
              'Statement line updated.'
            )
          }
          onFinalizeRecon={(reconId) =>
            runAction(
              () =>
                apiJson(`/api/finance/reconciliations/${encodeURIComponent(reconId)}/finalize`, {
                  method: 'POST',
                }),
              'Reconciliation finalized.'
            )
          }
        />
      )}

      {/* Record Income Modal */}
      {showIncomeModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleRecordIncomeSubmit}
            className="w-full max-w-lg bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-3 max-h-[90vh] overflow-y-auto"
          >
            <div>
              <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                Record Income
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                Logs cash, MoMo, bank transfer, or cheque entries with an automatic receipt number.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Member Lookup (optional)
                </label>
                <select
                  value={incMemberId}
                  onChange={(e) => {
                    setIncMemberId(e.target.value);
                    const found = members.find((m) => m.id === e.target.value);
                    if (found) setIncMemberName(found.name);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  <option value="">Anonymous / Visitor</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Donor Name
                </label>
                <input
                  type="text"
                  value={incMemberName}
                  onChange={(e) => setIncMemberName(e.target.value)}
                  placeholder="Anonymous / Visitor"
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Fund Category
                </label>
                <select
                  value={incFundName}
                  onChange={(e) => setIncFundName(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  {funds.map((f) => (
                    <option key={f.id} value={f.name}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Payment Method
                </label>
                <select
                  value={incMethod}
                  onChange={(e) => setIncMethod(e.target.value as FinancePaymentMethod)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  <option value="cash">Cash</option>
                  <option value="momo">Mobile Money</option>
                  <option value="bank">Bank Transfer</option>
                  <option value="cheque">Cheque</option>
                  <option value="card">Card</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Amount &amp; Currency
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={incCurrency}
                    onChange={(e) => {
                      const next = e.target.value as FinanceCurrency;
                      setIncCurrency(next);
                      setIncFxRate(resolveFxRate(next));
                    }}
                    className="w-20 px-2 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  >
                    {SUPPORTED_FINANCE_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={incAmountMajor}
                    onChange={(e) => setIncAmountMajor(e.target.value)}
                    placeholder="0.00"
                    className="flex-1 min-w-0 px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  FX Rate to {baseCurrency}
                </label>
                <input
                  type="number"
                  min="0.0001"
                  step="0.0001"
                  value={incFxRate}
                  disabled={incCurrency === baseCurrency}
                  onChange={(e) => setIncFxRate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Date Received
                </label>
                <input
                  type="date"
                  value={incDate}
                  onChange={(e) => setIncDate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Reference (optional)
                </label>
                <input
                  type="text"
                  value={incReference}
                  onChange={(e) => setIncReference(e.target.value)}
                  placeholder="MoMo ID / Cheque #"
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                />
              </div>
            </div>
            {accounts.length > 0 && (
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Deposit Account (optional)
                </label>
                <select
                  value={incAccountId}
                  onChange={(e) => setIncAccountId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  <option value="">Unassigned</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.currency})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Notes (optional)
              </label>
              <input
                type="text"
                value={incNotes}
                onChange={(e) => setIncNotes(e.target.value)}
                placeholder="Sunday first service offering"
                className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowIncomeModal(false)}
                className="px-4 py-2 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingIncome}
                className="px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submittingIncome ? 'Saving...' : 'Save & Issue Receipt'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New Expense Voucher Modal */}
      {showVoucherModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleCreateVoucherSubmit}
            className="w-full max-w-lg bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-3 max-h-[90vh] overflow-y-auto"
          >
            <div>
              <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                New Expense Voucher
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                Auto-generates a sequential voucher ID and routes for dual-control review.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Payee / Vendor
                </label>
                <input
                  type="text"
                  value={vchPayee}
                  onChange={(e) => setVchPayee(e.target.value)}
                  placeholder="ECG Ghana / Vendor name"
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Expense Category
                </label>
                <select
                  value={vchCategory}
                  onChange={(e) => setVchCategory(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  {DEFAULT_EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Fund Source (optional)
                </label>
                <select
                  value={vchFundName}
                  onChange={(e) => setVchFundName(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  <option value="">General Church</option>
                  {funds.map((f) => (
                    <option key={f.id} value={f.name}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Payment Method
                </label>
                <select
                  value={vchMethod}
                  onChange={(e) => setVchMethod(e.target.value as FinancePaymentMethod)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  <option value="bank">Bank Transfer</option>
                  <option value="momo">Mobile Money</option>
                  <option value="cash">Cash</option>
                  <option value="cheque">Cheque</option>
                  <option value="card">Card</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Amount &amp; Currency
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={vchCurrency}
                    onChange={(e) => {
                      const next = e.target.value as FinanceCurrency;
                      setVchCurrency(next);
                      setVchFxRate(resolveFxRate(next));
                    }}
                    className="w-20 px-2 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  >
                    {SUPPORTED_FINANCE_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={vchAmountMajor}
                    onChange={(e) => setVchAmountMajor(e.target.value)}
                    placeholder="0.00"
                    className="flex-1 min-w-0 px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  FX Rate to {baseCurrency}
                </label>
                <input
                  type="number"
                  min="0.0001"
                  step="0.0001"
                  value={vchFxRate}
                  disabled={vchCurrency === baseCurrency}
                  onChange={(e) => setVchFxRate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Expense Date
                </label>
                <input
                  type="date"
                  value={vchDate}
                  onChange={(e) => setVchDate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Invoice / Receipt Ref (optional)
                </label>
                <input
                  type="text"
                  value={vchReceiptRef}
                  onChange={(e) => setVchReceiptRef(e.target.value)}
                  placeholder="INV-1042"
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                />
              </div>
            </div>
            {accounts.length > 0 && (
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Disbursement Account (optional)
                </label>
                <select
                  value={vchAccountId}
                  onChange={(e) => setVchAccountId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  <option value="">Unassigned</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.currency})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Justification / Description
              </label>
              <textarea
                rows={2}
                value={vchDesc}
                onChange={(e) => setVchDesc(e.target.value)}
                placeholder="Monthly electricity bill for main sanctuary"
                className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                required
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-[#1D1B3A] dark:text-[#F2F2FA]">
              <input
                type="checkbox"
                checked={vchSubmitNow}
                onChange={(e) => setVchSubmitNow(e.target.checked)}
              />
              Submit immediately for approval
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowVoucherModal(false)}
                className="px-4 py-2 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingVoucher}
                className="px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submittingVoucher ? 'Saving...' : vchSubmitNow ? 'Submit Voucher' : 'Save Draft'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
