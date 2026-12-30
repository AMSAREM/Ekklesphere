import React, { useMemo, useState } from 'react';
import { Bell, BookOpen, CheckCircle2, Plus } from 'lucide-react';
import {
  getTodayIsoLocal,
  type PrayerDevotional,
  type PrayerFocusMode,
  type PrayerPreferences,
} from '../../shared/prayer';

interface PrayerDevotionalTabProps {
  devotional: PrayerDevotional | null;
  selectedDate: string;
  streakDays: number;
  preferences: PrayerPreferences;
  loading: boolean;
  onSelectDate: (dateIso: string) => void;
  onMarkRead: (dateIso: string) => Promise<void>;
  onSavePromptToCloset: (title: string, body: string) => void;
  onUpdatePreferences: (patch: Partial<PrayerPreferences>) => Promise<void>;
  onStartFocusWithDevotional: () => void;
}

export const PrayerDevotionalTab: React.FC<PrayerDevotionalTabProps> = ({
  devotional,
  selectedDate,
  streakDays,
  preferences,
  loading,
  onSelectDate,
  onMarkRead,
  onSavePromptToCloset,
  onUpdatePreferences,
  onStartFocusWithDevotional,
}) => {
  const [marking, setMarking] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [reminderEnabled, setReminderEnabled] = useState(preferences.reminderEnabled);
  const [reminderTime, setReminderTime] = useState(preferences.reminderTime);
  const [timerGoal, setTimerGoal] = useState(preferences.defaultTimerMinutes);
  const [focusMode, setFocusMode] = useState<PrayerFocusMode>(preferences.preferredFocusMode);

  // Horizontal 7-day strip ending today
  const recentDays = useMemo(() => {
    const out: Array<{ iso: string; dayShort: string; dateNum: string; isToday: boolean }> = [];
    const todayIso = getTodayIsoLocal();
    const base = new Date(`${todayIso}T00:00:00`);
    for (let i = 6; i >= 0; i -= 1) {
      const dt = new Date(base);
      dt.setDate(base.getDate() - i);
      const iso = getTodayIsoLocal(dt);
      out.push({
        iso,
        dayShort: dt.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 1),
        dateNum: String(dt.getDate()),
        isToday: iso === todayIso,
      });
    }
    return out;
  }, []);

  const handleMarkRead = async () => {
    if (!devotional) return;
    setMarking(true);
    try {
      await onMarkRead(devotional.devotionalDate);
    } finally {
      setMarking(false);
    }
  };

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPrefs(true);
    try {
      await onUpdatePreferences({
        reminderEnabled,
        reminderTime,
        defaultTimerMinutes: timerGoal,
        preferredFocusMode: focusMode,
      });
    } finally {
      setSavingPrefs(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Left: Daily Devotional Card */}
      <div className="lg:col-span-8 space-y-4">
        {/* Horizontal date scroller */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {recentDays.map((d) => {
            const active = d.iso === selectedDate;
            return (
              <button
                key={d.iso}
                type="button"
                onClick={() => onSelectDate(d.iso)}
                className={`min-w-[48px] min-h-[56px] px-2.5 py-2 rounded-2xl flex flex-col items-center justify-center border transition-colors cursor-pointer shrink-0 ${
                  active
                    ? 'bg-[#6D5CF2] border-[#6D5CF2] text-white'
                    : 'bg-white dark:bg-[#1D1D3D] border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]'
                }`}
              >
                <span className={`text-[10px] font-medium ${active ? 'text-white/80' : 'text-[#666A86] dark:text-[#A9ACC8]'}`}>
                  {d.dayShort}
                </span>
                <span className="text-sm font-bold tabular-nums mt-0.5">{d.dateNum}</span>
              </button>
            );
          })}
        </div>

        <div className="bg-white dark:bg-[#1D1D3D] rounded-3xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 sm:p-7 space-y-5">
          {loading && !devotional ? (
            <div className="space-y-3 opacity-70" aria-busy="true" aria-label="Loading devotional">
              <div className="h-4 w-32 rounded bg-[#E9EBF5] dark:bg-[#2D2D55]" />
              <div className="h-7 w-2/3 rounded bg-[#E9EBF5] dark:bg-[#2D2D55]" />
              <div className="h-20 w-full rounded-xl bg-[#F6F7FC] dark:bg-[#14142E]" />
            </div>
          ) : devotional ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-[#666A86] dark:text-[#A9ACC8]">
                  <BookOpen className="w-4 h-4 text-[#6D5CF2] dark:text-[#9D90FF]" />
                  <span>{devotional.devotionalDate}</span>
                  <span>·</span>
                  <span>
                    {devotional.isChurchAuthored
                      ? `From ${devotional.publishedByName || 'Pastoral Team'}`
                      : 'Daily Scripture Prompt'}
                  </span>
                </div>
                {devotional.isRead && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-4 h-4" />
                    Read
                  </span>
                )}
              </div>

              <h2 className="text-xl sm:text-2xl font-bold text-[#1D1B3A] dark:text-[#F2F2FA] leading-snug">
                {devotional.title}
              </h2>

              <blockquote className="rounded-2xl bg-[#EFEDFF] dark:bg-[#2A2A55] p-4 sm:p-5 space-y-1.5">
                <p className="text-sm sm:text-base italic leading-relaxed text-[#1D1B3A] dark:text-[#F2F2FA]">
                  “{devotional.scriptureText}”
                </p>
                <footer className="text-xs font-semibold text-[#6D5CF2] dark:text-[#9D90FF]">
                  {devotional.scriptureRef}
                </footer>
              </blockquote>

              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
                  Reflection
                </h3>
                <p className="text-sm leading-relaxed text-[#1D1B3A] dark:text-[#F2F2FA]">
                  {devotional.reflection}
                </p>
              </div>

              <div className="rounded-2xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] p-4 space-y-1.5">
                <h3 className="text-xs font-semibold text-[#6D5CF2] dark:text-[#9D90FF]">
                  Prayer Prompt
                </h3>
                <p className="text-sm leading-relaxed text-[#1D1B3A] dark:text-[#F2F2FA]">
                  {devotional.prayerPrompt}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => void handleMarkRead()}
                  disabled={marking || devotional.isRead}
                  className="min-h-[44px] px-5 rounded-xl bg-[#6D5CF2] text-white text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  {devotional.isRead
                    ? `Completed · ${streakDays} day streak`
                    : marking
                    ? 'Saving...'
                    : 'Mark as Read'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSavePromptToCloset(
                      devotional.title,
                      `${devotional.prayerPrompt}\n\n(${devotional.scriptureRef})`
                    )
                  }
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Save to My Closet
                </button>
                <button
                  type="button"
                  onClick={onStartFocusWithDevotional}
                  className="min-h-[44px] px-4 rounded-xl text-xs font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:bg-[#EFEDFF] dark:hover:bg-[#2A2A55] cursor-pointer whitespace-nowrap"
                >
                  Pray with Timer
                </button>
              </div>
            </>
          ) : (
            <p className="text-sm text-[#666A86] dark:text-[#A9ACC8]">
              Select a date above to read your daily scripture reflection.
            </p>
          )}
        </div>
      </div>

      {/* Right: Quiet-Time Reminders & Preferences */}
      <form
        onSubmit={handleSavePrefs}
        className="lg:col-span-4 bg-white dark:bg-[#1D1D3D] rounded-3xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-4"
      >
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-[#6D5CF2] dark:text-[#9D90FF]" />
          <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
            Daily Quiet-Time Reminder
          </h3>
        </div>
        <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] leading-relaxed">
          Set your preferred daily prayer hour and session length for gentle in-app reminders inside the Prayer Closet.
        </p>

        <label className="flex items-center justify-between gap-3 py-2 cursor-pointer min-h-[44px]">
          <span className="text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
            Enable daily reminder
          </span>
          <input
            type="checkbox"
            checked={reminderEnabled}
            onChange={(e) => setReminderEnabled(e.target.checked)}
            className="w-4 h-4 accent-[#6D5CF2]"
          />
        </label>

        <div>
          <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
            Reminder Time
          </label>
          <input
            type="time"
            value={reminderTime}
            onChange={(e) => setReminderTime(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
            Default Focus Timer (minutes)
          </label>
          <div className="grid grid-cols-4 gap-1.5">
            {[5, 10, 15, 30].map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() => setTimerGoal(mins)}
                className={`min-h-[40px] rounded-xl text-xs font-semibold border cursor-pointer tabular-nums ${
                  timerGoal === mins
                    ? 'bg-[#6D5CF2] border-[#6D5CF2] text-white'
                    : 'bg-[#F6F7FC] dark:bg-[#14142E] border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]'
                }`}
              >
                {mins}m
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
            Focus Guide Style
          </label>
          <select
            value={focusMode}
            onChange={(e) => setFocusMode(e.target.value as PrayerFocusMode)}
            className="w-full min-h-[44px] px-3 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
          >
            <option value="acts">ACTS Guided Prompts</option>
            <option value="scripture">Daily Scripture Focus</option>
            <option value="quiet">Quiet Uninterrupted Timer</option>
          </select>
        </div>

        <button
          type="submit"
          disabled={savingPrefs}
          className="w-full min-h-[44px] rounded-xl bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#F2F2FA] text-xs font-bold cursor-pointer disabled:opacity-60"
        >
          {savingPrefs ? 'Saving...' : 'Save Preferences'}
        </button>
      </form>
    </div>
  );
};
