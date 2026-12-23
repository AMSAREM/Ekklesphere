// src/components/calendar/AnnualCalendarView.tsx
// Reusable, accessible Year (4x3 mini-months), Month (7-col grid), and searchable Agenda List
// view for Admin Dashboard, Member Portal, and Public Church Home.

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  FileText,
  MapPin,
  MessageCircle,
  Plus,
  QrCode,
  Repeat,
  Search,
  User,
  X,
} from 'lucide-react';
import {
  CALENDAR_CATEGORIES,
  CALENDAR_CATEGORY_MAP,
  MONTH_NAMES,
  MONTH_SHORT_NAMES,
  VISIBILITY_META,
  WEEKDAY_SHORT_NAMES,
  buildIcsCalendar,
  detectCalendarConflicts,
  downloadIcsFile,
  formatLongDateLabel,
  formatShortDateLabel,
  formatTimeDisplay,
  getDaysInMonth,
  getFirstWeekdayOfMonth,
  indexOccurrencesByDate,
  parseIsoDateParts,
  toIsoDate,
} from '../../shared/annualCalendar';
import type {
  CalendarActivityCategory,
  CalendarOccurrence,
  ChurchGroup,
} from '../../types/ekklesphere';

export type CalendarViewMode = 'year' | 'month' | 'list';

export interface AnnualCalendarViewProps {
  mode: 'admin' | 'member' | 'public';
  churchName: string;
  year: number;
  onYearChange: (nextYear: number) => void;
  occurrences: CalendarOccurrence[];
  groups?: ChurchGroup[];
  initialView?: CalendarViewMode;
  isLoading?: boolean;
  onAddActivity?: (dateIso: string) => void;
  onEditActivity?: (occurrence: CalendarOccurrence) => void;
  onNotifyActivity?: (occurrence: CalendarOccurrence) => void;
  onOpenOutline?: (occurrence: CalendarOccurrence) => void;
  onRsvpService?: (occurrence: CalendarOccurrence) => void;
  onScanServiceQr?: (occurrence: CalendarOccurrence) => void;
  rsvpMap?: Record<string, boolean>;
  onFilteredOccurrencesChange?: (filtered: CalendarOccurrence[], filterLabel: string) => void;
}

