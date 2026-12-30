import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import {
  SUPPORTED_FINANCE_CURRENCIES,
  formatFinanceMoney,
  toMinorUnits,
  type FinanceAccount,
  type FinanceCurrency,
  type FinanceFund,
  type FinancePaymentMethod,
  type FinancePledge,
} from '../../shared/finance';

interface FinancePledgesTabProps {
  funds: FinanceFund[];
  pledges: FinancePledge[];
  accounts: FinanceAccount[];
  members: Array<{ id: string; name: string }>;
  baseCurrency: FinanceCurrency;
  onSaveFund: (payload: {
    name: string;
    code: string;
    description?: string;
    targetAmountMinor?: number | null;
    currency: FinanceCurrency;
    isRestricted: boolean;
  }) => Promise<void>;
  onCreatePledge: (payload: {
    memberId?: string;
    memberName: string;
    fundId?: string;
    fundName: string;
    campaignName: string;
    currency: FinanceCurrency;
    targetAmountMinor: number;
    frequency: 'one_time' | 'monthly' | 'quarterly' | 'annual';
    dueDate?: string;
  }) => Promise<void>;
  onRecordPayment: (
    pledgeId: string,
    payload: {
      amountMinor: number;
      currency: FinanceCurrency;
      method: FinancePaymentMethod;
      reference?: string;
      accountId?: string;
    }
  ) => Promise<void>;
}

