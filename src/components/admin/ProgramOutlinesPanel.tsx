import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Clock,
  Copy,
  Download,
  Edit3,
  Eye,
  FileDown,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useEkklesphere } from '../../context/EkklesphereContext';
import {
  DEFAULT_DISPLAY_OPTIONS,
  PROGRAM_OUTLINE_FORMATS,
  PROGRAM_OUTLINE_TEMPLATES,
  PROGRAM_STARTER_PRESETS,
  buildOutlineFromPreset,
  formatOutlineDateReadable,
  formatOutlineTimeRange,
  getProgramOutlineFormat,
  getProgramOutlineTemplate,
  recalculateScheduleTimes,
} from '../../shared/programOutlinePresets';
import type {
  ProgramOutlineAnnouncement,
  ProgramOutlineDisplayOptions,
  ProgramOutlineFontStyle,
  ProgramOutlineFormat,
  ProgramOutlineItem,
  ProgramOutlineRecord,
  ProgramOutlineTemplateId,
} from '../../types/ekklesphere';
import {
  exportProgramOutlineAsImage,
  exportProgramOutlineAsPdf,
} from '../../utils/programOutlineExport';
import { getImageFallbackUrls } from '../../utils/imageUrl';
import { useTransparentLogoUrl } from '../../utils/transparentLogo';
import { isPlaceholderServiceId } from '../../utils/serviceStatus';
import { ProgramOutlinePreview } from './ProgramOutlinePreview';

type EditorSectionTab = 'details' | 'schedule' | 'design';
type MobileStudioPane = 'edit' | 'preview';

const SEGMENT_CATEGORIES = [
  'Worship',
  'Prayer',
  'Scripture',
  'Word',
  'Giving',
  'Welcome',
  'Music',
  'Sacrament',
  'Testimony',
  'Announcements',
  'Workshop',
  'Session',
  'Fellowship',
  'Break',
  'Ceremony',
  'Closing',
];

function getStorageKey(orgId?: string | null): string {
  return `ekklesphere_program_outlines_v1_${orgId || 'default'}`;
}

function readLocalOutlines(orgId?: string | null): ProgramOutlineRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getStorageKey(orgId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalOutlines(orgId: string | null | undefined, list: ProgramOutlineRecord[]) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getStorageKey(orgId), JSON.stringify(list.slice(0, 60)));
  } catch {
    // Ignore quota errors gracefully
  }
}

function makeUid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

interface ProgramOutlinesPanelProps {
  initialServiceId?: string | null;
}

