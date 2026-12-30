// tests/creator-platform-gateways.test.ts
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';
import { smsCreditsStore } from '../src/server/smsCreditsStore';

describe('Creator Console Platform SMS & Email Gateways', () => {
  const creatorToken = signToken({
    id: 'creator-gw-1',
    email: 'creator@ekklesphere.platform',
    role: 'creator',
    name: 'Platform Creator',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    is_creator: true,
  });

  const adminToken = signToken({
    id: 'admin-gw-1',
    email: 'admin@church.org',
    role: 'admin',
    name: 'Church Admin',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
  });

  const origArkesel = process.env.ARKESEL_API_KEY;
  const origResend = process.env.RESEND_API_KEY;
  const origFromEmail = process.env.RESEND_FROM_EMAIL;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    platformStore.resetForTests();
    smsCreditsStore.resetForTests();
    delete process.env.ARKESEL_API_KEY;
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    if (origArkesel === undefined) delete process.env.ARKESEL_API_KEY;
    else process.env.ARKESEL_API_KEY = origArkesel;
    if (origResend === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = origResend;
    if (origFromEmail === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = origFromEmail;
  });

  it('blocks unauthenticated and non-creator access to platform gateway settings', async () => {
    const unauth = await request(app).get('/api/console/communications/gateways');
    expect(unauth.status).toBe(401);

    const nonCreator = await request(app)
      .get('/api/console/communications/gateways')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(nonCreator.status).toBe(403);
  });

  it('saves encrypted Arkesel & Resend keys, masks them, verifies APIs, sends test messages, and clears keys', async () => {
    const invalidResend = await request(app)
      .put('/api/console/communications/gateways')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ resendApiKey: 'bad_prefix_123456' });
    expect(invalidResend.status).toBe(400);

    const saveRes = await request(app)
      .put('/api/console/communications/gateways')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        arkeselApiKey: 'ark_platform_live_9876',
        arkeselSenderId: 'ekklesph',
        resendApiKey: 're_platform_live_5432',
        resendFromEmail: 'contact@ekklesphere.xyz',
        resendFromName: 'Ekklesphere Team',
      });
    expect(saveRes.status).toBe(200);
    expect(saveRes.body.gateways.arkeselConfigured).toBe(true);
    expect(saveRes.body.gateways.arkeselSource).toBe('platform_saved');
    expect(saveRes.body.gateways.arkeselKeyMasked).toBe('••••9876');
    expect(saveRes.body.gateways.arkeselSenderId).toBe('EKKLESPH');
    expect(saveRes.body.gateways.resendConfigured).toBe(true);
    expect(saveRes.body.gateways.resendSource).toBe('platform_saved');
    expect(saveRes.body.gateways.resendKeyMasked).toBe('••••5432');
    expect(saveRes.body.gateways.resendFromEmail).toBe('contact@ekklesphere.xyz');
    expect(JSON.stringify(saveRes.body)).not.toContain('ark_platform_live_9876');
    expect(JSON.stringify(saveRes.body)).not.toContain('re_platform_live_5432');

    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('sms.arkesel.com/api/v2/clients/balance-details')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'success', data: { sms_balance: 1200, main_balance: 'GHS 95.00' } }),
        };
      }
      if (target.includes('sms.arkesel.com/api/v2/sms/send')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'success', data: [{ id: 'ark_msg_1' }] }),
        };
      }
      if (target === 'https://api.resend.com/domains') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: 'dom_1', name: 'ekklesphere.xyz', status: 'verified' }] }),
        };
      }
      if (target === 'https://api.resend.com/emails') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 're_msg_1' }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    // Verify Arkesel balance
    const verifyArk = await request(app)
      .post('/api/console/communications/gateways/test-arkesel')
      .set('Authorization', `Bearer ${creatorToken}`);
    expect(verifyArk.status).toBe(200);
    expect(verifyArk.body.smsCredits).toBe(1200);

    // Send Test SMS
    const testSms = await request(app)
      .post('/api/console/communications/gateways/test-sms')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ phone: '0241234567' });
    expect(testSms.status).toBe(200);
    expect(testSms.body.ok).toBe(true);
    expect(testSms.body.recipients).toEqual(['233241234567']);
    expect(testSms.body.senderId).toBe('EKKLESPH');

    // Verify Resend API
    const verifyResend = await request(app)
      .post('/api/console/communications/gateways/test-resend')
      .set('Authorization', `Bearer ${creatorToken}`);
    expect(verifyResend.status).toBe(200);
    expect(verifyResend.body.verifiedDomains).toEqual(['ekklesphere.xyz']);

    // Send Test Email
    const testEmail = await request(app)
      .post('/api/console/communications/gateways/test-email')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ email: 'pastor@example.org' });
    expect(testEmail.status).toBe(200);
    expect(testEmail.body.ok).toBe(true);
    expect(testEmail.body.from).toContain('contact@ekklesphere.xyz');

    // Clear saved keys
    const clearRes = await request(app)
      .put('/api/console/communications/gateways')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ clearArkeselApiKey: true, clearResendApiKey: true });
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.gateways.arkeselConfigured).toBe(false);
    expect(clearRes.body.gateways.resendConfigured).toBe(false);
  });

  it('uses Creator saved platform Arkesel & Resend keys when replying to a landing lead', async () => {
    await request(app)
      .put('/api/console/communications/gateways')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        arkeselApiKey: 'ark_lead_key_7777',
        arkeselSenderId: 'EKKLESPH',
        resendApiKey: 're_lead_key_8888',
        resendFromEmail: 'contact@ekklesphere.xyz',
      });

    const leadRes = await request(app).post('/api/public/landing-leads').send({
      leadType: 'demo_request',
      fullName: 'Rev. Mensah',
      email: 'mensah@livinghope.org',
      phone: '0551234567',
      churchName: 'Living Hope Chapel',
      sourceSection: 'hero_demo',
    });
    expect(leadRes.status).toBe(201);

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target === 'https://api.resend.com/emails') {
        return { ok: true, status: 200, json: async () => ({ id: 're_lead_email_1' }) };
      }
      if (target.includes('sms.arkesel.com/api/v2/sms/send')) {
        return { ok: true, status: 200, json: async () => ({ status: 'success', data: [{ id: 'ark_lead_sms_1' }] }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }) as unknown as typeof fetch;

    const replyRes = await request(app)
      .post(`/api/console/landing-leads/${leadRes.body.leadId}/reply`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        channel: 'both',
        subject: 'Welcome to Ekklesphere',
        message: 'Thank you for reaching out!',
        smsMessage: 'Hello Rev. Mensah, we emailed you walkthrough times.',
      });

    expect(replyRes.status).toBe(200);
    expect(replyRes.body.emailResult?.ok).toBe(true);
    expect(replyRes.body.smsResult?.ok).toBe(true);
    expect(replyRes.body.smsResult?.senderId).toBe('EKKLESPH');
    expect(replyRes.body.smsResult?.recipients).toEqual(['233551234567']);
  });

  it('routes church test-sms, pilot-sms, and automated pastoral lookups through Creator saved Arkesel key without leaking key tail or reseller balance', async () => {
    // Creator saves platform Arkesel key (no church key, no ARKESEL_API_KEY env var)
    const creatorSave = await request(app)
      .put('/api/console/communications/gateways')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        arkeselApiKey: 'ark_creator_routed_4321',
        arkeselSenderId: 'EKKLESPH',
      });
    expect(creatorSave.status).toBe(200);

    // Church admin sees Arkesel configured via platform_saved without key plaintext or masked tail
    const [statusRes, gwRes] = await Promise.all([
      request(app)
        .get('/api/communications/status')
        .set('Authorization', `Bearer ${adminToken}`),
      request(app)
        .get('/api/system-settings/gateways')
        .set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.arkeselConfigured).toBe(true);
    expect(statusRes.body.arkeselSource).toBe('platform_saved');
    expect(statusRes.body.arkeselKeyMasked).toBeNull();
    expect(JSON.stringify(statusRes.body)).not.toContain('ark_creator_routed_4321');
    expect(JSON.stringify(statusRes.body)).not.toContain('4321');

    expect(gwRes.status).toBe(200);
    expect(gwRes.body.gateways.arkeselConfigured).toBe(true);
    expect(gwRes.body.gateways.arkeselSource).toBe('platform_saved');
    expect(gwRes.body.gateways.arkeselKeyMasked).toBeNull();
    expect(JSON.stringify(gwRes.body)).not.toContain('ark_creator_routed_4321');
    expect(JSON.stringify(gwRes.body)).not.toContain('4321');

    const fetchSpy = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      const target = String(url);
      if (target.includes('sms.arkesel.com/api/v2/sms/send')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'success', data: [{ id: 'ark_routed_1' }] }),
        };
      }
      throw new Error(`Unexpected fetch URL: ${target}`);
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    // Arkesel overview MUST NOT call account-wide balance/history APIs with the Creator's saved key
    const overviewRes = await request(app)
      .get('/api/communications/arkesel/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.overview.configured).toBe(true);
    expect(overviewRes.body.overview.source).toBe('platform_saved');
    expect(overviewRes.body.overview.keyMasked).toBeNull();
    expect(overviewRes.body.overview.balance.smsCredits).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Church admin configures their own default Sender ID
    const senderSaveRes = await request(app)
      .patch('/api/sms-credits/pool/sender-id')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ defaultSenderId: 'gracechapel' });
    expect(senderSaveRes.status).toBe(200);
    expect(senderSaveRes.body.defaultSenderId).toBe('GRACECHAPEL');

    // Member cannot change the church's Sender ID
    const memberToken = signToken({
      id: 'member-gw-1',
      email: 'member@church.org',
      role: 'member',
      name: 'Member',
      organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    });
    const memberSenderRes = await request(app)
      .patch('/api/sms-credits/pool/sender-id')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ defaultSenderId: 'HACKED' });
    expect(memberSenderRes.status).toBe(403);

    // Sending via Creator's Arkesel key with 0 pool balance returns 402 insufficient_sms_pool without calling Arkesel send
    fetchSpy.mockClear();
    const emptyPoolTestSms = await request(app)
      .post('/api/system-settings/test-sms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        provider: 'Arkesel SMS',
        senderId: 'GRACECHAPEL',
        recipientPhone: '0245550199',
        message: 'Creator routed test SMS',
      });
    expect(emptyPoolTestSms.status).toBe(402);
    expect(emptyPoolTestSms.body.error).toBe('insufficient_sms_pool');
    expect(fetchSpy).not.toHaveBeenCalled();

    // Seed 20 SMS credits into the church's pool
    await smsCreditsStore.topupPool({
      orgId: TEST_ANCHOR_ORGANIZATION_ID,
      adminId: 'creator-gw-1',
      credits: 20,
      reason: 'Initial church SMS pool',
      idempotencyKey: 'topup_creator_gw_test_1',
    });

    // Church test-sms routes through Creator's saved Arkesel key and deducts from pool
    const testSmsRes = await request(app)
      .post('/api/system-settings/test-sms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        provider: 'Arkesel SMS',
        senderId: 'GRACECHAPEL',
        recipientPhone: '0245550199',
        message: 'Creator routed test SMS',
      });
    expect(testSmsRes.status).toBe(200);
    expect(testSmsRes.body.mode).toBe('live');
    expect(testSmsRes.body.source).toBe('platform_saved');
    expect(testSmsRes.body.creditsUsed).toBe(1);
    expect(testSmsRes.body.pool.availableCredits).toBe(19);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect((fetchSpy.mock.calls[0]?.[1] as RequestInit)?.headers).toMatchObject({
      'api-key': 'ark_creator_routed_4321',
    });

    // Church pilot-sms routes through Creator's saved Arkesel key, uses church Sender ID, and deducts from pool
    const memberRes = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Ama',
        lastName: 'Boateng',
        phoneE164: '+233245550123',
      });
    expect(memberRes.status).toBe(201);

    const pilotRes = await request(app)
      .post('/api/users/pilot-sms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ audience: 'all_temp_password' });
    expect(pilotRes.status).toBe(200);
    expect(pilotRes.body.sentCount).toBeGreaterThanOrEqual(1);
    expect(pilotRes.body.senderId).toBe('GRACECHAPEL');
    expect(pilotRes.body.error).not.toBe('arkesel_not_configured');
    expect(pilotRes.body.creditsUsed).toBeGreaterThanOrEqual(1);
    expect(pilotRes.body.pool.availableCredits).toBe(19 - pilotRes.body.creditsUsed);
    const lastPilotCall = fetchSpy.mock.calls[fetchSpy.mock.calls.length - 1];
    expect((lastPilotCall?.[1] as RequestInit)?.headers).toMatchObject({
      'api-key': 'ark_creator_routed_4321',
    });
    const lastPilotBody = JSON.parse(String((lastPilotCall?.[1] as RequestInit)?.body || '{}'));
    expect(lastPilotBody.sender).toBe('GRACECHAPEL');

    // Automated pastoral care key lookup resolves platform_saved
    const resolvedPastoral = await platformStore.getResolvedArkeselApiKey(TEST_ANCHOR_ORGANIZATION_ID);
    expect(resolvedPastoral).toEqual({
      apiKey: 'ark_creator_routed_4321',
      source: 'platform_saved',
    });

    // Failed test-sms via Creator's key refunds pool credits back
    const balanceBeforeFail = (await smsCreditsStore.getPoolSummary(TEST_ANCHOR_ORGANIZATION_ID)).availableCredits;
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 422,
      json: async () => ({ status: 'error', message: 'Invalid sender ID' }),
    })) as unknown as typeof fetch;

    const failedTestSms = await request(app)
      .post('/api/system-settings/test-sms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        provider: 'Arkesel SMS',
        senderId: 'GRACECHAPEL',
        recipientPhone: '0245550199',
        message: 'Should refund on failure',
      });
    expect(failedTestSms.status).toBe(502);
    expect(
      (await smsCreditsStore.getPoolSummary(TEST_ANCHOR_ORGANIZATION_ID)).availableCredits
    ).toBe(balanceBeforeFail);

    // Church-specific key still overrides when explicitly saved by the church (and doesn't debit platform pool)
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    await request(app)
      .put('/api/system-settings/gateways')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ arkeselApiKey: 'ark_church_override_9900' });

    const overrideTest = await request(app)
      .post('/api/system-settings/test-sms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        provider: 'Arkesel SMS',
        senderId: 'MYCHURCH',
        recipientPhone: '0245550199',
      });
    expect(overrideTest.status).toBe(200);
    expect(overrideTest.body.source).toBe('tenant');
    expect(
      (await smsCreditsStore.getPoolSummary(TEST_ANCHOR_ORGANIZATION_ID)).availableCredits
    ).toBe(balanceBeforeFail);
    const overrideCall = fetchSpy.mock.calls[fetchSpy.mock.calls.length - 1];
    expect((overrideCall?.[1] as RequestInit)?.headers).toMatchObject({
      'api-key': 'ark_church_override_9900',
    });
  });

  it('auto-registers unregistered church Sender IDs via Arkesel v3 and falls back to the approved platform Sender ID while pending', async () => {
    await request(app)
      .put('/api/console/communications/gateways')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        arkeselApiKey: 'ark_creator_v3_key_9999',
        arkeselSenderId: 'EKKLESPH',
      });

    await smsCreditsStore.topupPool({
      orgId: TEST_ANCHOR_ORGANIZATION_ID,
      adminId: 'creator-gw-1',
      credits: 10,
      reason: 'Seed credits for fallback test',
      idempotencyKey: 'topup_sender_fallback_1',
    });

    const v3Calls: Array<{ url: string; method?: string; body?: any }> = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      v3Calls.push({ url: target, method: init?.method, body: parsedBody });

      if (target.includes('/api/v3/sender-ids/GRACECHAPEL/status')) {
        return { ok: false, status: 404, json: async () => ({ message: 'Not found' }) };
      }
      if (target.includes('/api/v3/sender-ids/registrations')) {
        return {
          ok: true,
          status: 201,
          json: async () => ({ status: 'success', data: { status: 'pending' } }),
        };
      }
      if (target.includes('/api/v2/sms/send')) {
        if (parsedBody?.sender === 'GRACECHAPEL') {
          return {
            ok: false,
            status: 422,
            text: async () =>
              JSON.stringify({
                status: 'error',
                message:
                  'This sender ID is not registered to this account. Register it with POST /api/v3/sender-ids/registrations or on the Sender IDs page of your dashboard, then send again.',
              }),
            json: async () => ({
              status: 'error',
              message:
                'This sender ID is not registered to this account. Register it with POST /api/v3/sender-ids/registrations or on the Sender IDs page of your dashboard, then send again.',
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              status: 'success',
              data: [{ recipient: '233245550199', id: 'ark_fallback_ok_1' }],
            }),
          json: async () => ({
            status: 'success',
            data: [{ recipient: '233245550199', id: 'ark_fallback_ok_1' }],
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }) as unknown as typeof fetch;

    const saveSender = await request(app)
      .patch('/api/sms-credits/pool/sender-id')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ defaultSenderId: 'GRACECHAPEL' });
    expect(saveSender.status).toBe(200);
    expect(saveSender.body.registration?.status).toBe('pending');
    expect(v3Calls.some((c) => c.url.includes('/api/v3/sender-ids/registrations'))).toBe(true);

    // Resold /api/sms-credits/send falls back from unregistered GRACECHAPEL -> approved EKKLESPH
    const sendRes = await request(app)
      .post('/api/sms-credits/send')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        recipient: '0245550199',
        message: 'Sunday service reminder',
        senderId: 'GRACECHAPEL',
        requestKey: 'idem_fallback_send_001',
      });
    expect(sendRes.status).toBe(200);
    expect(sendRes.body.outcome).toBe('sent');
    expect(sendRes.body.usedFallbackSenderId).toBe(true);
    expect(sendRes.body.requestedSenderId).toBe('GRACECHAPEL');
    expect(sendRes.body.effectiveSenderId).toBe('EKKLESPH');
    expect(sendRes.body.pool.availableCredits).toBe(9);

    // test-sms also falls back cleanly to approved EKKLESPH
    const testSmsRes = await request(app)
      .post('/api/system-settings/test-sms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        provider: 'Arkesel SMS',
        senderId: 'GRACECHAPEL',
        recipientPhone: '0245550199',
        message: 'Fallback test SMS',
      });
    expect(testSmsRes.status).toBe(200);
    expect(testSmsRes.body.usedFallbackSenderId).toBe(true);
    expect(testSmsRes.body.requestedSenderId).toBe('GRACECHAPEL');
    expect(testSmsRes.body.senderId).toBe('EKKLESPH');
    expect(testSmsRes.body.pool.availableCredits).toBe(8);

    // PUT /api/system-settings syncs smsSenderId back to SMS pool and /api/communications/status
    const settingsUpdate = await request(app)
      .put('/api/system-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ smsSenderId: 'HOPECHAPEL' });
    expect(settingsUpdate.status).toBe(200);

    const [poolCheck, statusCheck] = await Promise.all([
      request(app).get('/api/sms-credits/pool').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/communications/status').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(poolCheck.status).toBe(200);
    expect(poolCheck.body.pool.defaultSenderId).toBe('HOPECHAPEL');
    expect(statusCheck.status).toBe(200);
    expect(statusCheck.body.defaultSmsSenderId).toBe('HOPECHAPEL');

    // Broadcast & pilot-sms surface fallback Sender ID transparently when custom ID is unregistered
    await request(app)
      .patch('/api/sms-credits/pool/sender-id')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ defaultSenderId: 'GRACECHAPEL' });

    const memberRes = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Kofi',
        lastName: 'Mensah',
        phoneE164: '+233245550199',
      });
    expect(memberRes.status).toBe(201);

    const broadcastRes = await request(app)
      .post('/api/communications/broadcast')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        channel: 'sms',
        audience: 'all',
        subject: 'Service Update',
        body: 'Join us this Sunday at 9am!',
      });
    expect(broadcastRes.status).toBe(200);
    expect(broadcastRes.body.usedFallbackSenderId).toBe(true);
    expect(broadcastRes.body.requestedSenderId).toBe('GRACECHAPEL');
    expect(broadcastRes.body.senderId).toBe('EKKLESPH');
    expect(String(broadcastRes.body.message)).toContain('EKKLESPH');

    const pilotRes = await request(app)
      .post('/api/users/pilot-sms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ audience: 'all_temp_password' });
    expect(pilotRes.status).toBe(200);
    expect(pilotRes.body.usedFallbackSenderId).toBe(true);
    expect(pilotRes.body.requestedSenderId).toBe('GRACECHAPEL');
    expect(pilotRes.body.senderId).toBe('EKKLESPH');
    expect(String(pilotRes.body.message)).toContain('GRACECHAPEL');
    expect(String(pilotRes.body.message)).toContain('EKKLESPH');
  });
});
