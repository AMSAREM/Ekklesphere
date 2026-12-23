// src/components/admin/AnnualCalendarPanel.tsx
// Admin Dashboard Yearly Calendar of Activities Studio with Year Theme editor,
// Starter Pack importer, PDF/PNG/ICS exports, Program Outline links, and SMS/Email reminders.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  Edit3,
  FileImage,
  FileText,
  ListChecks,
  Plus,
  Check,
  X,
  Info,
} from 'lucide-react';
import { useEkklesphere } from '../../context/EkklesphereContext';
import {
  buildIcsCalendar,
  buildUnifiedYearOccurrences,
  downloadIcsFile,
  readLocalActivities,
  readLocalYearSettings,
  writeLocalActivities,
  writeLocalYearSettings,
  type StarterActivityTemplate,
} from '../../shared/annualCalendar';
import {
  exportAnnualCalendarPdf,
  exportAnnualCalendarPosterPng,
} from '../../utils/annualCalendarExport';
import type {
  AnnualCalendarActivity,
  AnnualCalendarYearSettings,
  CalendarOccurrence,
  ProgramOutlineRecord,
} from '../../types/ekklesphere';
import {
  ActivityEditorModal,
  type ActivityEditorDraft,
} from '../calendar/ActivityEditorModal';
import { StarterPackModal } from '../calendar/StarterPackModal';
import { AnnualCalendarView } from '../calendar/AnnualCalendarView';

export interface AnnualCalendarPanelProps {
  onOpenProgramOutline?: (serviceId: string | null) => void;
  onEditService?: (serviceId: string) => void;
  onNotifyEvent?: (occurrence: CalendarOccurrence) => void;
}