export const FinancePledgesTab: React.FC<FinancePledgesTabProps> = ({
  funds,
  pledges,
  accounts,
  members,
  baseCurrency,
  onSaveFund,
  onCreatePledge,
  onRecordPayment,
}) => {
  const [subView, setSubView] = useState<'pledges' | 'funds'>('pledges');

  // New pledge form
  const [showPledgeForm, setShowPledgeForm] = useState(false);
  const [memberId, setMemberId] = useState('');
  const [memberName, setMemberName] = useState('');
  const [campaignName, setCampaignName] = useState('Annual Harvest 2026');
  const [fundName, setFundName] = useState(funds[0]?.name || 'Harvest');
  const [currency, setCurrency] = useState<FinanceCurrency>(baseCurrency);
  const [targetMajor, setTargetMajor] = useState('1000');
  const [dueDate, setDueDate] = useState('');
  const [frequency, setFrequency] = useState<'one_time' | 'monthly' | 'quarterly' | 'annual'>('one_time');

  // Record payment modal
  const [payPledge, setPayPledge] = useState<FinancePledge | null>(null);
  const [payMajor, setPayMajor] = useState('');
  const [payMethod, setPayMethod] = useState<FinancePaymentMethod>('momo');
  const [payRef, setPayRef] = useState('');
  const [payAccId, setPayAccId] = useState('');

  // New fund form
  const [fundCode, setFundCode] = useState('');
  const [newFundName, setNewFundName] = useState('');
  const [fundTarget, setFundTarget] = useState('');
  const [fundRestricted, setFundRestricted] = useState(false);

  const handleSubmitPledge = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedName = memberName.trim() || members.find((m) => m.id === memberId)?.name || '';
    if (!resolvedName) return;
    const targetAmountMinor = toMinorUnits(targetMajor);
    if (targetAmountMinor <= 0) return;
    const chosenFund = funds.find((f) => f.name === fundName);
    await onCreatePledge({
      memberId: memberId || undefined,
      memberName: resolvedName,
      fundId: chosenFund?.id,
      fundName,
      campaignName: campaignName.trim(),
      currency,
      targetAmountMinor,
      frequency,
      dueDate: dueDate || undefined,
    });
    setShowPledgeForm(false);
    setMemberId('');
    setMemberName('');
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payPledge) return;
    const amountMinor = toMinorUnits(payMajor);
    if (amountMinor <= 0) return;
    await onRecordPayment(payPledge.id, {
      amountMinor,
      currency: payPledge.currency,
      method: payMethod,
      reference: payRef.trim() || undefined,
      accountId: payAccId || undefined,
    });
    setPayPledge(null);
    setPayMajor('');
    setPayRef('');
  };

  const handleSubmitFund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFundName.trim() || !fundCode.trim()) return;
    await onSaveFund({
      name: newFundName.trim(),
      code: fundCode.trim(),
      currency: baseCurrency,
      targetAmountMinor: fundTarget ? toMinorUnits(fundTarget) : null,
      isRestricted: fundRestricted,
    });
    setFundCode('');
    setNewFundName('');
    setFundTarget('');
    setFundRestricted(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
          <button
            type="button"
            onClick={() => setSubView('pledges')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              subView === 'pledges'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            Pledges &amp; Harvests ({pledges.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('funds')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              subView === 'funds'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            Church Funds ({funds.length})
          </button>
        </div>

        {subView === 'pledges' && (
          <button
            type="button"
            onClick={() => setShowPledgeForm((p) => !p)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Pledge
          </button>
        )}
      </div>

      {subView === 'pledges' ? (
        <>
          {showPledgeForm && (
            <form
              onSubmit={handleSubmitPledge}
              className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 grid grid-cols-1 sm:grid-cols-3 gap-3"
            >
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Member
                </label>
                {members.length > 0 ? (
                  <select
                    value={memberId}
                    onChange={(e) => {
                      setMemberId(e.target.value);
                      const m = members.find((x) => x.id === e.target.value);
                      if (m) setMemberName(m.name);
                    }}
                    className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  >
                    <option value="">Select or type below...</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={memberName}
                    onChange={(e) => setMemberName(e.target.value)}
                    placeholder="Member full name"
                    className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    required
                  />
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Campaign Name
                </label>
                <input
                  type="text"
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Fund
                </label>
                <select
                  value={fundName}
                  onChange={(e) => setFundName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  {funds.map((f) => (
                    <option key={f.id} value={f.name}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Amount &amp; Currency
                </label>
                <div className="flex gap-2">
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as FinanceCurrency)}
                    className="w-24 px-2 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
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
                    value={targetMajor}
                    onChange={(e) => setTargetMajor(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Schedule
                </label>
                <select
                  value={frequency}
                  onChange={(e) => setFrequency(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  <option value="one_time">One Time</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="annual">Annual</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Due Date (optional)
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                />
              </div>
              <div className="sm:col-span-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPledgeForm(false)}
                  className="px-4 py-2 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold cursor-pointer text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer"
                >
                  Save Pledge
                </button>
              </div>
            </form>
          )}

          <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Member · Campaign</th>
                    <th className="px-3 py-2.5 font-medium">Fund · Due</th>
                    <th className="px-3 py-2.5 font-medium text-right">Pledged</th>
                    <th className="px-3 py-2.5 font-medium text-right">Fulfilled</th>
                    <th className="px-3 py-2.5 font-medium text-right">Outstanding</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                  {pledges.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-[#666A86] dark:text-[#A9ACC8]">
                        No pledges or harvest commitments recorded yet.
                      </td>
                    </tr>
                  ) : (
                    pledges.map((p) => (
                      <tr key={p.id} className="hover:bg-[#F8F9FD] dark:hover:bg-[#181838]">
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#1D1B3A] dark:text-[#F2F2FA]">{p.memberName}</div>
                          <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">{p.campaignName}</div>
                        </td>
                        <td className="px-3 py-3 text-[#666A86] dark:text-[#A9ACC8]">
                          {p.fundName}
                          {p.dueDate ? ` · Due ${p.dueDate}` : ''}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {formatFinanceMoney(p.baseTargetMinor, baseCurrency)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatFinanceMoney(p.fulfilledBaseMinor, baseCurrency)}
                          <span className="block text-[10px] text-[#666A86] dark:text-[#A9ACC8]">
                            {p.progressPct.toFixed(0)}%
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {formatFinanceMoney(p.outstandingBaseMinor, baseCurrency)}
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`font-semibold capitalize ${
                              p.status === 'fulfilled'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : p.isOverdue
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {p.isOverdue ? 'Overdue' : p.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {p.outstandingBaseMinor > 0 && p.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayPledge(p);
                                setPayMajor((p.outstandingBaseMinor / 100).toFixed(2));
                              }}
                              className="text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer whitespace-nowrap"
                            >
                              Record Payment
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <div className="space-y-4">
          <form
            onSubmit={handleSubmitFund}
            className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
          >
            <input
              type="text"
              value={fundCode}
              onChange={(e) => setFundCode(e.target.value)}
              placeholder="Code (e.g. YOUTH)"
              className="px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              required
            />
            <input
              type="text"
              value={newFundName}
              onChange={(e) => setNewFundName(e.target.value)}
              placeholder="Fund Name"
              className="px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              required
            />
            <input
              type="number"
              min="0"
              step="0.01"
              value={fundTarget}
              onChange={(e) => setFundTarget(e.target.value)}
              placeholder={`Target (${baseCurrency})`}
              className="px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
            />
            <label className="inline-flex items-center gap-2 text-xs text-[#1D1B3A] dark:text-[#F2F2FA] pb-2">
              <input
                type="checkbox"
                checked={fundRestricted}
                onChange={(e) => setFundRestricted(e.target.checked)}
              />
              Restricted fund
            </label>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer"
            >
              Add / Update Fund
            </button>
          </form>

          <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Code</th>
                    <th className="px-3 py-2.5 font-medium">Fund Name</th>
                    <th className="px-3 py-2.5 font-medium">Type</th>
                    <th className="px-3 py-2.5 font-medium text-right">Income</th>
                    <th className="px-3 py-2.5 font-medium text-right">Expenses</th>
                    <th className="px-4 py-2.5 font-medium text-right">Net Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                  {funds.map((f) => (
                    <tr key={f.id}>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#666A86] dark:text-[#A9ACC8]">{f.code}</td>
                      <td className="px-3 py-3 font-medium text-[#1D1B3A] dark:text-[#F2F2FA]">{f.name}</td>
                      <td className="px-3 py-3 text-[#666A86] dark:text-[#A9ACC8]">
                        {f.isRestricted ? 'Restricted' : 'Unrestricted'}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-[#1D1B3A] dark:text-[#F2F2FA]">
                        {formatFinanceMoney(f.totalIncomeBaseMinor ?? 0, baseCurrency)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-[#666A86] dark:text-[#A9ACC8]">
                        {formatFinanceMoney(f.totalExpensesBaseMinor ?? 0, baseCurrency)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatFinanceMoney(f.balanceBaseMinor ?? 0, baseCurrency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {payPledge && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmPayment}
            className="w-full max-w-md bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-3"
          >
            <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
              Record Pledge Payment · {payPledge.memberName}
            </h3>
            <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
              Linked directly to the Income Ledger with an official receipt.
            </p>
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Amount ({payPledge.currency})
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={payMajor}
                onChange={(e) => setPayMajor(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Method
              </label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as FinancePaymentMethod)}
                className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                <option value="momo">Mobile Money</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank Transfer</option>
                <option value="cheque">Cheque</option>
                <option value="card">Card</option>
              </select>
            </div>
            {accounts.length > 0 && (
              <select
                value={payAccId}
                onChange={(e) => setPayAccId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                <option value="">Account (optional)</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.currency})
                  </option>
                ))}
              </select>
            )}
            <input
              type="text"
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
              placeholder="Reference (optional)"
              className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayPledge(null)}
                className="px-4 py-2 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold cursor-pointer text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer"
              >
                Save &amp; Receipt
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
