import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../server.ts';
import { signToken } from '../lib/auth.ts';
import { platformStore } from '../src/server/platformStore.ts';
import { prayerStore } from '../src/server/prayerStore.ts';
import { computeConsecutiveStreak, getTodayIsoLocal } from '../src/shared/prayer.ts';

describe('Ekklesphere Prayer Booth & Prayer Closet', () => {
  const orgA = '44444444-4444-4444-8444-444444444444';
  const orgB = '55555555-5555-4555-8555-555555555555';

  const aliceToken = signToken({
    id: 'usr-prayer-alice',
    email: 'alice.secret@cityofdavid.test',
    name: 'Alice Mensah',
    role: 'member',
    organization_id: orgA,
    tenant_id: orgA,
  });

  const bobToken = signToken({
    id: 'usr-prayer-bob',
    email: 'bob@cityofdavid.test',
    name: 'Bob Owusu',
    role: 'member',
    organization_id: orgA,
    tenant_id: orgA,
  });

  const pastorToken = signToken({
    id: 'usr-prayer-pastor',
    email: 'pastor@cityofdavid.test',
    name: 'Pastor Prince',
    role: 'pastor',
    organization_id: orgA,
    tenant_id: orgA,
  });

  const adminToken = signToken({
    id: 'usr-prayer-admin',
    email: 'admin@cityofdavid.test',
    name: 'Church Admin',
    role: 'admin',
    organization_id: orgA,
    tenant_id: orgA,
  });

  const orgBAdminToken = signToken({
    id: 'usr-prayer-orgb-admin',
    email: 'admin@otherchurch.test',
    name: 'Other Admin',
    role: 'admin',
    organization_id: orgB,
    tenant_id: orgB,
  });

  const orgBMemberToken = signToken({
    id: 'usr-prayer-orgb-member',
    email: 'member@otherchurch.test',
    name: 'Other Member',
    role: 'member',
    organization_id: orgB,
    tenant_id: orgB,
  });

  beforeAll(async () => {
    await platformStore.createOrganization({
      id: orgA,
      name: 'City of David Prayer Test',
      slug: 'city-of-david-prayer-test',
      autoIssueTrial: true,
    });
    await platformStore.createOrganization({
      id: orgB,
      name: 'Other Church Prayer Test',
      slug: 'other-church-prayer-test',
      autoIssueTrial: true,
    });
  });

  beforeEach(() => {
    prayerStore.resetForTests();
  });

  it('computes consecutive devotional reading streaks accurately', () => {
    expect(computeConsecutiveStreak([], '2026-12-30')).toBe(0);
    expect(computeConsecutiveStreak(['2026-12-30'], '2026-12-30')).toBe(1);
    expect(
      computeConsecutiveStreak(['2026-12-28', '2026-12-29', '2026-12-30'], '2026-12-30')
    ).toBe(3);
    // Yesterday counts if today isn't read yet
    expect(computeConsecutiveStreak(['2026-12-28', '2026-12-29'], '2026-12-30')).toBe(2);
    // Gap breaks streak
    expect(computeConsecutiveStreak(['2026-12-26', '2026-12-27', '2026-12-30'], '2026-12-30')).toBe(1);
    // Duplicate dates handled cleanly
    expect(
      computeConsecutiveStreak(['2026-12-29', '2026-12-29', '2026-12-30'], '2026-12-30')
    ).toBe(2);
  });

  it('hides member identity and contact info by default on pastors_only requests until explicitly approved', async () => {
    // Alice submits a pastors_only request without passing shareIdentity
    const created = await request(app)
      .post('/api/prayer/items')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        title: 'Guidance for career transition',
        body: 'Please pray for wisdom regarding a new role next month.',
        category: 'Guidance',
        visibility: 'pastors_only',
      });
    expect(created.status).toBe(201);
    expect(created.body.item.shareIdentity).toBe(false);

    const requestId = created.body.item.id;

    // Pastor fetches pastoral queue -> strictly anonymous
    const pastorList = await request(app)
      .get('/api/prayer/pastoral/requests')
      .set('Authorization', `Bearer ${pastorToken}`);
    expect(pastorList.status).toBe(200);
    expect(pastorList.body.requests).toHaveLength(1);

    const view = pastorList.body.requests[0];
    expect(view.displayAuthor).toBe('Anonymous Member');
    expect(view.shareIdentity).toBe(false);
    expect(view.contactEmail).toBeNull();
    expect(view.contactPhone).toBeNull();
    expect(view).not.toHaveProperty('authorId');

    const serialized = JSON.stringify(pastorList.body);
    expect(serialized).not.toContain('Alice Mensah');
    expect(serialized).not.toContain('alice.secret@cityofdavid.test');
    expect(serialized).not.toContain('usr-prayer-alice');

    // Alice explicitly opts in to share her name
    const optIn = await request(app)
      .patch(`/api/prayer/items/${requestId}`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ shareIdentity: true });
    expect(optIn.status).toBe(200);
    expect(optIn.body.item.shareIdentity).toBe(true);

    const afterOptIn = await request(app)
      .get('/api/prayer/pastoral/requests')
      .set('Authorization', `Bearer ${pastorToken}`);
    expect(afterOptIn.body.requests[0].displayAuthor).toBe('Alice Mensah');
    expect(afterOptIn.body.requests[0].contactEmail).toBe('alice.secret@cityofdavid.test');

    // Alice revokes consent -> name and email immediately hidden again
    const revoke = await request(app)
      .patch(`/api/prayer/items/${requestId}`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ shareIdentity: false });
    expect(revoke.status).toBe(200);
    expect(revoke.body.item.shareIdentity).toBe(false);

    const afterRevoke = await request(app)
      .get('/api/prayer/pastoral/requests')
      .set('Authorization', `Bearer ${pastorToken}`);
    expect(afterRevoke.body.requests[0].displayAuthor).toBe('Anonymous Member');
    expect(afterRevoke.body.requests[0].contactEmail).toBeNull();
    expect(JSON.stringify(afterRevoke.body)).not.toContain('Alice Mensah');
  });

  it('hides member identity by default on the church prayer wall and testimonies', async () => {
    const wallPost = await request(app)
      .post('/api/prayer/items')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        title: 'Peace for my family',
        body: 'Praying for harmony and traveling mercies this week.',
        category: 'Family',
        visibility: 'church_wall',
      });
    expect(wallPost.status).toBe(201);
    const id = wallPost.body.item.id;

    // Bob views the church wall -> strictly anonymous
    const bobWall = await request(app)
      .get('/api/prayer/wall?tab=prayers')
      .set('Authorization', `Bearer ${bobToken}`);
    expect(bobWall.status).toBe(200);
    expect(bobWall.body.items).toHaveLength(1);
    expect(bobWall.body.items[0].displayAuthor).toBe('Anonymous Member');
    expect(bobWall.body.items[0]).not.toHaveProperty('authorId');
    expect(JSON.stringify(bobWall.body)).not.toContain('Alice Mensah');
    expect(JSON.stringify(bobWall.body)).not.toContain('usr-prayer-alice');

    // Bob toggles "I Prayed" (0 -> 1 -> 0)
    const pray1 = await request(app)
      .post(`/api/prayer/items/${id}/pray`)
      .set('Authorization', `Bearer ${bobToken}`);
    expect(pray1.status).toBe(200);
    expect(pray1.body.hasPrayed).toBe(true);
    expect(pray1.body.supportCount).toBe(1);

    const pray2 = await request(app)
      .post(`/api/prayer/items/${id}/pray`)
      .set('Authorization', `Bearer ${bobToken}`);
    expect(pray2.status).toBe(200);
    expect(pray2.body.hasPrayed).toBe(false);
    expect(pray2.body.supportCount).toBe(0);

    // Alice marks prayer answered with shared testimony and shareTestimonyIdentity: false
    const answered = await request(app)
      .post(`/api/prayer/items/${id}/answer`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        testimonyText: 'Everyone arrived safely and peace was restored.',
        shareTestimony: true,
        shareTestimonyIdentity: false,
      });
    expect(answered.status).toBe(200);

    const testimonies = await request(app)
      .get('/api/prayer/wall?tab=testimonies')
      .set('Authorization', `Bearer ${bobToken}`);
    expect(testimonies.status).toBe(200);
    expect(testimonies.body.items).toHaveLength(1);
    expect(testimonies.body.items[0].displayTestimonyAuthor).toBe('Anonymous Member');
    expect(JSON.stringify(testimonies.body)).not.toContain('Alice Mensah');
  });

  it('never exposes private prayers to pastors, admins, or other members', async () => {
    const priv = await request(app)
      .post('/api/prayer/items')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        title: 'Private reflection',
        body: 'Just between me and God.',
        category: 'Personal',
        visibility: 'private',
      });
    expect(priv.status).toBe(201);
    const id = priv.body.item.id;

    // Neither pastor nor admin sees private prayer
    const pastorRes = await request(app)
      .get('/api/prayer/pastoral/requests')
      .set('Authorization', `Bearer ${pastorToken}`);
    expect(pastorRes.status).toBe(200);
    expect(pastorRes.body.requests).toHaveLength(0);

    const adminRes = await request(app)
      .get('/api/prayer/pastoral/requests')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.requests).toHaveLength(0);

    // Wall never shows private prayer
    const wallRes = await request(app)
      .get('/api/prayer/wall?tab=prayers')
      .set('Authorization', `Bearer ${bobToken}`);
    expect(wallRes.body.items).toHaveLength(0);

    // Another member cannot edit or delete Alice's private prayer
    const bobEdit = await request(app)
      .patch(`/api/prayer/items/${id}`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ title: 'Tampered' });
    expect(bobEdit.status).toBe(403);

    const bobDelete = await request(app)
      .delete(`/api/prayer/items/${id}`)
      .set('Authorization', `Bearer ${bobToken}`);
    expect(bobDelete.status).toBe(403);
  });

  it('enforces RBAC on pastoral endpoints and strict organization isolation', async () => {
    // Member cannot access pastoral requests or publish devotionals
    const memberQueue = await request(app)
      .get('/api/prayer/pastoral/requests')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(memberQueue.status).toBe(403);

    const memberDev = await request(app)
      .post('/api/prayer/pastoral/devotionals')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        devotionalDate: getTodayIsoLocal(),
        title: 'Unauthorized Devotional',
        scriptureRef: 'Psalm 23',
        scriptureText: 'Original reflection paraphrase.',
        reflection: 'Should be rejected.',
        prayerPrompt: 'Should fail.',
      });
    expect(memberDev.status).toBe(403);

    // Alice creates a church wall request in orgA
    await request(app)
      .post('/api/prayer/items')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        title: 'Org A revival prayer',
        body: 'Praying for Sunday outreach in Org A.',
        category: 'Church',
        visibility: 'church_wall',
      });

    // Org B member and admin cannot see Org A's wall or pastoral requests
    const orgBWall = await request(app)
      .get('/api/prayer/wall?tab=prayers')
      .set('Authorization', `Bearer ${orgBMemberToken}`);
    expect(orgBWall.status).toBe(200);
    expect(orgBWall.body.items).toHaveLength(0);

    const orgBQueue = await request(app)
      .get('/api/prayer/pastoral/requests')
      .set('Authorization', `Bearer ${orgBAdminToken}`);
    expect(orgBQueue.status).toBe(200);
    expect(orgBQueue.body.requests).toHaveLength(0);
  });

  it('supports starter fallback devotionals, custom pastor devotionals, read streaks, and focus sessions', async () => {
    const today = getTodayIsoLocal();

    // Unscheduled date returns starter devotional fallback
    const fallback = await request(app)
      .get(`/api/prayer/devotionals?date=${today}`)
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(fallback.status).toBe(200);
    expect(fallback.body.devotional.devotionalDate).toBe(today);
    expect(fallback.body.devotional.isChurchAuthored).toBe(false);

    // Pastor publishes a custom devotional for today
    const custom = await request(app)
      .post('/api/prayer/pastoral/devotionals')
      .set('Authorization', `Bearer ${pastorToken}`)
      .send({
        devotionalDate: today,
        title: 'Steadfast Quietness',
        scriptureRef: 'Isaiah 30:15',
        scriptureText: 'Return to quiet trust, for steady confidence brings renewed strength.',
        reflection: 'Before rushing into tasks, set aside ten unhurried minutes to rest in prayer.',
        prayerPrompt: 'Thank God for His steadying grace and lift up one decision today.',
      });
    expect(custom.status).toBe(200);
    expect(custom.body.devotional.isChurchAuthored).toBe(true);

    // Member sees custom devotional and marks it read
    const readDev = await request(app)
      .get(`/api/prayer/devotionals?date=${today}`)
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(readDev.body.devotional.title).toBe('Steadfast Quietness');
    expect(readDev.body.devotional.isChurchAuthored).toBe(true);

    const markRead = await request(app)
      .post(`/api/prayer/devotionals/${today}/read`)
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(markRead.status).toBe(200);
    expect(markRead.body.streakDays).toBe(1);

    // Log a guided Focus Timer session
    const sess = await request(app)
      .post('/api/prayer/sessions')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        durationMinutes: 15,
        mode: 'acts',
      });
    expect(sess.status).toBe(201);
    expect(sess.body.totalMinutesPrayed).toBe(15);

    // Overview reflects both streak and focus minutes
    const ov = await request(app)
      .get('/api/prayer/overview')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(ov.status).toBe(200);
    expect(ov.body.streakDays).toBe(1);
    expect(ov.body.weeklyMinutesPrayed).toBe(15);
  });
});
