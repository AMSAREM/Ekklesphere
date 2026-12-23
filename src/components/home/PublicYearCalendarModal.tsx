// src/components/home/PublicYearCalendarModal.tsx
// Body-portaled modal showing public-only annual calendar activities on ChurchHomePage.

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, X } from 'lucide-react';
import {
  buildIcsCalendar,
  downloadIcsFile,
  expandActivitiesForYear,
  isValidIsoDate,
  sortOccurrences,
} from '../../shared/annualCalendar';
import type { ChurchEvent } from '../../types/churchHome';
import type {
  AnnualCalendarActivity,
  AnnualCalendarYearSettings,
  CalendarOccurrence,
} from '../../types/ekklesphere';
import { AnnualCalendarView } from '../calendar/AnnualCalendarView';

export interface PublicYearCalendarModalProps {
  isOpen: boolean;
  onClose: () => void;
  churchName: string;
  churchSlug?: string;
  fallbackEvents: ChurchEvent[];
}

export const PublicYearCalendarModal: React.FC<PublicYearCalendarModalProps> = ({
  isOpen,
  onClose,
  churchName,
  churchSlug,
  fallbackEvents,
}) => {
  const [year, setYear] = useState<number>(() => new Date().getFullYear());
  const [activities, setActivities] = useState<AnnualCalendarActivity[]>([]);
  const [yearSettings, setYearSettings] = useState<AnnualCalendarYearSettings | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setIsLoading(true);
    const params = new URLSearchParams({ year: String(year) });
    if (churchSlug) params.set('slug', churchSlug);

    fetch(`/api/public/annual-calendar?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active) return;
        setActivities(Array.isArray(data?.activities) ? data.activities : []);
        setYearSettings(data?.yearSettings || null);
      })
      .catch(() => {
        if (!active) return;
        setActivities([]);
        setYearSettings(null);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, year, churchSlug]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const occurrences = useMemo<CalendarOccurrence[]>(() => {
    const expanded = expandActivitiesForYear(activities, year).filter(
      (o) => o.visibility === 'public' && o.status !== 'cancelled'
    );
    if (expanded.length > 0) return expanded;

    // Gracefully show public storefront events when annual calendar isn't populated yet
    const fallbackMapped: CalendarOccurrence[] = [];
    for (const evt of fallbackEvents) {
      const dt = new Date(evt.dateIso);
      if (Number.isNaN(dt.getTime())) continue;
      if (dt.getFullYear() !== year) continue;
      const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
        dt.getDate()
      ).padStart(2, '0')}`;
      if (!isValidIsoDate(iso)) continue;
      fallbackMapped.push({
        occurrenceId: `pub-evt-${evt.id}`,
        source: 'activity',
        sourceId: evt.id,
        title: evt.title,
        description: evt.summary,
        category: 'fellowship',
        date: iso,
        endDate: iso,
        isMultiDay: false,
        allDay: false,
        startTime: `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(
          2,
          '0'
        )}`,
        venue: evt.location,
        visibility: 'public',
        status: 'confirmed',
        isRecurring: false,
      });
    }
    return sortOccurrences(fallbackMapped);
  }, [activities, fallbackEvents, year]);

  if (!isOpen || typeof document === 'undefined') return null;

  const handleExportAll = () => {
    const ics = buildIcsCalendar({
      occurrences,
      calendarName: `${churchName} ${year} Public Calendar`,
      organizationName: churchName,
    });
    const slug = churchName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'church';
    downloadIcsFile(ics, `${slug}-${year}-events.ics`);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-3 sm:p-6 bg-black/60 backdrop-blur-sm"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="public-year-cal-title"
        className="w-full max-w-6xl max-h-[92vh] flex flex-col bg-[#F8F9FD] dark:bg-[#14142E] text-[#1D1B3A] dark:text-[#F2F2FA] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-3xl shadow-2xl overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 sm:px-6 py-4 bg-white dark:bg-[#1D1D3D] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
          <div className="min-w-0">
            <h2 id="public-year-cal-title" className="text-lg sm:text-xl font-bold tracking-tight">
              {churchName} — {year} Calendar
            </h2>
            {yearSettings?.themeTitle ? (
              <p className="text-xs sm:text-sm font-display italic text-[#6D5CF2] dark:text-[#B7ADFF]">
                “{yearSettings.themeTitle}”
                {yearSettings.scriptureVerse ? ` · ${yearSettings.scriptureVerse}` : ''}
              </p>
            ) : (
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                Public gatherings, special services, and seasonal highlights.
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportAll}
              disabled={occurrences.length === 0}
              className="h-9 px-3.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold hover:bg-[#F6F7FC] dark:hover:bg-white/10 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download .ics</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close year calendar"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-[#666A86] dark:text-[#A9ACC8] hover:bg-[#F6F7FC] dark:hover:bg-white/10 cursor-pointer"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <AnnualCalendarView
            mode="public"
            churchName={churchName}
            year={year}
            onYearChange={setYear}
            occurrences={occurrences}
            initialView="year"
            isLoading={isLoading}
          />
        </div>
      </div>
    </div>,
    document.body
  );
};
