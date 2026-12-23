// src/components/calendar/ActivityEditorModal.tsx
// Body-portaled modal for creating and editing annual calendar activities with recurrence rules.

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Trash2, AlertCircle } from 'lucide-react';
import {
  CALENDAR_CATEGORIES,
  ORDINAL_OPTIONS,
  VISIBILITY_META,
  WEEKDAY_NAMES,
  formatRecurrenceSummary,
  isValidIsoDate,
  parseIsoDateParts,
} from '../../shared/annualCalendar';
import type {
  AnnualCalendarActivity,
  CalendarActivityCategory,
  CalendarActivityStatus,
  CalendarActivityVisibility,
  CalendarRecurrenceFrequency,
  ChurchGroup,
  ProgramOutlineRecord,
} from '../../types/ekklesphere';

export interface ActivityEditorDraft {
  id?: string;
  title: string;
  description: string;
  category: CalendarActivityCategory;
  groupId: string;
  groupName: string;
  startDate: string;
  endDate: string;
  allDay: boolean;
  startTime: string;
  endTime: string;
  venue: string;
  leadPerson: string;
  visibility: CalendarActivityVisibility;
  status: CalendarActivityStatus;
  recurrenceFrequency: CalendarRecurrenceFrequency;
  recurrenceInterval: number;
  recurrenceWeekday: number;
  recurrenceOrdinal: number;
  recurrenceEndDate: string;
  linkedOutlineId: string;
  promoteToService: boolean;
}

export interface ActivityEditorModalProps {
  isOpen: boolean;
  editingActivity: AnnualCalendarActivity | null;
  defaultDate: string;
  defaultVenue?: string;
  groups: ChurchGroup[];
  outlines?: ProgramOutlineRecord[];
  isSaving?: boolean;
  onClose: () => void;
  onSave: (draft: ActivityEditorDraft) => Promise<void> | void;
  onDelete?: (activityId: string) => Promise<void> | void;
}

function makeInitialDraft(
  editing: AnnualCalendarActivity | null,
  defaultDate: string,
  defaultVenue?: string
): ActivityEditorDraft {
  const baseDate = isValidIsoDate(editing?.startDate)
    ? editing!.startDate
    : isValidIsoDate(defaultDate)
    ? defaultDate
    : new Date().toISOString().slice(0, 10);
  const parts = parseIsoDateParts(baseDate);
  const defaultDow = new Date(Date.UTC(parts.year, parts.month, parts.day)).getUTCDay();
  const defaultOrd = Math.min(4, Math.ceil(parts.day / 7));

  if (editing) {
    return {
      id: editing.id,
      title: editing.title || '',
      description: editing.description || '',
      category: editing.category || 'ministry_program',
      groupId: editing.groupId || '',
      groupName: editing.groupName || '',
      startDate: baseDate,
      endDate: isValidIsoDate(editing.endDate) ? editing.endDate! : baseDate,
      allDay: Boolean(editing.allDay),
      startTime: editing.startTime || '09:00',
      endTime: editing.endTime || '11:00',
      venue: editing.venue || '',
      leadPerson: editing.leadPerson || '',
      visibility: editing.visibility || 'members',
      status: editing.status || 'planned',
      recurrenceFrequency: editing.recurrence?.frequency || 'none',
      recurrenceInterval: editing.recurrence?.interval || 1,
      recurrenceWeekday:
        editing.recurrence?.weekday !== undefined ? editing.recurrence.weekday : defaultDow,
      recurrenceOrdinal:
        editing.recurrence?.ordinal !== undefined ? editing.recurrence.ordinal : defaultOrd,
      recurrenceEndDate: editing.recurrence?.endDate || '',
      linkedOutlineId: editing.linkedOutlineId || '',
      promoteToService: false,
    };
  }

  return {
    title: '',
    description: '',
    category: 'ministry_program',
    groupId: '',
    groupName: '',
    startDate: baseDate,
    endDate: baseDate,
    allDay: false,
    startTime: '09:00',
    endTime: '11:00',
    venue: defaultVenue || '',
    leadPerson: '',
    visibility: 'public',
    status: 'planned',
    recurrenceFrequency: 'none',
    recurrenceInterval: 1,
    recurrenceWeekday: defaultDow,
    recurrenceOrdinal: defaultOrd,
    recurrenceEndDate: '',
    linkedOutlineId: '',
    promoteToService: false,
  };
}

