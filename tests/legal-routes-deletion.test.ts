import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { app } from '../server';
import { platformStore } from '../src/server/platformStore';
import {
  isPublicLandingLocation,
  isSafeAppRouteTarget,
  resolvePublicLegalPageFromLocation,
} from '../src/utils/authRoute';

describe('Public Legal Routes (Privacy Policy, Terms of Service, Data Deletion)', () => {
  beforeEach(() => {
    platformStore.resetForTests();
  });

  it('resolves legal routes from pathnames and query parameters cleanly', () => {
    expect(resolvePublicLegalPageFromLocation('/privacy', '')).toBe('privacy');
    expect(resolvePublicLegalPageFromLocation('/privacy-policy/', '')).toBe('privacy');
    expect(resolvePublicLegalPageFromLocation('/terms', '')).toBe('terms');
    expect(resolvePublicLegalPageFromLocation('/terms-of-service', '')).toBe('terms');
    expect(resolvePublicLegalPageFromLocation('/data-deletion', '')).toBe('data-deletion');
    expect(resolvePublicLegalPageFromLocation('/deletion', '')).toBe('data-deletion');
    expect(resolvePublicLegalPageFromLocation('/', '?legal=privacy')).toBe('privacy');
    expect(resolvePublicLegalPageFromLocation('/', '?legal=terms')).toBe('terms');
    expect(resolvePublicLegalPageFromLocation('/', '?legal=data-deletion')).toBe('data-deletion');
    expect(resolvePublicLegalPageFromLocation('/', '')).toBeNull();
  });

  it('marks legal pages as safe app route targets and distinct from landing root', () => {
    expect(isSafeAppRouteTarget('/privacy')).toBe(true);
    expect(isSafeAppRouteTarget('/terms')).toBe(true);
    expect(isSafeAppRouteTarget('/data-deletion')).toBe(true);
    expect(isSafeAppRouteTarget('/#platform')).toBe(true);

    expect(isPublicLandingLocation('/privacy', '')).toBe(false);
    expect(isPublicLandingLocation('/terms', '')).toBe(false);
    expect(isPublicLandingLocation('/data-deletion', '')).toBe(false);
    expect(isPublicLandingLocation('/', '?legal=privacy')).toBe(false);
    expect(isPublicLandingLocation('/', '')).toBe(true);
  });

  it('links Privacy policy, Terms of service, and Data deletion in LandingFooter without dummy #top links', () => {
    const footerSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/landing/LandingFooter.tsx'),
      'utf8'
    );
    expect(footerSource).toContain('href="/privacy"');
    expect(footerSource).toContain('href="/terms"');
    expect(footerSource).toContain('href="/data-deletion"');
    expect(footerSource).not.toContain('<a href="#top" className="hover:text-white">');
  });

  it('validates and persists POST /api/public/data-deletion submissions', async () => {
    const badRes = await request(app)
      .post('/api/public/data-deletion')
      .send({ fullName: 'A', email: 'not-an-email' });
    expect(badRes.status).toBe(400);
    expect(badRes.body?.error).toBe('validation_error');

    const okRes = await request(app)
      .post('/api/public/data-deletion')
      .send({
        fullName: 'Abena Boateng',
        email: 'abena.boateng@example.org',
        phone: '+233240001122',
        churchName: 'Grace Chapel International',
        deletionScope: 'full_account_and_profile',
        message: 'Please remove my former member profile.',
      });

    expect(okRes.status).toBe(201);
    expect(okRes.body?.ok).toBe(true);
    expect(okRes.body?.status).toBe('received');
    expect(typeof okRes.body?.referenceId).toBe('string');
    expect(okRes.body.referenceId.length).toBeGreaterThan(3);

    const leads = await platformStore.listLandingLeads({ leadType: 'contact_inquiry' });
    const saved = leads.find((item) => item.id === okRes.body.referenceId);
    expect(saved).toBeDefined();
    expect(saved?.email).toBe('abena.boateng@example.org');
    expect(saved?.sourceSection).toBe('legal_data_deletion');
    expect(saved?.interest).toContain('Data Deletion Request');
  });
});
