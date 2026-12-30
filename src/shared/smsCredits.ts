// src/shared/smsCredits.ts
// Shared GSM-7 / UCS-2 SMS segment calculator, strict Ghana MSISDN validator,
// starter bundle definitions, and SMS credit reselling types.

export type SmsEncoding = 'GSM-7' | 'UCS-2';
export type SmsOrderStatus = 'pending' | 'reserved' | 'paid' | 'failed';
export type SmsMessageStatus = 'pending' | 'sent' | 'failed' | 'unknown';
export type SmsLedgerEntryType =
  | 'pool_topup'
  | 'order_reserve'
  | 'order_release'
  | 'purchase_credit'
  | 'manual_allocation'
  | 'manual_reversal'
  | 'send_debit'
  | 'send_refund'
  | 'unknown_resolve_refund'
  | 'broadcast_debit'
  | 'broadcast_refund';

export const DEFAULT_RESELLER_MOMO_NUMBER = '0551187045';
export const DEFAULT_RESELLER_MOMO_NETWORK = 'MTN MoMo';
export const DEFAULT_RESELLER_MOMO_ACCOUNT_NAME = 'Ekklesphere SMS Credits';

export interface SmsResellerPaymentSettings {
  momoNumber: string;
  momoNetwork: string;
  momoAccountName: string;
  instructions?: string;
  updatedAt?: string;
}

