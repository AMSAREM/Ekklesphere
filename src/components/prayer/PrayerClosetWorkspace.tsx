import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bell, Clock, Flame, Lock, Plus, Sparkles } from 'lucide-react';
import { useEkklesphere } from '../../context/EkklesphereContext';
import {
  DEFAULT_PRAYER_PREFERENCES,
  PRAYER_CATEGORIES,
  getTodayIsoLocal,
  type PrayerDevotional,
  type PrayerFocusMode,
  type PrayerItemAuthorView,
  type PrayerOverviewResponse,
  type PrayerPreferences,
  type PrayerVisibility,
  type PrayerWallItem,
} from '../../shared/prayer';
import { PrayerDevotionalTab } from './PrayerDevotionalTab';
import { PrayerMyClosetTab } from './PrayerMyClosetTab';
import { PrayerWallTab } from './PrayerWallTab';
import { PrayerFocusTimer } from './PrayerFocusTimer';

type ClosetSubTab = 'devotional' | 'closet' | 'wall' | 'timer';

interface PrayerClosetWorkspaceProps {
  onBackHome?: () => void;
}

export const PrayerClosetWorkspace: React.FC<PrayerClosetWorkspaceProps> = ({ onBackHome }) => {
  const { currentUser, showToast, setFocusShieldActive } = useEkklesphere();
  const [subTab, setSubTab] = useState<ClosetSubTab>('devotional');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIsoLocal());
  const [overview, setOverview] = useState<PrayerOverviewResponse | null>(null);
  const [devotional, setDevotional] = useState<PrayerDevotional | null>(null);
  const [myItems, setMyItems] = useState<PrayerItemAuthorView[]>([]);
  const [wallItems, setWallItems] = useState<PrayerWallItem[]>([]);
  const [wallTab, setWallTab] = useState<'prayers' | 'testimonies'>('prayers');
  const [wallCategory, setWallCategory] = useState<string>('all');
  const [loading, setLoading] = useState(false);

  const [isFocusFullscreen, setIsFocusFullscreen] = useState(false);
  const [linkedPrayer, setLinkedPrayer] = useState<PrayerItemAuthorView | null>(null);

  // Composer sheet state (privacy mandate: shareIdentity ALWAYS defaults to false)
  const [showComposer, setShowComposer] = useState(false);
  const [editingItem, setEditingItem] = useState<PrayerItemAuthorView | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftCategory, setDraftCategory] = useState<string>('Guidance');
  const [draftVisibility, setDraftVisibility] = useState<PrayerVisibility>('private');
  const [draftShareIdentity, setDraftShareIdentity] = useState(false);
  const [draftUrgent, setDraftUrgent] = useState(false);
  const [savingComposer, setSavingComposer] = useState(false);

  const [hasLoaded, setHasLoaded] = useState(false);

  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const selectedDateRef = useRef(selectedDate);
  selectedDateRef.current = selectedDate;
  const hasLoadedRef = useRef(false);

  const token = useMemo(
    () =>
      currentUser?.token ||
      (typeof window !== 'undefined' ? localStorage.getItem('ekklesphere_token') : null),
    [currentUser?.token]
  );

  const apiJson = useCallback(
    async <T,>(url: string, init?: RequestInit): Promise<T> => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const orgId = currentUser?.organization_id || currentUser?.tenant_id;
      if (orgId) headers['X-Organization-Id'] = orgId;
      const res = await fetch(url, {
        ...init,
        headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.message || payload?.error || `Request failed (${res.status})`);
      }
      return payload as T;
    },
    [currentUser?.organization_id, currentUser?.tenant_id, token]
  );

  const loadAll = useCallback(async () => {
    if (!token) return;
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    try {
      const [ov, mine, wall] = await Promise.all([
        apiJson<PrayerOverviewResponse>('/api/prayer/overview'),
        apiJson<{ items: PrayerItemAuthorView[] }>('/api/prayer/items/mine'),
        apiJson<{ items: PrayerWallItem[] }>(
          `/api/prayer/wall?tab=${wallTab}&category=${encodeURIComponent(wallCategory)}`
        ),
      ]);
      setOverview(ov);
      setDevotional((prev) =>
        selectedDateRef.current === ov.todayDate ? ov.devotional : prev || ov.devotional
      );
      setMyItems(mine.items || []);
      setWallItems(wall.items || []);
    } catch (err) {
      showToastRef.current(err instanceof Error ? err.message : 'Unable to load Prayer Closet.');
    } finally {
      hasLoadedRef.current = true;
      setHasLoaded(true);
      setLoading(false);
    }
  }, [apiJson, token, wallCategory, wallTab]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    setFocusShieldActive(isFocusFullscreen);
    return () => {
      setFocusShieldActive(false);
    };
  }, [isFocusFullscreen, setFocusShieldActive]);

  const handleSelectDate = async (dateIso: string) => {
    setSelectedDate(dateIso);
    try {
      const res = await apiJson<{ devotional: PrayerDevotional }>(
        `/api/prayer/devotionals?date=${encodeURIComponent(dateIso)}`
      );
      setDevotional(res.devotional);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load devotional.');
    }
  };

  const handleMarkDevotionalRead = async (dateIso: string) => {
    try {
      const res = await apiJson<{ devotionalDate: string; streakDays: number }>(
        `/api/prayer/devotionals/${encodeURIComponent(dateIso)}/read`,
        { method: 'POST' }
      );
      setDevotional((prev) => (prev ? { ...prev, isRead: true } : prev));
      setOverview((prev) => (prev ? { ...prev, streakDays: res.streakDays } : prev));
      showToast(`Devotional completed. ${res.streakDays}-day streak.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update devotional.');
    }
  };

  const handleUpdatePreferences = async (patch: Partial<PrayerPreferences>) => {
    try {
      const res = await apiJson<{ preferences: PrayerPreferences }>('/api/prayer/preferences', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setOverview((prev) => (prev ? { ...prev, preferences: res.preferences } : prev));
      showToast('Quiet-time preferences saved.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save preferences.');
    }
  };

  const openComposer = (opts?: {
    visibility?: PrayerVisibility;
    title?: string;
    body?: string;
    edit?: PrayerItemAuthorView;
  }) => {
    if (opts?.edit) {
      setEditingItem(opts.edit);
      setDraftTitle(opts.edit.title);
      setDraftBody(opts.edit.body);
      setDraftCategory(opts.edit.category);
      setDraftVisibility(opts.edit.visibility);
      setDraftShareIdentity(opts.edit.shareIdentity);
      setDraftUrgent(opts.edit.isUrgent);
    } else {
      setEditingItem(null);
      setDraftTitle(opts?.title || '');
      setDraftBody(opts?.body || '');
      setDraftCategory('Guidance');
      setDraftVisibility(opts?.visibility || 'private');
      // Always default OFF so member identity is never shared without explicit approval.
      setDraftShareIdentity(false);
      setDraftUrgent(false);
    }
    setShowComposer(true);
  };

  const handleSaveComposer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftTitle.trim() || !draftBody.trim()) return;
    setSavingComposer(true);
    try {
      const shareIdentity = draftVisibility !== 'private' && draftShareIdentity === true;
      if (editingItem) {
        await apiJson(`/api/prayer/items/${encodeURIComponent(editingItem.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: draftTitle.trim(),
            body: draftBody.trim(),
            category: draftCategory,
            visibility: draftVisibility,
            shareIdentity,
            isUrgent: draftUrgent,
          }),
        });
        showToast('Prayer updated.');
      } else {
        await apiJson('/api/prayer/items', {
          method: 'POST',
          body: JSON.stringify({
            title: draftTitle.trim(),
            body: draftBody.trim(),
            category: draftCategory,
            visibility: draftVisibility,
            shareIdentity,
            isUrgent: draftUrgent,
          }),
        });
        showToast(
          draftVisibility === 'private'
            ? 'Saved privately to your Prayer Closet.'
            : shareIdentity
            ? 'Prayer shared with your name.'
            : 'Prayer shared anonymously.'
        );
      }
      setShowComposer(false);
      setEditingItem(null);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save prayer.');
    } finally {
      setSavingComposer(false);
    }
  };

  const handleToggleShareIdentity = async (item: PrayerItemAuthorView) => {
    try {
      await apiJson(`/api/prayer/items/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ shareIdentity: false }),
      });
      showToast('Your name is now hidden on this request.');
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update privacy setting.');
    }
  };

  const handleMarkAnswered = async (
    itemId: string,
    payload: {
      testimonyText?: string | null;
      shareTestimony: boolean;
      shareTestimonyIdentity: boolean;
    }
  ) => {
    try {
      await apiJson(`/api/prayer/items/${encodeURIComponent(itemId)}/answer`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast('Praise report saved.');
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not mark prayer answered.');
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    try {
      await apiJson(`/api/prayer/items/${encodeURIComponent(itemId)}`, { method: 'DELETE' });
      showToast('Prayer removed from your closet.');
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete prayer.');
    }
  };

  const handleTogglePray = async (itemId: string) => {
    // Optimistic update with rollback on error
    const previous = wallItems;
    setWallItems((curr) =>
      curr.map((it) =>
        it.id === itemId
          ? {
              ...it,
              hasPrayed: !it.hasPrayed,
              supportCount: Math.max(0, it.supportCount + (it.hasPrayed ? -1 : 1)),
            }
          : it
      )
    );
    try {
      const res = await apiJson<{ itemId: string; hasPrayed: boolean; supportCount: number }>(
        `/api/prayer/items/${encodeURIComponent(itemId)}/pray`,
        { method: 'POST' }
      );
      setWallItems((curr) =>
        curr.map((it) =>
          it.id === itemId
            ? { ...it, hasPrayed: res.hasPrayed, supportCount: res.supportCount }
            : it
        )
      );
    } catch (err) {
      setWallItems(previous);
      showToast(err instanceof Error ? err.message : 'Could not update prayer support.');
    }
  };

  const handleCompleteSession = useCallback(
    async (payload: { durationMinutes: number; mode: PrayerFocusMode; prayerId: string | null }) => {
      try {
        const res = await apiJson<{
          streakDays: number;
          totalMinutesPrayed: number;
        }>('/api/prayer/sessions', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                streakDays: res.streakDays,
                totalMinutesPrayed: res.totalMinutesPrayed,
              }
            : prev
        );
        showToast(`Amen — ${payload.durationMinutes} min prayer session logged.`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to save session.');
      }
    },
    [apiJson, showToast]
  );

  const prefs = overview?.preferences || DEFAULT_PRAYER_PREFERENCES;
  const activePrayers = myItems.filter((i) => i.status === 'active');

  // Subtle in-app quiet-time reminder nudge
  const showReminderNudge = useMemo(() => {
    if (!prefs.reminderEnabled || !devotional || devotional.isRead) return false;
    const [hh, mm] = String(prefs.reminderTime || '06:00').split(':').map(Number);
    const now = new Date();
    const diffMin = Math.abs(now.getHours() * 60 + now.getMinutes() - ((hh || 0) * 60 + (mm || 0)));
    return diffMin <= 60;
  }, [devotional, prefs.reminderEnabled, prefs.reminderTime]);

  if (isFocusFullscreen) {
    return (
      <PrayerFocusTimer
        defaultMinutes={prefs.defaultTimerMinutes}
        defaultMode={prefs.preferredFocusMode}
        devotional={devotional}
        linkedPrayer={linkedPrayer}
        activePrayers={activePrayers}
        isFullscreen={true}
        onExitFullscreen={() => setIsFocusFullscreen(false)}
        onSelectLinkedPrayer={setLinkedPrayer}
        onCompleteSession={handleCompleteSession}
      />
    );
  }

  return (
    <div className="space-y-5 max-w-6xl mx-auto pb-8">
      {/* Sanctuary Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          {onBackHome && (
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#666A86] dark:text-[#A9ACC8] hover:text-[#6D5CF2] cursor-pointer mb-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Home
            </button>
          )}
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#1D1B3A] dark:text-[#F2F2FA]">
            Prayer Closet
          </h1>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
            <span className="inline-flex items-center gap-1 font-medium text-[#1D1B3A] dark:text-[#F2F2FA]">
              <Flame className="w-3.5 h-3.5 text-amber-500" />
              {overview?.streakDays ?? 0} day streak
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              {overview?.weeklyMinutesPrayed ?? 0} min this week
            </span>
            <span className="inline-flex items-center gap-1">
              <Lock className="w-3.5 h-3.5" />
              Anonymous by default
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openComposer({ visibility: 'private' })}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            New Prayer
          </button>
          <button
            type="button"
            onClick={() => setIsFocusFullscreen(true)}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4" />
            Enter Focus Mode
          </button>
        </div>
      </div>

      {showReminderNudge && (
        <div className="rounded-2xl bg-[#EFEDFF] dark:bg-[#2A2A55] border border-[#CBC6F7] dark:border-[#3B3B72] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#1D1B3A] dark:text-[#F2F2FA]">
          <span className="inline-flex items-center gap-2 font-medium">
            <Bell className="w-4 h-4 text-[#6D5CF2] dark:text-[#9D90FF]" />
            It’s around your daily quiet time ({prefs.reminderTime}). Take a peaceful moment with today’s reading.
          </span>
          <button
            type="button"
            onClick={() => setIsFocusFullscreen(true)}
            className="font-bold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer"
          >
            Start {prefs.defaultTimerMinutes}m Prayer
          </button>
        </div>
      )}

      {/* Segmented Sanctuary Navigation */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-[#E9EBF5] dark:border-[#2D2D55]">
        {([
          { id: 'devotional', label: 'Daily Devotional' },
          { id: 'closet', label: `My Closet (${myItems.length})` },
          { id: 'wall', label: 'Prayer Wall' },
          { id: 'timer', label: 'Focus Timer' },
        ] as const).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`min-h-[44px] px-4 text-xs sm:text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === t.id
                ? 'border-[#6D5CF2] text-[#6D5CF2] dark:text-[#9D90FF] font-semibold'
                : 'border-transparent text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-[#F2F2FA]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'devotional' && (
        <PrayerDevotionalTab
          devotional={devotional}
          selectedDate={selectedDate}
          streakDays={overview?.streakDays ?? 0}
          preferences={prefs}
          loading={loading && !hasLoaded}
          onSelectDate={(d) => void handleSelectDate(d)}
          onMarkRead={handleMarkDevotionalRead}
          onSavePromptToCloset={(title, body) =>
            openComposer({ title, body, visibility: 'private' })
          }
          onUpdatePreferences={handleUpdatePreferences}
          onStartFocusWithDevotional={() => setIsFocusFullscreen(true)}
        />
      )}

      {subTab === 'closet' && (
        <PrayerMyClosetTab
          items={myItems}
          loading={loading && !hasLoaded}
          onOpenNewPrayer={() => openComposer({ visibility: 'private' })}
          onEditItem={(item) => openComposer({ edit: item })}
          onToggleShareIdentity={handleToggleShareIdentity}
          onMarkAnswered={handleMarkAnswered}
          onDeleteItem={handleDeleteItem}
          onPrayWithItem={(item) => {
            setLinkedPrayer(item);
            setIsFocusFullscreen(true);
          }}
        />
      )}

      {subTab === 'wall' && (
        <PrayerWallTab
          items={wallItems}
          wallTab={wallTab}
          selectedCategory={wallCategory}
          loading={loading && !hasLoaded}
          onChangeTab={setWallTab}
          onChangeCategory={setWallCategory}
          onTogglePray={handleTogglePray}
          onShareRequest={() => openComposer({ visibility: 'church_wall' })}
        />
      )}

      {subTab === 'timer' && (
        <PrayerFocusTimer
          defaultMinutes={prefs.defaultTimerMinutes}
          defaultMode={prefs.preferredFocusMode}
          devotional={devotional}
          linkedPrayer={linkedPrayer}
          activePrayers={activePrayers}
          isFullscreen={false}
          onEnterFullscreen={() => setIsFocusFullscreen(true)}
          onSelectLinkedPrayer={setLinkedPrayer}
          onCompleteSession={handleCompleteSession}
        />
      )}

      {/* Privacy-First Prayer Composer (Bottom Sheet on Mobile / Modal on Desktop) */}
      {showComposer && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <form
            onSubmit={handleSaveComposer}
            className="w-full sm:max-w-lg bg-white dark:bg-[#1D1D3D] rounded-t-3xl sm:rounded-3xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="w-10 h-1.5 bg-[#E9EBF5] dark:bg-[#2D2D55] rounded-full mx-auto sm:hidden" />
            <div>
              <h3 className="text-base font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                {editingItem ? 'Edit Prayer' : 'New Prayer Entry'}
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
                Choose who may see this prayer. Names are never shared unless you turn on approval below.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Title
              </label>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="Peace and wisdom for my family"
                className="w-full min-h-[44px] px-3 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Prayer Notes
              </label>
              <textarea
                rows={4}
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
                placeholder="Write freely before God..."
                className="w-full px-3 py-2.5 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Category
                </label>
                <select
                  value={draftCategory}
                  onChange={(e) => setDraftCategory(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  {PRAYER_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Visibility
                </label>
                <select
                  value={draftVisibility}
                  onChange={(e) => {
                    const next = e.target.value as PrayerVisibility;
                    setDraftVisibility(next);
                    if (next === 'private') setDraftShareIdentity(false);
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  <option value="private">Private — only me</option>
                  <option value="pastors_only">Pastors Only</option>
                  <option value="church_wall">Church Prayer Wall</option>
                </select>
              </div>
            </div>

            {draftVisibility !== 'private' && (
              <div className="rounded-2xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] p-3.5 space-y-2.5">
                <label className="flex items-start gap-2.5 text-xs text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftShareIdentity}
                    onChange={(e) => setDraftShareIdentity(e.target.checked)}
                    className="mt-0.5 accent-[#6D5CF2]"
                  />
                  <span>
                    <strong className="font-semibold">Include my name with this request</strong>
                    <span className="block text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
                      Unless you turn this on, your name and contact details stay completely hidden — even from pastors.
                    </span>
                  </span>
                </label>

                <label className="flex items-center gap-2.5 text-xs text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftUrgent}
                    onChange={(e) => setDraftUrgent(e.target.checked)}
                    className="accent-[#6D5CF2]"
                  />
                  <span>Mark as urgent prayer need</span>
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowComposer(false)}
                className="min-h-[44px] px-4 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingComposer}
                className="min-h-[44px] px-5 rounded-xl bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingComposer ? 'Saving...' : editingItem ? 'Save Changes' : 'Save Prayer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
