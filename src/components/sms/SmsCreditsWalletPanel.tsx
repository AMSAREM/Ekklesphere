import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useEkklesphere } from '../../context/EkklesphereContext';
import {
  calculateSmsSegments,
  formatMoneyMinor,
  normalizeGhanaMobileNumber,
  type SmsBundle,
  type SmsOrder,
  type SmsPoolSummary,
  type SmsResoldMessage,
  type SmsWallet,
} from '../../shared/smsCredits';

interface UserOverviewResponse {
  wallet: SmsWallet;
  pool?: SmsPoolSummary | null;
  dailyUserCap: number | null;
  dailyUsed: number;
  bundles: SmsBundle[];
  orders: SmsOrder[];
  messages: SmsResoldMessage[];
}

function makeRequestKey(prefix: string): string {
  try {
    return `${prefix}_${crypto.randomUUID()}`;
  } catch {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
  }
}

export const SmsCreditsWalletPanel: React.FC = () => {
  const { currentUser, showToast } = useEkklesphere();
  const [data, setData] = useState<UserOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<'send' | 'buy' | 'orders' | 'messages'>('send');

  // Buy flow state
  const [buyingBundleId, setBuyingBundleId] = useState<string | null>(null);
  const [verifyingRef, setVerifyingRef] = useState<string | null>(null);

  // Send flow state
  const [recipient, setRecipient] = useState('');
  const [message, setMessage] = useState('');
  const [senderId, setSenderId] = useState('');
  const [sending, setSending] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{
    kind: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const draftSendKeyRef = useRef<string>(makeRequestKey('send'));

  const token = currentUser?.token || '';
  const headers = useMemo(
    () => ({
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }),
    [token]
  );

  const loadOverview = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch('/api/sms-credits/me', { headers });
      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(payload?.message || 'Unable to load church SMS pool.');
      }
      setData(payload as UserOverviewResponse);
    } catch (err: any) {
      setError(err?.message || 'Unable to load church SMS pool.');
    } finally {
      setLoading(false);
    }
  }, [headers, token]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  // Auto-verify returning Paystack redirect reference if present in URL query
  useEffect(() => {
    if (!token || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('sms_reference') || params.get('reference');
    if (ref && ref.startsWith('smsb_')) {
      handleVerifyOrder(ref, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const estimate = useMemo(() => calculateSmsSegments(message), [message]);
  const normalizedPhone = useMemo(() => normalizeGhanaMobileNumber(recipient), [recipient]);

  const handleBuyBundle = async (bundle: SmsBundle) => {
    if (!token || buyingBundleId) return;
    setBuyingBundleId(bundle.id);
    try {
      const callbackUrl =
        typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : undefined;
      const resp = await fetch('/api/sms-credits/orders', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          bundleId: bundle.id,
          idempotencyKey: makeRequestKey('ord'),
          ...(callbackUrl ? { callbackUrl } : {}),
        }),
      });
      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(payload?.message || 'Could not start bundle checkout.');
      }

      if (payload.authorizationUrl) {
        showToast(`Reserved ${bundle.credits.toLocaleString()} credits. Redirecting to Paystack...`);
        window.location.assign(payload.authorizationUrl);
        return;
      }

      showToast('Order reserved. Refreshing church SMS pool...');
      await loadOverview();
      setActiveSection('orders');
    } catch (err: any) {
      showToast(err?.message || 'Bundle checkout failed.');
    } finally {
      setBuyingBundleId(null);
    }
  };

  const handleVerifyOrder = async (reference: string, silent = false) => {
    if (!token || verifyingRef) return;
    setVerifyingRef(reference);
    try {
      const resp = await fetch(`/api/sms-credits/orders/${encodeURIComponent(reference)}/verify`, {
        method: 'POST',
        headers,
      });
      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok && !payload?.status) {
        throw new Error(payload?.message || 'Payment verification failed.');
      }
      if (!silent || payload.status === 'paid' || payload.status === 'failed') {
        showToast(payload.message || `Order status: ${payload.status}`);
      }
      await loadOverview();
    } catch (err: any) {
      if (!silent) {
        showToast(err?.message || 'Unable to verify payment right now.');
      }
    } finally {
      setVerifyingRef(null);
    }
  };

  const handleSendSms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || sending) return;
    setSendFeedback(null);

    if (!normalizedPhone) {
      setSendFeedback({
        kind: 'error',
        text: 'Enter one valid Ghana mobile number (e.g., 0241234567 or 233241234567).',
      });
      return;
    }
    if (estimate.segments <= 0) {
      setSendFeedback({ kind: 'error', text: 'Enter a message to send.' });
      return;
    }

    setSending(true);
    try {
      const resp = await fetch('/api/sms-credits/send', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          recipient: recipient.trim(),
          message,
          requestKey: draftSendKeyRef.current,
          ...(senderId.trim() ? { senderId: senderId.trim().slice(0, 11) } : {}),
        }),
      });
      const payload = await resp.json().catch(() => ({}));

      if (resp.status === 200 && (payload.outcome === 'sent' || payload.message?.status === 'sent')) {
        setSendFeedback({
          kind: 'success',
          text: `Sent via Arkesel${payload.message?.arkeselMessageId ? ` (ID: ${payload.message.arkeselMessageId})` : ''}. Charged ${payload.message?.creditsCharged ?? estimate.segments} credit(s).`,
        });
        setRecipient('');
        setMessage('');
        draftSendKeyRef.current = makeRequestKey('send');
        await loadOverview();
        return;
      }

      if (resp.status === 202 || payload.outcome === 'unknown') {
        setSendFeedback({
          kind: 'warning',
          text: 'Delivery status is unknown due to a gateway timeout or unclear response. Credits remain held and will NOT be auto-retried; an admin will verify and resolve it.',
        });
        draftSendKeyRef.current = makeRequestKey('send');
        await loadOverview();
        return;
      }

      setSendFeedback({
        kind: 'error',
        text:
          payload?.message ||
          payload?.errorMessage ||
          (payload?.message?.status === 'failed'
            ? 'Arkesel rejected the message. Credits were refunded to the church SMS pool.'
            : 'Message could not be sent.'),
      });
      if (payload?.message?.status === 'failed') {
        draftSendKeyRef.current = makeRequestKey('send');
      }
      await loadOverview();
    } catch (err: any) {
      setSendFeedback({
        kind: 'error',
        text: err?.message || 'Network error while sending SMS.',
      });
    } finally {
      setSending(false);
    }
  };

  const churchPool = data?.pool ?? null;
  const availablePoolCredits = churchPool?.availableCredits ?? 0;
  const dailyPct =
    data?.dailyUserCap && data.dailyUserCap > 0
      ? Math.min(100, Math.round((data.dailyUsed / data.dailyUserCap) * 100))
      : 0;

  return (
    <div className="space-y-4">
      {/* Shared Church SMS Pool (Administrative Roles Only) */}
      <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Building2 className="w-4.5 h-4.5" />
            </span>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                Church SMS Pool
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                Shared across church administrative roles (Admin, Pastor, Finance). Credits are not assigned to individual users.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {churchPool && (
              <span
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap ${
                  churchPool.isLowPool
                    ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60'
                    : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60'
                }`}
              >
                {churchPool.availableCredits <= 0
                  ? 'Pool Empty'
                  : churchPool.isLowPool
                  ? 'Low Pool'
                  : 'Active Pool'}
              </span>
            )}
            <button
              type="button"
              onClick={loadOverview}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#F6F7FC] dark:bg-[#14142E] hover:bg-[#EFEDFF] dark:hover:bg-[#262650] text-[#1D1B3A] dark:text-[#F2F2FA] border border-[#E9EBF5] dark:border-[#2D2D55] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
          <div className="rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
              Available SMS Pool
            </div>
            <div className="text-2xl font-extrabold text-[#1D1B3A] dark:text-[#F2F2FA] mt-0.5">
              {loading && !churchPool ? '—' : availablePoolCredits.toLocaleString()}
            </div>
            <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
              {churchPool
                ? `Alert threshold: ${churchPool.lowPoolThreshold.toLocaleString()}`
                : 'SMS segment credits'}
            </div>
          </div>
          <div className="rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
              Reserved (Pending Orders)
            </div>
            <div className="text-xl font-bold text-amber-600 dark:text-amber-400 mt-0.5">
              {loading && !churchPool ? '—' : (churchPool?.reservedCredits ?? 0).toLocaleString()}
            </div>
            <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
              Held for pending bundle orders
            </div>
          </div>
          <div className="rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
              Default Sender ID
            </div>
            <div className="text-lg font-bold text-[#6D5CF2] dark:text-[#9D90FF] mt-0.5 font-mono truncate">
              {loading && !churchPool ? '—' : churchPool?.defaultSenderId || 'Platform default'}
            </div>
            <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
              {churchPool
                ? `Updated ${new Date(churchPool.updatedAt).toLocaleDateString()}`
                : 'Approved church sender'}
            </div>
          </div>
        </div>

        {churchPool?.isLowPool && (
          <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-2">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>
              {churchPool.availableCredits <= 0
                ? 'Your church has no credits left in its shared SMS pool. Ask the Platform Creator to top up your church pool.'
                : `Your shared SMS pool (${churchPool.availableCredits.toLocaleString()}) is at or below the ${churchPool.lowPoolThreshold.toLocaleString()} credit alert threshold.`}
            </span>
          </div>
        )}

        {data?.dailyUserCap !== null && data?.dailyUserCap !== undefined && (
          <div className="p-3 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
            <div className="flex justify-between text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
              <span>Daily Sending Cap (UTC)</span>
              <span className="tabular-nums">
                {data.dailyUsed.toLocaleString()} / {data.dailyUserCap.toLocaleString()} segments
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-200 dark:bg-[#2D2D55] overflow-hidden">
              <div
                className={`h-full transition-all ${dailyPct >= 90 ? 'bg-rose-500' : 'bg-[#6D5CF2]'}`}
                style={{ width: `${dailyPct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Section Navigation */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'send' as const, label: 'Send SMS', icon: Send },
          { id: 'buy' as const, label: 'Buy Bundles', icon: CreditCard },
          { id: 'orders' as const, label: `Purchase History (${data?.orders.length ?? 0})`, icon: ShieldCheck },
          { id: 'messages' as const, label: `Sent Messages (${data?.messages.length ?? 0})`, icon: MessageSquare },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveSection(item.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                active
                  ? 'bg-[#6D5CF2] text-white border-[#6D5CF2]'
                  : 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] border-[#E9EBF5] dark:border-[#2D2D55] hover:bg-[#EFEDFF] dark:hover:bg-[#262650]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Send Single SMS */}
      {activeSection === 'send' && (
        <form
          onSubmit={handleSendSms}
          className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 sm:p-5 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                Ghana Mobile Number
              </label>
              <input
                type="tel"
                value={recipient}
                onChange={(e) => {
                  setRecipient(e.target.value);
                  draftSendKeyRef.current = makeRequestKey('send');
                }}
                placeholder="0241234567 or 233241234567"
                className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
                required
              />
              {recipient.trim().length > 0 && (
                <p
                  className={`text-[11px] mt-1 ${
                    normalizedPhone ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {normalizedPhone ? `Valid: ${normalizedPhone}` : 'Enter a valid Ghana mobile number'}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                Approved Sender ID (Optional, max 11 chars)
              </label>
              <input
                type="text"
                maxLength={11}
                value={senderId}
                onChange={(e) => {
                  setSenderId(e.target.value);
                  draftSendKeyRef.current = makeRequestKey('send');
                }}
                placeholder="Use church default"
                className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
              />
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label className="text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                Message
              </label>
              <span className="text-[11px] font-semibold text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                {estimate.encoding} • {estimate.units} unit{estimate.units === 1 ? '' : 's'} (
                {estimate.segments <= 1 ? estimate.singleLimit : estimate.multipartLimit}/part) •{' '}
                <span className="text-[#6D5CF2] dark:text-[#9D90FF]">
                  {estimate.segments} credit{estimate.segments === 1 ? '' : 's'}
                </span>
              </span>
            </div>
            <textarea
              rows={4}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                draftSendKeyRef.current = makeRequestKey('send');
              }}
              placeholder="Write your SMS message..."
              className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
              required
            />
          </div>

          {sendFeedback && (
            <div
              className={`p-3 rounded-xl text-xs border flex items-start gap-2 ${
                sendFeedback.kind === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50 text-emerald-700 dark:text-emerald-300'
                  : sendFeedback.kind === 'warning'
                  ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-300'
                  : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/50 text-rose-700 dark:text-rose-300'
              }`}
            >
              {sendFeedback.kind === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : sendFeedback.kind === 'warning' ? (
                <Clock className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{sendFeedback.text}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
              GSM-7: 160 single / 153 multipart • Unicode: 70 single / 67 multipart
            </span>
            <button
              type="submit"
              disabled={sending || !churchPool || churchPool.availableCredits < Math.max(1, estimate.segments)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4CE0] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {sending ? 'Sending...' : `Send SMS (${estimate.segments} credit${estimate.segments === 1 ? '' : 's'})`}
            </button>
          </div>
          {churchPool && churchPool.availableCredits < Math.max(1, estimate.segments) && (
            <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
              Your church SMS pool ({churchPool.availableCredits.toLocaleString()}) is too low. Ask the Platform Creator to top up your church pool.
            </p>
          )}
        </form>
      )}

      {/* Buy Bundles */}
      {activeSection === 'buy' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {(data?.bundles || []).map((bundle) => (
            <div
              key={bundle.id}
              className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 flex flex-col justify-between gap-3"
            >
              <div>
                <h4 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">{bundle.name}</h4>
                <p className="text-2xl font-extrabold text-[#6D5CF2] dark:text-[#9D90FF] tabular-nums mt-1">
                  {bundle.credits.toLocaleString()}
                  <span className="text-xs font-semibold text-[#666A86] dark:text-[#A9ACC8] ml-1">
                    credits
                  </span>
                </p>
                <p className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums mt-1">
                  {formatMoneyMinor(bundle.priceMinor, bundle.currency)}
                </p>
                {bundle.description && (
                  <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-1.5">
                    {bundle.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={buyingBundleId !== null}
                onClick={() => handleBuyBundle(bundle)}
                className="w-full py-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4CE0] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {buyingBundleId === bundle.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CreditCard className="w-3.5 h-3.5" />
                )}
                {buyingBundleId === bundle.id ? 'Reserving...' : 'Buy with Paystack'}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Purchase History */}
      {activeSection === 'orders' && (
        <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Reference</th>
                  <th className="px-4 py-2.5 font-semibold">Bundle</th>
                  <th className="px-4 py-2.5 font-semibold">Amount</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold">Date</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                {(data?.orders || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#666A86] dark:text-[#A9ACC8]">
                      No SMS bundle purchases yet.
                    </td>
                  </tr>
                ) : (
                  (data?.orders || []).map((ord) => (
                    <tr key={ord.id} className="text-[#1D1B3A] dark:text-[#F2F2FA]">
                      <td className="px-4 py-2.5 font-mono text-[11px]">{ord.reference}</td>
                      <td className="px-4 py-2.5 tabular-nums">
                        {ord.bundleCode} ({ord.credits.toLocaleString()})
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">
                        {formatMoneyMinor(ord.amountMinor, ord.currency)}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`font-bold capitalize ${
                            ord.status === 'paid'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : ord.status === 'failed'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {ord.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                        {new Date(ord.createdAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {(ord.status === 'reserved' || ord.status === 'pending') && (
                          <button
                            type="button"
                            disabled={verifyingRef === ord.reference}
                            onClick={() => handleVerifyOrder(ord.reference)}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#9D90FF] cursor-pointer disabled:opacity-50"
                          >
                            {verifyingRef === ord.reference ? 'Checking...' : 'Verify'}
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
      )}

      {/* Sent Messages */}
      {activeSection === 'messages' && (
        <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Recipient</th>
                  <th className="px-4 py-2.5 font-semibold">Message</th>
                  <th className="px-4 py-2.5 font-semibold">Encoding / Cost</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold">Arkesel ID</th>
                  <th className="px-4 py-2.5 font-semibold">Sent At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                {(data?.messages || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#666A86] dark:text-[#A9ACC8]">
                      No SMS messages sent yet.
                    </td>
                  </tr>
                ) : (
                  (data?.messages || []).map((msg) => (
                    <tr key={msg.id} className="text-[#1D1B3A] dark:text-[#F2F2FA]">
                      <td className="px-4 py-2.5 font-mono text-[11px]">{msg.recipient}</td>
                      <td className="px-4 py-2.5 max-w-[240px] truncate" title={msg.message}>
                        {msg.message}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">
                        {msg.encoding} • {msg.creditsCharged} seg
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`font-bold capitalize ${
                            msg.status === 'sent'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : msg.status === 'failed'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {msg.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                        {msg.arkeselMessageId || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                        {new Date(msg.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
