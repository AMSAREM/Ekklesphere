import { describe, expect, it } from 'vitest';
import {
  buildAdditionUpdates,
  computeRecentlyAdded,
  formatAddedRelative,
  formatAdditionActionLabel,
  formatUpdateTimestamp,
  formatVisitChannelLabel,
  parseAddedDate,
} from '../src/utils/recentlyAdded';
import type { AuditLogItem, Person } from '../src/types/ekklesphere';

function makePerson(overrides: Partial<Person> & { id: string; firstName: string; lastName: string }): Person {
  return {
    tenantId: 'tenant-1',
    phoneE164: '+233240000000',
    groupName: 'Grace Cell',
    status: 'member',
    autoCheckinOptedIn: false,
    avatarInitials: `${overrides.firstName[0] ?? 'A'}${overrides.lastName[0] ?? 'B'}`.toUpperCase(),
    joinedOn: '2026-12-20',
    consecutiveAbsences: 0,
    ...overrides,
  };
}

describe('recentlyAdded utilities', () => {
  const fixedNow = new Date(2026, 11, 27, 10, 0, 0); // Dec 27, 2026 10:00 local

  it('parses YYYY-MM-DD as local calendar dates and rejects invalid values', () => {
    const parsed = parseAddedDate('2026-12-25');
    expect(parsed).not.toBeNull();
    expect(parsed?.getFullYear()).toBe(2026);
    expect(parsed?.getMonth()).toBe(11);
    expect(parsed?.getDate()).toBe(25);

    expect(parseAddedDate('2026-02-30')).toBeNull();
    expect(parseAddedDate('')).toBeNull();
    expect(parseAddedDate('not-a-date')).toBeNull();
    expect(parseAddedDate(undefined)).toBeNull();
  });

  it('separates new members and visitors, sorts newest first, and respects timeframe windows', () => {
    const people: Person[] = [
      makePerson({ id: 'm1', firstName: 'Kwame', lastName: 'Mensah', status: 'member', joinedOn: '2026-12-26' }),
      makePerson({ id: 'v1', firstName: 'Ama', lastName: 'Boateng', status: 'visitor', joinedOn: '2026-12-27' }),
      makePerson({ id: 'm2', firstName: 'Kojo', lastName: 'Owusu', status: 'member', joinedOn: '2026-12-10' }),
      makePerson({ id: 'v2', firstName: 'Esi', lastName: 'Darko', status: 'visitor', joinedOn: '2026-10-15' }),
      makePerson({ id: 'm3', firstName: 'Yaw', lastName: 'Adjei', status: 'member', joinedOn: '' }),
    ];

    const last7 = computeRecentlyAdded(people, '7d', fixedNow);
    expect(last7.all.map((e) => e.person.id)).toEqual(['v1', 'm1']);
    expect(last7.newVisitors.map((e) => e.person.id)).toEqual(['v1']);
    expect(last7.newMembers.map((e) => e.person.id)).toEqual(['m1']);

    const last30 = computeRecentlyAdded(people, '30d', fixedNow);
    expect(last30.all.map((e) => e.person.id)).toEqual(['v1', 'm1', 'm2']);
    expect(last30.newMembers.map((e) => e.person.id)).toEqual(['m1', 'm2']);
    expect(last30.newVisitors.map((e) => e.person.id)).toEqual(['v1']);

    const allTime = computeRecentlyAdded(people, 'all', fixedNow);
    expect(allTime.all.map((e) => e.person.id)).toEqual(['v1', 'm1', 'm2', 'v2', 'm3']);
  });

  it('merges audit log addition updates with roster records without duplicates', () => {
    const member = makePerson({
      id: 'm1',
      firstName: 'Kwame',
      lastName: 'Mensah',
      status: 'member',
      joinedOn: '2026-12-27',
    });
    const visitor = makePerson({
      id: 'v1',
      firstName: 'Ama',
      lastName: 'Boateng',
      status: 'visitor',
      joinedOn: '2026-12-27',
      visitChannel: 'qr_connect_card',
      invitedBy: 'Brother Kojo',
    });
    const earlierMember = makePerson({
      id: 'm2',
      firstName: 'Yaa',
      lastName: 'Asantewaa',
      status: 'member',
      joinedOn: '2026-12-20',
    });

    const auditLogs: AuditLogItem[] = [
      {
        id: 'a1',
        actor: 'admin@ekklesphere.church',
        action: 'member.added',
        entityType: 'Person',
        targetId: 'm1',
        timestamp: new Date(2026, 11, 27, 9, 55, 0).toISOString(),
        details: 'New member added: Kwame Mensah',
        metadata: { actorName: 'Pastor John', fullName: 'Kwame Mensah', groupName: 'Grace Cell' },
      },
      {
        id: 'a2',
        actor: 'qr-connect@ekklesphere.church',
        action: 'visitor.added',
        entityType: 'Person',
        targetId: 'v1',
        timestamp: new Date(2026, 11, 27, 9, 58, 0).toISOString(),
        details: 'New visitor added via QR Connect Card: Ama Boateng',
        metadata: { actorName: 'QR Connect Card', visitChannel: 'qr_connect_card', invitedBy: 'Brother Kojo' },
      },
      {
        id: 'a3',
        actor: 'admin@ekklesphere.church',
        action: 'members.imported',
        entityType: 'Person',
        timestamp: new Date(2026, 11, 27, 8, 0, 0).toISOString(),
        details: 'Imported 12 new member(s)',
        metadata: { actorName: 'Church Admin', imported: 12 },
      },
    ];

    const summary = buildAdditionUpdates({
      members: [member, visitor, earlierMember],
      auditLogs,
      range: '30d',
      now: fixedNow,
    });

    expect(summary.memberUpdates.map((u) => u.title)).toEqual([
      'Kwame Mensah',
      'Imported 12 new member(s)',
      'Yaa Asantewaa',
    ]);
    expect(summary.memberUpdates[0].actor).toBe('Pastor John');
    expect(summary.memberUpdates[0].hasExactTime).toBe(true);
    expect(summary.memberUpdates[0].person?.id).toBe('m1');

    expect(summary.visitorUpdates).toHaveLength(1);
    expect(summary.visitorUpdates[0].title).toBe('Ama Boateng');
    expect(summary.visitorUpdates[0].sourceLabel).toBe('QR Connect Card');
    expect(summary.visitorUpdates[0].subtitle).toContain('Invited by Brother Kojo');
  });

  it('formats relative labels, exact update timestamps, action labels, and visit channels', () => {
    expect(formatAddedRelative(new Date(2026, 11, 27), fixedNow)).toBe('Today');
    expect(formatAddedRelative(new Date(2026, 11, 26), fixedNow)).toBe('Yesterday');
    expect(formatAddedRelative(new Date(2026, 11, 22), fixedNow)).toBe('5d ago');
    expect(formatAddedRelative(null, fixedNow)).toBe('Date unset');

    expect(formatUpdateTimestamp(new Date(2026, 11, 27, 9, 59, 40), true, fixedNow)).toBe('Just now');
    expect(formatUpdateTimestamp(new Date(2026, 11, 27, 9, 55, 0), true, fixedNow)).toBe('5m ago');
    expect(formatUpdateTimestamp(new Date(2026, 11, 27, 7, 0, 0), true, fixedNow)).toBe('3h ago');

    expect(formatAdditionActionLabel('member.added')).toBe('New member added');
    expect(formatAdditionActionLabel('visitor.added')).toBe('New visitor added');
    expect(formatAdditionActionLabel('members.imported')).toBe('Members imported');

    expect(formatVisitChannelLabel('qr_connect_card')).toBe('QR Connect Card');
    expect(formatVisitChannelLabel('usher_desk')).toBe('Usher Desk');
    expect(formatVisitChannelLabel(undefined)).toBeNull();
  });
});
