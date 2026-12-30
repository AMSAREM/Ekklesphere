import React, { useState } from 'react';
import { CheckCircle2, Plus, Sparkles, Upload } from 'lucide-react';
import {
  SUPPORTED_FINANCE_CURRENCIES,
  formatFinanceMoney,
  toMinorUnits,
  type FinanceAccount,
  type FinanceAccountType,
  type FinanceCurrency,
  type FinanceFxRate,
  type FinanceReconDirection,
  type FinanceReconciliation,
} from '../../shared/finance';
import { parseBankStatementCsv } from '../../utils/financeExports';

export interface MatchSuggestion {
  lineId: string;
  entityType: 'donation' | 'expense';
  entityId: string;
  label: string;
  amountMinor: number;
  txnDate: string;
  score: number;
}

interface FinanceReconciliationTabProps {
  accounts: FinanceAccount[];
  fxRates: FinanceFxRate[];
  reconciliations: FinanceReconciliation[];
  baseCurrency: FinanceCurrency;
  onCreateAccount: (payload: {
    name: string;
    accountType: FinanceAccountType;
    currency: FinanceCurrency;
    provider?: string;
    maskedNumber?: string;
    openingBalanceMinor: number;
  }) => Promise<void>;
  onUpsertFxRate: (payload: {
    fromCurrency: FinanceCurrency;
    toCurrency: FinanceCurrency;
    rate: number;
  }) => Promise<void>;
  onCreateReconciliation: (payload: {
    accountId: string;
    periodStart: string;
    periodEnd: string;
    statementOpeningMinor: number;
    statementClosingMinor: number;
  }) => Promise<FinanceReconciliation | null>;
  onAddReconLines: (
    reconId: string,
    lines: Array<{
      txnDate: string;
      description: string;
      reference?: string;
      amountMinor: number;
      direction: FinanceReconDirection;
    }>
  ) => Promise<void>;
  onSuggestMatches: (reconId: string) => Promise<MatchSuggestion[]>;
  onUpdateLineMatch: (
    reconId: string,
    lineId: string,
    payload: {
      matchStatus: 'matched' | 'unmatched' | 'ignored';
      matchedEntityType?: 'donation' | 'expense' | null;
      matchedEntityId?: string | null;
    }
  ) => Promise<void>;
  onFinalizeRecon: (reconId: string) => Promise<void>;
}

