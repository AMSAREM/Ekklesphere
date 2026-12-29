import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createHmac } from 'crypto';
import { app } from '../server.ts';
import { signSessionToken, signToken } from '../lib/auth.ts';
import { calculateSmsSegments, normalizeGhanaMobileNumber } from '../src/shared/smsCredits.ts';
import { smsCreditsStore } from '../src/server/smsCreditsStore.ts';
import {
  resetSmsCreditsTestFetchers,
  setSmsCreditsTestFetchers,
} from '../src/server/smsCreditsRouter.ts';
import { resolveServerArkeselSandbox } from '../src/server/smsCreditsService.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function signWebhook(secret: string, payload: unknown): { raw: string; sig: string } {
  const raw = JSON.stringify(payload);
  const sig = createHmac('sha512', secret).update(raw).digest('hex');
  return { raw, sig };
}

describe('SMS bundle reselling (Arkesel v2 + Paystack + atomic pool/wallet/ledger)', () => {
  const orgId = '11111111-1111-4111-8111-111111111111';
  const creatorToken = signSessionToken({
    id: 'usr-sms-creator',
    email: 'creator@ekklesphere.church',
    role: 'creator',
    is_creator: true,
    organization_id: orgId,
    tenant_id: orgId,
  }).token;
  const adminToken = signToken({
    id: 'usr-sms-admin',
    email: 'admin@ekklesphere.test',
    role: 'admin',
    organization_id: orgId,
    tenant_id: orgId,
  });
  const pastorToken = signToken({
    id: 'usr-sms-pastor',
    email: 'pastor@ekklesphere.test',
    role: 'pastor',
    organization_id: orgId,
    tenant_id: orgId,
  });
  const aliceToken = signToken({
    id: 'usr-sms-alice',
    email: 'alice@ekklesphere.test',
    role: 'member',
    organization_id: orgId,
    tenant_id: orgId,
  });

  const savedEnv = {
    ARKESEL_API_KEY: process.env.ARKESEL_API_KEY,
    PAYSTACK_SECRET_KEY: process.env.PAYSTACK_SECRET_KEY,
    PAYSTACK_PUBLIC_KEY: process.env.PAYSTACK_PUBLIC_KEY,
    NODE_ENV: process.env.NODE_ENV,
    ARKESEL_SANDBOX: process.env.ARKESEL_SANDBOX,
  };

  beforeEach(() => {
    smsCreditsStore.resetForTests();
    resetSmsCreditsTestFetchers();
    process.env.ARKESEL_API_KEY = 'ark_test_key_123';
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_paystack_secret_123';
    process.env.PAYSTACK_PUBLIC_KEY = 'pk_test_paystack_public_123';
    process.env.ARKESEL_SANDBOX = 'true';
  });

  afterEach(() => {
    resetSmsCreditsTestFetchers();
    process.env.ARKESEL_API_KEY = savedEnv.ARKESEL_API_KEY;
    process.env.PAYSTACK_SECRET_KEY = savedEnv.PAYSTACK_SECRET_KEY;
    process.env.PAYSTACK_PUBLIC_KEY = savedEnv.PAYSTACK_PUBLIC_KEY;
    process.env.NODE_ENV = savedEnv.NODE_ENV;
    process.env.ARKESEL_SANDBOX = savedEnv.ARKESEL_SANDBOX;
  });

  async function topUpPool(credits: number, key = `topup_${Date.now()}_${credits}`) {
    const res = await request(app)
      .post('/api/sms-credits/admin/pool/topup')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ organizationId: orgId, credits, reason: 'Bulk Arkesel purchase', requestKey: key });
    expect(res.status).toBeLessThan(300);
    return res.body;
  }

  async function allocateTo(userId: string, credits: number, key = `alloc_${userId}_${credits}_${Math.random()}`) {
    const res = await request(app)
      .post('/api/sms-credits/admin/allocations')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ organizationId: orgId, userId, credits, reason: 'Cash payment', requestKey: key });
    return res;
  }

  it('calculates GSM-7 (160/153 + extension chars) and UCS-2 (70/67) segments and Ghana numbers accurately', () => {
    expect(calculateSmsSegments('a'.repeat(160))).toMatchObject({ encoding: 'GSM-7', units: 160, segments: 1 });
    expect(calculateSmsSegments('a'.repeat(161))).toMatchObject({ encoding: 'GSM-7', units: 161, segments: 2 });
    // Extension char € counts as 2 septets -> 159 + 2 = 161 septets -> 2 segments
    expect(calculateSmsSegments('a'.repeat(159) + '€')).toMatchObject({ encoding: 'GSM-7', units: 161, segments: 2 });
    // UCS-2 emoji/non-GSM -> 70 single, 67 multipart
    expect(calculateSmsSegments('Akwaaba — welcome! ' + 'b'.repeat(51))).toMatchObject({ encoding: 'UCS-2', units: 70, segments: 1 });
    expect(calculateSmsSegments('Akwaaba — welcome! ' + 'b'.repeat(52))).toMatchObject({ encoding: 'UCS-2', units: 71, segments: 2 });

    expect(normalizeGhanaMobileNumber('024 123 4567')).toBe('233241234567');
    expect(normalizeGhanaMobileNumber('+233551234567')).toBe('233551234567');
    expect(normalizeGhanaMobileNumber('00233201234567')).toBe('233201234567');
    expect(normalizeGhanaMobileNumber('12345')).toBeNull();
    expect(normalizeGhanaMobileNumber('2348012345678')).toBeNull();

    // Production must force sandbox = false
    expect(resolveServerArkeselSandbox({ NODE_ENV: 'production', ARKESEL_SANDBOX: 'true' })).toBe(false);
    expect(resolveServerArkeselSandbox({ NODE_ENV: 'development', ARKESEL_SANDBOX: 'true' })).toBe(true);
  });

  it('restricts SMS pool access to administrative roles (403 for members), starts pool at 0, rejects zero-pool sends, and rejects client-tampered fields', async () => {
    // Non-administrative member is strictly blocked from all church SMS pool routes
    expect(
      (await request(app).get('/api/sms-credits/me').set('Authorization', `Bearer ${aliceToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).get('/api/sms-credits/pool').set('Authorization', `Bearer ${aliceToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).get('/api/sms-credits/bundles').set('Authorization', `Bearer ${aliceToken}`)).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/sms-credits/orders')
          .set('Authorization', `Bearer ${aliceToken}`)
          .send({ bundleId: 'starter_100', idempotencyKey: 'member_ord_001' })
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/sms-credits/send')
          .set('Authorization', `Bearer ${aliceToken}`)
          .send({ recipient: '0241234567', message: 'Hello', requestKey: 'member_send_001' })
      ).status
    ).toBe(403);

    // Church admin starts at 0 pool credits
    const me = await request(app)
      .get('/api/sms-credits/me')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(me.status).toBe(200);
    expect(me.body.pool.availableCredits).toBe(0);

    const sendRes = await request(app)
      .post('/api/sms-credits/send')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ recipient: '0241234567', message: 'Hello', requestKey: 'zero_bal_key_001' });
    expect(sendRes.status).toBe(402);

    // Client tries to pass price/credits/userId -> rejected strictly
    const badOrder = await request(app)
      .post('/api/sms-credits/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bundleId: 'starter_100', idempotencyKey: 'tamper_order_001', priceMinor: 1, credits: 99999 });
    expect(badOrder.status).toBe(400);

    const badSend = await request(app)
      .post('/api/sms-credits/send')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ recipient: '0241234567', message: 'Hi', requestKey: 'tamper_send_001', userId: 'usr-sms-pastor' });
    expect(badSend.status).toBe(400);
  });

  it('debits the shared church pool across administrative roles and prevents overspending under simultaneous sends', async () => {
    let arkeselCalls = 0;
    setSmsCreditsTestFetchers({
      arkeselFetch: async (_url, init) => {
        arkeselCalls += 1;
        const body = JSON.parse(String(init?.body || '{}'));
        await new Promise((r) => setTimeout(r, 15));
        return jsonResponse({
          status: 'success',
          data: [{ recipient: body.recipients[0], id: `ark_msg_${arkeselCalls}` }],
        });
      },
    });

    // Creator tops up the church pool directly — NO per-user allocation needed!
    await topUpPool(3, 'topup_race_pool_001');

    // 2-segment GSM-7 message (170 chars) -> only 1 of 2 simultaneous admin/pastor sends can succeed with pool=3!
    const longMsg = 'A'.repeat(170);
    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/sms-credits/send')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ recipient: '0241111111', message: longMsg, requestKey: 'race_send_key_001' }),
      request(app)
        .post('/api/sms-credits/send')
        .set('Authorization', `Bearer ${pastorToken}`)
        .send({ recipient: '0242222222', message: longMsg, requestKey: 'race_send_key_002' }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 402]);
    const winner = r1.status === 200 ? r1 : r2;
    expect(winner.body.message.debitSource).toBe('pool');
    expect(winner.body.pool.availableCredits).toBe(1);
    expect(arkeselCalls).toBe(1);

    const poolRes = await request(app)
      .get('/api/sms-credits/pool')
      .set('Authorization', `Bearer ${pastorToken}`);
    expect(poolRes.body.pool.availableCredits).toBe(1); // 3 - 2 = 1, never negative
  });

  it('deduplicates repeated admin send requests with the same requestKey without double charging the pool or calling Arkesel twice', async () => {
    let arkeselCalls = 0;
    setSmsCreditsTestFetchers({
      arkeselFetch: async () => {
        arkeselCalls += 1;
        return jsonResponse({
          status: 'success',
          data: [{ recipient: '233241234567', id: 'ark_dup_001' }],
        });
      },
    });

    await topUpPool(50, 'topup_dup_pool_001');

    const first = await request(app)
      .post('/api/sms-credits/send')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ recipient: '0241234567', message: 'Reminder', requestKey: 'dup_send_key_001' });
    const second = await request(app)
      .post('/api/sms-credits/send')
      .set('Authorization', `Bearer ${pastorToken}`)
      .send({ recipient: '0241234567', message: 'Reminder', requestKey: 'dup_send_key_001' });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.duplicate).toBe(true);
    expect(arkeselCalls).toBe(1);

    const me = await request(app)
      .get('/api/sms-credits/me')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(me.body.pool.availableCredits).toBe(49);
  });

  it('handles Paystack reservation race for last credits, wrong amount/currency, failed release, delayed pending, and idempotent callbacks', async () => {
    let verifyMode: 'success' | 'wrong_amount' | 'wrong_currency' | 'failed' | 'pending' = 'success';
    let lastExpectedAmount = 1000;
    let lastRef = '';

    setSmsCreditsTestFetchers({
      paystackFetch: async (url, init) => {
        const u = String(url);
        if (u.includes('/transaction/initialize')) {
          const body = JSON.parse(String(init?.body || '{}'));
          lastExpectedAmount = body.amount;
          lastRef = body.reference;
          return jsonResponse({
            status: true,
            data: {
              authorization_url: `https://checkout.paystack.com/${body.reference}`,
              access_code: 'ac_test',
              reference: body.reference,
            },
          });
        }
        if (u.includes('/transaction/verify/')) {
          const ref = decodeURIComponent(u.split('/transaction/verify/')[1]);
          if (verifyMode === 'pending') {
            return jsonResponse({ status: true, data: { reference: ref, status: 'pending' } });
          }
          if (verifyMode === 'failed') {
            return jsonResponse({ status: true, data: { reference: ref, status: 'failed', gateway_response: 'Declined' } });
          }
          if (verifyMode === 'wrong_amount') {
            return jsonResponse({
              status: true,
              data: { reference: ref, status: 'success', amount: lastExpectedAmount - 100, currency: 'GHS' },
            });
          }
          if (verifyMode === 'wrong_currency') {
            return jsonResponse({
              status: true,
              data: { reference: ref, status: 'success', amount: lastExpectedAmount, currency: 'USD' },
            });
          }
          return jsonResponse({
            status: true,
            data: { reference: ref, status: 'success', amount: lastExpectedAmount, currency: 'GHS', channel: 'mobile_money' },
          });
        }
        return jsonResponse({}, 404);
      },
    });

    // Pool holds exactly 100 credits -> two admins buy starter_100 simultaneously: only one succeeds!
    await topUpPool(100);
    const [buyA, buyB] = await Promise.all([
      request(app)
        .post('/api/sms-credits/orders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ bundleId: 'starter_100', idempotencyKey: 'race_ord_admin_001' }),
      request(app)
        .post('/api/sms-credits/orders')
        .set('Authorization', `Bearer ${pastorToken}`)
        .send({ bundleId: 'starter_100', idempotencyKey: 'race_ord_pastor_001' }),
    ]);
    const buyStatuses = [buyA.status, buyB.status].sort();
    expect(buyStatuses).toEqual([201, 409]);
    const winner = buyA.status === 201 ? { body: buyA.body, token: adminToken } : { body: buyB.body, token: pastorToken };
    const orderRef = winner.body.order.reference;
    expect(orderRef).toBeTruthy();

    // Delayed/pending status keeps reservation intact
    verifyMode = 'pending';
    const pendRes = await request(app)
      .post(`/api/sms-credits/orders/${orderRef}/verify`)
      .set('Authorization', `Bearer ${winner.token}`);
    expect(pendRes.status).toBe(200);
    expect(pendRes.body.status).toBe('pending');
    let adminOv = await request(app)
      .get(`/api/sms-credits/admin/overview?organizationId=${orgId}`)
      .set('Authorization', `Bearer ${creatorToken}`);
    expect(adminOv.body.pool.availableCredits).toBe(0);
    expect(adminOv.body.pool.reservedCredits).toBe(100);

    // Wrong amount & wrong currency MUST NOT credit wallet
    verifyMode = 'wrong_amount';
    const wa = await request(app)
      .post(`/api/sms-credits/orders/${orderRef}/verify`)
      .set('Authorization', `Bearer ${winner.token}`);
    expect(wa.status).toBe(400);
    expect(wa.body.status).toBe('mismatch');

    verifyMode = 'wrong_currency';
    const wc = await request(app)
      .post(`/api/sms-credits/orders/${orderRef}/verify`)
      .set('Authorization', `Bearer ${winner.token}`);
    expect(wc.status).toBe(400);
    expect(wc.body.status).toBe('mismatch');

    // Valid success + repeated webhook + repeated verify credits EXACTLY ONCE
    verifyMode = 'success';
    const whPayload = { event: 'charge.success', data: { reference: orderRef, metadata: { organizationId: orgId } } };
    const { raw, sig } = signWebhook(process.env.PAYSTACK_SECRET_KEY!, whPayload);

    const whBad = await request(app)
      .post(`/api/sms-credits/webhooks/paystack/${orgId}`)
      .set('Content-Type', 'application/json')
      .set('x-paystack-signature', 'bad_sig')
      .send(raw);
    expect(whBad.status, JSON.stringify(whBad.body)).toBe(401);

    const wh1 = await request(app)
      .post(`/api/sms-credits/webhooks/paystack/${orgId}`)
      .set('Content-Type', 'application/json')
      .set('x-paystack-signature', sig)
      .send(raw);
    const wh2 = await request(app)
      .post(`/api/sms-credits/webhooks/paystack/${orgId}`)
      .set('Content-Type', 'application/json')
      .set('x-paystack-signature', sig)
      .send(raw);
    const vDup = await request(app)
      .post(`/api/sms-credits/orders/${orderRef}/verify`)
      .set('Authorization', `Bearer ${winner.token}`);
    expect(wh1.status).toBe(200);
    expect(wh2.status).toBe(200);
    expect(wh2.body.alreadyPaid).toBe(true);
    expect(vDup.body.alreadyPaid).toBe(true);

    const walletCheck = await request(app)
      .get('/api/sms-credits/me')
      .set('Authorization', `Bearer ${winner.token}`);
    expect(walletCheck.body.wallet.purchasedCredits).toBe(100);

    // Confirmed failure releases reservation back to pool once
    await topUpPool(100, 'topup_for_failed_order');
    const failOrder = await request(app)
      .post('/api/sms-credits/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bundleId: 'starter_100', idempotencyKey: 'fail_ord_key_001' });
    expect(failOrder.status).toBe(201);
    const failRef = failOrder.body.order.reference;
    expect(lastRef).toBe(failRef);

    verifyMode = 'failed';
    const fail1 = await request(app)
      .post(`/api/sms-credits/orders/${failRef}/verify`)
      .set('Authorization', `Bearer ${pastorToken}`);
    const fail2 = await request(app)
      .post(`/api/sms-credits/orders/${failRef}/verify`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(fail1.body.status).toBe('failed');
    expect(fail2.body.alreadyFailed).toBe(true);

    adminOv = await request(app)
      .get(`/api/sms-credits/admin/overview?organizationId=${orgId}`)
      .set('Authorization', `Bearer ${creatorToken}`);
    expect(adminOv.body.pool.availableCredits).toBe(100);
    expect(adminOv.body.pool.reservedCredits).toBe(0);
  });

  it('enforces creator-only reseller controls (church admin gets 403), prevents over-allocation, deduplicates double clicks, and reverses unused manual credits only', async () => {
    await topUpPool(20);

    // Non-creator member AND church admin are both rejected with 403 on reseller endpoints
    const nonCreatorMember = await request(app)
      .post('/api/sms-credits/admin/allocations')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ organizationId: orgId, userId: 'usr-sms-alice', credits: 10, reason: 'Sneaky', requestKey: 'non_admin_001' });
    expect(nonCreatorMember.status).toBe(403);

    const churchAdminAlloc = await request(app)
      .post('/api/sms-credits/admin/allocations')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ organizationId: orgId, userId: 'usr-sms-admin', credits: 10, reason: 'Self grant', requestKey: 'church_admin_alloc_001' });
    expect(churchAdminAlloc.status).toBe(403);

    const churchAdminTopup = await request(app)
      .post('/api/sms-credits/admin/pool/topup')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ organizationId: orgId, credits: 500, reason: 'Fake topup', requestKey: 'church_admin_topup_001' });
    expect(churchAdminTopup.status).toBe(403);

    const churchAdminBundle = await request(app)
      .post('/api/sms-credits/admin/bundles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ organizationId: orgId, code: 'free_1000', name: 'Free 1000', credits: 1000, priceMinor: 100 });
    expect(churchAdminBundle.status).toBe(403);

    const churchAdminOverview = await request(app)
      .get(`/api/sms-credits/admin/overview?organizationId=${orgId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(churchAdminOverview.status).toBe(403);

    // Church admin CAN view the church's read-only assigned SMS pool on /pool and /me
    const adminPool = await request(app)
      .get('/api/sms-credits/pool')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminPool.status).toBe(200);
    expect(adminPool.body.pool).toMatchObject({
      organizationId: orgId,
      availableCredits: 20,
      reservedCredits: 0,
    });
    const adminMe = await request(app)
      .get('/api/sms-credits/me')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminMe.status).toBe(200);
    expect(adminMe.body.pool?.availableCredits).toBe(20);

    // Regular member CANNOT view the church's pool summary or /me overview
    const memberPool = await request(app)
      .get('/api/sms-credits/pool')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(memberPool.status).toBe(403);
    const memberMe = await request(app)
      .get('/api/sms-credits/me')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(memberMe.status).toBe(403);

    // Over-allocation above pool refused
    const over = await allocateTo('usr-sms-alice', 25, 'over_alloc_001');
    expect(over.status).toBe(409);

    // Double submission deduplicated
    const a1 = await allocateTo('usr-sms-alice', 10, 'double_alloc_key_001');
    const a2 = await allocateTo('usr-sms-alice', 10, 'double_alloc_key_001');
    expect(a1.status).toBe(201);
    expect(a2.status).toBe(200);
    expect(a2.body.duplicate).toBe(true);
    const allocId = a1.body.allocation.id;

    // Admin sending deducts from the shared pool (10 -> 9), leaving alice's unused legacy allocation untouched
    setSmsCreditsTestFetchers({
      arkeselFetch: async () =>
        jsonResponse({ status: 'success', data: [{ recipient: '233241234567', id: 'ark_man_1' }] }),
    });
    const send = await request(app)
      .post('/api/sms-credits/send')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ recipient: '0241234567', message: 'Pool test', requestKey: 'man_send_001' });
    expect(send.status).toBe(200);
    expect(send.body.message.debitSource).toBe('pool');
    expect(send.body.pool.availableCredits).toBe(9);

    // Reversing more than allocated (11 > 10) fails
    const revTooMuch = await request(app)
      .post(`/api/sms-credits/admin/allocations/${allocId}/reverse`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ organizationId: orgId, credits: 11, reason: 'Over reverse try', requestKey: 'rev_too_much_001' });
    expect(revTooMuch.status).toBe(409);

    // Reversing the unused 10 succeeds and returns them to pool (9 + 10 = 19)
    const revOk = await request(app)
      .post(`/api/sms-credits/admin/allocations/${allocId}/reverse`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ organizationId: orgId, credits: 10, reason: 'Return unused', requestKey: 'rev_ok_001' });
    expect(revOk.status).toBe(200);
    expect(revOk.body.wallet.manualCredits).toBe(0);

    // Pool started at 20, allocated 10 (10), admin sent 1 (9), reversed 10 back -> 19
    const ov = await request(app)
      .get(`/api/sms-credits/admin/overview?organizationId=${orgId}`)
      .set('Authorization', `Bearer ${creatorToken}`);
    expect(ov.body.pool.availableCredits).toBe(19);
  });

  it('refunds the shared church pool once on Arkesel rejections and marks unknown without refund on timeout/500', async () => {
    await topUpPool(20, 'topup_refund_pool_001');

    // 1. Definite rejection statuses + missing recipient id -> refund back to shared pool once each
    const rejectScenarios: Array<() => Promise<Response>> = [
      async () => jsonResponse({ message: 'Invalid API key' }, 401),
      async () => jsonResponse({ message: 'Low balance' }, 402),
      async () => jsonResponse({ message: 'Sender denied' }, 403),
      async () => jsonResponse({ message: 'Unprocessable' }, 422),
      async () => jsonResponse({ message: 'Rate limited' }, 429),
      async () => jsonResponse({ status: 'success', data: [{ recipient: '233241234567' }] }, 200), // missing id!
    ];

    for (let i = 0; i < rejectScenarios.length; i++) {
      setSmsCreditsTestFetchers({ arkeselFetch: rejectScenarios[i] });
      const res = await request(app)
        .post('/api/sms-credits/send')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ recipient: '0241234567', message: 'Test reject', requestKey: `rej_key_00${i}` });
      expect(res.body.outcome).toBe('failed');
      expect(res.body.message.status).toBe('failed');
      expect(res.body.message.debitSource).toBe('pool');
      expect(res.body.pool.availableCredits).toBe(20);
    }

    // Pool balance must still be completely untouched (20)!
    let poolRes = await request(app)
      .get('/api/sms-credits/pool')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(poolRes.body.pool.availableCredits).toBe(20);

    // 2. Timeout / network error / 500 -> marked 'unknown', NO refund, NO auto-retry
    let timeoutCalls = 0;
    setSmsCreditsTestFetchers({
      arkeselFetch: async () => {
        timeoutCalls += 1;
        const e = new Error('aborted');
        e.name = 'AbortError';
        throw e;
      },
    });
    const tOut = await request(app)
      .post('/api/sms-credits/send')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ recipient: '0241234567', message: 'Timeout msg', requestKey: 'unk_timeout_001' });
    expect(tOut.status).toBe(202);
    expect(tOut.body.outcome).toBe('unknown');
    expect(timeoutCalls).toBe(1);

    setSmsCreditsTestFetchers({
      arkeselFetch: async () => jsonResponse({ message: 'Gateway down' }, 500),
    });
    const s500 = await request(app)
      .post('/api/sms-credits/send')
      .set('Authorization', `Bearer ${pastorToken}`)
      .send({ recipient: '0241234567', message: '500 msg', requestKey: 'unk_500_001' });
    expect(s500.status).toBe(202);
    expect(s500.body.outcome).toBe('unknown');

    // Both held 1 credit each from the pool -> pool is now 18
    poolRes = await request(app)
      .get('/api/sms-credits/pool')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(poolRes.body.pool.availableCredits).toBe(18);

    // Church admin CANNOT resolve unknown delivery
    const adminResolve = await request(app)
      .post(`/api/sms-credits/admin/messages/${tOut.body.message.id}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ organizationId: orgId, outcome: 'failed_refund', note: 'Unauthorized refund' });
    expect(adminResolve.status).toBe(403);

    // Creator resolves first unknown as failed_refund (pool -> 19) and second as delivered (pool stays 19)
    const rFail = await request(app)
      .post(`/api/sms-credits/admin/messages/${tOut.body.message.id}/resolve`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ organizationId: orgId, outcome: 'failed_refund', note: 'Confirmed absent in Arkesel logs' });
    expect(rFail.status).toBe(200);
    expect(rFail.body.pool.availableCredits).toBe(19);

    // Double resolve blocked
    const rFailAgain = await request(app)
      .post(`/api/sms-credits/admin/messages/${tOut.body.message.id}/resolve`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ organizationId: orgId, outcome: 'failed_refund', note: 'Duplicate attempt' });
    expect(rFailAgain.status).toBe(409);

    const rDeliv = await request(app)
      .post(`/api/sms-credits/admin/messages/${s500.body.message.id}/resolve`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ organizationId: orgId, outcome: 'delivered', note: 'Confirmed delivered in Arkesel logs' });
    expect(rDeliv.status).toBe(200);
    expect(rDeliv.body.message.status).toBe('sent');

    poolRes = await request(app)
      .get('/api/sms-credits/pool')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(poolRes.body.pool.availableCredits).toBe(19);
  });

  it('exposes live Creator Arkesel reseller balance vs committed church pools and wallets (403 for church admin)', async () => {
    await topUpPool(1000, 'reseller_topup_001');
    const allocRes = await allocateTo('usr-sms-alice', 250, 'reseller_alloc_001');
    expect(allocRes.status).toBe(201);

    setSmsCreditsTestFetchers({
      arkeselFetch: async (url) => {
        expect(String(url)).toContain('/api/v2/clients/balance-details');
        return jsonResponse({
          status: 'success',
          data: {
            sms_balance: '1500',
            main_balance: '42.50 GHS',
          },
        });
      },
    });

    // Church admin is strictly rejected
    const adminRes = await request(app)
      .get('/api/sms-credits/admin/reseller-balance')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(403);

    // Creator sees live Arkesel balance (1500), committed (750 pool + 250 wallet = 1000), headroom (500)
    const creatorRes = await request(app)
      .get('/api/sms-credits/admin/reseller-balance')
      .set('Authorization', `Bearer ${creatorToken}`);
    expect(creatorRes.status).toBe(200);
    expect(creatorRes.body.arkesel.ok).toBe(true);
    expect(creatorRes.body.arkesel.smsCredits).toBe(1500);
    expect(creatorRes.body.arkesel.mainBalance).toBe(42.5);
    expect(creatorRes.body.pools).toMatchObject({
      totalPoolAvailable: 750,
      totalPoolReserved: 0,
      totalWalletManual: 250,
      totalWalletPurchased: 0,
      totalCommittedCredits: 1000,
      churchPoolsCount: 1,
    });
    expect(creatorRes.body.unallocatedCredits).toBe(500);
  });
});
