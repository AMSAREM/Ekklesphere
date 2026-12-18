import React, { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { ConsolePlan, LandingPageConfig } from '../../types/ekklesphere';
import demoWorshipImg from '../../assets/images/demo_worship_gathering_1797529912343.jpg';

interface LandingDemoBannerProps {
  onNavigate: (path: string) => void;
  onOpenDemo: () => void;
  landingConfig?: LandingPageConfig | null;
  plans?: ConsolePlan[];
}

export const LandingDemoBanner: React.FC<LandingDemoBannerProps> = ({
  onNavigate,
  onOpenDemo,
  landingConfig,
  plans = [],
}) => {
  const [bannerError, setBannerError] = useState(false);

  const handleRouteClick = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <section id="demo" className="bg-[#eee8dc] py-16 sm:py-24">
      <div className="mx-auto max-w-[1360px] px-5 sm:px-8 lg:px-14 space-y-10">
        {/* Live Commercial Plans Catalog */}
        {plans.length > 0 && (
          <div id="pricing" className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {plans.map((plan) => (
              <div
                key={plan.id}
                className="flex flex-col justify-between rounded-xl border border-[#d6cfc2] bg-[#fffdf9] p-6 text-[#0b1f33] transition-colors hover:border-[#e1ad3f]"
              >
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-lg font-bold tracking-tight">{plan.name}</h3>
                    <div className="text-right tabular-nums">
                      <span className="text-2xl font-bold">${plan.monthlyCostUSD}</span>
                      <span className="text-xs text-[#647180]">/mo</span>
                    </div>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#5c6876]">{plan.description}</p>
                  <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold text-[#4f5c66] tabular-nums">
                    <span>Up to {plan.seatsLimit.toLocaleString()} members</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {plan.sitesLimit} {plan.sitesLimit === 1 ? 'campus' : 'campuses'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{plan.monthlyCheckinsLimit.toLocaleString()} check-ins/mo</span>
                  </div>
                </div>

                <a
                  href={`/app?auth=org_signup&plan=${encodeURIComponent(plan.id)}`}
                  onClick={(e) =>
                    handleRouteClick(e, `/app?auth=org_signup&plan=${encodeURIComponent(plan.id)}`)
                  }
                  className="mt-5 inline-flex items-center justify-between border-t border-[#ece6da] pt-3.5 text-xs font-bold text-[#0b1f33] hover:text-[#9c6912]"
                >
                  <span>Start 14-day trial on {plan.name}</span>
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>
            ))}
          </div>
        )}

        {/* Full-Width Closing Sanctuary Worship CTA Banner */}
        <div className="relative flex min-h-[440px] sm:min-h-[480px] items-center overflow-hidden rounded-2xl bg-[#0b1f33] p-8 sm:p-12 lg:p-16 text-[#fffdf9] shadow-[0_28px_70px_rgba(11,31,51,0.18)]">
          {/* Atmospheric sanctuary worship photograph backdrop */}
          <div className="absolute inset-0">
            {!bannerError ? (
              <img
                src={demoWorshipImg}
                alt="Vibrant church congregation gathered together inside a warm sunlit wood-and-glass sanctuary auditorium"
                referrerPolicy="no-referrer"
                decoding="async"
                onError={() => setBannerError(true)}
                className="h-full w-full object-cover object-center select-none"
              />
            ) : (
              <div
                aria-hidden="true"
                className="h-full w-full bg-gradient-to-br from-[#0b1f33] via-[#132f4a] to-[#23435d]"
              />
            )}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-[#071524]/95 via-[#071524]/82 to-[#071524]/30"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-[#071524]/75 via-transparent to-[#071524]/35"
            />
          </div>

          {/* High-contrast CTA Content */}
          <div className="relative z-10 max-w-[560px]">
            <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#f4d58b]">
              {landingConfig?.contactSalesEmail
                ? `Direct line · ${landingConfig.contactSalesEmail}`
                : 'Start with a conversation'}
            </div>
            <h2 className="mt-4 text-[clamp(2.5rem,5vw,4.25rem)] font-bold leading-[0.98] tracking-[-0.04em] text-[#fffdf9] text-balance drop-shadow-[0_2px_16px_rgba(7,21,36,0.5)]">
              Give your team
              <br />
              <em className="font-display font-normal italic text-[#f4d58b]">room to lead.</em>
            </h2>
            <p className="mt-5 max-w-[420px] text-base leading-relaxed text-[#e6edf5]">
              See how Ekklesphere fits the way your church already welcomes people—and helps your
              ministry grow with care.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-5">
              <a
                href="/app?auth=org_signup"
                onClick={(e) => handleRouteClick(e, '/app?auth=org_signup')}
                className="inline-flex min-h-[44px] items-center gap-3 rounded-full bg-[#e1ad3f] px-6 py-3 text-xs font-bold text-[#0b1f33] shadow-md transition-all hover:-translate-y-0.5 hover:bg-[#f0bf55]"
              >
                <span>Start 14-day free trial</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>

              <a
                href="/app?auth=login"
                onClick={(e) => handleRouteClick(e, '/app?auth=login')}
                className="border-b border-white/60 pb-0.5 text-xs font-semibold text-white transition-colors hover:border-[#f0bf55] hover:text-[#f0bf55]"
              >
                Sign in
              </a>

              <button
                type="button"
                onClick={onOpenDemo}
                className="border-b border-white/60 pb-0.5 text-xs font-semibold text-white transition-colors hover:border-[#f0bf55] hover:text-[#f0bf55] cursor-pointer"
              >
                Book a personal demo
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
