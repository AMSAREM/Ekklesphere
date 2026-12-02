import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';

describe('Pilot Credential SMS Dispatch (POST /api/users/pilot-sms)', () => {
  const adminToken = signToken({
    id: 'usr-pilot-admin-1',
    email: 'admin@ekklesphere.church',
    role: 'admin',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Church Admin',
  });

  const pastorToken = signToken({
    id: 'usr-pilot-pastor-1',
    email: 'pastor@ekklesphere.church',
    role: 'pastor',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Lead Pastor',
  });

  const memberToken = signToken({
    id: 'usr-pilot-member-1',
    email: 'member@ekklesphere.church',
    role: 'member',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Member User',
  });

  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    platformStore.resetForTests();
    delete process.env.ARKESEL_API_KEY;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.ARKESEL_API_KEY;
    vi.restoreAllMocks();
  });

  it('enforces admin-only RBAC and rejects when Arkesel API key is not configured', async () => {
    const unauth = await request(app).post('/api/users/pilot-sms').send({});
    expect(unauth.status).toBe(401);

    const memberDenied = await request(app)
      .post('/api/users/pilot-sms')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({});
    expect(memberDenied.status).toBe(403);

    const pastorDenied = await request(app)
      .post('/api/users/pilot-sms')
      .set('Authorization', `Bearer ${pastorToken}`)
      .send({});
    expect(pastorDenied.status).toBe(403);

    const noKeyRes = await request(app)
      .post('/api/users/pilot-sms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ audience: 'all_temp_password' });
    expect(noKeyRes.status).toBe(400);
    expect(noKeyRes.body.error).toBe('arkesel_not_configured');
  });

  it('sends personalized SMS with existing temporary passwords, auto-provisions missing logins, skips active personal passwords & missing phones, and redacts secrets from audit logs', async () => {
    // 1. Save tenant Arkesel API key & church name/sender
    const gwRes = await request(app)
      .put('/api/system-settings/gateways')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ arkeselApiKey: 'ark_pilot_secret_key_2026' });
    expect(gwRes.status).toBe(200);

    await request(app)
      .put('/api/system-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        churchName: 'Grace Pilot Chapel',
        smsSenderId: 'GRACEPILOT',
      });

    // 2. Enroll Pilot Member A (existing auto-provisioned temporary password)
    const m1Res = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Akosua',
        lastName: 'Mensah',
        phoneE164: '+233241110001',
        email: 'akosua.pilot@gracepilot.org',
      });
    expect(m1Res.status).toBe(201);
    const m1TempPass = m1Res.body.onboardingCredentials?.temporaryPassword as string;
    expect(m1TempPass).toBeTruthy();

    // 3. Enroll Pilot Member B and issue a custom generated unique temporary password via /api/users/credentials
    const m2Res = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Kwame',
        lastName: 'Osei',
        phoneE164: '+233242220002',
      });
    expect(m2Res.status).toBe(201);

    const m2CredRes = await request(app)
      .post('/api/users/credentials')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        memberId: m2Res.body.id,
        fullName: 'Kwame Osei',
        phone: '+233242220002',
        role: 'member',
        requirePasswordChange: true,
      });
    expect(m2CredRes.status).toBe(201);
    const m2UniqueTempPass = m2CredRes.body.temporaryPassword as string;
    expect(m2UniqueTempPass).toBeTruthy();

    // 4. Enroll Member C who already changed to a personal password (mustChangePassword: false)
    const m3CredRes = await request(app)
      .post('/api/users/credentials')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: 'Efua Personal',
        phone: '+233243330003',
        role: 'member',
        password: 'PersonalStrongPassword#99',
        requirePasswordChange: false,
      });
    expect(m3CredRes.status).toBe(201);

    // 5. Enroll Member D with NO phone number
    const m4Res = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Yaw',
        lastName: 'NoPhone',
        email: 'yaw.nophone@gracepilot.org',
      });
    expect(m4Res.status).toBe(201);

    // 6. Intercept Arkesel v2 SMS HTTP requests
    const sentPayloads: Array<{ sender: string; recipients: string[]; message: string }> = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target === 'https://sms.arkesel.com/api/v2/sms/send') {
        const body = JSON.parse(String(init?.body || '{}'));
        sentPayloads.push(body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'success',
            data: [{ id: `ark-${sentPayloads.length}`, recipient: body.recipients?.[0] }],
          }),
        } as Response;
      }
      if (target.includes('sms.arkesel.com')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'success', data: { sms_balance: '500', main_balance: 'GHS 25.00' } }),
        } as Response;
      }
      throw new Error(`Unexpected external fetch in test: ${target}`);
    }) as unknown as typeof fetch;

    // 7. Dispatch Pilot SMS for selected members (Akosua, Kwame, Efua, Yaw)
    const usersRes = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(usersRes.status).toBe(200);
    const targetIds = (usersRes.body.users as any[])
      .filter((u) =>
        ['Akosua Mensah', 'Kwame Osei', 'Efua Personal', 'Yaw NoPhone'].includes(u.fullName)
      )
      .map((u) => u.id);

    const smsRes = await request(app)
      .post('/api/users/pilot-sms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        audience: 'selected',
        userIds: targetIds,
        appUrl: 'https://ekklesphere.vercel.app',
      });

    expect(smsRes.status).toBe(200);
    expect(smsRes.body.success).toBe(true);
    expect(smsRes.body.senderId).toBe('GRACEPILOT');
    expect(smsRes.body.sentCount).toBe(2);
    expect(smsRes.body.skippedActivePassword).toBe(1);
    expect(smsRes.body.skippedNoPhone).toBe(1);
    expect(sentPayloads).toHaveLength(2);

    // Verify Akosua received her existing onboarding temp password & phone login
    const akosuaMsg = sentPayloads.find((p) => p.recipients.includes('233241110001'));
    expect(akosuaMsg).toBeDefined();
    expect(akosuaMsg!.sender).toBe('GRACEPILOT');
    expect(akosuaMsg!.message).toContain('Hello Akosua');
    expect(akosuaMsg!.message).toContain('Grace Pilot Chapel');
    expect(akosuaMsg!.message).toContain('+233241110001');
    expect(akosuaMsg!.message).toContain(m1TempPass);
    expect(akosuaMsg!.message).toContain('https://ekklesphere.vercel.app');

    // Verify Kwame received his existing unique temp password & phone login
    const kwameMsg = sentPayloads.find((p) => p.recipients.includes('233242220002'));
    expect(kwameMsg).toBeDefined();
    expect(kwameMsg!.message).toContain('Hello Kwame');
    expect(kwameMsg!.message).toContain('+233242220002');
    expect(kwameMsg!.message).toContain(m2UniqueTempPass);

    // Verify Efua (personal password) was NOT sent her personal password or overwritten
    expect(sentPayloads.some((p) => p.recipients.includes('233243330003'))).toBe(false);

    // Verify audit log never leaks actual temporary passwords
    const auditRes = await request(app)
      .get('/api/system-settings/audit-logs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    const pilotLog = (auditRes.body.auditLogs as any[]).find(
      (l) => l.action === 'communication.pilot_credential_sms'
    );
    expect(pilotLog).toBeDefined();
    expect(pilotLog.metadata.sentCount).toBe(2);
    expect(JSON.stringify(pilotLog)).not.toContain(m2UniqueTempPass);
    expect(JSON.stringify(pilotLog)).not.toContain(m1TempPass);

    // Verify Arkesel telemetry overview includes pilot credential SMS dispatches
    const overviewRes = await request(app)
      .get('/api/communications/arkesel/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overviewRes.status).toBe(200);
    const { overview } = overviewRes.body;
    expect(overview.usage.totalMessagesSent).toBeGreaterThanOrEqual(1);
    expect(overview.usage.totalRecipientsReached).toBeGreaterThanOrEqual(2);
    expect(
      (overview.recentMessages as any[]).some((m) =>
        String(m.recipientLabel || '').includes('App Pilot')
      )
    ).toBe(true);
  });
});
