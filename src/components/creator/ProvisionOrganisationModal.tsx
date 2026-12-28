import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  CreditCard,
  KeyRound,
  MapPin,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  BillingCycle,
  ConsolePlan,
  LicenseOverrides,
  LicenseTier,
  OrganisationType,
  PaymentCurrency,
  PaymentMethod,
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
  computeEffectiveFeatures,
  computeEffectiveLimits,
  computeGraceEndsDate,
  countOverrideChanges,
  deriveCampusCode,
  estimateAnnualContractUSD,
  evaluatePasswordStrength,
  generateProvisionPassword,
  slugifyOrganisationName,
  toIsoDateOnly,
  type FeatureFlagKey,
} from '../../shared/licensing';

export interface ProvisionResultSummary {
  organisation: TenantChurch;
  license: SystemLicense | null;
  primarySite?: { id: string; name: string; address?: string; radius_m?: number } | null;
  adminCredential?: {
    email?: string | null;
    username?: string | null;
    phoneE164?: string | null;
    role?: string;
    mustChangePassword?: boolean;
  } | null;
  adminPasswordPlain?: string;
  payment?: {
    reference: string;
    amount: number;
    currency: string;
    method: string;
  } | null;
  warnings?: string[];
}

interface ProvisionOrganisationModalProps {
  isOpen: boolean;
  plans: ConsolePlan[];
  getConsoleHeaders: () => Promise<Record<string, string>>;
  onClose: () => void;
  onProvisioned: (result: ProvisionResultSummary) => void;
  onOpenOrgWorkspace?: (orgId: string) => void;
}

type WizardStep = 1 | 2 | 3 | 4;
type LicensingMode = 'trial' | 'active' | 'grace_period' | 'unlicensed';

const STEPS: Array<{ id: WizardStep; title: string; subtitle: string }> = [
  { id: 1, title: 'Identity & Site', subtitle: 'Profile, contacts, campus' },
  { id: 2, title: 'Licensing & Quotas', subtitle: 'Tier, dates, entitlements' },
  { id: 3, title: 'Initial Admin', subtitle: 'Optional login credentials' },
  { id: 4, title: 'Review & Deploy', subtitle: 'Confirm and provision' },
];

const COMMON_TIMEZONES = [
  'Africa/Accra',
  'Africa/Lagos',
  'Africa/Nairobi',
  'Africa/Johannesburg',
  'Europe/London',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'UTC',
];

