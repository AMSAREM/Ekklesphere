// tests/creator-platform-gateways.test.ts
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';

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

    // Church test-sms routes through Creator's saved Arkesel key
    const testSmsRes = await request(app)
      .post('/api/system-settings/test-sms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        provider: 'Arkesel SMS',
        senderId: 'MYCHURCH',
        recipientPhone: '0245550199',
        message: 'Creator routed test SMS',
      });
    expect(testSmsRes.status).toBe(200);
    expect(testSmsRes.body.mode).toBe('live');
    expect(testSmsRes.body.source).toBe('platform_saved');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect((fetchSpy.mock.calls[0]?.[1] as RequestInit)?.headers).toMatchObject({
      'api-key': 'ark_creator_routed_4321',
    });

    // Church pilot-sms routes through Creator's saved Arkesel key instead of returning arkesel_not_configured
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
    expect(pilotRes.body.error).not.toBe('arkesel_not_configured');
    const lastPilotCall = fetchSpy.mock.calls[fetchSpy.mock.calls.length - 1];
    expect((lastPilotCall?.[1] as RequestInit)?.headers).toMatchObject({
      'api-key': 'ark_creator_routed_4321',
    });

    // Automated pastoral care key lookup resolves platform_saved
    const resolvedPastoral = await platformStore.getResolvedArkeselApiKey(TEST_ANCHOR_ORGANIZATION_ID);
    expect(resolvedPastoral).toEqual({
      apiKey: 'ark_creator_routed_4321',
      source: 'platform_saved',
    });

    // Church-specific key still overrides when explicitly saved by the church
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
    const overrideCall = fetchSpy.mock.calls[fetchSpy.mock.calls.length - 1];
    expect((overrideCall?.[1] as RequestInit)?.headers).toMatchObject({
      'api-key': 'ark_church_override_9900',
    });
  });
});
