// src/shared/annualCalendar.ts
// Shared annual calendar engine: category metadata, Computus Easter & Church Year starter pack,
// recurrence expansion, worship service projection, venue conflict detection, and RFC 5545 .ics export.

import type {
  AnnualCalendarActivity,
  AnnualCalendarYearSettings,
  CalendarActivityCategory,
  CalendarActivityStatus,
  CalendarActivityVisibility,
  CalendarOccurrence,
  CalendarRecurrenceRule,
  ServiceInstance,
} from '../types/ekklesphere';

export interface CalendarCategoryMeta {
  id: CalendarActivityCategory;
  label: string;
  shortLabel: string;
  dotColor: string;
  lightBg: string;
  lightText: string;
  darkBg: string;
  darkText: string;
  pdfRgb: [number, number, number];
}

export const CALENDAR_CATEGORIES: CalendarCategoryMeta[] = [
  {
    id: 'worship_service',
    label: 'Worship Service',
    shortLabel: 'Service',
    dotColor: '#6D5CF2',
    lightBg: '#EFEDFF',
    lightText: '#4F3FD6',
    darkBg: '#2A2A55',
    darkText: '#B7ADFF',
    pdfRgb: [109, 92, 242],
  },
  {
    id: 'conference',
    label: 'Conference & Revival',
    shortLabel: 'Conference',
    dotColor: '#D97706',
    lightBg: '#FEF3C7',
    lightText: '#92400E',
    darkBg: '#3B2B11',
    darkText: '#FCD34D',
    pdfRgb: [217, 119, 6],
  },
  {
    id: 'ministry_program',
    label: 'Ministry Program',
    shortLabel: 'Ministry',
    dotColor: '#0284C7',
    lightBg: '#E0F2FE',
    lightText: '#075985',
    darkBg: '#122E40',
    darkText: '#7DD3FC',
    pdfRgb: [2, 132, 199],
  },
  {
    id: 'prayer_fasting',
    label: 'Prayer & Fasting',
    shortLabel: 'Prayer',
    dotColor: '#7C3AED',
    lightBg: '#F3E8FF',
    lightText: '#5B21B6',
    darkBg: '#2E1F47',
    darkText: '#D8B4FE',
    pdfRgb: [124, 58, 237],
  },
  {
    id: 'fellowship',
    label: 'Fellowship & Family',
    shortLabel: 'Fellowship',
    dotColor: '#059669',
    lightBg: '#D1FAE5',
    lightText: '#065F46',
    darkBg: '#13352B',
    darkText: '#6EE7B7',
    pdfRgb: [5, 150, 105],
  },
  {
    id: 'outreach',
    label: 'Outreach & Missions',
    shortLabel: 'Outreach',
    dotColor: '#EA580C',
    lightBg: '#FFEDD5',
    lightText: '#9A3412',
    darkBg: '#3D2114',
    darkText: '#FDBA74',
    pdfRgb: [234, 88, 12],
  },
  {
    id: 'giving_harvest',
    label: 'Harvest & Thanksgiving',
    shortLabel: 'Harvest',
    dotColor: '#B45309',
    lightBg: '#FEF3C7',
    lightText: '#78350F',
    darkBg: '#3A280E',
    darkText: '#FBBF24',
    pdfRgb: [180, 83, 9],
  },
  {
    id: 'holiday',
    label: 'Church Holiday & Observance',
    shortLabel: 'Holiday',
    dotColor: '#BE123C',
    lightBg: '#FFE4E6',
    lightText: '#9F1239',
    darkBg: '#421D27',
    darkText: '#FDA4AF',
    pdfRgb: [190, 18, 60],
  },
  {
    id: 'leadership',
    label: 'Leadership & Governance',
    shortLabel: 'Leadership',
    dotColor: '#475569',
    lightBg: '#F1F5F9',
    lightText: '#334155',
    darkBg: '#252B3B',
    darkText: '#CBD5E1',
    pdfRgb: [71, 85, 105],
  },
];

