import React, { useMemo, useState } from 'react';
import { CheckCircle2, Plus, Search, Send, Wallet, XCircle } from 'lucide-react';
import {
  formatFinanceMoney,
  formatVoucherStatusLabel,
  type FinanceAccount,
  type FinanceCurrency,
  type FinanceExpenseVoucher,
  type FinanceVoucherStatus,
} from '../../shared/finance';

interface FinanceExpensesTabProps {
  vouchers: FinanceExpenseVoucher[];
  accounts: FinanceAccount[];
  baseCurrency: FinanceCurrency;
  currentUserId: string;
  requireDualApproval: boolean;
  loading: boolean;
  onOpenNewVoucher: () => void;
  onSubmitVoucher: (id: string) => Promise<void>;
  onApproveVoucher: (id: string) => Promise<void>;
  onRejectVoucher: (id: string, reason: string) => Promise<void>;
  onPayVoucher: (id: string, payload: { paymentReference?: string; accountId?: string; paidAt?: string }) => Promise<void>;
  onVoidVoucher: (id: string, reason: string) => Promise<void>;
}

export const FinanceExpensesTab: React.FC<FinanceExpensesTabProps> = ({
  vouchers,
  accounts,
  baseCurrency,
  currentUserId,
  requireDualApproval,
  loading,
  onOpenNewVoucher,
  onSubmitVoucher,
  onApproveVoucher,
  onRejectVoucher,
  onPayVoucher,
  onVoidVoucher,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | FinanceVoucherStatus | 'rejected_void'>('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reasonModal, setReasonModal] = useState<{
    mode: 'reject' | 'void';
    voucher: FinanceExpenseVoucher;
  } | null>(null);
  const [reasonText, setReasonText] = useState('');
  const [payModal, setPayModal] = useState<FinanceExpenseVoucher | null>(null);
  const [payRef, setPayRef] = useState('');
  const [payAccountId, setPayAccountId] = useState('');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vouchers.filter((v) => {
      if (statusFilter === 'rejected_void' && v.status !== 'rejected' && v.status !== 'voided') {
        return false;
      }
      if (statusFilter !== 'all' && statusFilter !== 'rejected_void' && v.status !== statusFilter) {
        return false;
      }
      if (q) {
        const hay = `${v.voucherNumber} ${v.payeeName} ${v.category} ${v.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [vouchers, statusFilter, search]);

  const runAction = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmReason = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reasonModal || reasonText.trim().length < 3) return;
    await runAction(reasonModal.voucher.id, async () => {
      if (reasonModal.mode === 'reject') {
        await onRejectVoucher(reasonModal.voucher.id, reasonText.trim());
      } else {
        await onVoidVoucher(reasonModal.voucher.id, reasonText.trim());
      }
      setReasonModal(null);
      setReasonText('');
    });
  };

  const handleConfirmPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModal) return;
    await runAction(payModal.id, async () => {
      await onPayVoucher(payModal.id, {
        paymentReference: payRef.trim() || undefined,
        accountId: payAccountId || undefined,
        paidAt: payDate,
      });
      setPayModal(null);
      setPayRef('');
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
          {[
            { id: 'all' as const, label: 'All Vouchers' },
            { id: 'draft' as const, label: 'Draft' },
            { id: 'pending_approval' as const, label: 'Pending Approval' },
            { id: 'approved' as const, label: 'Approved' },
            { id: 'paid' as const, label: 'Paid' },
            { id: 'rejected_void' as const, label: 'Rejected / Void' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                  : 'text-[#666A86] dark:text-[#A9ACC8]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onOpenNewVoucher}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6D5CF2] hover:bg-[#5B4CE0] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          New Voucher
        </button>
      </div>

      <div className="relative max-w-md">
        <Search className="w-3.5 h-3.5 text-[#666A86] absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search voucher no, payee, category..."
          className="w-full pl-9 pr-3 py-2 rounded-lg text-xs bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
        />
      </div>

      <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Voucher</th>
                <th className="px-3 py-2.5 font-medium">Date</th>
                <th className="px-3 py-2.5 font-medium">Payee · Category</th>
                <th className="px-3 py-2.5 font-medium">Requested By</th>
                <th className="px-3 py-2.5 font-medium text-right">Amount</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium text-right">Workflow Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
              {loading && vouchers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-[#666A86] dark:text-[#A9ACC8]">
                    Loading expense vouchers...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center">
                    <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                      No expense vouchers found for this filter.
                    </p>
                    <button
                      type="button"
                      onClick={onOpenNewVoucher}
                      className="mt-3 px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer"
                    >
                      Create First Voucher
                    </button>
                  </td>
                </tr>
              ) : (
                filtered.map((v) => {
                  const isSelf = v.requestedBy === currentUserId;
                  const blockSelfApprove = requireDualApproval && isSelf;
                  return (
                    <tr
                      key={v.id}
                      className={`hover:bg-[#F8F9FD] dark:hover:bg-[#181838] ${
                        v.status === 'voided' ? 'opacity-65' : ''
                      }`}
                    >
                      <td className="px-4 py-3 font-mono text-[11px] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] whitespace-nowrap">
                        {v.voucherNumber}
                      </td>
                      <td className="px-3 py-3 tabular-nums text-[#666A86] dark:text-[#A9ACC8] whitespace-nowrap">
                        {v.expenseDate}
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {v.payeeName}
                        </div>
                        <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                          {v.category}
                          {v.fundName ? ` · ${v.fundName}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-[#666A86] dark:text-[#A9ACC8]">
                        {v.requestedByName || 'Officer'}
                        {v.approvedByName && (
                          <span className="block text-[10px]">
                            Reviewed by {v.approvedByName}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums whitespace-nowrap">
                        <span className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {formatFinanceMoney(v.amountMinor, v.currency)}
                        </span>
                        {v.currency !== baseCurrency && (
                          <span className="block text-[10px] text-[#666A86] dark:text-[#A9ACC8]">
                            ≈ {formatFinanceMoney(v.baseAmountMinor, baseCurrency)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            v.status === 'paid' || v.status === 'approved'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : v.status === 'pending_approval'
                              ? 'text-amber-700 dark:text-amber-400'
                              : v.status === 'rejected' || v.status === 'voided'
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-[#666A86] dark:text-[#A9ACC8]'
                          }`}
                        >
                          {formatVoucherStatusLabel(v.status)}
                        </span>
                        {(v.rejectionReason || v.voidReason) && (
                          <span className="block text-[10px] text-rose-600 dark:text-rose-400 max-w-[160px] truncate">
                            {v.rejectionReason || v.voidReason}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {v.status === 'draft' && (
                            <button
                              type="button"
                              disabled={busyId === v.id}
                              onClick={() => runAction(v.id, () => onSubmitVoucher(v.id))}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer disabled:opacity-50"
                            >
                              <Send className="w-3.5 h-3.5" />
                              Submit
                            </button>
                          )}
                          {v.status === 'pending_approval' && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === v.id || blockSelfApprove}
                                title={
                                  blockSelfApprove
                                    ? 'Dual-control active: another authorised officer must approve your voucher.'
                                    : 'Approve voucher'
                                }
                                onClick={() => runAction(v.id, () => onApproveVoucher(v.id))}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={busyId === v.id}
                                onClick={() => {
                                  setReasonModal({ mode: 'reject', voucher: v });
                                  setReasonText('');
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 dark:text-rose-400 hover:underline cursor-pointer disabled:opacity-50"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Reject
                              </button>
                            </>
                          )}
                          {v.status === 'approved' && (
                            <button
                              type="button"
                              disabled={busyId === v.id}
                              onClick={() => {
                                setPayModal(v);
                                setPayAccountId(v.accountId || accounts[0]?.id || '');
                                setPayRef('');
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer disabled:opacity-50"
                            >
                              <Wallet className="w-3.5 h-3.5" />
                              Mark Paid
                            </button>
                          )}
                          {v.status !== 'voided' && (
                            <button
                              type="button"
                              disabled={busyId === v.id}
                              onClick={() => {
                                setReasonModal({ mode: 'void', voucher: v });
                                setReasonText('');
                              }}
                              className="text-[11px] font-semibold text-[#666A86] hover:text-rose-700 dark:hover:text-rose-400 cursor-pointer disabled:opacity-50"
                            >
                              Void
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Reject / Void Reason Modal */}
      {reasonModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleConfirmReason}
            className="w-full max-w-md bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-4"
          >
            <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
              {reasonModal.mode === 'reject' ? 'Reject Expense Voucher' : 'Void Expense Voucher'}
            </h3>
            <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
              Provide a clear reason for {reasonModal.voucher.voucherNumber} ({reasonModal.voucher.payeeName}).
            </p>
            <textarea
              rows={3}
              value={reasonText}
              onChange={(e) => setReasonText(e.target.value)}
              placeholder="Enter reason..."
              className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              required
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReasonModal(null)}
                className="px-4 py-2 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer"
              >
                {reasonModal.mode === 'reject' ? 'Confirm Reject' : 'Confirm Void'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mark Paid Modal */}
      {payModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleConfirmPay}
            className="w-full max-w-md bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-3"
          >
            <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
              Mark Voucher Paid · {payModal.voucherNumber}
            </h3>
            <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
              Disbursing {formatFinanceMoney(payModal.amountMinor, payModal.currency)} to {payModal.payeeName}.
            </p>
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Payment Date
              </label>
              <input
                type="date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                required
              />
            </div>
            {accounts.length > 0 && (
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Paid From Account
                </label>
                <select
                  value={payAccountId}
                  onChange={(e) => setPayAccountId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  <option value="">Unspecified</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.currency})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Disbursement / Bank / MoMo Reference
              </label>
              <input
                type="text"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="e.g. GCB-TXN-88412"
                className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayModal(null)}
                className="px-4 py-2 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
              >
                Confirm Disbursement
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