export const AnnualCalendarView: React.FC<AnnualCalendarViewProps> = ({
  mode,
  churchName,
  year,
  onYearChange,
  occurrences,
  groups = [],
  initialView = 'year',
  isLoading = false,
  onAddActivity,
  onEditActivity,
  onNotifyActivity,
  onOpenOutline,
  onRsvpService,
  onScanServiceQr,
  rsvpMap = {},
  onFilteredOccurrencesChange,
}) => {
  const todayIso = useMemo(() => {
    const now = new Date();
    return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
  }, []);

  const [viewMode, setViewMode] = useState<CalendarViewMode>(initialView);
  const [selectedMonth, setSelectedMonth] = useState<number>(() => new Date().getMonth());
  const [selectedDateIso, setSelectedDateIso] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | CalendarActivityCategory>('all');
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | 'public' | 'members' | 'leaders'>('all');

  const filteredOccurrences = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return occurrences.filter((occ) => {
      if (categoryFilter !== 'all' && occ.category !== categoryFilter) return false;
      if (groupFilter !== 'all' && occ.groupId !== groupFilter) return false;
      if (mode === 'admin' && visibilityFilter !== 'all' && occ.visibility !== visibilityFilter) {
        return false;
      }
      if (q) {
        const hay = [
          occ.title,
          occ.description || '',
          occ.venue || '',
          occ.leadPerson || '',
          occ.groupName || '',
          CALENDAR_CATEGORY_MAP[occ.category]?.label || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [occurrences, searchQuery, categoryFilter, groupFilter, visibilityFilter, mode]);

  const filterLabel = useMemo(() => {
    const parts: string[] = [];
    if (categoryFilter !== 'all') parts.push(CALENDAR_CATEGORY_MAP[categoryFilter].shortLabel);
    if (groupFilter !== 'all') {
      const grp = groups.find((g) => g.id === groupFilter);
      if (grp) parts.push(grp.name);
    }
    if (mode === 'admin' && visibilityFilter !== 'all') {
      parts.push(VISIBILITY_META[visibilityFilter].label);
    }
    if (searchQuery.trim()) parts.push(`“${searchQuery.trim()}”`);
    return parts.join(', ');
  }, [categoryFilter, groupFilter, visibilityFilter, searchQuery, groups, mode]);

  useEffect(() => {
    onFilteredOccurrencesChange?.(filteredOccurrences, filterLabel);
  }, [filteredOccurrences, filterLabel, onFilteredOccurrencesChange]);

  const byDate = useMemo(
    () => indexOccurrencesByDate(filteredOccurrences, year),
    [filteredOccurrences, year]
  );

  const conflicts = useMemo(
    () => (mode === 'admin' ? detectCalendarConflicts(filteredOccurrences) : new Set<string>()),
    [filteredOccurrences, mode]
  );

  const selectedDayItems = useMemo(
    () => (selectedDateIso ? byDate.get(selectedDateIso) || [] : []),
    [selectedDateIso, byDate]
  );

  useEffect(() => {
    if (!selectedDateIso) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedDateIso(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selectedDateIso]);

  const handleDownloadSingleIcs = (occ: CalendarOccurrence) => {
    const ics = buildIcsCalendar({
      occurrences: [occ],
      calendarName: occ.title,
      organizationName: churchName,
    });
    const slug = occ.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'event';
    downloadIcsFile(ics, `${slug}-${occ.date}.ics`);
  };

  const handlePrevMonth = () => {
    if (selectedMonth === 0) {
      setSelectedMonth(11);
      onYearChange(year - 1);
    } else {
      setSelectedMonth(selectedMonth - 1);
    }
  };

  const handleNextMonth = () => {
    if (selectedMonth === 11) {
      setSelectedMonth(0);
      onYearChange(year + 1);
    } else {
      setSelectedMonth(selectedMonth + 1);
    }
  };

  const clearFilters = () => {
    setSearchQuery('');
    setCategoryFilter('all');
    setGroupFilter('all');
    setVisibilityFilter('all');
  };

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    categoryFilter !== 'all' ||
    groupFilter !== 'all' ||
    visibilityFilter !== 'all';

  const activeCount = useMemo(
    () => filteredOccurrences.filter((o) => o.status !== 'cancelled').length,
    [filteredOccurrences]
  );

  const busyMonthCount = useMemo(() => {
    const months = new Set<number>();
    for (const o of filteredOccurrences) {
      if (o.status === 'cancelled') continue;
      months.add(parseIsoDateParts(o.date).month);
    }
    return months.size;
  }, [filteredOccurrences]);

  const renderMonthCells = (monthIdx: number) => {
    const days = getDaysInMonth(year, monthIdx);
    const firstDow = getFirstWeekdayOfMonth(year, monthIdx);
    const totalCells = Math.ceil((firstDow + days) / 7) * 7;
    const cells: Array<number | null> = [];
    for (let i = 0; i < totalCells; i += 1) {
      const dayNum = i - firstDow + 1;
      cells.push(dayNum >= 1 && dayNum <= days ? dayNum : null);
    }
    return cells;
  };

  return (
    <div className="space-y-4">
      {/* Toolbar: Year nav, View segmented control, Search & Filters */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Year Stepper */}
          <div className="inline-flex items-center rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] p-1">
            <button
              type="button"
              onClick={() => onYearChange(year - 1)}
              aria-label="Previous year"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#666A86] dark:text-[#A9ACC8] hover:bg-[#F6F7FC] dark:hover:bg-white/10 hover:text-[#1D1B3A] dark:hover:text-[#F2F2FA] cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-3 text-sm font-bold tabular-nums text-[#1D1B3A] dark:text-[#F2F2FA] whitespace-nowrap">
              {year}
            </span>
            <button
              type="button"
              onClick={() => onYearChange(year + 1)}
              aria-label="Next year"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#666A86] dark:text-[#A9ACC8] hover:bg-[#F6F7FC] dark:hover:bg-white/10 hover:text-[#1D1B3A] dark:hover:text-[#F2F2FA] cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Segmented View Switcher */}
          <div
            role="tablist"
            aria-label="Calendar view mode"
            className="inline-flex items-center gap-0.5 rounded-xl bg-[#EFEEF8] dark:bg-[#14142E] p-1 border border-[#E9EBF5] dark:border-[#2D2D55]"
          >
            {(['year', 'month', 'list'] as CalendarViewMode[]).map((v) => {
              const active = viewMode === v;
              const label = v === 'year' ? 'Year' : v === 'month' ? 'Month' : 'Agenda';
              return (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setViewMode(v)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white dark:bg-[#2A2A55] text-[#1D1B3A] dark:text-[#F2F2FA] shadow-xs'
                      : 'text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-[#F2F2FA]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <span className="hidden sm:inline text-xs text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
            {activeCount} {activeCount === 1 ? 'activity' : 'activities'} · {busyMonthCount}/12 months active
            {mode === 'admin' && conflicts.size > 0 && (
              <span className="ml-2 font-semibold text-[#C9314F] dark:text-[#FF9AAA]">
                · {Math.ceil(conflicts.size / 2)} venue overlap{conflicts.size > 2 ? 's' : ''}
              </span>
            )}
          </span>
        </div>

        {/* Search + Compact Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:flex-initial min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-[#8E93B2] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search activities…"
              aria-label="Search calendar activities"
              className="w-full sm:w-48 h-9 pl-8 pr-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-xs text-[#1D1B3A] dark:text-[#F2F2FA] placeholder:text-[#8E93B2] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | CalendarActivityCategory)}
            aria-label="Filter by category"
            className="h-9 px-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-xs text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
          >
            <option value="all">All categories</option>
            {CALENDAR_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.shortLabel}
              </option>
            ))}
          </select>

          {groups.length > 0 && mode !== 'public' && (
            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              aria-label="Filter by ministry"
              className="h-9 px-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-xs text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
            >
              <option value="all">All ministries</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          )}

          {mode === 'admin' && (
            <select
              value={visibilityFilter}
              onChange={(e) => setVisibilityFilter(e.target.value as any)}
              aria-label="Filter by visibility"
              className="h-9 px-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-xs text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
            >
              <option value="all">All visibility</option>
              <option value="public">Public</option>
              <option value="members">Members only</option>
              <option value="leaders">Leadership only</option>
            </select>
          )}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="h-9 px-3 rounded-xl text-xs font-semibold text-[#6D5CF2] dark:text-[#B7ADFF] hover:bg-[#EFEDFF] dark:hover:bg-[#2A2A55] cursor-pointer whitespace-nowrap"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Loading skeleton */}
      {isLoading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
          {Array.from({ length: viewMode === 'year' ? 8 : 3 }).map((_, idx) => (
            <div
              key={idx}
              className="h-52 rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white/70 dark:bg-[#1D1D3D]/60 animate-pulse"
            />
          ))}
        </div>
      )}

      {/* YEAR OVERVIEW (12 Mini-Month Grid) */}
      {!isLoading && viewMode === 'year' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {MONTH_NAMES.map((monthName, mIdx) => {
              const cells = renderMonthCells(mIdx);
              const monthCount = filteredOccurrences.filter(
                (o) => o.status !== 'cancelled' && parseIsoDateParts(o.date).month === mIdx
              ).length;

              return (
                <section
                  key={monthName}
                  className="bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-2xl p-3.5 flex flex-col"
                >
                  <div className="flex items-center justify-between gap-2 mb-2.5 pb-2 border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMonth(mIdx);
                        setViewMode('month');
                      }}
                      className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA] hover:text-[#6D5CF2] dark:hover:text-[#B7ADFF] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {monthName}
                    </button>
                    <span className="text-[11px] tabular-nums text-[#666A86] dark:text-[#A9ACC8]">
                      {monthCount > 0 ? `${monthCount} ${monthCount === 1 ? 'event' : 'events'}` : 'Open'}
                    </span>
                  </div>

                  <div className="grid grid-cols-7 gap-y-1 text-center mb-1">
                    {WEEKDAY_SHORT_NAMES.map((wd) => (
                      <span
                        key={wd}
                        className="text-[10px] font-semibold text-[#8E93B2] dark:text-[#7D82A8]"
                      >
                        {wd[0]}
                      </span>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-0.5 text-center">
                    {cells.map((dayNum, cIdx) => {
                      if (!dayNum) {
                        return <div key={`empty-${cIdx}`} className="h-7" />;
                      }
                      const iso = toIsoDate(year, mIdx, dayNum);
                      const dayItems = (byDate.get(iso) || []).filter(
                        (o) => o.status !== 'cancelled'
                      );
                      const hasConflict = dayItems.some((o) => conflicts.has(o.occurrenceId));
                      const isToday = iso === todayIso;
                      const isSelected = iso === selectedDateIso;

                      return (
                        <button
                          key={iso}
                          type="button"
                          onClick={() => {
                            if (dayItems.length > 0 || mode === 'admin') {
                              setSelectedDateIso(iso);
                            } else {
                              setSelectedMonth(mIdx);
                              setViewMode('month');
                            }
                          }}
                          title={
                            dayItems.length > 0
                              ? `${formatShortDateLabel(iso)}: ${dayItems.map((i) => i.title).join(', ')}`
                              : formatShortDateLabel(iso)
                          }
                          className={`relative h-7 rounded-lg flex flex-col items-center justify-center text-[11px] tabular-nums transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-[#6D5CF2] text-white font-bold'
                              : isToday
                              ? 'ring-1 ring-[#6D5CF2] font-bold text-[#6D5CF2] dark:text-[#B7ADFF]'
                              : dayItems.length > 0
                              ? 'bg-[#F6F7FC] dark:bg-[#26264F] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] hover:bg-[#EFEDFF] dark:hover:bg-[#333368]'
                              : 'text-[#585C7A] dark:text-[#A9ACC8] hover:bg-[#F6F7FC] dark:hover:bg-white/5'
                          }`}
                        >
                          <span className="leading-none">{dayNum}</span>
                          {dayItems.length > 0 && (
                            <span className="flex items-center gap-0.5 mt-0.5">
                              {dayItems.slice(0, 3).map((item) => (
                                <span
                                  key={item.occurrenceId}
                                  className="w-1 h-1 rounded-full"
                                  style={{
                                    backgroundColor: isSelected
                                      ? '#FFFFFF'
                                      : hasConflict
                                      ? '#EF5A6F'
                                      : CALENDAR_CATEGORY_MAP[item.category].dotColor,
                                  }}
                                />
                              ))}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>

          {/* Quiet Category Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
            {CALENDAR_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() =>
                  setCategoryFilter((prev) => (prev === cat.id ? 'all' : cat.id))
                }
                className={`inline-flex items-center gap-1.5 cursor-pointer transition-opacity ${
                  categoryFilter !== 'all' && categoryFilter !== cat.id ? 'opacity-45' : 'opacity-100'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: cat.dotColor }}
                />
                <span>{cat.shortLabel}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* MONTH GRID VIEW */}
      {!isLoading && viewMode === 'month' && (
        <div className="bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-2xl overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#E9EBF5] dark:border-[#2D2D55]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrevMonth}
                aria-label="Previous month"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#666A86] dark:text-[#A9ACC8] hover:bg-[#F6F7FC] dark:hover:bg-white/10 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <h3 className="text-sm sm:text-base font-bold text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums min-w-[140px] text-center">
                {MONTH_NAMES[selectedMonth]} {year}
              </h3>
              <button
                type="button"
                onClick={handleNextMonth}
                aria-label="Next month"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#666A86] dark:text-[#A9ACC8] hover:bg-[#F6F7FC] dark:hover:bg-white/10 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto">
              {MONTH_SHORT_NAMES.map((m, idx) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSelectedMonth(idx)}
                  className={`hidden md:inline-flex px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    selectedMonth === idx
                      ? 'bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#B7ADFF]'
                      : 'text-[#666A86] dark:text-[#A9ACC8] hover:bg-[#F6F7FC] dark:hover:bg-white/5'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-7 border-b border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E]">
            {WEEKDAY_SHORT_NAMES.map((wd) => (
              <div
                key={wd}
                className="py-2 text-center text-[11px] font-semibold text-[#666A86] dark:text-[#A9ACC8]"
              >
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 divide-x divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
            {renderMonthCells(selectedMonth).map((dayNum, cIdx) => {
              if (!dayNum) {
                return (
                  <div
                    key={`pad-${cIdx}`}
                    className="min-h-[82px] sm:min-h-[108px] bg-[#FAFBFD] dark:bg-[#171734]/60"
                  />
                );
              }
              const iso = toIsoDate(year, selectedMonth, dayNum);
              const dayItems = byDate.get(iso) || [];
              const isToday = iso === todayIso;

              return (
                <div
                  key={iso}
                  onClick={() => setSelectedDateIso(iso)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedDateIso(iso);
                    }
                  }}
                  className="min-h-[82px] sm:min-h-[108px] p-1.5 sm:p-2 text-left hover:bg-[#F8F9FD] dark:hover:bg-white/5 transition-colors cursor-pointer flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`inline-flex items-center justify-center w-6 h-6 rounded-lg text-[11px] font-semibold tabular-nums ${
                        isToday
                          ? 'bg-[#6D5CF2] text-white'
                          : 'text-[#1D1B3A] dark:text-[#F2F2FA]'
                      }`}
                    >
                      {dayNum}
                    </span>
                    {mode === 'admin' && onAddActivity && dayItems.length === 0 && (
                      <span className="hidden sm:inline text-[10px] text-[#8E93B2] opacity-0 hover:opacity-100">
                        +
                      </span>
                    )}
                  </div>

                  <div className="space-y-1 flex-1 min-w-0">
                    {dayItems.slice(0, 3).map((item) => {
                      const cat = CALENDAR_CATEGORY_MAP[item.category];
                      const isConflict = conflicts.has(item.occurrenceId);
                      return (
                        <div
                          key={item.occurrenceId}
                          className={`px-1.5 py-0.5 rounded-md text-[10.5px] font-medium truncate flex items-center gap-1 ${
                            item.status === 'cancelled'
                              ? 'line-through opacity-50 bg-slate-100 dark:bg-white/5 text-[#666A86]'
                              : 'bg-[#F6F7FC] dark:bg-[#26264F] text-[#1D1B3A] dark:text-[#F2F2FA]'
                          }`}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: isConflict ? '#EF5A6F' : cat.dotColor }}
                          />
                          <span className="truncate">{item.title}</span>
                        </div>
                      );
                    })}
                    {dayItems.length > 3 && (
                      <span className="block px-1 text-[10px] font-semibold text-[#6D5CF2] dark:text-[#B7ADFF] tabular-nums">
                        +{dayItems.length - 3} more
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* AGENDA LIST VIEW */}
      {!isLoading && viewMode === 'list' && (
        <div className="space-y-4">
          {filteredOccurrences.length === 0 ? (
            <div className="bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-2xl p-10 text-center space-y-2">
              <CalendarIcon className="w-7 h-7 mx-auto text-[#8E93B2]" />
              <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                No activities match this view
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] max-w-sm mx-auto">
                {hasActiveFilters
                  ? 'Try clearing your search or filters to see the full year schedule.'
                  : `No activities are scheduled for ${year} yet.`}
              </p>
              {mode === 'admin' && onAddActivity && !hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => onAddActivity(toIsoDate(year, new Date().getMonth(), 1))}
                  className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add First Activity</span>
                </button>
              )}
            </div>
          ) : (
            MONTH_NAMES.map((monthName, mIdx) => {
              const items = filteredOccurrences.filter(
                (o) => parseIsoDateParts(o.date).month === mIdx
              );
              if (items.length === 0) return null;
              return (
                <section
                  key={monthName}
                  className="bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-2xl overflow-hidden"
                >
                  <div className="flex items-center justify-between px-4 sm:px-5 py-3 bg-[#F8F9FD] dark:bg-[#14142E] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                    <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {monthName} {year}
                    </h3>
                    <span className="text-xs tabular-nums text-[#666A86] dark:text-[#A9ACC8]">
                      {items.length} {items.length === 1 ? 'activity' : 'activities'}
                    </span>
                  </div>

                  <div className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                    {items.map((occ) => {
                      const cat = CALENDAR_CATEGORY_MAP[occ.category];
                      const isConflict = conflicts.has(occ.occurrenceId);
                      return (
                        <div
                          key={occ.occurrenceId}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 sm:px-5 py-3.5 hover:bg-[#FAFBFD] dark:hover:bg-white/[0.02] transition-colors"
                        >
                          <div className="flex items-start gap-3.5 min-w-0">
                            <div className="w-16 shrink-0 text-left">
                              <span className="block text-xs font-bold tabular-nums text-[#6D5CF2] dark:text-[#B7ADFF]">
                                {MONTH_SHORT_NAMES[parseIsoDateParts(occ.date).month]}{' '}
                                {parseIsoDateParts(occ.date).day}
                              </span>
                              <span className="block text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                                {occ.isMultiDay
                                  ? `to ${MONTH_SHORT_NAMES[parseIsoDateParts(occ.endDate).month]} ${parseIsoDateParts(occ.endDate).day}`
                                  : WEEKDAY_SHORT_NAMES[
                                      new Date(
                                        Date.UTC(
                                          parseIsoDateParts(occ.date).year,
                                          parseIsoDateParts(occ.date).month,
                                          parseIsoDateParts(occ.date).day
                                        )
                                      ).getUTCDay()
                                    ]}
                              </span>
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: cat.dotColor }}
                                />
                                <button
                                  type="button"
                                  onClick={() => setSelectedDateIso(occ.date)}
                                  className={`text-sm font-semibold text-left hover:text-[#6D5CF2] dark:hover:text-[#B7ADFF] cursor-pointer ${
                                    occ.status === 'cancelled'
                                      ? 'line-through text-[#8E93B2]'
                                      : 'text-[#1D1B3A] dark:text-[#F2F2FA]'
                                  }`}
                                >
                                  {occ.title}
                                </button>
                                {isConflict && (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C9314F] dark:text-[#FF9AAA]">
                                    <AlertTriangle className="w-3 h-3" />
                                    Venue overlap
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-xs text-[#666A86] dark:text-[#A9ACC8]">
                                <span>{cat.shortLabel}</span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {occ.allDay
                                    ? 'All day'
                                    : occ.startTime
                                    ? `${formatTimeDisplay(occ.startTime)}${
                                        occ.endTime ? ` – ${formatTimeDisplay(occ.endTime)}` : ''
                                      }`
                                    : 'Time TBD'}
                                </span>
                                {occ.venue && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{occ.venue}</span>
                                  </>
                                )}
                                {occ.groupName && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{occ.groupName}</span>
                                  </>
                                )}
                                {occ.isRecurring && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="inline-flex items-center gap-1">
                                      <Repeat className="w-3 h-3" />
                                      Recurring
                                    </span>
                                  </>
                                )}
                                {mode === 'admin' && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{VISIBILITY_META[occ.visibility].label}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 sm:shrink-0 pl-[78px] sm:pl-0">
                            <button
                              type="button"
                              onClick={() => handleDownloadSingleIcs(occ)}
                              title="Add to calendar (.ics)"
                              className="h-8 px-2.5 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-[11px] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] hover:bg-[#F6F7FC] dark:hover:bg-white/10 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <Download className="w-3 h-3" />
                              <span>.ics</span>
                            </button>

                            {mode === 'member' && occ.source === 'service' && onRsvpService && (
                              <button
                                type="button"
                                onClick={() => onRsvpService(occ)}
                                className={`h-8 px-3 rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                                  rsvpMap[occ.title]
                                    ? 'bg-[#DDF5EC] text-[#12503D] dark:bg-[#16382F] dark:text-[#5FD3AB]'
                                    : 'bg-[#6D5CF2] text-white hover:bg-[#5B4CE0]'
                                }`}
                              >
                                {rsvpMap[occ.title] ? 'Going' : 'RSVP'}
                              </button>
                            )}

                            {mode === 'admin' && onNotifyActivity && occ.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => onNotifyActivity(occ)}
                                title="Send SMS or Email reminder"
                                className="h-8 w-8 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] flex items-center justify-center text-[#666A86] dark:text-[#A9ACC8] hover:text-[#6D5CF2] hover:bg-[#EFEDFF] dark:hover:bg-[#2A2A55] cursor-pointer"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {mode === 'admin' &&
                              onOpenOutline &&
                              (occ.linkedOutlineId || occ.linkedServiceId) && (
                                <button
                                  type="button"
                                  onClick={() => onOpenOutline(occ)}
                                  title="Open Program Outline"
                                  className="h-8 w-8 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] flex items-center justify-center text-[#666A86] dark:text-[#A9ACC8] hover:text-[#6D5CF2] hover:bg-[#EFEDFF] dark:hover:bg-[#2A2A55] cursor-pointer"
                                >
                                  <FileText className="w-3.5 h-3.5" />
                                </button>
                              )}

                            {mode === 'admin' && onEditActivity && (
                              <button
                                type="button"
                                onClick={() => onEditActivity(occ)}
                                title={occ.source === 'service' ? 'Open worship service' : 'Edit activity'}
                                className="h-8 w-8 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] flex items-center justify-center text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-white hover:bg-[#F6F7FC] dark:hover:bg-white/10 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </div>
      )}

      {/* Day Agenda Detail Modal (Portaled to document.body to prevent clipping inside scrolled panels) */}
      {selectedDateIso &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-5 bg-[#0B0B1E]/55 backdrop-blur-[2px]"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedDateIso(null);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="day-agenda-title"
              className="w-full max-w-lg max-h-[88vh] flex flex-col bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-2xl shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                <div>
                  <h3 id="day-agenda-title" className="text-base font-bold tracking-tight">
                    {formatLongDateLabel(selectedDateIso)}
                  </h3>
                  <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                    {selectedDayItems.length}{' '}
                    {selectedDayItems.length === 1 ? 'activity scheduled' : 'activities scheduled'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDateIso(null)}
                  aria-label="Close day schedule"
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-[#666A86] dark:text-[#A9ACC8] hover:bg-[#F6F7FC] dark:hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4.5 h-4.5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                {selectedDayItems.length === 0 ? (
                  <div className="p-8 text-center space-y-2">
                    <p className="text-sm font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      This day is open
                    </p>
                    <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                      No activities or services are listed for this date.
                    </p>
                  </div>
                ) : (
                  selectedDayItems.map((occ) => {
                    const cat = CALENDAR_CATEGORY_MAP[occ.category];
                    const isConflict = conflicts.has(occ.occurrenceId);
                    return (
                      <div key={occ.occurrenceId} className="p-5 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-[11px] font-medium text-[#666A86] dark:text-[#A9ACC8]">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: cat.dotColor }}
                              />
                              <span>{cat.label}</span>
                              {occ.source === 'service' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>Worship Service</span>
                                </>
                              )}
                              {mode === 'admin' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{VISIBILITY_META[occ.visibility].label}</span>
                                </>
                              )}
                            </div>
                            <h4
                              className={`text-sm font-bold mt-1 ${
                                occ.status === 'cancelled' ? 'line-through text-[#8E93B2]' : ''
                              }`}
                            >
                              {occ.title}
                            </h4>
                          </div>
                        </div>

                        {isConflict && (
                          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C9314F] dark:text-[#FF9AAA]">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Overlaps another event at {occ.venue}</span>
                          </div>
                        )}

                        {occ.description && (
                          <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] leading-relaxed">
                            {occ.description}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#666A86] dark:text-[#A9ACC8]">
                          <span className="inline-flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5" />
                            {occ.allDay
                              ? 'All day'
                              : occ.startTime
                              ? `${formatTimeDisplay(occ.startTime)}${
                                  occ.endTime ? ` – ${formatTimeDisplay(occ.endTime)}` : ''
                                }`
                              : 'Time TBD'}
                          </span>
                          {occ.venue && (
                            <span className="inline-flex items-center gap-1.5">
                              <MapPin className="w-3.5 h-3.5" />
                              {occ.venue}
                            </span>
                          )}
                          {occ.leadPerson && (
                            <span className="inline-flex items-center gap-1.5">
                              <User className="w-3.5 h-3.5" />
                              {occ.leadPerson}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-2">
                          <button
                            type="button"
                            onClick={() => handleDownloadSingleIcs(occ)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold hover:bg-[#F6F7FC] dark:hover:bg-white/10 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Add to Calendar (.ics)</span>
                          </button>

                          {mode === 'member' && occ.source === 'service' && onScanServiceQr && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedDateIso(null);
                                onScanServiceQr(occ);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold hover:bg-[#F6F7FC] dark:hover:bg-white/10 cursor-pointer"
                            >
                              <QrCode className="w-3.5 h-3.5 text-[#6D5CF2]" />
                              <span>Scan QR</span>
                            </button>
                          )}

                          {mode === 'member' && occ.source === 'service' && onRsvpService && (
                            <button
                              type="button"
                              onClick={() => onRsvpService(occ)}
                              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                                rsvpMap[occ.title]
                                  ? 'bg-[#DDF5EC] text-[#12503D] dark:bg-[#16382F] dark:text-[#5FD3AB]'
                                  : 'bg-[#6D5CF2] text-white hover:bg-[#5B4CE0]'
                              }`}
                            >
                              {rsvpMap[occ.title] ? 'Going' : 'RSVP Now'}
                            </button>
                          )}

                          {mode === 'admin' && onNotifyActivity && occ.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedDateIso(null);
                                onNotifyActivity(occ);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold hover:bg-[#EFEDFF] dark:hover:bg-[#2A2A55] cursor-pointer"
                            >
                              <MessageCircle className="w-3.5 h-3.5 text-[#6D5CF2]" />
                              <span>Notify Members</span>
                            </button>
                          )}

                          {mode === 'admin' &&
                            onOpenOutline &&
                            (occ.linkedOutlineId || occ.linkedServiceId) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedDateIso(null);
                                  onOpenOutline(occ);
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold hover:bg-[#EFEDFF] dark:hover:bg-[#2A2A55] cursor-pointer"
                              >
                                <FileText className="w-3.5 h-3.5 text-[#6D5CF2]" />
                                <span>Program Outline</span>
                              </button>
                            )}

                          {mode === 'admin' && onEditActivity && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedDateIso(null);
                                onEditActivity(occ);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#6D5CF2] text-white text-xs font-semibold hover:bg-[#5B4CE0] cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>{occ.source === 'service' ? 'Edit Service' : 'Edit'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {mode === 'admin' && onAddActivity && (
                <div className="px-5 py-3.5 border-t border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      const dateToUse = selectedDateIso;
                      setSelectedDateIso(null);
                      onAddActivity(dateToUse);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4CE0] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Activity on This Day</span>
                  </button>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
