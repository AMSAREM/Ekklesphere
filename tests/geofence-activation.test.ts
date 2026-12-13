import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';

describe('Church Geofence Activation, Pause & Web GPS Attribution', () => {
  beforeEach(() => {
    platformStore.resetForTests();
  });

  it('starts unconfigured, activates on premise pin, pauses cleanly without losing coordinates, and attributes web GPS check-ins to geofence when reactivated', async () => {
    const regRes = await request(app)
      .post('/api/auth/register-organisation')
      .set('X-Forwarded-For', '10.44.1.1')
      .send({
        organizationName: 'Grace Sanctuary',
        orgType: 'church',
        city: 'Accra',
        country: 'Ghana',
        adminFirstName: 'Campus',
        adminLastName: 'Admin',
        email: 'admin@gracesanctuary.org',
        password: 'StrongPassword#2026',
      });
    expect(regRes.status).toBe(201);
    const adminToken = regRes.body.token as string;
    const orgId = regRes.body.organization?.id as string;

    const memberToken = signToken({
      id: 'm-geo-member-1',
      email: 'member@gracesanctuary.org',
      role: 'member',
      name: 'Akua Mensah',
      organization_id: orgId,
      tenant_id: orgId,
    });

    // 1. Fresh organization premise starts unconfigured & inactive
    const initialPremise = await request(app)
      .get('/api/campus-premise')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(initialPremise.status).toBe(200);
    expect(initialPremise.body.configured).toBe(false);
    expect(initialPremise.body.active).toBe(false);

    // 2. Pinning coordinates automatically activates the church geofence
    const pinRes = await request(app)
      .post('/api/campus-premise')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        lat: 5.6037,
        lng: -0.1870,
        churchName: 'Grace Sanctuary',
        campusName: 'Main Auditorium',
        innerGeofenceMeters: 100,
        outerGeofenceMeters: 300,
        dwellTimeMinutes: 5,
      });

    expect(pinRes.status).toBe(200);
    expect(pinRes.body.configured).toBe(true);
    expect(pinRes.body.geofenceEnabled).toBe(true);
    expect(pinRes.body.active).toBe(true);
    expect(pinRes.body.premiseSettings.geofenceEnabled).toBe(true);

    // 3. Create an open scheduled service today so accepted GPS signals record live check-ins
    const today = new Date().toISOString().slice(0, 10);
    const serviceRes = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Sunday Morning Worship',
        date: today,
        startsAt: '00:00',
        endsAt: '23:59',
        status: 'active',
      });
    expect(serviceRes.status).toBe(201);
    const serviceId = serviceRes.body.id;

    try {
      // 4. Pausing geofence preserves pinned coordinates while marking geofence inactive
      const pauseRes = await request(app)
        .put('/api/system-settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ geofenceEnabled: false });

      expect(pauseRes.status).toBe(200);
      expect(pauseRes.body.settings.geofenceEnabled).toBe(false);
      expect(pauseRes.body.settings.campusLatitude).toBe(5.6037);
      expect(pauseRes.body.settings.campusLongitude).toBe(-0.1870);

      const pausedPremise = await request(app)
        .get('/api/campus-premise')
        .set('Authorization', `Bearer ${memberToken}`);
      expect(pausedPremise.status).toBe(200);
      expect(pausedPremise.body.configured).toBe(true);
      expect(pausedPremise.body.geofenceEnabled).toBe(false);
      expect(pausedPremise.body.active).toBe(false);

      // 5. Geofence and Web GPS arrival events are blocked with GEOFENCE_PAUSED while paused
      const pausedGeoAttempt = await request(app)
        .post('/api/attendance/events')
        .set('Authorization', `Bearer ${memberToken}`)
        .send({
          clientEventId: '11111111-1111-4111-8111-111111111101',
          type: 'enter',
          source: 'geofence',
          lat: 5.6037,
          lng: -0.1870,
          accuracyM: 12,
          deviceTime: new Date().toISOString(),
        });
      expect(pausedGeoAttempt.status).toBe(200);
      expect(pausedGeoAttempt.body.status).toBe('rejected');
      expect(pausedGeoAttempt.body.flag_reasons).toContain('geofence_paused');
      expect(pausedGeoAttempt.body.checkin_blocked_reason).toBe('GEOFENCE_PAUSED');

      const pausedWebAttempt = await request(app)
        .post('/api/attendance/events')
        .set('Authorization', `Bearer ${memberToken}`)
        .send({
          clientEventId: '11111111-1111-4111-8111-111111111102',
          type: 'enter',
          source: 'web',
          lat: 5.6037,
          lng: -0.1870,
          accuracyM: 12,
          serviceInstanceId: serviceId,
          deviceTime: new Date().toISOString(),
        });
      expect(pausedWebAttempt.status).toBe(200);
      expect(pausedWebAttempt.body.status).toBe('rejected');
      expect(pausedWebAttempt.body.flag_reasons).toContain('geofence_paused');
      expect(pausedWebAttempt.body.checkin_blocked_reason).toBe('GEOFENCE_PAUSED');

      // 6. Reactivate geofence via settings and verify web GPS check-in is attributed to 'geofence'
      const reactivateRes = await request(app)
        .put('/api/system-settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ geofenceEnabled: true });

      expect(reactivateRes.status).toBe(200);
      expect(reactivateRes.body.settings.geofenceEnabled).toBe(true);

      const activePremise = await request(app)
        .get('/api/campus-premise')
        .set('Authorization', `Bearer ${memberToken}`);
      expect(activePremise.status).toBe(200);
      expect(activePremise.body.configured).toBe(true);
      expect(activePremise.body.geofenceEnabled).toBe(true);
      expect(activePremise.body.active).toBe(true);

      const webCheckinRes = await request(app)
        .post('/api/attendance/events')
        .set('Authorization', `Bearer ${memberToken}`)
        .send({
          clientEventId: '11111111-1111-4111-8111-111111111103',
          type: 'enter',
          source: 'web',
          personId: 'm-geo-member-1',
          personName: 'Akua Mensah',
          lat: 5.6037,
          lng: -0.1870,
          accuracyM: 10,
          serviceInstanceId: serviceId,
          deviceTime: new Date().toISOString(),
        });

      expect(webCheckinRes.status).toBe(200);
      expect(webCheckinRes.body.status).toBe('accepted');
      expect(webCheckinRes.body.checkin_recorded).toBe(true);

      const checkinsRes = await request(app)
        .get('/api/live-checkins')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(checkinsRes.status).toBe(200);
      const recorded = (checkinsRes.body as any[]).find(
        (c) => c.personId === 'm-geo-member-1' && c.serviceInstanceId === serviceId
      );
      expect(recorded).toBeDefined();
      expect(recorded.method).toBe('geofence');
    } finally {
      await request(app)
        .delete(`/api/events/${encodeURIComponent(serviceId)}`)
        .set('Authorization', `Bearer ${adminToken}`);
    }
  });

  it('defaults geofence autoCheckinOptedIn to true for founders, staff, and members while honoring explicit opt-out', async () => {
    const regRes = await request(app)
      .post('/api/auth/register-organisation')
      .set('X-Forwarded-For', '10.44.1.9')
      .send({
        organizationName: 'Covenant Chapel',
        orgType: 'church',
        city: 'Kumasi',
        country: 'Ghana',
        adminFirstName: 'Founder',
        adminLastName: 'Pastor',
        email: 'founder@covenantchapel.org',
        password: 'StrongPassword#2026',
      });
    expect(regRes.status).toBe(201);
    const adminToken = regRes.body.token as string;

    // Create a staff pastor via /api/users/credentials
    const staffRes = await request(app)
      .post('/api/users/credentials')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: 'Associate Grace',
        email: 'assoc@covenantchapel.org',
        role: 'pastor',
        designation: 'Associate Pastor',
        password: 'PastorPassword#2026',
      });
    expect(staffRes.status).toBe(201);

    // Self-register a congregation member
    const memberRegRes = await request(app)
      .post('/api/auth/register')
      .set('X-Forwarded-For', '10.44.1.10')
      .send({
        firstName: 'Kofi',
        lastName: 'Boateng',
        email: 'kofi@covenantchapel.org',
        password: 'MemberPassword#2026',
        organizationId: regRes.body.organization.id,
      });
    expect(memberRegRes.status).toBe(201);
    const memberToken = memberRegRes.body.token as string;

    // Everyone in the directory defaults to autoCheckinOptedIn: true
    const membersRes = await request(app)
      .get('/api/members')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(membersRes.status).toBe(200);
    const membersList = membersRes.body as any[];
    expect(membersList.length).toBeGreaterThanOrEqual(3);
    for (const m of membersList) {
      expect(m.autoCheckinOptedIn).toBe(true);
    }

    // Member consents endpoint starts with autoCheckin: true
    const consentGetRes = await request(app)
      .get('/api/consents/me')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(consentGetRes.status).toBe(200);
    expect(consentGetRes.body.consents?.autoCheckin).toBe(true);

    // Explicit opt-out updates both consents and member profile
    const optOutRes = await request(app)
      .put('/api/consents/me')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ autoCheckin: false, push: true, sms: false, email: true });
    expect(optOutRes.status).toBe(200);
    expect(optOutRes.body.consents?.autoCheckin).toBe(false);

    const updatedMembersRes = await request(app)
      .get('/api/members')
      .set('Authorization', `Bearer ${adminToken}`);
    const kofi = (updatedMembersRes.body as any[]).find(
      (m) => m.email === 'kofi@covenantchapel.org'
    );
    expect(kofi?.autoCheckinOptedIn).toBe(false);
  });
});
