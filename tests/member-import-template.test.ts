import { describe, it, expect } from 'vitest';
import request from 'supertest';
import Papa from 'papaparse';
import { app } from '../server';
import { signToken } from '../lib/auth';
import {
  generateMemberImportTemplate,
  getTemplateColumns,
  getTemplateHeaders,
} from '../src/shared/memberImportTemplate';
import {
  mapHeaderToMemberField,
  validateMemberImportBatch,
} from '../src/shared/memberImportValidation';

describe('Member Import Template Generator & Round-Trip Validation', () => {
  it('maps every header in full (30-col) and essential (10-col) templates to a valid Person field', () => {
    const fullHeaders = getTemplateHeaders('full');
    const essentialHeaders = getTemplateHeaders('essential');

    expect(fullHeaders.length).toBe(30);
    expect(essentialHeaders.length).toBe(10);
    expect(fullHeaders).toContain('EMAIL');
    expect(fullHeaders).toContain('STATUS');

    for (const header of fullHeaders) {
      expect(mapHeaderToMemberField(header)).not.toBeNull();
    }
    for (const header of essentialHeaders) {
      expect(mapHeaderToMemberField(header)).not.toBeNull();
    }

    const requiredCols = getTemplateColumns('full').filter((c) => c.required);
    expect(requiredCols.map((c) => c.header)).toEqual([
      'FIRST NAME',
      'LASTNAME',
      'PHONE NUMBER',
    ]);
  });

  it('produces CSV and TSV sample templates that parse cleanly and pass validation with zero errors or warnings', () => {
    for (const variant of ['full', 'essential'] as const) {
      for (const format of ['csv', 'tsv'] as const) {
        const template = generateMemberImportTemplate({
          variant,
          includeSamples: true,
          format,
          includeBom: format === 'csv',
        });

        expect(template.rowCount).toBe(2);
        const withoutBom = template.content.replace(/^\uFEFF/, '');
        const parsed = Papa.parse<Record<string, string>>(withoutBom, {
          header: true,
          skipEmptyLines: 'greedy',
        });

        expect(parsed.errors).toHaveLength(0);
        expect(parsed.data).toHaveLength(2);

        const validated = validateMemberImportBatch(parsed.data, [], 'skip');
        expect(validated.summary).toMatchObject({
          total: 2,
          valid: 2,
          invalid: 0,
          newInserts: 2,
          updates: 0,
          skipped: 0,
        });
        expect(validated.rows[0].warnings).toEqual([]);
        expect(validated.rows[1].warnings).toEqual([]);
        expect(validated.rows[0].data.status).toBe('member');
        expect(validated.rows[1].data.status).toBe('visitor');
      }
    }
  });

  it('sanitizes formula-like prefixes when dynamic church group names are used in sample rows', () => {
    const template = generateMemberImportTemplate({
      variant: 'essential',
      includeSamples: true,
      format: 'csv',
      groupNames: ['=SUM(A1:A2) Cell', '+Dangerous Cell'],
      departmentNames: ['@CmdMinistry'],
    });

    const parsed = Papa.parse<Record<string, string>>(template.rawText, {
      header: true,
      skipEmptyLines: 'greedy',
    });

    expect(parsed.data[0]['HOME CELL GROUP']).toBe('SUM(A1:A2) Cell');
    expect(parsed.data[1]['HOME CELL GROUP']).toBe('Dangerous Cell');
    expect(parsed.data[0].DEPARTMENT).toBe('CmdMinistry');
  });
});

describe('GET /api/members/import/template HTTP Endpoint', () => {
  const adminToken = signToken({
    id: 'usr-tpl-admin',
    email: 'tpl-admin@ekklesphere.church',
    role: 'admin',
    name: 'Template Admin',
  });

  const memberToken = signToken({
    id: 'usr-tpl-member',
    email: 'tpl-member@ekklesphere.church',
    role: 'member',
    name: 'Regular Member',
  });

  const usherToken = signToken({
    id: 'usr-tpl-usher',
    email: 'tpl-usher@ekklesphere.church',
    role: 'usher',
    name: 'Door Usher',
  });

  it('enforces authentication and admin/pastoral RBAC', async () => {
    const unauth = await request(app).get('/api/members/import/template');
    expect(unauth.status).toBe(401);

    const memberRes = await request(app)
      .get('/api/members/import/template')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(memberRes.status).toBe(403);

    const usherRes = await request(app)
      .get('/api/members/import/template')
      .set('Authorization', `Bearer ${usherToken}`);
    expect(usherRes.status).toBe(403);
  });

  it('rejects invalid query parameters with 400', async () => {
    const badVariant = await request(app)
      .get('/api/members/import/template?variant=compact')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(badVariant.status).toBe(400);

    const badFormat = await request(app)
      .get('/api/members/import/template?format=xlsx')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(badFormat.status).toBe(400);

    const badSamples = await request(app)
      .get('/api/members/import/template?samples=maybe')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(badSamples.status).toBe(400);
  });

  it('returns downloadable CSV and TSV templates with expected attachment headers and validated rows', async () => {
    const fullBlank = await request(app)
      .get('/api/members/import/template')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(fullBlank.status).toBe(200);
    expect(fullBlank.headers['content-type']).toContain('text/csv');
    expect(fullBlank.headers['content-disposition']).toContain(
      'ekklesphere_member_import_template_full_blank.csv'
    );
    expect(fullBlank.text.startsWith('\uFEFF')).toBe(true);
    expect(fullBlank.text).toContain('FIRST NAME');
    expect(fullBlank.text).toContain('STATUS');

    const essentialSamples = await request(app)
      .get('/api/members/import/template?variant=essential&samples=true&format=csv')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(essentialSamples.status).toBe(200);
    expect(essentialSamples.headers['content-disposition']).toContain(
      'ekklesphere_member_import_template_essential_with_samples.csv'
    );

    const parsed = Papa.parse<Record<string, string>>(
      essentialSamples.text.replace(/^\uFEFF/, ''),
      {
        header: true,
        skipEmptyLines: 'greedy',
      }
    );
    expect(parsed.data).toHaveLength(2);
    const validated = validateMemberImportBatch(parsed.data, [], 'skip');
    expect(validated.summary.valid).toBe(2);
    expect(validated.summary.invalid).toBe(0);

    const tsvRes = await request(app)
      .get('/api/members/import/template?variant=essential&samples=true&format=tsv')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(tsvRes.status).toBe(200);
    expect(tsvRes.headers['content-type']).toContain('text/tab-separated-values');
    expect(tsvRes.headers['content-disposition']).toContain('.tsv');
  });
});
