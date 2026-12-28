import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';
import {
  cleanEmptyOverrides,
  computeEffectiveFeatures,
  computeEffectiveLimits,
  computeGraceEndsDate,
  countOverrideChanges,
  deriveCampusCode,
  estimateAnnualContractUSD,
  evaluatePasswordStrength,
  generateProvisionPassword,
  slugifyOrganisationName,
} from '../src/shared/licensing';

describe('In-Depth Organisation Provisioning & Licensing', () => {
  const creatorToken = signToken({
    id: 'creator-root-1',
    email: 'creator@ekklesphere.platform',
    role: 'creator',
    name: 'Platform Creator',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    is_creator: true,
  });

  beforeEach(() => {
    platformStore.resetForTests();
  });

  it('computes slugs, campus codes, grace dates, overrides, and password strength accurately', () => {
    expect(slugifyOrganisationName('Calvary Baptist Cathedral!')).toBe('calvary-baptist-cathedral');
    expect(deriveCampusCode('Calvary Baptist Cathedral')).toBe('CBC');
    expect(computeGraceEndsDate('2027-01-10', 14)).toBe('2027-01-24');

    const plan = {
      monthlyCostUSD: 49,
      annualCostUSD: 480,
      seatsLimit: 800,
      sitesLimit: 3,
      monthlyCheckinsLimit: 15000,
    };
    const overrides = cleanEmptyOverrides({
      seatsLimit: 1200,
      sitesLimit: 0,
      features: { customDomain: true },
    });
    expect(countOverrideChanges(overrides)).toBe(2);
    expect(computeEffectiveLimits(plan, overrides)).toEqual({
      seatsLimit: 1200,
      sitesLimit: 3,
      monthlyCheckinsLimit: 15000,
    });
    expect(estimateAnnualContractUSD(plan, 'annual', 'active', 399)).toBe(399);
    expect(estimateAnnualContractUSD(plan, 'annual', 'trial', 399)).toBe(0);
    expect(estimateAnnualContractUSD(plan, 'monthly', 'active')).toBe(588);

    const flags = computeEffectiveFeatures(
      {
        bleRadar: false,
        smsGateway: true,
        biometrics: false,
        gdprPrivacyVault: true,
        multiCampus: true,
        mobileGivingMoMo: true,
        customDomain: false,
        exportAuditLogs: true,
      },
      overrides
    );
    expect(flags.customDomain).toBe(true);

    const pw = generateProvisionPassword(14);
    expect(pw.length).toBe(14);
    expect(evaluatePasswordStrength(pw).score).toBeGreaterThanOrEqual(3);
  });

  it('provisions an active organisation with overrides, primary site, initial admin, and payment', async () => {
    const res = await request(app)
      .post('/api/console/organisations')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        name: 'New Hope Sanctuary',
        orgType: 'church',
        city: 'Kumasi',
        country: 'Ghana',
        campusCode: 'NHS',
        denomination: 'Independent',
        address: '22 Harper Road, Adum',
        timezone: 'Africa/Accra',
        seniorPastor: 'Rev. Kojo Mensah',
        contactEmail: 'office@newhope.org',
        contactPhone: '+233241234567',
        geofenceRadiusMeters: 220,
        initialPlan: 'ministry_pro',
        licensingMode: 'active',
        billingCycle: 'annual',
        durationDays: 365,
        gracePeriodDays: 14,
        customAnnualCostUSD: 420,
        licenseOverrides: {
          seatsLimit: 1500,
          sitesLimit: 6,
          features: { customDomain: true },
        },
        licenseNotes: 'Founding multi-campus discount',
        primarySite: {
          name: 'Adum Main Auditorium',
          lat: 6.6885,
          lng: -1.6244,
          radiusMeters: 220,
          outerRadiusMeters: 450,
          dwellMinutes: 5,
        },
        initialAdmin: {
          fullName: 'Rev. Kojo Mensah',
          email: 'admin@newhope.org',
          username: 'kmensah',
          phone: '+233241234567',
          password: 'StrongPassword!2027',
          role: 'admin',
          requirePasswordChange: true,
        },
        initialPayment: {
          amount: 6500,
          currency: 'GHS',
          method: 'momo',
          reference: 'MOMO-NHS-2027-01',
          paidAt: '2026-12-28',
        },
      });

    expect(res.status).toBe(201);
    expect(res.body.organisation.name).toBe('New Hope Sanctuary');
    expect(res.body.organisation.campusCode).toBe('NHS');
    expect(res.body.organisation.maxCapacity).toBe(1500);
    expect(res.body.organisation.sitesLimit).toBe(6);
    expect(res.body.organisation.features.customDomain).toBe(true);
    expect(res.body.license.status).toBe('active');
    expect(res.body.license.annualCostUSD).toBe(420);
    expect(res.body.license.seatsLimit).toBe(1500);
    expect(res.body.license.sitesLimit).toBe(6);
    expect(res.body.primarySite?.name).toBe('Adum Main Auditorium');
    expect(res.body.adminCredential?.email).toBe('admin@newhope.org');
    expect(res.body.payment?.reference).toBe('MOMO-NHS-2027-01');
    expect(res.body.evaluation.allowed).toBe(true);
    expect(res.body.warnings).toEqual([]);

    // Ensure grace window is 14 days after expiry
    const expMs = new Date(`${res.body.license.expiresDate}T00:00:00.000Z`).getTime();
    const graceMs = new Date(`${res.body.license.graceEndsDate}T00:00:00.000Z`).getTime();
    expect(Math.round((graceMs - expMs) / 86400000)).toBe(14);

    // Ensure plaintext password is never written to audit logs
    const logs = await platformStore.listAuditLogs({ organizationId: res.body.organisation.id });
    const serialized = JSON.stringify(logs);
    expect(serialized).not.toContain('StrongPassword!2027');
    expect(logs.some((l) => l.action === 'organisation.provisioned')).toBe(true);
    expect(logs.some((l) => l.action === 'organisation.admin_credentials_provisioned')).toBe(true);
    expect(logs.some((l) => l.action === 'license.payment_recorded')).toBe(true);
  });

  it('provisions an unlicensed shell that fails closed until a license is issued', async () => {
    const prov = await request(app)
      .post('/api/console/organisations')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        name: 'Pending Approval Fellowship',
        city: 'Accra',
        country: 'Ghana',
        licensingMode: 'unlicensed',
      });

    expect(prov.status).toBe(201);
    expect(prov.body.license).toBeNull();
    expect(prov.body.evaluation.allowed).toBe(false);
    expect(prov.body.evaluation.code).toBe('LICENSE_MISSING');

    // Now issue a license with exact expiry date and overrides
    const issue = await request(app)
      .post('/api/console/licenses/issue')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        organizationId: prov.body.organisation.id,
        tier: 'grace_starter',
        billingCycle: 'annual',
        status: 'active',
        expiresDate: '2028-06-30',
        gracePeriodDays: 10,
        customAnnualCostUSD: 150,
        overrides: {
          seatsLimit: 400,
          features: { smsGateway: true },
        },
        notes: 'Custom pilot contract',
      });

    expect(issue.status).toBe(201);
    expect(issue.body.license.expiresDate).toBe('2028-06-30');
    expect(issue.body.license.graceEndsDate).toBe('2028-07-10');
    expect(issue.body.license.seatsLimit).toBe(400);
    expect(issue.body.license.annualCostUSD).toBe(150);
    expect(issue.body.evaluation.allowed).toBe(true);
  });

  it('supports set_overrides with replaceOverrides, renewal, and fail-closed suspend requiring reason', async () => {
    const prov = await request(app)
      .post('/api/console/organisations')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        name: 'Grace Covenant Chapel',
        initialPlan: 'grace_starter',
        licensingMode: 'active',
        licenseOverrides: { seatsLimit: 500, features: { smsGateway: true } },
      });
    const licenseId = prov.body.license.id;

    // Reset overrides cleanly via replaceOverrides: true
    const resetRes = await request(app)
      .post(`/api/console/licenses/${licenseId}/action`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        action: 'set_overrides',
        overrides: {},
        replaceOverrides: true,
        customAnnualCostUSD: null,
        reason: 'Reverted to plan defaults',
      });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.license.seatsLimit).toBe(250);
    expect(resetRes.body.license.overrides).toEqual({});

    // Renew with custom grace period
    const renewRes = await request(app)
      .post(`/api/console/licenses/${licenseId}/action`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        action: 'renew',
        durationMonths: 6,
        billingCycle: 'monthly',
        gracePeriodDays: 21,
        reason: '6-month renewal',
      });
    expect(renewRes.status).toBe(200);
    expect(renewRes.body.license.billingCycle).toBe('monthly');
    const rExp = new Date(`${renewRes.body.license.expiresDate}T00:00:00.000Z`).getTime();
    const rGrace = new Date(`${renewRes.body.license.graceEndsDate}T00:00:00.000Z`).getTime();
    expect(Math.round((rGrace - rExp) / 86400000)).toBe(21);

    // Suspend without reason must be rejected
    const badSuspend = await request(app)
      .post(`/api/console/licenses/${licenseId}/action`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ action: 'suspend', reason: 'x' });
    expect(badSuspend.status).toBe(400);

    // Suspend with valid reason succeeds and fails closed
    const okSuspend = await request(app)
      .post(`/api/console/licenses/${licenseId}/action`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ action: 'suspend', reason: 'Pending renewal payment verification' });
    expect(okSuspend.status).toBe(200);
    expect(okSuspend.body.evaluation.allowed).toBe(false);
    expect(okSuspend.body.evaluation.code).toBe('LICENSE_SUSPENDED');
  });
});
