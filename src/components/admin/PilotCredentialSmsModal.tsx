import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { useEkklesphere } from '../../context/EkklesphereContext';
import type { ManagedUser } from '../UserManagement';

type PilotAudienceMode = 'all_temp_password' | 'temp_and_unprovisioned' | 'selected';

interface PilotDeliveryRow {
  userId: string;
  fullName: string;
  phoneMasked: string | null;
  status: 'sent' | 'failed' | 'skipped';
  reason?: string;
  autoProvisioned?: boolean;
}

interface PilotDispatchResult {
  success: boolean;
  provider?: string;
  senderId?: string;
  matchedCount?: number;
  sentCount: number;
  failedCount: number;
  skippedNoPhone: number;
  skippedActivePassword: number;
  skippedUnprovisioned: number;
  skippedSuspended: number;
  autoProvisionedCount: number;
  resetPasswordCount: number;
  creditsUsed: number;
  deliveries: PilotDeliveryRow[];
  message: string;
}

export interface PilotCredentialSmsModalProps {
  isOpen: boolean;
  onClose: () => void;
  users: ManagedUser[];
  initialUserIds?: string[];
  getAuthHeaders: () => HeadersInit;
  onCompleted?: () => Promise<void> | void;
}

const DEFAULT_TEMPLATE =
  'Hello {{firstName}}, welcome to the {{churchName}} app pilot! Sign in at {{appUrl}} with Username/Phone: {{username}} and Temp Password: {{password}}. Please change your password after signing in.';

function getDefaultAppUrl(): string {
  if (typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin)) {
    return window.location.origin;
  }
  return 'https://ekklesphere.vercel.app';
}

function renderTemplatePreview(
  template: string,
  sample: {
    firstName: string;
    fullName: string;
    churchName: string;
    username: string;
    password: string;
    appUrl: string;
  }
): string {
  return template
    .replace(/\{\{\s*firstName\s*\}\}/gi, sample.firstName)
    .replace(/\{\{\s*fullName\s*\}\}/gi, sample.fullName)
    .replace(/\{\{\s*churchName\s*\}\}/gi, sample.churchName)
    .replace(/\{\{\s*(?:username|login|identifier)\s*\}\}/gi, sample.username)
    .replace(/\{\{\s*(?:password|temporaryPassword|tempPassword)\s*\}\}/gi, sample.password)
    .replace(/\{\{\s*appUrl\s*\}\}/gi, sample.appUrl);
}

