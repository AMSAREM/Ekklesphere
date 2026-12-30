import React from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { ArrowRight } from 'lucide-react';
import {
  formatFinanceMoney,
  type FinanceOverviewResponse,
} from '../../shared/finance';

interface FinanceOverviewTabProps {
  overview: FinanceOverviewResponse | null;
  loading: boolean;
  onNavigateTab: (tab: 'income' | 'expenses' | 'pledges' | 'reconciliation') => void;
  onOpenRecordIncome: () => void;
  onOpenNewVoucher: () => void;
}

export const FinanceOverviewTab: React.FC<FinanceOverviewTabProps> = ({
  overview,
  loading,
  onNavigateTab,
  onOpenRecordIncome,
  onOpenNewVoucher,
}) => {
  if (loading && !overview) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-24 rounded-2xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 h-72 rounded-2xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] animate-pulse" />
          <div className="lg:col-span-5 h-72 rounded-2xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] animate-pulse" />
        </div>
      </div>
    );
  }

  const baseCur = overview?.baseCurrency || 'GHS';
  const kpis = overview?.kpis;
  const chartData = (overview?.monthlySeries || []).map((m) => ({
    label: m.label,
    Income: Number((m.incomeMinor / 100).toFixed(2)),
    Expenses: Number((m.expensesMinor / 100).toFixed(2)),
  }));
  const hasChartActivity = chartData.some((d) => d.Income > 0 || d.Expenses > 0);
  const net = kpis?.netSurplusBaseMinor ?? 0;

  return (
    <div className="space-y-5">
      {/* 4-Metric KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 sm:p-5">
          <div className="text-xs font-medium text-[#666A86] dark:text-[#A9ACC8]">
            Total Income
          </div>
          <div className="text-xl sm:text-2xl font-bold text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums mt-1">
            {formatFinanceMoney(kpis?.totalIncomeBaseMinor ?? 0, baseCur)}
          </div>
          <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-1 tabular-nums">
            {kpis?.paidIncomeCount ?? 0} verified · Paystack{' '}
            {formatFinanceMoney(kpis?.paystackIncomeBaseMinor ?? 0, baseCur, { compact: true })}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 sm:p-5">
          <div className="text-xs font-medium text-[#666A86] dark:text-[#A9ACC8]">
            Total Expenses
          </div>
          <div className="text-xl sm:text-2xl font-bold text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums mt-1">
            {formatFinanceMoney(kpis?.totalExpensesBaseMinor ?? 0, baseCur)}
          </div>
          <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-1 tabular-nums">
            {kpis?.paidExpenseCount ?? 0} paid voucher(s)
          </div>
        </div>

        <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 sm:p-5">
          <div className="text-xs font-medium text-[#666A86] dark:text-[#A9ACC8]">
            Net {net >= 0 ? 'Surplus' : 'Deficit'}
          </div>
          <div
            className={`text-xl sm:text-2xl font-bold tabular-nums mt-1 ${
              net >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-rose-700 dark:text-rose-400'
            }`}
          >
            {formatFinanceMoney(net, baseCur, { signed: true })}
          </div>
          <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-1">
            {overview?.periodStart} to {overview?.periodEnd}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 sm:p-5">
          <div className="text-xs font-medium text-[#666A86] dark:text-[#A9ACC8]">
            Pending Approvals
          </div>
          <div className="text-xl sm:text-2xl font-bold text-amber-700 dark:text-amber-400 tabular-nums mt-1">
            {(kpis?.pendingApprovalsCount ?? 0).toLocaleString()}
          </div>
          <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-1 tabular-nums">
            {formatFinanceMoney(kpis?.pendingApprovalsBaseMinor ?? 0, baseCur)} awaiting review
          </div>
        </div>
      </div>

      {/* Paired Analytics & Action Required Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-7 bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                Monthly Income vs. Expenses
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                Last 6 months in {baseCur} (verified income and paid vouchers)
              </p>
            </div>
          </div>

          {hasChartActivity ? (
            <div className="w-full h-64 min-h-[256px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E9EBF5" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#666A86', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#666A86', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={54}
                  />
                  <Tooltip
                    formatter={(val: unknown) => `${baseCur} ${Number(val || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    contentStyle={{
                      borderRadius: 12,
                      border: '1px solid #E9EBF5',
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="Income" fill="#6D5CF2" radius={[6, 6, 0, 0]} maxBarSize={32} />
                  <Bar dataKey="Expenses" fill="#D97706" radius={[6, 6, 0, 0]} maxBarSize={32} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex-1 min-h-[240px] flex flex-col items-center justify-center text-center gap-3">
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] max-w-sm">
                No verified income or paid vouchers recorded in this 6-month window yet.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenRecordIncome}
                  className="px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Record First Income
                </button>
                <button
                  type="button"
                  onClick={onOpenNewVoucher}
                  className="px-4 py-2 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Create First Voucher
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Action Required Queue */}
        <div className="lg:col-span-5 bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                Action Required
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                Approvals, unmatched statement lines, and overdue pledges
              </p>
            </div>
          </div>

          {(overview?.actionQueue || []).length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8">
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                All clear
              </p>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-1">
                No vouchers awaiting approval, unmatched lines, or overdue pledges.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
              {(overview?.actionQueue || []).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigateTab(item.targetTab)}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left hover:opacity-85 transition-opacity cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5 truncate">
                      {item.subtitle}
                      {item.dueDate ? ` · ${item.dueDate}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {item.amountMinor !== undefined && (
                      <span className="text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums">
                        {formatFinanceMoney(item.amountMinor, item.currency || baseCur)}
                      </span>
                    )}
                    <ArrowRight className="w-3.5 h-3.5 text-[#666A86] dark:text-[#A9ACC8]" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Fund Allocation Breakdown Table */}
      <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E9EBF5] dark:border-[#2D2D55] flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
              Fund Allocation Breakdown
            </h3>
            <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
              Verified inflows and paid disbursements by church fund
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('income')}
            className="text-xs font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer whitespace-nowrap"
          >
            Open Income Ledger
          </button>
        </div>

        {(overview?.fundBreakdown || []).length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-[#666A86] dark:text-[#A9ACC8]">
            Fund totals will appear here once income or expenses are posted for the selected period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Fund</th>
                  <th className="px-4 py-2.5 font-medium text-right">Income</th>
                  <th className="px-4 py-2.5 font-medium text-right">Expenses</th>
                  <th className="px-4 py-2.5 font-medium text-right">Net Position</th>
                  <th className="px-5 py-2.5 font-medium text-right">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                {(overview?.fundBreakdown || []).map((row) => (
                  <tr key={row.fundName} className="hover:bg-[#F8F9FD] dark:hover:bg-[#181838]">
                    <td className="px-5 py-3 font-medium text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {row.fundName}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {formatFinanceMoney(row.incomeBaseMinor, baseCur)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#666A86] dark:text-[#A9ACC8]">
                      {formatFinanceMoney(row.expenseBaseMinor, baseCur)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right tabular-nums font-semibold ${
                        row.netBaseMinor >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {formatFinanceMoney(row.netBaseMinor, baseCur)}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums text-[#666A86] dark:text-[#A9ACC8]">
                      {row.sharePct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
