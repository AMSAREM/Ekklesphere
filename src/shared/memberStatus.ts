import type { MemberStatus } from '../types/ekklesphere';

export const MEMBER_STATUS_VALUES: readonly MemberStatus[] = [
  'member',
  'visitor',
  'inactive',
  'backslider',
  'stopped',
  'transferred',
  'deceased',
] as const;

export type DirectoryStatusFilter = 'all' | MemberStatus | 'officers';

export interface MemberStatusOption {
  value: MemberStatus;
  label: string;
  shortLabel: string;
  description: string;
  badgeClass: string;
  dotClass: string;
  pillActiveClass: string;
}

export const MEMBER_STATUS_OPTIONS: readonly MemberStatusOption[] = [
  {
    value: 'member',
    label: 'Active Member',
    shortLabel: 'Active',
    description: 'Actively attending and in fellowship',
    badgeClass:
      'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60',
    dotClass: 'bg-emerald-500',
    pillActiveClass: 'bg-emerald-600 text-white border-emerald-600',
  },
  {
    value: 'visitor',
    label: 'Visitor / Guest',
    shortLabel: 'Visitor',
    description: 'First-time or returning guest',
    badgeClass:
      'bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#9D90FF] border-[#6D5CF2]/25 dark:border-[#6D5CF2]/40',
    dotClass: 'bg-[#6D5CF2]',
    pillActiveClass: 'bg-[#6D5CF2] text-white border-[#6D5CF2]',
  },
  {
    value: 'inactive',
    label: 'Inactive Member',
    shortLabel: 'Inactive',
    description: 'Temporarily inactive or irregular attendance',
    badgeClass:
      'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
    dotClass: 'bg-amber-500',
    pillActiveClass: 'bg-amber-500 text-white border-amber-500',
  },
  {
    value: 'backslider',
    label: 'Backslider',
    shortLabel: 'Backslider',
    description: 'Strayed from fellowship; needs pastoral restoration',
    badgeClass:
      'bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-800/60',
    dotClass: 'bg-orange-500',
    pillActiveClass: 'bg-orange-600 text-white border-orange-600',
  },
  {
    value: 'stopped',
    label: 'Stopped Church',
    shortLabel: 'Stopped Church',
    description: 'No longer attending church',
    badgeClass:
      'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60',
    dotClass: 'bg-rose-500',
    pillActiveClass: 'bg-rose-600 text-white border-rose-600',
  },
  {
    value: 'transferred',
    label: 'Transferred',
    shortLabel: 'Transferred',
    description: 'Relocated or transferred membership',
    badgeClass:
      'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800/60',
    dotClass: 'bg-sky-500',
    pillActiveClass: 'bg-sky-600 text-white border-sky-600',
  },
  {
    value: 'deceased',
    label: 'Deceased',
    shortLabel: 'Deceased',
    description: 'Passed to glory',
    badgeClass:
      'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700',
    dotClass: 'bg-slate-400',
    pillActiveClass: 'bg-slate-600 text-white border-slate-600',
  },
] as const;

const STATUS_META_MAP = new Map<MemberStatus, MemberStatusOption>(
  MEMBER_STATUS_OPTIONS.map((opt) => [opt.value, opt])
);

export function parseMemberStatusInput(raw?: unknown): MemberStatus | null {
  if (typeof raw !== 'string') return null;
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!clean) return null;

  if (
    clean === 'member' ||
    clean === 'active' ||
    clean === 'active member' ||
    clean === 'active members' ||
    clean === 'registered member' ||
    clean === 'regular'
  ) {
    return 'member';
  }
  if (clean === 'visitor' || clean === 'visitors' || clean === 'guest' || clean === 'first timer') {
    return 'visitor';
  }
  if (
    clean === 'inactive' ||
    clean === 'inactive member' ||
    clean === 'inactive members' ||
    clean === 'dormant'
  ) {
    return 'inactive';
  }
  if (
    clean === 'backslider' ||
    clean === 'backsliders' ||
    clean === 'backslidden' ||
    clean === 'backsliding'
  ) {
    return 'backslider';
  }
  if (
    clean === 'stopped' ||
    clean === 'stopped church' ||
    clean === 'stopped attending' ||
    clean === 'left' ||
    clean === 'left church' ||
    clean === 'quit' ||
    clean === 'archived'
  ) {
    return 'stopped';
  }
  if (clean === 'transferred' || clean === 'relocated') {
    return 'transferred';
  }
  if (clean === 'deceased' || clean === 'passed away') {
    return 'deceased';
  }

  return null;
}

export function normalizeMemberStatus(raw?: unknown): MemberStatus {
  return parseMemberStatusInput(raw) ?? 'member';
}

export function getMemberStatusMeta(status?: unknown): MemberStatusOption {
  const normalized = normalizeMemberStatus(status);
  return STATUS_META_MAP.get(normalized) ?? MEMBER_STATUS_OPTIONS[0];
}

/**
 * Members who are not currently part of the regular active roll
 * (inactive, backslider, stopped church, transferred, deceased).
 */
export function isDisengagedMemberStatus(status?: unknown): boolean {
  const s = normalizeMemberStatus(status);
  return (
    s === 'inactive' ||
    s === 'backslider' ||
    s === 'stopped' ||
    s === 'transferred' ||
    s === 'deceased'
  );
}

/**
 * Members excluded from automated weekly absence-streak increments
 * (visitors + inactive + backsliders + stopped church + transferred + deceased).
 */
export function isExcludedFromAbsenceRoll(status?: unknown): boolean {
  const s = normalizeMemberStatus(status);
  return s === 'visitor' || isDisengagedMemberStatus(s);
}
