import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Bell,
  Calendar,
  CheckCheck,
  Clock,
  Edit3,
  Heart,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { AuditLogItem, Person } from '../../types/ekklesphere';
import {
  type DirectoryStatusFilter,
  getMemberStatusMeta,
} from '../../shared/memberStatus';
import {
  ADDED_RANGE_OPTIONS,
  type AddedCategoryFilter,
  type AddedRangeKey,
  type AdditionUpdateItem,
  type PersonAddedEntry,
  buildAdditionUpdates,
  formatAddedFullDate,
  formatAddedRelative,
  formatUpdateTimestamp,
  formatVisitChannelLabel,
  getPersonAddedEntry,
} from '../../utils/recentlyAdded';
import { MemberAvatar } from '../common/MemberAvatar';
import { ContactCallButton } from '../common/ContactCallButton';

export interface RecentlyAddedPanelProps {
  members: Person[];
  auditLogs?: AuditLogItem[];
  organizationKey?: string;
  onRefreshUpdates?: () => Promise<void> | void;
  onNotify?: (message: string) => void;
  onEditMember: (person: Person) => void;
  onOpenDirectory: (opts: {
    department?: string | null;
    group?: string | null;
    birthMonthGroup?: string | null;
    status?: DirectoryStatusFilter;
    displayMode?: 'table' | 'photos';
  }) => void;
  onPromoteVisitor?: (person: Person) => Promise<void> | void;
  onAddMember: () => void;
  onLogVisitor: () => void;
  defaultRange?: AddedRangeKey;
}

const PREVIEW_LIMIT_PER_STREAM = 5;
const AUTO_REFRESH_INTERVAL_MS = 30_000;

interface SeenState {
  membersSeenAt: number;
  visitorsSeenAt: number;
}

function getStorageKey(orgKey: string): string {
  return `ekklesphere_addition_updates_seen_${orgKey.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`;
}

function readSeenState(orgKey: string): SeenState {
  if (typeof window === 'undefined') {
    return { membersSeenAt: 0, visitorsSeenAt: 0 };
  }
  try {
    const raw = window.localStorage.getItem(getStorageKey(orgKey));
    if (!raw) return { membersSeenAt: 0, visitorsSeenAt: 0 };
    const parsed = JSON.parse(raw);
    return {
      membersSeenAt: Number.isFinite(Number(parsed?.membersSeenAt)) ? Number(parsed.membersSeenAt) : 0,
      visitorsSeenAt: Number.isFinite(Number(parsed?.visitorsSeenAt)) ? Number(parsed.visitorsSeenAt) : 0,
    };
  } catch {
    return { membersSeenAt: 0, visitorsSeenAt: 0 };
  }
}