export const ProgramOutlinesPanel: React.FC<ProgramOutlinesPanelProps> = ({
  initialServiceId,
}) => {
  const {
    currentUser,
    services,
    members,
    systemSettings,
    showToast,
  } = useEkklesphere();

  const orgId = currentUser?.organization_id || currentUser?.tenant_id || 'local-church';
  const churchName = systemSettings.churchName || currentUser?.organizationName || 'Ekklesphere Sanctuary';
  const defaultContactLine = useMemo(() => {
    const bits: string[] = [];
    if (systemSettings.campusAddress?.trim()) bits.push(systemSettings.campusAddress.trim());
    if (systemSettings.contactPhone?.trim()) bits.push(systemSettings.contactPhone.trim());
    if (systemSettings.contactEmail?.trim()) bits.push(systemSettings.contactEmail.trim());
    return bits.join(' · ');
  }, [systemSettings.campusAddress, systemSettings.contactPhone, systemSettings.contactEmail]);

  const logoCandidates = useMemo(
    () => getImageFallbackUrls(systemSettings.churchLogoUrl, 'thumb'),
    [systemSettings.churchLogoUrl]
  );
  const { src: transparentLogoUrl } = useTransparentLogoUrl(logoCandidates[0] || null);

  const [outlines, setOutlines] = useState<ProgramOutlineRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [usingLocalFallback, setUsingLocalFallback] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ready' | 'draft'>('all');

  const [activeDraft, setActiveDraft] = useState<ProgramOutlineRecord | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [exportingKind, setExportingKind] = useState<'pdf' | 'png' | 'jpg' | null>(null);
  const [editorTab, setEditorTab] = useState<EditorSectionTab>('details');
  const [mobilePane, setMobilePane] = useState<MobileStudioPane>('edit');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const qrExportRef = useRef<HTMLDivElement>(null);

  const authHeaders = useMemo(() => {
    const token =
      currentUser?.token ||
      (typeof window !== 'undefined' ? localStorage.getItem('ekklesphere_token') : null);
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }, [currentUser?.token]);

  const memberLeadSuggestions = useMemo(() => {
    const names = new Set<string>([
      'Senior Pastor',
      'Associate Pastor',
      'Presiding Elder',
      'Worship & Choir Team',
      'Intercessory Team',
      'Hospitality Team',
      'Finance Steward',
      'Church Secretary',
      'Youth Pastor',
    ]);
    for (const m of members.slice(0, 80)) {
      const full = `${m.firstName} ${m.lastName}`.trim();
      if (full) names.add(full);
    }
    return Array.from(names);
  }, [members]);

  // Compute check-in QR URL when the outline links to a real service
  const activeQrUrl = useMemo(() => {
    if (!activeDraft?.serviceId || isPlaceholderServiceId(activeDraft.serviceId)) return null;
    if (typeof window === 'undefined') return null;
    return `${window.location.origin}/?checkin=${encodeURIComponent(activeDraft.serviceId)}`;
  }, [activeDraft?.serviceId]);

  // Load saved outlines from API with graceful local-browser fallback
  useEffect(() => {
    let cancelled = false;
    const loadOutlines = async () => {
      setIsLoading(true);
      try {
        const res = await fetch('/api/program-outlines', { headers: authHeaders });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          outlines?: ProgramOutlineRecord[];
          migrationRequired?: boolean;
        };
        if (cancelled) return;
        if (data.migrationRequired) {
          setUsingLocalFallback(true);
          setOutlines(readLocalOutlines(orgId));
        } else {
          setUsingLocalFallback(false);
          const list = Array.isArray(data.outlines) ? data.outlines : [];
          setOutlines(list);
          writeLocalOutlines(orgId, list);
        }
      } catch {
        if (!cancelled) {
          setUsingLocalFallback(true);
          setOutlines(readLocalOutlines(orgId));
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    loadOutlines();
    return () => {
      cancelled = true;
    };
  }, [authHeaders, orgId]);

  useEffect(() => {
    if (!confirmDeleteId) return;
    const timer = window.setTimeout(() => setConfirmDeleteId(null), 5000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteId]);

  const handleStartFromPreset = useCallback(
    (presetId: string, linkedServiceId?: string | null) => {
      const preset =
        PROGRAM_STARTER_PRESETS.find((p) => p.id === presetId) || PROGRAM_STARTER_PRESETS[0];
      const targetSvc = linkedServiceId
        ? services.find((s) => s.id === linkedServiceId && !isPlaceholderServiceId(s.id))
        : null;
      const draft = buildOutlineFromPreset(preset, {
        organizationId: orgId,
        venue: systemSettings.campusName || 'Main Sanctuary',
        contactLine: defaultContactLine,
        date: targetSvc?.date || undefined,
        serviceId: targetSvc?.id || null,
        serviceTitle: targetSvc?.name || undefined,
        serviceStartTime: targetSvc?.startsAt || undefined,
        serviceEndTime: targetSvc?.endsAt || undefined,
      });
      setActiveDraft(draft);
      setEditorTab('details');
      setMobilePane('edit');
      setIsDirty(true);
    },
    [services, orgId, systemSettings.campusName, defaultContactLine]
  );

  // If opened directly from a specific service shortcut, pre-open an existing or fresh outline
  const handledInitialServiceRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialServiceId || isLoading || handledInitialServiceRef.current === initialServiceId) {
      return;
    }
    handledInitialServiceRef.current = initialServiceId;
    const existing = outlines.find((o) => o.serviceId === initialServiceId);
    if (existing) {
      setActiveDraft(existing);
      setIsDirty(false);
    } else {
      handleStartFromPreset('sunday_worship', initialServiceId);
    }
  }, [initialServiceId, isLoading, outlines, handleStartFromPreset]);

  const filteredOutlines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return outlines.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        o.title.toLowerCase().includes(q) ||
        (o.theme || '').toLowerCase().includes(q) ||
        (o.venue || '').toLowerCase().includes(q) ||
        (o.date || '').toLowerCase().includes(q)
      );
    });
  }, [outlines, searchQuery, statusFilter]);

  const updateDraft = useCallback(
    (updater: (prev: ProgramOutlineRecord) => ProgramOutlineRecord) => {
      setActiveDraft((prev) => {
        if (!prev) return prev;
        return { ...updater(prev), updatedAt: new Date().toISOString() };
      });
      setIsDirty(true);
    },
    []
  );

  const handleSaveOutline = useCallback(
    async (nextStatus?: 'draft' | 'ready') => {
      if (!activeDraft) return null;
      if (!activeDraft.title.trim()) {
        showToast('Please enter a program title before saving.');
        return null;
      }

      const payload: ProgramOutlineRecord = {
        ...activeDraft,
        status: nextStatus || activeDraft.status,
        updatedAt: new Date().toISOString(),
      };

      setIsSaving(true);
      try {
        if (!usingLocalFallback) {
          const isPersisted = outlines.some((o) => o.id === payload.id);
          const url = isPersisted
            ? `/api/program-outlines/${encodeURIComponent(payload.id)}`
            : '/api/program-outlines';
          const res = await fetch(url, {
            method: isPersisted ? 'PATCH' : 'POST',
            headers: authHeaders,
            body: JSON.stringify(payload),
          });
          if (res.status === 503) {
            setUsingLocalFallback(true);
          } else if (res.ok) {
            const data = (await res.json()) as { outline?: ProgramOutlineRecord };
            const saved = data.outline || payload;
            setOutlines((prev) => {
              const next = [saved, ...prev.filter((o) => o.id !== saved.id && o.id !== payload.id)];
              writeLocalOutlines(orgId, next);
              return next;
            });
            setActiveDraft(saved);
            setIsDirty(false);
            showToast(`Saved "${saved.title}"`);
            return saved;
          } else {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData?.message || 'Could not save program outline.');
          }
        }

        // Local-browser fallback (pre-migration or offline sandbox)
        setOutlines((prev) => {
          const next = [payload, ...prev.filter((o) => o.id !== payload.id)];
          writeLocalOutlines(orgId, next);
          return next;
        });
        setActiveDraft(payload);
        setIsDirty(false);
        showToast(`Saved "${payload.title}" locally in this browser`);
        return payload;
      } catch (err: any) {
        showToast(err?.message || 'Failed to save program outline.');
        return null;
      } finally {
        setIsSaving(false);
      }
    },
    [activeDraft, outlines, authHeaders, orgId, showToast, usingLocalFallback]
  );

  const handleDuplicateOutline = useCallback(
    async (source: ProgramOutlineRecord) => {
      const nowIso = new Date().toISOString();
      const copy: ProgramOutlineRecord = {
        ...source,
        id: makeUid('outline'),
        title: `${source.title} (Copy)`,
        status: 'draft',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setActiveDraft(copy);
      setIsDirty(true);
      setEditorTab('details');
      showToast(`Created editable copy of "${source.title}"`);
    },
    [showToast]
  );

  const handleDeleteOutline = useCallback(
    async (id: string) => {
      if (confirmDeleteId !== id) {
        setConfirmDeleteId(id);
        return;
      }
      setConfirmDeleteId(null);
      try {
        if (!usingLocalFallback) {
          await fetch(`/api/program-outlines/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: authHeaders,
          });
        }
        setOutlines((prev) => {
          const next = prev.filter((o) => o.id !== id);
          writeLocalOutlines(orgId, next);
          return next;
        });
        if (activeDraft?.id === id) {
          setActiveDraft(null);
          setIsDirty(false);
        }
        showToast('Program outline deleted.');
      } catch {
        showToast('Could not delete program outline.');
      }
    },
    [confirmDeleteId, usingLocalFallback, authHeaders, orgId, activeDraft?.id, showToast]
  );

  const captureQrDataUrl = useCallback((): string | null => {
    const canvas = qrExportRef.current?.querySelector('canvas');
    if (!canvas) return null;
    try {
      return canvas.toDataURL('image/png');
    } catch {
      return null;
    }
  }, []);

  const handleExport = useCallback(
    async (target: ProgramOutlineRecord, kind: 'pdf' | 'png' | 'jpg') => {
      setExportingKind(kind);
      try {
        const checkinQrDataUrl =
          target.displayOptions.showCheckinQr && target.serviceId && activeDraft?.id === target.id
            ? captureQrDataUrl()
            : null;
        const opts = {
          churchName,
          churchLogoUrl: transparentLogoUrl || logoCandidates[0] || null,
          checkinQrDataUrl,
          scale: kind === 'pdf' ? 2 : 2.5,
          imageType: kind === 'jpg' ? ('jpeg' as const) : ('png' as const),
        };
        const filename =
          kind === 'pdf'
            ? await exportProgramOutlineAsPdf(target, opts)
            : await exportProgramOutlineAsImage(target, opts);
        showToast(`Exported ${filename}`);
      } catch (err: any) {
        console.error('[ProgramOutline Export]', err);
        showToast(err?.message || `Unable to export ${kind.toUpperCase()} right now.`);
      } finally {
        setExportingKind(null);
      }
    },
    [activeDraft?.id, captureQrDataUrl, churchName, transparentLogoUrl, logoCandidates, showToast]
  );

  const handleAddItem = useCallback(
    (type: 'segment' | 'divider') => {
      updateDraft((prev) => {
        const newItem: ProgramOutlineItem =
          type === 'divider'
            ? { id: makeUid('div'), type: 'divider', time: '', title: 'New Section' }
            : {
                id: makeUid('seg'),
                type: 'segment',
                time: '',
                durationMinutes: 10,
                title: 'New Program Segment',
                lead: '',
                category: 'Word',
                notes: '',
              };
        const nextItems = [...prev.items, newItem];
        if (type === 'segment') {
          const recalc = recalculateScheduleTimes(prev.startTime, nextItems);
          return {
            ...prev,
            items: recalc.items,
            endTime: recalc.endTime || prev.endTime,
          };
        }
        return { ...prev, items: nextItems };
      });
    },
    [updateDraft]
  );

  const handleMoveItem = useCallback(
    (index: number, direction: -1 | 1) => {
      updateDraft((prev) => {
        const targetIndex = index + direction;
        if (targetIndex < 0 || targetIndex >= prev.items.length) return prev;
        const copy = [...prev.items];
        const [moved] = copy.splice(index, 1);
        copy.splice(targetIndex, 0, moved);
        return { ...prev, items: copy };
      });
    },
    [updateDraft]
  );

  const handleUpdateItem = useCallback(
    (itemId: string, patch: Partial<ProgramOutlineItem>) => {
      updateDraft((prev) => ({
        ...prev,
        items: prev.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item)),
      }));
    },
    [updateDraft]
  );

  const handleRemoveItem = useCallback(
    (itemId: string) => {
      updateDraft((prev) => ({
        ...prev,
        items: prev.items.filter((item) => item.id !== itemId),
      }));
    },
    [updateDraft]
  );

  const handleRecalculateTimes = useCallback(() => {
    updateDraft((prev) => {
      const recalc = recalculateScheduleTimes(prev.startTime, prev.items);
      return {
        ...prev,
        items: recalc.items,
        endTime: recalc.endTime || prev.endTime,
      };
    });
    showToast('Schedule times recalculated automatically.');
  }, [updateDraft, showToast]);

  const handleAddAnnouncement = useCallback(() => {
    updateDraft((prev) => ({
      ...prev,
      announcements: [
        ...prev.announcements,
        { id: makeUid('ann'), title: '', detail: '' },
      ],
    }));
  }, [updateDraft]);

  const handleUpdateAnnouncement = useCallback(
    (id: string, patch: Partial<ProgramOutlineAnnouncement>) => {
      updateDraft((prev) => ({
        ...prev,
        announcements: prev.announcements.map((a) => (a.id === id ? { ...a, ...patch } : a)),
      }));
    },
    [updateDraft]
  );

  const handleRemoveAnnouncement = useCallback(
    (id: string) => {
      updateDraft((prev) => ({
        ...prev,
        announcements: prev.announcements.filter((a) => a.id !== id),
      }));
    },
    [updateDraft]
  );

  const handleToggleDisplayOption = useCallback(
    (key: keyof ProgramOutlineDisplayOptions) => {
      updateDraft((prev) => ({
        ...prev,
        displayOptions: {
          ...DEFAULT_DISPLAY_OPTIONS,
          ...prev.displayOptions,
          [key]: !prev.displayOptions[key],
        },
      }));
    },
    [updateDraft]
  );

  const handleLinkService = useCallback(
    (serviceId: string) => {
      if (!serviceId) {
        updateDraft((prev) => ({ ...prev, serviceId: null }));
        return;
      }
      const svc = services.find((s) => s.id === serviceId);
      if (!svc) return;
      updateDraft((prev) => {
        const recalc = svc.startsAt
          ? recalculateScheduleTimes(svc.startsAt, prev.items)
          : { items: prev.items, endTime: prev.endTime || null };
        return {
          ...prev,
          serviceId: svc.id,
          title: prev.title || svc.name,
          date: svc.date || prev.date,
          startTime: svc.startsAt || prev.startTime,
          endTime: svc.endsAt || recalc.endTime || prev.endTime,
          items: recalc.items,
        };
      });
      showToast(`Linked to "${svc.name}"`);
    },
    [services, updateDraft, showToast]
  );

  // =========================================================================
  // STUDIO EDITOR VIEW
  // =========================================================================
  if (activeDraft) {
    const activeFormat = getProgramOutlineFormat(activeDraft.format);
    const activeTheme = getProgramOutlineTemplate(activeDraft.templateId);
    const totalMinutes = activeDraft.items.reduce(
      (sum, it) => sum + (it.type === 'divider' ? 0 : it.durationMinutes || 0),
      0
    );

    return (
      <section aria-label="Program Outline Studio" className="space-y-4">
        {/* Hidden QR Canvas strictly for crisp PDF / PNG embedding */}
        {activeQrUrl && (
          <div ref={qrExportRef} className="hidden" aria-hidden="true">
            <QRCodeCanvas value={activeQrUrl} size={256} level="H" includeMargin={false} />
          </div>
        )}

        {/* Top Studio Toolbar */}
        <header className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => {
                setActiveDraft(null);
                setIsDirty(false);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] px-3 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] hover:bg-[#F6F7FC] dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Library</span>
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <h1 className="text-sm sm:text-base font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                  {activeDraft.title || 'Untitled Program'}
                </h1>
                <span className="hidden sm:inline text-xs text-[#666A86] dark:text-[#A9ACC8] whitespace-nowrap shrink-0">
                  · {activeTheme.name} · {activeFormat.shortLabel}
                  {isDirty ? ' · Unsaved changes' : ' · Saved'}
                </span>
              </div>
              <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] truncate tabular-nums">
                {formatOutlineDateReadable(activeDraft.date) || 'No date set'}
                {totalMinutes > 0 ? ` · ${totalMinutes} min planned` : ''}
                {usingLocalFallback ? ' · Saved locally in this browser' : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handleSaveOutline()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] hover:bg-[#EFEDFF] dark:hover:bg-[#2A2A55] px-3.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              )}
              <span>{isSaving ? 'Saving...' : 'Save'}</span>
            </button>

            <button
              type="button"
              disabled={exportingKind !== null}
              onClick={() => handleExport(activeDraft, 'png')}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#14142E] hover:bg-[#F6F7FC] dark:hover:bg-[#2A2A55] px-3 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {exportingKind === 'png' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ImageIcon className="h-3.5 w-3.5 text-[#6D5CF2]" aria-hidden="true" />
              )}
              <span>Export PNG</span>
            </button>

            <button
              type="button"
              disabled={exportingKind !== null}
              onClick={() => handleExport(activeDraft, 'pdf')}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4BE0] px-4 text-xs font-bold text-white transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {exportingKind === 'pdf' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Export PDF</span>
            </button>
          </div>
        </header>

        {/* Mobile pane switcher */}
        <div className="flex lg:hidden items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55]">
          <button
            type="button"
            onClick={() => setMobilePane('edit')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              mobilePane === 'edit'
                ? 'bg-[#6D5CF2] text-white'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Edit Outline</span>
          </button>
          <button
            type="button"
            onClick={() => setMobilePane('preview')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              mobilePane === 'preview'
                ? 'bg-[#6D5CF2] text-white'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Live Preview</span>
          </button>
        </div>

        {/* Side-by-side Split Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Editor Column */}
          <div
            className={`lg:col-span-5 bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden ${
              mobilePane === 'preview' ? 'hidden lg:block' : 'block'
            }`}
          >
            {/* Segmented Editor Tabs */}
            <div className="flex items-center gap-1 p-2 border-b border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E]">
              {(
                [
                  { id: 'details', label: 'Details' },
                  { id: 'schedule', label: `Schedule (${activeDraft.items.length})` },
                  { id: 'design', label: 'Design' },
                ] as Array<{ id: EditorSectionTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setEditorTab(tab.id)}
                  className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    editorTab === tab.id
                      ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] shadow-xs'
                      : 'text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="p-4 space-y-4 max-h-[calc(100dvh-230px)] overflow-y-auto">
              {/* TAB 1: DETAILS */}
              {editorTab === 'details' && (
                <>
                  <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    <span>Program / Service Title *</span>
                    <input
                      type="text"
                      value={activeDraft.title}
                      onChange={(e) => updateDraft((p) => ({ ...p, title: e.target.value }))}
                      placeholder="Sunday Worship Service"
                      className="h-10 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-3 text-sm font-normal outline-none focus:border-[#6D5CF2]"
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      <span>Subtitle / Eyebrow</span>
                      <input
                        type="text"
                        value={activeDraft.subtitle || ''}
                        onChange={(e) => updateDraft((p) => ({ ...p, subtitle: e.target.value }))}
                        placeholder="Order of Service"
                        className="h-10 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-3 text-xs font-normal outline-none focus:border-[#6D5CF2]"
                      />
                    </label>

                    <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      <span>Status</span>
                      <select
                        value={activeDraft.status}
                        onChange={(e) =>
                          updateDraft((p) => ({
                            ...p,
                            status: e.target.value as 'draft' | 'ready' | 'archived',
                          }))
                        }
                        className="h-10 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-3 text-xs font-medium outline-none focus:border-[#6D5CF2]"
                      >
                        <option value="draft">Draft</option>
                        <option value="ready">Ready to Print / Share</option>
                        <option value="archived">Archived</option>
                      </select>
                    </label>
                  </div>

                  {services.filter((s) => !isPlaceholderServiceId(s.id)).length > 0 && (
                    <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      <span>Link to Scheduled Service (Optional · enables QR)</span>
                      <select
                        value={activeDraft.serviceId || ''}
                        onChange={(e) => handleLinkService(e.target.value)}
                        className="h-10 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-3 text-xs font-normal outline-none focus:border-[#6D5CF2]"
                      >
                        <option value="">Standalone program (no linked service)</option>
                        {services
                          .filter((s) => !isPlaceholderServiceId(s.id))
                          .map((svc) => (
                            <option key={svc.id} value={svc.id}>
                              {svc.name} {svc.date ? `(${svc.date})` : ''}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      <span>Date</span>
                      <input
                        type="date"
                        value={activeDraft.date}
                        onChange={(e) => updateDraft((p) => ({ ...p, date: e.target.value }))}
                        className="h-10 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-2.5 text-xs font-normal outline-none focus:border-[#6D5CF2]"
                      />
                    </label>

                    <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      <span>Start Time</span>
                      <input
                        type="time"
                        value={activeDraft.startTime}
                        onChange={(e) => updateDraft((p) => ({ ...p, startTime: e.target.value }))}
                        className="h-10 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-2.5 text-xs font-normal outline-none focus:border-[#6D5CF2]"
                      />
                    </label>

                    <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      <span>End Time</span>
                      <input
                        type="time"
                        value={activeDraft.endTime || ''}
                        onChange={(e) => updateDraft((p) => ({ ...p, endTime: e.target.value }))}
                        className="h-10 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-2.5 text-xs font-normal outline-none focus:border-[#6D5CF2]"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      <span>Venue / Campus</span>
                      <input
                        type="text"
                        value={activeDraft.venue || ''}
                        onChange={(e) => updateDraft((p) => ({ ...p, venue: e.target.value }))}
                        placeholder="Main Sanctuary"
                        className="h-10 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-3 text-xs font-normal outline-none focus:border-[#6D5CF2]"
                      />
                    </label>

                    <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      <span>Officiating Minister / Host</span>
                      <input
                        type="text"
                        list="program-lead-suggestions"
                        value={activeDraft.officiatingMinister || ''}
                        onChange={(e) =>
                          updateDraft((p) => ({ ...p, officiatingMinister: e.target.value }))
                        }
                        placeholder="Rev. Dr. Daniel Mensah"
                        className="h-10 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-3 text-xs font-normal outline-none focus:border-[#6D5CF2]"
                      />
                    </label>
                  </div>

                  <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    <span>Theme / Motto</span>
                    <input
                      type="text"
                      value={activeDraft.theme || ''}
                      onChange={(e) => updateDraft((p) => ({ ...p, theme: e.target.value }))}
                      placeholder="Rooted in Grace, Sent in Hope"
                      className="h-10 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-3 text-xs font-normal outline-none focus:border-[#6D5CF2]"
                    />
                  </label>

                  <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    <span>Key Scripture Verse</span>
                    <input
                      type="text"
                      value={activeDraft.scriptureVerse || ''}
                      onChange={(e) =>
                        updateDraft((p) => ({ ...p, scriptureVerse: e.target.value }))
                      }
                      placeholder="Colossians 2:6–7"
                      className="h-10 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-3 text-xs font-normal outline-none focus:border-[#6D5CF2]"
                    />
                  </label>

                  {/* Announcements */}
                  <div className="pt-3 border-t border-[#E9EBF5] dark:border-[#2D2D55] space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                        Announcements &amp; Highlights
                      </span>
                      <button
                        type="button"
                        onClick={handleAddAnnouncement}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add Announcement</span>
                      </button>
                    </div>

                    {activeDraft.announcements.map((ann) => (
                      <div
                        key={ann.id}
                        className="p-3 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] space-y-2"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={ann.title}
                            onChange={(e) =>
                              handleUpdateAnnouncement(ann.id, { title: e.target.value })
                            }
                            placeholder="Announcement title"
                            className="flex-1 h-8 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] px-2.5 text-xs outline-none focus:border-[#6D5CF2]"
                          />
                          <button
                            type="button"
                            onClick={() => handleRemoveAnnouncement(ann.id)}
                            aria-label="Remove announcement"
                            className="h-8 w-8 rounded-lg flex items-center justify-center text-[#666A86] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={ann.detail}
                          onChange={(e) =>
                            handleUpdateAnnouncement(ann.id, { detail: e.target.value })
                          }
                          placeholder="Event date, time, or details..."
                          className="w-full rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] px-2.5 py-1.5 text-xs outline-none focus:border-[#6D5CF2]"
                        />
                      </div>
                    ))}
                  </div>

                  <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    <span>Tithes &amp; Offerings Note</span>
                    <textarea
                      rows={2}
                      value={activeDraft.givingNote || ''}
                      onChange={(e) => updateDraft((p) => ({ ...p, givingNote: e.target.value }))}
                      placeholder="MoMo, bank reference, or Member Portal giving note"
                      className="rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-3 py-2 text-xs font-normal outline-none focus:border-[#6D5CF2]"
                    />
                  </label>

                  <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    <span>Closing Blessing / Benediction</span>
                    <textarea
                      rows={2}
                      value={activeDraft.footerBlessing || ''}
                      onChange={(e) =>
                        updateDraft((p) => ({ ...p, footerBlessing: e.target.value }))
                      }
                      className="rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-3 py-2 text-xs font-normal outline-none focus:border-[#6D5CF2]"
                    />
                  </label>

                  <label className="grid gap-1.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    <span>Footer Contact Line</span>
                    <input
                      type="text"
                      value={activeDraft.contactLine || ''}
                      onChange={(e) => updateDraft((p) => ({ ...p, contactLine: e.target.value }))}
                      placeholder="Address · Phone · Email"
                      className="h-10 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] px-3 text-xs font-normal outline-none focus:border-[#6D5CF2]"
                    />
                  </label>
                </>
              )}

              {/* TAB 2: SCHEDULE */}
              {editorTab === 'schedule' && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAddItem('segment')}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#6D5CF2] hover:bg-[#5B4BE0] px-3 text-xs font-semibold text-white cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add Item</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddItem('divider')}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] hover:bg-[#EFEDFF] px-2.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer"
                      >
                        <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Section Heading</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleRecalculateTimes}
                      title="Cascade item times automatically using each duration from the service start time"
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] px-2.5 text-xs font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:bg-[#EFEDFF] dark:hover:bg-[#2A2A55] cursor-pointer"
                    >
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Auto-Time</span>
                    </button>
                  </div>

                  <datalist id="program-lead-suggestions">
                    {memberLeadSuggestions.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>

                  {activeDraft.items.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[#666A86] dark:text-[#A9ACC8]">
                      No items in this program yet. Click &ldquo;Add Item&rdquo; above to begin.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {activeDraft.items.map((item, idx) => (
                        <div
                          key={item.id}
                          className={`rounded-xl border p-3 space-y-2.5 ${
                            item.type === 'divider'
                              ? 'bg-[#EFEDFF]/55 dark:bg-[#252449] border-[#CBC6F7] dark:border-[#3D3A75]'
                              : 'bg-[#F6F7FC] dark:bg-[#14142E] border-[#E9EBF5] dark:border-[#2D2D55]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                              {item.type === 'divider' ? 'Section Divider' : `Segment ${idx + 1}`}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveItem(idx, -1)}
                                aria-label="Move item up"
                                className="h-7 w-7 rounded-lg flex items-center justify-center text-[#666A86] hover:bg-white dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === activeDraft.items.length - 1}
                                onClick={() => handleMoveItem(idx, 1)}
                                aria-label="Move item down"
                                className="h-7 w-7 rounded-lg flex items-center justify-center text-[#666A86] hover:bg-white dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveItem(item.id)}
                                aria-label="Remove item"
                                className="h-7 w-7 rounded-lg flex items-center justify-center text-[#666A86] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          <input
                            type="text"
                            value={item.title}
                            onChange={(e) => handleUpdateItem(item.id, { title: e.target.value })}
                            placeholder={
                              item.type === 'divider' ? 'Section heading (e.g. The Word)' : 'Item title'
                            }
                            className="w-full h-9 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] px-2.5 text-xs font-semibold outline-none focus:border-[#6D5CF2]"
                          />

                          {item.type !== 'divider' && (
                            <>
                              <div className="grid grid-cols-3 gap-2">
                                <input
                                  type="text"
                                  value={item.time}
                                  onChange={(e) => handleUpdateItem(item.id, { time: e.target.value })}
                                  placeholder="9:00 AM"
                                  aria-label="Segment time"
                                  className="h-8 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] px-2 text-[11px] font-mono outline-none focus:border-[#6D5CF2]"
                                />
                                <input
                                  type="number"
                                  min={1}
                                  max={480}
                                  value={item.durationMinutes ?? ''}
                                  onChange={(e) =>
                                    handleUpdateItem(item.id, {
                                      durationMinutes: e.target.value
                                        ? Math.max(0, Number(e.target.value))
                                        : undefined,
                                    })
                                  }
                                  placeholder="Min"
                                  aria-label="Duration in minutes"
                                  className="h-8 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] px-2 text-[11px] tabular-nums outline-none focus:border-[#6D5CF2]"
                                />
                                <select
                                  value={item.category || ''}
                                  onChange={(e) =>
                                    handleUpdateItem(item.id, { category: e.target.value })
                                  }
                                  aria-label="Category"
                                  className="h-8 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] px-2 text-[11px] outline-none focus:border-[#6D5CF2]"
                                >
                                  <option value="">Category</option>
                                  {SEGMENT_CATEGORIES.map((cat) => (
                                    <option key={cat} value={cat}>
                                      {cat}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  list="program-lead-suggestions"
                                  value={item.lead || ''}
                                  onChange={(e) => handleUpdateItem(item.id, { lead: e.target.value })}
                                  placeholder="Lead / Minister / Team"
                                  className="h-8 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] px-2.5 text-[11px] outline-none focus:border-[#6D5CF2]"
                                />
                                <input
                                  type="text"
                                  value={item.scriptureOrSong || ''}
                                  onChange={(e) =>
                                    handleUpdateItem(item.id, { scriptureOrSong: e.target.value })
                                  }
                                  placeholder="Scripture or Hymn"
                                  className="h-8 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] px-2.5 text-[11px] outline-none focus:border-[#6D5CF2]"
                                />
                              </div>
                            </>
                          )}

                          <input
                            type="text"
                            value={item.notes || ''}
                            onChange={(e) => handleUpdateItem(item.id, { notes: e.target.value })}
                            placeholder={
                              item.type === 'divider'
                                ? 'Optional subtitle note'
                                : 'Optional note or cue'
                            }
                            className="w-full h-8 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] px-2.5 text-[11px] outline-none focus:border-[#6D5CF2]"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {/* TAB 3: DESIGN & EXPORT */}
              {editorTab === 'design' && (
                <div className="space-y-5">
                  <div>
                    <p className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-2.5">
                      Visual Theme
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {PROGRAM_OUTLINE_TEMPLATES.map((tpl) => {
                        const selected = activeDraft.templateId === tpl.id;
                        return (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() =>
                              updateDraft((p) => ({
                                ...p,
                                templateId: tpl.id as ProgramOutlineTemplateId,
                              }))
                            }
                            className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                              selected
                                ? 'border-[#6D5CF2] bg-[#EFEDFF]/60 dark:bg-[#2A2A55]'
                                : 'border-[#E9EBF5] dark:border-[#2D2D55] hover:border-[#6D5CF2]/50'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                                {tpl.name}
                              </span>
                              <div className="flex items-center gap-1 shrink-0" aria-hidden="true">
                                {tpl.swatchColors.map((hex, i) => (
                                  <span
                                    key={`${tpl.id}-swatch-${i}`}
                                    className="h-3.5 w-3.5 rounded-full border border-black/15"
                                    style={{ backgroundColor: hex }}
                                  />
                                ))}
                              </div>
                            </div>
                            <p className="mt-1 text-[11px] text-[#666A86] dark:text-[#A9ACC8] leading-snug">
                              {tpl.description}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-2">
                      Paper &amp; Export Size
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {PROGRAM_OUTLINE_FORMATS.map((fmt) => {
                        const selected = activeDraft.format === fmt.id;
                        return (
                          <button
                            key={fmt.id}
                            type="button"
                            onClick={() =>
                              updateDraft((p) => ({
                                ...p,
                                format: fmt.id as ProgramOutlineFormat,
                              }))
                            }
                            className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                              selected
                                ? 'border-[#6D5CF2] bg-[#EFEDFF]/60 dark:bg-[#2A2A55]'
                                : 'border-[#E9EBF5] dark:border-[#2D2D55] hover:border-[#6D5CF2]/50'
                            }`}
                          >
                            <span className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                              {fmt.label}
                            </span>
                            <span className="block text-[10.5px] font-mono text-[#666A86] dark:text-[#A9ACC8]">
                              {fmt.dimensionsLabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-2">
                      Typography Style
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'editorial_serif', label: 'Editorial Serif', sub: 'Fraunces + Sans' },
                          { id: 'modern_sans', label: 'Modern Sans', sub: 'Plus Jakarta Sans' },
                        ] as Array<{ id: ProgramOutlineFontStyle; label: string; sub: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateDraft((p) => ({ ...p, fontStyle: opt.id }))}
                          className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                            activeDraft.fontStyle === opt.id
                              ? 'border-[#6D5CF2] bg-[#EFEDFF]/60 dark:bg-[#2A2A55]'
                              : 'border-[#E9EBF5] dark:border-[#2D2D55]'
                          }`}
                        >
                          <span
                            className={`block text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA] ${
                              opt.id === 'editorial_serif' ? 'font-display' : 'font-sans'
                            }`}
                          >
                            {opt.label}
                          </span>
                          <span className="block text-[10.5px] text-[#666A86] dark:text-[#A9ACC8]">
                            {opt.sub}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-2">
                      Visible Sections
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(
                        [
                          ['showLogo', 'Church logo / emblem'],
                          ['showTimes', 'Segment start times'],
                          ['showDurations', 'Duration minutes'],
                          ['showLeads', 'Leader / team names'],
                          ['showScriptureOrSong', 'Scripture & hymn refs'],
                          ['showBorderFrame', 'Classic border frame'],
                          ['showAnnouncements', 'Announcements block'],
                          ['showGivingInfo', 'Tithes & giving note'],
                          ['showFooterContact', 'Contact line in footer'],
                          ['showCheckinQr', 'Service check-in QR'],
                        ] as Array<[keyof ProgramOutlineDisplayOptions, string]>
                      ).map(([key, label]) => {
                        const checked = Boolean(activeDraft.displayOptions[key]);
                        const qrUnavailable = key === 'showCheckinQr' && !activeQrUrl;
                        return (
                          <label
                            key={key}
                            className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer ${
                              qrUnavailable
                                ? 'border-[#E9EBF5] dark:border-[#2D2D55] opacity-60'
                                : checked
                                  ? 'border-[#6D5CF2]/50 bg-[#EFEDFF]/40 dark:bg-[#2A2A55]/60 text-[#1D1B3A] dark:text-[#F2F2FA]'
                                  : 'border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={qrUnavailable}
                              onChange={() => handleToggleDisplayOption(key)}
                              className="accent-[#6D5CF2]"
                            />
                            <span className="truncate">{label}</span>
                          </label>
                        );
                      })}
                    </div>
                    {!activeQrUrl && (
                      <p className="mt-1.5 text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                        Link this outline to a scheduled service in the Details tab to embed a scannable check-in QR code.
                      </p>
                    )}
                  </div>

                  {/* Quick Extra Export */}
                  <div className="pt-3 border-t border-[#E9EBF5] dark:border-[#2D2D55] flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={exportingKind !== null}
                      onClick={() => handleExport(activeDraft, 'pdf')}
                      className="flex-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download PDF</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingKind !== null}
                      onClick={() => handleExport(activeDraft, 'jpg')}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] px-3.5 text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] hover:bg-[#F6F7FC] cursor-pointer disabled:opacity-60"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>JPG</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Live Preview Column */}
          <div
            className={`lg:col-span-7 bg-[#ECEEF6] dark:bg-[#101028] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 sm:p-6 ${
              mobilePane === 'edit' ? 'hidden lg:block' : 'block'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4 text-xs text-[#666A86] dark:text-[#A9ACC8]">
              <span className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                Live Print Preview
              </span>
              <span>
                {activeTheme.name} · {activeFormat.label} · {activeFormat.dimensionsLabel}
              </span>
            </div>

            <ProgramOutlinePreview
              outline={activeDraft}
              churchName={churchName}
              churchLogoUrl={transparentLogoUrl || logoCandidates[0] || null}
              checkinQrValue={activeQrUrl}
            />
          </div>
        </div>
      </section>
    );
  }

  // =========================================================================
  // LIBRARY & STARTER TEMPLATES VIEW
  // =========================================================================
  return (
    <section aria-label="Programs and Service Outlines" className="space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-[#1D1B3A] dark:text-[#F2F2FA]">
            Programs &amp; Service Outlines
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-[#666A86] dark:text-[#A9ACC8] max-w-2xl">
            Design order-of-service bulletins, conference schedules, and ceremony programs ready to export as paginated PDFs or shareable images.
          </p>
          {usingLocalFallback && (
            <p className="mt-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
              Saved locally in this browser until the program outlines database table is initialized.
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => handleStartFromPreset('sunday_worship')}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4BE0] px-4 text-xs font-bold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New Program Outline</span>
        </button>
      </div>

      {/* Starter Templates Strip */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
            Start from a template
          </h2>
          <span className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
            {PROGRAM_STARTER_PRESETS.length} ready layouts
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {PROGRAM_STARTER_PRESETS.map((preset) => {
            const tpl = getProgramOutlineTemplate(preset.templateId);
            const fmt = getProgramOutlineFormat(preset.format);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleStartFromPreset(preset.id)}
                className="group text-left bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] hover:border-[#6D5CF2] p-4 transition-colors cursor-pointer flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA] group-hover:text-[#6D5CF2] dark:group-hover:text-[#9D90FF] transition-colors">
                      {preset.label}
                    </span>
                    <span className="flex items-center gap-1 shrink-0" aria-hidden="true">
                      {tpl.swatchColors.map((hex, i) => (
                        <span
                          key={`${preset.id}-dot-${i}`}
                          className="h-3 w-3 rounded-full border border-black/15"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-[#666A86] dark:text-[#A9ACC8] leading-relaxed">
                    {preset.tagline}
                  </p>
                </div>

                <div className="flex items-center gap-2 text-[11px] text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                  <span>{tpl.name}</span>
                  <span aria-hidden="true">·</span>
                  <span>{fmt.shortLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>{preset.items.filter((i) => i.type !== 'divider').length} segments</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Saved Outlines Library */}
      <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
            Saved Program Outlines ({filteredOutlines.length})
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:w-56 sm:flex-none">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#666A86]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title, date, venue..."
                className="w-full h-9 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] pl-8 pr-3 text-xs outline-none focus:border-[#6D5CF2]"
              />
            </div>

            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
              {(['all', 'ready', 'draft'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize cursor-pointer ${
                    statusFilter === status
                      ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] shadow-xs'
                      : 'text-[#666A86] dark:text-[#A9ACC8]'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-36 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] animate-pulse"
              />
            ))}
          </div>
        ) : filteredOutlines.length === 0 ? (
          <div className="py-12 px-4 text-center rounded-xl border border-dashed border-[#E9EBF5] dark:border-[#2D2D55]">
            <FileText className="h-8 w-8 mx-auto text-[#6D5CF2]/60 mb-2.5" aria-hidden="true" />
            <p className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
              {outlines.length === 0
                ? 'No program outlines yet'
                : 'No outlines match your filter'}
            </p>
            <p className="mt-1 text-xs text-[#666A86] dark:text-[#A9ACC8] max-w-md mx-auto">
              {outlines.length === 0
                ? 'Choose any template above to craft your first service order and export it as a print-ready PDF or shareable image.'
                : 'Try clearing the search query or switching the status filter.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredOutlines.map((outline) => {
              const tpl = getProgramOutlineTemplate(outline.templateId);
              const fmt = getProgramOutlineFormat(outline.format);
              const segmentCount = outline.items.filter((i) => i.type !== 'divider').length;
              return (
                <article
                  key={outline.id}
                  className="rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC]/60 dark:bg-[#14142E] overflow-hidden flex flex-col justify-between"
                >
                  <div className="h-1.5 w-full" style={{ backgroundColor: tpl.swatchColors[0] }} />
                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA] leading-snug">
                          {outline.title}
                        </h3>
                        <span className="text-[11px] font-semibold capitalize text-[#666A86] dark:text-[#A9ACC8] shrink-0">
                          {outline.status}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                        {formatOutlineDateReadable(outline.date) || 'Date TBD'}
                        {outline.startTime
                          ? ` · ${formatOutlineTimeRange(outline.startTime, outline.endTime)}`
                          : ''}
                      </p>
                      <p className="mt-1 text-[11px] text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                        {tpl.name} · {fmt.shortLabel} · {segmentCount} segments
                      </p>
                    </div>

                    <div className="pt-2.5 border-t border-[#E9EBF5] dark:border-[#2D2D55] flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveDraft(outline);
                          setIsDirty(false);
                          setEditorTab('details');
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#6D5CF2] hover:bg-[#5B4BE0] px-2.5 text-[11px] font-semibold text-white cursor-pointer"
                      >
                        <Edit3 className="h-3 w-3" aria-hidden="true" />
                        <span>Edit</span>
                      </button>

                      <button
                        type="button"
                        disabled={exportingKind !== null}
                        onClick={() => handleExport(outline, 'pdf')}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] px-2.5 text-[11px] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] hover:bg-[#EFEDFF] cursor-pointer disabled:opacity-50"
                      >
                        <FileDown className="h-3 w-3 text-[#6D5CF2]" aria-hidden="true" />
                        <span>PDF</span>
                      </button>

                      <button
                        type="button"
                        disabled={exportingKind !== null}
                        onClick={() => handleExport(outline, 'png')}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] px-2.5 text-[11px] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] hover:bg-[#EFEDFF] cursor-pointer disabled:opacity-50"
                      >
                        <ImageIcon className="h-3 w-3 text-[#6D5CF2]" aria-hidden="true" />
                        <span>PNG</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDuplicateOutline(outline)}
                        aria-label={`Duplicate ${outline.title}`}
                        title="Duplicate"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#666A86] hover:text-[#1D1B3A] dark:hover:text-white cursor-pointer"
                      >
                        <Copy className="h-3 w-3" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteOutline(outline.id)}
                        aria-label={
                          confirmDeleteId === outline.id
                            ? `Confirm delete ${outline.title}`
                            : `Delete ${outline.title}`
                        }
                        title={confirmDeleteId === outline.id ? 'Click again to delete' : 'Delete'}
                        className={`ml-auto inline-flex h-8 items-center justify-center rounded-lg px-2 text-[11px] font-semibold cursor-pointer ${
                          confirmDeleteId === outline.id
                            ? 'bg-rose-600 text-white'
                            : 'text-[#666A86] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                        }`}
                      >
                        {confirmDeleteId === outline.id ? (
                          <span>Confirm</span>
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
