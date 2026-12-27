import type { AuditLogItem, Person } from '../types/ekklesphere';
import { normalizeMemberStatus } from '../shared/memberStatus';

export type AddedRangeKey = '7d' | '30d' | '90d' | 'all';
export type AddedCategoryFilter = 'all' | 'members' | 'visitors';

export interface PersonAddedEntry {
  person: Person;
  date: Date | null;
  timestamp: number;
  rawDate: string;
  isVisitor: boolean;
  fullName: string;
}

export interface RecentlyAddedSummary {
  all: PersonAddedEntry[];
  newMembers: PersonAddedEntry[];
  newVisitors: PersonAddedEntry[];
}

export interface AdditionUpdateItem {
  id: string;
  kind: 'member' | 'visitor' | 'import';
  title: string;
  subtitle: string;
  actor: string;
  timestamp: number;
  date: Date | null;
  rawDate: string;
  hasExactTime: boolean;
  person?: Person;
  entry?: PersonAddedEntry;
  sourceLabel?: string;
}

export interface AdditionUpdatesSummary {
  all: AdditionUpdateItem[];
  memberUpdates: AdditionUpdateItem[];
  visitorUpdates: AdditionUpdateItem[];
}

export const ADDED_RANGE_OPTIONS: readonly { id: AddedRangeKey; label: string; shortLabel: string; days: number | null }[] = [
  { id: '7d', label: 'Last 7 days', shortLabel: '7d', days: 7 },
  { id: '30d', label: 'Last 30 days', shortLabel: '30d', days: 30 },
  { id: '90d', label: 'Last 90 days', shortLabel: '90d', days: 90 },
  { id: 'all', label: 'All time', shortLabel: 'All', days: null },
];