export const AnnualCalendarPanel: React.FC<AnnualCalendarPanelProps> = ({
  onOpenProgramOutline,
  onEditService,
  onNotifyEvent,
}) => {
  const {
    currentUser,
    services,
    churchGroups,
    systemSettings,
    addService,
    showToast,
  } = useEkklesphere();

  const orgId = currentUser?.organization_id || currentUser?.tenant_id || 'local-church';
  const churchName =
    systemSettings.churchName || currentUser?.organizationName || 'Ekklesphere Church';
  const defaultVenue = systemSettings.campusName || systemSettings.campusAddress || '';

  const [year, setYear] = useState<number>(() => new Date().getFullYear());
  const [activities, setActivities] = useState<AnnualCalendarActivity[]>([]);
  const [yearSettings, setYearSettings] = useState<AnnualCalendarYearSettings | null>(null);
  const [outlines, setOutlines] = useState<ProgramOutlineRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [usingLocalFallback, setUsingLocalFallback] = useState(false);

  // Theme inline editor
  const [isEditingTheme, setIsEditingTheme] = useState(false);
  const [themeDraft, setThemeDraft] = useState('');
  const [scriptureDraft, setScriptureDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [isSavingTheme, setIsSavingTheme] = useState(false);

  // Modals
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingActivity, setEditingActivity] = useState<AnnualCalendarActivity | null>(null);
  const [editorDefaultDate, setEditorDefaultDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [isSavingActivity, setIsSavingActivity] = useState(false);
  const [starterOpen, setStarterOpen] = useState(false);
  const [isImportingStarter, setIsImportingStarter] = useState(false);

  // Export dropdown
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const filteredExportRef = useRef<{ items: CalendarOccurrence[]; label: string }>({
    items: [],
    label: '',
  });

  const authHeaders = useMemo(() => {
    const token =
      currentUser?.token ||
      (typeof window !== 'undefined' ? localStorage.getItem('ekklesphere_token') : null);
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }, [currentUser?.token]);

  const loadCalendar = useCallback(
    async (targetYear: number) => {
      setIsLoading(true);
      try {
        const res = await fetch(`/api/annual-calendar?year=${targetYear}`, {
          headers: authHeaders,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (data.migrationRequired) {
          setUsingLocalFallback(true);
          const localActs = readLocalActivities(orgId);
          setActivities(localActs.length > 0 ? localActs : data.activities || []);
          setYearSettings(readLocalYearSettings(orgId, targetYear) || data.yearSettings || null);
        } else {
          setUsingLocalFallback(false);
          const remoteActs: AnnualCalendarActivity[] = Array.isArray(data.activities)
            ? data.activities
            : [];
          setActivities(remoteActs);
          setYearSettings(data.yearSettings || null);
          writeLocalActivities(orgId, remoteActs);
          if (data.yearSettings) writeLocalYearSettings(orgId, data.yearSettings);
        }
      } catch {
        setUsingLocalFallback(true);
        setActivities(readLocalActivities(orgId));
        setYearSettings(readLocalYearSettings(orgId, targetYear));
      } finally {
        setIsLoading(false);
      }
    },
    [authHeaders, orgId]
  );

  useEffect(() => {
    loadCalendar(year);
  }, [year, loadCalendar]);

  // Load saved Program Outlines lightly so activities can link to them
  useEffect(() => {
    let active = true;
    fetch('/api/program-outlines', { headers: authHeaders })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && Array.isArray(data?.outlines)) {
          setOutlines(data.outlines);
        }
      })
      .catch(() => {
        // non-blocking optional enrichment
      });
    return () => {
      active = false;
    };
  }, [authHeaders]);

  // Close export menu on outside click
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [exportMenuOpen]);

  const unifiedOccurrences = useMemo(
    () =>
      buildUnifiedYearOccurrences({
        activities,
        services,
        year,
        includeServices: true,
        defaultVenue,
      }),
    [activities, services, year, defaultVenue]
  );

  const handleFilteredChange = useCallback((items: CalendarOccurrence[], label: string) => {
    filteredExportRef.current = { items, label };
  }, []);

  const openCreateModal = (dateIso: string) => {
    setEditingActivity(null);
    setEditorDefaultDate(dateIso);
    setEditorOpen(true);
  };

  const openEditOccurrence = (occ: CalendarOccurrence) => {
    if (occ.source === 'service') {
      if (onEditService) onEditService(occ.sourceId);
      return;
    }
    if (occ.activityRef) {
      setEditingActivity(occ.activityRef);
      setEditorDefaultDate(occ.activityRef.startDate);
      setEditorOpen(true);
    }
  };

  const handleSaveTheme = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingTheme(true);
    const nextSettings: AnnualCalendarYearSettings = {
      organizationId: orgId,
      year,
      themeTitle: themeDraft.trim(),
      scriptureVerse: scriptureDraft.trim(),
      pastoralNote: noteDraft.trim(),
      updatedAt: new Date().toISOString(),
    };

    try {
      if (!usingLocalFallback) {
        const res = await fetch(`/api/annual-calendar/settings/${year}`, {
          method: 'PUT',
          headers: authHeaders,
          body: JSON.stringify({
            themeTitle: nextSettings.themeTitle,
            scriptureVerse: nextSettings.scriptureVerse,
            pastoralNote: nextSettings.pastoralNote,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          const saved = data.yearSettings || nextSettings;
          setYearSettings(saved);
          writeLocalYearSettings(orgId, saved);
          setIsEditingTheme(false);
          showToast(`Saved ${year} church theme.`);
          return;
        }
      }
      setYearSettings(nextSettings);
      writeLocalYearSettings(orgId, nextSettings);
      setIsEditingTheme(false);
      showToast(`Saved ${year} church theme locally.`);
    } catch {
      setYearSettings(nextSettings);
      writeLocalYearSettings(orgId, nextSettings);
      setIsEditingTheme(false);
      showToast(`Saved ${year} church theme locally.`);
    } finally {
      setIsSavingTheme(false);
    }
  };

  const handleSaveActivity = async (draft: ActivityEditorDraft) => {
    setIsSavingActivity(true);
    try {
      let linkedServiceId: string | null = editingActivity?.linkedServiceId || null;

      if (!editingActivity && draft.promoteToService && !draft.allDay && addService) {
        const startIso = `${draft.startDate}T${draft.startTime || '09:00'}:00`;
        const endIso = `${draft.startDate}T${draft.endTime || '11:00'}:00`;
        const createdSvc = await addService({
          name: draft.title,
          date: draft.startDate,
          startsAt: startIso,
          endsAt: endIso,
          dwellMinutes: systemSettings.dwellTimeMinutes ?? 5,
        } as any);
        if (createdSvc && typeof createdSvc === 'object' && 'id' in createdSvc) {
          linkedServiceId = String((createdSvc as any).id);
        }
      }

      const payload = {
        title: draft.title,
        description: draft.description,
        category: draft.category,
        groupId: draft.groupId || null,
        groupName: draft.groupName || null,
        startDate: draft.startDate,
        endDate: draft.endDate || draft.startDate,
        allDay: draft.allDay,
        startTime: draft.allDay ? '' : draft.startTime,
        endTime: draft.allDay ? '' : draft.endTime,
        venue: draft.venue,
        leadPerson: draft.leadPerson,
        visibility: draft.visibility,
        status: draft.status,
        recurrence: {
          frequency: draft.recurrenceFrequency,
          interval: draft.recurrenceInterval,
          weekday:
            draft.recurrenceFrequency === 'weekly' || draft.recurrenceFrequency === 'nth_weekday'
              ? draft.recurrenceWeekday
              : undefined,
          ordinal:
            draft.recurrenceFrequency === 'nth_weekday' ? draft.recurrenceOrdinal : undefined,
          endDate: draft.recurrenceEndDate || undefined,
        },
        linkedServiceId,
        linkedOutlineId: draft.linkedOutlineId || null,
      };

      const nowIso = new Date().toISOString();

      if (draft.id) {
        if (!usingLocalFallback) {
          const res = await fetch(`/api/annual-calendar/activities/${draft.id}`, {
            method: 'PATCH',
            headers: authHeaders,
            body: JSON.stringify(payload),
          });
          if (res.ok) {
            const data = await res.json();
            const updated: AnnualCalendarActivity = data.activity;
            setActivities((prev) => {
              const next = prev.map((item) => (item.id === updated.id ? updated : item));
              writeLocalActivities(orgId, next);
              return next;
            });
            setEditorOpen(false);
            showToast(`Updated "${updated.title}".`);
            return;
          }
        }
        setActivities((prev) => {
          const next = prev.map((item) =>
            item.id === draft.id ? { ...item, ...payload, updatedAt: nowIso } : item
          );
          writeLocalActivities(orgId, next);
          return next;
        });
        setEditorOpen(false);
        showToast(`Updated "${draft.title}".`);
        return;
      }

      if (!usingLocalFallback) {
        const res = await fetch('/api/annual-calendar/activities', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          const data = await res.json();
          const created: AnnualCalendarActivity = data.activity;
          setActivities((prev) => {
            const next = [...prev, created];
            writeLocalActivities(orgId, next);
            return next;
          });
          setEditorOpen(false);
          showToast(`Added "${created.title}" to ${year} calendar.`);
          return;
        }
      }

      const localRecord: AnnualCalendarActivity = {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        organizationId: orgId,
        ...payload,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setActivities((prev) => {
        const next = [...prev, localRecord];
        writeLocalActivities(orgId, next);
        return next;
      });
      setEditorOpen(false);
      showToast(`Added "${localRecord.title}" to ${year} calendar.`);
    } catch (err: any) {
      showToast(err?.message || 'Could not save calendar activity.');
    } finally {
      setIsSavingActivity(false);
    }
  };

  const handleDeleteActivity = async (activityId: string) => {
    setIsSavingActivity(true);
    try {
      if (!usingLocalFallback && !activityId.startsWith('local-')) {
        const res = await fetch(`/api/annual-calendar/activities/${activityId}`, {
          method: 'DELETE',
          headers: authHeaders,
        });
        if (!res.ok) {
          throw new Error('Failed to delete activity');
        }
      }
      setActivities((prev) => {
        const next = prev.filter((item) => item.id !== activityId);
        writeLocalActivities(orgId, next);
        return next;
      });
      setEditorOpen(false);
      showToast('Activity removed from calendar.');
    } catch {
      showToast('Could not delete activity. Please try again.');
    } finally {
      setIsSavingActivity(false);
    }
  };

  const handleImportStarterPack = async (items: StarterActivityTemplate[]) => {
    if (items.length === 0) return;
    setIsImportingStarter(true);
    const nowIso = new Date().toISOString();
    const payloadItems = items.map((tpl) => ({
      title: tpl.title,
      description: tpl.description,
      category: tpl.category,
      startDate: tpl.startDate,
      endDate: tpl.endDate || tpl.startDate,
      allDay: tpl.allDay,
      startTime: tpl.allDay ? '' : tpl.startTime || '',
      endTime: tpl.allDay ? '' : tpl.endTime || '',
      venue: defaultVenue,
      visibility: tpl.visibility,
      status: 'planned' as const,
      recurrence: tpl.recurrence,
    }));

    try {
      if (!usingLocalFallback) {
        const res = await fetch('/api/annual-calendar/activities/bulk', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ activities: payloadItems }),
        });
        if (res.ok) {
          const data = await res.json();
          const created: AnnualCalendarActivity[] = Array.isArray(data.activities)
            ? data.activities
            : [];
          setActivities((prev) => {
            const next = [...prev, ...created];
            writeLocalActivities(orgId, next);
            return next;
          });
          setStarterOpen(false);
          showToast(`Imported ${created.length} activities into ${year}.`);
          return;
        }
      }

      const localBatch: AnnualCalendarActivity[] = payloadItems.map((item, idx) => ({
        id: `local-starter-${Date.now()}-${idx}`,
        organizationId: orgId,
        ...item,
        createdAt: nowIso,
        updatedAt: nowIso,
      }));
      setActivities((prev) => {
        const next = [...prev, ...localBatch];
        writeLocalActivities(orgId, next);
        return next;
      });
      setStarterOpen(false);
      showToast(`Imported ${localBatch.length} starter activities into ${year}.`);
    } catch {
      showToast('Could not import starter pack.');
    } finally {
      setIsImportingStarter(false);
    }
  };

  const getExportPayload = () => ({
    churchName,
    campusLine: systemSettings.campusName || systemSettings.campusAddress || undefined,
    year,
    yearSettings,
    occurrences:
      filteredExportRef.current.items.length > 0
        ? filteredExportRef.current.items
        : unifiedOccurrences,
    filterLabel: filteredExportRef.current.label || undefined,
  });

  const handleExportPdf = () => {
    setExportMenuOpen(false);
    try {
      exportAnnualCalendarPdf(getExportPayload());
      showToast(`Downloaded ${year} calendar PDF booklet.`);
    } catch {
      showToast('Could not generate PDF booklet.');
    }
  };

  const handleExportPng = () => {
    setExportMenuOpen(false);
    const ok = exportAnnualCalendarPosterPng(getExportPayload());
    if (ok) showToast(`Downloaded ${year} calendar PNG poster.`);
    else showToast('Could not render PNG poster.');
  };

  const handleExportIcs = () => {
    setExportMenuOpen(false);
    const payload = getExportPayload();
    const ics = buildIcsCalendar({
      occurrences: payload.occurrences,
      calendarName: `${churchName} ${year} Calendar`,
      organizationName: churchName,
    });
    const slug = churchName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'church';
    downloadIcsFile(ics, `${slug}-${year}-calendar.ics`);
    showToast(`Downloaded ${year} calendar (.ics).`);
  };

  return (
    <div className="space-y-5">
      {/* Header Banner with Year Theme & Primary Actions */}
      <section className="bg-[#1D1B3A] dark:bg-[#19193A] text-white rounded-3xl border border-[#2F2D59] p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="text-xs font-semibold text-[#C8C3FF]">
              {churchName} · Annual Calendar
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              {year} Calendar of Activities
            </h1>

            {!isEditingTheme ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
                {yearSettings?.themeTitle ? (
                  <p className="text-sm sm:text-base font-display italic text-[#F4D58B]">
                    “{yearSettings.themeTitle}”
                  </p>
                ) : (
                  <p className="text-xs sm:text-sm text-white/70">
                    Set a theme and anchor scripture for {year} to feature on exports and member views.
                  </p>
                )}
                {yearSettings?.scriptureVerse && (
                  <span className="text-xs text-white/75">
                    — {yearSettings.scriptureVerse}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setThemeDraft(yearSettings?.themeTitle || '');
                    setScriptureDraft(yearSettings?.scriptureVerse || '');
                    setNoteDraft(yearSettings?.pastoralNote || '');
                    setIsEditingTheme(true);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#C8C3FF] hover:text-white cursor-pointer"
                >
                  <Edit3 className="w-3 h-3" />
                  <span>{yearSettings?.themeTitle ? 'Edit theme' : 'Set theme'}</span>
                </button>
              </div>
            ) : (
              <form
                onSubmit={handleSaveTheme}
                className="mt-2 pt-3 border-t border-white/15 grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-w-2xl"
              >
                <input
                  type="text"
                  value={themeDraft}
                  onChange={(e) => setThemeDraft(e.target.value)}
                  placeholder={`Year theme (e.g., Year of Open Doors)`}
                  maxLength={180}
                  className="h-9 px-3 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/50 focus:outline-none focus:ring-2 focus:ring-[#8C7DFF]"
                />
                <input
                  type="text"
                  value={scriptureDraft}
                  onChange={(e) => setScriptureDraft(e.target.value)}
                  placeholder="Anchor scripture (e.g., Revelation 3:8)"
                  maxLength={260}
                  className="h-9 px-3 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/50 focus:outline-none focus:ring-2 focus:ring-[#8C7DFF]"
                />
                <div className="sm:col-span-2 flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={isSavingTheme}
                    className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-[#6D5CF2] hover:bg-[#5B4CE0] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{isSavingTheme ? 'Saving…' : 'Save Theme'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditingTheme(false)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-semibold cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setStarterOpen(true)}
              className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <ListChecks className="w-3.5 h-3.5 text-[#C8C3FF]" />
              <span>Starter Pack</span>
            </button>

            <div className="relative" ref={exportMenuRef}>
              <button
                type="button"
                onClick={() => setExportMenuOpen((prev) => !prev)}
                aria-expanded={exportMenuOpen}
                className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#C8C3FF]" />
                <span>Export</span>
                <ChevronDown className="w-3.5 h-3.5 opacity-80" />
              </button>

              {exportMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-56 rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] shadow-xl py-1.5 z-40 text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportPdf}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold hover:bg-[#F6F7FC] dark:hover:bg-white/10 text-left cursor-pointer"
                  >
                    <FileText className="w-4 h-4 text-[#6D5CF2]" />
                    <span>PDF Booklet (Print-ready)</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportPng}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold hover:bg-[#F6F7FC] dark:hover:bg-white/10 text-left cursor-pointer"
                  >
                    <FileImage className="w-4 h-4 text-[#6D5CF2]" />
                    <span>PNG Poster (WhatsApp/Social)</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportIcs}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold hover:bg-[#F6F7FC] dark:hover:bg-white/10 text-left cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-[#6D5CF2]" />
                    <span>Calendar File (.ics)</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => openCreateModal(`${year}-${String(new Date().getMonth() + 1).padStart(2, '0')}-01`)}
              className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4CE0] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Activity</span>
            </button>
          </div>
        </div>
      </section>

      {usingLocalFallback && (
        <div className="flex items-start gap-2.5 px-4 py-3 rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#1D1D3D] text-xs text-[#666A86] dark:text-[#A9ACC8]">
          <Info className="w-4 h-4 text-[#6D5CF2] dark:text-[#8C7DFF] shrink-0 mt-0.5" />
          <span>
            Saving in this browser until the Supabase migration{' '}
            <code className="font-mono text-[11px] text-[#1D1B3A] dark:text-[#F2F2FA]">
              20261223000000_annual_calendar.sql
            </code>{' '}
            is applied. Scheduled worship services are automatically shown alongside your activities.
          </span>
        </div>
      )}

      {!isLoading && activities.length === 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 rounded-2xl border border-[#CBC6F7] dark:border-[#3B3B72] bg-[#EFEDFF]/60 dark:bg-[#2A2A55]/45">
          <div>
            <p className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
              Plan {year} in minutes
            </p>
            <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
              Start with common observances (Easter, Harvest, Watchnight, First Sunday Communion) or add activities one by one.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setStarterOpen(true)}
            className="px-4 py-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4CE0] text-white text-xs font-semibold cursor-pointer whitespace-nowrap self-start sm:self-center"
          >
            Load Church Year Starter Pack
          </button>
        </div>
      )}

      <AnnualCalendarView
        mode="admin"
        churchName={churchName}
        year={year}
        onYearChange={setYear}
        occurrences={unifiedOccurrences}
        groups={churchGroups}
        isLoading={isLoading}
        onAddActivity={openCreateModal}
        onEditActivity={openEditOccurrence}
        onNotifyActivity={onNotifyEvent}
        onOpenOutline={(occ) => {
          onOpenProgramOutline?.(occ.linkedServiceId || null);
        }}
        onFilteredOccurrencesChange={handleFilteredChange}
      />

      <ActivityEditorModal
        isOpen={editorOpen}
        editingActivity={editingActivity}
        defaultDate={editorDefaultDate}
        defaultVenue={defaultVenue}
        groups={churchGroups}
        outlines={outlines}
        isSaving={isSavingActivity}
        onClose={() => setEditorOpen(false)}
        onSave={handleSaveActivity}
        onDelete={handleDeleteActivity}
      />

      <StarterPackModal
        isOpen={starterOpen}
        year={year}
        existingTitles={activities.map((a) => a.title)}
        isImporting={isImportingStarter}
        onClose={() => setStarterOpen(false)}
        onImport={handleImportStarterPack}
      />
    </div>
  );
};
