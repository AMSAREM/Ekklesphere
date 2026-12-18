import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Check, Loader2 } from 'lucide-react';
import { LandingHeader } from './LandingHeader';
import { LandingFooter } from './LandingFooter';
import { LandingDemoModal } from './LandingModals';
import { isSafeAppRouteTarget, type PublicLegalPage } from '../../utils/authRoute';
import type { LandingPageConfig, PublicLandingOverview } from '../../types/ekklesphere';

interface LandingLegalPageProps {
  activePage: PublicLegalPage;
  onNavigate?: (path: string) => void;
}

type DeletionScope =
  | 'full_account_and_profile'
  | 'attendance_and_geofence_logs'
  | 'communications_and_sms_logs'
  | 'member_directory_only';

const LEGAL_TABS: Array<{ id: PublicLegalPage; label: string; path: string }> = [
  { id: 'privacy', label: 'Privacy policy', path: '/privacy' },
  { id: 'terms', label: 'Terms of service', path: '/terms' },
  { id: 'data-deletion', label: 'Data deletion', path: '/data-deletion' },
];

const LEGAL_META: Record<
  PublicLegalPage,
  {
    eyebrow: string;
    titleLead: string;
    titleEmphasis: string;
    summary: string;
    updatedLabel: string;
  }
> = {
  privacy: {
    eyebrow: 'Trust and data stewardship',
    titleLead: 'Privacy policy',
    titleEmphasis: 'for congregations.',
    summary:
      'How Ekklesphere collects, isolates, processes, and safeguards member profiles, attendance records, giving receipts, and pastoral notes under Ghana Data Protection Act, 2012 (Act 843).',
    updatedLabel: 'Effective April 2026',
  },
  terms: {
    eyebrow: 'Platform agreement',
    titleLead: 'Terms of service',
    titleEmphasis: 'made clear.',
    summary:
      'The commitments between Ekklesphere, enrolled church organisations, appointed ministry stewards, and members using our attendance, care, giving, and communication tools.',
    updatedLabel: 'Updated April 2026',
  },
  'data-deletion': {
    eyebrow: 'Your rights under Act 843',
    titleLead: 'Data deletion',
    titleEmphasis: 'and account removal.',
    summary:
      'Request permanent erasure of your personal account, congregation profile, attendance check-ins, or messaging logs directly from your member portal or without signing in below.',
    updatedLabel: 'Response window: up to 30 days',
  },
};

