import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';

describe('Resend Email Gateway Activation, Encrypted Per-Tenant Key & Verification', () => {
  const adminToken = signToken({
    id: 'usr-resend-admin-1',
    email: 'admin@ekklesphere.church',
    role: 'admin',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Church Admin',
  });

  const memberToken = signToken({
    id: 'usr-resend-member-1',
    email: 'member@ekklesphere.church',
    role: 'member',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Church Member',
  });

  const otherOrgId = 'b0000000-0000-4000-8000-000000000088';
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    platformStore.resetForTests();
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    platformStore.setSupabaseTestHooks({ client: null });
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;
    vi.restoreAllMocks();
  });

  it('activates, masks, clears, and isolates per-tenant Resend API keys with RBAC enforcement', async () => {
    // Unconfigured initially
    const initialStatus = await request(app)
      .get('/api/communications/status')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(initialStatus.status).toBe(200);
    expect(initialStatus.body.resendConfigured).toBe(false);
    expect(initialStatus.body.resendSource).toBe('none');
    expect(initialStatus.body.resendKeyMasked).toBeNull();

    // Non-admin member cannot save Resend key
    const deniedSave = await request(app)
      .put('/api/system-settings/gateways')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ resendApiKey: 're_unauthorized_key_9988' });
    expect(deniedSave.status).toBe(403);

    // Admin activates Resend key
    const saveRes = await request(app)
      .put('/api/system-settings/gateways')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ resendApiKey: 're_live_church_secret_4433' });

    expect(saveRes.status).toBe(200);
    expect(saveRes.body.success).toBe(true);
    expect(saveRes.body.gateways.resendConfigured).toBe(true);
    expect(saveRes.body.gateways.resendSource).toBe('tenant');
    expect(saveRes.body.gateways.resendKeyMasked).toBe('••••4433');
    expect(JSON.stringify(saveRes.body)).not.toContain('re_live_church_secret_4433');

    // Member sees configured=true but never masked secret
    const memberStatus = await request(app)
      .get('/api/communications/status')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(memberStatus.status).toBe(200);
    expect(memberStatus.body.resendConfigured).toBe(true);
    expect(memberStatus.body.resendSource).toBe('tenant');
    expect(memberStatus.body.resendKeyMasked).toBeNull();

    // Other church tenant remains isolated
    const otherSummary = await platformStore.getTenantGatewayConfigSummary(otherOrgId);
    expect(otherSummary.resendConfigured).toBe(false);
    expect(otherSummary.resendSource).toBe('none');

    // Clearing removes the tenant key
    const clearRes = await request(app)
      .put('/api/system-settings/gateways')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ clearResendApiKey: true });
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.gateways.resendConfigured).toBe(false);
    expect(clearRes.body.gateways.resendSource).toBe('none');
  });

  it('verifies Resend API key via /api/system-settings/test-resend and sends emails via /test-email and /broadcast without platform env var', async () => {
    await request(app)
      .put('/api/system-settings/gateways')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ resendApiKey: 're_tenant_verified_7766' });

    await platformStore.createMember(
      TEST_ANCHOR_ORGANIZATION_ID,
      {
        firstName: 'Kofi',
        lastName: 'Boateng',
        email: 'kofi@ekklesphere.church',
        status: 'member',
      },
      { skipAutoCredentials: true }
    );

    const fetchSpy = vi.fn(async (url: RequestInfo | URL, _init?: RequestInit) => {
      const target = String(url);
      if (target === 'https://api.resend.com/domains') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              { id: 'dom_1', name: 'mail.gracechurch.org', status: 'verified' },
              { id: 'dom_2', name: 'sandbox.gracechurch.org', status: 'pending' },
            ],
          }),
        } as Response;
      }
      if (target === 'https://api.resend.com/emails') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 're_email_test_101' }),
        } as Response;
      }
      if (target === 'https://api.resend.com/emails/batch') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: 're_batch_201' }, { id: 're_batch_202' }] }),
        } as Response;
      }
      throw new Error(`Unexpected fetch URL: ${target}`);
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    // 1. Verify Resend API key
    const verifyRes = await request(app)
      .post('/api/system-settings/test-resend')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.success).toBe(true);
    expect(verifyRes.body.source).toBe('tenant');
    expect(verifyRes.body.verifiedDomains).toEqual(['mail.gracechurch.org']);
    expect(fetchSpy.mock.calls[0][1]?.headers).toMatchObject({
      Authorization: 'Bearer re_tenant_verified_7766',
    });

    // 2. Send live test email
    const testEmailRes = await request(app)
      .post('/api/system-settings/test-email')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ recipientEmail: 'pastor@ekklesphere.church' });
    expect(testEmailRes.status).toBe(200);
    expect(testEmailRes.body.success).toBe(true);
    expect(testEmailRes.body.source).toBe('tenant');
    expect(testEmailRes.body.emailIds).toEqual(['re_email_test_101']);
    expect(fetchSpy.mock.calls[1][1]?.headers).toMatchObject({
      Authorization: 'Bearer re_tenant_verified_7766',
    });

    // 3. Send congregational email broadcast
    const broadcastRes = await request(app)
      .post('/api/communications/broadcast')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        channel: 'email',
        audience: 'all',
        subject: 'Sunday Worship Service Update',
        body: 'Service begins promptly at 8:30 AM this Sunday.',
      });
    expect(broadcastRes.status).toBe(200);
    expect(broadcastRes.body.success).toBe(true);
    expect(broadcastRes.body.provider).toBe('Resend Email');
    expect(broadcastRes.body.sentCount).toBeGreaterThanOrEqual(1);
  });

  it('persists and reads tenant Resend key via organizations.settings fallback when tenant_gateway_secrets lacks resend columns', async () => {
    const gatewayRow: Record<string, any> = {
      organization_id: TEST_ANCHOR_ORGANIZATION_ID,
      arkesel_api_key_enc: null,
      arkesel_api_key_masked: null,
      paystack_public_key: null,
      paystack_secret_key_enc: null,
      paystack_secret_key_masked: null,
    };
    const orgRow: Record<string, any> = {
      id: TEST_ANCHOR_ORGANIZATION_ID,
      name: 'Grace Covenant Church',
      settings: {},
    };

    const fakeSupabase: any = {
      from(table: string) {
        if (table === 'tenant_gateway_secrets') {
          return {
            select() {
              const chain: any = {
                eq: () => chain,
                maybeSingle: () => Promise.resolve({ data: { ...gatewayRow }, error: null }),
              };
              return chain;
            },
            upsert(payload: Record<string, any>) {
              if ('resend_api_key_enc' in payload) {
                return Promise.resolve({
                  error: {
                    code: 'PGRST204',
                    message:
                      "Could not find the 'resend_api_key_enc' column of 'tenant_gateway_secrets' in the schema cache",
                  },
                });
              }
              Object.assign(gatewayRow, payload);
              return Promise.resolve({ error: null });
            },
          };
        }

        if (table === 'organizations') {
          return {
            select() {
              const chain: any = {
                eq: () => chain,
                maybeSingle: () => Promise.resolve({ data: orgRow, error: null }),
              };
              return chain;
            },
            update(patch: Record<string, any>) {
              return {
                eq: () => {
                  Object.assign(orgRow, patch);
                  return Promise.resolve({ error: null });
                },
              };
            },
          };
        }

        if (table === 'audit_log') {
          return {
            insert: () => Promise.resolve({ error: null }),
          };
        }

        throw new Error(`Unexpected table: ${table}`);
      },
    };

    platformStore.setSupabaseTestHooks({ client: fakeSupabase });

    const saved = await platformStore.saveTenantGatewayKeys(
      TEST_ANCHOR_ORGANIZATION_ID,
      { resendApiKey: 're_premigration_fallback_1234' },
      { email: 'admin@ekklesphere.church', role: 'admin' }
    );

    expect(saved.resendConfigured).toBe(true);
    expect(saved.resendSource).toBe('tenant');
    expect(saved.resendKeyMasked).toBe('••••1234');
    expect(orgRow.settings._encrypted_gateway_secrets.resend_api_key_enc).toMatch(/^tgv1:/);

    const resolved = await platformStore.getResolvedResendApiKey(TEST_ANCHOR_ORGANIZATION_ID);
    expect(resolved.source).toBe('tenant');
    expect(resolved.apiKey).toBe('re_premigration_fallback_1234');
  });
});