export const PilotCredentialSmsModal: React.FC<PilotCredentialSmsModalProps> = ({
  isOpen,
  onClose,
  users,
  initialUserIds,
  getAuthHeaders,
  onCompleted,
}) => {
  const {
    systemSettings,
    communicationStatus,
    arkeselOverview,
    refreshArkeselOverview,
    requestOpenSettings,
    handleUnauthorizedSession,
    showToast,
  } = useEkklesphere();

  const [audience, setAudience] = useState<PilotAudienceMode>('all_temp_password');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [memberSearch, setMemberSearch] = useState('');
  const [autoProvisionMissing, setAutoProvisionMissing] = useState(true);
  const [resetActivePasswords, setResetActivePasswords] = useState(false);
  const [appUrl, setAppUrl] = useState(getDefaultAppUrl);
  const [messageTemplate, setMessageTemplate] = useState(DEFAULT_TEMPLATE);
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dispatchResult, setDispatchResult] = useState<PilotDispatchResult | null>(null);

  const eligiblePool = useMemo(
    () => users.filter((u) => u.role !== 'super_admin' && u.role !== 'creator'),
    [users]
  );

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    setErrorMsg(null);
    setDispatchResult(null);
    setMemberSearch('');
    setAppUrl(getDefaultAppUrl());
    if (initialUserIds && initialUserIds.length > 0) {
      setAudience('selected');
      setSelectedIds(initialUserIds);
    } else {
      const hasTemp = eligiblePool.some(
        (u) => u.credentialStatus === 'temp_password' && Boolean(u.phoneE164)
      );
      setAudience(hasTemp ? 'all_temp_password' : 'temp_and_unprovisioned');
      setSelectedIds([]);
    }
  }, [isOpen, initialUserIds, eligiblePool]);

  const counts = useMemo(() => {
    const tempWithPhone = eligiblePool.filter(
      (u) =>
        u.credentialStatus === 'temp_password' &&
        Boolean(u.phoneE164) &&
        u.status !== 'suspended'
    ).length;
    const unprovisionedWithPhone = eligiblePool.filter(
      (u) =>
        u.credentialStatus === 'unprovisioned' &&
        Boolean(u.phoneE164) &&
        u.status !== 'suspended'
    ).length;
    const withPhone = eligiblePool.filter(
      (u) => Boolean(u.phoneE164) && u.status !== 'suspended'
    ).length;
    return { tempWithPhone, unprovisionedWithPhone, withPhone };
  }, [eligiblePool]);

  const matchedCandidates = useMemo(() => {
    if (audience === 'selected') {
      const set = new Set(selectedIds);
      return eligiblePool.filter((u) => set.has(u.id) || (u.memberId ? set.has(u.memberId) : false));
    }
    if (audience === 'temp_and_unprovisioned') {
      return eligiblePool.filter(
        (u) =>
          (u.credentialStatus === 'temp_password' || u.credentialStatus === 'unprovisioned') &&
          u.status !== 'suspended'
      );
    }
    return eligiblePool.filter(
      (u) => u.credentialStatus === 'temp_password' && u.status !== 'suspended'
    );
  }, [audience, eligiblePool, selectedIds]);

  const sendableCandidates = useMemo(() => {
    return matchedCandidates.filter((u) => {
      if (!u.phoneE164) return false;
      if (u.status === 'suspended' || u.credentialStatus === 'locked') return false;
      if (u.hasCredentials && u.mustChangePassword && u.temporaryPassword) return true;
      if (!u.hasCredentials) return autoProvisionMissing;
      return resetActivePasswords;
    });
  }, [matchedCandidates, autoProvisionMissing, resetActivePasswords]);

  const filteredDirectoryForPicker = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return eligiblePool
      .filter((u) => u.status !== 'suspended')
      .filter((u) => {
        if (!q) return true;
        return (
          u.fullName.toLowerCase().includes(q) ||
          (u.phoneE164 || '').toLowerCase().includes(q) ||
          (u.email || '').toLowerCase().includes(q) ||
          (u.memberCode || '').toLowerCase().includes(q) ||
          (u.homeCellGroup || '').toLowerCase().includes(q)
        );
      });
  }, [eligiblePool, memberSearch]);

  const sampleRecipient = sendableCandidates[0] || matchedCandidates[0] || eligiblePool[0];
  const samplePreview = useMemo(() => {
    const churchName = systemSettings.churchName?.trim() || 'Ekklesphere Church';
    const fullName = sampleRecipient?.fullName || 'Ama Boateng';
    const firstName = fullName.split(/\s+/)[0] || 'Ama';
    const username =
      sampleRecipient?.username ||
      sampleRecipient?.phoneE164 ||
      sampleRecipient?.email ||
      '+233240000000';
    const password =
      sampleRecipient?.temporaryPassword || 'Ekklesphere@2026';

    return renderTemplatePreview(messageTemplate, {
      firstName,
      fullName,
      churchName,
      username,
      password,
      appUrl: appUrl.trim() || getDefaultAppUrl(),
    });
  }, [sampleRecipient, messageTemplate, systemSettings.churchName, appUrl]);

  const smsSegments = Math.max(1, Math.ceil((samplePreview.length || 1) / 160));
  const estimatedCredits = sendableCandidates.length * smsSegments;
  const arkeselCreditsRemaining = arkeselOverview?.balance?.smsCredits ?? null;
  const effectiveSenderId =
    systemSettings.smsSenderId || communicationStatus.defaultSmsSenderId || 'EKKLESPHERE';

  if (!isOpen) return null;

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const insertPlaceholder = (token: string) => {
    setMessageTemplate((prev) => `${prev.trimEnd()} ${token}`.trim());
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSending) return;
    setErrorMsg(null);
    setDispatchResult(null);

    if (!communicationStatus.arkeselConfigured) {
      setErrorMsg(
        'Arkesel SMS API key is not configured yet. Ask the platform creator to configure the platform Arkesel key or open System Settings → Gateways to save your church key first.'
      );
      return;
    }

    if (sendableCandidates.length === 0) {
      setErrorMsg(
        'No sendable recipients match your current selection (ensure recipients have valid phone numbers and active temporary passwords or auto-provisioning enabled).'
      );
      return;
    }

    setIsSending(true);
    try {
      const headers = new Headers(getAuthHeaders());
      const latestStoredToken =
        typeof window !== 'undefined' ? localStorage.getItem('ekklesphere_token')?.trim() : null;
      if (latestStoredToken) {
        headers.set('Authorization', `Bearer ${latestStoredToken}`);
      }
      const authHeader = headers.get('Authorization') || '';
      const usedToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
      if (!usedToken) {
        setErrorMsg('Your session is missing or expired. Please sign in again before sending pilot SMS.');
        return;
      }

      const payload: Record<string, unknown> = {
        audience,
        autoProvisionMissing,
        resetActivePasswords,
        messageTemplate: messageTemplate.trim(),
        appUrl: appUrl.trim(),
      };
      if (audience === 'selected') {
        payload.userIds = selectedIds;
      }

      const res = await fetch('/api/users/pilot-sms', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        const errData = await res.json().catch(() => ({}));
        const isTimeout =
          errData?.error === 'session_timed_out' || errData?.code === 'SESSION_TIMEOUT';
        setErrorMsg(
          errData?.message ||
            'Your session expired. Please sign in again before sending pilot SMS.'
        );
        handleUnauthorizedSession(401, isTimeout ? 'timeout' : 'unauthorized', usedToken);
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok && !data?.deliveries) {
        setErrorMsg(data?.message || 'Failed to send pilot credential SMS.');
        return;
      }

      setDispatchResult(data as PilotDispatchResult);
      if (data.sentCount > 0) {
        showToast(data.message || `Sent pilot SMS to ${data.sentCount} member(s).`);
        await refreshArkeselOverview?.();
        await onCompleted?.();
      } else {
        setErrorMsg(data?.message || 'No SMS messages were sent.');
      }
    } catch {
      setErrorMsg('Network error sending pilot SMS messages.');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <form
        onSubmit={handleDispatch}
        className="bg-white dark:bg-[#1D1D3D] rounded-2xl sm:rounded-3xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl border border-[#E9EBF5] dark:border-[#2D2D55] max-h-[92dvh] overflow-y-auto space-y-4"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-[#1D1B3A] dark:text-[#F2F2FA] flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-[#6D5CF2]" />
              <span>Send App Pilot Login SMS</span>
            </h3>
            <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
              Text each pilot member their personal sign-in identifier (phone/username) and working temporary password via Arkesel.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pilot SMS modal"
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Arkesel Gateway Status & Credits Strip */}
        <div className="p-3 rounded-2xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-[10px] ${
                communicationStatus.arkeselConfigured
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              {communicationStatus.arkeselConfigured ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : (
                <AlertCircle className="w-3 h-3" />
              )}
              <span>
                {communicationStatus.arkeselConfigured ? 'Arkesel API Ready' : 'Arkesel Key Needed'}
              </span>
            </span>
            <span className="text-[#666A86] dark:text-[#A9ACC8]">
              Sender: <strong className="text-[#1D1B3A] dark:text-[#F2F2FA]">{effectiveSenderId}</strong>
            </span>
            <span className="text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
              Credits left:{' '}
              <strong className="text-[#1D1B3A] dark:text-[#F2F2FA]">
                {arkeselCreditsRemaining != null ? arkeselCreditsRemaining.toLocaleString() : '—'}
              </strong>{' '}
              · Est. cost: <strong>~{estimatedCredits}</strong>
            </span>
          </div>
          <div className="flex items-center gap-2">
            {refreshArkeselOverview && (
              <button
                type="button"
                onClick={() => refreshArkeselOverview()}
                className="text-[#6D5CF2] dark:text-[#9D90FF] font-semibold hover:underline inline-flex items-center gap-1 cursor-pointer text-[11px]"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Sync</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onClose();
                requestOpenSettings('gateways');
              }}
              className="text-[#6D5CF2] dark:text-[#9D90FF] font-semibold hover:underline inline-flex items-center gap-1 cursor-pointer text-[11px]"
            >
              <Settings className="w-3 h-3" />
              <span>Gateways</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {dispatchResult && (
          <div
            className={`p-3.5 rounded-2xl border text-xs space-y-2 ${
              dispatchResult.sentCount > 0
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-900 dark:text-emerald-200'
                : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/50 text-amber-900 dark:text-amber-200'
            }`}
          >
            <div className="font-bold flex items-center justify-between gap-2">
              <span>{dispatchResult.message}</span>
              <span className="tabular-nums text-[11px]">
                {dispatchResult.creditsUsed} credits used
              </span>
            </div>
            <div className="flex flex-wrap gap-3 text-[11px] opacity-90 tabular-nums">
              <span>Sent: <strong>{dispatchResult.sentCount}</strong></span>
              <span>Failed: <strong>{dispatchResult.failedCount}</strong></span>
              {dispatchResult.autoProvisionedCount > 0 && (
                <span>Auto-provisioned: <strong>{dispatchResult.autoProvisionedCount}</strong></span>
              )}
              {dispatchResult.skippedNoPhone > 0 && (
                <span>No phone: <strong>{dispatchResult.skippedNoPhone}</strong></span>
              )}
              {dispatchResult.skippedActivePassword > 0 && (
                <span>Already changed password: <strong>{dispatchResult.skippedActivePassword}</strong></span>
              )}
            </div>
          </div>
        )}

        {/* Audience Selection */}
        <div className="space-y-2 text-xs">
          <label className="block font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
            1. Pilot Recipients ({sendableCandidates.length} ready to receive SMS)
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setAudience('all_temp_password')}
              className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                audience === 'all_temp_password'
                  ? 'bg-[#EFEDFF] dark:bg-[#25234A] border-[#6D5CF2] text-[#1D1B3A] dark:text-white'
                  : 'bg-[#F6F7FC] dark:bg-[#14142E] border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]'
              }`}
            >
              <div className="font-bold flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[#6D5CF2]" />
                <span>Temp Passwords</span>
              </div>
              <div className="text-[11px] mt-0.5 tabular-nums">
                {counts.tempWithPhone} with existing temp password &amp; phone
              </div>
            </button>

            <button
              type="button"
              onClick={() => setAudience('temp_and_unprovisioned')}
              className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                audience === 'temp_and_unprovisioned'
                  ? 'bg-[#EFEDFF] dark:bg-[#25234A] border-[#6D5CF2] text-[#1D1B3A] dark:text-white'
                  : 'bg-[#F6F7FC] dark:bg-[#14142E] border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]'
              }`}
            >
              <div className="font-bold flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#6D5CF2]" />
                <span>All Onboarding</span>
              </div>
              <div className="text-[11px] mt-0.5 tabular-nums">
                {counts.tempWithPhone + counts.unprovisionedWithPhone} temp + unprovisioned
              </div>
            </button>

            <button
              type="button"
              onClick={() => setAudience('selected')}
              className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                audience === 'selected'
                  ? 'bg-[#EFEDFF] dark:bg-[#25234A] border-[#6D5CF2] text-[#1D1B3A] dark:text-white'
                  : 'bg-[#F6F7FC] dark:bg-[#14142E] border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]'
              }`}
            >
              <div className="font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#6D5CF2]" />
                <span>Pick Pilot Group</span>
              </div>
              <div className="text-[11px] mt-0.5 tabular-nums">
                {selectedIds.length} manually selected ({counts.withPhone} have phone)
              </div>
            </button>
          </div>

          {audience === 'selected' && (
            <div className="border border-[#E9EBF5] dark:border-[#2D2D55] rounded-2xl p-3 bg-[#F6F7FC] dark:bg-[#14142E] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#666A86]" />
                  <input
                    type="text"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Filter pilot testers by name, phone, cell..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-xs text-[#1D1B3A] dark:text-white outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedIds(
                        filteredDirectoryForPicker
                          .filter((u) => Boolean(u.phoneE164))
                          .slice(0, 100)
                          .map((u) => u.id)
                      )
                    }
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[11px] font-bold text-[#6D5CF2] cursor-pointer"
                  >
                    Select Visible
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[11px] font-semibold text-[#666A86] dark:text-[#A9ACC8] cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="max-h-40 overflow-y-auto divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                {filteredDirectoryForPicker.slice(0, 120).map((u) => {
                  const checked =
                    selectedIds.includes(u.id) ||
                    Boolean(u.memberId && selectedIds.includes(u.memberId));
                  return (
                    <label
                      key={u.id}
                      className={`flex items-center justify-between gap-2 py-1.5 px-1 text-[11px] cursor-pointer ${
                        !u.phoneE164 ? 'opacity-50' : ''
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!u.phoneE164}
                          onChange={() => toggleSelectId(u.id)}
                          className="rounded text-[#6D5CF2] focus:ring-[#6D5CF2]"
                        />
                        <span className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                          {u.fullName}
                        </span>
                        <span className="font-mono text-[#666A86] dark:text-[#A9ACC8] shrink-0">
                          {u.phoneE164 || 'No phone'}
                        </span>
                      </span>
                      <span className="text-[10px] font-bold shrink-0 text-[#6D5CF2] dark:text-[#9D90FF]">
                        {u.credentialStatus === 'temp_password'
                          ? 'Temp Ready'
                          : u.credentialStatus === 'unprovisioned'
                          ? 'Auto-Issue'
                          : 'Active Login'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Provisioning safety toggles */}
          <div className="space-y-1.5 pt-1 text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
            {(audience === 'temp_and_unprovisioned' || audience === 'selected') && (
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoProvisionMissing}
                  onChange={(e) => setAutoProvisionMissing(e.target.checked)}
                  className="rounded text-[#6D5CF2] focus:ring-[#6D5CF2]"
                />
                <span>
                  Auto-issue unique temporary login passwords for unprovisioned members who have a phone number
                </span>
              </label>
            )}
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={resetActivePasswords}
                onChange={(e) => setResetActivePasswords(e.target.checked)}
                className="rounded text-[#6D5CF2] focus:ring-[#6D5CF2]"
              />
              <span>
                Also issue fresh temporary passwords for members who already changed to a personal password (unchecked keeps their current password)
              </span>
            </label>
          </div>
        </div>

        {/* App URL & Message Template */}
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-bold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
              2. Pilot App Sign-In Link
            </label>
            <input
              type="url"
              value={appUrl}
              onChange={(e) => setAppUrl(e.target.value)}
              placeholder="https://ekklesphere.vercel.app"
              className="w-full px-3 py-2 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-white outline-none focus:ring-2 focus:ring-[#6D5CF2]"
              required
            />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                3. Personalized SMS Template
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {[
                  { label: '+ First Name', token: '{{firstName}}' },
                  { label: '+ Username', token: '{{username}}' },
                  { label: '+ Password', token: '{{password}}' },
                  { label: '+ Church', token: '{{churchName}}' },
                  { label: '+ App URL', token: '{{appUrl}}' },
                ].map((chip) => (
                  <button
                    key={chip.token}
                    type="button"
                    onClick={() => insertPlaceholder(chip.token)}
                    className="px-2 py-0.5 rounded-md bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#5B4BE0] dark:text-[#B3AAFF] font-bold text-[10px] hover:opacity-85 cursor-pointer"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              rows={3}
              value={messageTemplate}
              onChange={(e) => setMessageTemplate(e.target.value)}
              maxLength={480}
              className="w-full p-2.5 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-white outline-none focus:ring-2 focus:ring-[#6D5CF2]"
              required
            />
          </div>

          {/* Live SMS Preview */}
          <div className="p-3 rounded-2xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] space-y-1">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[#666A86] dark:text-[#A9ACC8]">
              <span>Live Sample Preview ({sampleRecipient?.fullName || 'Sample Member'})</span>
              <span className="tabular-nums">
                {samplePreview.length} chars · {smsSegments} SMS segment{smsSegments === 1 ? '' : 's'} / member
              </span>
            </div>
            <p className="text-xs text-[#1D1B3A] dark:text-[#F2F2FA] leading-relaxed whitespace-pre-wrap">
              {samplePreview}
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isSending}
            className="flex-1 py-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-bold text-[#666A86] dark:text-[#A9ACC8] cursor-pointer disabled:opacity-60"
          >
            {dispatchResult?.sentCount ? 'Done' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={isSending || sendableCandidates.length === 0}
            className="flex-1 py-2.5 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            <span>
              {isSending
                ? 'Sending via Arkesel...'
                : `Send Pilot SMS (${sendableCandidates.length})`}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
};
