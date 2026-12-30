import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  MessageSquare,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';

export interface PlatformGatewaySummary {
  arkeselConfigured: boolean;
  arkeselSource: 'platform_saved' | 'platform_env' | 'none';
  arkeselKeyMasked: string | null;
  arkeselSenderId: string;
  resendConfigured: boolean;
  resendSource: 'platform_saved' | 'platform_env' | 'none';
  resendKeyMasked: string | null;
  resendFromEmail: string;
  resendFromName: string;
  alertEmail?: string;
  alertPhone?: string;
  updatedBy: string | null;
  updatedAt: string | null;
  migrationPending?: boolean;
}

interface PlatformGatewaysPanelProps {
  getConsoleHeaders: () => Promise<Record<string, string>>;
  showToast: (message: string) => void;
  defaultTestEmail?: string;
}

export const PlatformGatewaysPanel: React.FC<PlatformGatewaysPanelProps> = ({
  getConsoleHeaders,
  showToast,
  defaultTestEmail = '',
}) => {
  const [summary, setSummary] = useState<PlatformGatewaySummary | null>(null);
  const [loading, setLoading] = useState(true);

  // Arkesel SMS state
  const [arkeselKeyInput, setArkeselKeyInput] = useState('');
  const [showArkeselKey, setShowArkeselKey] = useState(false);
  const [senderIdInput, setSenderIdInput] = useState('EKKLESPHERE');
  const [savingArkesel, setSavingArkesel] = useState(false);
  const [verifyingArkesel, setVerifyingArkesel] = useState(false);
  const [arkeselFeedback, setArkeselFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [testSmsPhone, setTestSmsPhone] = useState('');
  const [sendingTestSms, setSendingTestSms] = useState(false);

  // Resend Email state
  const [resendKeyInput, setResendKeyInput] = useState('');
  const [showResendKey, setShowResendKey] = useState(false);
  const [fromEmailInput, setFromEmailInput] = useState('contact@ekklesphere.xyz');
  const [fromNameInput, setFromNameInput] = useState('Ekklesphere Platform');
  const [savingResend, setSavingResend] = useState(false);
  const [verifyingResend, setVerifyingResend] = useState(false);
  const [resendFeedback, setResendFeedback] = useState<{
    ok: boolean;
    message: string;
    domains?: Array<{ name: string; status: string }>;
  } | null>(null);
  const [testEmailAddr, setTestEmailAddr] = useState(defaultTestEmail);
  const [sendingTestEmail, setSendingTestEmail] = useState(false);

  // Onboarding alert recipients state (Email + SMS)
  const [alertEmailInput, setAlertEmailInput] = useState('');
  const [alertPhoneInput, setAlertPhoneInput] = useState('');
  const [savingAlerts, setSavingAlerts] = useState(false);

  const loadGateways = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getConsoleHeaders();
      const res = await fetch('/api/console/communications/gateways', { headers });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.gateways) {
        const g = data.gateways as PlatformGatewaySummary;
        setSummary(g);
        setSenderIdInput(g.arkeselSenderId || 'EKKLESPHERE');
        setFromEmailInput(g.resendFromEmail || 'contact@ekklesphere.xyz');
        setFromNameInput(g.resendFromName || 'Ekklesphere Platform');
        setAlertEmailInput(g.alertEmail || '');
        setAlertPhoneInput(g.alertPhone || '');
      } else {
        showToast(data?.message || 'Unable to load platform gateway settings.');
      }
    } catch {
      showToast('Network error loading platform gateway settings.');
    } finally {
      setLoading(false);
    }
  }, [getConsoleHeaders, showToast]);

  useEffect(() => {
    loadGateways();
  }, [loadGateways]);

  const handleSaveAlertRecipients = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAlerts(true);
    try {
      const headers = await getConsoleHeaders();
      const res = await fetch('/api/console/communications/gateways', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          alertEmail: alertEmailInput.trim(),
          alertPhone: alertPhoneInput.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.gateways) {
        setSummary(data.gateways);
        setAlertEmailInput(data.gateways.alertEmail || '');
        setAlertPhoneInput(data.gateways.alertPhone || '');
        showToast(
          data.gateways.migrationPending
            ? 'Alert recipients saved for this session (apply migration 20261231000003_platform_alert_recipients.sql for persistent storage).'
            : 'Onboarding SMS & email alert recipients saved.'
        );
      } else {
        showToast(data?.message || 'Could not save alert recipients.');
      }
    } catch {
      showToast('Network error saving alert recipients.');
    } finally {
      setSavingAlerts(false);
    }
  };

  const handleSaveArkesel = async () => {
    const cleanKey = arkeselKeyInput.trim();
    const cleanSender = senderIdInput.trim();
    if (!cleanKey && !cleanSender) {
      showToast('Enter an Arkesel API key or SMS Sender ID to save.');
      return;
    }
    setSavingArkesel(true);
    try {
      const headers = await getConsoleHeaders();
      const payload: Record<string, string> = { arkeselSenderId: cleanSender || 'EKKLESPHERE' };
      if (cleanKey) payload.arkeselApiKey = cleanKey;
      const res = await fetch('/api/console/communications/gateways', {
        method: 'PUT',
        headers,
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.gateways) {
        setSummary(data.gateways);
        setSenderIdInput(data.gateways.arkeselSenderId || 'EKKLESPHERE');
        setArkeselKeyInput('');
        setShowArkeselKey(false);
        showToast(
          data.gateways.migrationPending
            ? 'Arkesel SMS saved for this session (apply migration 20261225000000_platform_gateway_secrets.sql for persistent Supabase storage).'
            : cleanKey
            ? 'Arkesel SMS API key encrypted & activated for the Creator Console!'
            : 'Default SMS Sender ID updated.'
        );
      } else {
        showToast(data?.message || 'Could not save Arkesel SMS settings.');
      }
    } catch {
      showToast('Network error saving Arkesel settings.');
    } finally {
      setSavingArkesel(false);
    }
  };

  const handleClearArkesel = async () => {
    setSavingArkesel(true);
    try {
      const headers = await getConsoleHeaders();
      const res = await fetch('/api/console/communications/gateways', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ clearArkeselApiKey: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.gateways) {
        setSummary(data.gateways);
        setArkeselFeedback(null);
        showToast('Saved platform Arkesel API key removed.');
      } else {
        showToast(data?.message || 'Could not remove Arkesel key.');
      }
    } finally {
      setSavingArkesel(false);
    }
  };

  const handleVerifyArkesel = async () => {
    setVerifyingArkesel(true);
    try {
      const headers = await getConsoleHeaders();
      const res = await fetch('/api/console/communications/gateways/test-arkesel', {
        method: 'POST',
        headers,
      });
      const data = await res.json().catch(() => ({}));
      setArkeselFeedback({
        ok: Boolean(data?.success),
        message: data?.message || 'Verification failed.',
      });
      showToast(data?.message || 'Arkesel check completed.');
    } catch {
      setArkeselFeedback({ ok: false, message: 'Network error verifying Arkesel SMS API.' });
    } finally {
      setVerifyingArkesel(false);
    }
  };

  const handleSendTestSms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testSmsPhone.trim()) {
      showToast('Enter a mobile number to send a test SMS.');
      return;
    }
    setSendingTestSms(true);
    try {
      const headers = await getConsoleHeaders();
      const res = await fetch('/api/console/communications/gateways/test-sms', {
        method: 'POST',
        headers,
        body: JSON.stringify({ phone: testSmsPhone.trim(), senderId: senderIdInput.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        setArkeselFeedback({ ok: true, message: data.message || 'Test SMS dispatched.' });
        showToast(data.message || 'Test SMS delivered via Arkesel!');
      } else {
        const msg = data?.message || 'Test SMS could not be delivered.';
        setArkeselFeedback({ ok: false, message: msg });
        showToast(msg);
      }
    } catch {
      showToast('Network error sending test SMS.');
    } finally {
      setSendingTestSms(false);
    }
  };

  const handleSaveResend = async () => {
    const cleanKey = resendKeyInput.trim();
    setSavingResend(true);
    try {
      const headers = await getConsoleHeaders();
      const payload: Record<string, string> = {
        resendFromEmail: fromEmailInput.trim(),
        resendFromName: fromNameInput.trim(),
      };
      if (cleanKey) payload.resendApiKey = cleanKey;
      const res = await fetch('/api/console/communications/gateways', {
        method: 'PUT',
        headers,
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.gateways) {
        setSummary(data.gateways);
        setFromEmailInput(data.gateways.resendFromEmail || 'contact@ekklesphere.xyz');
        setFromNameInput(data.gateways.resendFromName || 'Ekklesphere Platform');
        setResendKeyInput('');
        setShowResendKey(false);
        showToast(
          data.gateways.migrationPending
            ? 'Resend settings saved for this session (apply migration 20261225000000_platform_gateway_secrets.sql for persistent Supabase storage).'
            : cleanKey
            ? 'Resend Email API key encrypted & activated for the Creator Console!'
            : 'Sender email preferences updated.'
        );
      } else {
        showToast(data?.message || 'Could not save Resend Email settings.');
      }
    } catch {
      showToast('Network error saving Resend settings.');
    } finally {
      setSavingResend(false);
    }
  };

  const handleClearResend = async () => {
    setSavingResend(true);
    try {
      const headers = await getConsoleHeaders();
      const res = await fetch('/api/console/communications/gateways', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ clearResendApiKey: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.gateways) {
        setSummary(data.gateways);
        setResendFeedback(null);
        showToast('Saved platform Resend API key removed.');
      } else {
        showToast(data?.message || 'Could not remove Resend key.');
      }
    } finally {
      setSavingResend(false);
    }
  };

  const handleVerifyResend = async () => {
    setVerifyingResend(true);
    try {
      const headers = await getConsoleHeaders();
      const res = await fetch('/api/console/communications/gateways/test-resend', {
        method: 'POST',
        headers,
      });
      const data = await res.json().catch(() => ({}));
      setResendFeedback({
        ok: Boolean(data?.success),
        message: data?.message || 'Verification failed.',
        domains: Array.isArray(data?.domains) ? data.domains : undefined,
      });
      showToast(data?.message || 'Resend check completed.');
    } catch {
      setResendFeedback({ ok: false, message: 'Network error verifying Resend Email API.' });
    } finally {
      setVerifyingResend(false);
    }
  };

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testEmailAddr.trim()) {
      showToast('Enter an email address to send a test email.');
      return;
    }
    setSendingTestEmail(true);
    try {
      const headers = await getConsoleHeaders();
      const res = await fetch('/api/console/communications/gateways/test-email', {
        method: 'POST',
        headers,
        body: JSON.stringify({ email: testEmailAddr.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        setResendFeedback({ ok: true, message: data.message || 'Test email dispatched.' });
        showToast(data.message || 'Test email delivered via Resend!');
      } else {
        const msg = data?.message || 'Test email could not be delivered.';
        setResendFeedback({ ok: false, message: msg });
        showToast(msg);
      }
    } catch {
      showToast('Network error sending test email.');
    } finally {
      setSendingTestEmail(false);
    }
  };

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h4 className="font-extrabold text-base text-[#1D1B3A] dark:text-white">
            Platform SMS &amp; Email Gateways
          </h4>
          <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
            Manage encrypted platform-wide Arkesel SMS and Resend Email API keys used by the Creator Console for Landing Leads replies and test dispatches.
          </p>
        </div>
        <button
          type="button"
          onClick={loadGateways}
          disabled={loading}
          className="px-3 py-2 rounded-xl bg-white dark:bg-[#181838] border border-[#D8DAE8] dark:border-[#25254A] text-xs font-bold hover:bg-slate-50 dark:hover:bg-white/5 flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* ARKESEL SMS CARD */}
        <section className="rounded-3xl bg-white dark:bg-[#181838] border border-[#D8DAE8] dark:border-[#25254A] p-5 space-y-4 shadow-xs">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <MessageSquare className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h5 className="font-extrabold text-sm text-[#1D1B3A] dark:text-white flex items-center gap-2 flex-wrap">
                  <span>Arkesel SMS API</span>
                  {summary?.arkeselKeyMasked && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/10 text-[#666A86] dark:text-[#A9ACC8]">
                      {summary.arkeselKeyMasked}
                    </span>
                  )}
                </h5>
                <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                  SMS replies for Landing Leads &amp; platform alerts
                </p>
              </div>
            </div>
            <span
              className={`shrink-0 text-[10px] font-bold px-2.5 py-1 rounded-full ${
                summary?.arkeselConfigured
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              }`}
            >
              {summary?.arkeselSource === 'platform_saved'
                ? 'Active (Saved)'
                : summary?.arkeselSource === 'platform_env'
                ? 'Active (Env)'
                : 'Key Needed'}
            </span>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Arkesel API Key (Write-Only)</span>
                </label>
                <span className="text-[10px] text-[#666A86] dark:text-[#A9ACC8] flex items-center gap-1">
                  <Lock className="w-3 h-3" /> AES-256-GCM
                </span>
              </div>
              <div className="relative">
                <input
                  type={showArkeselKey ? 'text' : 'password'}
                  autoComplete="off"
                  value={arkeselKeyInput}
                  onChange={(e) => setArkeselKeyInput(e.target.value)}
                  placeholder={
                    summary?.arkeselSource === 'platform_saved' && summary.arkeselKeyMasked
                      ? `Saved (${summary.arkeselKeyMasked}) — enter new key to replace`
                      : 'Paste your Arkesel API key'
                  }
                  className="w-full pr-9 pl-3 py-2 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowArkeselKey((p) => !p)}
                  aria-label={showArkeselKey ? 'Hide Arkesel API key' : 'Show Arkesel API key'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#666A86] hover:text-[#1D1B3A] dark:text-[#A9ACC8] cursor-pointer"
                >
                  {showArkeselKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div>
              <label className="font-bold block mb-1">Default SMS Sender ID (max 11 chars)</label>
              <input
                type="text"
                maxLength={11}
                value={senderIdInput}
                onChange={(e) => setSenderIdInput(e.target.value.toUpperCase())}
                placeholder="EKKLESPHERE"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono uppercase"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={savingArkesel}
                onClick={handleSaveArkesel}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {savingArkesel ? 'Saving...' : 'Save Arkesel Settings'}
              </button>
              <button
                type="button"
                disabled={verifyingArkesel || !summary?.arkeselConfigured}
                onClick={handleVerifyArkesel}
                className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15 font-bold cursor-pointer disabled:opacity-50"
              >
                {verifyingArkesel ? 'Checking...' : 'Verify Balance'}
              </button>
              {summary?.arkeselSource === 'platform_saved' && (
                <button
                  type="button"
                  disabled={savingArkesel}
                  onClick={handleClearArkesel}
                  title="Remove saved platform Arkesel key"
                  className="p-2 rounded-xl border border-rose-200 dark:border-rose-800/50 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {arkeselFeedback && (
              <div
                className={`p-2.5 rounded-xl border flex items-start gap-2 text-[11px] ${
                  arkeselFeedback.ok
                    ? 'bg-emerald-500/10 border-emerald-200 dark:border-emerald-800/50 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-500/10 border-rose-200 dark:border-rose-800/50 text-rose-700 dark:text-rose-300'
                }`}
              >
                {arkeselFeedback.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                )}
                <span className="break-words">{arkeselFeedback.message}</span>
              </div>
            )}

            <form onSubmit={handleSendTestSms} className="pt-3 border-t border-slate-200/70 dark:border-white/10 space-y-2">
              <label className="font-bold block">Send Test SMS</label>
              <div className="flex gap-2">
                <input
                  type="tel"
                  value={testSmsPhone}
                  onChange={(e) => setTestSmsPhone(e.target.value)}
                  placeholder="0241234567 or +233241234567"
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono"
                />
                <button
                  type="submit"
                  disabled={sendingTestSms || !summary?.arkeselConfigured}
                  className="px-3.5 py-2 rounded-xl bg-[#1D1B3A] dark:bg-white text-white dark:text-[#1D1B3A] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{sendingTestSms ? 'Sending...' : 'Send'}</span>
                </button>
              </div>
            </form>
          </div>
        </section>

        {/* RESEND EMAIL CARD */}
        <section className="rounded-3xl bg-white dark:bg-[#181838] border border-[#D8DAE8] dark:border-[#25254A] p-5 space-y-4 shadow-xs">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-[#6D5CF2]/12 text-[#6D5CF2] dark:text-[#9D90FF] flex items-center justify-center shrink-0">
                <Mail className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h5 className="font-extrabold text-sm text-[#1D1B3A] dark:text-white flex items-center gap-2 flex-wrap">
                  <span>Resend Email API</span>
                  {summary?.resendKeyMasked && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/10 text-[#666A86] dark:text-[#A9ACC8]">
                      {summary.resendKeyMasked}
                    </span>
                  )}
                </h5>
                <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                  Email replies for Landing Leads &amp; platform notices
                </p>
              </div>
            </div>
            <span
              className={`shrink-0 text-[10px] font-bold px-2.5 py-1 rounded-full ${
                summary?.resendConfigured
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              }`}
            >
              {summary?.resendSource === 'platform_saved'
                ? 'Active (Saved)'
                : summary?.resendSource === 'platform_env'
                ? 'Active (Env)'
                : 'Key Needed'}
            </span>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-[#6D5CF2]" />
                  <span>Resend API Key (Write-Only)</span>
                </label>
                <span className="text-[10px] text-[#666A86] dark:text-[#A9ACC8] flex items-center gap-1">
                  <Lock className="w-3 h-3" /> AES-256-GCM
                </span>
              </div>
              <div className="relative">
                <input
                  type={showResendKey ? 'text' : 'password'}
                  autoComplete="off"
                  value={resendKeyInput}
                  onChange={(e) => setResendKeyInput(e.target.value)}
                  placeholder={
                    summary?.resendSource === 'platform_saved' && summary.resendKeyMasked
                      ? `Saved (${summary.resendKeyMasked}) — enter new key to replace`
                      : 'Paste your Resend API key (re_...)'
                  }
                  className="w-full pr-9 pl-3 py-2 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowResendKey((p) => !p)}
                  aria-label={showResendKey ? 'Hide Resend API key' : 'Show Resend API key'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#666A86] hover:text-[#1D1B3A] dark:text-[#A9ACC8] cursor-pointer"
                >
                  {showResendKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="font-bold block mb-1">From Email</label>
                <input
                  type="email"
                  value={fromEmailInput}
                  onChange={(e) => setFromEmailInput(e.target.value)}
                  placeholder="contact@ekklesphere.xyz"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">From Name</label>
                <input
                  type="text"
                  value={fromNameInput}
                  onChange={(e) => setFromNameInput(e.target.value)}
                  placeholder="Ekklesphere Platform"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={savingResend}
                onClick={handleSaveResend}
                className="px-3.5 py-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {savingResend ? 'Saving...' : 'Save Resend Settings'}
              </button>
              <button
                type="button"
                disabled={verifyingResend || !summary?.resendConfigured}
                onClick={handleVerifyResend}
                className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15 font-bold cursor-pointer disabled:opacity-50"
              >
                {verifyingResend ? 'Verifying...' : 'Verify Resend API'}
              </button>
              {summary?.resendSource === 'platform_saved' && (
                <button
                  type="button"
                  disabled={savingResend}
                  onClick={handleClearResend}
                  title="Remove saved platform Resend key"
                  className="p-2 rounded-xl border border-rose-200 dark:border-rose-800/50 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {resendFeedback && (
              <div
                className={`p-2.5 rounded-xl border flex items-start gap-2 text-[11px] ${
                  resendFeedback.ok
                    ? 'bg-emerald-500/10 border-emerald-200 dark:border-emerald-800/50 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-500/10 border-rose-200 dark:border-rose-800/50 text-rose-700 dark:text-rose-300'
                }`}
              >
                {resendFeedback.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 space-y-1">
                  <span className="block break-words">{resendFeedback.message}</span>
                  {resendFeedback.domains && resendFeedback.domains.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {resendFeedback.domains.map((d) => (
                        <span
                          key={d.name}
                          className="px-1.5 py-0.5 rounded bg-white/70 dark:bg-black/20 font-mono text-[10px]"
                        >
                          {d.name} ({d.status})
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            <form onSubmit={handleSendTestEmail} className="pt-3 border-t border-slate-200/70 dark:border-white/10 space-y-2">
              <label className="font-bold block">Send Test Email</label>
              <div className="flex gap-2">
                <input
                  type="email"
                  value={testEmailAddr}
                  onChange={(e) => setTestEmailAddr(e.target.value)}
                  placeholder="you@ekklesphere.xyz"
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono"
                />
                <button
                  type="submit"
                  disabled={sendingTestEmail || !summary?.resendConfigured}
                  className="px-3.5 py-2 rounded-xl bg-[#1D1B3A] dark:bg-white text-white dark:text-[#1D1B3A] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{sendingTestEmail ? 'Sending...' : 'Send'}</span>
                </button>
              </div>
            </form>
          </div>
        </section>
      </div>

      {/* Onboarding Alert Recipients (Simultaneous Email + SMS) */}
      <section className="rounded-2xl bg-white dark:bg-[#181838] border border-[#D8DAE8] dark:border-[#25254A] shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/70 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bell className="w-4 h-4 text-[#6D5CF2]" />
            <div>
              <h4 className="font-extrabold text-sm text-[#1D1B3A] dark:text-white">
                Signup & Onboarding Alert Recipients (Email + SMS)
              </h4>
              <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                Notified simultaneously whenever a church or organisation signs up on a trial, converts from a lead, or is onboarded.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold uppercase tracking-wide">
            <span
              className={`px-2 py-0.5 rounded-md border ${
                summary?.resendConfigured
                  ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              Email {summary?.resendConfigured ? 'Ready' : 'Key Needed'}
            </span>
            <span
              className={`px-2 py-0.5 rounded-md border ${
                summary?.arkeselConfigured
                  ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              SMS {summary?.arkeselConfigured ? 'Ready' : 'Key Needed'}
            </span>
          </div>
        </div>

        <form onSubmit={handleSaveAlertRecipients} className="p-5 grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-end text-xs">
          <div className="space-y-1">
            <label className="font-bold block text-[#1D1B3A] dark:text-[#F2F2FA]">
              Alert Email Address
            </label>
            <input
              type="email"
              value={alertEmailInput}
              onChange={(e) => setAlertEmailInput(e.target.value)}
              placeholder="you@domain.com"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono"
            />
          </div>
          <div className="space-y-1">
            <label className="font-bold block text-[#1D1B3A] dark:text-[#F2F2FA]">
              Alert SMS Phone Number
            </label>
            <input
              type="tel"
              value={alertPhoneInput}
              onChange={(e) => setAlertPhoneInput(e.target.value)}
              placeholder="055XXXXXXX or +23355XXXXXXX"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono"
            />
          </div>
          <button
            type="submit"
            disabled={savingAlerts}
            className="px-4 py-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4CE6] text-white font-bold cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            {savingAlerts ? 'Saving...' : 'Save Recipients'}
          </button>
        </form>
      </section>

      {summary?.updatedAt && (
        <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] text-right">
          Last updated {new Date(summary.updatedAt).toLocaleString()}
          {summary.updatedBy ? ` by ${summary.updatedBy}` : ''}
        </p>
      )}
    </div>
  );
};