export const CALENDAR_CATEGORY_MAP: Record<CalendarActivityCategory, CalendarCategoryMeta> =
  Object.fromEntries(CALENDAR_CATEGORIES.map((c) => [c.id, c])) as Record<
    CalendarActivityCategory,
    CalendarCategoryMeta
  >;

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export const WEEKDAY_SHORT_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export const ORDINAL_OPTIONS = [
  { value: 1, label: 'First' },
  { value: 2, label: 'Second' },
  { value: 3, label: 'Third' },
  { value: 4, label: 'Fourth' },
  { value: -1, label: 'Last' },
] as const;

export const VISIBILITY_META: Record<
  CalendarActivityVisibility,
  { label: string; description: string }
> = {
  public: {
    label: 'Public',
    description: 'Visible to Admins, Members, and Public Church Home',
  },
  members: {
    label: 'Members Only',
    description: 'Visible to Admins and signed-in church members',
  },
  leaders: {
    label: 'Leadership Only',
    description: 'Private to Admins, Pastors, and church stewards',
  },
};

export const STATUS_META: Record<CalendarActivityStatus, { label: string }> = {
  planned: { label: 'Planned' },
  confirmed: { label: 'Confirmed' },
  cancelled: { label: 'Cancelled' },
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value?: string): value is string {
  if (!value || !ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function toIsoDate(year: number, monthIndex: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(monthIndex + 1).padStart(2, '0')}-${String(
    day
  ).padStart(2, '0')}`;
}

export function parseIsoDateParts(iso: string): { year: number; month: number; day: number } {
  const [y, m, d] = iso.split('-').map(Number);
  return { year: y, month: m - 1, day: d };
}

export function addDaysIso(iso: string, days: number): string {
  const { year, month, day } = parseIsoDateParts(iso);
  const dt = new Date(Date.UTC(year, month, day + days));
  return toIsoDate(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
}

export function diffDaysIso(startIso: string, endIso: string): number {
  const a = parseIsoDateParts(startIso);
  const b = parseIsoDateParts(endIso);
  const msA = Date.UTC(a.year, a.month, a.day);
  const msB = Date.UTC(b.year, b.month, b.day);
  return Math.round((msB - msA) / 86_400_000);
}

export function getDaysInMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

export function getFirstWeekdayOfMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
}

/**
 * Returns the ISO date (YYYY-MM-DD) for the Nth (1..4) or Last (-1) weekday in a given month.
 */
export function getNthWeekdayOfMonth(
  year: number,
  monthIndex: number,
  weekday: number,
  ordinal: number
): string | null {
  const targetWeekday = ((weekday % 7) + 7) % 7;
  const daysInMonth = getDaysInMonth(year, monthIndex);

  if (ordinal === -1) {
    const lastDow = new Date(Date.UTC(year, monthIndex, daysInMonth)).getUTCDay();
    const diff = (lastDow - targetWeekday + 7) % 7;
    return toIsoDate(year, monthIndex, daysInMonth - diff);
  }

  if (ordinal < 1 || ordinal > 5) return null;
  const firstDow = getFirstWeekdayOfMonth(year, monthIndex);
  const firstOccurrence = 1 + ((targetWeekday - firstDow + 7) % 7);
  const day = firstOccurrence + (ordinal - 1) * 7;
  if (day > daysInMonth) return null;
  return toIsoDate(year, monthIndex, day);
}

/**
 * Anonymous Gregorian algorithm (Computus) for Western Easter Sunday.
 */
export function computeEasterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=March, 4=April
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return toIsoDate(year, month - 1, day);
}

export function formatRecurrenceSummary(rule?: CalendarRecurrenceRule): string {
  if (!rule || rule.frequency === 'none') return 'One-time';
  const interval = Math.max(1, rule.interval || 1);
  if (rule.frequency === 'weekly') {
    const wd = rule.weekday !== undefined ? WEEKDAY_NAMES[rule.weekday] : '';
    return interval === 1
      ? `Weekly${wd ? ` on ${wd}s` : ''}`
      : `Every ${interval} weeks${wd ? ` on ${wd}` : ''}`;
  }
  if (rule.frequency === 'monthly') {
    return interval === 1 ? 'Monthly' : `Every ${interval} months`;
  }
  if (rule.frequency === 'nth_weekday') {
    const ordLabel =
      ORDINAL_OPTIONS.find((o) => o.value === rule.ordinal)?.label || `${rule.ordinal}th`;
    const wdLabel = rule.weekday !== undefined ? WEEKDAY_NAMES[rule.weekday] : 'day';
    return `${ordLabel} ${wdLabel} of every month`;
  }
  if (rule.frequency === 'yearly') {
    return interval === 1 ? 'Every year' : `Every ${interval} years`;
  }
  return 'Recurring';
}

export function formatTimeDisplay(hhmm?: string): string {
  if (!hhmm || !/^\d{1,2}:\d{2}/.test(hhmm)) return '';
  const [hRaw, mRaw] = hhmm.split(':');
  const h = Number(hRaw);
  const m = Number(mRaw);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatShortDateLabel(iso: string): string {
  if (!isValidIsoDate(iso)) return iso;
  const { year, month, day } = parseIsoDateParts(iso);
  const dow = new Date(Date.UTC(year, month, day)).getUTCDay();
  return `${WEEKDAY_SHORT_NAMES[dow]}, ${MONTH_SHORT_NAMES[month]} ${day}`;
}

export function formatLongDateLabel(iso: string): string {
  if (!isValidIsoDate(iso)) return iso;
  const { year, month, day } = parseIsoDateParts(iso);
  const dow = new Date(Date.UTC(year, month, day)).getUTCDay();
  return `${WEEKDAY_NAMES[dow]}, ${MONTH_NAMES[month]} ${day}, ${year}`;
}

function normalizeTimeToHHMM(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^\d{2}:\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{1}:\d{2}$/.test(trimmed)) return `0${trimmed}`;
  if (trimmed.includes('T')) {
    const dt = new Date(trimmed);
    if (!Number.isNaN(dt.getTime())) {
      return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
    }
  }
  const match = trimmed.match(/^(\d{1,2}):(\d{2})\s*(am|pm)$/i);
  if (match) {
    let h = Number(match[1]);
    const m = match[2];
    const ap = match[3].toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${m}`;
  }
  return undefined;
}

