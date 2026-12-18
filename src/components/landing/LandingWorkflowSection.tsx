import React, { useState } from 'react';
import { ArrowUpRight, Layers, Sparkles, Target } from 'lucide-react';
import workflowPeopleImg from '../../assets/images/platform_people_directory_1797529911381.jpg';
import workflowCareImg from '../../assets/images/platform_pastoral_care_1797529911616.jpg';
import workflowTeamImg from '../../assets/images/platform_service_planning_1797529911651.jpg';

interface LandingWorkflowSectionProps {
  onOpenDemo: () => void;
}

const WORKFLOW_STEPS = [
  {
    number: '01',
    title: 'Gather the signal',
    description:
      'Bring people, geofence check-ins, door QR scans, groups, and giving into one calm workspace.',
    caption: 'Live check-ins & attendance pulse unified in real time.',
    image: workflowPeopleImg,
    imageAlt:
      'Church coordinator welcoming families with a digital check-in and member directory tablet',
    icon: Layers,
  },
  {
    number: '02',
    title: 'Find the next right thing',
    description:
      'Make pastoral follow-ups and care priorities visible before anyone quietly drifts away.',
    caption: 'Proactive pastoral care conversations guided by real attendance signals.',
    image: workflowCareImg,
    imageAlt:
      'Pastoral care leader meeting with a church family over coffee for warm follow-up',
    icon: Target,
  },
  {
    number: '03',
    title: 'Move as one team',
    description:
      'Keep every ministry department in step with shared rosters and fewer status meetings.',
    caption: 'Ushers, stewards, and department leads aligned before Sunday starts.',
    image: workflowTeamImg,
    imageAlt:
      'Church ministry volunteers and leaders reviewing rosters together before worship',
    icon: Sparkles,
  },
];

export const LandingWorkflowSection: React.FC<LandingWorkflowSectionProps> = ({
  onOpenDemo,
}) => {
  const [activeStep, setActiveStep] = useState(0);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const currentStep = WORKFLOW_STEPS[activeStep];
  const hasFailed = Boolean(failedImages[currentStep.number]);

  return (
    <section id="workflow" className="bg-[#f7f3ec] py-16 sm:py-24 lg:py-32">
      <div className="mx-auto grid max-w-[1360px] grid-cols-1 gap-12 px-5 sm:px-8 lg:grid-cols-12 lg:items-center lg:gap-16 lg:px-14">
        {/* Left Copy & Interactive Visual Preview */}
        <div className="lg:col-span-6">
          <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#647180]">
            A clearer rhythm
          </div>
          <h2 className="mt-4 text-[clamp(2.25rem,4.5vw,3.75rem)] font-bold leading-[0.98] tracking-[-0.04em] text-[#0b1f33] text-balance">
            Less chasing.
            <br />
            <em className="font-display font-normal italic">More together.</em>
          </h2>
          <p className="mt-5 max-w-[440px] text-base leading-relaxed text-[#5c6876]">
            Ekklesphere turns the invisible work of church leadership into a shared rhythm your
            whole team can feel.
          </p>

          <button
            type="button"
            onClick={onOpenDemo}
            className="mt-7 inline-flex min-h-[44px] items-center gap-3 rounded-full bg-[#0b1f33] px-6 py-3 text-xs font-bold text-[#fffdf9] shadow-md transition-all hover:-translate-y-0.5 hover:bg-[#122e48] cursor-pointer"
          >
            <span>See your church in motion</span>
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </button>

          {/* Step-synced editorial photo frame */}
          <div className="mt-9 overflow-hidden rounded-xl border border-[#0b1f33]/12 bg-[#fffdf9] shadow-[0_18px_48px_rgba(11,31,51,0.08)]">
            <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#e8dfd1]">
              {!hasFailed ? (
                <img
                  key={currentStep.number}
                  src={currentStep.image}
                  alt={currentStep.imageAlt}
                  referrerPolicy="no-referrer"
                  decoding="async"
                  onError={() =>
                    setFailedImages((prev) => ({ ...prev, [currentStep.number]: true }))
                  }
                  className="h-full w-full object-cover object-[center_22%] transition-opacity duration-300"
                />
              ) : (
                <div className="grid h-full w-full place-items-center bg-[#0b1f33] p-6 text-center text-white">
                  <span className="font-display text-xl italic">{currentStep.title}</span>
                </div>
              )}
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-[#e8dfd1] bg-[#fffdf9] px-5 py-3.5 text-xs">
              <span className="font-bold tabular-nums text-[#9c6912]">{currentStep.number}</span>
              <span className="flex-1 font-medium text-[#4f5c66]">{currentStep.caption}</span>
            </div>
          </div>
        </div>

        {/* Right Interactive Steps */}
        <div className="lg:col-span-6 flex flex-col justify-center">
          <div className="divide-y divide-[#d9d4ca] border-t border-b border-[#d9d4ca]">
            {WORKFLOW_STEPS.map((step, idx) => {
              const Icon = step.icon;
              const isActive = activeStep === idx;
              return (
                <div key={step.number}>
                  <button
                    type="button"
                    onClick={() => setActiveStep(idx)}
                    className={`grid w-full grid-cols-[44px_1fr_32px] items-start gap-4 py-6 text-left transition-all cursor-pointer ${
                      isActive ? 'opacity-100' : 'opacity-65 hover:translate-x-1 hover:opacity-95'
                    }`}
                  >
                    <span className="pt-1 text-xs font-bold tabular-nums text-[#7c8582]">
                      {step.number}
                    </span>
                    <div>
                      <h3 className="text-xl font-bold tracking-tight text-[#0b1f33]">
                        {step.title}
                      </h3>
                      <p className="mt-1.5 max-w-[380px] text-sm leading-relaxed text-[#5c6876]">
                        {step.description}
                      </p>
                    </div>
                    <span
                      className={`grid h-8 w-8 place-items-center rounded-full border transition-colors ${
                        isActive
                          ? 'border-[#e1ad3f] bg-[#e1ad3f] text-[#0b1f33]'
                          : 'border-[#d6d2c8] text-[#6d7676]'
                      }`}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </button>
                </div>
              );
            })}
          </div>

          <div className="mt-6 flex items-center gap-3 text-xs text-[#6d7671]">
            <span className="h-px w-9 bg-[#c9c5bc]" aria-hidden="true" />
            <span>Select a step above to preview how your ministry flows together.</span>
          </div>
        </div>
      </div>
    </section>
  );
};
