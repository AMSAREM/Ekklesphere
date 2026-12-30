import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';

describe('New Church & Organisation Signup/Onboarding Alerts', () => {
  const creatorToken = signToken({
    id: 'creator-alerts-1',
    email: 'creator@ekklesphere.platform',
    role: 'creator',
    name: 'Platform Creator',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    is_creator: true,
  });

  const adminToken = signToken({
    id: 'admin-alerts-1',
    email: 'admin@ekklesphere.church',
    role: 'admin',
    name: 'Church Admin',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    is_creator: false,
  });

  beforeEach(() => {
    platformStore.resetForTests();
  });

  it('creates an open new_organisation alert on self-service trial signup without leaking secrets', async () => {
    const res = await request(app).post('/api/auth/register-organisation').send({
      organizationName: 'City of David Assembly',
      orgType: 'church',
      city: 'Accra',
      country: 'Ghana',
      adminFirstName: 'Grace',
      adminLastName: 'Boateng',
      email: 'grace@cityofdavid.example.org',
      phone: '0541234567',
      password: 'VerySecretPassword123!',
      trialPlan: 'grace_starter',
    });
    expect(res.status).toBe(201);
    const orgId = res.body.organization?.id as string;

    const alertsRes = await request(app)
      .get('/api/console/alerts')
      .set('Authorization', `Bearer ${creatorToken}`);
    expect(alertsRes.status).toBe(200);
    const createdAlert = (alertsRes.body.alerts as any[]).find(
      (a) => a.alertType === 'new_organisation' && a.organizationId === orgId
    );
    expect(createdAlert).toBeDefined();
    expect(createdAlert.status).toBe('open');
    expect(createdAlert.severity).toBe('info');
    expect(createdAlert.title).toContain('City of David Assembly');
    expect(createdAlert.message).toContain('Accra');
    expect(createdAlert.message).toContain('Tel: +233541234567');
    expect(createdAlert.metadata?.source).toBe('self_signup');
    expect(createdAlert.metadata?.contactPhone).toBe('+233541234567');

    const serialized = JSON.stringify(createdAlert);
    expect(serialized).not.toContain('VerySecretPassword123!');
    expect(serialized).not.toContain('passwordHash');
    expect(serialized).not.toContain('passwordSalt');

    // Non-creators cannot read console alerts
    const forbiddenRes = await request(app)
      .get('/api/console/alerts')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(forbiddenRes.status).toBe(403);

    const unauthRes = await request(app).get('/api/console/alerts');
    expect(unauthRes.status).toBe(401);

    // Resolving updates status cleanly
    const resolveRes = await request(app)
      .patch(`/api/console/alerts/${createdAlert.id}`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ status: 'resolved' });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.alert?.status).toBe('resolved');
  });

  it('creates an open new_organisation alert when Creator onboards an organisation manually and deduplicates repeats', async () => {
    const createRes = await request(app)
      .post('/api/console/organisations')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        name: 'Harbour Faith Fellowship',
        orgType: 'organisation',
        city: 'Tema',
        country: 'Ghana',
        contactName: 'Samuel Owusu',
        contactEmail: 'samuel@harbourfaith.example.org',
        contactPhone: '0247654321',
        initialPlan: 'ministry_pro',
        licensingMode: 'trial',
      });
    expect(createRes.status).toBe(201);
    const org = createRes.body.organisation;

    // Duplicate trigger call should not create a second alert
    await platformStore.recordNewOrganisationAlert({
      organisation: org,
      source: 'creator_onboard',
      actorEmail: 'creator@ekklesphere.platform',
    });

    const alertsRes = await request(app)
      .get('/api/console/alerts')
      .set('Authorization', `Bearer ${creatorToken}`);
    expect(alertsRes.status).toBe(200);
    const matching = (alertsRes.body.alerts as any[]).filter(
      (a) => a.alertType === 'new_organisation' && a.organizationId === org.id
    );
    expect(matching).toHaveLength(1);
    expect(matching[0].title).toContain('New organisation onboarded: Harbour Faith Fellowship');
    expect(matching[0].message).toContain('Tel: +233247654321');
    expect(matching[0].metadata?.source).toBe('creator_onboard');
    expect(matching[0].metadata?.contactPhone).toBe('+233247654321');

    const dashRes = await request(app)
      .get('/api/console/dashboard')
      .set('Authorization', `Bearer ${creatorToken}`);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.openAlertsCount).toBeGreaterThanOrEqual(1);
  });

  it('saves and normalizes alertEmail and alertPhone on communications gateways with Creator RBAC and validation', async () => {
    // Non-creators cannot update gateway alert recipients
    const forbiddenRes = await request(app)
      .put('/api/console/communications/gateways')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        alertEmail: 'alerts@example.org',
        alertPhone: '0550000000',
      });
    expect(forbiddenRes.status).toBe(403);

    // Invalid email is rejected with 400
    const badEmailRes = await request(app)
      .put('/api/console/communications/gateways')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        alertEmail: 'not-an-email',
        alertPhone: '0550000000',
      });
    expect(badEmailRes.status).toBe(400);

    // Valid Creator update saves email and normalizes Ghana local phone to +233...
    const saveRes = await request(app)
      .put('/api/console/communications/gateways')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        alertEmail: 'alerts@example.org',
        alertPhone: '0550000000',
      });
    expect(saveRes.status).toBe(200);
    expect(saveRes.body.gateways?.alertEmail).toBe('alerts@example.org');
    expect(saveRes.body.gateways?.alertPhone).toBe('+233550000000');

    const getRes = await request(app)
      .get('/api/console/communications/gateways')
      .set('Authorization', `Bearer ${creatorToken}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.gateways?.alertEmail).toBe('alerts@example.org');
    expect(getRes.body.gateways?.alertPhone).toBe('+233550000000');
  });
});