export const FinanceReconciliationTab: React.FC<FinanceReconciliationTabProps> = ({
  accounts,
  fxRates,
  reconciliations,
  baseCurrency,
  onCreateAccount,
  onUpsertFxRate,
  onCreateReconciliation,
  onAddReconLines,
  onSuggestMatches,
  onUpdateLineMatch,
  onFinalizeRecon,
}) => {
  const [subView, setSubView] = useState<'reconcile' | 'accounts' | 'fx'>('reconcile');
  const [activeReconId, setActiveReconId] = useState<string>(reconciliations[0]?.id || '');
  const [suggestions, setSuggestions] = useState<MatchSuggestion[]>([]);
  const [importError, setImportError] = useState('');

  // New account form
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<FinanceAccountType>('bank');
  const [accCurrency, setAccCurrency] = useState<FinanceCurrency>(baseCurrency);
  const [accProvider, setAccProvider] = useState('');
  const [accMask, setAccMask] = useState('');
  const [accOpening, setAccOpening] = useState('0');

  // FX rate form
  const [fxFrom, setFxFrom] = useState<FinanceCurrency>(baseCurrency === 'USD' ? 'GHS' : 'USD');
  const [fxRateVal, setFxRateVal] = useState('');

  // New reconciliation form
  const [showNewRecon, setShowNewRecon] = useState(false);
  const [reconAccountId, setReconAccountId] = useState(accounts[0]?.id || '');
  const [reconStart, setReconStart] = useState(
    new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10)
  );
  const [reconEnd, setReconEnd] = useState(new Date().toISOString().slice(0, 10));
  const [reconOpen, setReconOpen] = useState('0');
  const [reconClose, setReconClose] = useState('0');

  // Manual line form
  const [lineDate, setLineDate] = useState(new Date().toISOString().slice(0, 10));
  const [lineDesc, setLineDesc] = useState('');
  const [lineRef, setLineRef] = useState('');
  const [lineAmount, setLineAmount] = useState('');
  const [lineDir, setLineDir] = useState<FinanceReconDirection>('in');

  const activeRecon =
    reconciliations.find((r) => r.id === activeReconId) || reconciliations[0] || null;

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accName.trim()) return;
    await onCreateAccount({
      name: accName.trim(),
      accountType: accType,
      currency: accCurrency,
      provider: accProvider.trim() || undefined,
      maskedNumber: accMask.trim() || undefined,
      openingBalanceMinor: toMinorUnits(accOpening),
    });
    setAccName('');
    setAccProvider('');
    setAccMask('');
    setAccOpening('0');
  };

  const handleSaveFx = async (e: React.FormEvent) => {
    e.preventDefault();
    const rate = Number(fxRateVal);
    if (!Number.isFinite(rate) || rate <= 0) return;
    await onUpsertFxRate({ fromCurrency: fxFrom, toCurrency: baseCurrency, rate });
    setFxRateVal('');
  };

  const handleCreateRecon = async (e: React.FormEvent) => {
    e.preventDefault();
    const accountId = reconAccountId || accounts[0]?.id;
    if (!accountId) return;
    const created = await onCreateReconciliation({
      accountId,
      periodStart: reconStart,
      periodEnd: reconEnd,
      statementOpeningMinor: toMinorUnits(reconOpen),
      statementClosingMinor: toMinorUnits(reconClose),
    });
    if (created) {
      setActiveReconId(created.id);
      setShowNewRecon(false);
    }
  };

  const handleAddManualLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRecon || !lineDesc.trim()) return;
    const amountMinor = toMinorUnits(lineAmount);
    if (amountMinor <= 0) return;
    await onAddReconLines(activeRecon.id, [
      {
        txnDate: lineDate,
        description: lineDesc.trim(),
        reference: lineRef.trim() || undefined,
        amountMinor,
        direction: lineDir,
      },
    ]);
    setLineDesc('');
    setLineRef('');
    setLineAmount('');
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeRecon) return;
    setImportError('');
    try {
      const parsed = await parseBankStatementCsv(file);
      if (parsed.length === 0) {
        setImportError('No valid rows found. Include Date, Description, and Amount (or Debit/Credit).');
        return;
      }
      await onAddReconLines(activeRecon.id, parsed);
    } catch {
      setImportError('Could not read that CSV file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSuggest = async () => {
    if (!activeRecon) return;
    const next = await onSuggestMatches(activeRecon.id);
    setSuggestions(next);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
          <button
            type="button"
            onClick={() => setSubView('reconcile')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              subView === 'reconcile'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            Statement Matching ({reconciliations.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('accounts')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              subView === 'accounts'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            Accounts ({accounts.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('fx')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              subView === 'fx'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            FX Rates ({fxRates.length})
          </button>
        </div>

        {subView === 'reconcile' && (
          <button
            type="button"
            onClick={() => setShowNewRecon((p) => !p)}
            disabled={accounts.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            New Reconciliation
          </button>
        )}
      </div>

      {subView === 'reconcile' && (
        <div className="space-y-4">
          {accounts.length === 0 && (
            <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] px-5 py-6 text-xs text-[#666A86] dark:text-[#A9ACC8] flex flex-wrap items-center justify-between gap-3">
              <span>Add a church cash safe, bank account, or MoMo merchant account first to start reconciling statements.</span>
              <button
                type="button"
                onClick={() => setSubView('accounts')}
                className="px-3.5 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Add Account
              </button>
            </div>
          )}

          {showNewRecon && accounts.length > 0 && (
            <form
              onSubmit={handleCreateRecon}
              className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Account
                </label>
                <select
                  value={reconAccountId || accounts[0]?.id || ''}
                  onChange={(e) => setReconAccountId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.currency})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Start
                </label>
                <input
                  type="date"
                  value={reconStart}
                  onChange={(e) => setReconStart(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  End
                </label>
                <input
                  type="date"
                  value={reconEnd}
                  onChange={(e) => setReconEnd(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Opening Bal.
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={reconOpen}
                  onChange={(e) => setReconOpen(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Closing Bal.
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={reconClose}
                  onChange={(e) => setReconClose(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Create Session
              </button>
            </form>
          )}

          {reconciliations.length > 0 && activeRecon && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {reconciliations.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setActiveReconId(r.id);
                      setSuggestions([]);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs border cursor-pointer whitespace-nowrap ${
                      r.id === activeRecon.id
                        ? 'bg-[#EFEDFF] dark:bg-[#2A265C] border-[#6D5CF2] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                        : 'bg-white dark:bg-[#1D1D3D] border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]'
                    }`}
                  >
                    {r.accountName || 'Account'} · {r.periodStart} ({r.status === 'reconciled' ? 'Reconciled' : 'Open'})
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4">
                  <div className="text-xs text-[#666A86] dark:text-[#A9ACC8]">Statement Closing</div>
                  <div className="text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums mt-1">
                    {formatFinanceMoney(activeRecon.statementClosingMinor, activeRecon.currency)}
                  </div>
                </div>
                <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4">
                  <div className="text-xs text-[#666A86] dark:text-[#A9ACC8]">Computed Closing</div>
                  <div className="text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums mt-1">
                    {formatFinanceMoney(activeRecon.computedClosingMinor, activeRecon.currency)}
                  </div>
                </div>
                <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4">
                  <div className="text-xs text-[#666A86] dark:text-[#A9ACC8]">Difference</div>
                  <div
                    className={`text-lg font-bold tabular-nums mt-1 ${
                      activeRecon.differenceMinor === 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {formatFinanceMoney(activeRecon.differenceMinor, activeRecon.currency)}
                  </div>
                </div>
                <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4">
                  <div className="text-xs text-[#666A86] dark:text-[#A9ACC8]">Unmatched Lines</div>
                  <div className="text-lg font-bold text-amber-700 dark:text-amber-400 tabular-nums mt-1">
                    {activeRecon.unmatchedCount}
                  </div>
                </div>
              </div>

              {activeRecon.status !== 'reconciled' && (
                <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer whitespace-nowrap">
                        <Upload className="w-3.5 h-3.5" />
                        Import Statement CSV
                        <input
                          type="file"
                          accept=".csv,text/csv"
                          onChange={handleCsvUpload}
                          className="hidden"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={handleSuggest}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#6D5CF2] dark:text-[#9D90FF] cursor-pointer whitespace-nowrap"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Auto-Suggest Matches
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => onFinalizeRecon(activeRecon.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Finalize Reconciliation
                    </button>
                  </div>

                  {importError && (
                    <p className="text-xs text-rose-700 dark:text-rose-400">{importError}</p>
                  )}

                  <form onSubmit={handleAddManualLine} className="grid grid-cols-1 sm:grid-cols-6 gap-2 pt-2 border-t border-[#E9EBF5] dark:border-[#2D2D55]">
                    <input
                      type="date"
                      value={lineDate}
                      onChange={(e) => setLineDate(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    />
                    <input
                      type="text"
                      value={lineDesc}
                      onChange={(e) => setLineDesc(e.target.value)}
                      placeholder="Description"
                      className="px-2.5 py-1.5 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                      required
                    />
                    <input
                      type="text"
                      value={lineRef}
                      onChange={(e) => setLineRef(e.target.value)}
                      placeholder="Ref (optional)"
                      className="px-2.5 py-1.5 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    />
                    <select
                      value={lineDir}
                      onChange={(e) => setLineDir(e.target.value as FinanceReconDirection)}
                      className="px-2.5 py-1.5 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    >
                      <option value="in">Inflow (Credit)</option>
                      <option value="out">Outflow (Debit)</option>
                    </select>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={lineAmount}
                      onChange={(e) => setLineAmount(e.target.value)}
                      placeholder="Amount"
                      className="px-2.5 py-1.5 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                      required
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Add Line
                    </button>
                  </form>
                </div>
              )}

              <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Date</th>
                        <th className="px-3 py-2.5 font-medium">Description · Ref</th>
                        <th className="px-3 py-2.5 font-medium text-right">Amount</th>
                        <th className="px-3 py-2.5 font-medium">Status</th>
                        <th className="px-4 py-2.5 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                      {activeRecon.lines.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-10 text-center text-[#666A86] dark:text-[#A9ACC8]">
                            Import a bank/MoMo CSV statement or add statement lines manually.
                          </td>
                        </tr>
                      ) : (
                        activeRecon.lines.map((line) => {
                          const suggestion = suggestions.find((s) => s.lineId === line.id);
                          return (
                            <tr key={line.id}>
                              <td className="px-4 py-3 tabular-nums text-[#666A86] dark:text-[#A9ACC8]">
                                {line.txnDate}
                              </td>
                              <td className="px-3 py-3">
                                <div className="font-medium text-[#1D1B3A] dark:text-[#F2F2FA]">
                                  {line.description}
                                </div>
                                {line.reference && (
                                  <div className="text-[11px] font-mono text-[#666A86] dark:text-[#A9ACC8]">
                                    {line.reference}
                                  </div>
                                )}
                                {line.matchedLabel && (
                                  <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                    Matched: {line.matchedLabel}
                                  </div>
                                )}
                                {line.matchStatus === 'unmatched' && suggestion && (
                                  <div className="text-[11px] text-[#6D5CF2] dark:text-[#9D90FF] mt-0.5">
                                    Suggested: {suggestion.label} ({suggestion.txnDate})
                                  </div>
                                )}
                              </td>
                              <td
                                className={`px-3 py-3 text-right tabular-nums font-semibold ${
                                  line.direction === 'in'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-[#1D1B3A] dark:text-[#F2F2FA]'
                                }`}
                              >
                                {line.direction === 'in' ? '+' : '-'}
                                {formatFinanceMoney(line.amountMinor, activeRecon.currency)}
                              </td>
                              <td className="px-3 py-3 capitalize font-semibold">
                                <span
                                  className={
                                    line.matchStatus === 'matched'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : line.matchStatus === 'ignored'
                                      ? 'text-[#666A86] dark:text-[#A9ACC8]'
                                      : 'text-amber-700 dark:text-amber-400'
                                  }
                                >
                                  {line.matchStatus}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                                {activeRecon.status !== 'reconciled' && (
                                  <>
                                    {line.matchStatus === 'unmatched' && suggestion && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onUpdateLineMatch(activeRecon.id, line.id, {
                                            matchStatus: 'matched',
                                            matchedEntityType: suggestion.entityType,
                                            matchedEntityId: suggestion.entityId,
                                          })
                                        }
                                        className="text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer"
                                      >
                                        Accept Match
                                      </button>
                                    )}
                                    {line.matchStatus === 'matched' ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onUpdateLineMatch(activeRecon.id, line.id, {
                                            matchStatus: 'unmatched',
                                          })
                                        }
                                        className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                                      >
                                        Unmatch
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onUpdateLineMatch(activeRecon.id, line.id, {
                                            matchStatus:
                                              line.matchStatus === 'ignored' ? 'unmatched' : 'ignored',
                                          })
                                        }
                                        className="text-[11px] font-medium text-[#666A86] dark:text-[#A9ACC8] hover:underline cursor-pointer"
                                      >
                                        {line.matchStatus === 'ignored' ? 'Restore' : 'Ignore'}
                                      </button>
                                    )}
                                  </>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {subView === 'accounts' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddAccount}
            className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
          >
            <input
              type="text"
              value={accName}
              onChange={(e) => setAccName(e.target.value)}
              placeholder="Account Name"
              className="px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              required
            />
            <select
              value={accType}
              onChange={(e) => setAccType(e.target.value as FinanceAccountType)}
              className="px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
            >
              <option value="bank">Bank Account</option>
              <option value="momo">Mobile Money</option>
              <option value="cash">Cash Safe</option>
              <option value="card_settlement">Card Settlement</option>
            </select>
            <select
              value={accCurrency}
              onChange={(e) => setAccCurrency(e.target.value as FinanceCurrency)}
              className="px-2.5 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
            >
              {SUPPORTED_FINANCE_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={accProvider}
              onChange={(e) => setAccProvider(e.target.value)}
              placeholder="Provider (GCB, MTN)"
              className="px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
            />
            <input
              type="number"
              step="0.01"
              value={accOpening}
              onChange={(e) => setAccOpening(e.target.value)}
              placeholder="Opening Balance"
              className="px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              Add Account
            </button>
          </form>

          <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Account</th>
                    <th className="px-3 py-2.5 font-medium">Type · Provider</th>
                    <th className="px-3 py-2.5 font-medium text-right">Opening</th>
                    <th className="px-3 py-2.5 font-medium text-right">Live Balance</th>
                    <th className="px-4 py-2.5 font-medium">Last Reconciled</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                  {accounts.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-[#666A86] dark:text-[#A9ACC8]">
                        No accounts added yet.
                      </td>
                    </tr>
                  ) : (
                    accounts.map((a) => (
                      <tr key={a.id}>
                        <td className="px-4 py-3 font-medium text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {a.name}
                          {a.maskedNumber ? ` (${a.maskedNumber})` : ''}
                        </td>
                        <td className="px-3 py-3 text-[#666A86] dark:text-[#A9ACC8] capitalize">
                          {a.accountType.replace('_', ' ')}
                          {a.provider ? ` · ${a.provider}` : ''}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-[#666A86] dark:text-[#A9ACC8]">
                          {formatFinanceMoney(a.openingBalanceMinor, a.currency)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                          {formatFinanceMoney(a.currentBalanceMinor ?? a.openingBalanceMinor, a.currency)}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-[#666A86] dark:text-[#A9ACC8]">
                          {a.lastReconciledAt ? a.lastReconciledAt.slice(0, 10) : 'Never'}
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

      {subView === 'fx' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSaveFx}
            className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 flex flex-wrap items-end gap-3"
          >
            <div>
              <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Foreign Currency
              </label>
              <select
                value={fxFrom}
                onChange={(e) => setFxFrom(e.target.value as FinanceCurrency)}
                className="px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                {SUPPORTED_FINANCE_CURRENCIES.filter((c) => c !== baseCurrency).map((c) => (
                  <option key={c} value={c}>
                    1 {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Equals ({baseCurrency})
              </label>
              <input
                type="number"
                min="0.0001"
                step="0.0001"
                value={fxRateVal}
                onChange={(e) => setFxRateVal(e.target.value)}
                placeholder="e.g. 15.50"
                className="px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                required
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              Save Exchange Rate
            </button>
          </form>

          <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Pair</th>
                    <th className="px-3 py-2.5 font-medium text-right">Rate</th>
                    <th className="px-4 py-2.5 font-medium">Effective Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                  {fxRates.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-10 text-center text-[#666A86] dark:text-[#A9ACC8]">
                        No foreign currency rates recorded yet. Base currency ({baseCurrency}) always uses 1.0000.
                      </td>
                    </tr>
                  ) : (
                    fxRates.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-3 font-medium text-[#1D1B3A] dark:text-[#F2F2FA]">
                          1 {r.fromCurrency} → {r.toCurrency}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {r.rate.toFixed(4)}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-[#666A86] dark:text-[#A9ACC8]">
                          {r.effectiveDate}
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
    </div>
  );
};
