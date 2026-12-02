import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';
import { computeDashboardAnalytics } from '../src/utils/dashboardAnalytics';
import { validateMemberImportBatch } from '../src/shared/memberImportValidation';
import { isPastoralOfficerOrLeader } from '../src/constants/portfolios';
import { buildAutoAssignAbsenteesPlan } from '../src/utils/settingsConnections';
import type { Person, ServiceInstance, SystemSettings } from '../src/types/ekklesphere';

const baseSettings: SystemSettings = {
  churchName: 'Calvary Temple',
  campusName: 'Main Sanctuary',
  campusAddress: 'Accra, Ghana',
  campusLatitude: 5.6037,
  campusLongitude: -0.187,
  seniorPastor: 'Rev. Mensah',
  contactEmail: 'info@calvary.org',
  contactPhone: '+233240001000',
  timezone: 'Africa/Accra',
  currency: 'GHS',
  outerGeofenceMeters: 150,
  innerGeofenceMeters: 45,
  dwellTimeMinutes: 5,
  serviceWindowBeforeMinutes: 30,
  serviceWindowAfterMinutes: 45,
  bleBeaconRssiThreshold: -82,
  driveByProtection: true,
  absenteeThresholdServices: 2,
  firstTimerFollowupHours: 24,
  autoAssignCellLeaders: true,
  autoMessageAbsentMembers: false,
  absentMemberMessageChannel: 'sms',
  absentMemberMessageTemplate: 'We missed you at service.',
  autoSendLeaderCareReminders: false,
  requireExplicitConsent: false,
  auditLogRetentionDays: 90,
  smsGatewayProvider: 'Arkesel SMS',
  smsSenderId: 'CALVARY',
  emailFromAddress: 'noreply@calvary.org',
  emailSenderName: 'Calvary Temple',
  enablePushNotifications: true,
  customGroupCategories: [],
};

const baseService: ServiceInstance = {
  id: 'svc-status-1',
  serviceId: 'svc-def-1',
  campusId: 'campus-1',
  name: 'Sunday Morning Worship',
  date: '2026-12-06',
  startsAt: '09:00',
  endsAt: '12:00',
  status: 'open',
  expectedAttendance: 20,
};

function makePerson(
  overrides: Partial<Person> & { id: string; firstName: string; lastName: string }
): Person {
  return {
    tenantId: TEST_ANCHOR_ORGANIZATION_ID,
    avatarInitials: `${overrides.firstName[0]}${overrides.lastName[0]}`.toUpperCase(),
    joinedOn: '2026-01-01',
    phoneE164: '+233240000000',
    status: 'member',
    autoCheckinOptedIn: true,
    consecutiveAbsences: 0,
    groupName: 'General Congregation',
    homeCellGroup: 'General Congregation',
    ...overrides,
  };
}

