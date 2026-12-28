import type {
  BillingCycle,
  ConsolePlan,
  LicenseOverrides,
  TenantFeatures,
} from '../types/ekklesphere';

export const DEFAULT_TRIAL_DAYS = 14;
export const DEFAULT_GRACE_DAYS = 7;

export type FeatureFlagKey = keyof TenantFeatures;

export interface FeatureEntitlementDefinition {
  key: FeatureFlagKey;
  label: string;
  shortLabel: string;
  description: string;
  category: 'Attendance & Hardware' | 'Communications & Giving' | 'Governance & Scale';
}

export const FEATURE_ENTITLEMENT_DEFS: FeatureEntitlementDefinition[] = [
  {
    key: 'bleRadar',
    label: 'BLE Entrance Radar',
    shortLabel: 'BLE Radar',
    description: 'Bluetooth beacon proximity check-in detection at sanctuary doors.',
    category: 'Attendance & Hardware',
  },
  {
    key: 'biometrics',
    label: 'Biometric Check-in',
    shortLabel: 'Biometrics',
    description: 'Passkey and device biometric verification for secure member sign-ins.',
    category: 'Attendance & Hardware',
  },
  {
    key: 'smsGateway',
    label: 'SMS Pastoral Gateway',
    shortLabel: 'SMS Gateway',
    description: 'Automated SMS follow-ups, absence alerts, and broadcast messaging.',
    category: 'Communications & Giving',
  },
  {
    key: 'mobileGivingMoMo',
    label: 'Mobile Money Giving',
    shortLabel: 'MoMo Giving',
    description: 'MTN, Telecel, and mobile wallet tithes, offerings, and receipts.',
    category: 'Communications & Giving',
  },
  {
    key: 'multiCampus',
    label: 'Multi-Campus Sync',
    shortLabel: 'Multi-Campus',
    description: 'Coordinate multiple branches, satellites, and unified leadership views.',
    category: 'Governance & Scale',
  },
  {
    key: 'customDomain',
    label: 'Custom Branded Domain',
    shortLabel: 'Custom Domain',
    description: 'Serve member portals and QR connect cards under the church domain.',
    category: 'Governance & Scale',
  },
  {
    key: 'gdprPrivacyVault',
    label: 'Privacy & Consent Vault',
    shortLabel: 'Privacy Vault',
    description: 'Act 843 / GDPR consent tracking, retention policies, and data exports.',
    category: 'Governance & Scale',
  },
  {
    key: 'exportAuditLogs',
    label: 'Exportable Audit Trail',
    shortLabel: 'Audit Export',
    description: 'Downloadable immutable administrative and governance audit logs.',
    category: 'Governance & Scale',
  },
];

export function slugifyOrganisationName(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 64);
}

export function deriveCampusCode(nameOrSlug: string): string {
  const words = nameOrSlug
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s-]/g, '')
    .split(/[\s-]+/)
    .filter(Boolean);
  if (words.length === 0) return 'CAMPUS';
  if (words.length === 1) return words[0].slice(0, 7);
  const acronym = words.map((w) => w[0]).join('').slice(0, 4);
  const suffix = words[0].slice(0, 3);
  return (acronym.length >= 3 ? acronym : `${acronym}${suffix}`).slice(0, 7);
}

export function toIsoDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDaysToIsoDate(baseIsoDate: string, days: number): string {
  const clean = baseIsoDate.includes('T') ? baseIsoDate : `${baseIsoDate}T00:00:00.000Z`;
  const ms = new Date(clean).getTime();
  if (!Number.isFinite(ms)) {
    return toIsoDateOnly(new Date(Date.now() + days * 86400000));
  }
  return toIsoDateOnly(new Date(ms + days * 86400000));
}

export function computeGraceEndsDate(expiresDate: string, graceDays: number = DEFAULT_GRACE_DAYS): string {
  return addDaysToIsoDate(expiresDate, Math.max(0, Math.round(graceDays)));
}

export function getDaysUntilIsoDate(isoDate?: string | null): number | null {
  if (!isoDate) return null;
  const target = new Date(isoDate.includes('T') ? isoDate : `${isoDate}T23:59:59.999Z`).getTime();
  if (!Number.isFinite(target)) return null;
  return Math.ceil((target - Date.now()) / 86400000);
}

export function computeDefaultDurationDays(
  status: 'trial' | 'active' | 'grace_period',
  billingCycle: BillingCycle,
  trialDays: number = DEFAULT_TRIAL_DAYS
): number {
  if (status === 'trial') return Math.max(1, Math.min(365, Math.round(trialDays)));
  if (status === 'grace_period') return DEFAULT_GRACE_DAYS;
  if (billingCycle === 'monthly') return 30;
  if (billingCycle === 'lifetime') return 36500;
  return 365;
}

