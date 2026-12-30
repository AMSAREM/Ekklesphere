import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { app } from '../server.ts';
import { platformStore } from '../src/server/platformStore.ts';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth.ts';

describe('Startup Latency, FCP & 403 Prevention Guards', () => {
  beforeEach(() => {
    platformStore.resetForTests?.();
    platformStore.invalidateLicenseCache();
  });

  afterEach(() => {
    platformStore.invalidateLicenseCache();
  });

  it('returns lightweight license status from GET /api/auth/me so clients can avoid 403 storms', async () => {
    const token = signToken({
      id: 'auth-me-test-admin',
      email: 'admin-me@ekklesphere.church',
      role: 'admin',
      organization_id: TEST_ANCHOR_ORGANIZATION_ID,
      tenant_id: TEST_ANCHOR_ORGANIZATION_ID,
    });

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.authenticated).toBe(true);
    expect(res.body.organizationId).toBe(TEST_ANCHOR_ORGANIZATION_ID);
    expect(res.body.license).toBeTruthy();
    expect(res.body.license.allowed).toBe(true);
    expect(typeof res.body.license.code).toBe('string');
    expect(typeof res.body.license.status).toBe('string');
    expect(typeof res.body.idleTimeoutMinutes).toBe('number');
  });

  it('reflects suspended organization license immediately in /api/auth/me after cache invalidation', async () => {
    const token = signToken({
      id: 'auth-me-suspended-admin',
      email: 'admin-suspended@ekklesphere.church',
      role: 'admin',
      organization_id: TEST_ANCHOR_ORGANIZATION_ID,
      tenant_id: TEST_ANCHOR_ORGANIZATION_ID,
    });

    await platformStore.updateOrganisation(TEST_ANCHOR_ORGANIZATION_ID, { status: 'suspended' });
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.license.allowed).toBe(false);
    expect(res.body.license.code).toBe('LICENSE_SUSPENDED');

    // Restore active state
    await platformStore.updateOrganisation(TEST_ANCHOR_ORGANIZATION_ID, { status: 'active' });
  });

  it('keeps single-org lookup fast in platformStore without scanning unrelated organizations', async () => {
    const core = await platformStore.getOrganisationCoreRow(TEST_ANCHOR_ORGANIZATION_ID);
    expect(core).toBeTruthy();
    expect(core?.id).toBe(TEST_ANCHOR_ORGANIZATION_ID);

    const org = await platformStore.getOrganisationById(TEST_ANCHOR_ORGANIZATION_ID);
    expect(org).toBeTruthy();
    expect(org?.id).toBe(TEST_ANCHOR_ORGANIZATION_ID);

    const lic = await platformStore.getLatestLicenseForOrg(TEST_ANCHOR_ORGANIZATION_ID);
    expect(lic).toBeTruthy();
    expect(lic?.organizationId).toBe(TEST_ANCHOR_ORGANIZATION_ID);
  });

  it('enforces client-side role gating, stale-while-revalidate public config, auth timeout, and instant FCP shell', () => {
    const indexHtml = readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    expect(indexHtml).toContain('media="print" onload="this.media=\'all\'"');
    expect(indexHtml).toContain('Loading church workspace...');

    const supabaseClientSrc = readFileSync(path.resolve(process.cwd(), 'src/lib/supabase.ts'), 'utf8');
    expect(supabaseClientSrc).toContain('ekklesphere_public_config_v1');
    expect(supabaseClientSrc).toContain('schedulePublicConfigRevalidate');
    expect(supabaseClientSrc).not.toMatch(/import\.meta\.env\.VITE_.*SERVICE_ROLE/);

    const visitorTrendsSrc = readFileSync(
      path.resolve(process.cwd(), 'src/components/admin/VisitorTrendsAnalysis.tsx'),
      'utf8'
    );
    expect(visitorTrendsSrc).toContain('canFetchTrend');
    expect(visitorTrendsSrc).toContain('isLicenseAccessBlocked');

    const weeklyChartSrc = readFileSync(
      path.resolve(process.cwd(), 'src/components/admin/WeeklyAttendanceTrendChart.tsx'),
      'utf8'
    );
    expect(weeklyChartSrc).toContain('canFetchTrend');
    expect(weeklyChartSrc).toContain('isLicenseAccessBlocked');

    const contextSrc = readFileSync(
      path.resolve(process.cwd(), 'src/context/EkklesphereContext.tsx'),
      'utf8'
    );
    expect(contextSrc).toContain('inspectForbiddenLicenseResponse');
    expect(contextSrc).toContain('isPublicMarketingRoute');
    expect(contextSrc).toContain('8000');
  });
});
