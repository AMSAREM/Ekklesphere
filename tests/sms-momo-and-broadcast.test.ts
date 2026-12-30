import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../server.ts';
import { signSessionToken, signToken } from '../lib/auth.ts';
import { smsCreditsStore } from '../src/server/smsCreditsStore.ts';
import { platformStore } from '../src/server/platformStore.ts';
import { DEFAULT_RESELLER_MOMO_NUMBER } from '../src/shared/smsCredits.ts';

describe('Direct MoMo SMS Pool Orders (0551187045) & Creator Arkesel Service Broadcast Debit', () => {
  const orgId = '22222222-2222-4222-8222-222222222222';
  const creatorToken = signSessionToken({
    id: 'usr-momo-creator',
    email: 'creator@ekklesphere.church',
    role: 'creator',
    is_creator: true,
    organization_id: orgId,
    tenant_id: orgId,
  }).token;
  const adminToken = signToken({
    id: 'usr-momo-admin',
    email: 'admin@momo-church.test',
    role: 'admin',
    organization_id: orgId,
    tenant_id: orgId,
  });
  const memberToken = signToken({
    id: 'usr-momo-member',
    email: 'member@momo-church.test',
    role: 'member',
    organization_id: orgId,
    tenant_id: orgId,
  });

  const savedEnv = {
    ARKESEL_API_KEY: process.env.ARKESEL_API_KEY,
  };

  beforeAll(async () => {
    await platformStore.createOrganization({
      id: orgId,
      name: 'Grace Chapel Test',
      slug: 'grace-chapel-momo-test',
      autoIssueTrial: true,
    });
  });

  beforeEach(() => {
    smsCreditsStore.resetForTests();
    process.env.ARKESEL_API_KEY = 'ark_creator_reseller_key_test';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env.ARKESEL_API_KEY = savedEnv.ARKESEL_API_KEY;
  });

  it('defaults reseller Mobile Money payment details to 0551187045', async () => {
    const res = await request(app)
      .get('/api/sms-credits/reseller-payment-info')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.settings.momoNumber).toBe(DEFAULT_RESELLER_MOMO_NUMBER);
    expect(res.body.settings.momoNumber).toBe('0551187045');
  });

  it('allows church admin to submit MoMo order at 0 pool balance using server-derived bundle pricing, with idempotency', async () => {
    // Confirm pool starts at 0
    const poolRes = await request(app)
      .get('/api/sms-credits/pool')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(poolRes.status).toBe(200);
    expect(poolRes.body.pool.availableCredits).toBe(0);

    const bundlesRes = await request(app)
      .get('/api/sms-credits/bundles')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(bundlesRes.status).toBe(200);
    const starterBundle = bundlesRes.body.bundles[0];
    expect(starterBundle).toBeTruthy();

    // Client tries to spoof price/credits; server must ignore them and use catalog values
    const createRes = await request(app)
      .post('/api/sms-credits/pool-orders/momo')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        bundleId: starterBundle.id,
        momoSenderPhone: '0241112233',
        momoReference: 'MOMO-TX-1001',
        note: 'Grace Chapel payment',
        idempotencyKey: 'momo_idem_001',
        credits: 999999,
        amountMinor: 1,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.duplicate).toBe(false);
    expect(createRes.body.order.status).toBe('pending');
    expect(createRes.body.order.credits).toBe(starterBundle.credits);
    expect(createRes.body.order.amountMinor).toBe(starterBundle.priceMinor);
    expect(createRes.body.order.momoNumberSentTo).toBe('0551187045');

    // Duplicate idempotencyKey returns existing order without duplicating
    const dupRes = await request(app)
      .post('/api/sms-credits/pool-orders/momo')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        bundleId: starterBundle.id,
        momoReference: 'MOMO-TX-1001',
        idempotencyKey: 'momo_idem_001',
      });
    expect(dupRes.status).toBe(200);
    expect(dupRes.body.duplicate).toBe(true);
    expect(dupRes.body.order.reference).toBe(createRes.body.order.reference);
  });

  it('enforces RBAC: regular member cannot submit MoMo order, church admin cannot self-approve or edit MoMo number', async () => {
    const bundlesRes = await request(app)
      .get('/api/sms-credits/bundles')
      .set('Authorization', `Bearer ${adminToken}`);
    const starterBundle = bundlesRes.body.bundles[0];

    const memberSubmit = await request(app)
      .post('/api/sms-credits/pool-orders/momo')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        bundleId: starterBundle.id,
        momoReference: 'MEMBER-TX-1',
        idempotencyKey: 'momo_member_001',
      });
    expect(memberSubmit.status).toBe(403);

    const adminCreate = await request(app)
      .post('/api/sms-credits/pool-orders/momo')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        bundleId: starterBundle.id,
        momoReference: 'ADMIN-TX-2',
        idempotencyKey: 'momo_admin_self_002',
      });
    expect(adminCreate.status).toBe(201);

    const selfApprove = await request(app)
      .post(`/api/sms-credits/admin/momo-orders/${adminCreate.body.order.reference}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(selfApprove.status).toBe(403);

    const selfSettings = await request(app)
      .patch('/api/sms-credits/admin/reseller-payment-info')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ momoNumber: '0240000000' });
    expect(selfSettings.status).toBe(403);
  });

  it('credits church pool atomically on Creator approval (no double-credit), and leaves pool unchanged on rejection', async () => {
    const bundlesRes = await request(app)
      .get('/api/sms-credits/bundles')
      .set('Authorization', `Bearer ${adminToken}`);
    const starterBundle = bundlesRes.body.bundles[0];

    const orderA = await request(app)
      .post('/api/sms-credits/pool-orders/momo')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        bundleId: starterBundle.id,
        momoReference: 'APPROVE-TX-01',
        idempotencyKey: 'momo_approve_001',
      });
    const orderB = await request(app)
      .post('/api/sms-credits/pool-orders/momo')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        bundleId: starterBundle.id,
        momoReference: 'REJECT-TX-02',
        idempotencyKey: 'momo_reject_002',
      });

    // Creator approves order A
    const approve1 = await request(app)
      .post(`/api/sms-credits/admin/momo-orders/${orderA.body.order.reference}/approve`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ note: 'Confirmed on MTN MoMo' });
    expect(approve1.status).toBe(200);
    expect(approve1.body.alreadyPaid).toBe(false);
    expect(approve1.body.order.status).toBe('paid');

    // Re-approving order A must NOT double credit
    const approve2 = await request(app)
      .post(`/api/sms-credits/admin/momo-orders/${orderA.body.order.reference}/approve`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({});
    expect(approve2.status).toBe(200);
    expect(approve2.body.alreadyPaid).toBe(true);

    // Creator rejects order B
    const rejectRes = await request(app)
      .post(`/api/sms-credits/admin/momo-orders/${orderB.body.order.reference}/reject`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ note: 'Reference not found' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.order.status).toBe('failed');

    // Verify pool equals EXACTLY one bundle
    const poolRes = await request(app)
      .get('/api/sms-credits/pool')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(poolRes.body.pool.availableCredits).toBe(starterBundle.credits);

    // Verify ledger contains pool_topup
    const overviewRes = await request(app)
      .get(`/api/sms-credits/admin/overview?organizationId=${orgId}`)
      .set('Authorization', `Bearer ${creatorToken}`);
    expect(overviewRes.status).toBe(200);
    const topupEntries = overviewRes.body.ledger.filter((l: any) => l.entryType === 'pool_topup');
    expect(topupEntries.length).toBe(1);
    expect(topupEntries[0].poolAvailableDelta).toBe(starterBundle.credits);
  });

  it('routes service/broadcast SMS through Creator Arkesel API key and debits/guards church SMS pool', async () => {
    // Seed a member with a valid Ghana phone number
    await platformStore.createMember(
      orgId,
      {
        firstName: 'Kwame',
        lastName: 'Mensah',
        phoneNumber: '0241234567',
        phoneE164: '+233241234567',
        status: 'member',
      },
      { skipAutoCredentials: true }
    );

    // Status should report Creator reseller Arkesel configured
    const statusRes = await request(app)
      .get('/api/communications/status')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.arkeselConfigured).toBe(true);
    expect(['platform_saved', 'platform_env']).toContain(statusRes.body.arkeselSource);

    // At 0 pool balance, service broadcast SMS must return 402 with MoMo 0551187045 guidance
    const blockedRes = await request(app)
      .post('/api/communications/broadcast')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        channel: 'sms',
        audience: 'all',
        subject: 'Sunday Service',
        body: 'Join us this Sunday at 9 AM!',
      });
    expect(blockedRes.status).toBe(402);
    expect(blockedRes.body.error).toBe('insufficient_sms_pool');
    expect(String(blockedRes.body.message)).toContain('0551187045');

    // Top up church pool with 10 credits
    await smsCreditsStore.topupPool({
      orgId,
      adminId: 'usr-momo-creator',
      credits: 10,
      reason: 'MoMo test topup',
      idempotencyKey: 'topup_broadcast_test_01',
    });

    // Mock Arkesel HTTP call and verify Creator API key header is used
    let capturedApiKey: string | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('arkesel.com')) {
        const hdrs = new Headers(init?.headers || {});
        capturedApiKey = hdrs.get('api-key');
        return new Response(
          JSON.stringify({ status: 'success', message: 'Sent', data: [{ id: 'ark_bcast_1' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    });

    const sentRes = await request(app)
      .post('/api/communications/broadcast')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        channel: 'sms',
        audience: 'all',
        subject: 'Sunday Service',
        body: 'Join us this Sunday at 9 AM!',
      });

    expect(sentRes.status).toBe(200);
    expect(sentRes.body.success).toBe(true);
    expect(sentRes.body.keySource).toBe('platform_env');
    expect(capturedApiKey).toBe('ark_creator_reseller_key_test');
    expect(sentRes.body.creditsUsed).toBeGreaterThanOrEqual(1);
    expect(sentRes.body.pool.availableCredits).toBe(10 - sentRes.body.creditsUsed);
  });

  it('lets Creator edit, hide, sync across churches, and delete SMS packages while blocking church admins', async () => {
    const otherOrgId = '33333333-3333-4333-8333-333333333333';
    await platformStore.createOrganization({
      id: otherOrgId,
      name: 'Other Chapel Package Test',
      slug: 'other-chapel-pkg-test',
      autoIssueTrial: true,
    });

    const bundlesRes = await request(app)
      .get('/api/sms-credits/bundles')
      .set('Authorization', `Bearer ${adminToken}`);
    const starter = bundlesRes.body.bundles[0];

    // Church admin cannot edit or delete packages
    const adminEdit = await request(app)
      .patch(`/api/sms-credits/admin/bundles/${starter.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ organizationId: orgId, priceMinor: 100 });
    expect(adminEdit.status).toBe(403);

    const adminDelete = await request(app)
      .delete(`/api/sms-credits/admin/bundles/${starter.id}?organizationId=${orgId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminDelete.status).toBe(403);

    // Creator updates Starter price and credits and syncs to all churches
    const patchRes = await request(app)
      .patch(`/api/sms-credits/admin/bundles/${starter.id}`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        organizationId: orgId,
        applyToAll: true,
        name: 'Starter 150',
        credits: 150,
        priceMinor: 1800,
        description: 'Updated starter value pack',
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.bundle.name).toBe('Starter 150');
    expect(patchRes.body.bundle.credits).toBe(150);
    expect(patchRes.body.bundle.priceMinor).toBe(1800);
    expect(patchRes.body.syncedCount).toBeGreaterThanOrEqual(2);

    // Other church immediately sees updated price & credits
    const otherOverview = await request(app)
      .get(`/api/sms-credits/admin/overview?organizationId=${otherOrgId}`)
      .set('Authorization', `Bearer ${creatorToken}`);
    const syncedBundle = otherOverview.body.bundles.find((b: any) => b.code === starter.code);
    expect(syncedBundle?.priceMinor).toBe(1800);
    expect(syncedBundle?.credits).toBe(150);

    // Creator hides the bundle -> disappears from church /bundles endpoint
    const hideRes = await request(app)
      .patch(`/api/sms-credits/admin/bundles/${starter.id}`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ organizationId: orgId, isActive: false });
    expect(hideRes.status).toBe(200);
    expect(hideRes.body.bundle.isActive).toBe(false);

    const activeAfterHide = await request(app)
      .get('/api/sms-credits/bundles')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(activeAfterHide.body.bundles.some((b: any) => b.code === starter.code)).toBe(false);

    // Creator deletes a custom package across all churches
    const created = await request(app)
      .post('/api/sms-credits/admin/bundles')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        organizationId: orgId,
        applyToAll: true,
        code: 'holiday_750',
        name: 'Holiday 750',
        credits: 750,
        priceMinor: 6500,
      });
    expect(created.status).toBe(200);

    const delRes = await request(app)
      .delete(`/api/sms-credits/admin/bundles/${created.body.bundle.id}?organizationId=${orgId}&applyToAll=true`)
      .set('Authorization', `Bearer ${creatorToken}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);
    expect(delRes.body.syncedCount).toBeGreaterThanOrEqual(2);
  });
});