function writeSeenState(orgKey: string, state: SeenState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getStorageKey(orgKey), JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export const RecentlyAddedPanel: React.FC<RecentlyAddedPanelProps> = ({
  members,
  auditLogs = [],
  organizationKey = 'default',
  onRefreshUpdates,
  onNotify,
  onEditMember,
  onOpenDirectory,
  onPromoteVisitor,
  onAddMember,
  onLogVisitor,
  defaultRange = '30d',
}) => {
  const [range, setRange] = useState<AddedRangeKey>(defaultRange);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date>(() => new Date());
  const [seenState, setSeenState] = useState<SeenState>(() => readSeenState(organizationKey));
  const [listModalFilter, setListModalFilter] = useState<AddedCategoryFilter | null>(null);
  const [listSearch, setListSearch] = useState('');
  const [selectedEntry, setSelectedEntry] = useState<PersonAddedEntry | null>(null);
  const [isPromoting, setIsPromoting] = useState(false);

  const prevCountsRef = useRef<{ members: number; visitors: number } | null>(null);

  useEffect(() => {
    setSeenState(readSeenState(organizationKey));
  }, [organizationKey]);

  const updates = useMemo(
    () => buildAdditionUpdates({ members, auditLogs, range }),
    [members, auditLogs, range]
  );

  const allTimeUpdates = useMemo(
    () => buildAdditionUpdates({ members, auditLogs, range: 'all' }),
    [members, auditLogs]
  );

  const unseenMemberCount = useMemo(() => {
    if (seenState.membersSeenAt <= 0) return 0;
    return allTimeUpdates.memberUpdates.filter(
      (item) => Number.isFinite(item.timestamp) && item.timestamp > seenState.membersSeenAt
    ).length;
  }, [allTimeUpdates.memberUpdates, seenState.membersSeenAt]);

  const unseenVisitorCount = useMemo(() => {
    if (seenState.visitorsSeenAt <= 0) return 0;
    return allTimeUpdates.visitorUpdates.filter(
      (item) => Number.isFinite(item.timestamp) && item.timestamp > seenState.visitorsSeenAt
    ).length;
  }, [allTimeUpdates.visitorUpdates, seenState.visitorsSeenAt]);

  // Initialize seen baseline once on first visit so pre-existing records don't falsely scream "unseen".
  useEffect(() => {
    if (seenState.membersSeenAt === 0 && seenState.visitorsSeenAt === 0 && members.length > 0) {
      const nowMs = Date.now();
      const initial: SeenState = { membersSeenAt: nowMs, visitorsSeenAt: nowMs };
      setSeenState(initial);
      writeSeenState(organizationKey, initial);
    }
  }, [members.length, organizationKey, seenState.membersSeenAt, seenState.visitorsSeenAt]);

  // Notify admin gently when background refresh brings in genuinely new additions.
  useEffect(() => {
    const memberCount = allTimeUpdates.memberUpdates.length;
    const visitorCount = allTimeUpdates.visitorUpdates.length;
    if (prevCountsRef.current !== null && onNotify) {
      const addedMembers = memberCount - prevCountsRef.current.members;
      const addedVisitors = visitorCount - prevCountsRef.current.visitors;
      if (addedMembers > 0 && addedVisitors > 0) {
        onNotify(`Update: ${addedMembers} new member(s) and ${addedVisitors} new visitor(s) added.`);
      } else if (addedMembers > 0) {
        onNotify(`Member update: ${addedMembers} new member${addedMembers > 1 ? 's' : ''} added.`);
      } else if (addedVisitors > 0) {
        onNotify(`Visitor update: ${addedVisitors} new visitor${addedVisitors > 1 ? 's' : ''} added.`);
      }
    }
    prevCountsRef.current = { members: memberCount, visitors: visitorCount };
  }, [allTimeUpdates.memberUpdates.length, allTimeUpdates.visitorUpdates.length, onNotify]);

  const handleRefresh = useCallback(async () => {
    if (!onRefreshUpdates || isRefreshing) return;
    setIsRefreshing(true);
    try {
      await onRefreshUpdates();
      setLastSyncedAt(new Date());
    } finally {
      setIsRefreshing(false);
    }
  }, [onRefreshUpdates, isRefreshing]);

  // Poll softly while dashboard tab is visible so new member & visitor additions appear live.
  useEffect(() => {
    if (!onRefreshUpdates) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void Promise.resolve(onRefreshUpdates()).then(() => setLastSyncedAt(new Date()));
      }
    }, AUTO_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [onRefreshUpdates]);

  // Close topmost modal on Escape
  useEffect(() => {
    if (!selectedEntry && !listModalFilter) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (selectedEntry) {
        setSelectedEntry(null);
      } else if (listModalFilter) {
        setListModalFilter(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedEntry, listModalFilter]);

  const markStreamSeen = useCallback(
    (stream: 'members' | 'visitors') => {
      const nowMs = Date.now();
      const next: SeenState = {
        ...seenState,
        ...(stream === 'members' ? { membersSeenAt: nowMs } : { visitorsSeenAt: nowMs }),
      };
      setSeenState(next);
      writeSeenState(organizationKey, next);
    },
    [organizationKey, seenState]
  );

  const activeRangeLabel = useMemo(
    () => ADDED_RANGE_OPTIONS.find((item) => item.id === range)?.label ?? 'Last 30 days',
    [range]
  );

  const activeModalItems = useMemo(() => {
    if (!listModalFilter) return [];
    const base =
      listModalFilter === 'members'
        ? updates.memberUpdates
        : listModalFilter === 'visitors'
        ? updates.visitorUpdates
        : updates.all;
    const query = listSearch.trim().toLowerCase();
    if (!query) return base;
    return base.filter((item) => {
      const p = item.person;
      const haystack = [
        item.title,
        item.subtitle,
        item.actor,
        item.sourceLabel,
        p?.phoneE164,
        p?.phoneNumber,
        p?.email,
        p?.groupName,
        p?.department,
        p?.invitedBy,
        p?.howHeard,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [listModalFilter, listSearch, updates]);

  const handleOpenUpdateItem = (item: AdditionUpdateItem) => {
    if (item.entry) {
      setSelectedEntry(item.entry);
      return;
    }
    if (item.person) {
      setSelectedEntry(getPersonAddedEntry(item.person));
    }
  };

  const handleOpenDirectoryForFilter = (filter: AddedCategoryFilter) => {
    onOpenDirectory({
      department: 'all',
      group: 'all',
      status: filter === 'visitors' ? 'visitor' : filter === 'members' ? 'member' : 'all',
      displayMode: 'table',
    });
  };

  const handlePromote = async (person: Person) => {
    if (!onPromoteVisitor || isPromoting) return;
    setIsPromoting(true);
    try {
      await onPromoteVisitor(person);
      setSelectedEntry(null);
    } finally {
      setIsPromoting(false);
    }
  };

  const renderUpdateRow = (item: AdditionUpdateItem, seenAt: number) => {
    const isUnseen =
      seenAt > 0 && Number.isFinite(item.timestamp) && item.timestamp > seenAt;
    const isVisitor = item.kind === 'visitor';
    const isImport = item.kind === 'import';
    const timeLabel = formatUpdateTimestamp(item.date, item.hasExactTime);
    const clickable = Boolean(item.person || item.entry);

    const rowClass = `group w-full text-left rounded-xl border p-2.5 sm:p-3 transition-all flex items-center gap-3 min-w-0 ${
      clickable ? 'cursor-pointer hover:bg-white dark:hover:bg-[#232347]' : 'cursor-default'
    } ${
      isUnseen
        ? isVisitor
          ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-700/70'
          : 'bg-[#EFEDFF]/70 dark:bg-[#272456] border-[#6D5CF2]/45'
        : 'bg-[#F9F9FC] dark:bg-[#171734] border-[#E9EBF5] dark:border-[#2D2D55]'
    } ${
      clickable
        ? isVisitor
          ? 'hover:border-emerald-500/60'
          : 'hover:border-[#6D5CF2]/60'
        : ''
    }`;

    const content = (
      <>
        <div className="shrink-0 relative">
          {isImport ? (
            <div className="w-9 h-9 rounded-full bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] flex items-center justify-center border border-[#6D5CF2]/20">
              <Upload className="w-4 h-4" />
            </div>
          ) : (
            <MemberAvatar
              src={item.person?.imageUrl}
              name={item.title}
              initials={item.person?.avatarInitials || (isVisitor ? 'V' : 'M')}
              sizeClass="w-9 h-9"
              textClass="text-xs font-bold"
            />
          )}
          {isUnseen && (
            <span
              className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-white dark:ring-[#1D1D3D] ${
                isVisitor ? 'bg-emerald-500' : 'bg-[#6D5CF2]'
              }`}
              title="New update"
            />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs sm:text-[13px] font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate group-hover:text-[#6D5CF2] dark:group-hover:text-[#B1A7FF] transition-colors">
              {item.title}
            </span>
            <span
              className="text-[10px] font-semibold text-[#666A86] dark:text-[#A9ACC8] whitespace-nowrap shrink-0 tabular-nums"
              title={formatAddedFullDate(item.date, item.rawDate)}
            >
              {timeLabel}
            </span>
          </div>

          <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] truncate mt-0.5">
            {item.subtitle}
          </p>

          <div className="flex items-center gap-1.5 mt-1 min-w-0">
            <span
              className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-semibold border shrink-0 ${
                isVisitor
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                  : 'bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#B1A7FF] border-[#6D5CF2]/20 dark:border-[#6D5CF2]/40'
              }`}
            >
              {item.sourceLabel || (isVisitor ? 'Visitor' : 'Member')}
            </span>
            <span className="text-[10px] text-[#666A86] dark:text-[#A9ACC8] truncate">
              by {item.actor}
            </span>
          </div>
        </div>

        {clickable && (
          <ArrowRight className="w-3.5 h-3.5 text-[#A9ACC8] group-hover:text-[#6D5CF2] group-hover:translate-x-0.5 transition-all shrink-0" />
        )}
      </>
    );

    if (clickable) {
      return (
        <button
          key={item.id}
          type="button"
          onClick={() => handleOpenUpdateItem(item)}
          className={rowClass}
        >
          {content}
        </button>
      );
    }

    return (
      <div key={item.id} className={rowClass}>
        {content}
      </div>
    );
  };

  const memberPreview = updates.memberUpdates.slice(0, PREVIEW_LIMIT_PER_STREAM);
  const visitorPreview = updates.visitorUpdates.slice(0, PREVIEW_LIMIT_PER_STREAM);
  const lastSyncedLabel = lastSyncedAt.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <>
      <section
        id="recently-added-panel"
        aria-label="New Member and Visitor Addition Updates"
        className="bg-white dark:bg-[#1D1D3D] rounded-2xl sm:rounded-3xl p-4 sm:p-5 border border-[#E9EBF5] dark:border-[#2D2D55] shadow-xs my-2.5 tabular-nums"
      >
        {/* Top Bar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Bell className="w-4 h-4 text-[#6D5CF2] shrink-0" />
              <h2 className="text-sm sm:text-base font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                New Member &amp; Visitor Updates
              </h2>
              {(unseenMemberCount > 0 || unseenVisitorCount > 0) && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#6D5CF2] text-white">
                  {unseenMemberCount + unseenVisitorCount} new
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
              {activeRangeLabel} · Updated {lastSyncedLabel} · Live sync every 30s
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onRefreshUpdates && (
              <button
                type="button"
                disabled={isRefreshing}
                onClick={handleRefresh}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-[#F4F5FA] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/60 transition-colors cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-[#6D5CF2] ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>{isRefreshing ? 'Syncing...' : 'Refresh'}</span>
              </button>
            )}

            <div
              role="tablist"
              aria-label="Timeframe for member and visitor updates"
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F4F5FA] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] shrink-0"
            >
              {ADDED_RANGE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="tab"
                  aria-selected={range === option.id}
                  onClick={() => setRange(option.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    range === option.id
                      ? 'bg-[#6D5CF2] text-white shadow-xs'
                      : 'text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-white'
                  }`}
                >
                  {option.shortLabel}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Two Dedicated Live Update Streams: Members & Visitors */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {/* STREAM 1: New Member Additions Updates */}
          <div className="rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#FDFDFF] dark:bg-[#181837] p-3.5 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#9D90FF] flex items-center justify-center shrink-0">
                    <UserCheck className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h3 className="text-xs sm:text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                        Member Addition Updates
                      </h3>
                      {unseenMemberCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-[#6D5CF2] text-white shrink-0">
                          +{unseenMemberCount} new
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                      {updates.memberUpdates.length} update{updates.memberUpdates.length === 1 ? '' : 's'} in {activeRangeLabel.toLowerCase()}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {unseenMemberCount > 0 && (
                    <button
                      type="button"
                      onClick={() => markStreamSeen('members')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#B1A7FF] hover:bg-[#6D5CF2] hover:text-white transition-colors cursor-pointer"
                    >
                      <CheckCheck className="w-3 h-3" />
                      <span>Mark seen</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onAddMember}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white transition-colors cursor-pointer"
                  >
                    <UserPlus className="w-3 h-3" />
                    <span>Add</span>
                  </button>
                </div>
              </div>

              {memberPreview.length > 0 ? (
                <div className="space-y-2">
                  {memberPreview.map((item) => renderUpdateRow(item, seenState.membersSeenAt))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[#D7DBE9] dark:border-[#343463] p-5 text-center">
                  <p className="text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    No new member updates in {activeRangeLabel.toLowerCase()}.
                  </p>
                  <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-1">
                    Additions registered or imported will appear here automatically.
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E9EBF5] dark:border-[#2D2D55]">
              <button
                type="button"
                onClick={() => handleOpenDirectoryForFilter('members')}
                className="text-[11px] font-semibold text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-white cursor-pointer"
              >
                Open Member Directory
              </button>
              <button
                type="button"
                onClick={() => {
                  setListSearch('');
                  setListModalFilter('members');
                }}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-[#6D5CF2] dark:text-[#B1A7FF] hover:underline cursor-pointer"
              >
                <span>View all ({updates.memberUpdates.length})</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* STREAM 2: New Visitor Additions Updates */}
          <div className="rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#FDFDFF] dark:bg-[#181837] p-3.5 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <UserPlus className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h3 className="text-xs sm:text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                        Visitor Addition Updates
                      </h3>
                      {unseenVisitorCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600 text-white shrink-0">
                          +{unseenVisitorCount} new
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                      {updates.visitorUpdates.length} update{updates.visitorUpdates.length === 1 ? '' : 's'} in {activeRangeLabel.toLowerCase()}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {unseenVisitorCount > 0 && (
                    <button
                      type="button"
                      onClick={() => markStreamSeen('visitors')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600 hover:text-white transition-colors cursor-pointer"
                    >
                      <CheckCheck className="w-3 h-3" />
                      <span>Mark seen</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onLogVisitor}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer"
                  >
                    <UserPlus className="w-3 h-3" />
                    <span>Log</span>
                  </button>
                </div>
              </div>

              {visitorPreview.length > 0 ? (
                <div className="space-y-2">
                  {visitorPreview.map((item) => renderUpdateRow(item, seenState.visitorsSeenAt))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[#D7DBE9] dark:border-[#343463] p-5 text-center">
                  <p className="text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    No new visitor updates in {activeRangeLabel.toLowerCase()}.
                  </p>
                  <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-1">
                    Guests added via Usher Desk, Visitation Team, or QR Connect Card appear here.
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E9EBF5] dark:border-[#2D2D55]">
              <button
                type="button"
                onClick={() => handleOpenDirectoryForFilter('visitors')}
                className="text-[11px] font-semibold text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-white cursor-pointer"
              >
                Open Visitor Directory
              </button>
              <button
                type="button"
                onClick={() => {
                  setListSearch('');
                  setListModalFilter('visitors');
                }}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                <span>View all ({updates.visitorUpdates.length})</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Full Searchable Updates Modal */}
      {listModalFilter &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-slate-950/60 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-label="Member and visitor addition updates"
            onClick={() => setListModalFilter(null)}
          >
            <div
              className="w-full max-w-3xl max-h-[86dvh] bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-2xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                <div className="min-w-0">
                  <h3 className="text-base sm:text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                    {listModalFilter === 'members'
                      ? 'Member Addition Updates'
                      : listModalFilter === 'visitors'
                      ? 'Visitor Addition Updates'
                      : 'All Addition Updates'}
                  </h3>
                  <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                    {activeRangeLabel} · {updates.memberUpdates.length} member updates,{' '}
                    {updates.visitorUpdates.length} visitor updates
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setListModalFilter(null)}
                  aria-label="Close updates list"
                  className="p-2 rounded-xl text-[#666A86] hover:text-[#1D1B3A] dark:text-[#A9ACC8] dark:hover:text-white hover:bg-[#F4F5FA] dark:hover:bg-[#2A2A55] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-4 sm:px-6 py-3 border-b border-[#E9EBF5] dark:border-[#2D2D55] flex flex-col sm:flex-row sm:items-center gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[#666A86] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={listSearch}
                    onChange={(e) => setListSearch(e.target.value)}
                    placeholder="Search name, phone, group, added by, or channel..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-[#F4F5FA] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] placeholder:text-[#666A86] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
                  />
                </div>
                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F4F5FA] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] self-start sm:self-auto shrink-0">
                  {(
                    [
                      { id: 'all', label: `All (${updates.all.length})` },
                      { id: 'members', label: `Members (${updates.memberUpdates.length})` },
                      { id: 'visitors', label: `Visitors (${updates.visitorUpdates.length})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setListModalFilter(tab.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                        listModalFilter === tab.id
                          ? 'bg-[#6D5CF2] text-white'
                          : 'text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-4 sm:p-6 overflow-y-auto flex-1">
                {activeModalItems.length > 0 ? (
                  <div className="space-y-2">
                    {activeModalItems.map((item) =>
                      renderUpdateRow(
                        item,
                        item.kind === 'visitor' ? seenState.visitorsSeenAt : seenState.membersSeenAt
                      )
                    )}
                  </div>
                ) : (
                  <p className="text-center text-sm text-[#666A86] dark:text-[#A9ACC8] py-8">
                    No matching updates found.
                  </p>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Person Quick-View Detail Modal */}
      {selectedEntry &&
        typeof document !== 'undefined' &&
        createPortal(
          <PersonDetailModal
            entry={selectedEntry}
            isPromoting={isPromoting}
            onClose={() => setSelectedEntry(null)}
            onEdit={() => {
              const target = selectedEntry.person;
              setSelectedEntry(null);
              setListModalFilter(null);
              onEditMember(target);
            }}
            onOpenDirectory={() => {
              const targetFilter: AddedCategoryFilter = selectedEntry.isVisitor
                ? 'visitors'
                : 'members';
              setSelectedEntry(null);
              setListModalFilter(null);
              handleOpenDirectoryForFilter(targetFilter);
            }}
            onPromote={
              selectedEntry.isVisitor && onPromoteVisitor
                ? () => handlePromote(selectedEntry.person)
                : undefined
            }
          />,
          document.body
        )}
    </>
  );
};

interface PersonDetailModalProps {
  entry: PersonAddedEntry;
  isPromoting: boolean;
  onClose: () => void;
  onEdit: () => void;
  onOpenDirectory: () => void;
  onPromote?: () => void;
}

const PersonDetailModal: React.FC<PersonDetailModalProps> = ({
  entry,
  isPromoting,
  onClose,
  onEdit,
  onOpenDirectory,
  onPromote,
}) => {
  const { person, isVisitor, fullName, date, rawDate } = entry;
  const statusMeta = getMemberStatusMeta(person.status);
  const phone = (person.phoneE164 || person.phoneNumber || '').trim();
  const location = [person.specificLocation, person.placeOfResidence]
    .map((part) => (part || '').trim())
    .filter(Boolean)
    .join(', ');
  const departments =
    person.departments && person.departments.length > 0
      ? person.departments.join(', ')
      : person.department?.trim() || '';
  const visitChannel = formatVisitChannelLabel(person.visitChannel);
  const hasVisitorDetails = Boolean(
    isVisitor ||
      person.howHeard?.trim() ||
      person.invitedBy?.trim() ||
      visitChannel ||
      person.collectedBy?.trim() ||
      person.preferredVisitTime?.trim() ||
      person.prayerRequest?.trim()
  );
  const notesText = [person.notes, person.remarks]
    .map((part) => (part || '').trim())
    .filter(Boolean)
    .join(' — ');

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-5 bg-slate-950/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Details for ${fullName}`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[88dvh] bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-2xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 border-b border-[#E9EBF5] dark:border-[#2D2D55] flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <MemberAvatar
              src={person.imageUrl}
              name={fullName}
              initials={person.avatarInitials}
              sizeClass="w-14 h-14"
              textClass="text-base font-bold"
            />
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                {fullName}
              </h3>
              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                    isVisitor
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                      : statusMeta.badgeClass
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isVisitor ? 'bg-emerald-500' : statusMeta.dotClass
                    }`}
                  />
                  {isVisitor ? 'New Visitor' : statusMeta.label}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                  <Calendar className="w-3 h-3" />
                  <span>
                    {formatAddedFullDate(date, rawDate)} ({formatAddedRelative(date)})
                  </span>
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="p-1.5 rounded-xl text-[#666A86] hover:text-[#1D1B3A] dark:text-[#A9ACC8] dark:hover:text-white hover:bg-[#F4F5FA] dark:hover:bg-[#2A2A55] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-[#F9F9FC] dark:bg-[#171734] border border-[#E9EBF5] dark:border-[#2D2D55] p-3">
              <div className="flex items-center gap-1.5 text-[#666A86] dark:text-[#A9ACC8] font-semibold mb-0.5">
                <Phone className="w-3 h-3" />
                <span>Phone</span>
              </div>
              <p className="font-mono font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                {phone || 'Not provided'}
              </p>
            </div>

            <div className="rounded-xl bg-[#F9F9FC] dark:bg-[#171734] border border-[#E9EBF5] dark:border-[#2D2D55] p-3">
              <div className="flex items-center gap-1.5 text-[#666A86] dark:text-[#A9ACC8] font-semibold mb-0.5">
                <Mail className="w-3 h-3" />
                <span>Email</span>
              </div>
              <p className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                {person.email?.trim() || 'Not provided'}
              </p>
            </div>

            <div className="rounded-xl bg-[#F9F9FC] dark:bg-[#171734] border border-[#E9EBF5] dark:border-[#2D2D55] p-3">
              <div className="flex items-center gap-1.5 text-[#666A86] dark:text-[#A9ACC8] font-semibold mb-0.5">
                <Users className="w-3 h-3" />
                <span>Cell Group</span>
              </div>
              <p className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                {person.groupName?.trim() || 'Unassigned'}
              </p>
            </div>

            <div className="rounded-xl bg-[#F9F9FC] dark:bg-[#171734] border border-[#E9EBF5] dark:border-[#2D2D55] p-3">
              <div className="flex items-center gap-1.5 text-[#666A86] dark:text-[#A9ACC8] font-semibold mb-0.5">
                <UserCheck className="w-3 h-3" />
                <span>Department</span>
              </div>
              <p className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                {departments || 'None assigned'}
              </p>
            </div>

            {location && (
              <div className="sm:col-span-2 rounded-xl bg-[#F9F9FC] dark:bg-[#171734] border border-[#E9EBF5] dark:border-[#2D2D55] p-3">
                <div className="flex items-center gap-1.5 text-[#666A86] dark:text-[#A9ACC8] font-semibold mb-0.5">
                  <MapPin className="w-3 h-3" />
                  <span>Location</span>
                </div>
                <p className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">{location}</p>
              </div>
            )}
          </div>

          {hasVisitorDetails && (
            <div className="rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-800/50 p-3.5 space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                Visitor &amp; Follow-Up Details
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {person.invitedBy?.trim() && (
                  <div>
                    <span className="text-[#666A86] dark:text-[#A9ACC8] block text-[10px]">
                      Invited By
                    </span>
                    <span className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {person.invitedBy}
                    </span>
                  </div>
                )}
                {person.howHeard?.trim() && (
                  <div>
                    <span className="text-[#666A86] dark:text-[#A9ACC8] block text-[10px]">
                      How They Heard
                    </span>
                    <span className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {person.howHeard}
                    </span>
                  </div>
                )}
                {visitChannel && (
                  <div>
                    <span className="text-[#666A86] dark:text-[#A9ACC8] block text-[10px]">
                      Capture Channel
                    </span>
                    <span className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {visitChannel}
                    </span>
                  </div>
                )}
                {person.collectedBy?.trim() && (
                  <div>
                    <span className="text-[#666A86] dark:text-[#A9ACC8] block text-[10px]">
                      Recorded By
                    </span>
                    <span className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {person.collectedBy}
                    </span>
                  </div>
                )}
                {person.preferredVisitTime?.trim() && (
                  <div className="flex items-start gap-1.5">
                    <Clock className="w-3 h-3 mt-0.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <div>
                      <span className="text-[#666A86] dark:text-[#A9ACC8] block text-[10px]">
                        Preferred Visit Time
                      </span>
                      <span className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                        {person.preferredVisitTime}
                      </span>
                    </div>
                  </div>
                )}
              </div>
              {person.prayerRequest?.trim() && (
                <div className="pt-2 border-t border-emerald-200/70 dark:border-emerald-800/40 flex items-start gap-2">
                  <Heart className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <span className="text-[#666A86] dark:text-[#A9ACC8] block text-[10px]">
                      Prayer Request
                    </span>
                    <p className="text-[#1D1B3A] dark:text-[#F2F2FA] font-medium">
                      {person.prayerRequest}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          {notesText && (
            <div className="rounded-xl bg-[#F9F9FC] dark:bg-[#171734] border border-[#E9EBF5] dark:border-[#2D2D55] p-3">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#666A86] dark:text-[#A9ACC8] block mb-1">
                Notes
              </span>
              <p className="text-[#1D1B3A] dark:text-[#F2F2FA] leading-relaxed">{notesText}</p>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[#E9EBF5] dark:border-[#2D2D55] flex flex-wrap items-center justify-between gap-2 bg-[#F9F9FC] dark:bg-[#171734]">
          <div className="flex flex-wrap items-center gap-2">
            <ContactCallButton
              contactName={fullName}
              contactPhone={phone}
              contactEmail={person.email}
              contactRole={isVisitor ? 'New Visitor' : statusMeta.label}
              contactGroup={person.groupName}
              label="Call"
            />
            <button
              type="button"
              onClick={onEdit}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-xl text-xs font-bold bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/60 transition-colors cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5 text-[#6D5CF2]" />
              <span>Edit</span>
            </button>
            {onPromote && (
              <button
                type="button"
                disabled={isPromoting}
                onClick={onPromote}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white transition-colors cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>{isPromoting ? 'Converting...' : 'Make Member'}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenDirectory}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#6D5CF2] dark:text-[#B1A7FF] hover:underline cursor-pointer"
          >
            <span>Open Directory</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
