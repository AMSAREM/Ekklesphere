import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { signToken, TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';
import {
  findExistingMemberDuplicate,
  getPhoneMatchKey,
  normalizeComparablePhone,
} from '../src/shared/duplicateDetection';

describe('Duplicate Detection for Membership & Visitation Registration', () => {
  const adminToken = signToken({
    id: 'usr-dup-admin',
    email: 'admin@ekklesphere.church',
    role: 'admin',
    designation: 'Administrator',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Church Admin',
  });

  const usherToken = signToken({
    id: 'usr-dup-usher',
    email: 'usher@ekklesphere.church',
    role: 'usher',
    designation: 'Usher',
    organization_id: TEST_ANCHOR_ORGANIZATION_ID,
    name: 'Door Usher',
  });

  beforeEach(() => {
    platformStore.resetForTests();
  });

  it('normalizes Ghana and international phone formats to match consistently', () => {
    const formats = [
      '0241234567',
      '024 123 4567',
      '024-123-4567',
      '241234567',
      '233241234567',
      '+233 24 123 4567',
      '00233241234567',
    ];
    for (const f of formats) {
      expect(normalizeComparablePhone(f)).toBe('+233241234567');
      expect(getPhoneMatchKey(f)).toBe('241234567');
    }
  });

  it('detects phone, email, member_id (exact) and full name (possible) while honoring excludeId', () => {
    const roster = [
      {
        id: 'm-1',
        firstName: 'Kwame',
        lastName: 'Mensah',
        phoneE164: '+233241234567',
        email: 'kwame@church.org',
        memberId: 'MEM-001',
        groupName: 'Grace Cell',
        status: 'member',
      },
      {
        id: 'v-1',
        firstName: 'Ama',
        lastName: 'Boateng',
        phoneE164: '+233559998887',
        status: 'visitor',
      },
    ];

    const phoneDup = findExistingMemberDuplicate(roster, { phone: '024 123 4567' }, { context: 'visitor' });
    expect(phoneDup.isDuplicate).toBe(true);
    expect(phoneDup.severity).toBe('exact');
    expect(phoneDup.matchedBy).toBe('phone');
    expect(phoneDup.isVisitor).toBe(false);
    expect(phoneDup.message).toContain('Kwame Mensah');
    expect(phoneDup.message).toContain('already registered as a church member');

    const selfEdit = findExistingMemberDuplicate(
      roster,
      { phone: '0241234567', email: 'kwame@church.org', memberId: 'MEM-001' },
      { excludeId: 'm-1' }
    );
    expect(selfEdit.isDuplicate).toBe(false);

    const nameOnly = findExistingMemberDuplicate(roster, { firstName: 'kwame', lastName: 'mensah', phone: '0200000000' });
    expect(nameOnly.isDuplicate).toBe(true);
    expect(nameOnly.severity).toBe('possible');
    expect(nameOnly.matchedBy).toBe('name');

    const emailDup = findExistingMemberDuplicate(roster, { email: 'KWAME@CHURCH.ORG' });
    expect(emailDup.isDuplicate).toBe(true);
    expect(emailDup.matchedBy).toBe('email');

    const idDup = findExistingMemberDuplicate(roster, { memberId: 'mem-001' });
    expect(idDup.isDuplicate).toBe(true);
    expect(idDup.matchedBy).toBe('member_id');
  });

  it('blocks duplicate member phone/email/memberId on POST /api/members and PUT /api/members/:id', async () => {
    const first = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Kofi',
        lastName: 'Asante',
        phoneE164: '+233244112233',
        email: 'kofi@example.com',
        memberId: 'ECC-101',
        groupName: 'Faith Cell',
      });
    expect(first.status).toBe(201);

    const dupPhone = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Another',
        lastName: 'Person',
        phoneE164: '0244 112 233',
      });
    expect(dupPhone.status).toBe(409);
    expect(dupPhone.body.code).toBe('DUPLICATE_MEMBER');
    expect(dupPhone.body.matchedBy).toBe('phone');
    expect(dupPhone.body.message).toContain('Kofi Asante');

    const dupEmail = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Second',
        lastName: 'User',
        phoneE164: '+233209999111',
        email: 'KOFI@EXAMPLE.COM',
      });
    expect(dupEmail.status).toBe(409);
    expect(dupEmail.body.matchedBy).toBe('email');

    const second = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Esi',
        lastName: 'Mensah',
        phoneE164: '+233205556667',
        email: 'esi@example.com',
      });
    expect(second.status).toBe(201);

    // Editing self with same phone is allowed
    const selfUpdate = await request(app)
      .put(`/api/members/${second.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ phoneE164: '+233205556667', groupName: 'Love Cell' });
    expect(selfUpdate.status).toBe(200);

    // Updating to another member's phone is blocked
    const collideUpdate = await request(app)
      .put(`/api/members/${second.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ phoneE164: '0244112233' });
    expect(collideUpdate.status).toBe(409);
    expect(collideUpdate.body.matchedBy).toBe('phone');
  });

  it('blocks duplicate visitors & existing members on POST /api/visitors/capture and keeps public connect card privacy-safe', async () => {
    const memberRes = await request(app)
      .post('/api/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Yaw',
        lastName: 'Appiah',
        phoneE164: '+233240001122',
        groupName: 'Main Sanctuary Cell',
      });
    expect(memberRes.status).toBe(201);

    // Visitor capture matching existing member
    const existingMemberVisitor = await request(app)
      .post('/api/visitors/capture')
      .set('Authorization', `Bearer ${usherToken}`)
      .send({
        fullName: 'Yaw Appiah',
        phone: '0240001122',
        checkInNow: false,
      });
    expect(existingMemberVisitor.status).toBe(409);
    expect(existingMemberVisitor.body.code).toBe('DUPLICATE_MEMBER');
    expect(existingMemberVisitor.body.message).toContain('Yaw Appiah');

    // Public QR connect card matching existing member — must NOT leak name or group
    const publicDupMember = await request(app).post('/api/public/connect-card').send({
      fullName: 'Someone Else',
      phone: '0240001122',
      checkInNow: false,
    });
    expect(publicDupMember.status).toBe(409);
    expect(publicDupMember.body.code).toBe('DUPLICATE_MEMBER');
    expect(publicDupMember.body.message).not.toContain('Yaw Appiah');
    expect(publicDupMember.body.message).not.toContain('Main Sanctuary Cell');

    // Fresh visitor succeeds, repeat visitor is blocked
    const firstVis = await request(app)
      .post('/api/visitors/capture')
      .set('Authorization', `Bearer ${usherToken}`)
      .send({
        fullName: 'Abena Osei',
        phone: '0551112223',
        checkInNow: false,
      });
    expect(firstVis.status).toBe(201);

    const repeatVis = await request(app)
      .post('/api/visitors/capture')
      .set('Authorization', `Bearer ${usherToken}`)
      .send({
        fullName: 'Abena Osei',
        phone: '+233 55 111 2223',
        checkInNow: false,
      });
    expect(repeatVis.status).toBe(409);
    expect(repeatVis.body.code).toBe('DUPLICATE_VISITOR');
  });
});
