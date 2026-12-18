import React, { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import platformPeopleImg from '../../assets/images/platform_people_directory_1797529911381.jpg';
import platformPlanningImg from '../../assets/images/platform_service_planning_1797529911651.jpg';
import platformCareImg from '../../assets/images/platform_pastoral_care_1797529911616.jpg';

const PLATFORM_PANELS = [
  {
    number: '01',
    title: 'Know your people.',
    description:
      'See every relationship, household, department, and check-in history—without losing the human story.',
    cta: 'Explore people',
    surfaceClass: 'bg-[#d5e4ee]',
    fallbackClass: 'bg-[#bcd3df]',
    image: platformPeopleImg,
    imageAlt:
      'Church coordinator reviewing the member directory on a tablet while welcoming smiling families in the sanctuary foyer',
    objectPosition: 'object-[center_20%]',
  },
  {
    number: '02',
    title: 'Make plans that move.',
    description:
      'Turn scattered Sunday rosters and midweek schedules into shared momentum across every ministry team.',
    cta: 'Explore planning',
    surfaceClass: 'bg-[#e9dfc9]',
    fallbackClass: 'bg-[#dcd0b6]',
    image: platformPlanningImg,
    imageAlt:
      'Church hospitality and ministry leaders reviewing service schedules and rosters together around an oak table',
    objectPosition: 'object-[center_22%]',
  },
  {
    number: '03',
    title: 'Care, with context.',
    description:
      'Make pastoral follow-up feel personal with timely absence alerts, care notes, and clear next steps.',
    cta: 'Explore care',
    surfaceClass: 'bg-[#d9dfcc]',
    fallbackClass: 'bg-[#c9d2b8]',
    image: platformCareImg,
    imageAlt:
      'Pastor and care leader meeting warmly over coffee with a church couple in a sunlit fellowship lounge',
    objectPosition: 'object-[center_25%]',
  },
] as const;

export const LandingPlatformSection: React.FC = () => {
  const [failedPanels, setFailedPanels] = useState<Record<string, boolean>>({});

  return (
    <section id="platform" className="bg-[#f1ede5] py-16 sm:py-24 lg:py-28">
      <div className="mx-auto max-w-[1360px] px-5 sm:px-8 lg:px-14">
        {/* Section Heading */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end lg:gap-12">
          <div className="lg:col-span-7">
            <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#647180]">
              One place to lead from
            </div>
            <h2 className="mt-4 text-[clamp(2.25rem,4.5vw,3.75rem)] font-bold leading-[0.98] tracking-[-0.04em] text-[#0b1f33] text-balance">
              Your church is a living system.
              <br />
              <em className="font-display font-normal italic">See it clearly.</em>
            </h2>
          </div>

          <div className="lg:col-span-5">
            <p className="max-w-[460px] text-base leading-relaxed text-[#5c6876]">
              From first-time guests to Sunday volunteers, Ekklesphere gives your whole team the
              context to care well—and the confidence to move together.
            </p>
          </div>
        </div>

        {/* Three Feature Panels */}
        <div className="mt-12 grid grid-cols-1 gap-5 md:grid-cols-3">
          {PLATFORM_PANELS.map((panel) => {
            const hasFailed = Boolean(failedPanels[panel.number]);
            return (
              <div
                key={panel.number}
                className={`group flex flex-col justify-between rounded-xl ${panel.surfaceClass} p-5 sm:p-6`}
              >
                <div>
                  <div
                    className={`relative aspect-[4/3] w-full overflow-hidden rounded-lg ${panel.fallbackClass}`}
                  >
                    {!hasFailed ? (
                      <img
                        src={panel.image}
                        alt={panel.imageAlt}
                        referrerPolicy="no-referrer"
                        decoding="async"
                        onError={() =>
                          setFailedPanels((prev) => ({ ...prev, [panel.number]: true }))
                        }
                        className={`h-full w-full object-cover ${panel.objectPosition} transition-transform duration-500 group-hover:scale-[1.03]`}
                      />
                    ) : (
                      <div className="grid h-full w-full place-items-center p-6 text-center">
                        <span className="font-display text-xl italic text-[#0b1f33]">
                          {panel.title}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="mt-6 text-[11px] font-bold tracking-[0.12em] tabular-nums text-[#0b1f33]/60">
                    {panel.number}
                  </div>
                  <h3 className="mt-2 text-2xl font-bold tracking-tight text-[#0b1f33]">
                    {panel.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#4f5c66]">
                    {panel.description}
                  </p>
                </div>

                <div className="mt-6">
                  <a
                    href="#workflow"
                    className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-[#0b1f33] transition-colors hover:text-[#9c6912]"
                  >
                    <span>{panel.cta}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