export const ActivityEditorModal: React.FC<ActivityEditorModalProps> = ({
  isOpen,
  editingActivity,
  defaultDate,
  defaultVenue,
  groups,
  outlines = [],
  isSaving = false,
  onClose,
  onSave,
  onDelete,
}) => {
  const [draft, setDraft] = useState<ActivityEditorDraft>(() =>
    makeInitialDraft(editingActivity, defaultDate, defaultVenue)
  );
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setDraft(makeInitialDraft(editingActivity, defaultDate, defaultVenue));
      setError(null);
      setConfirmDelete(false);
    }
  }, [isOpen, editingActivity, defaultDate, defaultVenue]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSaving, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const update = <K extends keyof ActivityEditorDraft>(key: K, value: ActivityEditorDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    if (error) setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.title.trim()) {
      setError('Please enter an activity title.');
      return;
    }
    if (!isValidIsoDate(draft.startDate)) {
      setError('Please choose a valid start date.');
      return;
    }
    if (draft.endDate && draft.endDate < draft.startDate) {
      setError('End date cannot be earlier than the start date.');
      return;
    }
    if (
      draft.recurrenceFrequency !== 'none' &&
      draft.recurrenceEndDate &&
      draft.recurrenceEndDate < draft.startDate
    ) {
      setError('Recurrence end date must be on or after the start date.');
      return;
    }
    await onSave({
      ...draft,
      title: draft.title.trim(),
      endDate: draft.endDate && draft.endDate >= draft.startDate ? draft.endDate : draft.startDate,
    });
  };

  const recurrencePreview = formatRecurrenceSummary({
    frequency: draft.recurrenceFrequency,
    interval: draft.recurrenceInterval,
    weekday: draft.recurrenceWeekday,
    ordinal: draft.recurrenceOrdinal,
    endDate: draft.recurrenceEndDate || undefined,
  });

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-3 sm:p-5 bg-[#0B0B1E]/60 backdrop-blur-[2px]"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="activity-editor-title"
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-2xl shadow-2xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-4 px-5 py-4 bg-white dark:bg-[#1D1D3D] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
          <div>
            <h2 id="activity-editor-title" className="text-base sm:text-lg font-bold tracking-tight">
              {editingActivity ? 'Edit Calendar Activity' : 'Add Calendar Activity'}
            </h2>
            <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
              Organize church events, ministry programs, observances, and recurring gatherings.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close activity editor"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#666A86] dark:text-[#A9ACC8] hover:bg-[#F6F7FC] dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3 rounded-xl border border-[#EF5A6F]/30 bg-[#FFE2E6]/70 dark:bg-[#4A2229] text-[#C9314F] dark:text-[#FF9AAA] text-xs font-medium"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="act-title"
              className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5"
            >
              Activity Title *
            </label>
            <input
              id="act-title"
              type="text"
              value={draft.title}
              onChange={(e) => update('title', e.target.value)}
              placeholder="e.g., Annual Revival Conference, Easter Sunday Service"
              maxLength={180}
              className="w-full h-10 px-3.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm text-[#1D1B3A] dark:text-[#F2F2FA] placeholder:text-[#8E93B2] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="act-category"
                className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5"
              >
                Category
              </label>
              <select
                id="act-category"
                value={draft.category}
                onChange={(e) => update('category', e.target.value as CalendarActivityCategory)}
                className="w-full h-10 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
              >
                {CALENDAR_CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="act-group"
                className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5"
              >
                Ministry / Department
              </label>
              <select
                id="act-group"
                value={draft.groupId}
                onChange={(e) => {
                  const g = groups.find((item) => item.id === e.target.value);
                  setDraft((prev) => ({
                    ...prev,
                    groupId: e.target.value,
                    groupName: g?.name || '',
                  }));
                }}
                className="w-full h-10 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
              >
                <option value="">Whole Church</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="act-start-date"
                className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5"
              >
                Start Date *
              </label>
              <input
                id="act-start-date"
                type="date"
                value={draft.startDate}
                onChange={(e) => {
                  const next = e.target.value;
                  setDraft((prev) => ({
                    ...prev,
                    startDate: next,
                    endDate: prev.endDate < next ? next : prev.endDate,
                  }));
                }}
                className="w-full h-10 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm tabular-nums text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
                required
              />
            </div>

            <div>
              <label
                htmlFor="act-end-date"
                className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5"
              >
                End Date
              </label>
              <input
                id="act-end-date"
                type="date"
                value={draft.endDate}
                min={draft.startDate}
                onChange={(e) => update('endDate', e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm tabular-nums text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.allDay}
                onChange={(e) => update('allDay', e.target.checked)}
                className="w-4 h-4 rounded accent-[#6D5CF2]"
              />
              <span>All-day activity / season</span>
            </label>

            {!draft.allDay && (
              <div className="grid grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="act-start-time"
                    className="block text-xs font-semibold text-[#666A86] dark:text-[#A9ACC8] mb-1"
                  >
                    Start Time
                  </label>
                  <input
                    id="act-start-time"
                    type="time"
                    value={draft.startTime}
                    onChange={(e) => update('startTime', e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm tabular-nums text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
                  />
                </div>
                <div>
                  <label
                    htmlFor="act-end-time"
                    className="block text-xs font-semibold text-[#666A86] dark:text-[#A9ACC8] mb-1"
                  >
                    End Time
                  </label>
                  <input
                    id="act-end-time"
                    type="time"
                    value={draft.endTime}
                    onChange={(e) => update('endTime', e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm tabular-nums text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-[#E9EBF5] dark:border-[#2D2D55] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="act-recurrence"
                className="text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                Repeat Schedule
              </label>
              <span className="text-xs text-[#666A86] dark:text-[#A9ACC8]">{recurrencePreview}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                id="act-recurrence"
                value={draft.recurrenceFrequency}
                onChange={(e) =>
                  update('recurrenceFrequency', e.target.value as CalendarRecurrenceFrequency)
                }
                className="w-full h-10 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
              >
                <option value="none">Does not repeat</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly (same date)</option>
                <option value="nth_weekday">Monthly (e.g., First Sunday)</option>
                <option value="yearly">Yearly</option>
              </select>

              {draft.recurrenceFrequency !== 'none' && (
                <input
                  type="date"
                  value={draft.recurrenceEndDate}
                  min={draft.startDate}
                  onChange={(e) => update('recurrenceEndDate', e.target.value)}
                  aria-label="Repeat until date (optional)"
                  placeholder="Repeat until (optional)"
                  className="w-full h-10 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm tabular-nums text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
                />
              )}
            </div>

            {draft.recurrenceFrequency === 'weekly' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-[#666A86] dark:text-[#A9ACC8] mb-1">
                    Day of Week
                  </label>
                  <select
                    value={draft.recurrenceWeekday}
                    onChange={(e) => update('recurrenceWeekday', Number(e.target.value))}
                    className="w-full h-9 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-xs text-[#1D1B3A] dark:text-[#F2F2FA]"
                  >
                    {WEEKDAY_NAMES.map((name, idx) => (
                      <option key={name} value={idx}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#666A86] dark:text-[#A9ACC8] mb-1">
                    Every N Weeks
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={draft.recurrenceInterval}
                    onChange={(e) =>
                      update('recurrenceInterval', Math.max(1, Math.min(12, Number(e.target.value) || 1)))
                    }
                    className="w-full h-9 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-xs tabular-nums text-[#1D1B3A] dark:text-[#F2F2FA]"
                  />
                </div>
              </div>
            )}

            {draft.recurrenceFrequency === 'nth_weekday' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-[#666A86] dark:text-[#A9ACC8] mb-1">
                    Which Occurrence
                  </label>
                  <select
                    value={draft.recurrenceOrdinal}
                    onChange={(e) => update('recurrenceOrdinal', Number(e.target.value))}
                    className="w-full h-9 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-xs text-[#1D1B3A] dark:text-[#F2F2FA]"
                  >
                    {ORDINAL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#666A86] dark:text-[#A9ACC8] mb-1">
                    Weekday
                  </label>
                  <select
                    value={draft.recurrenceWeekday}
                    onChange={(e) => update('recurrenceWeekday', Number(e.target.value))}
                    className="w-full h-9 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-xs text-[#1D1B3A] dark:text-[#F2F2FA]"
                  >
                    {WEEKDAY_NAMES.map((name, idx) => (
                      <option key={name} value={idx}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-[#E9EBF5] dark:border-[#2D2D55]">
            <div>
              <label
                htmlFor="act-venue"
                className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5"
              >
                Venue / Location
              </label>
              <input
                id="act-venue"
                type="text"
                value={draft.venue}
                onChange={(e) => update('venue', e.target.value)}
                placeholder="e.g., Main Sanctuary, Fellowship Hall"
                maxLength={180}
                className="w-full h-10 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
              />
            </div>

            <div>
              <label
                htmlFor="act-lead"
                className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5"
              >
                Lead / Coordinator
              </label>
              <input
                id="act-lead"
                type="text"
                value={draft.leadPerson}
                onChange={(e) => update('leadPerson', e.target.value)}
                placeholder="e.g., Senior Pastor, Youth Leader"
                maxLength={140}
                className="w-full h-10 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="act-visibility"
                className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5"
              >
                Visibility
              </label>
              <select
                id="act-visibility"
                value={draft.visibility}
                onChange={(e) =>
                  update('visibility', e.target.value as CalendarActivityVisibility)
                }
                className="w-full h-10 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
              >
                {(Object.keys(VISIBILITY_META) as CalendarActivityVisibility[]).map((vis) => (
                  <option key={vis} value={vis}>
                    {VISIBILITY_META[vis].label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-1">
                {VISIBILITY_META[draft.visibility].description}
              </p>
            </div>

            <div>
              <label
                htmlFor="act-status"
                className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5"
              >
                Status
              </label>
              <select
                id="act-status"
                value={draft.status}
                onChange={(e) => update('status', e.target.value as CalendarActivityStatus)}
                className="w-full h-10 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40"
              >
                <option value="planned">Planned</option>
                <option value="confirmed">Confirmed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
          </div>

          {outlines.length > 0 && (
            <div>
              <label
                htmlFor="act-outline"
                className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5"
              >
                Link Program Outline (optional)
              </label>
              <select
                id="act-outline"
                value={draft.linkedOutlineId}
                onChange={(e) => update('linkedOutlineId', e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                <option value="">None linked</option>
                {outlines.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title} ({o.date})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label
              htmlFor="act-description"
              className="block text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5"
            >
              Description / Notes
            </label>
            <textarea
              id="act-description"
              rows={3}
              value={draft.description}
              onChange={(e) => update('description', e.target.value)}
              maxLength={1000}
              placeholder="Theme, guest ministers, preparation notes, or hospitality details."
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] text-sm text-[#1D1B3A] dark:text-[#F2F2FA] focus:outline-none focus:ring-2 focus:ring-[#6D5CF2]/40 resize-none"
            />
          </div>

          {!editingActivity && !draft.allDay && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={draft.promoteToService}
                onChange={(e) => update('promoteToService', e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded accent-[#6D5CF2]"
              />
              <span>
                <strong className="block font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Also create a check-in-enabled worship service
                </strong>
                <span className="text-[#666A86] dark:text-[#A9ACC8]">
                  Generates a QR check-in code and attendance roster for this date.
                </span>
              </span>
            </label>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E9EBF5] dark:border-[#2D2D55]">
            <div>
              {editingActivity && onDelete && (
                confirmDelete ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-[#C9314F] dark:text-[#FF9AAA]">
                      Delete this activity?
                    </span>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => onDelete(editingActivity.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#EF5A6F] text-white text-xs font-semibold hover:opacity-90 cursor-pointer"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#666A86] dark:text-[#A9ACC8] hover:bg-[#F6F7FC] dark:hover:bg-white/10 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#C9314F] dark:text-[#FF9AAA] hover:bg-[#FFE2E6]/60 dark:hover:bg-[#4A2229] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                )
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving}
                className="px-4 py-2 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] hover:bg-[#F6F7FC] dark:hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4CE0] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                {isSaving ? 'Saving…' : editingActivity ? 'Save Changes' : 'Add to Calendar'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