export interface SmsMomoPoolOrder {
  id: string;
  organizationId: string;
  organizationName?: string | null;
  requestedByUserId: string;
  requestedByName?: string | null;
  requestedByEmail?: string | null;
  bundleId: string;
  bundleCode: string;
  bundleName: string;
  credits: number;
  amountMinor: number;
  currency: string;
  reference: string;
  idempotencyKey: string;
  momoNumberSentTo: string;
  momoNetwork: string;
  momoSenderPhone?: string | null;
  momoReference: string;
  note?: string | null;
  status: 'pending' | 'paid' | 'failed';
  reviewNote?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SmsSegmentEstimate {
  encoding: SmsEncoding;
  units: number;
  singleLimit: number;
  multipartLimit: number;
  segments: number;
  creditsRequired: number;
}

export interface SmsBundle {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  description?: string | null;
  credits: number;
  priceMinor: number;
  currency: string;
  isActive: boolean;
  sortOrder: number;
}

export interface SmsWallet {
  organizationId: string;
  userId: string;
  purchasedCredits: number;
  manualCredits: number;
  balance: number;
  updatedAt: string;
}

export interface SmsOrder {
  id: string;
  organizationId: string;
  userId: string;
  bundleId: string;
  bundleCode: string;
  credits: number;
  amountMinor: number;
  currency: string;
  reference: string;
  idempotencyKey: string;
  provider: string;
  authorizationUrl?: string | null;
  status: SmsOrderStatus;
  providerStatus?: string | null;
  providerChannel?: string | null;
  reservedAt: string;
  paidAt?: string | null;
  failedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SmsManualAllocation {
  id: string;
  organizationId: string;
  userId: string;
  adminId: string;
  adminEmail?: string | null;
  credits: number;
  remainingCredits: number;
  reversedCredits: number;
  reason: string;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface SmsResoldMessage {
  id: string;
  organizationId: string;
  userId: string;
  recipient: string;
  senderId: string;
  message: string;
  encoding: SmsEncoding;
  segments: number;
  creditsCharged: number;
  manualCreditsUsed: number;
  purchasedCreditsUsed: number;
  debitSource?: 'wallet' | 'pool';
  status: SmsMessageStatus;
  arkeselMessageId?: string | null;
  sandbox: boolean;
  idempotencyKey: string;
  errorCode?: string | null;
  errorMessage?: string | null;
  resolvedBy?: string | null;
  resolvedNote?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SmsLedgerEntry {
  id: string;
  organizationId: string;
  entryType: SmsLedgerEntryType;
  actorId?: string | null;
  targetUserId?: string | null;
  poolAvailableDelta: number;
  poolReservedDelta: number;
  walletManualDelta: number;
  walletPurchasedDelta: number;
  poolAvailableAfter: number;
  poolReservedAfter: number;
  walletBalanceAfter?: number | null;
  referenceType: string;
  referenceId: string;
  reason?: string | null;
  idempotencyKey?: string | null;
  createdAt: string;
}

export interface SmsPoolSummary {
  organizationId: string;
  availableCredits: number;
  reservedCredits: number;
  lowPoolThreshold: number;
  isLowPool: boolean;
  dailyUserCap: number | null;
  defaultSenderId: string | null;
  updatedAt: string;
}

// Standard GSM 03.38 basic character set
const GSM7_BASIC = new Set<string>(
  [
    '@', '£', '$', '¥', 'è', 'é', 'ù', 'ì', 'ò', 'Ç', '\n', 'Ø', 'ø', '\r', 'Å', 'å',
    'Δ', '_', 'Φ', 'Γ', 'Λ', 'Ω', 'Π', 'Ψ', 'Σ', 'Θ', 'Ξ', 'Æ', 'æ', 'ß', 'É',
    ' ', '!', '"', '#', '¤', '%', '&', "'", '(', ')', '*', '+', ',', '-', '.', '/',
    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', ':', ';', '<', '=', '>', '?',
    '¡', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O',
    'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'Ä', 'Ö', 'Ñ', 'Ü', '§',
    '¿', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o',
    'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z', 'ä', 'ö', 'ñ', 'ü', 'à',
  ]
);

// GSM 03.38 extension table — each character consumes 2 septets
const GSM7_EXT = new Set<string>(['\f', '^', '{', '}', '\\', '[', '~', ']', '|', '€']);

/**
 * Calculates exact SMS encoding and segment count:
 * - GSM-7: 160 septets single, 153 septets per part (extension chars count as 2)
 * - Unicode / UCS-2: 70 UTF-16 code units single, 67 per part
 */
export function calculateSmsSegments(message: string): SmsSegmentEstimate {
  const text = String(message ?? '');
  if (text.length === 0) {
    return {
      encoding: 'GSM-7',
      units: 0,
      singleLimit: 160,
      multipartLimit: 153,
      segments: 0,
      creditsRequired: 0,
    };
  }

  let isGsm7 = true;
  let septets = 0;

  for (const ch of text) {
    if (GSM7_BASIC.has(ch)) {
      septets += 1;
    } else if (GSM7_EXT.has(ch)) {
      septets += 2;
    } else {
      isGsm7 = false;
      break;
    }
  }

  if (isGsm7) {
    const segments = septets <= 160 ? 1 : Math.ceil(septets / 153);
    return {
      encoding: 'GSM-7',
      units: septets,
      singleLimit: 160,
      multipartLimit: 153,
      segments,
      creditsRequired: segments,
    };
  }

  // JavaScript string length counts UTF-16 code units (exact match for UCS-2)
  const units = text.length;
  const segments = units <= 70 ? 1 : Math.ceil(units / 67);
  return {
    encoding: 'UCS-2',
    units,
    singleLimit: 70,
    multipartLimit: 67,
    segments,
    creditsRequired: segments,
  };
}

// Valid Ghana mobile operator prefixes (after country code 233)
const GHANA_MOBILE_PREFIXES = new Set([
  '20', '23', '24', '25', '26', '27', '28',
  '50', '53', '54', '55', '56', '57', '59',
]);

/**
 * Validates and normalizes exactly one Ghana mobile number to `233XXXXXXXXX`.
 * Returns `null` if invalid or not a Ghana mobile number.
 */
export function normalizeGhanaMobileNumber(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/[\s\-()]/g, '');
  if (!cleaned) return null;

  let digits: string;
  if (cleaned.startsWith('+')) {
    digits = cleaned.slice(1);
  } else if (cleaned.startsWith('00')) {
    digits = cleaned.slice(2);
  } else {
    digits = cleaned;
  }

  if (!/^\d+$/.test(digits)) return null;

  if (digits.startsWith('0') && digits.length === 10) {
    digits = `233${digits.slice(1)}`;
  }

  if (!digits.startsWith('233') || digits.length !== 12) return null;

  const prefix = digits.slice(3, 5);
  if (!GHANA_MOBILE_PREFIXES.has(prefix)) return null;

  return digits;
}

export function formatMoneyMinor(amountMinor: number, currency = 'GHS'): string {
  const safe = Number.isFinite(amountMinor) ? amountMinor / 100 : 0;
  return `${currency.toUpperCase()} ${safe.toLocaleString('en-GH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export const STARTER_SMS_BUNDLES: ReadonlyArray<{
  code: string;
  name: string;
  description: string;
  credits: number;
  priceMinor: number;
  currency: string;
  sortOrder: number;
}> = [
  {
    code: 'starter_100',
    name: 'Starter 100',
    description: 'Ideal for quick reminders and small outreach updates.',
    credits: 100,
    priceMinor: 1000,
    currency: 'GHS',
    sortOrder: 1,
  },
  {
    code: 'growth_500',
    name: 'Growth 500',
    description: 'Great value for weekly fellowship and follow-up texts.',
    credits: 500,
    priceMinor: 4500,
    currency: 'GHS',
    sortOrder: 2,
  },
  {
    code: 'pro_2000',
    name: 'Pro 2,000',
    description: 'Built for active ministries and high-volume campaigns.',
    credits: 2000,
    priceMinor: 16000,
    currency: 'GHS',
    sortOrder: 3,
  },
  {
    code: 'bulk_5000',
    name: 'Bulk 5,000',
    description: 'Best per-SMS rate for large multi-team messaging.',
    credits: 5000,
    priceMinor: 37500,
    currency: 'GHS',
    sortOrder: 4,
  },
];