function toMinutes(hhmm?: string): number | null {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Deterministically expands standalone activities (including recurring rules) for a single year.
 */
export function expandActivitiesForYear(
  activities: AnnualCalendarActivity[],
  year: number
): CalendarOccurrence[] {
  const yearStart = toIsoDate(year, 0, 1);
  const yearEnd = toIsoDate(year, 11, 31);
  const occurrences: CalendarOccurrence[] = [];

  for (const act of activities) {
    if (!isValidIsoDate(act.startDate)) continue;
    const rawEnd = isValidIsoDate(act.endDate) && act.endDate >= act.startDate ? act.endDate : act.startDate;
    const spanDays = Math.max(0, Math.min(60, diffDaysIso(act.startDate, rawEnd)));
    const rule = act.recurrence || { frequency: 'none' };
    const interval = Math.max(1, Math.min(52, Math.round(rule.interval || 1)));
    const excluded = new Set(Array.isArray(rule.excludedDates) ? rule.excludedDates : []);
    const boundEnd =
      isValidIsoDate(rule.endDate) && rule.endDate < yearEnd ? rule.endDate : yearEnd;

    const pushOccurrence = (occStart: string) => {
      if (occStart < act.startDate) return;
      if (occStart > boundEnd) return;
      if (excluded.has(occStart)) return;
      const occEnd = spanDays > 0 ? addDaysIso(occStart, spanDays) : occStart;
      if (occEnd < yearStart || occStart > yearEnd) return;

      occurrences.push({
        occurrenceId: `${act.id}__${occStart}`,
        source: 'activity',
        sourceId: act.id,
        title: act.title,
        description: act.description,
        category: act.category,
        groupId: act.groupId ?? null,
        groupName: act.groupName ?? null,
        date: occStart,
        endDate: occEnd,
        isMultiDay: spanDays > 0,
        allDay: act.allDay,
        startTime: act.allDay ? undefined : act.startTime,
        endTime: act.allDay ? undefined : act.endTime,
        venue: act.venue,
        leadPerson: act.leadPerson,
        visibility: act.visibility,
        status: act.status,
        isRecurring: rule.frequency !== 'none',
        linkedServiceId: act.linkedServiceId ?? null,
        linkedOutlineId: act.linkedOutlineId ?? null,
        activityRef: act,
      });
    };

    if (rule.frequency === 'none') {
      pushOccurrence(act.startDate);
      continue;
    }

    if (rule.frequency === 'weekly') {
      const startParts = parseIsoDateParts(act.startDate);
      const startDow = new Date(Date.UTC(startParts.year, startParts.month, startParts.day)).getUTCDay();
      const targetDow =
        rule.weekday !== undefined && rule.weekday >= 0 && rule.weekday <= 6
          ? rule.weekday
          : startDow;
      const offsetToTarget = (targetDow - startDow + 7) % 7;
      let cursor = addDaysIso(act.startDate, offsetToTarget);
      if (cursor < yearStart) {
        const gap = diffDaysIso(cursor, yearStart);
        const step = interval * 7;
        const jumps = Math.floor(gap / step);
        cursor = addDaysIso(cursor, jumps * step);
      }
      let safety = 0;
      while (cursor <= boundEnd && safety < 120) {
        if (cursor >= yearStart || addDaysIso(cursor, spanDays) >= yearStart) {
          pushOccurrence(cursor);
        }
        cursor = addDaysIso(cursor, interval * 7);
        safety += 1;
      }
      continue;
    }

    if (rule.frequency === 'monthly') {
      const startParts = parseIsoDateParts(act.startDate);
      const anchorDay = startParts.day;
      for (let m = 0; m < 12; m += 1) {
        const monthsSinceStart = (year - startParts.year) * 12 + (m - startParts.month);
        if (monthsSinceStart < 0 || monthsSinceStart % interval !== 0) continue;
        const day = Math.min(anchorDay, getDaysInMonth(year, m));
        pushOccurrence(toIsoDate(year, m, day));
      }
      continue;
    }

    if (rule.frequency === 'nth_weekday') {
      const startParts = parseIsoDateParts(act.startDate);
      const weekday =
        rule.weekday !== undefined && rule.weekday >= 0 && rule.weekday <= 6
          ? rule.weekday
          : new Date(Date.UTC(startParts.year, startParts.month, startParts.day)).getUTCDay();
      const ordinal =
        rule.ordinal === -1 || (rule.ordinal && rule.ordinal >= 1 && rule.ordinal <= 4)
          ? rule.ordinal
          : Math.min(4, Math.ceil(startParts.day / 7));

      for (let m = 0; m < 12; m += 1) {
        const monthsSinceStart = (year - startParts.year) * 12 + (m - startParts.month);
        if (monthsSinceStart < 0 || monthsSinceStart % interval !== 0) continue;
        const iso = getNthWeekdayOfMonth(year, m, weekday, ordinal);
        if (iso) pushOccurrence(iso);
      }
      continue;
    }

    if (rule.frequency === 'yearly') {
      const startParts = parseIsoDateParts(act.startDate);
      const yearsSinceStart = year - startParts.year;
      if (yearsSinceStart < 0 || yearsSinceStart % interval !== 0) continue;
      const day = Math.min(startParts.day, getDaysInMonth(year, startParts.month));
      pushOccurrence(toIsoDate(year, startParts.month, day));
    }
  }

  return sortOccurrences(occurrences);
}

/**
 * Projects scheduled worship services into the annual calendar so admins never double-enter them.
 */
export function projectServicesAsOccurrences(
  services: ServiceInstance[],
  year: number,
  linkedServiceIdsToSkip: Set<string> = new Set(),
  defaultVenue?: string
): CalendarOccurrence[] {
  const result: CalendarOccurrence[] = [];

  for (const svc of services) {
    if (!svc || !svc.id || svc.id.startsWith('no-scheduled-service')) continue;
    if (linkedServiceIdsToSkip.has(svc.id)) continue;

    let dateIso = '';
    if (isValidIsoDate(svc.date)) {
      dateIso = svc.date;
    } else if (svc.startsAt && svc.startsAt.includes('T')) {
      const dt = new Date(svc.startsAt);
      if (!Number.isNaN(dt.getTime())) {
        dateIso = toIsoDate(dt.getFullYear(), dt.getMonth(), dt.getDate());
      }
    }
    if (!isValidIsoDate(dateIso)) continue;
    if (parseIsoDateParts(dateIso).year !== year) continue;

    const startTime = normalizeTimeToHHMM(svc.startsAt);
    const endTime = normalizeTimeToHHMM(svc.endsAt);

    result.push({
      occurrenceId: `svc__${svc.id}`,
      source: 'service',
      sourceId: svc.id,
      title: svc.name || 'Worship Service',
      description: 'Scheduled worship service with attendance & QR check-in.',
      category: 'worship_service',
      date: dateIso,
      endDate: dateIso,
      isMultiDay: false,
      allDay: false,
      startTime,
      endTime,
      venue: defaultVenue || undefined,
      visibility: 'public',
      status: 'confirmed',
      isRecurring: false,
      linkedServiceId: svc.id,
      serviceRef: svc,
    });
  }

  return result;
}

export function sortOccurrences(items: CalendarOccurrence[]): CalendarOccurrence[] {
  return [...items].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    const tA = a.startTime || '99:99';
    const tB = b.startTime || '99:99';
    if (tA !== tB) return tA.localeCompare(tB);
    return a.title.localeCompare(b.title);
  });
}

