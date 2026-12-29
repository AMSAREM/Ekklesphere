import type { LicenseEvaluationResult, LicenseTier } from '../types/ekklesphere';

export const URGENT_TRIAL_DAYS = 3;

export type TrialBannerVariant = 'trial' | 'trial_urgent' | 'grace_period' | 'expired';

export interface TrialBannerState {
  variant: TrialBannerVariant;
  title: string;
  description: string;
  metaParts: string[];
  actionLabel: string;
  ariaRole: 'status' | 'alert';
  dismissible: boolean;
  dismissKey: string;
}

export function canViewTrialBanner(
  role?: string | null,
  isCreator?: boolean | null
): boolean {
  if (isCreator) return true;
  const normalized = String(role || '').toLowerCase();
  return (
    normalized === 'admin' ||
    normalized === 'pastor' ||
    normalized === 'finance' ||
    normalized === 'super_admin' ||
    normalized === 'creator'
  );
}

export function formatEditionName(tier: LicenseTier | null | undefined): string {
  if (!tier) return 'Standard Edition';
  return tier
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function getTrialBannerDismissKey(
  organizationId: string,
  variant: TrialBannerVariant
): string {
  const safeOrg = String(organizationId || 'default').trim() || 'default';
  return `ekklesphere_trial_banner_dismissed:${safeOrg}:${variant}`;
}

export function resolveTrialBannerState(
  evaluation: LicenseEvaluationResult | null | undefined,
  organizationId?: string
): TrialBannerState | null {
  if (!evaluation) return null;

  const orgId = String(organizationId || evaluation.organizationId || 'default');
  const edition = formatEditionName(evaluation.tier);
  const seatsMeta =
    typeof evaluation.seatsLimit === 'number' && evaluation.seatsLimit > 0
      ? `${evaluation.seatsUsed} / ${evaluation.seatsLimit} seats`
      : null;

  if (evaluation.status === 'expired') {
    const metaParts = [edition];
    if (evaluation.expiresDate) metaParts.push(`Ended ${evaluation.expiresDate}`);
    if (seatsMeta) metaParts.push(seatsMeta);

    return {
      variant: 'expired',
      title: 'Your trial or license has expired',
      description:
        'Upgrade your plan to restore full workspace access. All church records remain safely preserved.',
      metaParts,
      actionLabel: 'Upgrade Plan',
      ariaRole: 'alert',
      dismissible: false,
      dismissKey: getTrialBannerDismissKey(orgId, 'expired'),
    };
  }

  if (evaluation.status === 'grace_period' || evaluation.inGracePeriod) {
    const graceDays =
      typeof evaluation.graceDaysRemaining === 'number' &&
      Number.isFinite(evaluation.graceDaysRemaining)
        ? Math.max(0, Math.ceil(evaluation.graceDaysRemaining))
        : null;

    const title =
      graceDays === null
        ? 'Your workspace is in a grace period'
        : graceDays === 0
        ? 'Your grace period ends today'
        : graceDays === 1
        ? 'Grace period · 1 day remaining'
        : `Grace period · ${graceDays} days remaining`;

    const metaParts = [edition];
    if (evaluation.graceEndsDate) {
      metaParts.push(`Grace ends ${evaluation.graceEndsDate}`);
    } else if (evaluation.expiresDate) {
      metaParts.push(`Ended ${evaluation.expiresDate}`);
    }
    if (seatsMeta) metaParts.push(seatsMeta);

    return {
      variant: 'grace_period',
      title,
      description:
        'Renew or upgrade before the grace period closes to keep attendance, check-ins, and records uninterrupted.',
      metaParts,
      actionLabel: 'Renew or Upgrade',
      ariaRole: 'alert',
      dismissible: false,
      dismissKey: getTrialBannerDismissKey(orgId, 'grace_period'),
    };
  }

  if (evaluation.status === 'trial') {
    const days =
      typeof evaluation.daysRemaining === 'number' &&
      Number.isFinite(evaluation.daysRemaining)
        ? Math.max(0, Math.ceil(evaluation.daysRemaining))
        : null;
    const isUrgent = days !== null && days <= URGENT_TRIAL_DAYS;
    const variant: TrialBannerVariant = isUrgent ? 'trial_urgent' : 'trial';

    const title =
      days === null
        ? 'Free trial active'
        : days === 0
        ? 'Your free trial ends today'
        : days === 1
        ? 'Your free trial ends tomorrow'
        : isUrgent
        ? `Your free trial ends in ${days} days`
        : `Free trial · ${days} days remaining`;

    const metaParts = [edition];
    if (evaluation.expiresDate) metaParts.push(`Ends ${evaluation.expiresDate}`);
    if (seatsMeta) metaParts.push(seatsMeta);

    return {
      variant,
      title,
      description: isUrgent
        ? 'Upgrade now to continue without losing access to live check-ins and administration.'
        : 'Explore every feature during your trial and upgrade anytime without losing church data.',
      metaParts,
      actionLabel: isUrgent ? 'View Plans & Upgrade' : 'Manage Plan',
      ariaRole: isUrgent ? 'alert' : 'status',
      dismissible: !isUrgent,
      dismissKey: getTrialBannerDismissKey(orgId, variant),
    };
  }

  return null;
}
