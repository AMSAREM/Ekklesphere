import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  UserPlus,
  MapPin,
  HeartHandshake,
  ChevronDown,
  ChevronUp,
  QrCode,
  Loader2,
  CheckCircle2,
  AlertCircle,
  UserCheck,
} from 'lucide-react';
import { useEkklesphere } from '../../context/EkklesphereContext';
import type { VisitorCaptureInput } from '../../types/ekklesphere';
import { findExistingMemberDuplicate } from '../../shared/duplicateDetection';

export interface VisitationCaptureModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultChannel?: 'usher_desk' | 'visitation_team' | 'group_leader' | 'admin';
  onOpenVisitorQr?: () => void;
}

const HOW_HEARD_OPTIONS = [
  'Invited by a member',
  'House-to-house / Street visitation',
  'Social media / Livestream',
  'Walked past campus',
  'Flyer / Community event',
  'Other',
] as const;

const VISIT_TIME_OPTIONS = [
  '',
  'Weekday mornings',
  'Weekday afternoons',
  'Weekday evenings (after 5pm)',
  'Saturday mornings',
  'Saturday afternoons',
  'Sunday after service',
  'Phone call / WhatsApp only',
] as const;

export const VisitationCaptureModal: React.FC<VisitationCaptureModalProps> = ({
  isOpen,
  onClose,
  defaultChannel = 'visitation_team',
  onOpenVisitorQr,
}) => {
  const {
    members,
    churchGroups,
    systemSettings,
    currentUser,
    hasScheduledService,
    checkInEligibility,
    checkInPerson,
    showToast,
    captureVisitor,
  } = useEkklesphere();

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gender, setGender] = useState<'male' | 'female' | 'other' | ''>('');
  const [howHeard, setHowHeard] = useState<string>(
    defaultChannel === 'visitation_team' || defaultChannel === 'group_leader'
      ? 'House-to-house / Street visitation'
      : 'Invited by a member'
  );
  const [invitedBy, setInvitedBy] = useState('');
  const [preferredGroupName, setPreferredGroupName] = useState('');
  const [placeOfResidence, setPlaceOfResidence] = useState('');
  const [specificLocation, setSpecificLocation] = useState('');
  const [residentialDigitalAddress, setResidentialDigitalAddress] = useState('');
  const [preferredVisitTime, setPreferredVisitTime] = useState('');
  const [prayerRequest, setPrayerRequest] = useState('');
  const [visitNotes, setVisitNotes] = useState('');
  const [checkInNow, setCheckInNow] = useState<boolean>(
    defaultChannel === 'usher_desk' && checkInEligibility.eligible
  );
  const [showExtendedFields, setShowExtendedFields] = useState<boolean>(
    defaultChannel !== 'usher_desk'
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savingMode, setSavingMode] = useState<'close' | 'another' | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const activeGroups = churchGroups.filter((g) => g.active !== false);

  const resetForm = (preserveGroupAndHowHeard = false) => {
    setFullName('');
    setPhone('');
    setEmail('');
    setGender('');
    if (!preserveGroupAndHowHeard) {
      setHowHeard(
        defaultChannel === 'visitation_team' || defaultChannel === 'group_leader'
          ? 'House-to-house / Street visitation'
          : 'Invited by a member'
      );
      setPreferredGroupName('');
    }
    setInvitedBy('');
    setPlaceOfResidence('');
    setSpecificLocation('');
    setResidentialDigitalAddress('');
    setPreferredVisitTime('');
    setPrayerRequest('');
    setVisitNotes('');
    setErrorMsg(null);
  };

  const duplicateMatch = useMemo(
    () =>
      findExistingMemberDuplicate(
        members,
        {
          fullName: fullName.trim(),
          phone: phone.trim(),
          email: email.trim(),
        },
        { context: 'visitor' }
      ),
    [members, fullName, phone, email]
  );

  const isExactDuplicate = duplicateMatch.isDuplicate && duplicateMatch.severity === 'exact';

  useEffect(() => {
    if (!isOpen) return;
    resetForm(false);
    setSavedBanner(null);
    setSavingMode(null);
    setCheckInNow(defaultChannel === 'usher_desk' && checkInEligibility.eligible);
    setShowExtendedFields(defaultChannel !== 'usher_desk');
  }, [isOpen, defaultChannel]);

  if (!isOpen) return null;

  const handleCheckInExisting = () => {
    if (!duplicateMatch.match) return;
    checkInPerson(
      duplicateMatch.match.id,
      'usher',
      95,
      `Checked in from visitor desk (already registered as ${duplicateMatch.isVisitor ? 'visitor' : 'member'})`
    );
    showToast(`${duplicateMatch.match.fullName} checked in!`);
    onClose();
  };

  const submitCapture = async (addAnother: boolean) => {
    if (savingMode !== null) return;
    const trimmedName = fullName.trim();
    const trimmedPhone = phone.trim();

    if (!trimmedName) {
      setErrorMsg('Please enter the visitor or first-timer name.');
      return;
    }
    if (trimmedPhone && trimmedPhone.replace(/\D/g, '').length < 7) {
      setErrorMsg('Please enter a valid phone number (at least 7 digits).');
      return;
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }
    if (isExactDuplicate) {
      setErrorMsg(duplicateMatch.message);
      return;
    }

    setErrorMsg(null);
    setSavedBanner(null);
    setSavingMode(addAnother ? 'another' : 'close');

    const payload: VisitorCaptureInput = {
      fullName: trimmedName,
      phone: trimmedPhone || undefined,
      email: email.trim() || undefined,
      gender: gender || undefined,
      howHeard,
      invitedBy: invitedBy.trim() || undefined,
      preferredGroupName: preferredGroupName || undefined,
      placeOfResidence: placeOfResidence.trim() || undefined,
      specificLocation: specificLocation.trim() || undefined,
      residentialDigitalAddress: residentialDigitalAddress.trim() || undefined,
      preferredVisitTime: preferredVisitTime || undefined,
      prayerRequest: prayerRequest.trim() || undefined,
      visitNotes: visitNotes.trim() || undefined,
      visitChannel: defaultChannel,
      collectedBy: currentUser?.name || undefined,
      checkInNow,
    };

    try {
      const res = await captureVisitor(payload);
      if (!res.ok) {
        setErrorMsg(res.error || 'Could not save visitor record.');
        return;
      }

      if (addAnother) {
        resetForm(true);
        setSavedBanner(
          `${trimmedName} saved! Follow-up assigned to ${res.assignedToName || 'Pastoral Care'}. Ready for next guest.`
        );
      } else {
        onClose();
      }
    } finally {
      setSavingMode(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="visitation-capture-title"
      className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
    >
      <div className="bg-white dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-t-3xl sm:rounded-3xl w-full max-w-xl max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-[#E9EBF5] dark:border-[#2D2D55] flex items-start justify-between gap-3 shrink-0 bg-[#F8F9FD] dark:bg-[#1C1C3C]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#6D5CF2]/10 dark:bg-[#6D5CF2]/20 text-[#6D5CF2] dark:text-[#9D90FF] flex items-center justify-center shrink-0">
              <UserPlus className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="visitation-capture-title"
                className="text-base sm:text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate"
              >
                {defaultChannel === 'usher_desk'
                  ? 'Register First-Time Visitor'
                  : 'Log Visitor & Visitation Data'}
              </h2>
              <p className="text-[11px] sm:text-xs text-[#666A86] dark:text-[#A9ACC8]">
                Auto-assigns pastoral follow-up within {systemSettings.firstTimerFollowupHours || 24}h
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenVisitorQr && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenVisitorQr();
                }}
                className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#9D90FF] text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90 cursor-pointer whitespace-nowrap"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">QR Card</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close visitor registration modal"
              className="w-10 h-10 rounded-xl text-[#666A86] dark:text-[#A9ACC8] hover:bg-slate-200/60 dark:hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Form Body */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitCapture(false);
          }}
          className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4"
        >
          {errorMsg && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 flex items-center gap-2 text-xs font-semibold text-rose-600 dark:text-rose-400">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {savedBanner && (
            <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{savedBanner}</span>
            </div>
          )}

          {/* Core Guest Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
                Full Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                placeholder="e.g. Sena Glover"
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                autoFocus
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
                Phone Number
              </label>
              <input
                type="tel"
                placeholder="024 123 4567"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-mono font-medium text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
              />
            </div>
          </div>

          {duplicateMatch.isDuplicate && (
            <div
              className={`px-3.5 py-2.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                isExactDuplicate
                  ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200'
                  : 'bg-[#F3F1FF] dark:bg-[#232046] border-[#6D5CF2]/30 text-[#1D1B3A] dark:text-[#E8E6FF]'
              }`}
            >
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div className="min-w-0">
                  <span className="font-bold block">
                    {isExactDuplicate
                      ? duplicateMatch.isVisitor
                        ? 'Visitor already registered'
                        : 'Already a church member'
                      : 'Possible duplicate name'}
                  </span>
                  <span className="text-[11px] opacity-90">{duplicateMatch.message}</span>
                </div>
              </div>
              {isExactDuplicate && checkInEligibility.eligible && duplicateMatch.match && (
                <button
                  type="button"
                  onClick={handleCheckInExisting}
                  className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Check In Instead</span>
                </button>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
                How did they connect with {systemSettings.churchName || 'our church'}?
              </label>
              <select
                value={howHeard}
                onChange={(e) => setHowHeard(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
              >
                {HOW_HEARD_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
                Connect to Ministry / Cell Group
              </label>
              <select
                value={preferredGroupName}
                onChange={(e) => setPreferredGroupName(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
              >
                <option value="">Welcome &amp; Visitors Team (Default)</option>
                {activeGroups.map((g) => (
                  <option key={g.id} value={g.name}>
                    {g.name} ({g.leaderName})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Toggle for Extended Visitation Details */}
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowExtendedFields((prev) => !prev)}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1C1C3C] hover:border-[#6D5CF2]/50 flex items-center justify-between text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <MapPin className="w-3.5 h-3.5 text-[#6D5CF2]" />
                <span>Residence, Landmark, Email &amp; Prayer Request</span>
              </span>
              {showExtendedFields ? (
                <ChevronUp className="w-4 h-4 text-[#666A86]" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#666A86]" />
              )}
            </button>
          </div>

          {showExtendedFields && (
            <div className="space-y-3.5 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
                    Email Address (Optional)
                  </label>
                  <input
                    type="email"
                    placeholder="guest@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
                    Gender (Optional)
                  </label>
                  <select
                    value={gender}
                    onChange={(e) =>
                      setGender(e.target.value as 'male' | 'female' | 'other' | '')
                    }
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  >
                    <option value="">Prefer not to specify</option>
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
                    Area / Place of Residence
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. East Legon, Tema Comm. 5"
                    value={placeOfResidence}
                    onChange={(e) => setPlaceOfResidence(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
                    Digital / GPS Address (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. GA-184-2291"
                    value={residentialDigitalAddress}
                    onChange={(e) => setResidentialDigitalAddress(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-mono font-medium text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
                  Nearest Landmark / Directions for Visitation
                </label>
                <input
                  type="text"
                  placeholder="e.g. White gate opposite Grace Pharmacy, 2nd junction"
                  value={specificLocation}
                  onChange={(e) => setSpecificLocation(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
                    Invited / Visited By
                  </label>
                  <input
                    type="text"
                    placeholder="Member or outreach volunteer name"
                    value={invitedBy}
                    onChange={(e) => setInvitedBy(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
                    Best Time for Follow-up Visit
                  </label>
                  <select
                    value={preferredVisitTime}
                    onChange={(e) => setPreferredVisitTime(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  >
                    <option value="">Anytime</option>
                    {VISIT_TIME_OPTIONS.filter(Boolean).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
                  Prayer Request / Pastoral Care Need
                </label>
                <textarea
                  rows={2}
                  placeholder="Share any prayer needs, family updates, or spiritual interest..."
                  value={prayerRequest}
                  onChange={(e) => setPrayerRequest(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1.5">
                  Visitation Team Notes
                </label>
                <textarea
                  rows={2}
                  placeholder="e.g. Interested in new believers class, prefers WhatsApp check-in..."
                  value={visitNotes}
                  onChange={(e) => setVisitNotes(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1D1D3D] text-xs font-medium text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                />
              </div>
            </div>
          )}

          {/* Live service check-in option */}
          <label className="flex items-start gap-3 p-3 rounded-2xl bg-[#F8F9FD] dark:bg-[#1C1C3C] border border-[#E3E5F2] dark:border-[#2D2D55] cursor-pointer">
            <input
              type="checkbox"
              checked={checkInNow}
              onChange={(e) => setCheckInNow(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded accent-[#6D5CF2] cursor-pointer"
            />
            <div className="text-xs">
              <span className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA] block">
                Check guest into current live service
              </span>
              <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                {hasScheduledService && checkInEligibility.eligible
                  ? 'Active service window is live — marks today’s attendance automatically.'
                  : 'Leave unchecked for mid-week house-to-house outreach or street visitation.'}
              </span>
            </div>
          </label>
        </form>

        {/* Footer Actions */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1C1C3C] flex flex-wrap items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={savingMode !== null}
            className="min-h-[42px] px-4 py-2 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] text-xs font-bold text-[#666A86] dark:text-[#A9ACC8] hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={savingMode !== null || isExactDuplicate}
            onClick={() => void submitCapture(true)}
            className="min-h-[42px] px-4 py-2 rounded-2xl bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#9D90FF] text-xs font-bold hover:opacity-90 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
          >
            {savingMode === 'another' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Save &amp; Add Another</span>
          </button>
          <button
            type="button"
            disabled={savingMode !== null || isExactDuplicate}
            onClick={() => void submitCapture(false)}
            className="min-h-[42px] px-5 py-2 rounded-2xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-bold shadow-md transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
          >
            {savingMode === 'close' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <HeartHandshake className="w-3.5 h-3.5" />
            )}
            <span>Save Visitor</span>
          </button>
        </div>
      </div>
    </div>
  );
};