export function buildUnifiedYearOccurrences(params: {
  activities: AnnualCalendarActivity[];
  services?: ServiceInstance[];
  year: number;
  includeServices?: boolean;
  defaultVenue?: string;
}): CalendarOccurrence[] {
  const expanded = expandActivitiesForYear(params.activities, params.year);
  if (!params.includeServices || !params.services?.length) {
    return expanded;
  }
  const linked = new Set<string>();
  for (const act of params.activities) {
    if (act.linkedServiceId) linked.add(act.linkedServiceId);
  }
  const serviceOccs = projectServicesAsOccurrences(
    params.services,
    params.year,
    linked,
    params.defaultVenue
  );
  return sortOccurrences([...expanded, ...serviceOccs]);
}

/**
 * Returns a map from YYYY-MM-DD to all occurrences active on that day (expands multi-day spans).
 */
export function indexOccurrencesByDate(
  occurrences: CalendarOccurrence[],
  year: number
): Map<string, CalendarOccurrence[]> {
  const map = new Map<string, CalendarOccurrence[]>();
  const yearStart = toIsoDate(year, 0, 1);
  const yearEnd = toIsoDate(year, 11, 31);

  for (const occ of occurrences) {
    let cursor = occ.date < yearStart ? yearStart : occ.date;
    const end = occ.endDate > yearEnd ? yearEnd : occ.endDate;
    let safety = 0;
    while (cursor <= end && safety < 65) {
      const existing = map.get(cursor);
      if (existing) existing.push(occ);
      else map.set(cursor, [occ]);
      cursor = addDaysIso(cursor, 1);
      safety += 1;
    }
  }
  return map;
}

