import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  KeyRound,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  BillingCycle,
  ConsolePlan,
  LicenseOverrides,
  LicenseTier,
  SystemLicense,
  TenantChurch,
  TenantFeatures,
} from '../../types/ekklesphere';
import {
  DEFAULT_GRACE_DAYS,
  DEFAULT_TRIAL_DAYS,
  FEATURE_ENTITLEMENT_DEFS,
  addDaysToIsoDate,
  cleanEmptyOverrides,
  computeDefaultDurationDays,
  computeEffectiveLimits,
  computeGraceEndsDate,
  countOverrideChanges,
  estimateAnnualContractUSD,
  formatLicenseExpirySummary,
  toIsoDateOnly,
  type FeatureFlagKey,
} from '../../shared/licensing';

interface IssueLicenseModalProps {
  isOpen: boolean;
  initialOrganizationId?: string;
  organisations: TenantChurch[];
  plans: ConsolePlan[];
  getConsoleHeaders: () => Promise<Record<string, string>>;
  onClose: () => void;
  onIssued: (license: SystemLicense) => void;
}

export const IssueLicenseModal: React.FC<IssueLicenseModalProps> = ({
  isOpen,
  initialOrganizationId = '',
  organisations,
  plans,
  getConsoleHeaders,
  onClose,
  onIssued,
}) => {
  const [organizationId, setOrganizationId] = useState(initialOrganizationId);
  const [tier, setTier] = useState<LicenseTier>('grace_starter');
  const [status, setStatus] = useState<'active' | 'trial' | 'grace_period'>('active');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('annual');
  const [durationDays, setDurationDays] = useState(365);
  const [useCustomDate, setUseCustomDate] = useState(false);
  const [expiresDate, setExpiresDate] = useState(() => addDaysToIsoDate(toIsoDateOnly(new Date()), 365));
  const [gracePeriodDays, setGracePeriodDays] = useState(DEFAULT_GRACE_DAYS);
  const [customAnnualCostUSD, setCustomAnnualCostUSD] = useState('');
  const [overrideSeats, setOverrideSeats] = useState('');
  const [overrideSites, setOverrideSites] = useState('');
  const [overrideCheckins, setOverrideCheckins] = useState('');
  const [featureOverrides, setFeatureOverrides] = useState<Partial<TenantFeatures>>({});
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const selectedOrg = useMemo(
    () => organisations.find((o) => o.id === organizationId) || null,
    [organisations, organizationId]
  );

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === tier) || plans[0],
    [plans, tier]
  );

  const overrides: LicenseOverrides = useMemo(() => {
    const seatsNum = overrideSeats.trim() ? Number(overrideSeats) : undefined;
    const sitesNum = overrideSites.trim() ? Number(overrideSites) : undefined;
    const checkinsNum = overrideCheckins.trim() ? Number(overrideCheckins) : undefined;
    return cleanEmptyOverrides({
      seatsLimit: seatsNum && seatsNum > 0 ? seatsNum : undefined,
      sitesLimit: sitesNum && sitesNum > 0 ? sitesNum : undefined,
      monthlyCheckinsLimit: checkinsNum && checkinsNum > 0 ? checkinsNum : undefined,
      features: featureOverrides,
    });
  }, [overrideSeats, overrideSites, overrideCheckins, featureOverrides]);

  const overrideCount = useMemo(() => countOverrideChanges(overrides), [overrides]);

  const preview = useMemo(() => {
    const today = toIsoDateOnly(new Date());
    const exp = useCustomDate && expiresDate ? expiresDate : addDaysToIsoDate(today, Math.max(1, durationDays));
    const grace = computeGraceEndsDate(exp, gracePeriodDays);
    const arr = selectedPlan
      ? estimateAnnualContractUSD(
          selectedPlan,
          billingCycle,
          status,
          customAnnualCostUSD.trim() !== '' ? Number(customAnnualCostUSD) : null
        )
      : 0;
    const limits = selectedPlan
      ? computeEffectiveLimits(selectedPlan, overrides)
      : { seatsLimit: 0, sitesLimit: 0, monthlyCheckinsLimit: 0 };
    return { issued: today, expires: exp, grace, arr, limits };
  }, [useCustomDate, expiresDate, durationDays, gracePeriodDays, selectedPlan, billingCycle, status, customAnnualCostUSD, overrides]);

  useEffect(() => {
    if (!isOpen) return;
    setOrganizationId(initialOrganizationId || '');
    setTier('grace_starter');
    setStatus('active');
    setBillingCycle('annual');
    setDurationDays(365);
    setUseCustomDate(false);
    setExpiresDate(addDaysToIsoDate(toIsoDateOnly(new Date()), 365));
    setGracePeriodDays(DEFAULT_GRACE_DAYS);
    setCustomAnnualCostUSD('');
    setOverrideSeats('');
    setOverrideSites('');
    setOverrideCheckins('');
    setFeatureOverrides({});
    setNotes('');
    setError('');
    setIsSubmitting(false);
  }, [isOpen, initialOrganizationId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) return null;

  const toggleFeature = (key: FeatureFlagKey) => {
    if (!selectedPlan) return;
    const planDefault = Boolean(selectedPlan.featureFlags[key]);
    const current = typeof featureOverrides[key] === 'boolean' ? Boolean(featureOverrides[key]) : planDefault;
    const next = !current;
    setFeatureOverrides((prev) => {
      const updated = { ...prev };
      if (next === planDefault) delete updated[key];
      else updated[key] = next;
      return updated;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organizationId) {
      setError('Select an organisation to license.');
      return;
    }
    setError('');
    setIsSubmitting(true);
    try {
      const headers = await getConsoleHeaders();
      const res = await fetch('/api/console/licenses/issue', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          organizationId,
          tier,
          billingCycle,
          status,
          durationDays: useCustomDate ? undefined : Math.max(1, Number(durationDays) || 365),
          expiresDate: useCustomDate ? expiresDate : undefined,
          gracePeriodDays: Math.max(0, Number(gracePeriodDays) || 0),
          customAnnualCostUSD:
            status !== 'trial' && customAnnualCostUSD.trim() !== ''
              ? Math.max(0, Number(customAnnualCostUSD))
              : undefined,
          overrides: overrideCount > 0 ? overrides : undefined,
          notes: notes.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.license) {
        setError(data?.message || 'Failed to issue license.');
        return;
      }
      onIssued(data.license);
      onClose();
    } catch {
      setError('Network error while issuing license.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="issue-license-title"
    >
      <div className="max-w-2xl w-full max-h-[92dvh] flex flex-col bg-white dark:bg-[#14142E] rounded-2xl shadow-2xl border border-slate-200 dark:border-[#25254A] overflow-hidden text-slate-900 dark:text-slate-100">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-[#25254A] flex items-center justify-between gap-3 shrink-0">
          <div>
            <h3 id="issue-license-title" className="text-base font-bold tracking-tight flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#6D5CF2]" />
              Issue New License
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Generate a signed license key with custom term, grace window, quota overrides, and entitlements.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close issue license modal"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-5 text-xs">
          {error && (
            <div className="px-3.5 py-2.5 rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 font-medium">
              {error}
            </div>
          )}

          {/* Organisation Picker */}
          <div className="space-y-1.5">
            <label className="font-semibold text-slate-700 dark:text-slate-300 block">Target Organisation *</label>
            <select
              required
              value={organizationId}
              onChange={(e) => setOrganizationId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-medium"
            >
              <option value="">Select organisation...</option>
              {organisations.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name} ({org.city}) — {org.licenseKey === 'UNLICENSED' ? 'Unlicensed' : `${org.licenseTier} · ${org.licenseStatus || org.status}`}
                </option>
              ))}
            </select>
            {selectedOrg && selectedOrg.licenseKey && selectedOrg.licenseKey !== 'UNLICENSED' && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                Issuing a new license supersedes current key <span className="font-mono font-semibold">{selectedOrg.licenseKey}</span>.
              </p>
            )}
          </div>

          {/* Tier Selection */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {plans.map((p) => {
              const active = tier === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setTier(p.id);
                    setFeatureOverrides({});
                  }}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer space-y-1 ${
                    active
                      ? 'border-[#6D5CF2] bg-[#6D5CF2]/[0.06] dark:bg-[#6D5CF2]/15'
                      : 'border-slate-200 dark:border-[#25254A] hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 font-bold text-slate-900 dark:text-white">
                    <span>{p.name}</span>
                    {active && <CheckCircle2 className="w-3.5 h-3.5 text-[#6D5CF2] shrink-0" />}
                  </div>
                  <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                    ${p.annualCostUSD}/yr · {p.seatsLimit.toLocaleString()} seats · {p.sitesLimit} sites
                  </div>
                </button>
              );
            })}
          </div>

          {/* Status, Cycle, Term, Grace */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => {
                  const next = e.target.value as 'active' | 'trial' | 'grace_period';
                  setStatus(next);
                  setDurationDays(computeDefaultDurationDays(next, billingCycle, DEFAULT_TRIAL_DAYS));
                }}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
              >
                <option value="active">Active</option>
                <option value="trial">Trial</option>
                <option value="grace_period">Grace Period</option>
              </select>
            </div>
            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Billing Cycle</label>
              <select
                value={billingCycle}
                onChange={(e) => {
                  const next = e.target.value as BillingCycle;
                  setBillingCycle(next);
                  setDurationDays(computeDefaultDurationDays(status, next, DEFAULT_TRIAL_DAYS));
                }}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
              >
                <option value="annual">Annual (365d)</option>
                <option value="monthly">Monthly (30d)</option>
                <option value="lifetime">Lifetime</option>
              </select>
            </div>
            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                {useCustomDate ? 'Expiry Date' : 'Duration (Days)'}
              </label>
              {useCustomDate ? (
                <input
                  type="date"
                  value={expiresDate}
                  onChange={(e) => setExpiresDate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                />
              ) : (
                <input
                  type="number"
                  min={1}
                  max={36500}
                  value={durationDays}
                  onChange={(e) => setDurationDays(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                />
              )}
            </div>
            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Grace (Days)</label>
              <input
                type="number"
                min={0}
                max={90}
                value={gracePeriodDays}
                onChange={(e) => setGracePeriodDays(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-mono tabular-nums">
              Issued {preview.issued} · Expires {preview.expires} · Grace ends {preview.grace} · ARR ${preview.arr.toLocaleString()}
            </span>
            <button
              type="button"
              onClick={() => setUseCustomDate((v) => !v)}
              className="text-[#6D5CF2] hover:underline font-semibold cursor-pointer"
            >
              {useCustomDate ? 'Use duration (days)' : 'Pick exact date'}
            </button>
          </div>

          {/* Overrides */}
          {selectedPlan && (
            <div className="pt-4 border-t border-slate-200 dark:border-[#25254A] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#6D5CF2]" />
                  Custom Quotas & Entitlements
                  {overrideCount > 0 && <span className="font-mono text-[11px] text-[#6D5CF2]">· {overrideCount} override{overrideCount === 1 ? '' : 's'}</span>}
                </span>
                {overrideCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setOverrideSeats('');
                      setOverrideSites('');
                      setOverrideCheckins('');
                      setFeatureOverrides({});
                    }}
                    className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset defaults
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold mb-1 text-slate-600 dark:text-slate-400">Seats</label>
                  <input
                    type="number"
                    min={1}
                    value={overrideSeats}
                    onChange={(e) => setOverrideSeats(e.target.value)}
                    placeholder={String(selectedPlan.seatsLimit)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-600 dark:text-slate-400">Sites</label>
                  <input
                    type="number"
                    min={1}
                    value={overrideSites}
                    onChange={(e) => setOverrideSites(e.target.value)}
                    placeholder={String(selectedPlan.sitesLimit)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-600 dark:text-slate-400">Check-ins/mo</label>
                  <input
                    type="number"
                    min={1}
                    value={overrideCheckins}
                    onChange={(e) => setOverrideCheckins(e.target.value)}
                    placeholder={String(selectedPlan.monthlyCheckinsLimit)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-600 dark:text-slate-400">Custom ARR ($)</label>
                  <input
                    type="number"
                    min={0}
                    disabled={status === 'trial'}
                    value={status === 'trial' ? '' : customAnnualCostUSD}
                    onChange={(e) => setCustomAnnualCostUSD(e.target.value)}
                    placeholder={status === 'trial' ? '0' : String(preview.arr)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {FEATURE_ENTITLEMENT_DEFS.map((def) => {
                  const planDefault = Boolean(selectedPlan.featureFlags[def.key]);
                  const overridden = typeof featureOverrides[def.key] === 'boolean';
                  const on = overridden ? Boolean(featureOverrides[def.key]) : planDefault;
                  return (
                    <button
                      key={def.key}
                      type="button"
                      onClick={() => toggleFeature(def.key)}
                      className={`px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        on
                          ? 'border-emerald-500/40 bg-emerald-500/[0.06] text-emerald-800 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-[#25254A] text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <div className="font-semibold text-[11px] truncate">{def.shortLabel}</div>
                      <div className="font-mono text-[10px] opacity-80">
                        {on ? 'ON' : 'OFF'}{overridden ? ' · custom' : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Internal Reference / Notes</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Issued per signed annual ministry agreement"
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
            />
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-[#25254A] flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg text-xs font-semibold hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg bg-[#6D5CF2] hover:bg-[#5b4be0] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              {isSubmitting ? 'Issuing...' : 'Issue License Key'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// LICENSE LIFECYCLE & OVERRIDES WORKBENCH MODAL
// ============================================================================

type ActionTab = 'renew' | 'tier' | 'overrides' | 'status';

interface LicenseActionModalProps {
  isOpen: boolean;
  license: SystemLicense | null;
  plans: ConsolePlan[];
  initialTab?: ActionTab;
  getConsoleHeaders: () => Promise<Record<string, string>>;
  onClose: () => void;
  onUpdated: (license: SystemLicense, actionLabel: string) => void;
}

export const LicenseActionModal: React.FC<LicenseActionModalProps> = ({
  isOpen,
  license,
  plans,
  initialTab = 'renew',
  getConsoleHeaders,
  onClose,
  onUpdated,
}) => {
  const [tab, setTab] = useState<ActionTab>(initialTab);
  const [durationMonths, setDurationMonths] = useState(12);
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('annual');
  const [useExactDate, setUseExactDate] = useState(false);
  const [expiresDate, setExpiresDate] = useState('');
  const [gracePeriodDays, setGracePeriodDays] = useState(DEFAULT_GRACE_DAYS);
  const [targetTier, setTargetTier] = useState<LicenseTier>('ministry_pro');
  const [statusAction, setStatusAction] = useState<'start_trial' | 'reactivate' | 'suspend' | 'revoke'>('reactivate');
  const [overrideSeats, setOverrideSeats] = useState('');
  const [overrideSites, setOverrideSites] = useState('');
  const [overrideCheckins, setOverrideCheckins] = useState('');
  const [customAnnualCostUSD, setCustomAnnualCostUSD] = useState('');
  const [featureOverrides, setFeatureOverrides] = useState<Partial<TenantFeatures>>({});
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const currentPlan = useMemo(
    () => (license ? plans.find((p) => p.id === license.tier) || plans[0] : plans[0]),
    [plans, license]
  );

  const selectedTargetPlan = useMemo(
    () => plans.find((p) => p.id === targetTier) || plans[0],
    [plans, targetTier]
  );

  const renewalPreviewDate = useMemo(() => {
    if (!license) return '';
    if (useExactDate && expiresDate) return expiresDate;
    const baseMs = Math.max(
      Date.now(),
      new Date(license.expiresDate.includes('T') ? license.expiresDate : `${license.expiresDate}T00:00:00.000Z`).getTime()
    );
    return toIsoDateOnly(new Date(baseMs + Math.max(1, durationMonths) * 30 * 86400000));
  }, [license, useExactDate, expiresDate, durationMonths]);

  const tierOrder: Record<LicenseTier, number> = {
    grace_starter: 1,
    ministry_pro: 2,
    cathedral_enterprise: 3,
  };

  useEffect(() => {
    if (!isOpen || !license) return;
    setTab(initialTab);
    setDurationMonths(12);
    setBillingCycle(license.billingCycle || 'annual');
    setUseExactDate(false);
    setExpiresDate(license.expiresDate || toIsoDateOnly(new Date()));
    const inferredGrace =
      license.graceEndsDate && license.expiresDate
        ? Math.max(
            0,
            Math.round(
              (new Date(`${license.graceEndsDate}T00:00:00.000Z`).getTime() -
                new Date(`${license.expiresDate}T00:00:00.000Z`).getTime()) /
                86400000
            )
          )
        : DEFAULT_GRACE_DAYS;
    setGracePeriodDays(Number.isFinite(inferredGrace) ? inferredGrace : DEFAULT_GRACE_DAYS);
    setTargetTier(license.tier === 'grace_starter' ? 'ministry_pro' : license.tier === 'ministry_pro' ? 'cathedral_enterprise' : 'ministry_pro');
    setStatusAction(license.status === 'suspended' || license.status === 'expired' ? 'reactivate' : 'suspend');
    setOverrideSeats(license.overrides?.seatsLimit ? String(license.overrides.seatsLimit) : '');
    setOverrideSites(license.overrides?.sitesLimit ? String(license.overrides.sitesLimit) : '');
    setOverrideCheckins(license.overrides?.monthlyCheckinsLimit ? String(license.overrides.monthlyCheckinsLimit) : '');
    setCustomAnnualCostUSD(license.status === 'trial' ? '' : String(license.annualCostUSD ?? ''));
    setFeatureOverrides({ ...(license.overrides?.features || {}) });
    setReason('');
    setNotes(license.notes || '');
    setError('');
    setIsSubmitting(false);
  }, [isOpen, license, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen || !license) return null;

  const isTierUpgrade = tierOrder[targetTier] >= tierOrder[license.tier];

  const toggleFeatureOverride = (key: FeatureFlagKey) => {
    if (!currentPlan) return;
    const planDefault = Boolean(currentPlan.featureFlags[key]);
    const current = typeof featureOverrides[key] === 'boolean' ? Boolean(featureOverrides[key]) : planDefault;
    const next = !current;
    setFeatureOverrides((prev) => {
      const updated = { ...prev };
      if (next === planDefault) delete updated[key];
      else updated[key] = next;
      return updated;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    let body: Record<string, unknown> = {
      reason: reason.trim() || undefined,
      notes: notes.trim() || undefined,
    };

    if (tab === 'renew') {
      body = {
        ...body,
        action: 'renew',
        billingCycle,
        gracePeriodDays: Math.max(0, Math.min(90, Number(gracePeriodDays) || 0)),
        ...(useExactDate && expiresDate ? { expiresDate } : { durationMonths: Math.max(1, Number(durationMonths) || 12) }),
        ...(customAnnualCostUSD.trim() !== '' ? { customAnnualCostUSD: Math.max(0, Number(customAnnualCostUSD)) } : {}),
        reason: reason.trim() || `Extended license (${useExactDate ? expiresDate : `+${durationMonths} months`})`,
      };
    } else if (tab === 'tier') {
      if (targetTier === license.tier) {
        setError('Select a different tier from the current plan.');
        return;
      }
      body = {
        ...body,
        action: isTierUpgrade ? 'upgrade' : 'downgrade',
        targetTier,
        billingCycle,
        reason: reason.trim() || `${isTierUpgrade ? 'Upgraded' : 'Downgraded'} tier to ${targetTier}`,
      };
    } else if (tab === 'overrides') {
      const cleaned = cleanEmptyOverrides({
        seatsLimit: overrideSeats.trim() ? Number(overrideSeats) : undefined,
        sitesLimit: overrideSites.trim() ? Number(overrideSites) : undefined,
        monthlyCheckinsLimit: overrideCheckins.trim() ? Number(overrideCheckins) : undefined,
        features: featureOverrides,
      });
      body = {
        ...body,
        action: 'set_overrides',
        overrides: cleaned,
        replaceOverrides: true,
        gracePeriodDays: Math.max(0, Math.min(90, Number(gracePeriodDays) || 0)),
        customAnnualCostUSD: customAnnualCostUSD.trim() !== '' ? Math.max(0, Number(customAnnualCostUSD)) : null,
        reason: reason.trim() || 'Updated custom quota & feature overrides',
      };
    } else {
      if ((statusAction === 'suspend' || statusAction === 'revoke') && reason.trim().length < 3) {
        setError('An audit reason of at least 3 characters is required when suspending or revoking a license.');
        return;
      }
      body = {
        ...body,
        action: statusAction,
        gracePeriodDays: Math.max(0, Math.min(90, Number(gracePeriodDays) || 0)),
        reason: reason.trim() || `Status updated: ${statusAction}`,
      };
    }

    setIsSubmitting(true);
    try {
      const headers = await getConsoleHeaders();
      const res = await fetch(`/api/console/licenses/${license.id}/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.license) {
        setError(data?.message || 'License update failed.');
        return;
      }
      onUpdated(data.license, String(body.action));
      onClose();
    } catch {
      setError('Network error while updating license.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="license-action-title"
    >
      <div className="max-w-2xl w-full max-h-[92dvh] flex flex-col bg-white dark:bg-[#14142E] rounded-2xl shadow-2xl border border-slate-200 dark:border-[#25254A] overflow-hidden text-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-[#25254A] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 id="license-action-title" className="text-base font-bold tracking-tight truncate">
              Manage License · {license.tenantName}
            </h3>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 break-all tabular-nums">
              {license.key} · {license.tier} · {license.status} · {formatLicenseExpirySummary(license.expiresDate, license.graceEndsDate, license.status)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close license management modal"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented Action Tabs */}
        <div className="px-5 sm:px-6 py-2.5 border-b border-slate-200 dark:border-[#25254A] bg-slate-50/70 dark:bg-white/[0.02] shrink-0 overflow-x-auto">
          <div className="flex items-center gap-1 min-w-[420px]">
            {(
              [
                { id: 'renew', label: 'Renew & Term', icon: Calendar },
                { id: 'tier', label: 'Change Tier', icon: ArrowRight },
                { id: 'overrides', label: 'Quotas & Features', icon: SlidersHorizontal },
                { id: 'status', label: 'Status & Hold', icon: ShieldAlert },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setError('');
                    setTab(item.id);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    tab === item.id
                      ? 'bg-[#6D5CF2] text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-4 text-xs">
          {error && (
            <div className="px-3.5 py-2.5 rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 font-medium">
              {error}
            </div>
          )}

          {tab === 'renew' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <span className="font-semibold text-slate-700 dark:text-slate-300 block">Quick Extension Presets</span>
                <div className="flex flex-wrap gap-2">
                  {[1, 3, 6, 12, 24].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setUseExactDate(false);
                        setDurationMonths(m);
                      }}
                      className={`px-3 py-1.5 rounded-lg border font-mono font-semibold text-xs cursor-pointer transition-colors ${
                        !useExactDate && durationMonths === m
                          ? 'border-[#6D5CF2] bg-[#6D5CF2]/10 text-[#6D5CF2]'
                          : 'border-slate-200 dark:border-[#25254A] text-slate-600 dark:text-slate-300 hover:border-slate-300'
                      }`}
                    >
                      +{m} mo
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setUseExactDate((v) => !v)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                      useExactDate
                        ? 'border-[#6D5CF2] bg-[#6D5CF2]/10 text-[#6D5CF2]'
                        : 'border-slate-200 dark:border-[#25254A] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Custom date
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {useExactDate ? (
                  <div>
                    <label className="font-semibold block mb-1 text-slate-700 dark:text-slate-300">New Expiry Date</label>
                    <input
                      type="date"
                      value={expiresDate}
                      onChange={(e) => setExpiresDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="font-semibold block mb-1 text-slate-700 dark:text-slate-300">Extension (Months)</label>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={durationMonths}
                      onChange={(e) => setDurationMonths(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                    />
                  </div>
                )}
                <div>
                  <label className="font-semibold block mb-1 text-slate-700 dark:text-slate-300">Billing Cycle</label>
                  <select
                    value={billingCycle}
                    onChange={(e) => setBillingCycle(e.target.value as BillingCycle)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
                  >
                    <option value="annual">Annual</option>
                    <option value="monthly">Monthly</option>
                    <option value="lifetime">Lifetime</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold block mb-1 text-slate-700 dark:text-slate-300">Grace Window (Days)</label>
                  <input
                    type="number"
                    min={0}
                    max={90}
                    value={gracePeriodDays}
                    onChange={(e) => setGracePeriodDays(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-[#25254A] font-mono text-[11px] tabular-nums space-y-1">
                <div>Current expiry: {license.expiresDate || '—'}</div>
                <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                  New expiry: {renewalPreviewDate} · Grace ends: {computeGraceEndsDate(renewalPreviewDate, gracePeriodDays)}
                </div>
              </div>
            </div>
          )}

          {tab === 'tier' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {plans.map((p) => {
                  const isCurrent = p.id === license.tier;
                  const isSelected = p.id === targetTier;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={isCurrent}
                      onClick={() => setTargetTier(p.id)}
                      className={`p-3 rounded-xl border text-left transition-colors space-y-1 ${
                        isCurrent
                          ? 'border-slate-200 dark:border-white/10 opacity-60 cursor-not-allowed'
                          : isSelected
                          ? 'border-[#6D5CF2] bg-[#6D5CF2]/[0.06] dark:bg-[#6D5CF2]/15 cursor-pointer'
                          : 'border-slate-200 dark:border-[#25254A] hover:border-slate-300 cursor-pointer'
                      }`}
                    >
                      <div className="font-bold text-slate-900 dark:text-white flex items-center justify-between gap-1">
                        <span>{p.name}</span>
                        {isCurrent && <span className="text-[10px] font-mono text-slate-400">current</span>}
                      </div>
                      <div className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                        ${p.annualCostUSD}/yr · {p.seatsLimit.toLocaleString()} seats · {p.sitesLimit} sites
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedTargetPlan && currentPlan && targetTier !== license.tier && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-[#25254A] space-y-2 font-mono text-[11px] tabular-nums">
                  <div className="font-sans font-semibold text-xs text-slate-900 dark:text-white">
                    {isTierUpgrade ? 'Upgrade' : 'Downgrade'} Impact Comparison
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-slate-600 dark:text-slate-300">
                    <div>Seats: {currentPlan.seatsLimit.toLocaleString()} → <strong className="text-slate-900 dark:text-white">{selectedTargetPlan.seatsLimit.toLocaleString()}</strong></div>
                    <div>Sites: {currentPlan.sitesLimit} → <strong className="text-slate-900 dark:text-white">{selectedTargetPlan.sitesLimit}</strong></div>
                    <div>ARR: ${currentPlan.annualCostUSD} → <strong className="text-slate-900 dark:text-white">${selectedTargetPlan.annualCostUSD}</strong></div>
                  </div>
                  {!isTierUpgrade && typeof license.seatsUsed === 'number' && license.seatsUsed > selectedTargetPlan.seatsLimit && (
                    <p className="font-sans text-amber-700 dark:text-amber-300 pt-1">
                      Warning: this organisation currently uses {license.seatsUsed.toLocaleString()} seats, above the target tier default of {selectedTargetPlan.seatsLimit.toLocaleString()}. Set a seat override if needed.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'overrides' && currentPlan && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600 dark:text-slate-400">
                  Leave blank to inherit <strong className="text-slate-900 dark:text-white">{currentPlan.name}</strong> plan defaults.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setOverrideSeats('');
                    setOverrideSites('');
                    setOverrideCheckins('');
                    setFeatureOverrides({});
                  }}
                  className="text-[11px] font-semibold text-[#6D5CF2] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Clear all overrides
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="font-semibold block mb-1 text-slate-700 dark:text-slate-300">Seats Override</label>
                  <input
                    type="number"
                    min={1}
                    value={overrideSeats}
                    onChange={(e) => setOverrideSeats(e.target.value)}
                    placeholder={String(currentPlan.seatsLimit)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1 text-slate-700 dark:text-slate-300">Sites Override</label>
                  <input
                    type="number"
                    min={1}
                    value={overrideSites}
                    onChange={(e) => setOverrideSites(e.target.value)}
                    placeholder={String(currentPlan.sitesLimit)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1 text-slate-700 dark:text-slate-300">Check-ins/mo</label>
                  <input
                    type="number"
                    min={1}
                    value={overrideCheckins}
                    onChange={(e) => setOverrideCheckins(e.target.value)}
                    placeholder={String(currentPlan.monthlyCheckinsLimit)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1 text-slate-700 dark:text-slate-300">Contract ARR ($)</label>
                  <input
                    type="number"
                    min={0}
                    value={customAnnualCostUSD}
                    onChange={(e) => setCustomAnnualCostUSD(e.target.value)}
                    placeholder={String(license.annualCostUSD)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {FEATURE_ENTITLEMENT_DEFS.map((def) => {
                  const planDefault = Boolean(currentPlan.featureFlags[def.key]);
                  const overridden = typeof featureOverrides[def.key] === 'boolean';
                  const on = overridden ? Boolean(featureOverrides[def.key]) : planDefault;
                  return (
                    <button
                      key={def.key}
                      type="button"
                      onClick={() => toggleFeatureOverride(def.key)}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        on
                          ? 'border-emerald-500/40 bg-emerald-500/[0.06]'
                          : 'border-slate-200 dark:border-[#25254A] opacity-80'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">{def.label}</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          {overridden ? 'Custom override' : `Plan default (${planDefault ? 'on' : 'off'})`}
                        </div>
                      </div>
                      <span className={`font-mono text-[11px] font-bold shrink-0 ${on ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`}>
                        {on ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'status' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(
                  [
                    { id: 'reactivate', label: 'Reactivate License', desc: 'Restores org access; extends expired keys by 30 days.' },
                    { id: 'start_trial', label: 'Reset 14-Day Trial', desc: 'Moves license to trial mode with a fresh 14-day window.' },
                    { id: 'suspend', label: 'Suspend Access', desc: 'Fail-closed hold on operational writes (audit reason required).' },
                    { id: 'revoke', label: 'Revoke License', desc: 'Permanent revocation; blocks self-service upgrades.' },
                  ] as const
                ).map((opt) => {
                  const destructive = opt.id === 'suspend' || opt.id === 'revoke';
                  const active = statusAction === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setStatusAction(opt.id)}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer space-y-1 ${
                        active
                          ? destructive
                            ? 'border-rose-500 bg-rose-500/10'
                            : 'border-[#6D5CF2] bg-[#6D5CF2]/10'
                          : 'border-slate-200 dark:border-[#25254A] hover:border-slate-300'
                      }`}
                    >
                      <div className={`font-bold ${destructive && active ? 'text-rose-700 dark:text-rose-300' : 'text-slate-900 dark:text-white'}`}>
                        {opt.label}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>

              {(statusAction === 'suspend' || statusAction === 'revoke') && (
                <div className="p-3 rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-start gap-2 text-[11px]">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {statusAction === 'revoke'
                      ? 'Revoking immediately locks operational writes and prevents the organisation from self-upgrading without Creator intervention.'
                      : 'Suspending pauses operational writes until the license is reactivated or renewed.'}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Shared Audit Reason & Notes */}
          <div className="pt-3 border-t border-slate-200 dark:border-[#25254A] grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1 text-slate-700 dark:text-slate-300">
                Audit Reason {tab === 'status' && (statusAction === 'suspend' || statusAction === 'revoke') ? '*' : '(optional)'}
              </label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Annual bank transfer confirmed"
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
              />
            </div>
            <div>
              <label className="font-semibold block mb-1 text-slate-700 dark:text-slate-300">Internal Contract Notes</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional license memo"
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-[#25254A] flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg text-xs font-semibold hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className={`px-4 py-2 rounded-lg text-white text-xs font-semibold cursor-pointer disabled:opacity-60 ${
                tab === 'status' && (statusAction === 'suspend' || statusAction === 'revoke')
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-[#6D5CF2] hover:bg-[#5b4be0]'
              }`}
            >
              {isSubmitting
                ? 'Saving...'
                : tab === 'renew'
                ? 'Apply Renewal'
                : tab === 'tier'
                ? isTierUpgrade
                  ? 'Upgrade Tier'
                  : 'Downgrade Tier'
                : tab === 'overrides'
                ? 'Save Overrides'
                : `Confirm ${statusAction.replace('_', ' ')}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