export function computeEffectiveLimits(
  plan: Pick<ConsolePlan, 'seatsLimit' | 'sitesLimit' | 'monthlyCheckinsLimit'>,
  overrides?: LicenseOverrides
): { seatsLimit: number; sitesLimit: number; monthlyCheckinsLimit: number } {
  return {
    seatsLimit: overrides?.seatsLimit ?? plan.seatsLimit,
    sitesLimit: overrides?.sitesLimit ?? plan.sitesLimit,
    monthlyCheckinsLimit: overrides?.monthlyCheckinsLimit ?? plan.monthlyCheckinsLimit,
  };
}

export function computeEffectiveFeatures(
  planFlags: TenantFeatures,
  overrides?: LicenseOverrides
): TenantFeatures {
  return {
    ...planFlags,
    ...(overrides?.features || {}),
  };
}

export function estimateAnnualContractUSD(
  plan: Pick<ConsolePlan, 'monthlyCostUSD' | 'annualCostUSD'>,
  billingCycle: BillingCycle,
  status: 'trial' | 'active' | 'grace_period' | string,
  customAnnualCostUSD?: number | null
): number {
  if (status === 'trial') return 0;
  if (typeof customAnnualCostUSD === 'number' && Number.isFinite(customAnnualCostUSD) && customAnnualCostUSD >= 0) {
    return Math.round(customAnnualCostUSD);
  }
  if (billingCycle === 'monthly') return plan.monthlyCostUSD * 12;
  return plan.annualCostUSD;
}

export function countOverrideChanges(overrides?: LicenseOverrides): number {
  if (!overrides) return 0;
  let count = 0;
  if (typeof overrides.seatsLimit === 'number') count += 1;
  if (typeof overrides.sitesLimit === 'number') count += 1;
  if (typeof overrides.monthlyCheckinsLimit === 'number') count += 1;
  if (overrides.features) {
    count += Object.values(overrides.features).filter((v) => typeof v === 'boolean').length;
  }
  return count;
}

export function cleanEmptyOverrides(overrides?: LicenseOverrides): LicenseOverrides {
  if (!overrides) return {};
  const next: LicenseOverrides = {};
  if (typeof overrides.seatsLimit === 'number' && overrides.seatsLimit > 0) {
    next.seatsLimit = Math.round(overrides.seatsLimit);
  }
  if (typeof overrides.sitesLimit === 'number' && overrides.sitesLimit > 0) {
    next.sitesLimit = Math.round(overrides.sitesLimit);
  }
  if (typeof overrides.monthlyCheckinsLimit === 'number' && overrides.monthlyCheckinsLimit > 0) {
    next.monthlyCheckinsLimit = Math.round(overrides.monthlyCheckinsLimit);
  }
  if (overrides.features) {
    const cleanFeatures: Partial<TenantFeatures> = {};
    for (const def of FEATURE_ENTITLEMENT_DEFS) {
      if (typeof overrides.features[def.key] === 'boolean') {
        cleanFeatures[def.key] = overrides.features[def.key];
      }
    }
    if (Object.keys(cleanFeatures).length > 0) {
      next.features = cleanFeatures;
    }
  }
  return next;
}

export function generateProvisionPassword(length: number = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*';
  const all = upper + lower + digits + symbols;

  const getRandomInt = (max: number): number => {
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
      const arr = new Uint32Array(1);
      globalThis.crypto.getRandomValues(arr);
      return arr[0] % max;
    }
    return Math.floor(Math.random() * max);
  };

  const chars = [
    upper[getRandomInt(upper.length)],
    lower[getRandomInt(lower.length)],
    digits[getRandomInt(digits.length)],
    symbols[getRandomInt(symbols.length)],
  ];
  for (let i = chars.length; i < Math.max(10, length); i++) {
    chars.push(all[getRandomInt(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = getRandomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function evaluatePasswordStrength(password: string): {
  score: number;
  label: 'Weak' | 'Fair' | 'Good' | 'Strong';
} {
  if (!password) return { score: 0, label: 'Weak' };
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1;
  if (score <= 1) return { score, label: 'Weak' };
  if (score === 2) return { score, label: 'Fair' };
  if (score === 3) return { score, label: 'Good' };
  return { score, label: 'Strong' };
}

export function formatLicenseExpirySummary(expiresDate?: string | null, graceEndsDate?: string | null, status?: string): string {
  if (status === 'revoked') return 'Revoked · fail-closed';
  if (status === 'suspended') return 'Suspended · fail-closed';
  if (!expiresDate) return 'No expiration';
  const days = getDaysUntilIsoDate(expiresDate);
  if (days === null) return expiresDate;
  if (days > 3650) return 'Lifetime';
  if (days > 0) return `${days}d left`;
  const graceDays = getDaysUntilIsoDate(graceEndsDate);
  if (graceDays !== null && graceDays >= 0) {
    return graceDays === 0 ? 'Grace ends today' : `Grace · ${graceDays}d left`;
  }
  return `Expired ${Math.abs(days)}d ago`;
}
