import React, { useMemo, useState } from 'react';
import { Copy, Download, FileText, Plus, Search, XCircle } from 'lucide-react';
import {
  SUPPORTED_FINANCE_CURRENCIES,
  formatFinanceMoney,
  type FinanceAccount,
  type FinanceCurrency,
  type FinanceFund,
  type FinanceIncomeEntry,
} from '../../shared/finance';
import {
  downloadIncomeReceiptPdf,
  exportRowsToCsv,
  type ChurchPrintHeader,
} from '../../utils/financeExports';

interface FinanceIncomeTabProps {
  entries: FinanceIncomeEntry[];
  funds: FinanceFund[];
  accounts: FinanceAccount[];
  baseCurrency: FinanceCurrency;
  churchHeader: ChurchPrintHeader;
  loading: boolean;
  onOpenRecordIncome: () => void;
  onVoidIncome: (id: string, reason: string) => Promise<void>;
  showToast: (msg: string) => void;
}

export const FinanceIncomeTab: React.FC<FinanceIncomeTabProps> = ({
  entries,
  funds,
  baseCurrency,
  churchHeader,
  loading,
  onOpenRecordIncome,
  onVoidIncome,
  showToast,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'pending' | 'paystack' | 'manual' | 'voided'>('all');
  const [fundFilter, setFundFilter] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');
  const [currencyFilter, setCurrencyFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [voidTarget, setVoidTarget] = useState<FinanceIncomeEntry | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidBusy, setVoidBusy] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (statusFilter === 'paystack' && e.source !== 'paystack') return false;
      if (statusFilter === 'manual' && e.source !== 'manual') return false;
      if (
        (statusFilter === 'paid' || statusFilter === 'pending' || statusFilter === 'voided') &&
        e.status !== statusFilter
      ) {
        return false;
      }
      if (fundFilter !== 'all' && e.fundName.toLowerCase() !== fundFilter.toLowerCase()) return false;
      if (methodFilter !== 'all' && e.method !== methodFilter) return false;
      if (currencyFilter !== 'all' && e.currency !== currencyFilter) return false;
      if (q) {
        const hay = `${e.personName} ${e.fundName} ${e.receiptNumber || ''} ${e.reference || ''} ${e.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entries, statusFilter, fundFilter, methodFilter, currencyFilter, search]);

  const paidTotal = useMemo(
    () => filtered.filter((e) => e.status === 'paid').reduce((s, e) => s + e.baseAmountMinor, 0),
    [filtered]
  );

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget || voidReason.trim().length < 3) {
      showToast('Enter a clear void reason (at least 3 characters).');
      return;
    }
    setVoidBusy(true);
    try {
      await onVoidIncome(voidTarget.id, voidReason.trim());
      setVoidTarget(null);
      setVoidReason('');
    } finally {
      setVoidBusy(false);
    }
  };

  const handleExportCsv = () => {
    exportRowsToCsv(
      `income-ledger-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        { key: 'paidAt', label: 'Date' },
        { key: 'receiptNumber', label: 'Receipt No' },
        { key: 'reference', label: 'Reference' },
        { key: 'personName', label: 'Donor' },
        { key: 'fundName', label: 'Fund' },
        { key: 'source', label: 'Source' },
        { key: 'provider', label: 'Method' },
        { key: 'currency', label: 'Currency' },
        { key: 'amount', label: 'Original Amount' },
        { key: 'fxRateToBase', label: 'FX Rate' },
        { key: 'baseAmount', label: `Base Amount (${baseCurrency})` },
        { key: 'status', label: 'Status' },
      ],
      filtered.map((e) => ({
        paidAt: e.paidAt,
        receiptNumber: e.receiptNumber || '',
        reference: e.reference || '',
        personName: e.personName,
        fundName: e.fundName,
        source: e.source,
        provider: e.provider,
        currency: e.currency,
        amount: (e.amountMinor / 100).toFixed(2),
        fxRateToBase: e.fxRateToBase,
        baseAmount: (e.baseAmountMinor / 100).toFixed(2),
        status: e.status,
      }))
    );
    showToast('Income ledger exported to CSV.');
  };

  const copyRef = (ref?: string | null) => {
    if (!ref) return;
    navigator.clipboard?.writeText(ref).catch(() => {});
    showToast(`Copied ${ref}`);
  };

  return (
    <div className="space-y-4">
      {/* Segmented Status Filters + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
          {[
            { id: 'all' as const, label: 'All' },
            { id: 'paid' as const, label: 'Paid' },
            { id: 'pending' as const, label: 'Pending' },
            { id: 'paystack' as const, label: 'Paystack' },
            { id: 'manual' as const, label: 'Manual' },
            { id: 'voided' as const, label: 'Voided' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                statusFilter === tab.id
                  ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                  : 'text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-[#F2F2FA]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={onOpenRecordIncome}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6D5CF2] hover:bg-[#5B4CE0] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Record Income
          </button>
        </div>
      </div>

      {/* Secondary Filter Row */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-[#666A86] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search donor, receipt, reference, or note..."
            className="w-full pl-9 pr-3 py-2 rounded-lg text-xs bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
          />
        </div>
        <select
          value={fundFilter}
          onChange={(e) => setFundFilter(e.target.value)}
          className="px-3 py-2 rounded-lg text-xs bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
        >
          <option value="all">All Funds</option>
          {funds.map((f) => (
            <option key={f.id} value={f.name}>
              {f.name}
            </option>
          ))}
        </select>
        <select
          value={methodFilter}
          onChange={(e) => setMethodFilter(e.target.value)}
          className="px-3 py-2 rounded-lg text-xs bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
        >
          <option value="all">All Methods</option>
          <option value="cash">Cash</option>
          <option value="momo">Mobile Money</option>
          <option value="bank">Bank Transfer</option>
          <option value="card">Card</option>
          <option value="cheque">Cheque</option>
        </select>
        <select
          value={currencyFilter}
          onChange={(e) => setCurrencyFilter(e.target.value)}
          className="px-3 py-2 rounded-lg text-xs bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
        >
          <option value="all">All Currencies</option>
          {SUPPORTED_FINANCE_CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {/* Unified Income Table */}
      <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#E9EBF5] dark:border-[#2D2D55] flex items-center justify-between text-xs text-[#666A86] dark:text-[#A9ACC8]">
          <span>{filtered.length} entry(ies) shown</span>
          <span className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums">
            Paid Total: {formatFinanceMoney(paidTotal, baseCurrency)}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Date</th>
                <th className="px-3 py-2.5 font-medium">Receipt / Ref</th>
                <th className="px-3 py-2.5 font-medium">Donor</th>
                <th className="px-3 py-2.5 font-medium">Fund · Method</th>
                <th className="px-3 py-2.5 font-medium text-right">Amount</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
              {loading && entries.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-[#666A86] dark:text-[#A9ACC8]">
                    Loading income ledger...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center">
                    <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                      No income entries match your current filters.
                    </p>
                    <button
                      type="button"
                      onClick={onOpenRecordIncome}
                      className="mt-3 px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer"
                    >
                      Record First Income
                    </button>
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => (
                  <tr
                    key={entry.id}
                    className={`hover:bg-[#F8F9FD] dark:hover:bg-[#181838] ${
                      entry.status === 'voided' ? 'opacity-65' : ''
                    }`}
                  >
                    <td className="px-4 py-2.5 tabular-nums whitespace-nowrap text-[#666A86] dark:text-[#A9ACC8]">
                      {entry.paidAt}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {entry.receiptNumber || entry.reference || entry.id.slice(0, 8)}
                      {entry.reference && entry.reference !== entry.receiptNumber && (
                        <span className="block text-[10px] text-[#666A86] dark:text-[#A9ACC8]">
                          {entry.reference}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {entry.personName}
                      {entry.source === 'paystack' && (
                        <span className="block text-[10px] text-[#6D5CF2] dark:text-[#9D90FF]">
                          Paystack online
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[#666A86] dark:text-[#A9ACC8]">
                      <span className="text-[#1D1B3A] dark:text-[#F2F2FA]">{entry.fundName}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{entry.provider}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                      <span className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                        {formatFinanceMoney(entry.amountMinor, entry.currency)}
                      </span>
                      {entry.currency !== baseCurrency && (
                        <span className="block text-[10px] text-[#666A86] dark:text-[#A9ACC8]">
                          ≈ {formatFinanceMoney(entry.baseAmountMinor, baseCurrency)} (@{entry.fxRateToBase})
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`font-semibold capitalize ${
                          entry.status === 'paid'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : entry.status === 'pending'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {entry.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {entry.status === 'paid' && (
                          <button
                            type="button"
                            onClick={() => downloadIncomeReceiptPdf(entry, churchHeader)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer"
                            title="Download Receipt PDF"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            Receipt
                          </button>
                        )}
                        {(entry.reference || entry.receiptNumber) && (
                          <button
                            type="button"
                            onClick={() => copyRef(entry.reference || entry.receiptNumber)}
                            className="text-[#666A86] hover:text-[#1D1B3A] dark:hover:text-[#F2F2FA] cursor-pointer"
                            title="Copy Reference"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {entry.status !== 'voided' && (
                          <button
                            type="button"
                            onClick={() => {
                              setVoidTarget(entry);
                              setVoidReason('');
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 dark:text-rose-400 hover:underline cursor-pointer"
                            title="Void entry with reason"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Void
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Void Confirmation Modal */}
      {voidTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleConfirmVoid}
            className="w-full max-w-md bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-4"
          >
            <div>
              <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                Void Income Entry
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-1">
                Posted records are never hard-deleted. Voiding{' '}
                <span className="font-mono">{voidTarget.receiptNumber || voidTarget.id.slice(0, 8)}</span>{' '}
                ({formatFinanceMoney(voidTarget.amountMinor, voidTarget.currency)}) records an auditable reversal.
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                Reason for Void / Reversal
              </label>
              <textarea
                rows={3}
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="e.g. Duplicate cash entry recorded in error"
                className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={voidBusy}
                className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {voidBusy ? 'Voiding...' : 'Confirm Void'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
