import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../server.ts';
import { signToken, isSeniorPastorDesignation, isSeniorPastorUser, PRIMARY_ORGANIZATION_ID } from '../lib/auth.ts';

describe('Senior Pastor RBAC for church settings, campus GPS, and subscription upgrades', () => {
  const orgId = PRIMARY_ORGANIZATION_ID;

  const seniorPastorToken = signToken({
    id: 'usr-senior-pastor-rbac',
    email: 'senior.pastor@ekklesphere.church',
    role: 'pastor',
    designation: 'Senior Pastor',
    organization_id: orgId,
    tenant_id: orgId,
  });

  const regularPastorToken = signToken({
    id: 'usr-regular-pastor-rbac',
    email: 'associate.pastor@ekklesphere.church',
    role: 'pastor',
    designation: 'Associate Pastor',
    organization_id: orgId,
    tenant_id: orgId,
  });

  const plainPastorToken = signToken({
    id: 'usr-plain-pastor-rbac',
    email: 'pastor@ekklesphere.church',
    role: 'pastor',
    organization_id: orgId,
    tenant_id: orgId,
  });

  const memberWithTitleToken = signToken({
    id: 'usr-member-sp-title',
    email: 'member.sp@ekklesphere.church',
    role: 'member',
    designation: 'Senior Pastor',
    organization_id: orgId,
    tenant_id: orgId,
  });

  it('matches only explicit Senior Pastor designation paired with pastor role', () => {
    expect(isSeniorPastorDesignation('Senior Pastor')).toBe(true);
    expect(isSeniorPastorDesignation('  senior   pastor  ')).toBe(true);
    expect(isSeniorPastorDesignation('Pastor')).toBe(false);
    expect(isSeniorPastorDesignation('Associate Pastor')).toBe(false);
    expect(isSeniorPastorDesignation('Youth Pastor')).toBe(false);
    expect(isSeniorPastorDesignation('Presiding Elder')).toBe(false);

    expect(isSeniorPastorUser({ role: 'pastor', designation: 'Senior Pastor' })).toBe(true);
    expect(isSeniorPastorUser({ role: 'pastor', designation: 'Associate Pastor' })).toBe(false);
    expect(isSeniorPastorUser({ role: 'member', designation: 'Senior Pastor' })).toBe(false);
    expect(isSeniorPastorUser({ role: 'pastor' })).toBe(false);
  });

  it('allows Senior Pastor to update system settings, campus premise GPS, and upgrade subscription', async () => {
    const putSettings = await request(app)
      .put('/api/system-settings')
      .set('Authorization', `Bearer ${seniorPastorToken}`)
      .send({ dwellTimeMinutes: 12 });
    expect(putSettings.status).toBe(200);
    expect(putSettings.body.success).toBe(true);

    const patchSettings = await request(app)
      .patch('/api/system-settings')
      .set('Authorization', `Bearer ${seniorPastorToken}`)
      .send({ outerGeofenceMeters: 250 });
    expect(patchSettings.status).toBe(200);
    expect(patchSettings.body.success).toBe(true);

    const savePremise = await request(app)
      .post('/api/campus-premise')
      .set('Authorization', `Bearer ${seniorPastorToken}`)
      .send({
        lat: 5.6037,
        lng: -0.187,
        churchName: 'Grace Sanctuary',
        campusName: 'Main Campus',
        innerGeofenceMeters: 50,
        outerGeofenceMeters: 250,
        dwellTimeMinutes: 10,
      });
    expect(savePremise.status).toBe(200);
    expect(savePremise.body.success).toBe(true);

    const clearPremise = await request(app)
      .delete('/api/campus-premise')
      .set('Authorization', `Bearer ${seniorPastorToken}`);
    expect(clearPremise.status).toBe(200);
    expect(clearPremise.body.success).toBe(true);

    const upgradeRes = await request(app)
      .post('/api/organisation/upgrade')
      .set('Authorization', `Bearer ${seniorPastorToken}`)
      .send({
        tier: 'ministry_pro',
        billingCycle: 'annual',
        paymentMethod: 'momo',
        paymentReference: 'SP-UPGRADE-TEST-001',
        currency: 'USD',
      });
    expect(upgradeRes.status).toBe(200);
    expect(upgradeRes.body.success).toBe(true);
  });

  it('keeps destructive resets, raw gateway secrets, and user credentials restricted from Senior Pastor', async () => {
    const resetRes = await request(app)
      .post('/api/system-settings/reset')
      .set('Authorization', `Bearer ${seniorPastorToken}`);
    expect(resetRes.status).toBe(403);

    const getGateways = await request(app)
      .get('/api/system-settings/gateways')
      .set('Authorization', `Bearer ${seniorPastorToken}`);
    expect(getGateways.status).toBe(403);

    const putGateways = await request(app)
      .put('/api/system-settings/gateways')
      .set('Authorization', `Bearer ${seniorPastorToken}`)
      .send({ arkeselApiKey: 'test-key-value' });
    expect(putGateways.status).toBe(403);

    const credRes = await request(app)
      .post('/api/users/credentials')
      .set('Authorization', `Bearer ${seniorPastorToken}`)
      .send({
        fullName: 'Blocked Attempt',
        email: 'blocked@ekklesphere.church',
        role: 'member',
      });
    expect(credRes.status).toBe(403);
  });

  it('continues blocking regular pastors and members carrying Senior Pastor title', async () => {
    for (const token of [regularPastorToken, plainPastorToken, memberWithTitleToken]) {
      const settingsRes = await request(app)
        .put('/api/system-settings')
        .set('Authorization', `Bearer ${token}`)
        .send({ dwellTimeMinutes: 15 });
      expect(settingsRes.status).toBe(403);

      const premiseRes = await request(app)
        .post('/api/campus-premise')
        .set('Authorization', `Bearer ${token}`)
        .send({ lat: 5.6037, lng: -0.187 });
      expect(premiseRes.status).toBe(403);

      const upgradeRes = await request(app)
        .post('/api/organisation/upgrade')
        .set('Authorization', `Bearer ${token}`)
        .send({
          tier: 'ministry_pro',
          billingCycle: 'annual',
          paymentMethod: 'momo',
          paymentReference: 'DENIED-UPGRADE-001',
        });
      expect(upgradeRes.status).toBe(403);
    }
  });
});
