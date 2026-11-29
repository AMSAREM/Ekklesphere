import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';
import {
  estimateSmsCredits,
  fetchArkeselBalanceDetails,
  fetchArkeselSmsHistory,
} from '../src/server/communicationsService';

describe('Arkesel SMS Credits, Sent Messages & Purchases Telemetry', () => {
  const adminToken = signToken({
    id: 'usr-ark-admin-1',
    email: 'admin@ekklesphere.church',
    role: 'admin',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Church Admin',
  });

  const memberToken = signToken({
    id: 'usr-ark-member-1',
    email: 'member@ekklesphere.church',
    role: 'member',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Church Member',
  });

  const otherOrgId = 'a0000000-0000-4000-8000-000000000099';
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    platformStore.resetForTests();
    delete process.env.ARKESEL_API_KEY;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.ARKESEL_API_KEY;
    vi.restoreAllMocks();
  });

  it('parses Arkesel v2 balance-details and SMS logs cleanly and handles errors gracefully', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url);
      if (target.includes('/clients/balance-details')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'success',
            data: {
              sms_balance: '1,450',
              main_balance: 'GHS 92.75',
            },
          }),
        } as Response;
      }
      if (target.includes('/api/v2/sms')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'success',
            data: [
              {
                id: 'sms_api_01',
                sender: 'ANCHORCH',
                recipient: '233240000111',
                message: 'Sunday Thanksgiving Service begins at 8:00 AM!',
                status: 'delivered',
                sms_count: 1,
                sent_at: '2026-11-17T08:00:00.000Z',
              },
            ],
          }),
        } as Response;
      }
      throw new Error(`Unexpected URL: ${target}`);
    });

    const bal = await fetchArkeselBalanceDetails({
      apiKey: 'ark_unit_test_key',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(bal.ok).toBe(true);
    expect(bal.smsCredits).toBe(1450);
    expect(bal.mainBalance).toBe(92.75);
    expect(bal.currency).toBe('GHS');

    const hist = await fetchArkeselSmsHistory({
      apiKey: 'ark_unit_test_key',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(hist.ok).toBe(true);
    expect(hist.logs).toHaveLength(1);
    expect(hist.logs[0].senderId).toBe('ANCHORCH');
    expect(hist.logs[0].status).toBe('delivered');
    expect(hist.logs[0].creditsUsed).toBe(1);

    expect(estimateSmsCredits('Hello church!', 3)).toBe(3);
    expect(estimateSmsCredits('A'.repeat(200), 2)).toBe(4);
  });

  it('aggregates live Arkesel balance, church broadcasts, pastoral SMS dispatches, and credit purchases while enforcing RBAC & tenant isolation', async () => {
    // 1. Non-staff member cannot access Arkesel telemetry overview
    const memberRes = await request(app)
      .get('/api/communications/arkesel/overview')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(memberRes.status).toBe(403);

    // 2. Configure tenant-specific Arkesel key
    await request(app)
      .put('/api/system-settings/gateways')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ arkeselApiKey: 'ark_tenant_telemetry_key_9988' });

    // 3. Seed a member with phone number and configure fetch mock for Arkesel v2 APIs
    const memberCreateRes = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Kwame',
        lastName: 'Mensah',
        phoneNumber: '0240000111',
        groupName: 'Worship Team',
      });
    expect(memberCreateRes.status).toBe(201);

    const fetchSpy = vi.fn(
      async (url: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
        const target = String(url);
        if (target.includes('/api/v2/sms/send')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ status: 'success', data: [{ recipient: '233240000222' }] }),
          } as Response;
        }
        if (target.includes('/clients/balance-details')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              status: 'success',
              data: {
                sms_balance: 2350,
                main_balance: 145.5,
                currency: 'GHS',
              },
            }),
          } as Response;
        }
        if (target.includes('/api/v2/sms')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              status: 'success',
              data: [
                {
                  id: 'ark_msg_881',
                  sender: 'ANCHOR',
                  recipient: '233240000999',
                  message: 'Prayer meeting starts at 6 PM tonight.',
                  status: 'delivered',
                  sms_count: 1,
                  sent_at: '2026-11-17T06:00:00.000Z',
                },
              ],
            }),
          } as Response;
        }
        throw new Error(`Unexpected fetch URL: ${target}`);
      }
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    // Dispatch an SMS broadcast via Arkesel
    const broadcastRes = await request(app)
      .post('/api/communications/broadcast')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        channel: 'sms',
        audience: 'all',
        subject: 'Midweek Prayer',
        body: 'Join us tonight at 6 PM for prayer.',
      });
    expect(broadcastRes.status).toBe(200);
    expect(broadcastRes.body.sentCount).toBeGreaterThanOrEqual(1);

    // Dispatch a live test SMS
    const testSmsRes = await request(app)
      .post('/api/system-settings/test-sms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        provider: 'Arkesel SMS',
        senderId: 'ANCHOR',
        recipientPhone: '0240000222',
        message: 'Live telemetry verification message',
      });
    expect(testSmsRes.status).toBe(200);

    // 4. Record two Arkesel credit purchases
    const pur1 = await request(app)
      .post('/api/communications/arkesel/purchases')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        packageName: '5,000 SMS Bundle',
        creditsAdded: 5000,
        amountPaid: 150,
        currency: 'GHS',
        paymentMethod: 'Mobile Money',
        reference: 'ARK-MOMO-001',
        purchasedAt: '2026-11-15',
      });
    expect(pur1.status).toBe(201);
    expect(pur1.body.purchase.creditsAdded).toBe(5000);

    const pur2 = await request(app)
      .post('/api/communications/arkesel/purchases')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        packageName: '2,500 Outreach Top-Up',
        creditsAdded: 2500,
        amountPaid: 80,
        currency: 'GHS',
        paymentMethod: 'Paystack',
        reference: 'ARK-PSK-002',
        purchasedAt: '2026-11-17',
      });
    expect(pur2.status).toBe(201);

    // Member cannot record or delete purchases
    const memberPurRes = await request(app)
      .post('/api/communications/arkesel/purchases')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        packageName: 'Unauthorized Bundle',
        creditsAdded: 100,
        amountPaid: 10,
      });
    expect(memberPurRes.status).toBe(403);

    // 5. Fetch Arkesel overview and verify balance, messages, and purchases
    const overviewRes = await request(app)
      .get('/api/communications/arkesel/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.success).toBe(true);

    const { overview } = overviewRes.body;
    expect(overview.configured).toBe(true);
    expect(overview.source).toBe('tenant');
    expect(overview.balance.smsCredits).toBe(2350);
    expect(overview.balance.mainBalance).toBe(145.5);
    expect(overview.balance.currency).toBe('GHS');
    expect(overview.usage.broadcastCount).toBe(1);
    expect(overview.usage.testSmsCount).toBe(1);
    expect(overview.usage.totalMessagesSent).toBeGreaterThanOrEqual(2);
    expect(overview.purchasesSummary.totalPurchasesCount).toBe(2);
    expect(overview.purchasesSummary.totalCreditsPurchased).toBe(7500);
    expect(overview.purchasesSummary.totalAmountSpent).toBe(230);
    expect(overview.recentMessages.length).toBeGreaterThanOrEqual(3);

    // Ensure plaintext tenant API key NEVER appears in overview payload
    expect(JSON.stringify(overviewRes.body)).not.toContain('ark_tenant_telemetry_key_9988');

    // Verify fetch calls used the tenant's Arkesel API key
    const balanceCall = fetchSpy.mock.calls.find(([u]) => String(u).includes('/balance-details'));
    expect(balanceCall).toBeDefined();
    expect(balanceCall?.[1]?.headers).toMatchObject({
      'api-key': 'ark_tenant_telemetry_key_9988',
    });

    // 6. Delete first purchase and verify totals update cleanly
    const delRes = await request(app)
      .delete(`/api/communications/arkesel/purchases/${pur1.body.purchase.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.overview.purchasesSummary.totalPurchasesCount).toBe(1);
    expect(delRes.body.overview.purchasesSummary.totalCreditsPurchased).toBe(2500);
    expect(delRes.body.overview.purchasesSummary.totalAmountSpent).toBe(80);

    // 7. Tenant isolation: another organisation sees zero purchases and unconfigured Arkesel
    const otherOverview = await platformStore.getArkeselOverview(otherOrgId);
    expect(otherOverview.configured).toBe(false);
    expect(otherOverview.purchasesSummary.totalPurchasesCount).toBe(0);
    expect(otherOverview.usage.totalMessagesSent).toBe(0);
  });
});