/**
 * Detects same-day, same-venue time overlaps between non-cancelled occurrences.
 */
export function detectCalendarConflicts(
  occurrences: CalendarOccurrence[]
): Set<string> {
  const conflicts = new Set<string>();
  const byDateAndVenue = new Map<string, CalendarOccurrence[]>();

  for (const occ of occurrences) {
    if (occ.status === 'cancelled') continue;
    const venue = (occ.venue || '').trim().toLowerCase();
    if (!venue) continue;
    const key = `${occ.date}::${venue}`;
    const list = byDateAndVenue.get(key);
    if (list) list.push(occ);
    else byDateAndVenue.set(key, [occ]);
  }

  for (const group of byDateAndVenue.values()) {
    if (group.length < 2) continue;
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const a = group[i];
        const b = group[j];
        if (a.allDay || b.allDay) {
          conflicts.add(a.occurrenceId);
          conflicts.add(b.occurrenceId);
          continue;
        }
        const aStart = toMinutes(a.startTime);
        const bStart = toMinutes(b.startTime);
        if (aStart === null || bStart === null) continue;
        const aEnd = toMinutes(a.endTime) ?? aStart + 90;
        const bEnd = toMinutes(b.endTime) ?? bStart + 90;
        if (aStart < bEnd && bStart < aEnd) {
          conflicts.add(a.occurrenceId);
          conflicts.add(b.occurrenceId);
        }
      }
    }
  }

  return conflicts;
}