export const ProvisionOrganisationModal: React.FC<ProvisionOrganisationModalProps> = ({
  isOpen,
  plans,
  getConsoleHeaders,
  onClose,
  onProvisioned,
  onOpenOrgWorkspace,
}) => {
  const [step, setStep] = useState<WizardStep>(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [result, setResult] = useState<ProvisionResultSummary | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Step 1: Identity & Location
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [orgType, setOrgType] = useState<OrganisationType>('church');
  const [campusCode, setCampusCode] = useState('');
  const [campusCodeEdited, setCampusCodeEdited] = useState(false);
  const [denomination, setDenomination] = useState('');
  const [seniorPastor, setSeniorPastor] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('+233 ');
  const [city, setCity] = useState('Kumasi');
  const [country, setCountry] = useState('Ghana');
  const [address, setAddress] = useState('');
  const [timezone, setTimezone] = useState('Africa/Accra');
  const [customDomain, setCustomDomain] = useState('');
  const [geofenceRadiusMeters, setGeofenceRadiusMeters] = useState(300);

  // Optional primary sanctuary / campus site
  const [createPrimarySite, setCreatePrimarySite] = useState(false);
  const [siteName, setSiteName] = useState('Main Sanctuary');
  const [siteAddress, setSiteAddress] = useState('');
  const [siteLat, setSiteLat] = useState('');
  const [siteLng, setSiteLng] = useState('');
  const [siteRadiusMeters, setSiteRadiusMeters] = useState(250);
  const [siteOuterRadiusMeters, setSiteOuterRadiusMeters] = useState(500);
  const [siteDwellMinutes, setSiteDwellMinutes] = useState(5);

  // Step 2: Licensing, Overrides & Optional Initial Payment
  const [initialPlan, setInitialPlan] = useState<LicenseTier>('grace_starter');
  const [licensingMode, setLicensingMode] = useState<LicensingMode>('trial');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('annual');
  const [trialDays, setTrialDays] = useState(DEFAULT_TRIAL_DAYS);
  const [durationDays, setDurationDays] = useState(365);
  const [useCustomExpiryDate, setUseCustomExpiryDate] = useState(false);
  const [customExpiresDate, setCustomExpiresDate] = useState(() => addDaysToIsoDate(toIsoDateOnly(new Date()), 365));
  const [gracePeriodDays, setGracePeriodDays] = useState(DEFAULT_GRACE_DAYS);
  const [customAnnualCostUSD, setCustomAnnualCostUSD] = useState('');
  const [licenseNotes, setLicenseNotes] = useState('');
  const [overrideSeats, setOverrideSeats] = useState('');
  const [overrideSites, setOverrideSites] = useState('');
  const [overrideCheckins, setOverrideCheckins] = useState('');
  const [featureOverrides, setFeatureOverrides] = useState<Partial<TenantFeatures>>({});
  const [recordInitialPayment, setRecordInitialPayment] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentCurrency, setPaymentCurrency] = useState<PaymentCurrency>('GHS');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('momo');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentPaidAt, setPaymentPaidAt] = useState(() => toIsoDateOnly(new Date()));
  const [paymentNotes, setPaymentNotes] = useState('');

  // Step 3: Optional Initial Admin Credentials
  const [createInitialAdmin, setCreateInitialAdmin] = useState(false);
  const [adminFullName, setAdminFullName] = useState('');
  const [adminRole, setAdminRole] = useState<'admin' | 'pastor'>('admin');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminUsername, setAdminUsername] = useState('');
  const [adminPhone, setAdminPhone] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');
  const [requirePasswordChange, setRequirePasswordChange] = useState(true);
  const [showAdminPassword, setShowAdminPassword] = useState(false);

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === initialPlan) || plans[0],
    [plans, initialPlan]
  );

  const rawOverrides: LicenseOverrides = useMemo(() => {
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

  const effectiveLimits = useMemo(
    () =>
      selectedPlan
        ? computeEffectiveLimits(selectedPlan, rawOverrides)
        : { seatsLimit: 0, sitesLimit: 0, monthlyCheckinsLimit: 0 },
    [selectedPlan, rawOverrides]
  );

  const effectiveFeatures = useMemo(
    () => (selectedPlan ? computeEffectiveFeatures(selectedPlan.featureFlags, rawOverrides) : null),
    [selectedPlan, rawOverrides]
  );

  const activeOverrideCount = useMemo(() => countOverrideChanges(rawOverrides), [rawOverrides]);

  const previewDates = useMemo(() => {
    if (licensingMode === 'unlicensed') {
      return { issuedDate: toIsoDateOnly(new Date()), expiresDate: null, graceEndsDate: null };
    }
    const today = toIsoDateOnly(new Date());
    const computedDuration =
      licensingMode === 'trial'
        ? Math.max(1, trialDays)
        : licensingMode === 'grace_period'
        ? Math.max(1, gracePeriodDays || DEFAULT_GRACE_DAYS)
        : Math.max(1, durationDays);
    const expiresDate =
      useCustomExpiryDate && customExpiresDate
        ? customExpiresDate
        : addDaysToIsoDate(today, computedDuration);
    const graceEndsDate = computeGraceEndsDate(expiresDate, gracePeriodDays);
    return { issuedDate: today, expiresDate, graceEndsDate };
  }, [licensingMode, trialDays, gracePeriodDays, durationDays, useCustomExpiryDate, customExpiresDate]);

  const estimatedAnnualUSD = useMemo(() => {
    if (!selectedPlan || licensingMode === 'unlicensed') return 0;
    const customNum = customAnnualCostUSD.trim() !== '' ? Number(customAnnualCostUSD) : null;
    return estimateAnnualContractUSD(selectedPlan, billingCycle, licensingMode, customNum);
  }, [selectedPlan, billingCycle, licensingMode, customAnnualCostUSD]);

  const passwordStrength = useMemo(() => evaluatePasswordStrength(adminPassword), [adminPassword]);

  // Reset form state each time modal opens fresh
  useEffect(() => {
    if (!isOpen) return;
    setStep(1);
    setSubmitError('');
    setResult(null);
    setCopiedField(null);
    setIsSubmitting(false);
    setName('');
    setSlug('');
    setSlugEdited(false);
    setOrgType('church');
    setCampusCode('');
    setCampusCodeEdited(false);
    setDenomination('');
    setSeniorPastor('');
    setContactName('');
    setContactEmail('');
    setContactPhone('+233 ');
    setCity('Kumasi');
    setCountry('Ghana');
    setAddress('');
    setTimezone('Africa/Accra');
    setCustomDomain('');
    setGeofenceRadiusMeters(300);
    setCreatePrimarySite(false);
    setSiteName('Main Sanctuary');
    setSiteAddress('');
    setSiteLat('');
    setSiteLng('');
    setSiteRadiusMeters(250);
    setSiteOuterRadiusMeters(500);
    setSiteDwellMinutes(5);
    setInitialPlan('grace_starter');
    setLicensingMode('trial');
    setBillingCycle('annual');
    setTrialDays(DEFAULT_TRIAL_DAYS);
    setDurationDays(365);
    setUseCustomExpiryDate(false);
    setCustomExpiresDate(addDaysToIsoDate(toIsoDateOnly(new Date()), 365));
    setGracePeriodDays(DEFAULT_GRACE_DAYS);
    setCustomAnnualCostUSD('');
    setLicenseNotes('');
    setOverrideSeats('');
    setOverrideSites('');
    setOverrideCheckins('');
    setFeatureOverrides({});
    setRecordInitialPayment(false);
    setPaymentAmount('');
    setPaymentCurrency('GHS');
    setPaymentMethod('momo');
    setPaymentReference('');
    setPaymentPaidAt(toIsoDateOnly(new Date()));
    setPaymentNotes('');
    setCreateInitialAdmin(false);
    setAdminFullName('');
    setAdminRole('admin');
    setAdminEmail('');
    setAdminUsername('');
    setAdminPhone('');
    setAdminPassword('');
    setAdminConfirmPassword('');
    setRequirePasswordChange(true);
    setShowAdminPassword(false);
  }, [isOpen]);

  // Escape key close handler
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) return null;

  const handleNameChange = (val: string) => {
    setName(val);
    if (!slugEdited) setSlug(slugifyOrganisationName(val));
    if (!campusCodeEdited) setCampusCode(val.trim() ? deriveCampusCode(val) : '');
    if (submitError) setSubmitError('');
  };

  const handleBillingCycleChange = (cycle: BillingCycle) => {
    setBillingCycle(cycle);
    if (licensingMode === 'active') {
      setDurationDays(computeDefaultDurationDays('active', cycle, trialDays));
    }
  };

  const toggleFeatureOverride = (key: FeatureFlagKey) => {
    if (!selectedPlan) return;
    const planDefault = Boolean(selectedPlan.featureFlags[key]);
    const currentEffective =
      typeof featureOverrides[key] === 'boolean' ? Boolean(featureOverrides[key]) : planDefault;
    const nextValue = !currentEffective;
    setFeatureOverrides((prev) => {
      const next = { ...prev };
      if (nextValue === planDefault) {
        delete next[key];
      } else {
        next[key] = nextValue;
      }
      return next;
    });
  };

  const resetAllOverrides = () => {
    setOverrideSeats('');
    setOverrideSites('');
    setOverrideCheckins('');
    setFeatureOverrides({});
  };

  const validateStep = (targetStep: WizardStep): string | null => {
    if (targetStep === 1) {
      if (name.trim().length < 2) return 'Organisation name must be at least 2 characters.';
      if (contactEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim())) {
        return 'Enter a valid contact email address or leave it blank.';
      }
      if (createPrimarySite && siteName.trim().length < 2) {
        return 'Enter a name for the primary campus / sanctuary site or disable site setup.';
      }
      if (createPrimarySite && siteLat.trim() && (Number.isNaN(Number(siteLat)) || Number(siteLat) < -90 || Number(siteLat) > 90)) {
        return 'Site latitude must be a number between -90 and 90.';
      }
      if (createPrimarySite && siteLng.trim() && (Number.isNaN(Number(siteLng)) || Number(siteLng) < -180 || Number(siteLng) > 180)) {
        return 'Site longitude must be a number between -180 and 180.';
      }
    }
    if (targetStep === 2) {
      if (licensingMode === 'active' && recordInitialPayment) {
        if (!paymentAmount.trim() || Number(paymentAmount) <= 0) {
          return 'Enter a positive initial payment amount.';
        }
        if (paymentReference.trim().length < 2) {
          return 'Enter a payment reference (e.g. MoMo transaction ID or bank slip).';
        }
      }
      if (licensingMode !== 'unlicensed' && useCustomExpiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(customExpiresDate)) {
        return 'Select a valid expiration date.';
      }
    }
    if (targetStep === 3 && createInitialAdmin) {
      if (adminFullName.trim().length < 2) return 'Enter the initial administrator full name.';
      if (!adminEmail.trim() && !adminPhone.trim()) {
        return 'Provide either an email address or phone number for the initial admin account.';
      }
      if (adminEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim())) {
        return 'Enter a valid administrator email address.';
      }
      if (adminPassword.length < 8) return 'Administrator password must be at least 8 characters.';
      if (adminPassword !== adminConfirmPassword) return 'Administrator passwords do not match.';
    }
    return null;
  };

  const handleNext = () => {
    const err = validateStep(step);
    if (err) {
      setSubmitError(err);
      return;
    }
    setSubmitError('');
    setStep((prev) => (prev < 4 ? ((prev + 1) as WizardStep) : prev));
  };

  const handleBack = () => {
    setSubmitError('');
    setStep((prev) => (prev > 1 ? ((prev - 1) as WizardStep) : prev));
  };

  const handleCopy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  const handleSubmit = async () => {
    const err1 = validateStep(1);
    if (err1) {
      setStep(1);
      setSubmitError(err1);
      return;
    }
    const err2 = validateStep(2);
    if (err2) {
      setStep(2);
      setSubmitError(err2);
      return;
    }
    const err3 = validateStep(3);
    if (err3) {
      setStep(3);
      setSubmitError(err3);
      return;
    }

    setSubmitError('');
    setIsSubmitting(true);

    try {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        slug: slug.trim() || undefined,
        orgType,
        campusCode: campusCode.trim().toUpperCase() || undefined,
        denomination: denomination.trim() || undefined,
        seniorPastor: seniorPastor.trim() || undefined,
        contactName: contactName.trim() || undefined,
        contactEmail: contactEmail.trim() || '',
        contactPhone: contactPhone.trim() || undefined,
        city: city.trim() || 'Accra',
        country: country.trim() || 'Ghana',
        address: address.trim() || undefined,
        timezone,
        customDomain: customDomain.trim() || undefined,
        geofenceRadiusMeters: Math.max(10, Math.min(5000, Number(geofenceRadiusMeters) || 300)),
        initialPlan,
        autoIssueTrial: licensingMode === 'trial',
        licensingMode,
        trialDays: Math.max(1, Number(trialDays) || DEFAULT_TRIAL_DAYS),
        gracePeriodDays: Math.max(0, Number(gracePeriodDays) || 0),
        billingCycle,
        durationDays: licensingMode !== 'unlicensed' && !useCustomExpiryDate ? Math.max(1, Number(durationDays) || 365) : undefined,
        expiresDate: licensingMode !== 'unlicensed' && useCustomExpiryDate ? customExpiresDate : undefined,
        customAnnualCostUSD:
          licensingMode !== 'unlicensed' && licensingMode !== 'trial' && customAnnualCostUSD.trim() !== ''
            ? Math.max(0, Number(customAnnualCostUSD))
            : undefined,
        licenseOverrides: activeOverrideCount > 0 ? rawOverrides : undefined,
        licenseNotes: licenseNotes.trim() || undefined,
      };

      if (createPrimarySite && siteName.trim()) {
        payload.primarySite = {
          name: siteName.trim(),
          address: siteAddress.trim() || address.trim() || undefined,
          lat: siteLat.trim() ? Number(siteLat) : undefined,
          lng: siteLng.trim() ? Number(siteLng) : undefined,
          radiusMeters: Math.max(10, Number(siteRadiusMeters) || 250),
          outerRadiusMeters: Math.max(Number(siteRadiusMeters) || 250, Number(siteOuterRadiusMeters) || 500),
          dwellMinutes: Math.max(1, Number(siteDwellMinutes) || 5),
        };
      }

      if (createInitialAdmin) {
        payload.initialAdmin = {
          fullName: adminFullName.trim(),
          email: adminEmail.trim() || '',
          username: adminUsername.trim() || '',
          phone: adminPhone.trim() || '',
          password: adminPassword,
          role: adminRole,
          requirePasswordChange,
        };
      }

      if (licensingMode === 'active' && recordInitialPayment) {
        payload.initialPayment = {
          amount: Number(paymentAmount),
          currency: paymentCurrency,
          method: paymentMethod,
          reference: paymentReference.trim(),
          paidAt: paymentPaidAt || undefined,
          notes: paymentNotes.trim() || undefined,
        };
      }

      const headers = await getConsoleHeaders();
      const res = await fetch('/api/console/organisations', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubmitError(data?.message || 'Failed to provision organisation.');
        return;
      }

      const summary: ProvisionResultSummary = {
        organisation: data.organisation,
        license: data.license || null,
        primarySite: data.primarySite || null,
        adminCredential: data.adminCredential || null,
        adminPasswordPlain: createInitialAdmin && data.adminCredential ? adminPassword : undefined,
        payment: data.payment || null,
        warnings: Array.isArray(data.warnings) ? data.warnings : [],
      };
      setResult(summary);
      onProvisioned(summary);
    } catch {
      setSubmitError('Network error while provisioning organisation. Please retry.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="provision-org-title"
    >
      <div className="max-w-3xl w-full max-h-[92dvh] flex flex-col bg-white dark:bg-[#14142E] rounded-2xl shadow-2xl border border-slate-200 dark:border-[#25254A] overflow-hidden text-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-[#25254A] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h3 id="provision-org-title" className="text-base sm:text-lg font-bold tracking-tight truncate">
              {result ? 'Organisation Provisioned' : 'Provision New Organisation'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {result
                ? `${result.organisation.name} · ${result.organisation.slug}`
                : 'Configure identity, licensing terms, quota overrides, and initial administrator access.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close provisioning wizard"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Stepper (hidden after success receipt) */}
        {!result && (
          <div className="px-5 sm:px-6 py-3 border-b border-slate-200 dark:border-[#25254A] bg-slate-50/70 dark:bg-white/[0.02] shrink-0 overflow-x-auto">
            <div className="flex items-center gap-2 min-w-[520px]">
              {STEPS.map((s, idx) => {
                const isActive = step === s.id;
                const isCompleted = step > s.id;
                return (
                  <React.Fragment key={s.id}>
                    <button
                      type="button"
                      onClick={() => {
                        if (s.id < step) {
                          setSubmitError('');
                          setStep(s.id);
                        } else if (s.id === step + 1) {
                          handleNext();
                        }
                      }}
                      className={`flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-left transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'bg-[#6D5CF2] text-white'
                          : isCompleted
                          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15'
                          : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-white/5'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-md text-[11px] font-mono font-bold flex items-center justify-center shrink-0 ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : isCompleted
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-200 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {isCompleted ? <Check className="w-3 h-3" /> : s.id}
                      </span>
                      <span className="text-xs font-semibold">{s.title}</span>
                    </button>
                    {idx < STEPS.length - 1 && (
                      <div className="flex-1 h-px bg-slate-200 dark:bg-white/10 min-w-[12px]" />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-5 text-xs">
          {submitError && (
            <div className="px-3.5 py-2.5 rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 font-medium">
              {submitError}
            </div>
          )}

          {/* SUCCESS RECEIPT */}
          {result ? (
            <div className="space-y-5">
              <div className="flex items-start gap-3 pb-4 border-b border-slate-200 dark:border-[#25254A]">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {result.organisation.name} is live on the platform.
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {result.license
                      ? `License ${result.license.status.replace('_', ' ')} · Expires ${result.license.expiresDate}${
                          result.license.graceEndsDate ? ` · Grace through ${result.license.graceEndsDate}` : ''
                        }`
                      : 'No license issued yet — operational writes remain fail-closed until a license is issued.'}
                  </p>
                </div>
              </div>

              {result.warnings && result.warnings.length > 0 && (
                <div className="px-3.5 py-2.5 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-200 space-y-1">
                  {result.warnings.map((w, i) => (
                    <p key={i}>{w}</p>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-[#25254A] space-y-2">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Organisation Record</div>
                  <div className="font-semibold text-sm text-slate-900 dark:text-white">{result.organisation.name}</div>
                  <div className="text-slate-600 dark:text-slate-300 font-mono text-[11px] space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span>Slug: {result.organisation.slug}</span>
                      <button
                        type="button"
                        onClick={() => handleCopy('slug', result.organisation.slug)}
                        className="text-[#6D5CF2] hover:underline font-sans font-semibold cursor-pointer inline-flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedField === 'slug' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <div>Campus Code: {result.organisation.campusCode}</div>
                    <div>
                      Location: {result.organisation.city}, {result.organisation.country}
                    </div>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 dark:border-[#25254A] space-y-2">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">License Credentials</div>
                  {result.license ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-xs break-all select-all text-slate-900 dark:text-white">
                          {result.license.key}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopy('key', result.license!.key)}
                          className="text-[#6D5CF2] hover:underline font-semibold cursor-pointer inline-flex items-center gap-1 shrink-0"
                        >
                          <Copy className="w-3 h-3" />
                          {copiedField === 'key' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      <div className="text-slate-600 dark:text-slate-300 text-[11px] font-mono tabular-nums">
                        {result.license.tier.replace(/_/g, ' ')} · {result.license.status} · {result.license.billingCycle}
                      </div>
                      <div className="text-slate-600 dark:text-slate-300 text-[11px] font-mono tabular-nums">
                        Seats: {result.license.seatsLimit.toLocaleString()} · Sites: {result.license.sitesLimit ?? 1} · ARR: ${result.license.annualCostUSD.toLocaleString()}
                      </div>
                    </div>
                  ) : (
                    <p className="text-amber-700 dark:text-amber-300 font-medium">
                      Unlicensed shell — issue a license before member onboarding.
                    </p>
                  )}
                </div>
              </div>

              {result.adminCredential && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-[#25254A] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Initial Administrator Credentials (shown once)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy(
                          'admin',
                          `Organisation: ${result.organisation.name}\nLogin: ${
                            result.adminCredential?.email || result.adminCredential?.phoneE164 || ''
                          }\nUsername: ${result.adminCredential?.username || ''}\nPassword: ${
                            result.adminPasswordPlain || ''
                          }\nLicense Key: ${result.license?.key || 'Unlicensed'}`
                        )
                      }
                      className="text-[#6D5CF2] hover:underline font-semibold cursor-pointer inline-flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedField === 'admin' ? 'Copied summary' : 'Copy login pack'}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[11px] text-slate-700 dark:text-slate-200">
                    <div>Role: {result.adminCredential.role || 'admin'}</div>
                    <div>Email: {result.adminCredential.email || '—'}</div>
                    <div>Phone: {result.adminCredential.phoneE164 || '—'}</div>
                    <div>Password: {result.adminPasswordPlain || '********'}</div>
                  </div>
                </div>
              )}

              {(result.payment || result.primarySite) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[11px]">
                  {result.payment && (
                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-[#25254A] space-y-1">
                      <div className="font-semibold text-slate-500 dark:text-slate-400">Initial Payment Recorded</div>
                      <div className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {result.payment.currency} {result.payment.amount.toLocaleString()} · {result.payment.method.toUpperCase()}
                      </div>
                      <div className="font-mono text-slate-600 dark:text-slate-300">Ref: {result.payment.reference}</div>
                    </div>
                  )}
                  {result.primarySite && (
                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-[#25254A] space-y-1">
                      <div className="font-semibold text-slate-500 dark:text-slate-400">Primary Campus Site</div>
                      <div className="font-semibold text-slate-900 dark:text-white">{result.primarySite.name}</div>
                      <div className="font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                        Geofence radius: {result.primarySite.radius_m || geofenceRadiusMeters}m
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : step === 1 ? (
            /* STEP 1: IDENTITY, CONTACTS & PRIMARY SITE */
            <div className="space-y-5">
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                  <Building2 className="w-4 h-4 text-[#6D5CF2]" />
                  <span>Organisation Identity</span>
                </div>

                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-white/5 w-fit">
                  {(
                    [
                      { id: 'church', label: 'Church / Assembly' },
                      { id: 'organisation', label: 'Ministry / Organisation' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setOrgType(opt.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        orgType === opt.id
                          ? 'bg-white dark:bg-[#23234A] text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                      Church / Organisation Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => handleNameChange(e.target.value)}
                      placeholder="e.g. Calvary Baptist Cathedral"
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                      Workspace Slug
                    </label>
                    <input
                      type="text"
                      value={slug}
                      onChange={(e) => {
                        setSlugEdited(true);
                        setSlug(slugifyOrganisationName(e.target.value));
                      }}
                      placeholder="calvary-baptist-cathedral"
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                        Campus Code
                      </label>
                      <input
                        type="text"
                        maxLength={12}
                        value={campusCode}
                        onChange={(e) => {
                          setCampusCodeEdited(true);
                          setCampusCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''));
                        }}
                        placeholder="CBC"
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                        Geofence (m)
                      </label>
                      <input
                        type="number"
                        min={10}
                        max={5000}
                        value={geofenceRadiusMeters}
                        onChange={(e) => setGeofenceRadiusMeters(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                      Senior Pastor / Head
                    </label>
                    <input
                      type="text"
                      value={seniorPastor}
                      onChange={(e) => setSeniorPastor(e.target.value)}
                      placeholder="Rev. Dr. Daniel Mensah"
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                      Denomination / Network
                    </label>
                    <input
                      type="text"
                      value={denomination}
                      onChange={(e) => setDenomination(e.target.value)}
                      placeholder="e.g. Baptist Convention, Independent"
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-[#25254A] space-y-3">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">Primary Contact & Location</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Contact Name</label>
                    <input
                      type="text"
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="Church Secretary"
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Contact Email</label>
                    <input
                      type="email"
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      placeholder="office@church.org"
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Contact Phone</label>
                    <input
                      type="tel"
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      placeholder="+233 24 000 0000"
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">City</label>
                    <input
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Country</label>
                    <input
                      type="text"
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Timezone</label>
                    <select
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    >
                      {COMMON_TIMEZONES.map((tz) => (
                        <option key={tz} value={tz}>{tz}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Street Address</label>
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="14 Liberation Road, Airport Residential"
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Custom Domain (Optional)</label>
                    <input
                      type="text"
                      value={customDomain}
                      onChange={(e) => setCustomDomain(e.target.value)}
                      placeholder="members.calvarycathedral.org"
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    />
                  </div>
                </div>
              </div>

              {/* Optional Primary Site Setup */}
              <div className="pt-4 border-t border-slate-200 dark:border-[#25254A] space-y-3">
                <label className="flex items-start justify-between gap-4 cursor-pointer">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                      <MapPin className="w-4 h-4 text-[#6D5CF2]" />
                      <span>Pre-configure Primary Sanctuary / Campus Site</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Creates the first geofence check-in site immediately during onboarding.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={createPrimarySite}
                    onChange={(e) => setCreatePrimarySite(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[#6D5CF2] cursor-pointer"
                  />
                </label>

                {createPrimarySite && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Site Name *</label>
                      <input
                        type="text"
                        value={siteName}
                        onChange={(e) => setSiteName(e.target.value)}
                        placeholder="Main Sanctuary"
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Site Address</label>
                      <input
                        type="text"
                        value={siteAddress}
                        onChange={(e) => setSiteAddress(e.target.value)}
                        placeholder={address || `${city}, ${country}`}
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Latitude</label>
                        <input
                          type="text"
                          value={siteLat}
                          onChange={(e) => setSiteLat(e.target.value)}
                          placeholder="6.6885"
                          className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Longitude</label>
                        <input
                          type="text"
                          value={siteLng}
                          onChange={(e) => setSiteLng(e.target.value)}
                          placeholder="-1.6244"
                          className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Inner (m)</label>
                        <input
                          type="number"
                          min={10}
                          max={5000}
                          value={siteRadiusMeters}
                          onChange={(e) => setSiteRadiusMeters(Number(e.target.value))}
                          className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Outer (m)</label>
                        <input
                          type="number"
                          min={10}
                          max={10000}
                          value={siteOuterRadiusMeters}
                          onChange={(e) => setSiteOuterRadiusMeters(Number(e.target.value))}
                          className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Dwell (min)</label>
                        <input
                          type="number"
                          min={1}
                          max={180}
                          value={siteDwellMinutes}
                          onChange={(e) => setSiteDwellMinutes(Number(e.target.value))}
                          className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : step === 2 ? (
            /* STEP 2: LICENSING, QUOTA OVERRIDES & FEATURE ENTITLEMENTS */
            <div className="space-y-5">
              {/* Plan Tier Selector */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-[#6D5CF2]" />
                    Select Subscription Tier
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Effective ARR: ${estimatedAnnualUSD.toLocaleString()}/yr
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {plans.map((p) => {
                    const active = initialPlan === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setInitialPlan(p.id);
                          setFeatureOverrides({});
                        }}
                        className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer space-y-2 ${
                          active
                            ? 'border-[#6D5CF2] bg-[#6D5CF2]/[0.06] dark:bg-[#6D5CF2]/15'
                            : 'border-slate-200 dark:border-[#25254A] hover:border-slate-300 dark:hover:border-white/25'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900 dark:text-white">{p.name}</span>
                          {active && <CheckCircle2 className="w-4 h-4 text-[#6D5CF2] shrink-0" />}
                        </div>
                        <div className="font-mono font-bold text-sm tabular-nums text-slate-900 dark:text-white">
                          ${billingCycle === 'monthly' ? p.monthlyCostUSD : p.annualCostUSD}
                          <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                            /{billingCycle === 'monthly' ? 'mo' : 'yr'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                          {p.seatsLimit.toLocaleString()} seats · {p.sitesLimit} sites · {(p.monthlyCheckinsLimit / 1000).toFixed(p.monthlyCheckinsLimit >= 1000 ? 0 : 1)}k/mo
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Licensing Mode & Terms */}
              <div className="pt-4 border-t border-slate-200 dark:border-[#25254A] space-y-3">
                <span className="font-semibold text-slate-900 dark:text-white block">Initial License Mode</span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'trial', label: 'Trial Access', desc: `${trialDays}-day evaluation` },
                      { id: 'active', label: 'Active Paid', desc: 'Full live contract' },
                      { id: 'grace_period', label: 'Grace Period', desc: 'Onboarding window' },
                      { id: 'unlicensed', label: 'Unlicensed Shell', desc: 'Fail-closed until issued' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        setLicensingMode(mode.id);
                        if (mode.id === 'active') {
                          setDurationDays(computeDefaultDurationDays('active', billingCycle, trialDays));
                        }
                      }}
                      className={`px-3 py-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        licensingMode === mode.id
                          ? 'border-[#6D5CF2] bg-[#6D5CF2]/[0.06] dark:bg-[#6D5CF2]/15 text-slate-900 dark:text-white'
                          : 'border-slate-200 dark:border-[#25254A] text-slate-600 dark:text-slate-400 hover:border-slate-300'
                      }`}
                    >
                      <div className="font-semibold text-xs">{mode.label}</div>
                      <div className="text-[10px] opacity-80 mt-0.5">{mode.desc}</div>
                    </button>
                  ))}
                </div>

                {licensingMode !== 'unlicensed' && (
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-1">
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Billing Cycle</label>
                      <select
                        value={billingCycle}
                        onChange={(e) => handleBillingCycleChange(e.target.value as BillingCycle)}
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
                      >
                        <option value="annual">Annual (365d)</option>
                        <option value="monthly">Monthly (30d)</option>
                        <option value="lifetime">Lifetime</option>
                      </select>
                    </div>

                    {licensingMode === 'trial' ? (
                      <div>
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Trial Days</label>
                        <input
                          type="number"
                          min={1}
                          max={365}
                          value={trialDays}
                          onChange={(e) => setTrialDays(Number(e.target.value))}
                          className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                          {useCustomExpiryDate ? 'Expiry Date' : 'Duration (Days)'}
                        </label>
                        {useCustomExpiryDate ? (
                          <input
                            type="date"
                            value={customExpiresDate}
                            onChange={(e) => setCustomExpiresDate(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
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
                    )}

                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Grace Window (Days)</label>
                      <input
                        type="number"
                        min={0}
                        max={90}
                        value={gracePeriodDays}
                        onChange={(e) => setGracePeriodDays(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                        Custom ARR (USD)
                      </label>
                      <input
                        type="number"
                        min={0}
                        disabled={licensingMode === 'trial'}
                        value={licensingMode === 'trial' ? '' : customAnnualCostUSD}
                        onChange={(e) => setCustomAnnualCostUSD(e.target.value)}
                        placeholder={licensingMode === 'trial' ? 'Trial ($0)' : `${estimatedAnnualUSD}`}
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums disabled:opacity-50"
                      />
                    </div>
                  </div>
                )}

                {licensingMode !== 'unlicensed' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                    <div className="font-mono tabular-nums">
                      Issued {previewDates.issuedDate} · Expires {previewDates.expiresDate} · Grace ends {previewDates.graceEndsDate}
                    </div>
                    {licensingMode !== 'trial' && (
                      <button
                        type="button"
                        onClick={() => setUseCustomExpiryDate((v) => !v)}
                        className="text-[#6D5CF2] hover:underline font-semibold cursor-pointer"
                      >
                        {useCustomExpiryDate ? 'Use duration (days)' : 'Pick exact expiry date'}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Quota Overrides */}
              {licensingMode !== 'unlicensed' && selectedPlan && (
                <div className="pt-4 border-t border-slate-200 dark:border-[#25254A] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <SlidersHorizontal className="w-4 h-4 text-[#6D5CF2]" />
                      Quota & Feature Overrides
                      {activeOverrideCount > 0 && (
                        <span className="font-mono text-[11px] text-[#6D5CF2]">
                          · {activeOverrideCount} custom
                        </span>
                      )}
                    </span>
                    {activeOverrideCount > 0 && (
                      <button
                        type="button"
                        onClick={resetAllOverrides}
                        className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset to plan defaults
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                        Seats Limit <span className="font-normal text-slate-400">(default {selectedPlan.seatsLimit.toLocaleString()})</span>
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={250000}
                        value={overrideSeats}
                        onChange={(e) => setOverrideSeats(e.target.value)}
                        placeholder={String(selectedPlan.seatsLimit)}
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                        Sites / Campuses <span className="font-normal text-slate-400">(default {selectedPlan.sitesLimit})</span>
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        value={overrideSites}
                        onChange={(e) => setOverrideSites(e.target.value)}
                        placeholder={String(selectedPlan.sitesLimit)}
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                        Check-ins / Month <span className="font-normal text-slate-400">(default {selectedPlan.monthlyCheckinsLimit.toLocaleString()})</span>
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={5000000}
                        value={overrideCheckins}
                        onChange={(e) => setOverrideCheckins(e.target.value)}
                        placeholder={String(selectedPlan.monthlyCheckinsLimit)}
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  {/* Feature Entitlements Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    {FEATURE_ENTITLEMENT_DEFS.map((def) => {
                      const planDefault = Boolean(selectedPlan.featureFlags[def.key]);
                      const isOverridden = typeof featureOverrides[def.key] === 'boolean';
                      const enabled = isOverridden ? Boolean(featureOverrides[def.key]) : planDefault;
                      return (
                        <button
                          key={def.key}
                          type="button"
                          onClick={() => toggleFeatureOverride(def.key)}
                          className={`flex items-start justify-between gap-3 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                            enabled
                              ? 'border-emerald-500/35 bg-emerald-500/[0.05]'
                              : 'border-slate-200 dark:border-[#25254A] opacity-75 hover:opacity-100'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                              <span className="truncate">{def.label}</span>
                              {isOverridden && (
                                <span className="text-[10px] font-mono text-[#6D5CF2] shrink-0">override</span>
                              )}
                            </div>
                            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                              {def.description}
                            </p>
                          </div>
                          <span
                            className={`text-[11px] font-mono font-bold shrink-0 mt-0.5 ${
                              enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                            }`}
                          >
                            {enabled ? 'ON' : 'OFF'}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                      License Reference / Contract Notes
                    </label>
                    <input
                      type="text"
                      value={licenseNotes}
                      onChange={(e) => setLicenseNotes(e.target.value)}
                      placeholder="e.g. Annual diocese agreement — 15% multi-campus discount"
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
                    />
                  </div>
                </div>
              )}

              {/* Optional Initial Payment (only when Active Paid license selected) */}
              {licensingMode === 'active' && (
                <div className="pt-4 border-t border-slate-200 dark:border-[#25254A] space-y-3">
                  <label className="flex items-start justify-between gap-4 cursor-pointer">
                    <div>
                      <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                        <CreditCard className="w-4 h-4 text-emerald-600" />
                        <span>Record Initial Payment Now</span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Logs the founding MoMo, bank transfer, or cash receipt directly into the billing ledger.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={recordInitialPayment}
                      onChange={(e) => setRecordInitialPayment(e.target.checked)}
                      className="mt-1 h-4 w-4 accent-[#6D5CF2] cursor-pointer"
                    />
                  </label>

                  {recordInitialPayment && (
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-1">
                      <div>
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Amount *</label>
                        <input
                          type="number"
                          min={1}
                          step="0.01"
                          value={paymentAmount}
                          onChange={(e) => setPaymentAmount(e.target.value)}
                          placeholder="1800"
                          className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Currency</label>
                        <select
                          value={paymentCurrency}
                          onChange={(e) => setPaymentCurrency(e.target.value as PaymentCurrency)}
                          className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
                        >
                          <option value="GHS">GHS</option>
                          <option value="USD">USD</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Channel</label>
                        <select
                          value={paymentMethod}
                          onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                          className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
                        >
                          <option value="momo">Mobile Money</option>
                          <option value="bank">Bank Transfer</option>
                          <option value="cash">Cash Receipt</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Date Paid</label>
                        <input
                          type="date"
                          value={paymentPaidAt}
                          onChange={(e) => setPaymentPaidAt(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Reference *</label>
                        <input
                          type="text"
                          value={paymentReference}
                          onChange={(e) => setPaymentReference(e.target.value)}
                          placeholder="e.g. MOMO-REF-99214"
                          className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Payment Notes</label>
                        <input
                          type="text"
                          value={paymentNotes}
                          onChange={(e) => setPaymentNotes(e.target.value)}
                          placeholder="Confirmed on merchant statement"
                          className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : step === 3 ? (
            /* STEP 3: OPTIONAL INITIAL ADMINISTRATOR CREDENTIALS */
            <div className="space-y-4">
              <label className="flex items-start justify-between gap-4 p-4 rounded-xl border border-slate-200 dark:border-[#25254A] cursor-pointer">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-white">
                    <UserPlus className="w-4 h-4 text-[#6D5CF2]" />
                    <span>Provision Initial Organisation Administrator</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Create the first Admin or Pastor login so the church can sign in immediately after provisioning. You can also do this later inside the Organisation Workspace.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={createInitialAdmin}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setCreateInitialAdmin(checked);
                    if (checked) {
                      if (!adminFullName && (seniorPastor || contactName)) {
                        setAdminFullName(seniorPastor || contactName);
                      }
                      if (!adminEmail && contactEmail) setAdminEmail(contactEmail);
                      if (!adminPhone && contactPhone.trim() !== '+233') setAdminPhone(contactPhone);
                    }
                  }}
                  className="mt-1 h-4 w-4 accent-[#6D5CF2] cursor-pointer shrink-0"
                />
              </label>

              {createInitialAdmin ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Full Name *</label>
                      <input
                        type="text"
                        value={adminFullName}
                        onChange={(e) => setAdminFullName(e.target.value)}
                        placeholder="Rev. Daniel Mensah"
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Role</label>
                      <select
                        value={adminRole}
                        onChange={(e) => setAdminRole(e.target.value as 'admin' | 'pastor')}
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
                      >
                        <option value="admin">Organisation Admin (Full Access)</option>
                        <option value="pastor">Pastor (Ministry & Care Access)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Email Address</label>
                      <input
                        type="email"
                        value={adminEmail}
                        onChange={(e) => setAdminEmail(e.target.value)}
                        placeholder="admin@church.org"
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Phone Number</label>
                      <input
                        type="tel"
                        value={adminPhone}
                        onChange={(e) => setAdminPhone(e.target.value)}
                        placeholder="+233 24 000 0000"
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Username (Optional)</label>
                      <input
                        type="text"
                        value={adminUsername}
                        onChange={(e) => setAdminUsername(e.target.value)}
                        placeholder="dmensah"
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-semibold text-slate-700 dark:text-slate-300">Temporary Password *</label>
                        <button
                          type="button"
                          onClick={() => {
                            const pw = generateProvisionPassword(14);
                            setAdminPassword(pw);
                            setAdminConfirmPassword(pw);
                            setShowAdminPassword(true);
                          }}
                          className="text-[11px] font-semibold text-[#6D5CF2] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Generate strong
                        </button>
                      </div>
                      <input
                        type={showAdminPassword ? 'text' : 'password'}
                        value={adminPassword}
                        onChange={(e) => setAdminPassword(e.target.value)}
                        placeholder="Minimum 8 characters"
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono"
                      />
                      {adminPassword && (
                        <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                          <span>Strength: <strong className={passwordStrength.score >= 3 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600'}>{passwordStrength.label}</strong></span>
                          <button
                            type="button"
                            onClick={() => setShowAdminPassword((v) => !v)}
                            className="hover:underline cursor-pointer"
                          >
                            {showAdminPassword ? 'Hide' : 'Show'}
                          </button>
                        </div>
                      )}
                    </div>
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Confirm Password *</label>
                      <input
                        type={showAdminPassword ? 'text' : 'password'}
                        value={adminConfirmPassword}
                        onChange={(e) => setAdminConfirmPassword(e.target.value)}
                        placeholder="Re-enter password"
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 font-mono"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 pt-1 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={requirePasswordChange}
                      onChange={(e) => setRequirePasswordChange(e.target.checked)}
                      className="h-4 w-4 accent-[#6D5CF2] cursor-pointer"
                    />
                    <span>Require password change on first sign-in (recommended)</span>
                  </label>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-[#25254A] text-slate-600 dark:text-slate-400">
                  Skipping initial admin provisioning. The organisation will still be created with its license policy, and you can issue admin credentials anytime from the Organisation Workspace.
                </div>
              )}
            </div>
          ) : (
            /* STEP 4: REVIEW & CONFIRM */
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-[#25254A] space-y-2">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Organisation Profile</div>
                  <div className="font-bold text-sm text-slate-900 dark:text-white">{name || '—'}</div>
                  <div className="space-y-1 text-slate-600 dark:text-slate-300 font-mono text-[11px]">
                    <div>Type: {orgType} · Code: {campusCode || deriveCampusCode(name)}</div>
                    <div>Slug: {slug || slugifyOrganisationName(name)}</div>
                    <div>Location: {city}, {country} · {timezone}</div>
                    <div>Lead: {seniorPastor || contactName || 'Administrator'}</div>
                    {contactEmail && <div>Email: {contactEmail}</div>}
                    {customDomain && <div>Domain: {customDomain}</div>}
                    <div>Geofence: {geofenceRadiusMeters}m{createPrimarySite ? ` · Site: ${siteName}` : ''}</div>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 dark:border-[#25254A] space-y-2">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">License & Billing Terms</div>
                  <div className="font-bold text-sm text-slate-900 dark:text-white">
                    {selectedPlan?.name} · {licensingMode.replace('_', ' ')}
                  </div>
                  {licensingMode === 'unlicensed' ? (
                    <p className="text-amber-700 dark:text-amber-300 text-[11px]">
                      No license will be issued. Operational writes fail closed until a license is attached.
                    </p>
                  ) : (
                    <div className="space-y-1 text-slate-600 dark:text-slate-300 font-mono text-[11px] tabular-nums">
                      <div>Cycle: {billingCycle} · ARR: ${estimatedAnnualUSD.toLocaleString()}/yr</div>
                      <div>Expires: {previewDates.expiresDate} · Grace ends: {previewDates.graceEndsDate}</div>
                      <div>
                        Limits: {effectiveLimits.seatsLimit.toLocaleString()} seats · {effectiveLimits.sitesLimit} sites · {effectiveLimits.monthlyCheckinsLimit.toLocaleString()}/mo
                      </div>
                      <div>Custom overrides: {activeOverrideCount > 0 ? `${activeOverrideCount} applied` : 'None (plan defaults)'}</div>
                      {recordInitialPayment && licensingMode === 'active' && (
                        <div className="text-emerald-700 dark:text-emerald-400 font-bold">
                          Initial payment: {paymentCurrency} {Number(paymentAmount || 0).toLocaleString()} ({paymentMethod.toUpperCase()} · {paymentReference})
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {licensingMode !== 'unlicensed' && effectiveFeatures && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-[#25254A] space-y-2">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Effective Feature Entitlements
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[11px]">
                    {FEATURE_ENTITLEMENT_DEFS.map((def) => {
                      const on = Boolean(effectiveFeatures[def.key]);
                      return (
                        <span
                          key={def.key}
                          className={
                            on
                              ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                              : 'text-slate-400 line-through'
                          }
                        >
                          {on ? '✓' : '×'} {def.shortLabel}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="p-4 rounded-xl border border-slate-200 dark:border-[#25254A] flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Initial Admin Account</div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {createInitialAdmin
                      ? `${adminFullName} (${adminRole}) · ${adminEmail || adminPhone}`
                      : 'Deferred — provision later from Organisation Workspace'}
                  </div>
                </div>
                <ShieldCheck className="w-4 h-4 text-[#6D5CF2] shrink-0" />
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                All actions are recorded in the platform audit log. Passwords are encrypted and never logged. Fail-closed access policy applies after license expiration and grace window.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 dark:border-[#25254A] bg-slate-50/70 dark:bg-white/[0.02] flex items-center justify-between gap-3 shrink-0">
          {result ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
              >
                Done
              </button>
              {onOpenOrgWorkspace && (
                <button
                  type="button"
                  onClick={() => {
                    const orgId = result.organisation.id;
                    onClose();
                    onOpenOrgWorkspace(orgId);
                  }}
                  className="px-4 py-2 rounded-lg bg-[#6D5CF2] hover:bg-[#5b4be0] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  Open Organisation Workspace
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={step === 1 ? onClose : handleBack}
                disabled={isSubmitting}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                {step > 1 && <ChevronLeft className="w-3.5 h-3.5" />}
                {step === 1 ? 'Cancel' : 'Back'}
              </button>

              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 hidden sm:inline">
                  Step {step} of 4
                </span>
                {step < 4 ? (
                  <button
                    type="button"
                    onClick={handleNext}
                    className="px-4 py-2 rounded-lg bg-[#6D5CF2] hover:bg-[#5b4be0] text-white text-xs font-semibold transition-colors inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <span>Continue</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleSubmit}
                    disabled={isSubmitting}
                    className="px-5 py-2 rounded-lg bg-[#6D5CF2] hover:bg-[#5b4be0] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {isSubmitting ? 'Provisioning...' : 'Provision Organisation'}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
