import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildChurchYearStarterPack,
  buildEventReminderMessage,
  buildIcsCalendar,
  buildUnifiedYearOccurrences,
  computeEasterSunday,
  detectCalendarConflicts,
  expandActivitiesForYear,
  getNthWeekdayOfMonth,
} from '../src/shared/annualCalendar';
import { annualCalendarStore } from '../src/server/annualCalendarStore';
import type { AnnualCalendarActivity, ServiceInstance } from '../src/types/ekklesphere';

function makeActivity(overrides: Partial<AnnualCalendarActivity> = {}): AnnualCalendarActivity {
  return {
    id: 'act-1',
    organizationId: 'org-a',
    title: 'First Sunday Communion',
    description: 'Monthly Lord’s Supper',
    category: 'worship_service',
    startDate: '2026-01-04',
    endDate: '2026-01-04',
    allDay: false,
    startTime: '09:00',
    endTime: '11:30',
    venue: 'Main Sanctuary',
    visibility: 'public',
    status: 'confirmed',
    recurrence: { frequency: 'none' },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('annualCalendar shared engine', () => {
  it('computes Western Easter Sunday accurately via Computus', () => {
    expect(computeEasterSunday(2025)).toBe('2025-04-20');
    expect(computeEasterSunday(2026)).toBe('2026-04-05');
    expect(computeEasterSunday(2027)).toBe('2027-03-28');
  });

  it('computes Nth and Last weekdays of a month', () => {
    // 2026-01: First Sunday is Jan 4, Last Friday is Jan 30
    expect(getNthWeekdayOfMonth(2026, 0, 0, 1)).toBe('2026-01-04');
    expect(getNthWeekdayOfMonth(2026, 0, 5, -1)).toBe('2026-01-30');
    // 2026-05: 2nd Sunday (Mothers' Day) is May 10
    expect(getNthWeekdayOfMonth(2026, 4, 0, 2)).toBe('2026-05-10');
  });

  it('expands nth_weekday recurring rules with exclusions and endDate', () => {
    const act = makeActivity({
      recurrence: {
        frequency: 'nth_weekday',
        interval: 1,
        weekday: 0,
        ordinal: 1,
        endDate: '2026-06-30',
        excludedDates: ['2026-03-01'],
      },
    });
    const expanded = expandActivitiesForYear([act], 2026);
    expect(expanded.map((o) => o.date)).toEqual([
      '2026-01-04',
      '2026-02-01',
      '2026-04-05',
      '2026-05-03',
      '2026-06-07',
    ]);
  });

  it('expands weekly and yearly recurrences deterministically', () => {
    const weekly = makeActivity({
      id: 'w-1',
      title: 'Midweek Bible Study',
      startDate: '2026-01-07',
      endDate: '2026-01-07',
      recurrence: { frequency: 'weekly', interval: 2, weekday: 3, endDate: '2026-02-28' },
    });
    const yearly = makeActivity({
      id: 'y-1',
      title: 'Church Anniversary',
      startDate: '2024-10-12',
      endDate: '2024-10-12',
      recurrence: { frequency: 'yearly', interval: 1 },
    });
    const occs = expandActivitiesForYear([weekly, yearly], 2026);
    expect(occs.filter((o) => o.sourceId === 'w-1').map((o) => o.date)).toEqual([
      '2026-01-07',
      '2026-01-21',
      '2026-02-04',
      '2026-02-18',
    ]);
    expect(occs.filter((o) => o.sourceId === 'y-1').map((o) => o.date)).toEqual(['2026-10-12']);
  });

  it('merges scheduled worship services and skips duplicates linked to activities', () => {
    const services: ServiceInstance[] = [
      {
        id: 'svc-1',
        serviceId: 'svc-def-1',
        campusId: 'campus-main',
        name: 'Sunday First Service',
        date: '2026-04-05',
        startsAt: '2026-04-05T08:00:00',
        endsAt: '2026-04-05T10:00:00',
        status: 'scheduled',
        expectedAttendance: 200,
      },
      {
        id: 'svc-2',
        serviceId: 'svc-def-2',
        campusId: 'campus-main',
        name: 'Wednesday Teaching Service',
        date: '2026-04-08',
        startsAt: '2026-04-08T18:30:00',
        endsAt: '2026-04-08T20:00:00',
        status: 'scheduled',
        expectedAttendance: 80,
      },
    ];
    const linkedActivity = makeActivity({
      title: 'Easter Celebration',
      startDate: '2026-04-05',
      endDate: '2026-04-05',
      linkedServiceId: 'svc-1',
    });
    const unified = buildUnifiedYearOccurrences({
      activities: [linkedActivity],
      services,
      year: 2026,
      includeServices: true,
    });
    expect(unified).toHaveLength(2);
    expect(unified.map((u) => u.title)).toEqual([
      'Easter Celebration',
      'Wednesday Teaching Service',
    ]);
  });

  it('detects venue/time overlaps only for non-cancelled matching venues', () => {
    const a = makeActivity({
      id: 'c1',
      startDate: '2026-07-12',
      endDate: '2026-07-12',
      startTime: '09:00',
      endTime: '11:30',
      venue: 'Main Sanctuary',
    });
    const b = makeActivity({
      id: 'c2',
      startDate: '2026-07-12',
      endDate: '2026-07-12',
      startTime: '10:30',
      endTime: '12:30',
      venue: 'main sanctuary',
    });
    const c = makeActivity({
      id: 'c3',
      startDate: '2026-07-12',
      endDate: '2026-07-12',
      startTime: '10:30',
      endTime: '12:30',
      venue: 'Fellowship Hall',
    });
    const occs = expandActivitiesForYear([a, b, c], 2026);
    const conflicts = detectCalendarConflicts(occs);
    expect(conflicts.has('c1__2026-07-12')).toBe(true);
    expect(conflicts.has('c2__2026-07-12')).toBe(true);
    expect(conflicts.has('c3__2026-07-12')).toBe(false);
  });

  it('serializes valid RFC 5545 .ics calendar and skips cancelled events', () => {
    const starter = buildChurchYearStarterPack(2026);
    const easterItem = starter.find((s) => s.key === 'easter-sunday')!;
    expect(easterItem.startDate).toBe('2026-04-05');

    const occs = expandActivitiesForYear(
      [
        makeActivity({
          id: 'i1',
          title: 'Prayer, Fasting & Praise; Night',
          startDate: '2026-01-05',
          endDate: '2026-01-07',
          allDay: true,
        }),
        makeActivity({ id: 'i2', title: 'Cancelled Item', status: 'cancelled' }),
      ],
      2026
    );
    const ics = buildIcsCalendar({
      occurrences: occs,
      calendarName: 'Grace Chapel 2026',
      organizationName: 'Grace Chapel',
    });
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('SUMMARY:Prayer\\, Fasting & Praise\\; Night');
    expect(ics).toContain('DTSTART;VALUE=DATE:20260105');
    expect(ics).toContain('DTEND;VALUE=DATE:20260108'); // exclusive RFC 5545 end
    expect(ics).not.toContain('Cancelled Item');
  });

  it('builds SMS/Email reminder messages preserving {{firstName}} placeholder', () => {
    const occ = expandActivitiesForYear([makeActivity({ title: 'Mid-Year Harvest' })], 2026)[0];
    const msg = buildEventReminderMessage({ occurrence: occ, churchName: 'Bethel Chapel' });
    expect(msg.subject).toBe('Reminder: Mid-Year Harvest');
    expect(msg.body).toContain('{{firstName}}');
    expect(msg.body).toContain('Bethel Chapel');
  });
});

describe('annualCalendarStore (org isolation & CRUD)', () => {
  beforeEach(() => {
    annualCalendarStore.resetForTests();
  });

  it('isolates activities and year settings strictly by organizationId', async () => {
    const created = await annualCalendarStore.createActivity('org-1', {
      title: 'Org 1 Retreat',
      startDate: '2026-08-14',
      endDate: '2026-08-16',
      category: 'conference',
      visibility: 'leaders',
    });
    await annualCalendarStore.upsertYearSettings('org-1', 2026, {
      themeTitle: 'Year of Greater Grace',
      scriptureVerse: '2 Cor 12:9',
    });

    const org1 = await annualCalendarStore.listCalendarData('org-1', 2026);
    const org2 = await annualCalendarStore.listCalendarData('org-2', 2026);

    expect(org1.activities).toHaveLength(1);
    expect(org1.yearSettings?.themeTitle).toBe('Year of Greater Grace');
    expect(org2.activities).toHaveLength(0);
    expect(org2.yearSettings).toBeNull();

    // Update & Delete respect org boundary
    expect(
      await annualCalendarStore.updateActivity('org-2', created.id, { title: 'Hijack' })
    ).toBeNull();
    const updated = await annualCalendarStore.updateActivity('org-1', created.id, {
      status: 'confirmed',
    });
    expect(updated?.status).toBe('confirmed');
    expect(await annualCalendarStore.deleteActivity('org-2', created.id)).toBe(false);
    expect(await annualCalendarStore.deleteActivity('org-1', created.id)).toBe(true);
  });
});
