import React, { useState } from 'react';
import { Download, FileText, Settings2 } from 'lucide-react';
import {
  DEFAULT_EXPENSE_CATEGORIES,
  SUPPORTED_FINANCE_CURRENCIES,
  formatFinanceMoney,
  formatVarianceLabel,
  toMinorUnits,
  type FinanceBudget,
  type FinanceCurrency,
  type FinanceFund,
  type FinanceReportResponse,
  type FinanceReportType,
  type FinanceSettings,
} from '../../shared/finance';
import {
  downloadFinancialReportPdf,
  exportRowsToCsv,
  type ChurchPrintHeader,
} from '../../utils/financeExports';

interface FinanceBudgetsReportsTabProps {
  budgets: FinanceBudget[];
  funds: FinanceFund[];
  fiscalYear: number;
  baseCurrency: FinanceCurrency;
  settings: FinanceSettings | null;
  canEditSettings: boolean;
  churchHeader: ChurchPrintHeader;
  onChangeFiscalYear: (year: number) => void;
  onSaveBudget: (payload: {
    fiscalYear: number;
    periodType: 'annual' | 'quarterly';
    periodNumber: number;
    fundId?: string | null;
    fundName?: string | null;
    category: string;
    allocatedAmountMinor: number;
    notes?: string | null;
  }) => Promise<void>;
  onGenerateReport: (
    reportType: FinanceReportType,
    startDate: string,
    endDate: string,
    fiscalYear: number
  ) => Promise<FinanceReportResponse | null>;
  onSaveSettings: (payload: Partial<FinanceSettings>) => Promise<void>;
  defaultStart: string;
  defaultEnd: string;
}

const REPORT_OPTIONS: Array<{ value: FinanceReportType; label: string; description: string }> = [
  {
    value: 'income_expenditure',
    label: 'Income & Expenditure Statement',
    description: 'Totals grouped by fund and expense category with net surplus or deficit.',
  },
  {
    value: 'fund_summary',
    label: 'Fund Balance Summary',
    description: 'Opening-to-closing balance and restriction status across church funds.',
  },
  {
    value: 'budget_variance',
    label: 'Budget vs. Actual Variance',
    description: 'Compares allocated budgets against paid vouchers with variance status.',
  },
  {
    value: 'pledge_fulfillment',
    label: 'Pledge & Harvest Fulfillment',
    description: 'Tracks pledged totals, payments collected, outstanding balances, and due dates.',
  },
  {
    value: 'detailed_ledger',
    label: 'Detailed Transaction Ledger',
    description: 'Chronological audit list of verified income and paid expense vouchers.',
  },
];