export interface StarterActivityTemplate {
  key: string;
  title: string;
  description: string;
  category: CalendarActivityCategory;
  startDate: string;
  endDate?: string;
  allDay: boolean;
  startTime?: string;
  endTime?: string;
  visibility: CalendarActivityVisibility;
  recurrence: CalendarRecurrenceRule;
  defaultSelected: boolean;
}

/**
 * Generates a curated Church Year starter pack with dynamically computed dates (including Easter).
 */
export function buildChurchYearStarterPack(year: number): StarterActivityTemplate[] {
  const easter = computeEasterSunday(year);
  const goodFriday = addDaysIso(easter, -2);
  const firstSundayJan = getNthWeekdayOfMonth(year, 0, 0, 1) || toIsoDate(year, 0, 4);
  const lastFridayJan = getNthWeekdayOfMonth(year, 0, 5, -1) || toIsoDate(year, 0, 30);
  const firstSundayFeb = getNthWeekdayOfMonth(year, 1, 0, 1) || toIsoDate(year, 1, 1);
  const mothersDay = getNthWeekdayOfMonth(year, 4, 0, 2) || toIsoDate(year, 4, 10);
  const fathersDay = getNthWeekdayOfMonth(year, 5, 0, 3) || toIsoDate(year, 5, 21);
  const midYearHarvest = getNthWeekdayOfMonth(year, 6, 0, 2) || toIsoDate(year, 6, 12);
  const youthStart = getNthWeekdayOfMonth(year, 7, 1, 2) || toIsoDate(year, 7, 10);
  const annualAgm = getNthWeekdayOfMonth(year, 10, 6, 2) || toIsoDate(year, 10, 14);
  const carolsDate = getNthWeekdayOfMonth(year, 11, 0, 3) || toIsoDate(year, 11, 20);

  return [
    {
      key: 'new-year-thanksgiving',
      title: 'New Year Thanksgiving & Covenant Service',
      description: 'Dedicating the new year to God in gratitude, prayer, and corporate covenant.',
      category: 'giving_harvest',
      startDate: firstSundayJan,
      allDay: false,
      startTime: '09:00',
      endTime: '11:30',
      visibility: 'public',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
    {
      key: 'week-of-prayer',
      title: '21-Day Prayer & Fasting Season',
      description: 'Church-wide consecration and evening prayer gatherings to launch the year.',
      category: 'prayer_fasting',
      startDate: toIsoDate(year, 0, 5),
      endDate: toIsoDate(year, 0, 25),
      allDay: true,
      visibility: 'members',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
    {
      key: 'first-sunday-communion',
      title: "First Sunday Lord's Supper & Anointing",
      description: 'Monthly communion service and family thanksgiving.',
      category: 'worship_service',
      startDate: firstSundayFeb,
      allDay: false,
      startTime: '09:00',
      endTime: '11:30',
      visibility: 'public',
      recurrence: { frequency: 'nth_weekday', interval: 1, weekday: 0, ordinal: 1 },
      defaultSelected: true,
    },
    {
      key: 'monthly-all-night-prayer',
      title: 'Last Friday Intercessory Prayer Night',
      description: 'Monthly corporate prayer watch for families, missions, and the nation.',
      category: 'prayer_fasting',
      startDate: lastFridayJan,
      allDay: false,
      startTime: '22:00',
      endTime: '04:00',
      visibility: 'members',
      recurrence: { frequency: 'nth_weekday', interval: 1, weekday: 5, ordinal: -1 },
      defaultSelected: true,
    },
    {
      key: 'good-friday',
      title: 'Good Friday Worship & Reflection',
      description: 'Solemn meditation on the cross and sacrificial love of Christ.',
      category: 'holiday',
      startDate: goodFriday,
      allDay: false,
      startTime: '09:00',
      endTime: '11:30',
      visibility: 'public',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
    {
      key: 'easter-sunday',
      title: 'Easter Resurrection Celebration',
      description: 'Joyful resurrection service with choir ministry, baptisms, and guest welcome.',
      category: 'holiday',
      startDate: easter,
      allDay: false,
      startTime: '09:00',
      endTime: '12:00',
      visibility: 'public',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
    {
      key: 'mothers-day',
      title: "Women's & Mothers' Appreciation Sunday",
      description: 'Celebrating women of faith and supporting maternal & community outreach.',
      category: 'ministry_program',
      startDate: mothersDay,
      allDay: false,
      startTime: '09:00',
      endTime: '11:30',
      visibility: 'public',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
    {
      key: 'fathers-day',
      title: "Men's & Fathers' Appreciation Sunday",
      description: 'Honoring fathers, mentors, and men serving across the church.',
      category: 'ministry_program',
      startDate: fathersDay,
      allDay: false,
      startTime: '09:00',
      endTime: '11:30',
      visibility: 'public',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
    {
      key: 'mid-year-harvest',
      title: 'Mid-Year Thanksgiving & Harvest',
      description: 'Giving thanks for the first half of the year and supporting church projects.',
      category: 'giving_harvest',
      startDate: midYearHarvest,
      allDay: false,
      startTime: '09:00',
      endTime: '12:30',
      visibility: 'public',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
    {
      key: 'youth-week',
      title: 'Youth & Young Adults Week',
      description: 'Discipleship evenings, campus outreach, creative worship, and mentorship.',
      category: 'ministry_program',
      startDate: youthStart,
      endDate: addDaysIso(youthStart, 6),
      allDay: false,
      startTime: '18:00',
      endTime: '20:30',
      visibility: 'public',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
    {
      key: 'annual-revival',
      title: 'Annual Revival & Empowerment Conference',
      description: 'Five-day church-wide gathering with guest speakers and night sessions.',
      category: 'conference',
      startDate: toIsoDate(year, 8, 16),
      endDate: toIsoDate(year, 8, 20),
      allDay: false,
      startTime: '18:00',
      endTime: '21:00',
      visibility: 'public',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
    {
      key: 'outreach-day',
      title: 'Community Care & Missions Outreach',
      description: 'Health screening, food drive, and neighborhood evangelism day.',
      category: 'outreach',
      startDate: getNthWeekdayOfMonth(year, 9, 6, 3) || toIsoDate(year, 9, 17),
      allDay: false,
      startTime: '08:00',
      endTime: '14:00',
      visibility: 'public',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
    {
      key: 'annual-agm',
      title: 'Annual Leaders Retreat & Planning Meeting',
      description: 'Reviewing the year in review, finances, and approving next year calendar.',
      category: 'leadership',
      startDate: annualAgm,
      allDay: false,
      startTime: '09:00',
      endTime: '15:00',
      visibility: 'leaders',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
    {
      key: 'christmas-carols',
      title: 'Festival of Nine Lessons & Carols',
      description: 'Candlelight scripture readings and choral worship celebrating the birth of Christ.',
      category: 'holiday',
      startDate: carolsDate,
      allDay: false,
      startTime: '17:00',
      endTime: '20:00',
      visibility: 'public',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
    {
      key: 'christmas-day',
      title: 'Christmas Day Worship Service',
      description: 'Family celebration service proclaiming the hope of Christmas.',
      category: 'holiday',
      startDate: toIsoDate(year, 11, 25),
      allDay: false,
      startTime: '09:00',
      endTime: '11:00',
      visibility: 'public',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
    {
      key: 'watchnight',
      title: 'Watchnight & Cross-Over Service',
      description: 'Closing the year in praise and crossing into the new year in prayer.',
      category: 'worship_service',
      startDate: toIsoDate(year, 11, 31),
      allDay: false,
      startTime: '21:30',
      endTime: '23:59',
      visibility: 'public',
      recurrence: { frequency: 'none' },
      defaultSelected: true,
    },
  ];
}

// =========================================================================
// RFC 5545 .ICS CALENDAR EXPORT
// =========================================================================

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function compactIsoDate(iso: string): string {
  return iso.replace(/-/g, '');
}

function compactTime(hhmm?: string): string {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return '090000';
  return `${hhmm.replace(':', '')}00`;
}

export function buildIcsCalendar(params: {
  occurrences: CalendarOccurrence[];
  calendarName: string;
  organizationName?: string;
}): string {
  const nowStamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Ekklesphere//Annual Church Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(params.calendarName)}`,
  ];

  for (const occ of params.occurrences) {
    if (occ.status === 'cancelled') continue;
    const uid = `${occ.occurrenceId.replace(/[^a-zA-Z0-9_-]/g, '-')}@ekklesphere.app`;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${nowStamp}`);

    if (occ.allDay || !occ.startTime) {
      lines.push(`DTSTART;VALUE=DATE:${compactIsoDate(occ.date)}`);
      lines.push(`DTEND;VALUE=DATE:${compactIsoDate(addDaysIso(occ.endDate, 1))}`);
    } else {
      lines.push(`DTSTART:${compactIsoDate(occ.date)}T${compactTime(occ.startTime)}`);
      const endDateForTime = occ.endDate;
      const endHhmm = occ.endTime || (() => {
        const mins = (toMinutes(occ.startTime) ?? 540) + 90;
        const h = Math.min(23, Math.floor(mins / 60));
        const m = mins % 60;
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      })();
      lines.push(`DTEND:${compactIsoDate(endDateForTime)}T${compactTime(endHhmm)}`);
    }

    lines.push(`SUMMARY:${escapeIcsText(occ.title)}`);
    const descParts: string[] = [];
    if (occ.description) descParts.push(occ.description);
    if (occ.groupName) descParts.push(`Ministry: ${occ.groupName}`);
    if (occ.leadPerson) descParts.push(`Lead: ${occ.leadPerson}`);
    if (params.organizationName) descParts.push(`Organized by ${params.organizationName}`);
    if (descParts.length > 0) {
      lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
    }
    if (occ.venue) {
      lines.push(`LOCATION:${escapeIcsText(occ.venue)}`);
    }
    const catLabel = CALENDAR_CATEGORY_MAP[occ.category]?.label || 'Church Event';
    lines.push(`CATEGORIES:${escapeIcsText(catLabel)}`);
    lines.push(`STATUS:${occ.status === 'confirmed' ? 'CONFIRMED' : 'TENTATIVE'}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

export function downloadIcsFile(icsContent: string, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const safeName = filename.toLowerCase().endsWith('.ics') ? filename : `${filename}.ics`;
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// =========================================================================
// SAFE CLIENT STORAGE FALLBACK (PRE-MIGRATION / OFFLINE)
// =========================================================================

const ACTIVITIES_KEY_PREFIX = 'ekklesphere_annual_calendar_activities_v1:';
const SETTINGS_KEY_PREFIX = 'ekklesphere_annual_calendar_settings_v1:';

export function readLocalActivities(orgId: string): AnnualCalendarActivity[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${ACTIVITIES_KEY_PREFIX}${orgId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeLocalActivities(orgId: string, items: AnnualCalendarActivity[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${ACTIVITIES_KEY_PREFIX}${orgId}`, JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
}

export function readLocalYearSettings(
  orgId: string,
  year: number
): AnnualCalendarYearSettings | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${SETTINGS_KEY_PREFIX}${orgId}:${year}`);
    if (!raw) return null;
    return JSON.parse(raw) as AnnualCalendarYearSettings;
  } catch {
    return null;
  }
}

export function writeLocalYearSettings(
  orgId: string,
  settings: AnnualCalendarYearSettings
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${SETTINGS_KEY_PREFIX}${orgId}:${settings.year}`,
      JSON.stringify(settings)
    );
  } catch {
    // ignore quota errors
  }
}

export function buildEventReminderMessage(params: {
  occurrence: CalendarOccurrence;
  churchName: string;
}): { subject: string; body: string } {
  const { occurrence, churchName } = params;
  const dateLabel = occurrence.isMultiDay
    ? `${formatShortDateLabel(occurrence.date)} – ${formatShortDateLabel(occurrence.endDate)}`
    : formatLongDateLabel(occurrence.date);
  const timeLabel = occurrence.allDay
    ? 'All day'
    : occurrence.startTime
    ? `${formatTimeDisplay(occurrence.startTime)}${
        occurrence.endTime ? ` – ${formatTimeDisplay(occurrence.endTime)}` : ''
      }`
    : '';
  const where = occurrence.venue ? ` at ${occurrence.venue}` : '';
  const when = timeLabel ? `${dateLabel} (${timeLabel})` : dateLabel;
  return {
    subject: `Reminder: ${occurrence.title}`,
    body: `Hello {{firstName}}, reminder from ${churchName}: ${occurrence.title} is coming up on ${when}${where}. We look forward to welcoming you!`,
  };
}
