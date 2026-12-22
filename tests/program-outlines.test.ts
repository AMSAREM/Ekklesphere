import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { programOutlinesStore } from '../src/server/programOutlinesStore';
import {
  PROGRAM_OUTLINE_FORMATS,
  PROGRAM_OUTLINE_TEMPLATES,
  PROGRAM_STARTER_PRESETS,
  buildOutlineFromPreset,
  recalculateScheduleTimes,
} from '../src/shared/programOutlinePresets';
import { buildOutlineExportFilename } from '../src/utils/programOutlineExport';

describe('Service & Program Outlines Studio', () => {
  const adminToken = signToken({
    id: 'outline-admin-1',
    email: 'admin@grace.church',
    role: 'admin',
    name: 'Church Admin',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    is_creator: false,
  });

  const memberToken = signToken({
    id: 'outline-member-1',
    email: 'member@grace.church',
    role: 'member',
    name: 'Church Member',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    is_creator: false,
  });

  const otherOrgAdminToken = signToken({
    id: 'outline-admin-other',
    email: 'admin@other.church',
    role: 'admin',
    name: 'Other Admin',
    organization_id: '22222222-2222-4222-8222-222222222222',
    is_creator: false,
  });

  beforeEach(() => {
    programOutlinesStore.resetForTests();
  });

  it('defines multi-tenant RLS migration for public.program_outlines', () => {
    const sqlPath = path.resolve(
      process.cwd(),
      'supabase/migrations/20261220000000_program_outlines.sql'
    );
    expect(fs.existsSync(sqlPath)).toBe(true);
    const sql = fs.readFileSync(sqlPath, 'utf8');
    expect(sql).toContain('public.program_outlines');
    expect(sql).toContain('enable row level security');
    expect(sql).toContain('organization_id');
  });

  it('provides 6 visual templates, 4 paper formats, and cascading schedule time calculation', () => {
    expect(PROGRAM_OUTLINE_TEMPLATES.length).toBe(6);
    expect(PROGRAM_OUTLINE_FORMATS.length).toBe(4);
    expect(PROGRAM_STARTER_PRESETS.length).toBe(6);

    const preset = PROGRAM_STARTER_PRESETS[0];
    const outline = buildOutlineFromPreset(preset, {
      organizationId: TEST_ANCHOR_ORGANIZATION_ID,
      date: '2026-12-20',
      venue: 'Main Sanctuary',
    });
    expect(outline.items.length).toBeGreaterThan(4);

    const recalc = recalculateScheduleTimes('09:00', [
      { id: 'd1', type: 'divider', time: '', title: 'Opening' },
      { id: 's1', type: 'segment', time: '', durationMinutes: 15, title: 'Worship' },
      { id: 's2', type: 'segment', time: '', durationMinutes: 30, title: 'Sermon' },
    ]);
    expect(recalc.items[1].time).toBe('9:00 AM');
    expect(recalc.items[2].time).toBe('9:15 AM');
    expect(recalc.endTime).toBe('09:45');

    expect(
      buildOutlineExportFilename({ title: 'Christmas Eve Candlelight!', date: '2026-12-24' }, 'pdf')
    ).toBe('christmas-eve-candlelight-2026-12-24.pdf');
    expect(
      buildOutlineExportFilename({ title: 'Sunday Service', date: '2026-12-20' }, 'png')
    ).toBe('sunday-service-2026-12-20.png');
  });

  it('supports org-scoped CRUD for admins and blocks member mutations & cross-tenant access', async () => {
    // Member cannot create
    const memberCreate = await request(app)
      .post('/api/program-outlines')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Unauthorized Program' });
    expect(memberCreate.status).toBe(403);

    // Admin creates outline
    const createRes = await request(app)
      .post('/api/program-outlines')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Sunday Celebration Service',
        subtitle: 'Order of Service',
        theme: 'Walking in Light',
        date: '2026-12-20',
        startTime: '09:00',
        templateId: 'royal_navy',
        format: 'a4_portrait',
        items: [
          { id: 'i1', type: 'segment', time: '9:00 AM', durationMinutes: 20, title: 'Praise & Worship' },
        ],
      });

    expect(createRes.status).toBe(201);
    const createdId = createRes.body?.outline?.id;
    expect(typeof createdId).toBe('string');

    // Member in same org can read
    const memberList = await request(app)
      .get('/api/program-outlines')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(memberList.status).toBe(200);
    expect(memberList.body.outlines.length).toBe(1);

    // Admin updates outline
    const updateRes = await request(app)
      .patch(`/api/program-outlines/${createdId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ready', templateId: 'burgundy_vespers' });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.outline.status).toBe('ready');
    expect(updateRes.body.outline.templateId).toBe('burgundy_vespers');

    // Different organisation cannot read or delete
    const otherList = await request(app)
      .get('/api/program-outlines')
      .set('Authorization', `Bearer ${otherOrgAdminToken}`);
    expect(otherList.status).toBe(200);
    expect(otherList.body.outlines.length).toBe(0);

    const otherDelete = await request(app)
      .delete(`/api/program-outlines/${createdId}`)
      .set('Authorization', `Bearer ${otherOrgAdminToken}`);
    expect(otherDelete.status).toBe(404);

    // Same org admin deletes cleanly
    const delRes = await request(app)
      .delete(`/api/program-outlines/${createdId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.ok).toBe(true);
  });
});
