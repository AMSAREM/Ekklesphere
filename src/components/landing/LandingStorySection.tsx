import React, { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import storyCommunityImg from '../../assets/images/story_pastor_community_1797529912078.jpg';

export const LandingStorySection: React.FC = () => {
  const [imageError, setImageError] = useState(false);

  return (
    <section id="stories" className="bg-[#f7f3ec] py-16 sm:py-24 lg:py-32">
      <div className="mx-auto grid max-w-[1360px] grid-cols-1 items-center gap-12 px-5 sm:px-8 lg:grid-cols-12 lg:gap-16 lg:px-14">
        {/* Quote Column */}
        <div className="lg:col-span-6">
          <div
            aria-hidden="true"
            className="font-display text-7xl leading-none text-[#e1ad3f]"
          >
            “
          </div>

          <blockquote className="mt-2 max-w-[650px] text-2xl sm:text-4xl lg:text-[2.65rem] font-bold leading-[1.12] tracking-[-0.03em] text-[#0b1f33]">
            Ekklesphere helped us stop asking{' '}
            <em className="font-display font-normal italic">‘who has that information?’</em> and
            start asking <em className="font-display font-normal italic">‘who needs care today?’</em>
          </blockquote>

          <div className="mt-8 flex items-center gap-3.5">
            <div className="grid h-10 w-10 place-items-center rounded-full bg-[#e5b49e] text-xs font-bold text-[#0b1f33]">
              JM
            </div>
            <div>
              <div className="text-sm font-bold text-[#0b1f33]">Jamie Mitchell</div>
              <div className="text-xs text-[#6e7774]">Executive Pastor, Harbor Church</div>
            </div>
          </div>
        </div>

        {/* Community Photography + Floating Pastoral Note */}
        <div className="lg:col-span-6 relative">
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-[#0b1f33]/12 bg-[#d9e6ea] shadow-[0_24px_60px_rgba(11,31,51,0.12)]">
            {!imageError ? (
              <img
                src={storyCommunityImg}
                alt="Pastors, small group leaders, and multi-generational families walking and smiling together in a sunlit church courtyard"
                referrerPolicy="no-referrer"
                decoding="async"
                onError={() => setImageError(true)}
                className="h-full w-full object-cover object-[center_35%]"
              />
            ) : (
              <div className="grid h-full w-full place-items-center bg-[#0b1f33] p-8 text-center text-[#fffdf7]">
                <span className="font-display text-2xl italic">
                  One shared rhythm for leading people well.
                </span>
              </div>
            )}
          </div>

          <div className="relative z-10 -mt-10 ml-auto mr-3 sm:-mt-16 sm:mr-6 w-[calc(100%-24px)] max-w-[290px] rounded-xl bg-[#0b1f33] p-6 text-[#fffdf7] shadow-2xl sm:rotate-1">
            <div className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#f4d58b]">
              A note from Jamie
            </div>
            <p className="mt-4 font-display text-lg leading-snug text-[#fffdf7]">
              “We didn&apos;t need another tool. We needed one shared language for how we lead
              people well.”
            </p>
            <div className="mt-5 h-px w-9 bg-[#e1ad3f]" aria-hidden="true" />
            <a
              href="#demo"
              className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#dce4ed] transition-colors hover:text-white"
            >
              <span>Explore Harbor Church&apos;s workflow</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-[#e1ad3f]" aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>
    </section>
  );
};
