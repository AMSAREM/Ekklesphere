import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BellOff, CheckCircle2, ChevronRight, Pause, Play, RotateCcw, Sun, X } from 'lucide-react';
import {
  ACTS_PRAYER_STAGES,
  type PrayerDevotional,
  type PrayerFocusMode,
  type PrayerItemAuthorView,
} from '../../shared/prayer';

interface PrayerFocusTimerProps {
  defaultMinutes: number;
  defaultMode: PrayerFocusMode;
  devotional: PrayerDevotional | null;
  linkedPrayer: PrayerItemAuthorView | null;
  activePrayers: PrayerItemAuthorView[];
  isFullscreen: boolean;
  onExitFullscreen?: () => void;
  onEnterFullscreen?: () => void;
  onSelectLinkedPrayer: (item: PrayerItemAuthorView | null) => void;
  onCompleteSession: (payload: {
    durationMinutes: number;
    mode: PrayerFocusMode;
    prayerId: string | null;
  }) => Promise<void>;
}

export const PrayerFocusTimer: React.FC<PrayerFocusTimerProps> = ({
  defaultMinutes,
  defaultMode,
  devotional,
  linkedPrayer,
  activePrayers,
  isFullscreen,
  onExitFullscreen,
  onEnterFullscreen,
  onSelectLinkedPrayer,
  onCompleteSession,
}) => {
  const [durationMinutes, setDurationMinutes] = useState(defaultMinutes || 10);
  const [mode, setMode] = useState<PrayerFocusMode>(defaultMode || 'acts');
  const [remainingSeconds, setRemainingSeconds] = useState((defaultMinutes || 10) * 60);
  const [isRunning, setIsRunning] = useState(false);
  const [stageOverride, setStageOverride] = useState<number | null>(null);
  const [savingSession, setSavingSession] = useState(false);
  const [showDndTip, setShowDndTip] = useState(true);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const endTimeRef = useRef<number | null>(null);
  const completedRef = useRef(false);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const onExitFullscreenRef = useRef(onExitFullscreen);
  onExitFullscreenRef.current = onExitFullscreen;

  // Fullscreen & Screen Wake Lock while Focus Mode is active
  useEffect(() => {
    if (!isFullscreen) return;

    let cancelled = false;
    let didEnterFullscreen = false;
    const rootEl = document.documentElement;
    if (rootEl.requestFullscreen && !document.fullscreenElement) {
      rootEl
        .requestFullscreen()
        .then(() => {
          didEnterFullscreen = true;
        })
        .catch(() => {
          // Gracefully fall back to the dark in-app overlay if blocked by browser/iframe.
        });
    } else if (document.fullscreenElement) {
      didEnterFullscreen = true;
    }

    const requestWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (!nav.wakeLock || cancelled) return;
        const sentinel = await nav.wakeLock.request('screen');
        if (cancelled) {
          await sentinel.release().catch(() => {});
          return;
        }
        wakeLockRef.current = sentinel;
        setWakeLockActive(true);
      } catch {
        setWakeLockActive(false);
      }
    };

    void requestWakeLock();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !cancelled) {
        void requestWakeLock();
      }
    };

    const handleFullscreenChange = () => {
      if (didEnterFullscreen && !document.fullscreenElement && onExitFullscreenRef.current && !cancelled) {
        onExitFullscreenRef.current();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('fullscreenchange', handleFullscreenChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
      setWakeLockActive(false);
      if (document.fullscreenElement && document.exitFullscreen) {
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, [isFullscreen]);

  const totalSeconds = Math.max(60, durationMinutes * 60);
  const elapsedSeconds = Math.max(0, totalSeconds - remainingSeconds);
  const progress = Math.min(1, elapsedSeconds / totalSeconds);

  const autoStageIdx = useMemo(() => {
    const idx = ACTS_PRAYER_STAGES.findIndex(
      (s) => progress >= s.fractionStart && progress < s.fractionEnd
    );
    return idx >= 0 ? idx : ACTS_PRAYER_STAGES.length - 1;
  }, [progress]);

  const currentStage = ACTS_PRAYER_STAGES[stageOverride ?? autoStageIdx] || ACTS_PRAYER_STAGES[0];

  useEffect(() => {
    if (!isRunning) return;
    if (!endTimeRef.current) {
      endTimeRef.current = Date.now() + remainingSeconds * 1000;
    }
    const timer = window.setInterval(() => {
      const target = endTimeRef.current;
      if (!target) return;
      const left = Math.max(0, Math.round((target - Date.now()) / 1000));
      setRemainingSeconds(left);
      if (left <= 0 && !completedRef.current) {
        completedRef.current = true;
        setIsRunning(false);
        endTimeRef.current = null;
        void onCompleteSession({
          durationMinutes,
          mode,
          prayerId: linkedPrayer?.id || null,
        });
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [durationMinutes, isRunning, linkedPrayer?.id, mode, onCompleteSession, remainingSeconds]);

  const handleToggleRun = () => {
    if (isRunning) {
      endTimeRef.current = null;
      setIsRunning(false);
    } else {
      completedRef.current = false;
      endTimeRef.current = Date.now() + remainingSeconds * 1000;
      setIsRunning(true);
    }
  };

  const handleReset = () => {
    endTimeRef.current = null;
    completedRef.current = false;
    setIsRunning(false);
    setStageOverride(null);
    setRemainingSeconds(durationMinutes * 60);
  };

  const handlePickDuration = (mins: number) => {
    endTimeRef.current = null;
    completedRef.current = false;
    setIsRunning(false);
    setDurationMinutes(mins);
    setRemainingSeconds(mins * 60);
  };

  const handleFinishNow = async () => {
    const minutesLogged = Math.max(1, Math.round(elapsedSeconds / 60) || 1);
    endTimeRef.current = null;
    completedRef.current = true;
    setIsRunning(false);
    setSavingSession(true);
    try {
      await onCompleteSession({
        durationMinutes: minutesLogged,
        mode,
        prayerId: linkedPrayer?.id || null,
      });
      setRemainingSeconds(durationMinutes * 60);
      setStageOverride(null);
      if (isFullscreen && onExitFullscreen) onExitFullscreen();
    } finally {
      setSavingSession(false);
    }
  };

  const mm = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
  const ss = String(remainingSeconds % 60).padStart(2, '0');

  const radius = 98;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  const shellClass = isFullscreen
    ? 'fixed inset-0 z-[70] bg-[#0D0D22] text-[#F2F2FA] flex flex-col items-center justify-between p-6 overflow-y-auto'
    : 'bg-white dark:bg-[#1D1D3D] rounded-3xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 sm:p-8 flex flex-col items-center gap-6';

  return (
    <div className={shellClass} role={isFullscreen ? 'dialog' : undefined} aria-modal={isFullscreen || undefined}>
      {/* Top Bar */}
      <div className="w-full max-w-2xl flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-black/5 dark:bg-white/10">
          {([
            { id: 'acts', label: 'ACTS' },
            { id: 'scripture', label: 'Scripture' },
            { id: 'quiet', label: 'Quiet' },
          ] as const).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                mode === m.id
                  ? 'bg-[#6D5CF2] text-white'
                  : isFullscreen
                  ? 'text-white/70 hover:text-white'
                  : 'text-[#666A86] dark:text-[#A9ACC8]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {isFullscreen && onExitFullscreen ? (
          <button
            type="button"
            onClick={onExitFullscreen}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-xl text-xs font-semibold text-white/80 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
            Exit Focus
          </button>
        ) : onEnterFullscreen ? (
          <button
            type="button"
            onClick={onEnterFullscreen}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#F2F2FA] text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            Full Focus Mode
          </button>
        ) : null}
      </div>

      {/* Gentle Do Not Disturb & Screen-Awake Reminder */}
      {isFullscreen && showDndTip && (
        <div className="w-full max-w-md rounded-2xl bg-white/8 border border-white/15 px-4 py-3 flex items-start justify-between gap-3 text-left">
          <div className="flex items-start gap-2.5 min-w-0">
            <BellOff className="w-4 h-4 text-[#9D90FF] shrink-0 mt-0.5" />
            <div className="text-xs leading-relaxed text-white/85">
              <p className="font-semibold text-white">In-app alerts are silenced</p>
              <p className="text-white/70 mt-0.5">
                To block calls and other apps, swipe down and turn on Do Not Disturb on your device.
              </p>
              {wakeLockActive && (
                <p className="inline-flex items-center gap-1 text-[11px] text-emerald-300 mt-1">
                  <Sun className="w-3 h-3" />
                  Screen will stay awake during prayer
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowDndTip(false)}
            className="min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold text-white/80 hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
          >
            Got it
          </button>
        </div>
      )}

      {/* Breathing SVG Ring + Countdown */}
      <div className="flex flex-col items-center gap-5 my-auto max-w-lg text-center">
        <div className="relative w-[228px] h-[228px] flex items-center justify-center">
          <div
            className={`absolute inset-4 rounded-full bg-[#6D5CF2]/15 dark:bg-[#8C7DFF]/20 transition-transform duration-1000 ${
              isRunning ? 'scale-105 animate-pulse' : 'scale-100'
            }`}
          />
          <svg className="w-full h-full -rotate-90" viewBox="0 0 220 220">
            <circle
              cx="110"
              cy="110"
              r={radius}
              fill="none"
              stroke={isFullscreen ? 'rgba(255,255,255,0.14)' : 'rgba(109,92,242,0.15)'}
              strokeWidth="10"
            />
            <circle
              cx="110"
              cy="110"
              r={radius}
              fill="none"
              stroke={isFullscreen ? '#8C7DFF' : '#6D5CF2'}
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{ transition: 'stroke-dashoffset 0.5s linear' }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-5xl font-bold tabular-nums tracking-tight">
              {mm}:{ss}
            </span>
            <span
              className={`text-xs font-medium mt-1 ${
                isFullscreen ? 'text-white/70' : 'text-[#666A86] dark:text-[#A9ACC8]'
              }`}
            >
              {isRunning ? 'In prayer...' : 'Ready when you are'}
            </span>
          </div>
        </div>

        {/* Dynamic Prompt */}
        {mode === 'acts' && (
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-widest text-[#6D5CF2] dark:text-[#9D90FF]">
              {currentStage.label}
            </div>
            <p
              className={`text-sm sm:text-base leading-relaxed ${
                isFullscreen ? 'text-white/90' : 'text-[#1D1B3A] dark:text-[#F2F2FA]'
              }`}
            >
              {currentStage.prompt}
            </p>
            <button
              type="button"
              onClick={() =>
                setStageOverride((prev) => ((prev ?? autoStageIdx) + 1) % ACTS_PRAYER_STAGES.length)
              }
              className={`inline-flex items-center gap-1 text-xs font-semibold cursor-pointer ${
                isFullscreen ? 'text-white/70 hover:text-white' : 'text-[#6D5CF2] dark:text-[#9D90FF]'
              }`}
            >
              Next Prompt
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {mode === 'scripture' && devotional && (
          <div className="space-y-1.5">
            <p className={`text-sm sm:text-base italic leading-relaxed ${isFullscreen ? 'text-white/90' : 'text-[#1D1B3A] dark:text-[#F2F2FA]'}`}>
              “{devotional.scriptureText}”
            </p>
            <div className="text-xs font-semibold text-[#6D5CF2] dark:text-[#9D90FF]">
              {devotional.scriptureRef}
            </div>
          </div>
        )}

        {mode === 'quiet' && (
          <p className={`text-sm ${isFullscreen ? 'text-white/75' : 'text-[#666A86] dark:text-[#A9ACC8]'}`}>
            Sit quietly before the Lord. Let your mind rest in His presence.
          </p>
        )}

        {/* Linked personal prayer */}
        {linkedPrayer ? (
          <div
            className={`w-full rounded-2xl p-3.5 text-left border ${
              isFullscreen
                ? 'bg-white/5 border-white/15'
                : 'bg-[#F6F7FC] dark:bg-[#14142E] border-[#E9EBF5] dark:border-[#2D2D55]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF]">
              <span>Praying for</span>
              <button
                type="button"
                onClick={() => onSelectLinkedPrayer(null)}
                className="hover:underline cursor-pointer"
              >
                Clear
              </button>
            </div>
            <div className="text-xs font-bold mt-0.5">{linkedPrayer.title}</div>
          </div>
        ) : activePrayers.length > 0 ? (
          <select
            value=""
            onChange={(e) => {
              const found = activePrayers.find((p) => p.id === e.target.value) || null;
              onSelectLinkedPrayer(found);
            }}
            className={`min-h-[40px] px-3 rounded-xl text-xs border ${
              isFullscreen
                ? 'bg-white/10 border-white/20 text-white'
                : 'bg-[#F6F7FC] dark:bg-[#14142E] border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]'
            }`}
          >
            <option value="">Attach an active prayer from My Closet (optional)</option>
            {activePrayers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {/* Bottom Controls in Thumb Zone */}
      <div className="w-full max-w-md space-y-3">
        <div className="grid grid-cols-4 gap-2">
          {[5, 10, 15, 30].map((mins) => (
            <button
              key={mins}
              type="button"
              onClick={() => handlePickDuration(mins)}
              className={`min-h-[40px] rounded-xl text-xs font-semibold border cursor-pointer tabular-nums ${
                durationMinutes === mins
                  ? 'bg-[#6D5CF2] border-[#6D5CF2] text-white'
                  : isFullscreen
                  ? 'bg-white/5 border-white/15 text-white/80'
                  : 'bg-[#F6F7FC] dark:bg-[#14142E] border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]'
              }`}
            >
              {mins}m
            </button>
          ))}
        </div>

        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={handleReset}
            aria-label="Reset timer"
            className={`min-h-[48px] min-w-[48px] rounded-2xl flex items-center justify-center border cursor-pointer ${
              isFullscreen
                ? 'border-white/20 text-white/80 hover:bg-white/10'
                : 'border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            <RotateCcw className="w-4.5 h-4.5" />
          </button>

          <button
            type="button"
            onClick={handleToggleRun}
            className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#6D5CF2] text-white text-sm font-bold cursor-pointer"
          >
            {isRunning ? <Pause className="w-4.5 h-4.5" /> : <Play className="w-4.5 h-4.5" />}
            {isRunning ? 'Pause' : remainingSeconds < totalSeconds ? 'Resume' : 'Begin Prayer'}
          </button>

          <button
            type="button"
            disabled={savingSession}
            onClick={() => void handleFinishNow()}
            aria-label="Complete session"
            title="Log completed session"
            className="min-h-[48px] min-w-[48px] rounded-2xl flex items-center justify-center bg-emerald-600 text-white cursor-pointer disabled:opacity-60"
          >
            <CheckCircle2 className="w-4.5 h-4.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
