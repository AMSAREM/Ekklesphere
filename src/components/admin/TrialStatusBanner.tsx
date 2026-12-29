import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, ArrowRight, Clock, X } from 'lucide-react';
import type { LicenseEvaluationResult } from '../../types/ekklesphere';
import { resolveTrialBannerState } from '../../utils/trialBanner';

interface TrialStatusBannerProps {
  evaluation: LicenseEvaluationResult | null;
  organizationId: string;
  onManagePlan: () => void;
}

function readSessionDismissed(key: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeSessionDismissed(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(key, '1');
  } catch {
    // Ignore storage quota or restricted-context errors
  }
}

export const TrialStatusBanner: React.FC<TrialStatusBannerProps> = ({
  evaluation,
  organizationId,
  onManagePlan,
}) => {
  const banner = useMemo(
    () => resolveTrialBannerState(evaluation, organizationId),
    [evaluation, organizationId]
  );

  const [dismissedKey, setDismissedKey] = useState<string | null>(() =>
    banner?.dismissible && readSessionDismissed(banner.dismissKey) ? banner.dismissKey : null
  );

  useEffect(() => {
    if (!banner || !banner.dismissible) {
      setDismissedKey(null);
      return;
    }
    setDismissedKey(readSessionDismissed(banner.dismissKey) ? banner.dismissKey : null);
  }, [banner]);

  if (!banner) return null;
  if (banner.dismissible && dismissedKey === banner.dismissKey) return null;

  const isExpired = banner.variant === 'expired';
  const isGrace = banner.variant === 'grace_period';
  const isUrgentTrial = banner.variant === 'trial_urgent';

  const containerTone = isExpired
    ? 'bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/70 text-rose-950 dark:text-rose-100'
    : isGrace
    ? 'bg-orange-50 dark:bg-orange-950/35 border-orange-200 dark:border-orange-800/70 text-orange-950 dark:text-orange-100'
    : isUrgentTrial
    ? 'bg-amber-100/85 dark:bg-amber-950/45 border-amber-300 dark:border-amber-700/75 text-amber-950 dark:text-amber-100'
    : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60 text-amber-950 dark:text-amber-100';

  const iconTone = isExpired
    ? 'bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300'
    : isGrace
    ? 'bg-orange-100 dark:bg-orange-900/50 text-orange-700 dark:text-orange-300'
    : 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300';

  const metaTone = isExpired
    ? 'text-rose-800/85 dark:text-rose-200/80'
    : isGrace
    ? 'text-orange-800/85 dark:text-orange-200/80'
    : 'text-amber-900/80 dark:text-amber-200/80';

  const buttonTone = isExpired
    ? 'bg-rose-700 hover:bg-rose-800 dark:bg-rose-600 dark:hover:bg-rose-500 text-white focus-visible:ring-rose-500'
    : isGrace
    ? 'bg-orange-700 hover:bg-orange-800 dark:bg-orange-600 dark:hover:bg-orange-500 text-white focus-visible:ring-orange-500'
    : isUrgentTrial
    ? 'bg-amber-800 hover:bg-amber-900 dark:bg-amber-600 dark:hover:bg-amber-500 text-white focus-visible:ring-amber-500'
    : 'bg-[#6D5CF2] hover:bg-[#5B4CE0] text-white focus-visible:ring-[#6D5CF2]';

  const dismissTone = isExpired
    ? 'text-rose-700 hover:bg-rose-100 dark:text-rose-300 dark:hover:bg-rose-900/40 focus-visible:ring-rose-500'
    : isGrace
    ? 'text-orange-700 hover:bg-orange-100 dark:text-orange-300 dark:hover:bg-orange-900/40 focus-visible:ring-orange-500'
    : 'text-amber-800 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40 focus-visible:ring-amber-500';

  const Icon = isExpired ? AlertCircle : isGrace || isUrgentTrial ? AlertTriangle : Clock;

  const handleDismiss = () => {
    if (!banner.dismissible) return;
    writeSessionDismissed(banner.dismissKey);
    setDismissedKey(banner.dismissKey);
  };

  return (
    <section
      role={banner.ariaRole}
      aria-live={banner.ariaRole === 'alert' ? 'assertive' : 'polite'}
      className={`rounded-2xl border p-4 my-2 sm:my-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 transition-opacity duration-200 ${containerTone}`}
    >
      <div className="flex items-start gap-3 min-w-0 flex-1">
        <span
          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${iconTone}`}
          aria-hidden="true"
        >
          <Icon className="w-4.5 h-4.5" />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="text-sm font-bold leading-snug tabular-nums">
            {banner.title}
          </p>
          <p className={`text-xs leading-relaxed ${metaTone}`}>
            {banner.description}
          </p>
          {banner.metaParts.length > 0 && (
            <p className={`text-xs font-medium tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 ${metaTone}`}>
              {banner.metaParts.map((part, idx) => (
                <React.Fragment key={`${part}-${idx}`}>
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  <span>{part}</span>
                </React.Fragment>
              ))}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0 sm:pl-2">
        <button
          type="button"
          onClick={onManagePlan}
          className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${buttonTone}`}
        >
          <span>{banner.actionLabel}</span>
          <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </button>

        {banner.dismissible && (
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss trial banner for this session"
            title="Dismiss until next session"
            className={`min-w-[40px] min-h-[40px] rounded-xl inline-flex items-center justify-center shrink-0 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${dismissTone}`}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
};