export const FinanceBudgetsReportsTab: React.FC<FinanceBudgetsReportsTabProps> = ({
  budgets,
  funds,
  fiscalYear,
  baseCurrency,
  settings,
  canEditSettings,
  churchHeader,
  onChangeFiscalYear,
  onSaveBudget,
  onGenerateReport,
  onSaveSettings,
  defaultStart,
  defaultEnd,
}) => {
  const [subView, setSubView] = useState<'budgets' | 'reports' | 'settings'>('budgets');

  // Budget form
  const [category, setCategory] = useState<string>(DEFAULT_EXPENSE_CATEGORIES[0]);
  const [fundName, setFundName] = useState<string>('');
  const [periodType, setPeriodType] = useState<'annual' | 'quarterly'>('annual');
  const [periodNumber, setPeriodNumber] = useState<number>(0);
  const [allocatedMajor, setAllocatedMajor] = useState('');
  const [notes, setNotes] = useState('');
  const [savingBudget, setSavingBudget] = useState(false);

  // Report state
  const [reportType, setReportType] = useState<FinanceReportType>('income_expenditure');
  const [reportStart, setReportStart] = useState(defaultStart);
  const [reportEnd, setReportEnd] = useState(defaultEnd);
  const [reportData, setReportData] = useState<FinanceReportResponse | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);

  // Settings form
  const [draftCurrency, setDraftCurrency] = useState<FinanceCurrency>(
    settings?.baseCurrency || baseCurrency
  );
  const [draftAutoApprove, setDraftAutoApprove] = useState(
    String(((settings?.autoApproveBelowMinor ?? 0) / 100).toFixed(2))
  );
  const [draftDualApproval, setDraftDualApproval] = useState(
    settings?.requireDualApproval ?? true
  );
  const [draftReceiptPrefix, setDraftReceiptPrefix] = useState(settings?.receiptPrefix || 'RCP');
  const [draftVoucherPrefix, setDraftVoucherPrefix] = useState(settings?.voucherPrefix || 'VCH');
  const [savingSettings, setSavingSettings] = useState(false);

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const allocatedAmountMinor = toMinorUnits(allocatedMajor);
    if (allocatedAmountMinor < 0 || !category.trim()) return;
    const chosenFund = funds.find((f) => f.name === fundName);
    setSavingBudget(true);
    try {
      await onSaveBudget({
        fiscalYear,
        periodType,
        periodNumber: periodType === 'annual' ? 0 : Math.max(1, Math.min(4, periodNumber || 1)),
        fundId: chosenFund?.id || null,
        fundName: fundName || null,
        category: category.trim(),
        allocatedAmountMinor,
        notes: notes.trim() || null,
      });
      setAllocatedMajor('');
      setNotes('');
    } finally {
      setSavingBudget(false);
    }
  };

  const handleRunReport = async () => {
    setLoadingReport(true);
    try {
      const res = await onGenerateReport(reportType, reportStart, reportEnd, fiscalYear);
      setReportData(res);
    } finally {
      setLoadingReport(false);
    }
  };

  const handleSaveSettingsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await onSaveSettings({
        baseCurrency: draftCurrency,
        autoApproveBelowMinor: Math.max(0, toMinorUnits(draftAutoApprove)),
        requireDualApproval: draftDualApproval,
        receiptPrefix: draftReceiptPrefix.trim().toUpperCase().slice(0, 8),
        voucherPrefix: draftVoucherPrefix.trim().toUpperCase().slice(0, 8),
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const selectedReportMeta =
    REPORT_OPTIONS.find((r) => r.value === reportType) || REPORT_OPTIONS[0];

  const totalAllocated = budgets.reduce((sum, b) => sum + b.allocatedAmountMinor, 0);
  const totalActual = budgets.reduce((sum, b) => sum + b.actualSpentBaseMinor, 0);
  const totalRemaining = totalAllocated - totalActual;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
          <button
            type="button"
            onClick={() => setSubView('budgets')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              subView === 'budgets'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            Budgets &amp; Variance ({budgets.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('reports')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              subView === 'reports'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            Financial Reports
          </button>
          <button
            type="button"
            onClick={() => {
              setDraftCurrency(settings?.baseCurrency || baseCurrency);
              setDraftAutoApprove(String(((settings?.autoApproveBelowMinor ?? 0) / 100).toFixed(2)));
              setDraftDualApproval(settings?.requireDualApproval ?? true);
              setDraftReceiptPrefix(settings?.receiptPrefix || 'RCP');
              setDraftVoucherPrefix(settings?.voucherPrefix || 'VCH');
              setSubView('settings');
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              subView === 'settings'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            Controls
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs text-[#666A86] dark:text-[#A9ACC8]">
          <span>Fiscal Year</span>
          <select
            value={fiscalYear}
            onChange={(e) => onChangeFiscalYear(Number(e.target.value))}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
          >
            {[2024, 2025, 2026, 2027, 2028].map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
      </div>

      {subView === 'budgets' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4">
              <div className="text-xs text-[#666A86] dark:text-[#A9ACC8]">Total Budgeted</div>
              <div className="text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums mt-1">
                {formatFinanceMoney(totalAllocated, baseCurrency)}
              </div>
            </div>
            <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4">
              <div className="text-xs text-[#666A86] dark:text-[#A9ACC8]">Actual Paid Spend</div>
              <div className="text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums mt-1">
                {formatFinanceMoney(totalActual, baseCurrency)}
              </div>
            </div>
            <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4">
              <div className="text-xs text-[#666A86] dark:text-[#A9ACC8]">Remaining Balance</div>
              <div
                className={`text-lg font-bold tabular-nums mt-1 ${
                  totalRemaining >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {formatFinanceMoney(totalRemaining, baseCurrency)}
              </div>
            </div>
          </div>

          <form
            onSubmit={handleSaveBudget}
            className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
          >
            <div>
              <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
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
                Fund (optional)
              </label>
              <select
                value={fundName}
                onChange={(e) => setFundName(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                <option value="">All Funds</option>
                {funds.map((f) => (
                  <option key={f.id} value={f.name}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Period
              </label>
              <select
                value={periodType}
                onChange={(e) => {
                  const next = e.target.value as 'annual' | 'quarterly';
                  setPeriodType(next);
                  setPeriodNumber(next === 'annual' ? 0 : 1);
                }}
                className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                <option value="annual">Annual</option>
                <option value="quarterly">Quarterly</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                {periodType === 'quarterly' ? 'Quarter' : 'Allocation'} ({baseCurrency})
              </label>
              {periodType === 'quarterly' ? (
                <div className="flex gap-1.5">
                  <select
                    value={periodNumber || 1}
                    onChange={(e) => setPeriodNumber(Number(e.target.value))}
                    className="w-16 px-2 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  >
                    <option value={1}>Q1</option>
                    <option value={2}>Q2</option>
                    <option value={3}>Q3</option>
                    <option value={4}>Q4</option>
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={allocatedMajor}
                    onChange={(e) => setAllocatedMajor(e.target.value)}
                    placeholder="0.00"
                    className="flex-1 min-w-0 px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    required
                  />
                </div>
              ) : (
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={allocatedMajor}
                  onChange={(e) => setAllocatedMajor(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  required
                />
              )}
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Notes (optional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Approved by board"
                className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              />
            </div>
            <button
              type="submit"
              disabled={savingBudget}
              className="px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {savingBudget ? 'Saving...' : 'Save Budget'}
            </button>
          </form>

          <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Category · Fund</th>
                    <th className="px-3 py-2.5 font-medium">Period</th>
                    <th className="px-3 py-2.5 font-medium text-right">Budgeted</th>
                    <th className="px-3 py-2.5 font-medium text-right">Actual Paid</th>
                    <th className="px-3 py-2.5 font-medium text-right">Remaining</th>
                    <th className="px-3 py-2.5 font-medium text-right">Used</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                  {budgets.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-4 py-10 text-center text-[#666A86] dark:text-[#A9ACC8]"
                      >
                        No budget lines configured for {fiscalYear} yet.
                      </td>
                    </tr>
                  ) : (
                    budgets.map((b) => (
                      <tr key={b.id} className="hover:bg-[#F8F9FD] dark:hover:bg-[#181838]">
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#1D1B3A] dark:text-[#F2F2FA]">
                            {b.category}
                          </div>
                          <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                            {b.fundName || 'All Funds'}
                            {b.notes ? ` · ${b.notes}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-[#666A86] dark:text-[#A9ACC8] whitespace-nowrap">
                          {b.periodType === 'annual' ? `Annual ${b.fiscalYear}` : `Q${b.periodNumber} ${b.fiscalYear}`}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {formatFinanceMoney(b.allocatedAmountMinor, baseCurrency)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-[#666A86] dark:text-[#A9ACC8]">
                          {formatFinanceMoney(b.actualSpentBaseMinor, baseCurrency)}
                        </td>
                        <td
                          className={`px-3 py-3 text-right tabular-nums font-semibold ${
                            b.remainingMinor >= 0
                              ? 'text-[#1D1B3A] dark:text-[#F2F2FA]'
                              : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {formatFinanceMoney(b.remainingMinor, baseCurrency)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-[#666A86] dark:text-[#A9ACC8]">
                          {b.utilizationPct.toFixed(1)}%
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              b.varianceState === 'over_budget'
                                ? 'text-rose-700 dark:text-rose-400'
                                : b.varianceState === 'near_limit'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {formatVarianceLabel(b.varianceState)}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subView === 'reports' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-5">
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Report Type
                </label>
                <select
                  value={reportType}
                  onChange={(e) => setReportType(e.target.value as FinanceReportType)}
                  className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  {REPORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  From
                </label>
                <input
                  type="date"
                  value={reportStart}
                  onChange={(e) => setReportStart(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  To
                </label>
                <input
                  type="date"
                  value={reportEnd}
                  onChange={(e) => setReportEnd(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                />
              </div>
              <div className="sm:col-span-3 flex gap-2">
                <button
                  type="button"
                  onClick={handleRunReport}
                  disabled={loadingReport}
                  className="flex-1 px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  {loadingReport ? 'Generating...' : 'Run Report'}
                </button>
              </div>
            </div>
            <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
              {selectedReportMeta.description}
            </p>
          </div>

          {reportData && (
            <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#E9EBF5] dark:border-[#2D2D55] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    {selectedReportMeta.label}
                  </h3>
                  <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                    {reportData.periodStart} to {reportData.periodEnd} · {reportData.baseCurrency} ·{' '}
                    {reportData.rows.length} row(s)
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsToCsv(
                        `${reportData.reportType}-${reportData.periodStart}`,
                        reportData.columns,
                        reportData.rows
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadFinancialReportPdf(
                        reportData,
                        selectedReportMeta.label,
                        churchHeader
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Export PDF
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                    <tr>
                      {reportData.columns.map((col) => (
                        <th
                          key={col.key}
                          className={`px-4 py-2.5 font-medium whitespace-nowrap ${
                            col.align === 'right' ? 'text-right' : 'text-left'
                          }`}
                        >
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                    {reportData.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={Math.max(1, reportData.columns.length)}
                          className="px-4 py-10 text-center text-[#666A86] dark:text-[#A9ACC8]"
                        >
                          No entries matched this report period.
                        </td>
                      </tr>
                    ) : (
                      reportData.rows.map((row, idx) => (
                        <tr key={idx} className="hover:bg-[#F8F9FD] dark:hover:bg-[#181838]">
                          {reportData.columns.map((col) => (
                            <td
                              key={col.key}
                              className={`px-4 py-2.5 ${
                                col.align === 'right'
                                  ? 'text-right tabular-nums text-[#1D1B3A] dark:text-[#F2F2FA]'
                                  : 'text-[#1D1B3A] dark:text-[#F2F2FA]'
                              }`}
                            >
                              {row[col.key] === null || row[col.key] === undefined
                                ? '—'
                                : String(row[col.key])}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {subView === 'settings' && (
        <form
          onSubmit={handleSaveSettingsSubmit}
          className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-4 max-w-2xl"
        >
          <div>
            <h3 className="text-sm font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
              Finance Governance &amp; Approval Controls
            </h3>
            <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
              Changes are recorded in the church audit trail. Only Admins can update these controls.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Reporting Base Currency
              </label>
              <select
                value={draftCurrency}
                disabled={!canEditSettings}
                onChange={(e) => setDraftCurrency(e.target.value as FinanceCurrency)}
                className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] disabled:opacity-60"
              >
                {SUPPORTED_FINANCE_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Auto-Approve Below ({draftCurrency})
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                disabled={!canEditSettings}
                value={draftAutoApprove}
                onChange={(e) => setDraftAutoApprove(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] disabled:opacity-60 tabular-nums"
              />
              <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                Set to 0.00 to require review for every expense voucher.
              </span>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Receipt Number Prefix
              </label>
              <input
                type="text"
                maxLength={8}
                disabled={!canEditSettings}
                value={draftReceiptPrefix}
                onChange={(e) => setDraftReceiptPrefix(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Voucher Number Prefix
              </label>
              <input
                type="text"
                maxLength={8}
                disabled={!canEditSettings}
                value={draftVoucherPrefix}
                onChange={(e) => setDraftVoucherPrefix(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] disabled:opacity-60"
              />
            </div>
          </div>

          <label className="inline-flex items-start gap-2.5 text-xs text-[#1D1B3A] dark:text-[#F2F2FA]">
            <input
              type="checkbox"
              disabled={!canEditSettings}
              checked={draftDualApproval}
              onChange={(e) => setDraftDualApproval(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <strong className="block font-semibold">Require Dual-Control Approval</strong>
              <span className="text-[#666A86] dark:text-[#A9ACC8]">
                Prevents the officer who created a voucher from approving their own request.
              </span>
            </span>
          </label>

          {canEditSettings && (
            <div className="pt-2">
              <button
                type="submit"
                disabled={savingSettings}
                className="px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingSettings ? 'Saving Controls...' : 'Save Controls'}
              </button>
            </div>
          )}
        </form>
      )}
    </div>
  );
};
