import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';
import { canCollectVisitorDataPortfolio } from '../src/constants/portfolios';
import { isSafeAppRouteTarget } from '../src/utils/authRoute';
import { resolveRouteSeo } from '../src/shared/seoConfig';

describe('Visitation Team, First-Timer Capture & Public QR Connect Card', () => {
  const adminToken = signToken({
    id: 'usr-visit-admin-1',
    email: 'admin@ekklesphere.church',
    role: 'admin',
    designation: 'Administrator',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Church Admin',
  });

  const usherToken = signToken({
    id: 'usr-visit-usher-1',
    email: 'usher@ekklesphere.church',
    role: 'usher',
    designation: 'Usher',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Door Usher',
  });

  const groupLeaderToken = signToken({
    id: 'usr-visit-leader-1',
    email: 'leader@ekklesphere.church',
    role: 'group_leader',
    designation: 'Cell Leader',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Cell Leader',
  });

  const visitationMemberToken = signToken({
    id: 'usr-visit-team-1',
    email: 'visit@ekklesphere.church',
    role: 'member',
    designation: 'Visitation Team',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Ama Visitation',
  });

  const regularMemberToken = signToken({
    id: 'usr-regular-member-1',
    email: 'member@ekklesphere.church',
    role: 'member',
    designation: 'Member',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Regular Member',
  });

  beforeEach(() => {
    platformStore.resetForTests();
  });

  it('recognizes visitation/outreach/welcome portfolios and /connect routes & SEO', () => {
    expect(canCollectVisitorDataPortfolio('Visitation Team')).toBe(true);
    expect(canCollectVisitorDataPortfolio('Evangelism & Outreach')).toBe(true);
    expect(canCollectVisitorDataPortfolio('Welcome Team')).toBe(true);
    expect(canCollectVisitorDataPortfolio('Choir')).toBe(false);

    expect(isSafeAppRouteTarget('/connect')).toBe(true);
    expect(isSafeAppRouteTarget('/connect/grace-chapel')).toBe(true);

    const seo = resolveRouteSeo('/connect/grace-chapel', '');
    expect(seo.title).toContain('Visitor Connect Card');
    expect(seo.robots).toBe('index, follow');
    expect(seo.canonicalPath).toBe('/connect/grace-chapel');
  });

  it('serves GET /api/public/connect-card without authentication', async () => {
    const res = await request(app).get('/api/public/connect-card');
    expect(res.status).toBe(200);
    expect(res.body.organizationId).toBeTruthy();
    expect(res.body.churchName).toBeTruthy();
    expect(Array.isArray(res.body.groups)).toBe(true);
  });

  it('accepts POST /api/public/connect-card and creates visitor + first_timer follow-up task', async () => {
    const res = await request(app).post('/api/public/connect-card').send({
      firstName: 'Akosua',
      lastName: 'Mensah',
      phone: '+233244556677',
      email: 'akosua.visitor@example.com',
      gender: 'female',
      howHeard: 'House-to-house / Street visitation',
      invitedBy: 'Brother Kojo',
      placeOfResidence: 'East Legon, Accra',
      specificLocation: 'Opposite Total Filling Station',
      preferredVisitTime: 'Saturday morning',
      prayerRequest: 'Prayer for family peace',
      visitNotes: 'Eager to join a home cell',
      checkInNow: false,
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.visitor?.id).toBeTruthy();
    expect(res.body.visitor?.firstName).toBe('Akosua');

    const membersRes = await request(app)
      .get('/api/members')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(membersRes.status).toBe(200);
    const created = (membersRes.body.members || membersRes.body || []).find(
      (m: any) => String(m.id) === String(res.body.visitor.id)
    );
    expect(created).toBeTruthy();
    expect(created.status).toBe('visitor');
    expect(created.visitChannel).toBe('qr_connect_card');
    expect(created.placeOfResidence).toBe('East Legon, Accra');
    expect(created.prayerRequest).toBe('Prayer for family peace');

    const tasks = await platformStore.listFollowupTasks(TEST_ANCHOR_ORGANIZATION_ID);
    const matchingTask = tasks.find(
      (t: any) =>
        String(t.personId) === String(res.body.visitor.id) &&
        t.reason === 'first_timer'
    );
    expect(matchingTask).toBeTruthy();
  });

  it('allows usher, group_leader, visitation portfolio member, and admin on POST /api/visitors/capture and rejects regular member', async () => {
    const basePayload = {
      firstName: 'Kofi',
      lastName: 'Boateng',
      phone: '+233241112233',
      placeOfResidence: 'Spintex Road',
      specificLocation: 'Behind Palace Mall',
      visitChannel: 'visitation_team',
      checkInNow: false,
    };

    const blockedRes = await request(app)
      .post('/api/visitors/capture')
      .set('Authorization', `Bearer ${regularMemberToken}`)
      .send(basePayload);
    expect(blockedRes.status).toBe(403);

    const usherRes = await request(app)
      .post('/api/visitors/capture')
      .set('Authorization', `Bearer ${usherToken}`)
      .send({ ...basePayload, phone: '+233241112234', visitChannel: 'usher_desk' });
    expect(usherRes.status).toBe(201);
    expect(usherRes.body.success).toBe(true);

    const leaderRes = await request(app)
      .post('/api/visitors/capture')
      .set('Authorization', `Bearer ${groupLeaderToken}`)
      .send({ ...basePayload, phone: '+233241112235', visitChannel: 'group_leader' });
    expect(leaderRes.status).toBe(201);
    expect(leaderRes.body.success).toBe(true);

    const teamRes = await request(app)
      .post('/api/visitors/capture')
      .set('Authorization', `Bearer ${visitationMemberToken}`)
      .send({ ...basePayload, phone: '+233241112236', visitChannel: 'visitation_team' });
    expect(teamRes.status).toBe(201);
    expect(teamRes.body.success).toBe(true);

    const adminRes = await request(app)
      .post('/api/visitors/capture')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...basePayload, phone: '+233241112237', visitChannel: 'admin' });
    expect(adminRes.status).toBe(201);
    expect(adminRes.body.success).toBe(true);
  });

  it('includes /connect in /robots.txt and /sitemap.xml', async () => {
    const robotsRes = await request(app).get('/robots.txt').set('Host', 'ekklesphere.example');
    expect(robotsRes.status).toBe(200);
    expect(robotsRes.text).toContain('Allow: /connect');

    const sitemapRes = await request(app).get('/sitemap.xml').set('Host', 'ekklesphere.example');
    expect(sitemapRes.status).toBe(200);
    expect(sitemapRes.text).toContain('/connect');
  });
});
