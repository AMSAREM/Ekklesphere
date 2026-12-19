import React, { useEffect, useState } from 'react';
import {
  HeartHandshake,
  CheckCircle2,
  MapPin,
  AlertCircle,
  Loader2,
  ArrowLeft,
  UserPlus,
} from 'lucide-react';
import { usePageSeo } from '../../utils/seoManager';

interface PublicConnectConfig {
  organizationId: string;
  churchName: string;
  slug: string;
  city?: string;
  firstTimerFollowupHours: number;
  groups: Array<{ id: string; name: string; category: string; meetingDay?: string }>;
}

interface PublicVisitorConnectPageProps {
  churchIdentifier?: string;
  onNavigate: (path: string) => void;
}

const HOW_HEARD_OPTIONS = [
  'Invited by a member',
  'House-to-house / Street visitation',
  'Social media / Livestream',
  'Walked past campus',
  'Flyer / Community event',
  'Other',
] as const;

export const PublicVisitorConnectPage: React.FC<PublicVisitorConnectPageProps> = ({
  churchIdentifier,
  onNavigate,
}) => {
  const [config, setConfig] = useState<PublicConnectConfig | null>(null);
  const [isLoadingConfig, setIsLoadingConfig] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gender, setGender] = useState<'male' | 'female' | 'other' | ''>('');
  const [howHeard, setHowHeard] = useState<string>('Invited by a member');
  const [invitedBy, setInvitedBy] = useState('');
  const [preferredGroupName, setPreferredGroupName] = useState('');
  const [placeOfResidence, setPlaceOfResidence] = useState('');
  const [specificLocation, setSpecificLocation] = useState('');
  const [preferredVisitTime, setPreferredVisitTime] = useState('');
  const [prayerRequest, setPrayerRequest] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedResult, setSubmittedResult] = useState<{
    firstName: string;
    churchName: string;
    assignedToName: string;
    dueOn: string;
    checkedIn: boolean;
  } | null>(null);

  const churchLabel = config?.churchName || 'Our Church';

  usePageSeo({
    title: `Visitor Connect Card${config?.churchName ? ` – ${config.churchName}` : ''} | Ekklesphere`,
    description: `Share your contact details, residence, ministry interests, and prayer requests with ${churchLabel}.`,
    robots: 'index, follow',
    canonicalPath: config?.slug ? `/connect/${config.slug}` : '/connect',
    pageName: 'Visitor Connect Card',
  });

  useEffect(() => {
    let cancelled = false;
    setIsLoadingConfig(true);
    setLoadError(null);
    const query = churchIdentifier ? `?church=${encodeURIComponent(churchIdentifier)}` : '';

    fetch(`/api/public/connect-card${query}`)
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(data?.message || 'Unable to locate this church connect card.');
        }
        return data as PublicConnectConfig;
      })
      .then((data) => {
        if (!cancelled) {
          setConfig(data);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to load Visitor Connect Card.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingConfig(false);
      });

    return () => {
      cancelled = true;
    };
  }, [churchIdentifier]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!fullName.trim()) {
      setSubmitError('Please enter your full name.');
      return;
    }
    if (!phone.trim() || phone.replace(/\D/g, '').length < 7) {
      setSubmitError('Please enter a valid phone number so our team can welcome you.');
      return;
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setSubmitError('Please enter a valid email address.');
      return;
    }

    setSubmitError(null);
    setIsSubmitting(true);
    try {
      const res = await fetch('/api/public/connect-card', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          church: config?.slug || churchIdentifier || undefined,
          fullName: fullName.trim(),
          phone: phone.trim(),
          email: email.trim() || undefined,
          gender: gender || undefined,
          howHeard,
          invitedBy: invitedBy.trim() || undefined,
          preferredGroupName: preferredGroupName || undefined,
          placeOfResidence: placeOfResidence.trim() || undefined,
          specificLocation: specificLocation.trim() || undefined,
          preferredVisitTime: preferredVisitTime || undefined,
          prayerRequest: prayerRequest.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setSubmitError(data?.message || 'Could not submit your connect card. Please try again.');
        return;
      }
      setSubmittedResult({
        firstName: data?.visitor?.firstName || fullName.trim().split(/\s+/)[0] || 'Friend',
        churchName: data?.churchName || churchLabel,
        assignedToName: data?.assignedToName || 'Welcome Team',
        dueOn: data?.dueOn || 'within 24 hours',
        checkedIn: Boolean(data?.checkedIn),
      });
    } catch {
      setSubmitError('Network error while submitting. Please check your connection and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetForAnother = () => {
    setFullName('');
    setPhone('');
    setEmail('');
    setGender('');
    setInvitedBy('');
    setPreferredGroupName('');
    setPlaceOfResidence('');
    setSpecificLocation('');
    setPreferredVisitTime('');
    setPrayerRequest('');
    setSubmitError(null);
    setSubmittedResult(null);
  };

  return (
    <div className="min-h-dvh w-full bg-[#F8F9FD] dark:bg-[#0D0D22] text-[#1D1B3A] dark:text-[#F2F2FA] flex flex-col">
      {/* Clean 3-Zone Top Bar */}
      <header className="w-full border-b border-[#E3E5F2] dark:border-[#2D2D55] bg-white dark:bg-[#14142E]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/');
            }}
            className="text-base sm:text-lg font-bold tracking-tight text-[#1D1B3A] dark:text-[#F2F2FA] whitespace-nowrap shrink-0"
          >
            {churchLabel}
          </a>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('/app?auth=login')}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-[#E3E5F2] dark:border-[#2D2D55] text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2] whitespace-nowrap cursor-pointer"
            >
              Portal Sign In
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 sm:px-6 py-6 sm:py-10">
        {isLoadingConfig ? (
          <div className="bg-white dark:bg-[#14142E] rounded-3xl border border-[#E3E5F2] dark:border-[#2D2D55] p-10 flex flex-col items-center justify-center gap-3 shadow-xs">
            <Loader2 className="w-7 h-7 animate-spin text-[#6D5CF2]" />
            <p className="text-xs font-semibold text-[#666A86] dark:text-[#A9ACC8]">
              Loading Visitor Connect Card...
            </p>
          </div>
        ) : loadError ? (
          <div className="bg-white dark:bg-[#14142E] rounded-3xl border border-[#E3E5F2] dark:border-[#2D2D55] p-8 text-center space-y-4 shadow-xs">
            <AlertCircle className="w-9 h-9 text-rose-500 mx-auto" />
            <h1 className="text-xl font-bold">Connect Card Unavailable</h1>
            <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] max-w-md mx-auto">
              {loadError}
            </p>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-[#6D5CF2] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Return Home</span>
            </button>
          </div>
        ) : submittedResult ? (
          <div className="bg-white dark:bg-[#14142E] rounded-3xl border border-[#E3E5F2] dark:border-[#2D2D55] p-6 sm:p-10 text-center space-y-5 shadow-sm">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-2">
              <h1 className="text-2xl font-bold tracking-tight">
                Welcome, {submittedResult.firstName}!
              </h1>
              <p className="text-sm text-[#666A86] dark:text-[#A9ACC8] max-w-md mx-auto">
                Thank you for connecting with {submittedResult.churchName}.
                {submittedResult.checkedIn ? ' Your attendance for today’s service is recorded.' : ''}
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-[#F8F9FD] dark:bg-[#1C1C3C] border border-[#E3E5F2] dark:border-[#2D2D55] text-xs text-[#666A86] dark:text-[#A9ACC8] max-w-md mx-auto">
              <span className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA] block mb-1">
                Pastoral Follow-Up Scheduled
              </span>
              <span>
                {submittedResult.assignedToName} will reach out to welcome and pray with you ({submittedResult.dueOn}).
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={resetForAnother}
                className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>Submit Another Guest</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/')}
                className="min-h-[44px] px-5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-white dark:bg-[#14142E] rounded-3xl border border-[#E3E5F2] dark:border-[#2D2D55] shadow-sm overflow-hidden">
            <div className="px-6 py-6 border-b border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1C1C3C]">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-[#6D5CF2] text-white flex items-center justify-center shrink-0">
                  <HeartHandshake className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
                    Visitor Connect Card
                  </h1>
                  <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                    {config?.churchName}
                    {config?.city ? ` · ${config.city}` : ''} · We are glad you connected with us
                  </p>
                </div>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              {submitError && (
                <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 flex items-center gap-2 text-xs font-semibold text-rose-600 dark:text-rose-400">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{submitError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold mb-1.5">
                    Full Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Your full name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold mb-1.5">
                    Phone / WhatsApp Number <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="tel"
                    required
                    placeholder="024 123 4567"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-mono font-medium outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold mb-1.5">Email (Optional)</label>
                  <input
                    type="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold mb-1.5">Gender (Optional)</label>
                  <select
                    value={gender}
                    onChange={(e) =>
                      setGender(e.target.value as 'male' | 'female' | 'other' | '')
                    }
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  >
                    <option value="">Prefer not to specify</option>
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold mb-1.5">
                    How did you hear about us?
                  </label>
                  <select
                    value={howHeard}
                    onChange={(e) => setHowHeard(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  >
                    {HOW_HEARD_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold mb-1.5">
                    Invited / Visited By (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="Friend or outreach member name"
                    value={invitedBy}
                    onChange={(e) => setInvitedBy(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>
              </div>

              {config && config.groups.length > 0 && (
                <div>
                  <label className="block text-xs font-bold mb-1.5">
                    Ministry or Cell Fellowship You’d Like to Connect With
                  </label>
                  <select
                    value={preferredGroupName}
                    onChange={(e) => setPreferredGroupName(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  >
                    <option value="">Welcome &amp; Visitors Team (Default)</option>
                    {config.groups.map((g) => (
                      <option key={g.id} value={g.name}>
                        {g.name}
                        {g.meetingDay ? ` · ${g.meetingDay}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="pt-2 border-t border-[#E3E5F2] dark:border-[#2D2D55] space-y-3.5">
                <div className="flex items-center gap-2 text-xs font-bold text-[#6D5CF2] dark:text-[#9D90FF]">
                  <MapPin className="w-4 h-4 shrink-0" />
                  <span>Where You Live &amp; Visit Preferences (Optional)</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-bold mb-1.5">Area / Suburb</label>
                    <input
                      type="text"
                      placeholder="e.g. Madina, East Legon"
                      value={placeOfResidence}
                      onChange={(e) => setPlaceOfResidence(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold mb-1.5">
                      Best Time to Reach / Visit You
                    </label>
                    <select
                      value={preferredVisitTime}
                      onChange={(e) => setPreferredVisitTime(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    >
                      <option value="">Anytime</option>
                      <option value="Weekday mornings">Weekday mornings</option>
                      <option value="Weekday evenings (after 5pm)">Weekday evenings (after 5pm)</option>
                      <option value="Saturday mornings">Saturday mornings</option>
                      <option value="Sunday after service">Sunday after service</option>
                      <option value="Phone call / WhatsApp only">Phone call / WhatsApp only</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold mb-1.5">
                    Nearest Landmark / Directions (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="Nearest junction, bus stop, or landmark"
                    value={specificLocation}
                    onChange={(e) => setSpecificLocation(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold mb-1.5">
                    Prayer Request or How We Can Support You
                  </label>
                  <textarea
                    rows={3}
                    placeholder="Share a prayer request, question, or next step you'd like help with..."
                    value={prayerRequest}
                    onChange={(e) => setPrayerRequest(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-[48px] px-6 py-3 rounded-2xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-sm font-bold shadow-md transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{isSubmitting ? 'Submitting...' : 'Submit Connect Card'}</span>
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
};
