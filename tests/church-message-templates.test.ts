import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';
import {
  DEFAULT_LEADER_CARE_REMINDER_TEMPLATE,
  hasRecipientLevelPlaceholders,
  interpolateBroadcastTemplate,
  sanitizeCustomMessageTemplates,
} from '../src/shared/messageTemplates';

describe('Custom Church Message Templates & Broadcast Personalization', () => {
  const adminToken = signToken({
    id: 'usr-tpl-admin-1',
    email: 'admin@ekklesphere.church',
    role: 'admin',
    designation: 'Administrator',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Church Administrator',
  });

  const savedEnv = {
    ARKESEL_API_KEY: process.env.ARKESEL_API_KEY,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
  };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    platformStore.resetForTests();
    process.env.ARKESEL_API_KEY = 'arkesel-test-template-key';
    process.env.RESEND_API_KEY = 're_test_template_key_12345';
    process.env.RESEND_FROM_EMAIL = 'office@gracechapel.org';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (savedEnv.ARKESEL_API_KEY === undefined) delete process.env.ARKESEL_API_KEY;
    else process.env.ARKESEL_API_KEY = savedEnv.ARKESEL_API_KEY;
    if (savedEnv.RESEND_API_KEY === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = savedEnv.RESEND_API_KEY;
    if (savedEnv.RESEND_FROM_EMAIL === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = savedEnv.RESEND_FROM_EMAIL;
    vi.restoreAllMocks();
  });

  it('sanitizes custom message templates and interpolates org & member placeholders', () => {
    const sanitized = sanitizeCustomMessageTemplates([
      {
        id: 'tpl_sunday',
        name: '  Sunday Invite  ',
        category: 'service_reminder',
        channel: 'sms',
        audience: 'active',
        subject: 'Join {{churchName}}',
        body: 'Shalom {{firstName}}, worship with {{churchName}} at {{serviceTime}} or call {{contactPhone}}.',
      },
      {
        id: 'tpl_empty',
        name: 'Missing Body',
        body: '   ',
      },
    ]);

    expect(sanitized).toHaveLength(1);
    expect(sanitized[0].name).toBe('Sunday Invite');
    expect(hasRecipientLevelPlaceholders(sanitized[0].body)).toBe(true);
    expect(hasRecipientLevelPlaceholders('Join {{churchName}} this Sunday!')).toBe(false);

    const preview = interpolateBroadcastTemplate(sanitized[0].body, {
      churchName: 'Grace Chapel',
      serviceTime: '08:30',
      contactPhone: '+233240001111',
      preserveMemberPlaceholders: true,
    });
    expect(preview).toBe(
      'Shalom {{firstName}}, worship with Grace Chapel at 08:30 or call +233240001111.'
    );

    const finalMsg = interpolateBroadcastTemplate(preview, {
      churchName: 'Grace Chapel',
      contactPhone: '+233240001111',
      firstName: 'Kwame',
      fullName: 'Kwame Boateng',
    });
    expect(finalMsg).toBe(
      'Shalom Kwame, worship with Grace Chapel at 08:30 or call +233240001111.'
    );
  });

  it('persists leaderCareReminderTemplate and customMessageTemplates via /api/system-settings and uses custom leader reminder template on dispatch', async () => {
    const smsCalls: Array<{ recipients: string[]; message: string }> = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.includes('sms.arkesel.com')) {
        const body = JSON.parse(String(init?.body || '{}'));
        smsCalls.push({
          recipients: Array.isArray(body.recipients) ? body.recipients : [],
          message: String(body.message || ''),
        });
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'success', data: [{ id: 'sms_tpl_1' }] }),
        } as Response;
      }
      if (target.includes('api.resend.com/emails')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 're_tpl_1' }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({}),
      } as Response;
    }) as unknown as typeof fetch;

    const customLeaderTemplate =
      '[{{churchName}}] Care Alert for {{leaderName}}: Reach {{memberCount}} member{{memberPlural}} ({{memberList}}) by {{dueOn}}{{serviceContext}}.';

    const patchRes = await request(app)
      .patch('/api/system-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        churchName: 'Grace Chapel Accra',
        contactPhone: '+233240008888',
        leaderCareReminderTemplate: customLeaderTemplate,
        customMessageTemplates: [
          {
            id: 'tpl_prayer_night',
            name: 'Friday Prayer Night',
            category: 'announcement',
            channel: 'sms',
            audience: 'active',
            subject: 'Prayer Night at {{churchName}}',
            body: 'Hello {{firstName}}, join Prayer Night at {{churchName}}! Inquiries: {{contactPhone}}.',
          },
        ],
      });

    expect(patchRes.status).toBe(200);
    expect(patchRes.body.settings.leaderCareReminderTemplate).toBe(customLeaderTemplate);
    expect(patchRes.body.settings.customMessageTemplates).toHaveLength(1);
    expect(patchRes.body.settings.customMessageTemplates[0].name).toBe('Friday Prayer Night');

    const getRes = await request(app)
      .get('/api/system-settings')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.settings.leaderCareReminderTemplate).toBe(customLeaderTemplate);
    expect(getRes.body.settings.customMessageTemplates[0].id).toBe('tpl_prayer_night');

    // Create a member & followup task assigned to a leader with phone, then trigger leader care reminder
    const memberRes = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Kofi',
        lastName: 'Mensah',
        phoneE164: '+233241112200',
        status: 'member',
      });
    expect(memberRes.status).toBe(201);

    const taskRes = await request(app)
      .post('/api/followup-tasks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        personId: memberRes.body.id,
        personName: 'Kofi Mensah',
        personPhone: '+233241112200',
        reason: 'absent_2',
        assignedToName: 'Elder Samuel Osei',
        assignedToRole: 'Elder',
        assignedToPhone: '+233249990001',
        assignedToEmail: 'samuel.osei@gracechapel.org',
        serviceName: 'Sunday First Service',
        dueOn: '2026-12-20',
      });
    expect(taskRes.status).toBe(201);

    const remRes = await platformStore.sendPendingLeaderCareReminders(
      TEST_ANCHOR_ORGANIZATION_ID,
      {
        taskId: taskRes.body.task.id,
        serviceName: 'Sunday First Service',
      }
    );

    expect(remRes.sentCount).toBe(1);
    expect(smsCalls.length).toBeGreaterThanOrEqual(1);
    expect(smsCalls[0].message).toContain('[Grace Chapel Accra] Care Alert for Elder Samuel Osei:');
    expect(smsCalls[0].message).toContain('Reach 1 member (Kofi Mensah (+233241112200)) by 2026-12-20');
    expect(smsCalls[0].message).toContain('Sunday First Service');
  });

  it('personalizes SMS and Email broadcasts per recipient when templates use {{firstName}} or {{fullName}}, and defaults cleanly otherwise', async () => {
    const smsCalls: Array<{ recipients: string[]; message: string }> = [];
    const emailCalls: Array<{ to: string[]; subject: string; text: string }> = [];

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.includes('sms.arkesel.com')) {
        const body = JSON.parse(String(init?.body || '{}'));
        smsCalls.push({
          recipients: Array.isArray(body.recipients) ? body.recipients : [],
          message: String(body.message || ''),
        });
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'success', data: [{ id: 'sms_bcast_1' }] }),
        } as Response;
      }
      if (target.includes('api.resend.com/emails')) {
        const body = JSON.parse(String(init?.body || '{}'));
        emailCalls.push({
          to: Array.isArray(body.to) ? body.to : [],
          subject: String(body.subject || ''),
          text: String(body.text || ''),
        });
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 're_bcast_1' }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({}),
      } as Response;
    }) as unknown as typeof fetch;

    await request(app)
      .patch('/api/system-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        churchName: 'Grace Chapel',
        contactPhone: '+233240007777',
        leaderCareReminderTemplate: DEFAULT_LEADER_CARE_REMINDER_TEMPLATE,
      });

    await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Abena',
        lastName: 'Koomson',
        email: 'abena@gracechapel.org',
        phoneE164: '+233241001001',
        status: 'visitor',
      });

    await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Daniel',
        lastName: 'Tetteh',
        email: 'daniel@gracechapel.org',
        phoneE164: '+233241001002',
        status: 'visitor',
      });

    // Personalized SMS broadcast to visitors
    const smsBroadcastRes = await request(app)
      .post('/api/communications/broadcast')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        channel: 'sms',
        audience: 'visitors',
        subject: 'Welcome to {{churchName}}',
        body: 'Hi {{firstName}}, thank you for worshipping with {{churchName}}! Call {{contactPhone}} anytime.',
      });

    expect(smsBroadcastRes.status).toBe(200);
    expect(smsBroadcastRes.body.success).toBe(true);
    expect(smsCalls.some((c) => c.message.includes('Hi Abena, thank you for worshipping with Grace Chapel! Call +233240007777'))).toBe(true);
    expect(smsCalls.some((c) => c.message.includes('Hi Daniel, thank you for worshipping with Grace Chapel! Call +233240007777'))).toBe(true);

    // Personalized Email broadcast to visitors
    const emailBroadcastRes = await request(app)
      .post('/api/communications/broadcast')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        channel: 'email',
        audience: 'visitors',
        subject: 'Thank You {{firstName}} — {{churchName}}',
        body: 'Dear {{fullName}}, we were blessed to host you at {{churchName}}.',
      });

    expect(emailBroadcastRes.status).toBe(200);
    expect(emailBroadcastRes.body.success).toBe(true);
    expect(
      emailCalls.some(
        (c) =>
          c.subject === 'Thank You Abena — Grace Chapel' &&
          c.text.includes('Dear Abena Koomson, we were blessed to host you at Grace Chapel.')
      )
    ).toBe(true);
    expect(
      emailCalls.some(
        (c) =>
          c.subject === 'Thank You Daniel — Grace Chapel' &&
          c.text.includes('Dear Daniel Tetteh, we were blessed to host you at Grace Chapel.')
      )
    ).toBe(true);

    // Bulk SMS (no {{firstName}} / {{fullName}}) sends a single batched request with churchName resolved
    smsCalls.length = 0;
    const bulkSmsRes = await request(app)
      .post('/api/communications/broadcast')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        channel: 'sms',
        audience: 'visitors',
        subject: 'Midweek Update',
        body: 'Join {{churchName}} this Wednesday at 6:30 PM.',
      });
    expect(bulkSmsRes.status).toBe(200);
    expect(smsCalls).toHaveLength(1);
    expect(smsCalls[0].recipients.length).toBeGreaterThanOrEqual(2);
    expect(smsCalls[0].message).toContain('Join Grace Chapel this Wednesday at 6:30 PM.');
  });
});
