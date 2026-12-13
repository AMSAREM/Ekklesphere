import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';

describe('Check-In Welcome Messaging: Members & Visitors Attendance SMS/Email', () => {
  const adminToken = signToken({
    id: 'usr-cw-admin-1',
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
    process.env.ARKESEL_API_KEY = 'arkesel-test-checkin-key';
    process.env.RESEND_API_KEY = 're_test_checkin_key_12345';
    process.env.RESEND_FROM_EMAIL = 'care@gracechapel.org';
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

  it('sends personalized SMS & Email welcomes for attending members and visitors, deduplicates repeat check-ins, and honors opt-outs', async () => {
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
          json: async () => ({ status: 'success', data: [{ id: 'sms_cw_1' }] }),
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
          json: async () => ({ id: 're_email_cw_1' }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({}),
      } as Response;
    }) as unknown as typeof fetch;

    // 1. Configure welcome templates & channels
    const settingsRes = await request(app)
      .patch('/api/system-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        churchName: 'Grace Chapel',
        contactPhone: '+233240009999',
        autoMessageAttendedMembers: true,
        checkinWelcomeChannel: 'sms_and_email',
        checkinWelcomeMemberTemplate:
          'Welcome {{firstName}} to {{serviceName}} at {{churchName}}! Checked in at {{checkedInAt}}. Need prayer? {{contactPhone}}.',
        checkinWelcomeVisitorTemplate:
          'Honored to host you {{firstName}} at {{serviceName}} ({{churchName}})! Reach our Welcome Desk on {{contactPhone}}.',
      });
    expect(settingsRes.status).toBe(200);
    expect(settingsRes.body.settings.autoMessageAttendedMembers).toBe(true);
    expect(settingsRes.body.settings.checkinWelcomeChannel).toBe('sms_and_email');

    // 2. Create a member, a visitor, and an SMS-opted-out member
    const memberRes = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Abena',
        lastName: 'Koomson',
        email: 'abena@gracechapel.org',
        phoneE164: '+233241234001',
        status: 'member',
      });
    expect(memberRes.status).toBe(201);

    const visitorRes = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Daniel',
        lastName: 'Tetteh',
        email: 'daniel.guest@example.com',
        phoneE164: '+233241234002',
        status: 'visitor',
      });
    expect(visitorRes.status).toBe(201);

    const optOutMemberRes = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Yaw',
        lastName: 'Darko',
        email: 'yaw@gracechapel.org',
        phoneE164: '+233241234003',
        status: 'member',
      });
    expect(optOutMemberRes.status).toBe(201);

    const yawToken = signToken({
      id: optOutMemberRes.body.id,
      email: 'yaw@gracechapel.org',
      role: 'member',
      organization_id: TEST_ANCHOR_ORGANIZATION_ID,
      name: 'Yaw Darko',
    });
    await request(app)
      .put('/api/consents/me')
      .set('Authorization', `Bearer ${yawToken}`)
      .send({ autoCheckin: true, push: true, sms: false, email: true });

    // 3. Create live active service
    const nowMs = Date.now();
    const evtRes = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Sunday Celebration Service',
        date: new Date(nowMs).toISOString().slice(0, 10),
        startTimeIso: new Date(nowMs - 10 * 60_000).toISOString(),
        endTimeIso: new Date(nowMs + 90 * 60_000).toISOString(),
        status: 'active',
      });
    expect(evtRes.status).toBe(201);
    const serviceId = evtRes.body.id;

    // 4. Member checks in -> receives both SMS & Email using member template
    const memCheckin = await request(app)
      .post('/api/live-checkins')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        personId: memberRes.body.id,
        personName: 'Abena Koomson',
        serviceInstanceId: serviceId,
        method: 'usher',
      });
    expect(memCheckin.status).toBe(200);

    expect(
      smsCalls.some(
        (c) =>
          c.recipients.includes('233241234001') &&
          c.message.includes('Welcome Abena to Sunday Celebration Service at Grace Chapel!')
      )
    ).toBe(true);
    expect(
      emailCalls.some(
        (c) =>
          c.to.includes('abena@gracechapel.org') &&
          c.subject.includes('Thank you for worshipping with us') &&
          c.text.includes('Welcome Abena to Sunday Celebration Service')
      )
    ).toBe(true);

    // 5. Duplicate check-in for Abena in the same service must NOT send another message
    const smsCountBeforeRepeat = smsCalls.length;
    const emailCountBeforeRepeat = emailCalls.length;
    const repeatCheckin = await request(app)
      .post('/api/live-checkins')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        personId: memberRes.body.id,
        personName: 'Abena Koomson',
        serviceInstanceId: serviceId,
        method: 'geofence',
      });
    expect(repeatCheckin.status).toBe(200);
    expect(smsCalls.length).toBe(smsCountBeforeRepeat);
    expect(emailCalls.length).toBe(emailCountBeforeRepeat);

    // 6. Visitor checks in -> uses visitor welcome template
    const visitorCheckin = await request(app)
      .post('/api/live-checkins')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        personId: visitorRes.body.id,
        personName: 'Daniel Tetteh',
        serviceInstanceId: serviceId,
        method: 'usher',
      });
    expect(visitorCheckin.status).toBe(200);

    expect(
      smsCalls.some(
        (c) =>
          c.recipients.includes('233241234002') &&
          c.message.includes('Honored to host you Daniel at Sunday Celebration Service (Grace Chapel)!')
      )
    ).toBe(true);
    expect(
      emailCalls.some(
        (c) =>
          c.to.includes('daniel.guest@example.com') &&
          c.subject.includes('Welcome to Sunday Celebration Service') &&
          c.text.includes('Honored to host you Daniel')
      )
    ).toBe(true);

    // 7. Member opted out of SMS -> SMS skipped, Email still sent
    const yawCheckin = await request(app)
      .post('/api/live-checkins')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        personId: optOutMemberRes.body.id,
        personName: 'Yaw Darko',
        serviceInstanceId: serviceId,
        method: 'usher',
      });
    expect(yawCheckin.status).toBe(200);
    expect(smsCalls.some((c) => c.recipients.includes('233241234003'))).toBe(false);
    expect(emailCalls.some((c) => c.to.includes('yaw@gracechapel.org'))).toBe(true);

    // 8. Monitor summary includes checkinWelcomeMessagesSent and dispatch rows
    const monitorRes = await request(app)
      .get('/api/pastoral-care/monitor')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(monitorRes.status).toBe(200);
    expect(monitorRes.body.monitor.stats.checkinWelcomeMessagesSent).toBe(5);
    const dispatches = monitorRes.body.monitor.dispatches;
    expect(
      dispatches.some(
        (d: any) =>
          d.dispatchType === 'checkin_welcome' &&
          d.memberId === optOutMemberRes.body.id &&
          d.channel === 'sms' &&
          d.status === 'skipped_opt_out'
      )
    ).toBe(true);
  });

  it('triggers attendance welcome via GPS geofence and QR check-in, and skips when autoMessageAttendedMembers is paused', async () => {
    const smsCalls: Array<{ recipients: string[]; message: string }> = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes('sms.arkesel.com')) {
        const body = JSON.parse(String(init?.body || '{}'));
        smsCalls.push({
          recipients: Array.isArray(body.recipients) ? body.recipients : [],
          message: String(body.message || ''),
        });
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ status: 'success', data: [{ id: 'sms_geo_1' }] }),
      } as Response;
    }) as unknown as typeof fetch;

    await request(app)
      .post('/api/campus-premise')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        lat: 5.6037,
        lng: -0.187,
        churchName: 'Zion Assembly',
        campusName: 'Main Auditorium',
        innerGeofenceMeters: 150,
        outerGeofenceMeters: 300,
        dwellTimeMinutes: 5,
      });

    await request(app)
      .patch('/api/system-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        churchName: 'Zion Assembly',
        geofenceEnabled: true,
        autoMessageAttendedMembers: true,
        checkinWelcomeChannel: 'sms',
      });

    const mGeoRes = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Kofi',
        lastName: 'Mensah',
        email: 'kofi.geo@zion.org',
        phoneE164: '+233241235001',
        status: 'member',
      });
    expect(mGeoRes.status).toBe(201);

    const mQrRes = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Esi',
        lastName: 'Arthur',
        email: 'esi.qr@zion.org',
        phoneE164: '+233241235002',
        status: 'member',
      });
    expect(mQrRes.status).toBe(201);

    const nowMs = Date.now();
    const evtRes = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Evening Revival',
        date: new Date(nowMs).toISOString().slice(0, 10),
        startTimeIso: new Date(nowMs - 10 * 60_000).toISOString(),
        endTimeIso: new Date(nowMs + 90 * 60_000).toISOString(),
        status: 'active',
      });
    expect(evtRes.status).toBe(201);
    const serviceId = evtRes.body.id;

    // Geofence check-in
    const geoRes = await request(app)
      .post('/api/attendance/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        clientEventId: '22222222-2222-4222-8222-222222222201',
        personId: mGeoRes.body.id,
        personName: 'Kofi Mensah',
        serviceInstanceId: serviceId,
        type: 'enter',
        source: 'geofence',
        lat: 5.6037,
        lng: -0.187,
        accuracyM: 12,
        isMock: false,
        deviceTime: new Date().toISOString(),
      });
    expect(geoRes.status).toBe(200);
    expect(geoRes.body.checkin_recorded).toBe(true);
    expect(
      smsCalls.some(
        (c) =>
          c.recipients.includes('233241235001') &&
          c.message.includes('Evening Revival') &&
          c.message.includes('Zion Assembly')
      )
    ).toBe(true);

    // Fetch QR token and scan check-in
    const qrIssueRes = await request(app)
      .get(`/api/events/${serviceId}/qr`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(qrIssueRes.status).toBe(200);
    const { qrToken } = qrIssueRes.body;

    const esiToken = signToken({
      id: mQrRes.body.id,
      email: 'esi.qr@zion.org',
      role: 'member',
      organization_id: TEST_ANCHOR_ORGANIZATION_ID,
      name: 'Esi Arthur',
    });
    const qrCheckinRes = await request(app)
      .post(`/api/events/${serviceId}/qr-checkin`)
      .set('Authorization', `Bearer ${esiToken}`)
      .send({ qrToken });
    expect(qrCheckinRes.status).toBe(200);
    expect(
      smsCalls.some(
        (c) =>
          c.recipients.includes('233241235002') &&
          c.message.includes('Shalom Esi') &&
          c.message.includes('Evening Revival')
      )
    ).toBe(true);

    // Pause attendance welcomes -> next member check-in does NOT send SMS
    await request(app)
      .patch('/api/system-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ autoMessageAttendedMembers: false });

    const mPausedRes = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Kojo',
        lastName: 'Appiah',
        email: 'kojo@zion.org',
        phoneE164: '+233241235003',
        status: 'member',
      });
    expect(mPausedRes.status).toBe(201);

    const countBeforePause = smsCalls.length;
    await request(app)
      .post('/api/live-checkins')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        personId: mPausedRes.body.id,
        personName: 'Kojo Appiah',
        serviceInstanceId: serviceId,
        method: 'usher',
      });
    expect(smsCalls.length).toBe(countBeforePause);
  });
});
