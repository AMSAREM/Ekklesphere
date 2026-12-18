import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { PublicEnrolledChurch } from '../../types/ekklesphere';
import { ChurchLogoImage } from '../common/ChurchLogoImage';

interface LandingTrustStripProps {
  activeChurches?: PublicEnrolledChurch[];
  isLoading?: boolean;
  onNavigate?: (path: string) => void;
}

const formatChurchTitleCase = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(
      /(^|[\s\-/(.])([a-z])/g,
      (_, prefix: string, letter: string) => `${prefix}${letter.toUpperCase()}`
    );

const MARQUEE_THRESHOLD_COUNT = 5;

export const LandingTrustStrip: React.FC<LandingTrustStripProps> = ({
  activeChurches = [],
  isLoading = false,
  onNavigate,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRowRef = useRef<HTMLDivElement>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setPrefersReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    const checkOverflow = () => {
      if (activeChurches.length >= MARQUEE_THRESHOLD_COUNT) {
        setIsOverflowing(true);
        return;
      }
      const container = containerRef.current;
      const row = measureRowRef.current;
      if (!container || !row) {
        setIsOverflowing(false);
        return;
      }
      setIsOverflowing(row.scrollWidth > container.clientWidth + 4);
    };

    checkOverflow();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(checkOverflow);
    if (containerRef.current) observer.observe(containerRef.current);
    if (measureRowRef.current) observer.observe(measureRowRef.current);
    return () => observer.disconnect();
  }, [activeChurches, isOverflowing]);

  const useMarquee = activeChurches.length > 0 && isOverflowing && !prefersReducedMotion;

  const durationClass =
    activeChurches.length >= 16
      ? '[animation-duration:48s]'
      : activeChurches.length >= 10
        ? '[animation-duration:36s]'
        : activeChurches.length >= 6
          ? '[animation-duration:28s]'
          : '[animation-duration:22s]';

  const renderChurchLogo = (church: PublicEnrolledChurch, keyPrefix: string) => {
    const displayName = formatChurchTitleCase(church.name);

    return (
      <div
        key={`${keyPrefix}-${church.id}`}
        className="inline-flex shrink-0 items-center justify-center"
      >
        <ChurchLogoImage
          src={church.logoUrl}
          alt={displayName}
          title={displayName}
          lightSurface
          fallback={
            <span className="font-display text-lg font-medium tracking-[0.01em] text-[#0b1f33]/80 whitespace-nowrap sm:text-xl">
              {displayName}
            </span>
          }
          className="h-12 w-auto max-w-[155px] shrink-0 object-contain opacity-95 transition-opacity duration-300 hover:opacity-100 sm:h-14"
        />
      </div>
    );
  };

  return (
    <section
      aria-label="Active churches enrolled on Ekklesphere"
      className="border-t border-b border-[#dfd8cc] bg-[#f7f3ec]"
    >
      <div
        className={`mx-auto flex max-w-[1360px] flex-col gap-6 px-5 py-9 sm:px-8 lg:px-14 lg:py-11 ${
          useMarquee
            ? 'lg:flex-row lg:items-center lg:justify-between lg:gap-12'
            : 'items-center text-center'
        }`}
      >
        {/* Refined Editorial Intro */}
        <div
          className={`shrink-0 space-y-1.5 ${
            useMarquee ? '' : 'flex flex-col items-center'
          }`}
        >
          <div
            className={`flex items-center gap-2.5 ${
              useMarquee ? '' : 'justify-center'
            }`}
          >
            <span className="h-px w-6 bg-[#c8962e]" aria-hidden="true" />
            <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#7c6d58]">
              {activeChurches.length === 1 ? 'Enrolled Sanctuary' : 'Enrolled Sanctuaries'}
            </span>
            {!useMarquee && (
              <span className="h-px w-6 bg-[#c8962e]" aria-hidden="true" />
            )}
          </div>
          <p className="text-sm font-medium text-[#4f5c66]">
            {isLoading ? (
              <>
                Active churches on <strong className="font-semibold text-[#0b1f33]">Ekklesphere</strong>
              </>
            ) : activeChurches.length > 0 ? (
              <>
                Active {activeChurches.length === 1 ? 'church' : 'churches'} enrolled on{' '}
                <strong className="font-semibold text-[#0b1f33]">Ekklesphere</strong>
              </>
            ) : (
              <>
                Serving active churches on <strong className="font-semibold text-[#0b1f33]">Ekklesphere</strong>
              </>
            )}
          </p>
        </div>

        {/* Logos-Only Enrolled Church Strip (centered when few, auto-scrolls smoothly when overflowed or >= threshold) */}
        {isLoading ? (
          <div className="flex flex-wrap items-center justify-center gap-10" aria-hidden="true">
            <div className="h-10 w-28 rounded bg-[#e8e1d5]" />
            <div className="h-10 w-28 rounded bg-[#e8e1d5]" />
            <div className="h-10 w-28 rounded bg-[#e8e1d5]" />
          </div>
        ) : activeChurches.length > 0 ? (
          <div
            ref={containerRef}
            className={`relative w-full min-w-0 overflow-hidden ${
              useMarquee ? 'lg:flex-1' : ''
            }`}
          >
            {useMarquee ? (
              <div className="ekkle-logo-marquee w-full overflow-hidden py-1">
                <div className={`ekkle-logo-marquee-track flex w-max items-center ${durationClass}`}>
                  <div
                    ref={measureRowRef}
                    className="flex shrink-0 items-center gap-10 pr-10 sm:gap-14 sm:pr-14"
                  >
                    {activeChurches.map((church) => renderChurchLogo(church, 'primary'))}
                  </div>
                  <div
                    aria-hidden="true"
                    className="flex shrink-0 items-center gap-10 pr-10 sm:gap-14 sm:pr-14"
                  >
                    {activeChurches.map((church) => renderChurchLogo(church, 'repeat'))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex w-full items-center justify-center overflow-x-auto no-scrollbar">
                <div ref={measureRowRef} className="flex w-max items-center justify-center gap-10 sm:gap-14">
                  {activeChurches.map((church) => renderChurchLogo(church, 'static'))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-center gap-4">
            <span className="font-display text-base italic text-[#5c6876]">
              No active churches enrolled yet.
            </span>
            <a
              href="/app?auth=org_signup"
              onClick={(e) => {
                if (!onNavigate) return;
                e.preventDefault();
                onNavigate('/app?auth=org_signup');
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0b1f33] underline decoration-[#c8962e]/70 underline-offset-4 transition-colors hover:text-[#9c6912]"
            >
              <span>Enroll your church</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        )}
      </div>
    </section>
  );
};
