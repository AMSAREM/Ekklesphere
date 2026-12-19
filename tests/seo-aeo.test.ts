import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { app } from '../server';
import {
  AEO_FAQS,
  DEFAULT_SEO,
  buildStructuredDataGraph,
  getAdminTabSeo,
  getAuthTabSeo,
  getCreatorTabSeo,
  getMemberTabSeo,
  getSettingsTabSeo,
  getUsherSeo,
  resolveRouteSeo,
} from '../src/shared/seoConfig';

describe('SEO, AEO & Per-Page Titles', () => {
  it('assigns distinct, branded titles and descriptions for every public route and portal view', () => {
    const publicRoutes = [
      resolveRouteSeo('/', ''),
      resolveRouteSeo('/app', '?auth=login'),
      resolveRouteSeo('/app', '?auth=org_signup'),
      resolveRouteSeo('/creator', ''),
    ];
    expect(new Set(publicRoutes.map((r) => r.title)).size).toBe(publicRoutes.length);
    expect(resolveRouteSeo('/signup', '').title).toBe(
      resolveRouteSeo('/app', '?auth=org_signup').title
    );
    expect(resolveRouteSeo('/login', '').title).toBe(
      resolveRouteSeo('/app', '?auth=login').title
    );

    const adminTabs = [
      'dashboard',
      'history',
      'insights',
      'analytics',
      'workflows',
      'users',
      'integrations',
      'pastoral',
    ].map((t) => getAdminTabSeo(t, 'Grace Chapel').title);
    expect(new Set(adminTabs).size).toBe(adminTabs.length);
    adminTabs.forEach((title) => expect(title).toContain('Grace Chapel'));

    const settingsTabs = [
      'general',
      'groups',
      'proximity',
      'radar',
      'pastoral',
      'privacy',
      'gateways',
      'staff',
      'billing',
    ].map((t) => getSettingsTabSeo(t, 'Grace Chapel').title);
    expect(new Set(settingsTabs).size).toBe(settingsTabs.length);

    const memberTabs = ['home', 'events', 'give', 'me'].map(
      (t) => getMemberTabSeo(t, 'Grace Chapel').title
    );
    expect(new Set(memberTabs).size).toBe(memberTabs.length);

    expect(getUsherSeo('Grace Chapel', false).title).not.toBe(
      getUsherSeo('Grace Chapel', true).title
    );

    const creatorTabs = [
      'dashboard',
      'organisations',
      'licenses',
      'plans',
      'usage',
      'alerts',
      'announcements',
      'feature_flags',
      'data_requests',
      'audit_log',
      'landing_leads',
      'landing_cms',
      'profile',
    ].map((t) => getCreatorTabSeo(t).title);
    expect(new Set(creatorTabs).size).toBe(creatorTabs.length);

    expect(getAuthTabSeo('login').title).not.toBe(getAuthTabSeo('org_signup').title);
    expect(getAuthTabSeo('login', { isCreatorGate: true }).robots).toBe('noindex, nofollow');
  });

  it('builds a Schema.org JSON-LD graph containing Organization, SoftwareApplication, WebPage, and FAQPage for AEO', () => {
    const graph = buildStructuredDataGraph('https://ekklesphere.example', {
      ...DEFAULT_SEO,
      url: 'https://ekklesphere.example/',
    });
    const types = graph['@graph'].map((node: { '@type': string }) => node['@type']);
    expect(types).toEqual(['Organization', 'SoftwareApplication', 'WebPage', 'FAQPage']);

    const faqNode = graph['@graph'].find(
      (node: { '@type': string }) => node['@type'] === 'FAQPage'
    ) as { mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }> };
    expect(faqNode.mainEntity.length).toBe(AEO_FAQS.length);
    expect(faqNode.mainEntity[0].acceptedAnswer.text.length).toBeGreaterThan(20);
  });

  it('serves /robots.txt, /sitemap.xml, and /llms.txt for search and AI answer engines', async () => {
    const robotsRes = await request(app)
      .get('/robots.txt')
      .set('Host', 'ekklesphere.example');
    expect(robotsRes.status).toBe(200);
    expect(robotsRes.text).toContain('User-agent: *');
    expect(robotsRes.text).toContain('Allow: /llms.txt');
    expect(robotsRes.text).toContain('Sitemap:');
    expect(robotsRes.text).toContain('/sitemap.xml');

    const sitemapRes = await request(app)
      .get('/sitemap.xml')
      .set('Host', 'ekklesphere.example');
    expect(sitemapRes.status).toBe(200);
    expect(sitemapRes.headers['content-type']).toContain('xml');
    expect(sitemapRes.text).toContain('<urlset');
    expect(sitemapRes.text).toContain('/app?auth=org_signup');

    const llmsRes = await request(app)
      .get('/llms.txt')
      .set('Host', 'ekklesphere.example');
    expect(llmsRes.status).toBe(200);
    expect(llmsRes.text).toContain('# Ekklesphere');
    expect(llmsRes.text).toContain('## Frequently Asked Questions');
    expect(llmsRes.text).toContain('Automatic Geofence');
  });

  it('includes baseline SEO and AEO structured data tags in index.html', () => {
    const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    expect(html).toContain('<title>Ekklesphere - Church Management & Proximity Attendance</title>');
    expect(html).toContain('<meta name="description"');
    expect(html).toContain('<meta property="og:site_name" content="Ekklesphere" />');
    expect(html).toContain('<meta name="twitter:title"');
    expect(html).toContain('rel="alternate" type="text/plain" title="LLM Context" href="/llms.txt"');
    expect(html).toContain('id="ekklesphere-seo-jsonld"');
    expect(html).toContain('"@type": "FAQPage"');
  });
});