describe('Member Lifecycle Status Separation (Active, Inactive, Backsliders, Stopped Church)', () => {
  const adminToken = signToken({
    id: 'usr-status-admin-1',
    email: 'admin@ekklesphere.church',
    role: 'admin',
    designation: 'Administrator',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Church Administrator',
  });

  beforeEach(() => {
    platformStore.resetForTests();
  });

  it('persists active, visitor, inactive, backslider, and stopped statuses across CRUD and rejects unknown values', async () => {
    const statuses = ['member', 'visitor', 'inactive', 'backslider', 'stopped'] as const;
    const createdIds: Record<string, string> = {};

    for (let i = 0; i < statuses.length; i++) {
      const st = statuses[i];
      const res = await request(app)
        .post('/api/members')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: `Person${i}`,
          lastName: st.toUpperCase(),
          phoneE164: `+23324555000${i}`,
          email: `person.${st}@ekklesphere.church`,
          status: st,
          groupName: 'Grace Cell',
        });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe(st);
      createdIds[st] = res.body.id;
    }

    const listRes = await request(app)
      .get('/api/members')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    const list = listRes.body as Person[];

    for (const st of statuses) {
      const found = list.find((m) => m.id === createdIds[st]);
      expect(found?.status).toBe(st);
    }

    // Update Active Member -> Stopped Church -> Backslider -> Active Member
    const toStopped = await request(app)
      .put(`/api/members/${createdIds.member}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'stopped' });
    expect(toStopped.status).toBe(200);
    expect(toStopped.body.status).toBe('stopped');

    const toBackslider = await request(app)
      .put(`/api/members/${createdIds.member}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'backslider' });
    expect(toBackslider.status).toBe(200);
    expect(toBackslider.body.status).toBe('backslider');

    const backToActive = await request(app)
      .put(`/api/members/${createdIds.member}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'member' });
    expect(backToActive.status).toBe(200);
    expect(backToActive.body.status).toBe('member');

    // Invalid status rejected with 400
    const badCreate = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Invalid',
        lastName: 'Status',
        phoneE164: '+233245559999',
        status: 'not_a_real_status',
      });
    expect(badCreate.status).toBe(400);
    expect(badCreate.body.error).toBe('validation_error');

    const badUpdate = await request(app)
      .put(`/api/members/${createdIds.member}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'bogus_status' });
    expect(badUpdate.status).toBe(400);
    expect(badUpdate.body.error).toBe('validation_error');
  });

  it('excludes inactive, backslider, stopped, and visitor records from regular absence sweep increments', async () => {
    const createOne = async (firstName: string, status: string, phoneSuffix: string) => {
      const r = await request(app)
        .post('/api/members')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName,
          lastName: 'Tester',
          phoneE164: `+2332477700${phoneSuffix}`,
          status,
          groupName: 'Grace Cell',
        });
      expect(r.status).toBe(201);
      return r.body as Person;
    };

    const active = await createOne('Active', 'member', '01');
    const inactive = await createOne('Inactive', 'inactive', '02');
    const backslider = await createOne('Backslider', 'backslider', '03');
    const stopped = await createOne('Stopped', 'stopped', '04');
    const visitor = await createOne('Visitor', 'visitor', '05');

    const nowMs = Date.now();
    const svcRes = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Sunday Morning Worship',
        date: new Date(nowMs).toISOString().slice(0, 10),
        startTimeIso: new Date(nowMs - 90 * 60_000).toISOString(),
        endTimeIso: new Date(nowMs - 10 * 60_000).toISOString(),
        status: 'closed',
      });
    expect(svcRes.status).toBe(201);

    const sweepRes = await request(app)
      .post('/api/pastoral-care/run-absence-sweep')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ eventId: svcRes.body.id, force: true });
    expect(sweepRes.status).toBe(200);

    const membersRes = await request(app)
      .get('/api/members')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(membersRes.status).toBe(200);
    const updated = membersRes.body as Person[];

    expect(updated.find((m) => m.id === active.id)?.consecutiveAbsences).toBe(1);
    expect(updated.find((m) => m.id === inactive.id)?.consecutiveAbsences || 0).toBe(0);
    expect(updated.find((m) => m.id === backslider.id)?.consecutiveAbsences || 0).toBe(0);
    expect(updated.find((m) => m.id === stopped.id)?.consecutiveAbsences || 0).toBe(0);
    expect(updated.find((m) => m.id === visitor.id)?.consecutiveAbsences || 0).toBe(0);
  });

  it('targets active, inactive, backsliders, and stopped church audiences separately in broadcasts', async () => {
    const baselineRes = await request(app)
      .get('/api/members')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(baselineRes.status).toBe(200);
    const baselineList = baselineRes.body as Person[];
    const baselineActive = baselineList.filter((m) => m.status === 'member').length;
    const baselineInactive = baselineList.filter((m) => m.status === 'inactive').length;
    const baselineBackslider = baselineList.filter((m) => m.status === 'backslider').length;
    const baselineStopped = baselineList.filter((m) => m.status === 'stopped').length;

    const cohorts = [
      { firstName: 'Act', status: 'member', suffix: '11' },
      { firstName: 'ActTwo', status: 'member', suffix: '12' },
      { firstName: 'Inact', status: 'inactive', suffix: '13' },
      { firstName: 'Back', status: 'backslider', suffix: '14' },
      { firstName: 'Stop', status: 'stopped', suffix: '15' },
      { firstName: 'Guest', status: 'visitor', suffix: '16' },
    ];

    for (const c of cohorts) {
      const r = await request(app)
        .post('/api/members')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: c.firstName,
          lastName: 'Member',
          phoneE164: `+2332488800${c.suffix}`,
          status: c.status,
        });
      expect(r.status).toBe(201);
    }

    const sendAudience = (audience: string) =>
      request(app)
        .post('/api/communications/broadcast')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          channel: 'push',
          audience,
          subject: 'Pastoral Check-in',
          body: 'Checking in on your wellbeing this week.',
        });

    const activeRes = await sendAudience('active');
    expect(activeRes.status).toBe(200);
    expect(activeRes.body.matchedMembersCount).toBe(baselineActive + 2);

    const inactiveRes = await sendAudience('inactive');
    expect(inactiveRes.status).toBe(200);
    expect(inactiveRes.body.matchedMembersCount).toBe(baselineInactive + 1);

    const backsliderRes = await sendAudience('backsliders');
    expect(backsliderRes.status).toBe(200);
    expect(backsliderRes.body.matchedMembersCount).toBe(baselineBackslider + 1);

    const stoppedRes = await sendAudience('stopped');
    expect(stoppedRes.status).toBe(200);
    expect(stoppedRes.body.matchedMembersCount).toBe(baselineStopped + 1);
  });

  it('computes separated dashboard analytics metrics, CSV import status parsing, and pastoral officer/auto-care exclusions', () => {
    const members: Person[] = [
      makePerson({
        id: 'm1',
        firstName: 'Kofi',
        lastName: 'Active',
        status: 'member',
        officerName: 'Elder',
        consecutiveAbsences: 3,
      }),
      makePerson({
        id: 'm2',
        firstName: 'Ama',
        lastName: 'Visitor',
        status: 'visitor',
        consecutiveAbsences: 3,
      }),
      makePerson({
        id: 'm3',
        firstName: 'Yaw',
        lastName: 'Inactive',
        status: 'inactive',
        officerName: 'Elder',
        consecutiveAbsences: 4,
      }),
      makePerson({
        id: 'm4',
        firstName: 'Abena',
        lastName: 'Backslider',
        status: 'backslider',
        officerName: 'Pastor',
        consecutiveAbsences: 5,
      }),
      makePerson({
        id: 'm5',
        firstName: 'Kojo',
        lastName: 'Stopped',
        status: 'stopped',
        officerName: 'Deacon',
        consecutiveAbsences: 6,
      }),
      makePerson({
        id: 'm6',
        firstName: 'Efua',
        lastName: 'Moved',
        status: 'transferred',
        consecutiveAbsences: 0,
      }),
    ];

    const analytics = computeDashboardAnalytics({
      members,
      attendanceRecords: [],
      services: [baseService],
      currentService: baseService,
      churchGroups: [],
      followupTasks: [],
      donations: [],
      systemSettings: baseSettings,
    });

    expect(analytics.membership.totalMembers).toBe(6);
    expect(analytics.membership.activeStatusCount).toBe(1);
    expect(analytics.membership.visitorsCount).toBe(1);
    expect(analytics.membership.inactiveMembersCount).toBe(1);
    expect(analytics.membership.backslidersCount).toBe(1);
    expect(analytics.membership.stoppedChurchCount).toBe(1);
    expect(analytics.membership.transferredDeceasedCount).toBe(1);
    expect(analytics.membership.inactiveCount).toBe(4);

    // Officers exclude disengaged members (inactive, backslider, stopped)
    expect(isPastoralOfficerOrLeader(members[0])).toBe(true);
    expect(isPastoralOfficerOrLeader(members[2])).toBe(false);
    expect(isPastoralOfficerOrLeader(members[3])).toBe(false);
    expect(isPastoralOfficerOrLeader(members[4])).toBe(false);

    // Auto-assign absentees plan skips disengaged statuses (inactive, backslider, stopped)
    const carePlan = buildAutoAssignAbsenteesPlan({
      members,
      churchGroups: [],
      existingTasks: [],
      systemSettings: baseSettings,
      fallbackActorName: 'Admin',
    });
    expect(carePlan.map((p) => p.personId)).toEqual(['m1', 'm2']);

    // CSV validation parses STATUS values & warns cleanly on unknown values
    const batch = validateMemberImportBatch(
      [
        { 'FIRST NAME': 'One', LASTNAME: 'Active', 'PHONE NUMBER': '0241000001', STATUS: 'Active Member' },
        { 'FIRST NAME': 'Two', LASTNAME: 'Inact', 'PHONE NUMBER': '0241000002', STATUS: 'Inactive' },
        { 'FIRST NAME': 'Three', LASTNAME: 'Back', 'PHONE NUMBER': '0241000003', STATUS: 'Backslider' },
        { 'FIRST NAME': 'Four', LASTNAME: 'Stop', 'PHONE NUMBER': '0241000004', STATUS: 'Stopped Church' },
        { 'FIRST NAME': 'Five', LASTNAME: 'Unknown', 'PHONE NUMBER': '0241000005', STATUS: 'mystery_tag' },
      ],
      []
    );

    expect(batch.rows[0].data.status).toBe('member');
    expect(batch.rows[1].data.status).toBe('inactive');
    expect(batch.rows[2].data.status).toBe('backslider');
    expect(batch.rows[3].data.status).toBe('stopped');
    expect(batch.rows[4].data.status).toBe('member');
    expect(batch.rows[4].warnings.some((w) => w.includes('Unrecognized membership status'))).toBe(true);
  });
});
