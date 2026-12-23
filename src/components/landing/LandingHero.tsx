import React, { useState } from 'react';
import { ArrowUpRight, Play } from 'lucide-react';
import type { LandingPageConfig, PublicLandingOverview } from '../../types/ekklesphere';
import heroBannerImg from '../../assets/images/ekklesphere_app_banner_1797529001917.jpg';

interface LandingHeroProps {
  onOpenDemo: () => void;
  onWatchVideo?: () => void;
  onOpenQuickAdd: () => void;
  landingConfig?: LandingPageConfig | null;
  liveStats?: PublicLandingOverview['liveStats'] | null;
}

export const LandingHero: React.FC<LandingHeroProps> = ({
  onOpenDemo,
  onWatchVideo,
  onOpenQuickAdd,
  landingConfig,
  liveStats,
}) => {
  const [bannerError, setBannerError] = useState(false);

  const kickerText =
    landingConfig?.isAnnouncementActive && landingConfig.announcementBadge
      ? landingConfig.announcementBadge
      : 'Church operations, clarified';

  const hasCustomCmsHero =
    Boolean(landingConfig?.heroTitle) &&
    landingConfig?.heroTitle !== 'Next-Gen Presence Radar & Sovereign Church Management';

  const subtitleText =
    landingConfig?.heroSubtitle &&
    landingConfig.heroSubtitle !==
      'Real-time automated geofence attendance, multi-role pastoral dashboards, usher door check-in station, and personal congregation mobile passes.'
      ? landingConfig.heroSubtitle
      : 'Ekklesphere brings church attendance check-in, people, plans, and pastoral care into one clear view—so your team spends less time managing details and more time welcoming people.';

  const churchesLabel =
    liveStats && liveStats.activeChurchesCount > 0
      ? `${liveStats.activeChurchesCount} active ${
          liveStats.activeChurchesCount === 1 ? 'church workspace' : 'church workspaces'
        }`
      : 'Built with 120+ ministry teams';

  return (
    <section
      aria-label="Ekklesphere sanctuary welcome and attendance check-in"
      className="relative flex w-full min-h-[540px] sm:min-h-[600px] lg:min-h-[680px] xl:min-h-[720px] items-center overflow-hidden bg-[#071524] text-[#fffdf9]"
    >
      {/* Full-width widescreen hero background scene */}
      <div className="absolute inset-0">
        {!bannerError ? (
          <img
            src={heroBannerImg}
            alt="Church hospitality usher checking in a welcoming family with a tablet and digital QR pass inside a sunlit sanctuary foyer while pastors coordinate care"
            referrerPolicy="no-referrer"
            decoding="async"
            onError={() => setBannerError(true)}
            className="h-full w-full object-cover object-[center_22%] select-none"
          />
        ) : (
          <div
            aria-hidden="true"
            className="h-full w-full bg-gradient-to-br from-[#071524] via-[#0e2740] to-[#1a3a54]"
          />
        )}

        {/* Measured multi-stop scrim preserving high contrast while keeping the check-in scene vivid */}
        <div aria-hidden="true" className="absolute inset-0 bg-[#071524]/30" />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-[#071524]/92 via-[#071524]/70 to-[#071524]/25" />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-[#071524]/85 via-transparent to-[#071524]/35" />
      </div>

      {/* High-contrast overlaid text & action controls */}
      <div className="relative z-10 mx-auto w-full max-w-[1360px] px-5 sm:px-8 lg:px-14 py-16 sm:py-24 lg:py-28">
        <div className="max-w-[640px] flex flex-col items-start">
          <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#f4d58b]">
            {kickerText}
          </div>

          <h1 className="mt-4 text-[clamp(2.5rem,5.4vw,4.75rem)] font-bold leading-[0.98] tracking-[-0.035em] text-white text-balance drop-shadow-[0_2px_18px_rgba(7,21,36,0.5)]">
            {hasCustomCmsHero ? (
              landingConfig!.heroTitle
            ) : (
              <>
                Make room for{' '}
                <em className="font-display font-normal italic text-[#f4d58b]">ministry.</em>
              </>
            )}
          </h1>

          <p className="mt-5 max-w-[520px] text-base sm:text-[17px] leading-relaxed text-[#f1f4f8] drop-shadow-[0_1px_12px_rgba(7,21,36,0.45)]">
            {subtitleText}
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3.5 sm:gap-4">
            <button
              type="button"
              onClick={onWatchVideo || onOpenDemo}
              className="inline-flex min-h-[46px] items-center gap-3 rounded-full bg-[#e1ad3f] px-7 py-3.5 text-xs sm:text-sm font-bold text-[#071524] shadow-[0_10px_28px_rgba(7,21,36,0.35)] transition-all hover:-translate-y-0.5 hover:bg-[#f0bf55] cursor-pointer"
            >
              <span>See Ekklesphere in action</span>
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </button>

            <a
              href="#platform"
              className="inline-flex min-h-[46px] items-center gap-3 rounded-full border border-white/45 bg-[#071524]/60 px-6 py-3.5 text-xs sm:text-sm font-bold text-white backdrop-blur-sm transition-all hover:border-white hover:bg-[#071524]/85"
            >
              <span>Explore the platform</span>
              <span className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-white/55">
                <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
              </span>
            </a>

            <button
              type="button"
              onClick={onOpenQuickAdd}
              className="border-b border-white/55 pb-0.5 text-xs font-semibold text-white/95 transition-colors hover:border-[#f4d58b] hover:text-[#f4d58b] cursor-pointer"
            >
              Quick workflow preview
            </button>
          </div>

          <div className="mt-10 flex items-center gap-3.5 text-xs text-[#dce4ed] tabular-nums">
            <div className="flex -space-x-2" aria-hidden="true">
              <div className="grid h-7 w-7 place-items-center rounded-full border-2 border-[#071524] bg-[#e8b8a3] text-[10px] font-bold text-[#0b1f33]">
                J
              </div>
              <div className="grid h-7 w-7 place-items-center rounded-full border-2 border-[#071524] bg-[#bfcedb] text-[10px] font-bold text-[#0b1f33]">
                M
              </div>
              <div className="grid h-7 w-7 place-items-center rounded-full border-2 border-[#071524] bg-[#d7d9bd] text-[10px] font-bold text-[#0b1f33]">
                K
              </div>
            </div>
            <div>
              <span className="block">{churchesLabel}</span>
              <strong className="font-semibold text-white">
                {liveStats && liveStats.activeSitesCount > 0
                  ? `${liveStats.activeSitesCount} active sanctuary ${
                      liveStats.activeSitesCount === 1 ? 'site' : 'sites'
                    } connected.`
                  : 'who care about the details.'}
              </strong>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
