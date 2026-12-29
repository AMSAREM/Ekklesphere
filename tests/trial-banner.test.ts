import { describe, expect, it } from 'vitest';
import type { LicenseEvaluationResult } from '../src/types/ekklesphere.ts';
import {
  canViewTrialBanner,
  getTrialBannerDismissKey,
  resolveTrialBannerState,
} from '../src/utils/trialBanner.ts';

function makeEvaluation(
  overrides: Partial<LicenseEvaluationResult> = {}
): LicenseEvaluationResult {
  return {
    allowed: true,
    code: 'LICENSE_TRIAL',
    httpStatus: 200,
    status: 'trial',
    tier: 'grace_starter',
    organizationId: 'org-123',
    seatsUsed: 42,
    seatsLimit: 100,
    sitesUsed: 1,
    sitesLimit: 1,
    monthlyCheckinsLimit: 5000,
    expiresDate: '2027-01-12',
    graceEndsDate: null,
    inGracePeriod: false,
    daysRemaining: 10,
    graceDaysRemaining: null,
    message: 'Trial active',
    ...overrides,
  };
}

describe('trialBanner utilities', () => {
  it('hides banner for active, revoked, suspended, unlicensed, or missing evaluations', () => {
    expect(resolveTrialBannerState(null)).toBeNull();
    expect(resolveTrialBannerState(undefined)).toBeNull();
    expect(resolveTrialBannerState(makeEvaluation({ status: 'active', code: 'LICENSE_OK' }))).toBeNull();
    expect(resolveTrialBannerState(makeEvaluation({ status: 'revoked', code: 'LICENSE_REVOKED' }))).toBeNull();
    expect(resolveTrialBannerState(makeEvaluation({ status: 'suspended', code: 'LICENSE_SUSPENDED' }))).toBeNull();
    expect(resolveTrialBannerState(makeEvaluation({ status: 'unlicensed', code: 'LICENSE_MISSING' }))).toBeNull();
  });

  it('returns dismissible calm trial banner when more than 3 days remain', () => {
    const state = resolveTrialBannerState(makeEvaluation({ status: 'trial', daysRemaining: 10 }));
    expect(state).not.toBeNull();
    expect(state?.variant).toBe('trial');
    expect(state?.title).toBe('Free trial · 10 days remaining');
    expect(state?.actionLabel).toBe('Manage Plan');
    expect(state?.ariaRole).toBe('status');
    expect(state?.dismissible).toBe(true);
    expect(state?.metaParts).toEqual([
      'Grace Starter',
      'Ends 2027-01-12',
      '42 / 100 seats',
    ]);
  });

  it('marks trial banner urgent and non-dismissible at 3 days or fewer', () => {
    const threeDays = resolveTrialBannerState(makeEvaluation({ status: 'trial', daysRemaining: 3 }));
    expect(threeDays?.variant).toBe('trial_urgent');
    expect(threeDays?.title).toBe('Your free trial ends in 3 days');
    expect(threeDays?.ariaRole).toBe('alert');
    expect(threeDays?.dismissible).toBe(false);
    expect(threeDays?.actionLabel).toBe('View Plans & Upgrade');

    const oneDay = resolveTrialBannerState(makeEvaluation({ status: 'trial', daysRemaining: 1 }));
    expect(oneDay?.variant).toBe('trial_urgent');
    expect(oneDay?.title).toBe('Your free trial ends tomorrow');
    expect(oneDay?.dismissible).toBe(false);

    const zeroDays = resolveTrialBannerState(makeEvaluation({ status: 'trial', daysRemaining: 0 }));
    expect(zeroDays?.variant).toBe('trial_urgent');
    expect(zeroDays?.title).toBe('Your free trial ends today');
    expect(zeroDays?.dismissible).toBe(false);
  });

  it('shows non-dismissible alert banner for grace_period and inGracePeriod flag', () => {
    const grace = resolveTrialBannerState(
      makeEvaluation({
        status: 'grace_period',
        code: 'LICENSE_GRACE_PERIOD',
        inGracePeriod: true,
        graceDaysRemaining: 4,
        graceEndsDate: '2027-01-16',
      })
    );
    expect(grace?.variant).toBe('grace_period');
    expect(grace?.title).toBe('Grace period · 4 days remaining');
    expect(grace?.ariaRole).toBe('alert');
    expect(grace?.dismissible).toBe(false);
    expect(grace?.actionLabel).toBe('Renew or Upgrade');
    expect(grace?.metaParts).toContain('Grace ends 2027-01-16');

    const flagOnly = resolveTrialBannerState(
      makeEvaluation({
        status: 'active',
        inGracePeriod: true,
        graceDaysRemaining: 1,
      })
    );
    expect(flagOnly?.variant).toBe('grace_period');
    expect(flagOnly?.title).toBe('Grace period · 1 day remaining');
    expect(flagOnly?.dismissible).toBe(false);
  });

  it('shows non-dismissible alert banner for expired licenses and confirms records remain safe', () => {
    const expired = resolveTrialBannerState(
      makeEvaluation({
        status: 'expired',
        code: 'LICENSE_EXPIRED',
        allowed: false,
        daysRemaining: 0,
        expiresDate: '2026-12-20',
      })
    );
    expect(expired?.variant).toBe('expired');
    expect(expired?.title).toBe('Your trial or license has expired');
    expect(expired?.description).toContain('safely preserved');
    expect(expired?.actionLabel).toBe('Upgrade Plan');
    expect(expired?.ariaRole).toBe('alert');
    expect(expired?.dismissible).toBe(false);
    expect(expired?.metaParts).toContain('Ended 2026-12-20');
  });

  it('scopes dismissal keys per organisation and variant', () => {
    expect(getTrialBannerDismissKey('org-a', 'trial')).not.toBe(
      getTrialBannerDismissKey('org-b', 'trial')
    );
    expect(getTrialBannerDismissKey('org-a', 'trial')).not.toBe(
      getTrialBannerDismissKey('org-a', 'trial_urgent')
    );
  });

  it('restricts trial banner visibility to administrative and billing roles', () => {
    expect(canViewTrialBanner('admin', false)).toBe(true);
    expect(canViewTrialBanner('pastor', false)).toBe(true);
    expect(canViewTrialBanner('finance', false)).toBe(true);
    expect(canViewTrialBanner('super_admin', false)).toBe(true);
    expect(canViewTrialBanner('creator', false)).toBe(true);
    expect(canViewTrialBanner('member', true)).toBe(true);
    expect(canViewTrialBanner('member', false)).toBe(false);
    expect(canViewTrialBanner('usher', false)).toBe(false);
    expect(canViewTrialBanner('group_leader', false)).toBe(false);
    expect(canViewTrialBanner(undefined, false)).toBe(false);
  });
});
