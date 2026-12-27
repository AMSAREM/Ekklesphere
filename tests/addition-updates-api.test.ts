import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';

describe('Member & Visitor Addition Updates API', () => {
  const adminToken = signToken({
    id: 'usr-updates-admin',
    email: 'admin@ekklesphere.church',
    role: 'admin',
    designation: 'Administrator',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Church Admin',
  });

  const usherToken = signToken({
    id: 'usr-updates-usher',
    email: 'usher@ekklesphere.church',
    role: 'usher',
    designation: 'Usher',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Door Usher',
  });

  const regularMemberToken = signToken({
    id: 'usr-updates-member',
    email: 'member@ekklesphere.church',
    role: 'member',
    designation: 'Choir',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Regular Member',
  });

  beforeEach(() => {
    platformStore.resetForTests();
  });

  it('logs member.added and visitor.added when registering via POST /api/members', async () => {
    const memberRes = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Kofi',
        lastName: 'Boateng',
        phoneE164: '+233244112233',
        groupName: 'Grace Cell',
        status: 'member',
      });
    expect(memberRes.status).toBe(201);

    const visitorRes = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Akua',
        lastName: 'Owusu',
        phoneE164: '+233244998877',
        status: 'visitor',
      });
    expect(visitorRes.status).toBe(201);

    const logsRes = await request(app)
      .get('/api/system-settings/audit-logs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(logsRes.status).toBe(200);
    const actions = (logsRes.body.auditLogs || []).map((l: any) => l.action);
    expect(actions).toContain('member.added');
    expect(actions).toContain('visitor.added');

    const memberLog = logsRes.body.auditLogs.find((l: any) => l.targetId === memberRes.body.id);
    expect(memberLog?.action).toBe('member.added');
    expect(memberLog?.metadata?.fullName).toBe('Kofi Boateng');
  });

  it('captures visitors on POST /api/visitors/capture, blocks regular members, and records visitor.added', async () => {
    const blocked = await request(app)
      .post('/api/visitors/capture')
      .set('Authorization', `Bearer ${regularMemberToken}`)
      .send({ fullName: 'Blocked Guest', phone: '+233201112223' });
    expect(blocked.status).toBe(403);

    const captured = await request(app)
      .post('/api/visitors/capture')
      .set('Authorization', `Bearer ${usherToken}`)
      .send({
        fullName: 'Efua Mensah',
        phone: '+233244334455',
        invitedBy: 'Elder Yaw',
        howHeard: 'Friend invited me',
        checkInNow: false,
      });
    expect(captured.status).toBe(201);
    expect(captured.body.visitor?.id).toBeTruthy();

    const logsRes = await request(app)
      .get('/api/system-settings/audit-logs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(logsRes.status).toBe(200);
    const visLog = (logsRes.body.auditLogs || []).find(
      (l: any) => l.targetId === captured.body.visitor.id
    );
    expect(visLog?.action).toBe('visitor.added');
    expect(visLog?.metadata?.invitedBy).toBe('Elder Yaw');
  });

  it('persists public QR Connect Card submissions and records visitor.added audit updates', async () => {
    const cfgRes = await request(app).get('/api/public/connect-card');
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.body.organizationId).toBeTruthy();

    const submitRes = await request(app).post('/api/public/connect-card').send({
      fullName: 'Nana Adwoa',
      phone: '+233551234567',
      howHeard: 'QR Connect Card',
      checkInNow: false,
    });
    expect(submitRes.status).toBe(201);
    expect(submitRes.body.visitor?.id).toBeTruthy();

    const logsRes = await request(app)
      .get('/api/system-settings/audit-logs')
      .set('Authorization', `Bearer ${adminToken}`);
    const qrLog = (logsRes.body.auditLogs || []).find(
      (l: any) => l.targetId === submitRes.body.visitor.id
    );
    expect(qrLog?.action).toBe('visitor.added');
    expect(qrLog?.metadata?.visitChannel).toBe('qr_connect_card');
  });

  it('logs visitor.updated and visitor.converted via PUT /api/members/:id', async () => {
    const captured = await request(app)
      .post('/api/visitors/capture')
      .set('Authorization', `Bearer ${usherToken}`)
      .send({
        fullName: 'Serwaa Kyei',
        phone: '+233249876543',
        howHeard: 'Social media',
        checkInNow: false,
      });
    expect(captured.status).toBe(201);
    const visitorId = captured.body.visitor.id;

    const updateRes = await request(app)
      .put(`/api/members/${visitorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ invitedBy: 'Deaconess Abena', prayerRequest: 'Guidance' });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.invitedBy).toBe('Deaconess Abena');

    const promoteRes = await request(app)
      .put(`/api/members/${visitorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'member', dateOfMembership: '2026-12-27' });
    expect(promoteRes.status).toBe(200);
    expect(promoteRes.body.status).toBe('member');

    const logsRes = await request(app)
      .get('/api/system-settings/audit-logs')
      .set('Authorization', `Bearer ${adminToken}`);
    const actions = (logsRes.body.auditLogs || [])
      .filter((l: any) => l.targetId === visitorId)
      .map((l: any) => l.action);
    expect(actions).toContain('visitor.added');
    expect(actions).toContain('visitor.updated');
    expect(actions).toContain('visitor.converted');
  });

  it('maps Supabase members row timestamps and visitor custom_attributes accurately', () => {
    const mapped = (platformStore as any).mapSupabaseMemberRow(TEST_ANCHOR_ORGANIZATION_ID, {
      id: '11111111-1111-4111-8111-111111111111',
      organization_id: TEST_ANCHOR_ORGANIZATION_ID,
      first_name: 'Ama',
      last_name: 'Osei',
      phone_e164: '+233241234567',
      status: 'active',
      role: 'member',
      joined_at: '2026-11-15T09:30:00.000Z',
      created_at: '2026-11-15T09:30:00.000Z',
      custom_attributes: {
        memberStatus: 'visitor',
        howHeard: 'QR Connect Card',
        invitedBy: 'Brother Kojo',
        visitChannel: 'qr_connect_card',
        collectedBy: 'Visitor Connect Card (QR)',
        prayerRequest: 'Family blessing',
        preferredVisitTime: 'Saturday afternoon',
      },
    });

    expect(mapped.status).toBe('visitor');
    expect(mapped.joinedOn).toBe('2026-11-15');
    expect(mapped.createdAt).toBe('2026-11-15T09:30:00.000Z');
    expect(mapped.howHeard).toBe('QR Connect Card');
    expect(mapped.invitedBy).toBe('Brother Kojo');
    expect(mapped.visitChannel).toBe('qr_connect_card');
    expect(mapped.collectedBy).toBe('Visitor Connect Card (QR)');
    expect(mapped.prayerRequest).toBe('Family blessing');
    expect(mapped.preferredVisitTime).toBe('Saturday afternoon');
  });
});
