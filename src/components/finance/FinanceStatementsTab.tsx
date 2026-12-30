import React, { useState } from 'react';
import { Download, FileText } from 'lucide-react';
import {
  formatFinanceMoney,
  type FinanceIncomeEntry,
  type MemberGivingStatementResponse,
} from '../../shared/finance';
import {
  downloadIncomeReceiptPdf,
  downloadMemberStatementPdf,
  exportRowsToCsv,
  type ChurchPrintHeader,
} from '../../utils/financeExports';

interface FinanceStatementsTabProps {
  members: Array<{ id: string; name: string; email?: string | null }>;
  churchHeader: ChurchPrintHeader;
  defaultStart: string;
  defaultEnd: string;
  onFetchStatement: (
    memberId: string,
    memberName: string,
    startDate: string,
    endDate: string
  ) => Promise<MemberGivingStatementResponse | null>;
}

export const FinanceStatementsTab: React.FC<FinanceStatementsTabProps> = ({
  members,
  churchHeader,
  defaultStart,
  defaultEnd,
  onFetchStatement,
}) => {
  const [selectedMemberId, setSelectedMemberId] = useState(members[0]?.id || '');
  const [startDate, setStartDate] = useState(defaultStart);
  const [endDate, setEndDate] = useState(defaultEnd);
  const [statement, setStatement] = useState<MemberGivingStatementResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const handleLoadStatement = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetMember = members.find((m) => m.id === selectedMemberId);
    if (!selectedMemberId || !targetMember) return;
    setLoading(true);
    try {
      const res = await onFetchStatement(
        selectedMemberId,
        targetMember.name,
        startDate,
        endDate
      );
      setStatement(res);
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadReceipt = (entry: FinanceIncomeEntry) => {
    downloadIncomeReceiptPdf(entry, churchHeader);
  };

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleLoadStatement}
        className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
      >
        <div className="sm:col-span-5">
          <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
            Select Member
          </label>
          <select
            value={selectedMemberId}
            onChange={(e) => setSelectedMemberId(e.target.value)}
            className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
            required
          >
            <option value="">Choose a church member...</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.email ? ` (${m.email})` : ''}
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
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
            To
          </label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
          />
        </div>
        <div className="sm:col-span-3">
          <button
            type="submit"
            disabled={loading || !selectedMemberId}
            className="w-full px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            {loading ? 'Loading...' : 'Preview Statement'}
          </button>
        </div>
      </form>

      {statement ? (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                {statement.memberName}
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-0.5 tabular-nums">
                {statement.periodStart} to {statement.periodEnd} · {statement.entryCount} verified
                contribution(s)
              </p>
              <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-2">
                {formatFinanceMoney(statement.totalBaseMinor, statement.baseCurrency)}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    `giving-statement-${statement.periodStart}`,
                    [
                      { key: 'paidAt', label: 'Date' },
                      { key: 'receiptNumber', label: 'Receipt No' },
                      { key: 'fundName', label: 'Fund' },
                      { key: 'provider', label: 'Method' },
                      { key: 'currency', label: 'Currency' },
                      { key: 'amount', label: 'Amount' },
                      { key: 'baseAmount', label: `Base (${statement.baseCurrency})` },
                    ],
                    statement.entries.map((e) => ({
                      paidAt: e.paidAt,
                      receiptNumber: e.receiptNumber || e.reference || '',
                      fundName: e.fundName,
                      provider: e.provider,
                      currency: e.currency,
                      amount: (e.amountMinor / 100).toFixed(2),
                      baseAmount: (e.baseAmountMinor / 100).toFixed(2),
                    }))
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={() => downloadMemberStatementPdf(statement, churchHeader)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                Download Statement PDF
              </button>
            </div>
          </div>

          {statement.fundTotals.length > 0 && (
            <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
              {statement.fundTotals.map((ft) => (
                <div
                  key={ft.fundName}
                  className="rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] p-3 border border-[#E9EBF5] dark:border-[#2D2D55]"
                >
                  <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] truncate">
                    {ft.fundName} ({ft.count})
                  </div>
                  <div className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums mt-0.5">
                    {formatFinanceMoney(ft.totalBaseMinor, statement.baseCurrency)}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Date</th>
                    <th className="px-3 py-2.5 font-medium">Receipt</th>
                    <th className="px-3 py-2.5 font-medium">Fund</th>
                    <th className="px-3 py-2.5 font-medium">Method</th>
                    <th className="px-3 py-2.5 font-medium text-right">Amount</th>
                    <th className="px-4 py-2.5 font-medium text-right">Receipt PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                  {statement.entries.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-10 text-center text-[#666A86] dark:text-[#A9ACC8]"
                      >
                        No verified giving recorded for this member in the selected period.
                      </td>
                    </tr>
                  ) : (
                    statement.entries.map((entry) => (
                      <tr key={entry.id} className="hover:bg-[#F8F9FD] dark:hover:bg-[#181838]">
                        <td className="px-4 py-3 tabular-nums text-[#666A86] dark:text-[#A9ACC8]">
                          {entry.paidAt}
                        </td>
                        <td className="px-3 py-3 font-mono text-[11px] text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {entry.receiptNumber || entry.reference || entry.id.slice(0, 8)}
                        </td>
                        <td className="px-3 py-3 text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {entry.fundName}
                        </td>
                        <td className="px-3 py-3 text-[#666A86] dark:text-[#A9ACC8]">
                          {entry.provider}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {formatFinanceMoney(entry.amountMinor, entry.currency)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleDownloadReceipt(entry)}
                            className="text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer whitespace-nowrap"
                          >
                            Receipt PDF
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] px-5 py-12 text-center text-xs text-[#666A86] dark:text-[#A9ACC8]">
          Select a member and date range above to preview and download an itemized PDF giving
          statement or individual transaction receipts.
        </div>
      )}
    </div>
  );
};