export function parseAddedDate(raw?: string | null): Date | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Parse YYYY-MM-DD as local calendar date to avoid UTC offset shifting the day.
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    const localDate = new Date(year, month - 1, day);
    if (
      localDate.getFullYear() === year &&
      localDate.getMonth() === month - 1 &&
      localDate.getDate() === day
    ) {
      return localDate;
    }
    return null;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function getPersonFullName(person: Person): string {
  const parts = [person.firstName, person.middleName, person.lastName]
    .map((part) => (part || '').trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : person.preferredName?.trim() || 'Unnamed Person';
}

export function getPersonAddedEntry(person: Person): PersonAddedEntry {
  const rawDate = (person.joinedOn || person.dateOfMembership || '').trim();
  const date = parseAddedDate(rawDate);
  const status = normalizeMemberStatus(person.status);
  return {
    person,
    date,
    timestamp: date ? date.getTime() : Number.NEGATIVE_INFINITY,
    rawDate,
    isVisitor: status === 'visitor',
    fullName: getPersonFullName(person),
  };
}

function getStartOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function formatAddedRelative(date: Date | null, now: Date = new Date()): string {
  if (!date) return 'Date unset';
  const todayStart = getStartOfDay(now).getTime();
  const targetStart = getStartOfDay(date).getTime();
  const diffDays = Math.round((todayStart - targetStart) / 86_400_000);

  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays > 1 && diffDays < 30) return `${diffDays}d ago`;
  if (diffDays < 0) return 'Upcoming';
  const months = Math.floor(diffDays / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(diffDays / 365);
  return `${years}y ago`;
}

export function formatUpdateTimestamp(
  date: Date | null,
  hasExactTime: boolean,
  now: Date = new Date()
): string {
  if (!date) return 'Date unset';
  if (!hasExactTime) return formatAddedRelative(date, now);

  const diffMs = now.getTime() - date.getTime();
  if (diffMs >= 0 && diffMs < 60_000) return 'Just now';
  if (diffMs >= 60_000 && diffMs < 3_600_000) {
    return `${Math.floor(diffMs / 60_000)}m ago`;
  }
  if (diffMs >= 3_600_000 && diffMs < 86_400_000) {
    return `${Math.floor(diffMs / 3_600_000)}h ago`;
  }
  return formatAddedRelative(date, now);
}

export function formatAddedFullDate(date: Date | null, rawDate: string): string {
  if (!date) return rawDate || 'Not recorded';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatVisitChannelLabel(channel?: string | null): string | null {
  if (!channel) return null;
  switch (channel) {
    case 'usher_desk':
      return 'Usher Desk';
    case 'visitation_team':
      return 'Visitation Team';
    case 'group_leader':
      return 'Group Leader';
    case 'qr_connect_card':
      return 'QR Connect Card';
    case 'admin':
      return 'Admin Entry';
    default:
      return channel
        .replace(/[_-]+/g, ' ')
        .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
}

export function isMemberAdditionAction(action?: string | null): boolean {
  const normalized = String(action || '').trim().toLowerCase();
  return (
    normalized === 'member.added' ||
    normalized === 'member registered' ||
    normalized === 'members.imported' ||
    normalized === 'member.created'
  );
}

export function isVisitorAdditionAction(action?: string | null): boolean {
  const normalized = String(action || '').trim().toLowerCase();
  return (
    normalized === 'visitor.added' ||
    normalized === 'visitor registered' ||
    normalized === 'visitor.captured' ||
    normalized === 'visitor.created'
  );
}

export function formatAdditionActionLabel(action?: string | null): string {
  const raw = String(action || '').trim();
  const normalized = raw.toLowerCase();
  if (normalized === 'member.added' || normalized === 'member registered' || normalized === 'member.created') {
    return 'New member added';
  }
  if (normalized === 'visitor.added' || normalized === 'visitor registered' || normalized === 'visitor.captured' || normalized === 'visitor.created') {
    return 'New visitor added';
  }
  if (normalized === 'visitor.updated') {
    return 'Visitor updated';
  }
  if (normalized === 'visitor.converted') {
    return 'Visitor converted to member';
  }
  if (normalized === 'members.imported') {
    return 'Members imported';
  }
  return raw;
}

export function computeRecentlyAdded(
  members: readonly Person[],
  range: AddedRangeKey,
  now: Date = new Date()
): RecentlyAddedSummary {
  const rangeDef = ADDED_RANGE_OPTIONS.find((item) => item.id === range);
  const cutoffTime =
    rangeDef && rangeDef.days !== null
      ? getStartOfDay(now).getTime() - (rangeDef.days - 1) * 86_400_000
      : null;

  const entries = members
    .map(getPersonAddedEntry)
    .filter((entry) => {
      if (cutoffTime === null) return true;
      if (!entry.date) return false;
      return entry.date.getTime() >= cutoffTime;
    })
    .sort((a, b) => {
      if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
      return a.fullName.localeCompare(b.fullName);
    });

  return {
    all: entries,
    newMembers: entries.filter((entry) => !entry.isVisitor),
    newVisitors: entries.filter((entry) => entry.isVisitor),
  };
}

function getCutoffTime(range: AddedRangeKey, now: Date): number | null {
  const rangeDef = ADDED_RANGE_OPTIONS.find((item) => item.id === range);
  if (!rangeDef || rangeDef.days === null) return null;
  return getStartOfDay(now).getTime() - (rangeDef.days - 1) * 86_400_000;
}

function parseAuditTimestamp(raw?: string | null): { date: Date | null; hasExactTime: boolean } {
  if (!raw || typeof raw !== 'string') return { date: null, hasExactTime: false };
  const trimmed = raw.trim();
  if (!trimmed) return { date: null, hasExactTime: false };
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { date: parseAddedDate(trimmed), hasExactTime: false };
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return { date: parsed, hasExactTime: true };
  }
  return { date: null, hasExactTime: false };
}

export function buildAdditionUpdates(params: {
  members: readonly Person[];
  auditLogs?: readonly AuditLogItem[];
  range: AddedRangeKey;
  now?: Date;
}): AdditionUpdatesSummary {
  const { members, auditLogs = [], range, now = new Date() } = params;
  const cutoffTime = getCutoffTime(range, now);
  const memberById = new Map<string, Person>();
  for (const person of members) {
    memberById.set(person.id, person);
  }

  const seenPersonIds = new Set<string>();
  const updates: AdditionUpdateItem[] = [];

  for (const log of auditLogs) {
    const isVisitorLog = isVisitorAdditionAction(log.action);
    const isMemberLog = isMemberAdditionAction(log.action);
    if (!isVisitorLog && !isMemberLog) continue;

    const meta = log.metadata || {};
    const parsedTime = parseAuditTimestamp(log.timestamp);
    if (cutoffTime !== null && (!parsedTime.date || parsedTime.date.getTime() < cutoffTime)) {
      continue;
    }

    const isImport = String(log.action || '').trim().toLowerCase() === 'members.imported';
    const linkedPerson = log.targetId ? memberById.get(String(log.targetId)) : undefined;
    if (linkedPerson) {
      seenPersonIds.add(linkedPerson.id);
    }

    const actorName =
      (typeof meta.actorName === 'string' && meta.actorName.trim()) ||
      log.actor ||
      (isVisitorLog ? 'Visitation Team' : 'Administrator');

    if (isImport) {
      const importedCount = Number(meta.imported || 0);
      updates.push({
        id: `log-${log.id}`,
        kind: 'import',
        title: log.details || `${importedCount} new member(s) imported`,
        subtitle: `By ${actorName}`,
        actor: actorName,
        timestamp: parsedTime.date ? parsedTime.date.getTime() : Number.NEGATIVE_INFINITY,
        date: parsedTime.date,
        rawDate: log.timestamp,
        hasExactTime: parsedTime.hasExactTime,
        sourceLabel: 'Bulk Import',
      });
      continue;
    }

    const entry = linkedPerson ? getPersonAddedEntry(linkedPerson) : undefined;
    const metaName = typeof meta.fullName === 'string' ? meta.fullName.trim() : '';
    const title = entry?.fullName || metaName || log.details || (isVisitorLog ? 'New Visitor' : 'New Member');
    const channelLabel = formatVisitChannelLabel(
      linkedPerson?.visitChannel || (typeof meta.visitChannel === 'string' ? meta.visitChannel : '')
    );
    const groupText =
      linkedPerson?.groupName?.trim() || (typeof meta.groupName === 'string' ? meta.groupName.trim() : '');
    const invitedBy =
      linkedPerson?.invitedBy?.trim() || (typeof meta.invitedBy === 'string' ? meta.invitedBy.trim() : '');

    const subtitleParts = isVisitorLog
      ? [
          invitedBy ? `Invited by ${invitedBy}` : null,
          channelLabel || null,
          groupText && groupText !== 'First-time Visitor' ? groupText : null,
        ].filter(Boolean)
      : [
          groupText || null,
          linkedPerson?.department?.trim() || null,
        ].filter(Boolean);

    updates.push({
      id: `log-${log.id}`,
      kind: isVisitorLog ? 'visitor' : 'member',
      title,
      subtitle: subtitleParts.join(' · ') || (isVisitorLog ? 'First-time guest recorded' : 'Registered in directory'),
      actor: actorName,
      timestamp: parsedTime.date ? parsedTime.date.getTime() : Number.NEGATIVE_INFINITY,
      date: parsedTime.date,
      rawDate: log.timestamp,
      hasExactTime: parsedTime.hasExactTime,
      person: linkedPerson,
      entry,
      sourceLabel: isVisitorLog ? channelLabel || 'Visitor Desk' : 'Directory',
    });
  }

  for (const person of members) {
    if (seenPersonIds.has(person.id)) continue;
    const entry = getPersonAddedEntry(person);
    if (cutoffTime !== null && (!entry.date || entry.date.getTime() < cutoffTime)) {
      continue;
    }

    const channelLabel = formatVisitChannelLabel(person.visitChannel);
    const subtitle = entry.isVisitor
      ? [
          person.invitedBy?.trim() ? `Invited by ${person.invitedBy.trim()}` : null,
          channelLabel || null,
          person.howHeard?.trim() || null,
        ]
          .filter(Boolean)
          .join(' · ') || 'Visitor profile'
      : [
          person.groupName?.trim() || null,
          person.department?.trim() || null,
          person.phoneE164?.trim() || person.phoneNumber?.trim() || null,
        ]
          .filter(Boolean)
          .join(' · ') || 'Church member';

    updates.push({
      id: `person-${person.id}`,
      kind: entry.isVisitor ? 'visitor' : 'member',
      title: entry.fullName,
      subtitle,
      actor: entry.isVisitor
        ? person.collectedBy?.trim() || channelLabel || 'Visitation Team'
        : 'Directory',
      timestamp: entry.timestamp,
      date: entry.date,
      rawDate: entry.rawDate,
      hasExactTime: false,
      person,
      entry,
      sourceLabel: entry.isVisitor ? channelLabel || 'Visitor Record' : 'Member Record',
    });
  }

  updates.sort((a, b) => {
    if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
    return a.title.localeCompare(b.title);
  });

  return {
    all: updates,
    memberUpdates: updates.filter((u) => u.kind === 'member' || u.kind === 'import'),
    visitorUpdates: updates.filter((u) => u.kind === 'visitor'),
  };
}