export const LandingLegalPage: React.FC<LandingLegalPageProps> = ({ activePage, onNavigate }) => {
  const [landingConfig, setLandingConfig] = useState<LandingPageConfig | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'demo' | 'contact'>('contact');

  // Public data deletion request form state
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [churchName, setChurchName] = useState('');
  const [deletionScope, setDeletionScope] = useState<DeletionScope>('full_account_and_profile');
  const [message, setMessage] = useState('');
  const [isSubmittingDeletion, setIsSubmittingDeletion] = useState(false);
  const [deletionError, setDeletionError] = useState<string | null>(null);
  const [deletionReceipt, setDeletionReceipt] = useState<{
    referenceId: string;
    submittedAt?: string;
    email: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loadConfig = async () => {
      try {
        const res = await fetch('/api/public/landing-overview');
        if (!res.ok) return;
        const data = (await res.json()) as Partial<PublicLandingOverview>;
        if (!cancelled && data.landingConfig) {
          setLandingConfig(data.landingConfig);
        }
      } catch {
        // Fallback gracefully to default contact email
      }
    };
    loadConfig();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [activePage]);

  const handleNavigate = useCallback(
    (path: string) => {
      if (!isSafeAppRouteTarget(path)) return;
      if (onNavigate) {
        onNavigate(path);
      } else if (typeof window !== 'undefined') {
        window.location.assign(path);
      }
    },
    [onNavigate]
  );

  const handleRouteClick = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    handleNavigate(path);
  };

  const openModal = useCallback((mode: 'demo' | 'contact') => {
    setModalMode(mode);
    setIsModalOpen(true);
  }, []);

  const handleSubmitDeletion = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeletionError(null);

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();
    if (trimmedName.length < 2) {
      setDeletionError('Please enter your full name so your church steward can verify your record.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setDeletionError('Please enter a valid email address.');
      return;
    }

    setIsSubmittingDeletion(true);
    try {
      const res = await fetch('/api/public/data-deletion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: trimmedName,
          email: trimmedEmail,
          phone: phone.trim() || undefined,
          churchName: churchName.trim() || undefined,
          deletionScope,
          message: message.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeletionError(
          data?.message || 'Unable to log your data deletion request right now. Please try again.'
        );
        return;
      }
      setDeletionReceipt({
        referenceId: data?.referenceId || 'REQ-LOGGED',
        submittedAt: data?.submittedAt,
        email: trimmedEmail,
      });
    } catch {
      setDeletionError('Network error connecting to the platform server. Please try again.');
    } finally {
      setIsSubmittingDeletion(false);
    }
  };

  const contactSalesEmail = landingConfig?.contactSalesEmail || 'sales@ekklesphere.com';
  const meta = LEGAL_META[activePage];

  return (
    <div
      data-landing-legal-root
      className="min-h-dvh w-full overflow-x-clip bg-[#f7f3ec] text-[#0b1f33]"
    >
      <LandingHeader
        onNavigate={handleNavigate}
        onOpenDemo={() => openModal('demo')}
        homeHashPrefix="/"
      />

      <main aria-label={meta.titleLead} className="pb-24 pt-10 sm:pt-14">
        <div className="mx-auto max-w-[1080px] px-5 sm:px-8 lg:px-12">
          {/* Breadcrumb + quiet metadata */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#0b1f33]/10 pb-6">
            <a
              href="/"
              onClick={(e) => handleRouteClick(e, '/')}
              className="inline-flex items-center gap-2 text-xs font-semibold text-[#0b1f33]/80 transition-colors hover:text-[#9c6912]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to home</span>
            </a>

            <div className="flex flex-wrap items-center gap-2 text-xs text-[#5c6876]">
              <span>{meta.updatedLabel}</span>
              <span aria-hidden="true">·</span>
              <span>Ghana Act 843 aligned</span>
              <span aria-hidden="true">·</span>
              <span>Ekklesphere, Inc.</span>
            </div>
          </div>

          {/* Title & section switcher */}
          <header className="mt-10 sm:mt-12">
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#9c6912]">
              {meta.eyebrow}
            </p>
            <h1 className="mt-3 max-w-3xl text-4xl font-bold leading-[1.02] tracking-[-0.035em] text-[#0b1f33] sm:text-5xl [text-wrap:balance]">
              {meta.titleLead}{' '}
              <em className="font-display font-normal italic text-[#9c6912]">
                {meta.titleEmphasis}
              </em>
            </h1>
            <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#4f5c6b] sm:text-base">
              {meta.summary}
            </p>

            <nav
              aria-label="Legal documents"
              className="mt-8 inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-[#0b1f33]/12 bg-[#efe9df] p-1.5"
            >
              {LEGAL_TABS.map((tab) => {
                const isActive = activePage === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleNavigate(tab.path)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#0b1f33] text-[#fffdf9] shadow-xs'
                        : 'text-[#42505f] hover:text-[#0b1f33]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>
          </header>

          {/* Document Body */}
          {activePage === 'privacy' && (
            <article className="mt-12 space-y-8">
              <section className="rounded-2xl border border-[#0b1f33]/10 bg-[#fffdf9] p-6 sm:p-9">
                <h2 className="text-xl font-bold tracking-[-0.02em] text-[#0b1f33]">
                  01. Controller and processor stewardship
                </h2>
                <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-[#42505f]">
                  <p>
                    Each enrolled church or ministry using Ekklesphere acts as the Data Controller
                    for its own congregation directory, attendance logs, pastoral care follow-ups,
                    volunteer rotas, and giving records. Ekklesphere acts as a Data Processor on
                    behalf of that ministry and never sells, rents, or monetizes member profiles
                    for advertising.
                  </p>
                  <p>
                    Our platform workflows and member privacy controls are designed around the{' '}
                    <strong className="font-semibold text-[#0b1f33]">
                      Ghana Data Protection Act, 2012 (Act 843)
                    </strong>
                    , keeping your congregation&apos;s data purpose-bound and strictly separated by
                    church tenant.
                  </p>
                </div>
              </section>

              <section className="rounded-2xl border border-[#0b1f33]/10 bg-[#fffdf9] p-6 sm:p-9">
                <h2 className="text-xl font-bold tracking-[-0.02em] text-[#0b1f33]">
                  02. Information processed inside Ekklesphere
                </h2>
                <div className="mt-5 grid gap-6 sm:grid-cols-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#0b1f33]">
                      Directory &amp; account details
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-[#4f5c6b]">
                      Full name, email address, phone number, household or cell group links, ministry
                      departments, and role assignments managed by authorized church stewards or
                      updated by you inside your Member Portal.
                    </p>
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-[#0b1f33]">
                      Attendance &amp; campus check-in
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-[#4f5c6b]">
                      Service timestamps, kiosk/QR check-in verification, and—when a church
                      explicitly enables geofenced check-in—a one-time distance check at the moment
                      you tap check-in. Ekklesphere does not run continuous off-campus background
                      location tracking.
                    </p>
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-[#0b1f33]">
                      Stewardship &amp; giving records
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-[#4f5c6b]">
                      Contribution amounts, fund designations, timestamps, and payment gateway
                      references (such as Paystack or Mobile Money transaction IDs) for member
                      receipts. Card PANs and Mobile Money PINs are handled directly by the
                      regulated payment gateway and are never stored by Ekklesphere.
                    </p>
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-[#0b1f33]">
                      Communications &amp; pastoral care
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-[#4f5c6b]">
                      Broadcast messages, welcome SMS/email dispatches, prayer requests, and
                      pastoral care follow-up outcomes visible only to roles cleared for pastoral
                      stewardship in your church.
                    </p>
                  </div>
                </div>
              </section>

              <section className="rounded-2xl border border-[#0b1f33]/10 bg-[#fffdf9] p-6 sm:p-9">
                <h2 className="text-xl font-bold tracking-[-0.02em] text-[#0b1f33]">
                  03. Tenant isolation, security, and sub-processors
                </h2>
                <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-[#42505f]">
                  <p>
                    Every church database record is scoped by organisation ID and protected with
                    role-based access checks across Admin, Pastor, Usher, Finance, Group Leader,
                    and Member portals. Administrative actions—including privacy requests, credential
                    changes, and member imports—are recorded in security audit logs.
                  </p>
                  <p>
                    To deliver transactional emails, SMS alerts, and online giving receipts,
                    churches may connect vetted infrastructure providers such as Resend (email),
                    Arkesel (SMS), Paystack (payments), and cloud hosting partners under encrypted
                    TLS transport.
                  </p>
                </div>
              </section>

              <section className="rounded-2xl border border-[#0b1f33]/10 bg-[#fffdf9] p-6 sm:p-9">
                <h2 className="text-xl font-bold tracking-[-0.02em] text-[#0b1f33]">
                  04. Retention and your privacy rights
                </h2>
                <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-[#42505f]">
                  <p>
                    Records are retained only as long as your church maintains an active workspace
                    or as needed to satisfy financial accounting laws. Under Act 843, you have the
                    right to access, export in portable JSON format, correct, object to processing,
                    or request erasure of your personal records.
                  </p>
                </div>
                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleNavigate('/data-deletion')}
                    className="inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-[#0b1f33] px-5 py-2.5 text-xs font-bold text-[#fffdf9] transition-colors hover:bg-[#122e48] cursor-pointer"
                  >
                    <span>Open Data Deletion Controls</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <a
                    href={`mailto:${contactSalesEmail}?subject=${encodeURIComponent('Ekklesphere Privacy Inquiry')}`}
                    className="inline-flex items-center whitespace-nowrap rounded-full border border-[#0b1f33]/20 px-5 py-2.5 text-xs font-semibold text-[#0b1f33] transition-colors hover:bg-[#efe9df]"
                  >
                    Contact Privacy Desk ({contactSalesEmail})
                  </a>
                </div>
              </section>
            </article>
          )}

          {activePage === 'terms' && (
            <article className="mt-12 space-y-8">
              <section className="rounded-2xl border border-[#0b1f33]/10 bg-[#fffdf9] p-6 sm:p-9">
                <h2 className="text-xl font-bold tracking-[-0.02em] text-[#0b1f33]">
                  01. Scope and eligibility
                </h2>
                <p className="mt-3 text-[15px] leading-relaxed text-[#42505f]">
                  These Terms govern access to the Ekklesphere web application, kiosks, and member
                  portals by enrolled church organisations, appointed church administrators and staff,
                  and invited congregation members. By creating a church workspace or signing into
                  a member pass, you confirm you are authorized to act for your ministry or accept
                  access on your own behalf.
                </p>
              </section>

              <section className="rounded-2xl border border-[#0b1f33]/10 bg-[#fffdf9] p-6 sm:p-9">
                <h2 className="text-xl font-bold tracking-[-0.02em] text-[#0b1f33]">
                  02. Church workspace and steward responsibilities
                </h2>
                <ul className="mt-4 space-y-2.5 text-[15px] leading-relaxed text-[#42505f]">
                  <li>
                    <strong className="font-semibold text-[#0b1f33]">Lawful enrollment:</strong>{' '}
                    Church administrators must ensure they have consent or another lawful basis
                    before importing congregation lists or sending SMS and email broadcasts.
                  </li>
                  <li>
                    <strong className="font-semibold text-[#0b1f33]">Access hygiene:</strong>{' '}
                    Stewards are responsible for keeping temporary onboarding passwords secure,
                    assigning least-privilege roles (Pastor, Usher, Finance, Admin), and revoking
                    access promptly when staff roles change.
                  </li>
                  <li>
                    <strong className="font-semibold text-[#0b1f33]">Compliance response:</strong>{' '}
                    Churches must review and act upon member export and deletion requests surfaced
                    in their administration dashboard within statutory timelines.
                  </li>
                </ul>
              </section>

              <section className="rounded-2xl border border-[#0b1f33]/10 bg-[#fffdf9] p-6 sm:p-9">
                <h2 className="text-xl font-bold tracking-[-0.02em] text-[#0b1f33]">
                  03. Acceptable use and member passes
                </h2>
                <p className="mt-3 text-[15px] leading-relaxed text-[#42505f]">
                  Personal QR check-in passes and portal credentials are non-transferable. Users may
                  not attempt to inspect other church tenants, bypass campus check-in verification,
                  scrape member directories, upload malicious files, or transmit unsolicited spam
                  through integrated SMS or email channels.
                </p>
              </section>

              <section className="rounded-2xl border border-[#0b1f33]/10 bg-[#fffdf9] p-6 sm:p-9">
                <h2 className="text-xl font-bold tracking-[-0.02em] text-[#0b1f33]">
                  04. Trials, subscriptions, and third-party gateways
                </h2>
                <p className="mt-3 text-[15px] leading-relaxed text-[#42505f]">
                  Enrolled ministries may evaluate Ekklesphere during a 30-day workspace trial
                  before selecting an ongoing plan. When a church connects external SMS, email, or
                  payment keys (such as Arkesel, Resend, or Paystack), message delivery fees and
                  payment settlements are governed directly between the church and its chosen
                  provider.
                </p>
              </section>

              <section className="rounded-2xl border border-[#0b1f33]/10 bg-[#fffdf9] p-6 sm:p-9">
                <h2 className="text-xl font-bold tracking-[-0.02em] text-[#0b1f33]">
                  05. Export, termination, and contact
                </h2>
                <p className="mt-3 text-[15px] leading-relaxed text-[#42505f]">
                  Church organisations retain ownership of their congregation data and may export
                  records prior to closing a workspace. We may suspend accounts involved in abusive
                  traffic or security violations after notice where legally permissible. Questions
                  regarding these Terms can be sent to{' '}
                  <a
                    href={`mailto:${contactSalesEmail}`}
                    className="font-semibold text-[#0b1f33] underline underline-offset-4 hover:text-[#9c6912]"
                  >
                    {contactSalesEmail}
                  </a>
                  .
                </p>
              </section>
            </article>
          )}

          {activePage === 'data-deletion' && (
            <div className="mt-12 grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
              {/* Left Column: Self-service & Steward instructions */}
              <div className="space-y-6 lg:col-span-5">
                <section className="rounded-2xl border border-[#0b1f33]/10 bg-[#fffdf9] p-6">
                  <h2 className="text-base font-bold text-[#0b1f33]">
                    01. Signed-in Member Portal
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#4f5c6b]">
                    If you can still sign in, open your Member Portal, go to{' '}
                    <strong className="font-semibold text-[#0b1f33]">
                      Profile · Privacy &amp; Data Controls
                    </strong>
                    , download a JSON export of your records if desired, and select{' '}
                    <strong className="font-semibold text-[#0b1f33]">
                      Request Record Deletion
                    </strong>
                    .
                  </p>
                  <div className="mt-4">
                    <a
                      href="/app?auth=login"
                      onClick={(e) => handleRouteClick(e, '/app?auth=login')}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-[#9c6912] hover:underline"
                    >
                      <span>Sign in to Member Portal</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                </section>

                <section className="rounded-2xl border border-[#0b1f33]/10 bg-[#fffdf9] p-6">
                  <h2 className="text-base font-bold text-[#0b1f33]">
                    02. Direct Church Steward Request
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#4f5c6b]">
                    Because your church is the Data Controller for local congregation records, your
                    church administrator or pastor can also remove your profile directly from the
                    Member Directory and purge follow-up notes on request.
                  </p>
                </section>

                <section className="rounded-2xl border border-[#0b1f33]/10 bg-[#fffdf9] p-6">
                  <h2 className="text-base font-bold text-[#0b1f33]">
                    03. What gets erased vs. retained
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#4f5c6b]">
                    Verified deletion requests erase profile contact fields, group memberships,
                    pastoral notes, and QR/check-in identifiers within 30 days. Statutorily required
                    tax or financial payment audit references may be retained in anonymized form
                    where mandated by law.
                  </p>
                </section>
              </div>

              {/* Right Column: Public Data Deletion Request Form */}
              <section
                aria-labelledby="deletion-form-heading"
                className="rounded-2xl border border-[#0b1f33]/12 bg-[#fffdf9] p-6 sm:p-8 lg:col-span-7"
              >
                <div className="text-[11px] font-bold uppercase tracking-[0.15em] text-[#9c6912]">
                  No sign-in required
                </div>
                <h2
                  id="deletion-form-heading"
                  className="mt-2 text-2xl font-bold tracking-[-0.025em] text-[#0b1f33]"
                >
                  Submit a data deletion request
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#4f5c6b]">
                  Former members, visitors, or third-party login users can log a verifiable erasure
                  request here. You will receive an instant tracking reference ID.
                </p>

                {!deletionReceipt ? (
                  <form onSubmit={handleSubmitDeletion} noValidate className="mt-6 grid gap-4">
                    {deletionError && (
                      <div
                        role="alert"
                        className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
                      >
                        {deletionError}
                      </div>
                    )}

                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="grid gap-1.5 text-xs font-semibold text-[#0b1f33]">
                        <span>Full name *</span>
                        <input
                          type="text"
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Kwame Mensah"
                          className="h-11 rounded-lg border border-[#0b1f33]/18 bg-[#f7f3ec]/60 px-3.5 text-sm font-normal text-[#0b1f33] outline-none transition-colors focus:border-[#9c6912] focus:bg-white"
                        />
                      </label>

                      <label className="grid gap-1.5 text-xs font-semibold text-[#0b1f33]">
                        <span>Email address on record *</span>
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="member@church.org"
                          className="h-11 rounded-lg border border-[#0b1f33]/18 bg-[#f7f3ec]/60 px-3.5 text-sm font-normal text-[#0b1f33] outline-none transition-colors focus:border-[#9c6912] focus:bg-white"
                        />
                      </label>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="grid gap-1.5 text-xs font-semibold text-[#0b1f33]">
                        <span>Phone number (optional)</span>
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+233 24 000 0000"
                          className="h-11 rounded-lg border border-[#0b1f33]/18 bg-[#f7f3ec]/60 px-3.5 text-sm font-normal text-[#0b1f33] outline-none transition-colors focus:border-[#9c6912] focus:bg-white"
                        />
                      </label>

                      <label className="grid gap-1.5 text-xs font-semibold text-[#0b1f33]">
                        <span>Church or ministry name</span>
                        <input
                          type="text"
                          value={churchName}
                          onChange={(e) => setChurchName(e.target.value)}
                          placeholder="Grace Chapel International"
                          className="h-11 rounded-lg border border-[#0b1f33]/18 bg-[#f7f3ec]/60 px-3.5 text-sm font-normal text-[#0b1f33] outline-none transition-colors focus:border-[#9c6912] focus:bg-white"
                        />
                      </label>
                    </div>

                    <label className="grid gap-1.5 text-xs font-semibold text-[#0b1f33]">
                      <span>Deletion scope</span>
                      <select
                        value={deletionScope}
                        onChange={(e) => setDeletionScope(e.target.value as DeletionScope)}
                        className="h-11 rounded-lg border border-[#0b1f33]/18 bg-[#f7f3ec]/60 px-3.5 text-sm font-normal text-[#0b1f33] outline-none transition-colors focus:border-[#9c6912] focus:bg-white"
                      >
                        <option value="full_account_and_profile">
                          Complete account, member profile &amp; check-in records
                        </option>
                        <option value="attendance_and_geofence_logs">
                          Attendance &amp; campus check-in verification history only
                        </option>
                        <option value="communications_and_sms_logs">
                          SMS &amp; email delivery preferences / logs
                        </option>
                        <option value="member_directory_only">
                          Church directory listing removal
                        </option>
                      </select>
                    </label>

                    <label className="grid gap-1.5 text-xs font-semibold text-[#0b1f33]">
                      <span>Additional details (optional)</span>
                      <textarea
                        rows={3}
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        placeholder="Share any member ID, campus branch, or specific records you want removed."
                        className="rounded-lg border border-[#0b1f33]/18 bg-[#f7f3ec]/60 px-3.5 py-2.5 text-sm font-normal text-[#0b1f33] outline-none transition-colors focus:border-[#9c6912] focus:bg-white"
                      />
                    </label>

                    <div className="mt-1 flex flex-wrap items-center justify-between gap-4">
                      <p className="text-xs text-[#5c6876]">
                        Processed under Ghana Act 843 · Audited privacy queue
                      </p>
                      <button
                        type="submit"
                        disabled={isSubmittingDeletion}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-full bg-[#0b1f33] px-6 py-2.5 text-xs font-bold text-[#fffdf9] transition-colors hover:bg-[#122e48] disabled:opacity-65 cursor-pointer"
                      >
                        {isSubmittingDeletion ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            <span>Submitting request...</span>
                          </>
                        ) : (
                          <>
                            <span>Submit deletion request</span>
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div
                    role="status"
                    className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50/70 p-5 text-[#0b1f33]"
                  >
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-emerald-700 text-white">
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-[#0b1f33]">
                          Data deletion request received
                        </h3>
                        <p className="mt-1 text-xs leading-relaxed text-[#374656]">
                          Your request for{' '}
                          <strong className="font-semibold">{deletionReceipt.email}</strong> has
                          been logged in the privacy compliance queue. We verify identity with the
                          associated ministry steward and complete verified requests within 30 days.
                        </p>
                        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#4f5c6b] tabular-nums">
                          <span>
                            Reference:{' '}
                            <strong className="font-mono text-[#0b1f33]">
                              {deletionReceipt.referenceId}
                            </strong>
                          </span>
                          {deletionReceipt.submittedAt && (
                            <span>
                              Logged: {new Date(deletionReceipt.submittedAt).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setDeletionReceipt(null);
                            setMessage('');
                          }}
                          className="mt-4 inline-flex items-center rounded-full border border-[#0b1f33]/20 bg-white px-4 py-2 text-xs font-semibold text-[#0b1f33] transition-colors hover:bg-[#f7f3ec] cursor-pointer"
                        >
                          Submit another request
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </main>

      <LandingFooter
        onNavigate={handleNavigate}
        onOpenContact={() => openModal('contact')}
        contactSalesEmail={contactSalesEmail}
        homeHashPrefix="/"
      />

      <LandingDemoModal
        isOpen={isModalOpen}
        mode={modalMode}
        onClose={() => setIsModalOpen(false)}
        onNavigate={handleNavigate}
        contactSalesEmail={contactSalesEmail}
      />
    </div>
  );
};

export default LandingLegalPage;
