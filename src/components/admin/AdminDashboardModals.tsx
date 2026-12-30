import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Send,
  Check,
  Download,
  Settings,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  UserCheck,
  QrCode,
  Clock,
  Edit3,
  Trash2,
  Bell,
  FileText,
  Save,
  Mail,
  MessageSquare,
} from 'lucide-react';
import {
  ArkeselOverviewSummary,
  ChurchGroup,
  ChurchMessageTemplate,
  FollowupTask,
  Person,
  ResendOverviewSummary,
  ServiceInstance,
  SystemSettings,
} from '../../types/ekklesphere';
import {
  CHURCH_MESSAGE_TEMPLATE_CATEGORIES,
  STARTER_CHURCH_MESSAGE_TEMPLATES,
  buildDefaultServiceScheduleMessage,
  interpolateBroadcastTemplate,
} from '../../shared/messageTemplates';
import { MemberAvatar } from '../common/MemberAvatar';
import { ContactCallButton } from '../common/ContactCallButton';
import { isPastoralOfficerOrLeader } from '../../constants/portfolios';
import {
  formatFollowupDueDateLabel,
  memberMatchesChurchGroup,
  resolveFollowupAssignee,
} from '../../utils/settingsConnections';
import { computeServiceBinaryStatus } from '../../utils/serviceStatus';
import type { ServiceQrTarget } from './ServiceQrModal';
import { usePagination } from '../../hooks/usePagination';
import { PaginationBar } from '../common/PaginationBar';

function getLiveWindowPreset(): { date: string; startsAt: string; endsAt: string } {
  const now = new Date();
  const end = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = now.getFullYear();
  const mm = pad(now.getMonth() + 1);
  const dd = pad(now.getDate());
  return {
    date: `${yyyy}-${mm}-${dd}`,
    startsAt: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    endsAt: `${pad(end.getHours())}:${pad(end.getMinutes())}`,
  };
}

export interface CommunicationStatusSnapshot {
  arkeselConfigured: boolean;
  resendConfigured: boolean;
  defaultSmsSenderId: string;
  defaultFromEmail: string;
  defaultFromName: string;
}

interface ServiceNoticeDispatchResult {
  channel: 'sms' | 'email';
  ok: boolean;
  sentCount?: number;
  message: string;
}

export interface AddServiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultDate: string;
  systemSettings: SystemSettings;
  members?: Person[];
  churchGroups?: ChurchGroup[];
  communicationStatus?: CommunicationStatusSnapshot;
  customMessageTemplates?: ChurchMessageTemplate[];
  onSubmitService: (params: {
    name: string;
    date: string;
    startsAt: string;
    endsAt: string;
    expectedAttendance: number;
    dwellMinutes: number;
  }) => Promise<ServiceInstance | void>;
  onSendServiceNotice?: (params: {
    channel: 'sms' | 'email';
    audience: string;
    subject: string;
    body: string;
  }) => Promise<{ success: boolean; sentCount?: number; message: string }>;
  onOpenGatewaySettings?: () => void;
  onOpenServiceQr?: (service: ServiceQrTarget) => void;
  onNotify: (msg: string) => void;
  formatDateLabel: (isoDate?: string, includeYear?: boolean) => string;
}

const SIMPLE_EMAIL_REGEX = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export const AddServiceModal = React.memo<AddServiceModalProps>(
  ({
    isOpen,
    onClose,
    defaultDate,
    systemSettings,
    members = [],
    churchGroups = [],
    communicationStatus,
    customMessageTemplates = [],
    onSubmitService,
    onSendServiceNotice,
    onOpenGatewaySettings,
    onOpenServiceQr,
    onNotify,
    formatDateLabel,
  }) => {
    const [name, setName] = useState('Sunday Main Service');
    const [date, setDate] = useState(defaultDate);
    const [startsAt, setStartsAt] = useState('08:00');
    const [endsAt, setEndsAt] = useState('10:30');
    const [expectedAttendance, setExpectedAttendance] = useState('');
    const [dwellMinutes, setDwellMinutes] = useState(
      String(systemSettings.dwellTimeMinutes || 5)
    );
    const [isSaving, setIsSaving] = useState(false);
    const [createdService, setCreatedService] = useState<ServiceQrTarget | null>(null);

    const [notifyOnCreate, setNotifyOnCreate] = useState(false);
    const [notifySms, setNotifySms] = useState(true);
    const [notifyEmail, setNotifyEmail] = useState(false);
    const [noticeAudience, setNoticeAudience] = useState('all');
    const [noticeSubject, setNoticeSubject] = useState('');
    const [noticeBody, setNoticeBody] = useState('');
    const [isNoticeEdited, setIsNoticeEdited] = useState(false);
    const [selectedNoticeTemplateId, setSelectedNoticeTemplateId] = useState('');
    const [noticeError, setNoticeError] = useState<string | null>(null);
    const [noticeDispatchResults, setNoticeDispatchResults] = useState<
      ServiceNoticeDispatchResult[] | null
    >(null);

    const activeGroups = useMemo(
      () => churchGroups.filter((g) => g.active !== false),
      [churchGroups]
    );

    const safeAbsenteeThreshold = Math.max(1, systemSettings.absenteeThresholdServices || 2);

    const audienceMembers = useMemo(() => {
      if (noticeAudience === 'all') return members;
      if (noticeAudience === 'active')
        return members.filter((m) => (m.status || 'member') === 'member');
      if (noticeAudience === 'visitors') return members.filter((m) => m.status === 'visitor');
      if (noticeAudience === 'officers')
        return members.filter((m) => isPastoralOfficerOrLeader(m));
      if (noticeAudience === 'absent')
        return members.filter((m) => (m.consecutiveAbsences || 0) >= safeAbsenteeThreshold);
      return members.filter((m) => memberMatchesChurchGroup(m, noticeAudience));
    }, [members, noticeAudience, safeAbsenteeThreshold]);

    const reachableSmsCount = useMemo(
      () =>
        audienceMembers.filter((m) =>
          Boolean(String(m.phoneE164 || m.phoneNumber || '').trim())
        ).length,
      [audienceMembers]
    );

    const reachableEmailCount = useMemo(
      () =>
        audienceMembers.filter((m) => SIMPLE_EMAIL_REGEX.test(String(m.email || '').trim()))
          .length,
      [audienceMembers]
    );

    const defaultNoticeDraft = useMemo(
      () =>
        buildDefaultServiceScheduleMessage({
          serviceName: name,
          dateLabel: date ? formatDateLabel(date, true) : '',
          startsAt: startsAt || '08:00',
          endsAt: endsAt || '10:30',
          churchName: systemSettings.churchName,
          contactPhone: systemSettings.contactPhone,
        }),
      [
        name,
        date,
        startsAt,
        endsAt,
        formatDateLabel,
        systemSettings.churchName,
        systemSettings.contactPhone,
      ]
    );

    const availableNoticeTemplates = useMemo<ChurchMessageTemplate[]>(() => {
      const merged: ChurchMessageTemplate[] = [];
      const seenNames = new Set<string>();
      for (const tpl of customMessageTemplates) {
        merged.push(tpl);
        seenNames.add(tpl.name.trim().toLowerCase());
      }
      STARTER_CHURCH_MESSAGE_TEMPLATES.forEach((tpl, idx) => {
        if (!seenNames.has(tpl.name.trim().toLowerCase())) {
          merged.push({
            ...tpl,
            id: `starter_${idx}`,
            updatedAt: '',
          });
        }
      });
      return merged;
    }, [customMessageTemplates]);

    const smsFullPreview = useMemo(() => {
      const cleanSubj = noticeSubject.trim();
      const cleanBody = noticeBody.trim();
      if (cleanSubj && !cleanBody.startsWith(cleanSubj)) {
        return `${cleanSubj}: ${cleanBody}`;
      }
      return cleanBody;
    }, [noticeSubject, noticeBody]);

    const smsSegmentsPerRecipient = Math.max(
      1,
      Math.ceil((smsFullPreview.length || 1) / 160)
    );

    useEffect(() => {
      if (isOpen) {
        setDate(defaultDate);
        setDwellMinutes(String(systemSettings.dwellTimeMinutes || 5));
        setCreatedService(null);
        setNotifyOnCreate(false);
        setNoticeAudience('all');
        setIsNoticeEdited(false);
        setSelectedNoticeTemplateId('');
        setNoticeError(null);
        setNoticeDispatchResults(null);
        const smsReady = Boolean(communicationStatus?.arkeselConfigured);
        const emailReady = Boolean(communicationStatus?.resendConfigured);
        if (emailReady && !smsReady) {
          setNotifySms(false);
          setNotifyEmail(true);
        } else if (smsReady && !emailReady) {
          setNotifySms(true);
          setNotifyEmail(false);
        } else {
          setNotifySms(true);
          setNotifyEmail(emailReady);
        }
      }
    }, [
      isOpen,
      defaultDate,
      systemSettings.dwellTimeMinutes,
      communicationStatus?.arkeselConfigured,
      communicationStatus?.resendConfigured,
    ]);

    useEffect(() => {
      if (isOpen && !isNoticeEdited) {
        setNoticeSubject(defaultNoticeDraft.subject);
        setNoticeBody(defaultNoticeDraft.body);
      }
    }, [isOpen, isNoticeEdited, defaultNoticeDraft.subject, defaultNoticeDraft.body]);

    if (!isOpen) return null;

    const canSendNotices = Boolean(onSendServiceNotice);
    const activeChannels: Array<'sms' | 'email'> = [
      ...(notifySms ? (['sms'] as const) : []),
      ...(notifyEmail ? (['email'] as const) : []),
    ];

    const submitLabel = (() => {
      if (isSaving) {
        return notifyOnCreate && canSendNotices ? 'Saving & Sending...' : 'Saving...';
      }
      if (!notifyOnCreate || !canSendNotices) return 'Create Service';
      if (notifySms && notifyEmail) return 'Create & Send SMS/Email';
      if (notifySms) return 'Create & Send SMS';
      if (notifyEmail) return 'Create & Send Email';
      return 'Create Service';
    })();

    const handleSelectNoticeTemplate = (templateId: string) => {
      setSelectedNoticeTemplateId(templateId);
      setNoticeError(null);
      if (!templateId) {
        setIsNoticeEdited(false);
        setNoticeSubject(defaultNoticeDraft.subject);
        setNoticeBody(defaultNoticeDraft.body);
        return;
      }
      const tpl = availableNoticeTemplates.find((t) => t.id === templateId);
      if (!tpl) return;
      const dateStr = date ? formatDateLabel(date, true) : '';
      const serviceTime = [dateStr, `${startsAt || '08:00'}-${endsAt || '10:30'}`]
        .filter(Boolean)
        .join(', ');
      setNoticeSubject(
        interpolateBroadcastTemplate(tpl.subject, {
          churchName: systemSettings.churchName,
          serviceTime,
          contactPhone: systemSettings.contactPhone,
          preserveMemberPlaceholders: true,
        })
      );
      setNoticeBody(
        interpolateBroadcastTemplate(tpl.body, {
          churchName: systemSettings.churchName,
          serviceTime,
          contactPhone: systemSettings.contactPhone,
          preserveMemberPlaceholders: true,
        })
      );
      setIsNoticeEdited(true);
    };

    const handleSubmit = async () => {
      setNoticeError(null);
      if (!name.trim()) {
        onNotify('Please enter a service name');
        return;
      }
      if (!date) {
        onNotify('Please select a service date');
        return;
      }

      if (notifyOnCreate && canSendNotices) {
        if (activeChannels.length === 0) {
          setNoticeError('Select SMS, Email, or both — or turn off the notification toggle.');
          return;
        }
        if (!noticeBody.trim()) {
          setNoticeError('Enter a message body before creating and sending.');
          return;
        }
        if (notifyEmail && !noticeSubject.trim()) {
          setNoticeError('Enter an email subject line.');
          return;
        }
        if (members.length > 0 && audienceMembers.length === 0) {
          setNoticeError('No members match this audience filter.');
          return;
        }
        if (members.length > 0) {
          const hasAnyReachable =
            (notifySms && reachableSmsCount > 0) || (notifyEmail && reachableEmailCount > 0);
          if (!hasAnyReachable) {
            setNoticeError(
              'None of the members in this audience have a phone number or email for the selected channel.'
            );
            return;
          }
        }
      }

      setIsSaving(true);
      try {
        const parsedAllowance = Number(dwellMinutes);
        const created = await onSubmitService({
          name: name.trim(),
          date,
          startsAt: startsAt || '08:00',
          endsAt: endsAt || '10:30',
          expectedAttendance: Number(expectedAttendance) || 0,
          dwellMinutes:
            Number.isFinite(parsedAllowance) && parsedAllowance >= 0
              ? parsedAllowance
              : systemSettings.dwellTimeMinutes ?? 5,
        });

        let dispatchResults: ServiceNoticeDispatchResult[] | null = null;
        if (created && created.id && notifyOnCreate && onSendServiceNotice && activeChannels.length > 0) {
          const cleanSubject = noticeSubject.trim() || defaultNoticeDraft.subject;
          const cleanBody = noticeBody.trim();
          const results: ServiceNoticeDispatchResult[] = [];
          for (const ch of activeChannels) {
            try {
              const res = await onSendServiceNotice({
                channel: ch,
                audience: noticeAudience,
                subject: cleanSubject,
                body: cleanBody,
              });
              results.push({
                channel: ch,
                ok: Boolean(res?.success),
                sentCount: res?.sentCount,
                message:
                  res?.message ||
                  (res?.success
                    ? `${ch.toUpperCase()} sent successfully.`
                    : `${ch.toUpperCase()} delivery failed.`),
              });
            } catch (sendErr: any) {
              results.push({
                channel: ch,
                ok: false,
                message: sendErr?.message || `Could not send ${ch.toUpperCase()} notice.`,
              });
            }
          }
          dispatchResults = results;
          setNoticeDispatchResults(results);
        }

        if (created && created.id && (onOpenServiceQr || dispatchResults)) {
          setCreatedService({
            id: created.id,
            name: created.name,
            date: created.date,
            startsAt: created.startsAt,
            endsAt: created.endsAt,
            dwellMinutes: created.dwellMinutes,
            status: created.status,
          });
        } else {
          onClose();
        }
      } catch (err: any) {
        onNotify(err?.message || 'Could not schedule service');
      } finally {
        setIsSaving(false);
      }
    };

    const hasFailedNotice = Boolean(noticeDispatchResults?.some((r) => !r.ok));

    return (
      <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
        <div
          className={`bg-white dark:bg-[#1D1D3D] rounded-2xl sm:rounded-3xl ${
            notifyOnCreate && !createdService ? 'max-w-lg' : 'max-w-md'
          } w-full p-5 sm:p-6 shadow-xl border border-[#E9EBF5] dark:border-[#2D2D55] max-h-[90dvh] overflow-y-auto transition-all`}
        >
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
              {createdService ? 'Service Scheduled' : 'Schedule New Service'}
            </h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close schedule service modal"
              className="text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {createdService ? (
            <div className="space-y-4 text-xs">
              <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/60 space-y-1.5">
                <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{createdService.name} is ready for check-ins</span>
                </div>
                <p className="text-[#5B5F7A] dark:text-[#A9ACC8] tabular-nums">
                  {formatDateLabel(createdService.date, true)} · {createdService.startsAt}–
                  {createdService.endsAt} (+{createdService.dwellMinutes ?? 5} min allowance)
                </p>
              </div>

              {noticeDispatchResults && noticeDispatchResults.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
                    Notification Delivery
                  </p>
                  {noticeDispatchResults.map((res) => (
                    <div
                      key={res.channel}
                      className={`p-3 rounded-xl border flex items-start gap-2 ${
                        res.ok
                          ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/50 text-emerald-800 dark:text-emerald-200'
                          : 'bg-amber-50 dark:bg-amber-950/25 border-amber-200 dark:border-amber-800/50 text-amber-800 dark:text-amber-200'
                      }`}
                    >
                      {res.ok ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-bold flex items-center gap-1.5">
                          <span className="uppercase">{res.channel}</span>
                          {res.ok && typeof res.sentCount === 'number' && (
                            <span className="tabular-nums font-semibold opacity-90">
                              · {res.sentCount} sent
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] leading-relaxed opacity-90">{res.message}</p>
                      </div>
                    </div>
                  ))}
                  {hasFailedNotice && onOpenGatewaySettings && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenGatewaySettings();
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer"
                    >
                      <Settings className="w-3 h-3" />
                      <span>Check SMS & Email Gateway Settings</span>
                    </button>
                  )}
                </div>
              )}

              {onOpenServiceQr && (
                <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] leading-relaxed">
                  Open the signed Check-In QR poster right away to project on screen, print for entrance desks, or share the check-in link with members.
                </p>
              )}
              <div className="flex flex-wrap gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-bold text-[#666A86] dark:text-[#A9ACC8] cursor-pointer"
                >
                  Done
                </button>
                {onOpenServiceQr && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = createdService;
                      onClose();
                      onOpenServiceQr(target);
                    }}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Open Check-In QR</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-3 text-xs">
                <div>
                  <label
                    htmlFor="new-service-name"
                    className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]"
                  >
                    Service Name
                  </label>
                  <input
                    id="new-service-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Sunday First Service"
                    className="w-full min-h-[44px] p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="new-service-date"
                      className="block font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]"
                    >
                      Service Date
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const preset = getLiveWindowPreset();
                        setDate(preset.date);
                        setStartsAt(preset.startsAt);
                        setEndsAt(preset.endsAt);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer"
                    >
                      <Clock className="w-3 h-3" />
                      <span>Set Live Now (+2h)</span>
                    </button>
                  </div>
                  <input
                    id="new-service-date"
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full min-h-[44px] p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="new-service-start"
                      className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]"
                    >
                      Start Time
                    </label>
                    <input
                      id="new-service-start"
                      type="time"
                      value={startsAt}
                      onChange={(e) => setStartsAt(e.target.value)}
                      className="w-full min-h-[44px] p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="new-service-end"
                      className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]"
                    >
                      End Time
                    </label>
                    <input
                      id="new-service-end"
                      type="time"
                      value={endsAt}
                      onChange={(e) => setEndsAt(e.target.value)}
                      className="w-full min-h-[44px] p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="new-service-expected"
                      className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]"
                    >
                      Expected Attendance
                    </label>
                    <input
                      id="new-service-expected"
                      type="number"
                      min="0"
                      value={expectedAttendance}
                      onChange={(e) => setExpectedAttendance(e.target.value)}
                      placeholder="Optional"
                      className="w-full min-h-[44px] p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="new-service-dwell"
                      className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]"
                    >
                      Allowance Duration (Min)
                    </label>
                    <input
                      id="new-service-dwell"
                      type="number"
                      min="0"
                      value={dwellMinutes}
                      onChange={(e) => setDwellMinutes(e.target.value)}
                      className="w-full min-h-[44px] p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                    />
                  </div>
                </div>
                <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] block leading-relaxed">
                  Scheduled for{' '}
                  <strong className="text-[#1D1B3A] dark:text-[#F2F2FA]">
                    {formatDateLabel(date, true)}
                  </strong>{' '}
                  · Status is <strong className="text-emerald-600 dark:text-emerald-400">Live</strong> from{' '}
                  {startsAt || '08:00'} until {endsAt || '10:30'} plus{' '}
                  {dwellMinutes === '' ? systemSettings.dwellTimeMinutes : dwellMinutes} min allowance, and{' '}
                  <strong className="text-[#1D1B3A] dark:text-[#F2F2FA]">Closed</strong> outside that window.
                </span>

                {canSendNotices && (
                  <div className="pt-2 border-t border-[#E9EBF5] dark:border-[#2D2D55] space-y-3">
                    <label className="flex items-start justify-between gap-3 cursor-pointer select-none">
                      <div className="space-y-0.5 min-w-0">
                        <span className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA] flex items-center gap-1.5">
                          <Send className="w-3.5 h-3.5 text-[#6D5CF2] dark:text-[#9D90FF]" />
                          <span>Notify members via SMS / Email</span>
                        </span>
                        <span className="block text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                          Send an invitation right after this service is scheduled.
                        </span>
                      </div>
                      <input
                        id="new-service-notify-toggle"
                        type="checkbox"
                        checked={notifyOnCreate}
                        onChange={(e) => {
                          setNotifyOnCreate(e.target.checked);
                          setNoticeError(null);
                        }}
                        className="mt-0.5 h-4 w-4 rounded accent-[#6D5CF2] cursor-pointer shrink-0"
                      />
                    </label>

                    {notifyOnCreate && (
                      <div className="p-3.5 rounded-2xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] space-y-3">
                        {noticeError && (
                          <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-[11px] text-rose-700 dark:text-rose-300 flex items-start gap-1.5">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{noticeError}</span>
                          </div>
                        )}

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                              Channels
                            </span>
                            {onOpenGatewaySettings && (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenGatewaySettings();
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer"
                              >
                                <Settings className="w-3 h-3" />
                                <span>Gateways</span>
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              aria-pressed={notifySms}
                              onClick={() => {
                                setNotifySms((prev) => !prev);
                                setNoticeError(null);
                              }}
                              className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                                notifySms
                                  ? 'bg-[#6D5CF2]/10 border-[#6D5CF2] text-[#1D1B3A] dark:text-[#F2F2FA]'
                                  : 'bg-white dark:bg-[#1D1D3D] border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-bold inline-flex items-center gap-1.5">
                                  <MessageSquare className="w-3.5 h-3.5" />
                                  <span>SMS</span>
                                </span>
                                <span className="text-[10px] font-bold tabular-nums">
                                  {reachableSmsCount}
                                </span>
                              </div>
                              <p
                                className={`mt-1 text-[10px] font-medium ${
                                  communicationStatus?.arkeselConfigured
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {communicationStatus?.arkeselConfigured
                                  ? 'Arkesel ready'
                                  : 'Gateway key needed'}
                              </p>
                            </button>

                            <button
                              type="button"
                              aria-pressed={notifyEmail}
                              onClick={() => {
                                setNotifyEmail((prev) => !prev);
                                setNoticeError(null);
                              }}
                              className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                                notifyEmail
                                  ? 'bg-[#6D5CF2]/10 border-[#6D5CF2] text-[#1D1B3A] dark:text-[#F2F2FA]'
                                  : 'bg-white dark:bg-[#1D1D3D] border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-bold inline-flex items-center gap-1.5">
                                  <Mail className="w-3.5 h-3.5" />
                                  <span>Email</span>
                                </span>
                                <span className="text-[10px] font-bold tabular-nums">
                                  {reachableEmailCount}
                                </span>
                              </div>
                              <p
                                className={`mt-1 text-[10px] font-medium ${
                                  communicationStatus?.resendConfigured
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {communicationStatus?.resendConfigured
                                  ? 'Email ready'
                                  : 'Unavailable'}
                              </p>
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label
                              htmlFor="new-service-notice-audience"
                              className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]"
                            >
                              Audience
                            </label>
                            <select
                              id="new-service-notice-audience"
                              value={noticeAudience}
                              onChange={(e) => {
                                setNoticeAudience(e.target.value);
                                setNoticeError(null);
                              }}
                              className="w-full min-h-[40px] px-2.5 py-2 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA]"
                            >
                              <option value="all">All Members & Visitors ({members.length})</option>
                              <option value="active">Active Members</option>
                              <option value="visitors">Visitors</option>
                              <option value="officers">Officers & Leaders</option>
                              <option value="absent">
                                Absent ({safeAbsenteeThreshold}+ services)
                              </option>
                              {activeGroups.map((group) => (
                                <option key={group.id} value={group.name}>
                                  {group.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label
                              htmlFor="new-service-notice-template"
                              className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]"
                            >
                              Template
                            </label>
                            <select
                              id="new-service-notice-template"
                              value={selectedNoticeTemplateId}
                              onChange={(e) => handleSelectNoticeTemplate(e.target.value)}
                              className="w-full min-h-[40px] px-2.5 py-2 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA]"
                            >
                              <option value="">Auto service invitation</option>
                              {availableNoticeTemplates.map((tpl) => (
                                <option key={tpl.id} value={tpl.id}>
                                  {tpl.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div>
                          <label
                            htmlFor="new-service-notice-subject"
                            className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]"
                          >
                            {notifySms && notifyEmail
                              ? 'Email Subject / SMS Header'
                              : notifyEmail
                              ? 'Email Subject'
                              : 'SMS Header'}
                          </label>
                          <input
                            id="new-service-notice-subject"
                            type="text"
                            value={noticeSubject}
                            onChange={(e) => {
                              setNoticeSubject(e.target.value);
                              setIsNoticeEdited(true);
                              setNoticeError(null);
                            }}
                            placeholder="Sunday Service"
                            className="w-full min-h-[40px] px-2.5 py-2 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA]"
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label
                              htmlFor="new-service-notice-body"
                              className="block font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]"
                            >
                              Message
                            </label>
                            {isNoticeEdited && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedNoticeTemplateId('');
                                  setIsNoticeEdited(false);
                                  setNoticeSubject(defaultNoticeDraft.subject);
                                  setNoticeBody(defaultNoticeDraft.body);
                                }}
                                className="text-[10px] font-bold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer"
                              >
                                Reset to service details
                              </button>
                            )}
                          </div>
                          <textarea
                            id="new-service-notice-body"
                            rows={3}
                            value={noticeBody}
                            onChange={(e) => {
                              setNoticeBody(e.target.value);
                              setIsNoticeEdited(true);
                              setNoticeError(null);
                            }}
                            className="w-full p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] resize-none leading-relaxed"
                          />
                          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#666A86] dark:text-[#A9ACC8]">
                            <span>
                              {'{{firstName}}'} personalizes per recipient on send.
                            </span>
                            {notifySms && (
                              <span className="tabular-nums font-semibold">
                                {smsFullPreview.length} chars · {smsSegmentsPerRecipient} SMS segment
                                {smsSegmentsPerRecipient === 1 ? '' : 's'}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="flex gap-2 mt-6">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-bold text-[#666A86] dark:text-[#A9ACC8] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleSubmit}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-bold disabled:opacity-60 cursor-pointer inline-flex items-center justify-center gap-1.5"
                >
                  {notifyOnCreate && canSendNotices && <Send className="w-3.5 h-3.5" />}
                  <span>{submitLabel}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }
);

export interface EditableServiceTarget {
  id: string;
  name: string;
  date?: string;
  startsAt: string;
  endsAt: string;
  expectedAttendance: number;
  dwellMinutes?: number;
  startTimeIso?: string;
  endTimeIso?: string;
  manualClosed?: boolean;
  status: 'live' | 'closed';
}

export interface EditServiceModalProps {
  isOpen: boolean;
  service: EditableServiceTarget | null;
  defaultAllowanceMinutes: number;
  onClose: () => void;
  onSaveService: (
    serviceId: string,
    updates: {
      name: string;
      date: string;
      startsAt: string;
      endsAt: string;
      expectedAttendance: number;
      dwellMinutes: number;
      status?: 'live' | 'closed';
    }
  ) => Promise<void>;
  onOpenServiceQr?: (service: ServiceQrTarget) => void;
  onDeleteService?: (serviceId: string) => Promise<void> | void;
  onNotify: (msg: string) => void;
  formatDateLabel: (isoDate?: string, includeYear?: boolean) => string;
}

export const EditServiceModal = React.memo<EditServiceModalProps>(
  ({
    isOpen,
    service,
    defaultAllowanceMinutes,
    onClose,
    onSaveService,
    onOpenServiceQr,
    onDeleteService,
    onNotify,
    formatDateLabel,
  }) => {
    const [name, setName] = useState('');
    const [date, setDate] = useState('');
    const [startsAt, setStartsAt] = useState('08:00');
    const [endsAt, setEndsAt] = useState('10:30');
    const [expectedAttendance, setExpectedAttendance] = useState('');
    const [dwellMinutes, setDwellMinutes] = useState('5');
    const [statusMode, setStatusMode] = useState<'auto' | 'closed'>('auto');
    const [isSaving, setIsSaving] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);

    useEffect(() => {
      if (isOpen && service) {
        setName(service.name || '');
        setDate(service.date || new Date().toISOString().split('T')[0]);
        setStartsAt(service.startsAt || '08:00');
        setEndsAt(service.endsAt || '10:30');
        setExpectedAttendance(
          service.expectedAttendance > 0 ? String(service.expectedAttendance) : ''
        );
        setDwellMinutes(String(service.dwellMinutes ?? defaultAllowanceMinutes ?? 5));
        const isInWindowIfActive =
          computeServiceBinaryStatus({
            date: service.date,
            startsAt: service.startsAt,
            endsAt: service.endsAt,
            startTimeIso: service.startTimeIso,
            endTimeIso: service.endTimeIso,
            allowanceMinutes: service.dwellMinutes ?? defaultAllowanceMinutes ?? 5,
            rawStatus: 'active',
          }) === 'live';
        const isForceClosed =
          typeof service.manualClosed === 'boolean'
            ? service.manualClosed
            : service.status === 'closed' && isInWindowIfActive;
        setStatusMode(isForceClosed ? 'closed' : 'auto');
        setConfirmDelete(false);
        setIsDeleting(false);
      }
    }, [isOpen, service, defaultAllowanceMinutes]);

    if (!isOpen || !service) return null;

    const handleSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!name.trim()) {
        onNotify('Please enter a service name');
        return;
      }
      if (!date) {
        onNotify('Please select a service date');
        return;
      }
      const parsedAllowance = Math.max(0, Number(dwellMinutes) || 0);
      setIsSaving(true);
      try {
        await onSaveService(service.id, {
          name: name.trim(),
          date,
          startsAt: startsAt || '08:00',
          endsAt: endsAt || '10:30',
          expectedAttendance: Math.max(0, Number(expectedAttendance) || 0),
          dwellMinutes: parsedAllowance,
          status: statusMode === 'closed' ? 'closed' : 'live',
        });
        onClose();
      } catch (err: any) {
        onNotify(err?.message || 'Could not update service');
      } finally {
        setIsSaving(false);
      }
    };

    return (
      <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#1D1D3D] rounded-2xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-xl border border-[#E9EBF5] dark:border-[#2D2D55] max-h-[90dvh] overflow-y-auto"
        >
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                Edit Service Window &amp; Allowance
              </h3>
              <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                Service status is strictly Live or Closed based on time set + allowance duration.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close edit service modal"
              className="text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label
                htmlFor="edit-service-name"
                className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                Service Name
              </label>
              <input
                id="edit-service-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full min-h-[44px] p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="edit-service-date"
                  className="block font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  Service Date
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const preset = getLiveWindowPreset();
                    setDate(preset.date);
                    setStartsAt(preset.startsAt);
                    setEndsAt(preset.endsAt);
                    setStatusMode('auto');
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer"
                >
                  <Clock className="w-3 h-3" />
                  <span>Set Live Now (+2h)</span>
                </button>
              </div>
              <input
                id="edit-service-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full min-h-[44px] p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="edit-service-start"
                  className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  Start Time
                </label>
                <input
                  id="edit-service-start"
                  type="time"
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                />
              </div>
              <div>
                <label
                  htmlFor="edit-service-end"
                  className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  End Time
                </label>
                <input
                  id="edit-service-end"
                  type="time"
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="edit-service-expected"
                  className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  Expected Attendance
                </label>
                <input
                  id="edit-service-expected"
                  type="number"
                  min="0"
                  value={expectedAttendance}
                  onChange={(e) => setExpectedAttendance(e.target.value)}
                  placeholder="Optional"
                  className="w-full min-h-[44px] p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                />
              </div>
              <div>
                <label
                  htmlFor="edit-service-dwell"
                  className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  Allowance Duration (Min)
                </label>
                <input
                  id="edit-service-dwell"
                  type="number"
                  min="0"
                  value={dwellMinutes}
                  onChange={(e) => setDwellMinutes(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums"
                />
              </div>
            </div>

            <div>
              <span className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Register Status Rule
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setStatusMode('auto')}
                  className={`py-2 px-3 rounded-xl border font-semibold cursor-pointer transition-colors ${
                    statusMode === 'auto'
                      ? 'bg-[#6D5CF2] border-[#6D5CF2] text-white'
                      : 'bg-slate-50 dark:bg-black/20 border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]'
                  }`}
                >
                  Live (By Window)
                </button>
                <button
                  type="button"
                  onClick={() => setStatusMode('closed')}
                  className={`py-2 px-3 rounded-xl border font-semibold cursor-pointer transition-colors ${
                    statusMode === 'closed'
                      ? 'bg-[#1D1B3A] dark:bg-white text-white dark:text-[#1D1B3A] border-transparent'
                      : 'bg-slate-50 dark:bg-black/20 border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]'
                  }`}
                >
                  Force Closed
                </button>
              </div>
            </div>

            <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] block leading-relaxed tabular-nums">
              {formatDateLabel(date, true)} · {startsAt}–{endsAt} (+{Math.max(0, Number(dwellMinutes) || 0)} min allowance). Outside this window, or when Force Closed, status displays as Closed.
            </span>
          </div>

          <div className="flex flex-wrap gap-2 mt-6">
            {onOpenServiceQr && (
              <button
                type="button"
                onClick={() => {
                  const target: ServiceQrTarget = {
                    id: service.id,
                    name: name.trim() || service.name,
                    date,
                    startsAt,
                    endsAt,
                    dwellMinutes: Math.max(0, Number(dwellMinutes) || 0),
                    status: statusMode === 'closed' ? 'closed' : 'live',
                  };
                  onClose();
                  onOpenServiceQr(target);
                }}
                className="py-2.5 px-3 rounded-xl bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#9D90FF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>Check-In QR</span>
              </button>
            )}
            {onDeleteService && (
              confirmDelete ? (
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={async () => {
                    setIsDeleting(true);
                    try {
                      await onDeleteService(service.id);
                      onClose();
                    } finally {
                      setIsDeleting(false);
                      setConfirmDelete(false);
                    }
                  }}
                  className="py-2.5 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isDeleting ? 'Deleting...' : 'Confirm Delete'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="py-2.5 px-3 rounded-xl border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              )
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-bold text-[#666A86] dark:text-[#A9ACC8] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || isDeleting}
              className="flex-1 py-2.5 rounded-xl bg-[#6D5CF2] text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
            >
              {isSaving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    );
  }
);

export interface BroadcastModalProps {
  isOpen: boolean;
  onClose: () => void;
  members: Person[];
  churchGroups: ChurchGroup[];
  churchName?: string;
  contactPhone?: string;
  serviceStartsAt: string;
  absenteeThresholdServices?: number;
  smsGatewayProvider?: string;
  smsSenderId?: string;
  emailFromAddress?: string;
  emailSenderName?: string;
  enablePushNotifications?: boolean;
  customMessageTemplates?: ChurchMessageTemplate[];
  communicationStatus?: CommunicationStatusSnapshot;
  arkeselOverview?: ArkeselOverviewSummary | null;
  onRefreshArkeselOverview?: () => void;
  resendOverview?: ResendOverviewSummary | null;
  onRefreshResendOverview?: () => void;
  onSendBroadcast?: (params: {
    channel: 'push' | 'sms' | 'email';
    audience: string;
    subject: string;
    body: string;
  }) => Promise<{ success: boolean; sentCount?: number; message: string }>;
  onSaveMessageTemplate?: (
    template: ChurchMessageTemplate
  ) => Promise<boolean> | boolean | Promise<void> | void;
  onOpenGatewaySettings?: () => void;
  onOpenTemplateSettings?: () => void;
  onOpenPilotCredentialSms?: () => void;
  initialDraft?: { subject: string; body: string; audience?: string } | null;
  onNotify: (msg: string) => void;
}

export const BroadcastModal = React.memo<BroadcastModalProps>(
  ({
    isOpen,
    onClose,
    members,
    churchGroups,
    churchName,
    contactPhone,
    serviceStartsAt,
    absenteeThresholdServices = 2,
    smsGatewayProvider,
    smsSenderId,
    emailFromAddress,
    emailSenderName,
    enablePushNotifications = true,
    customMessageTemplates = [],
    communicationStatus,
    arkeselOverview,
    onRefreshArkeselOverview,
    resendOverview,
    onRefreshResendOverview,
    onSendBroadcast,
    onSaveMessageTemplate,
    onOpenGatewaySettings,
    onOpenTemplateSettings,
    onOpenPilotCredentialSms,
    initialDraft,
    onNotify,
  }) => {
    const [channel, setChannel] = useState<'push' | 'sms' | 'email'>('push');
    const [audience, setAudience] = useState('all');
    const [subject, setSubject] = useState('Service Reminder');
    const [body, setBody] = useState('');
    const [selectedTemplateId, setSelectedTemplateId] = useState('');
    const [showSaveTemplateInput, setShowSaveTemplateInput] = useState(false);
    const [newTemplateName, setNewTemplateName] = useState('');
    const [isSavingTemplate, setIsSavingTemplate] = useState(false);
    const [templateSaveError, setTemplateSaveError] = useState<string | null>(null);
    const [isSending, setIsSending] = useState(false);
    const [sendError, setSendError] = useState<string | null>(null);

    useEffect(() => {
      if (isOpen) {
        setSendError(null);
        setIsSending(false);
        setSelectedTemplateId('');
        setShowSaveTemplateInput(false);
        setNewTemplateName('');
        setTemplateSaveError(null);
        if (initialDraft) {
          setSubject(initialDraft.subject);
          setBody(initialDraft.body);
          if (initialDraft.audience) setAudience(initialDraft.audience);
        } else {
          setSubject('Service Reminder');
          setBody(
            `Welcome to ${churchName || 'church'}! Service begins at ${serviceStartsAt}. If you have auto check-in enabled, your arrival will be marked automatically.`
          );
        }
      }
    }, [isOpen, churchName, serviceStartsAt, initialDraft]);

    if (!isOpen) return null;

    const safeThreshold = Math.max(1, absenteeThresholdServices || 2);
    const activeGroups = churchGroups.filter((g) => g.active !== false);
    const activeMembersCount = members.filter(
      (m) => (m.status || 'member') === 'member'
    ).length;
    const inactiveMembersCount = members.filter((m) => m.status === 'inactive').length;
    const backslidersCount = members.filter((m) => m.status === 'backslider').length;
    const stoppedChurchCount = members.filter((m) => m.status === 'stopped').length;
    const absentMembersCount = members.filter((m) => (m.consecutiveAbsences || 0) >= safeThreshold).length;
    const visitorsCount = members.filter((m) => m.status === 'visitor').length;
    const officersCount = members.filter((m) => isPastoralOfficerOrLeader(m)).length;

    const getAudienceMembers = (): Person[] => {
      if (audience === 'all') return members;
      if (audience === 'active') return members.filter((m) => (m.status || 'member') === 'member');
      if (audience === 'inactive') return members.filter((m) => m.status === 'inactive');
      if (audience === 'backsliders') return members.filter((m) => m.status === 'backslider');
      if (audience === 'stopped') return members.filter((m) => m.status === 'stopped');
      if (audience === 'absent')
        return members.filter((m) => (m.consecutiveAbsences || 0) >= safeThreshold);
      if (audience === 'visitors') return members.filter((m) => m.status === 'visitor');
      if (audience === 'officers') return members.filter((m) => isPastoralOfficerOrLeader(m));
      return members.filter((m) => memberMatchesChurchGroup(m, audience));
    };

    const audienceMembers = getAudienceMembers();
    const recipientCount = audienceMembers.length;
    const validEmailCount = audienceMembers.filter((m) =>
      /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(String(m.email || '').trim())
    ).length;

    const effectiveSenderId =
      smsSenderId || communicationStatus?.defaultSmsSenderId || 'EKKLESPHERE';
    const effectiveFromEmail =
      emailFromAddress ||
      resendOverview?.fromEmail ||
      communicationStatus?.defaultFromEmail ||
      'contact@ekklesphere.xyz';
    const effectiveFromName =
      emailSenderName || churchName || communicationStatus?.defaultFromName || 'Church Office';
    const smsFullText =
      subject.trim() && !body.trim().startsWith(subject.trim())
        ? `${subject.trim()}: ${body.trim()}`
        : body.trim();
    const smsSegmentsPerRecipient = Math.max(1, Math.ceil((smsFullText.length || 1) / 160));
    const estimatedSmsCredits = recipientCount * smsSegmentsPerRecipient;
    const arkeselCreditsRemaining = arkeselOverview?.balance?.smsCredits ?? null;
    const isInsufficientSmsCredits =
      channel === 'sms' &&
      arkeselCreditsRemaining !== null &&
      estimatedSmsCredits > arkeselCreditsRemaining;

    const handleSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (isSending) return;
      setSendError(null);

      if (channel === 'push' && !enablePushNotifications) {
        const msg =
          'Push broadcasts are paused in System Settings → Gateways. Switch to SMS/Email or re-enable Push.';
        setSendError(msg);
        onNotify(msg);
        return;
      }

      if (!body.trim()) {
        setSendError('Please enter a message body before sending.');
        return;
      }

      if (recipientCount === 0) {
        setSendError('No members match this audience filter.');
        return;
      }

      if (onSendBroadcast) {
        setIsSending(true);
        try {
          const result = await onSendBroadcast({
            channel,
            audience,
            subject: subject.trim() || 'Church Notice',
            body: body.trim(),
          });
          if (!result.success) {
            setSendError(result.message || 'Broadcast delivery failed.');
            return;
          }
          onClose();
        } finally {
          setIsSending(false);
        }
        return;
      }

      const routeHint =
        channel === 'sms'
          ? ` via ${smsGatewayProvider || 'Arkesel SMS'} (${effectiveSenderId})`
          : channel === 'email'
          ? ` via Email (${effectiveFromName})`
          : '';
      onNotify(
        `Broadcast queued via ${channel.toUpperCase()}${routeHint} to ${recipientCount} recipient${recipientCount === 1 ? '' : 's'} (${audience}).`
      );
      onClose();
    };

    const handleSelectTemplate = (templateId: string) => {
      setSelectedTemplateId(templateId);
      setSendError(null);
      if (!templateId) return;
      const tpl = customMessageTemplates.find((t) => t.id === templateId);
      if (!tpl) return;
      setSubject(
        interpolateBroadcastTemplate(tpl.subject, {
          churchName,
          serviceTime: serviceStartsAt,
          contactPhone,
          preserveMemberPlaceholders: true,
        })
      );
      setBody(
        interpolateBroadcastTemplate(tpl.body, {
          churchName,
          serviceTime: serviceStartsAt,
          contactPhone,
          preserveMemberPlaceholders: true,
        })
      );
      if (tpl.channel === 'push' || tpl.channel === 'sms' || tpl.channel === 'email') {
        setChannel(tpl.channel);
      }
      if (tpl.audience) {
        const builtInAudiences = new Set([
          'all',
          'active',
          'officers',
          'absent',
          'visitors',
          'inactive',
          'backsliders',
          'stopped',
        ]);
        if (
          builtInAudiences.has(tpl.audience) ||
          activeGroups.some((g) => g.name === tpl.audience)
        ) {
          setAudience(tpl.audience);
        }
      }
    };

    const handleSaveAsTemplate = async () => {
      if (!onSaveMessageTemplate) return;
      const cleanName = newTemplateName.trim().replace(/\s+/g, ' ');
      const cleanBody = body.trim();
      if (!cleanName) {
        setTemplateSaveError('Enter a name for this template.');
        return;
      }
      if (!cleanBody) {
        setTemplateSaveError('Enter a message body before saving as a template.');
        return;
      }
      const slug = cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 32);
      const nextTemplate: ChurchMessageTemplate = {
        id: `tpl_${slug || 'church'}_${Date.now().toString(36)}`,
        name: cleanName.slice(0, 80),
        category: 'announcement',
        channel,
        audience,
        subject: (subject.trim() || cleanName).slice(0, 160),
        body: cleanBody.slice(0, 1500),
        updatedAt: new Date().toISOString(),
      };
      setIsSavingTemplate(true);
      setTemplateSaveError(null);
      try {
        const result = await onSaveMessageTemplate(nextTemplate);
        if (result === false) {
          setTemplateSaveError('Could not save template. Please try again.');
          return;
        }
        setSelectedTemplateId(nextTemplate.id);
        setShowSaveTemplateInput(false);
        setNewTemplateName('');
      } finally {
        setIsSavingTemplate(false);
      }
    };

    return (
      <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#1D1D3D] rounded-2xl sm:rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-xl border border-[#E9EBF5] dark:border-[#2D2D55] max-h-[90dvh] overflow-y-auto"
        >
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
              Message Members
            </h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close message modal"
              className="text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {sendError && (
            <div className="mb-3 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{sendError}</span>
            </div>
          )}

          <div className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Delivery Channel
              </label>
              <div className="flex gap-2">
                {(['push', 'sms', 'email'] as const).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => {
                      setChannel(ch);
                      setSendError(null);
                    }}
                    className={`flex-1 py-2 rounded-xl font-bold uppercase transition-all cursor-pointer ${
                      channel === ch
                        ? 'bg-[#6D5CF2] text-white'
                        : 'bg-slate-100 dark:bg-black/20 text-[#666A86] dark:text-[#A9ACC8]'
                    }`}
                  >
                    {ch}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  {channel === 'sms' ? (
                    <>
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-bold text-[10px] ${
                          communicationStatus?.arkeselConfigured
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {communicationStatus?.arkeselConfigured ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <AlertCircle className="w-3 h-3" />
                        )}
                        {communicationStatus?.arkeselConfigured ? 'Arkesel API Ready' : 'Key Needed'}
                      </span>
                      <span className="truncate">
                        {smsGatewayProvider || 'Arkesel SMS'} · Sender: {effectiveSenderId}
                      </span>
                    </>
                  ) : channel === 'email' ? (
                    <>
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-bold text-[10px] ${
                          communicationStatus?.resendConfigured
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {communicationStatus?.resendConfigured ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <AlertCircle className="w-3 h-3" />
                        )}
                        {communicationStatus?.resendConfigured ? 'Email Ready' : 'Unavailable'}
                      </span>
                      <span className="truncate">
                        {effectiveFromName} ({effectiveFromEmail})
                      </span>
                    </>
                  ) : (
                    <span>
                      {enablePushNotifications
                        ? 'Web & Mobile Push Engine Active'
                        : 'Push Notifications paused in Settings'}
                    </span>
                  )}
                </span>
                {onOpenGatewaySettings && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenGatewaySettings();
                    }}
                    className="text-[#6D5CF2] dark:text-[#8C7DFF] font-semibold hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Settings className="w-3 h-3" />
                    <span>Gateways</span>
                  </button>
                )}
              </div>

              {channel === 'sms' && (
                <div className="mt-2 p-2.5 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] space-y-1.5 tabular-nums">
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="font-bold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
                      Arkesel Account Snapshot
                    </span>
                    {onRefreshArkeselOverview && (
                      <button
                        type="button"
                        onClick={onRefreshArkeselOverview}
                        className="inline-flex items-center gap-1 text-[#6D5CF2] dark:text-[#9D90FF] font-semibold hover:underline cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Sync</span>
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    <div>
                      <div className="text-[10px] text-[#666A86] dark:text-[#A9ACC8]">Credits Left</div>
                      <div className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                        {arkeselCreditsRemaining != null ? arkeselCreditsRemaining.toLocaleString() : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#666A86] dark:text-[#A9ACC8]">Wallet</div>
                      <div className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                        {arkeselOverview?.balance?.mainBalance != null
                          ? `${arkeselOverview.balance.currency} ${arkeselOverview.balance.mainBalance.toFixed(2)}`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#666A86] dark:text-[#A9ACC8]">Sent / Est. Cost</div>
                      <div className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                        {(arkeselOverview?.usage?.totalMessagesSent ?? 0).toLocaleString()} sent · ~{estimatedSmsCredits} cr
                      </div>
                    </div>
                  </div>
                  {isInsufficientSmsCredits && (
                    <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1">
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      <span>
                        Estimated {estimatedSmsCredits.toLocaleString()} credits exceeds remaining balance ({arkeselCreditsRemaining?.toLocaleString()}).
                      </span>
                    </div>
                  )}
                  {onOpenPilotCredentialSms && (
                    <div className="pt-1.5 mt-1 border-t border-[#E9EBF5] dark:border-[#2D2D55] flex flex-wrap items-center justify-between gap-2 text-[10px]">
                      <span className="text-[#666A86] dark:text-[#A9ACC8]">
                        Sending pilot usernames &amp; temporary passwords?
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenPilotCredentialSms();
                        }}
                        className="font-bold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer"
                      >
                        Open Pilot Credential SMS →
                      </button>
                    </div>
                  )}
                </div>
              )}

              {channel === 'email' && (
                <div className="mt-2 p-2.5 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] space-y-1.5 tabular-nums">
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="font-bold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
                      Email Delivery Snapshot
                    </span>
                    {onRefreshResendOverview && (
                      <button
                        type="button"
                        onClick={onRefreshResendOverview}
                        className="inline-flex items-center gap-1 text-[#6D5CF2] dark:text-[#9D90FF] font-semibold hover:underline cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Sync</span>
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    <div>
                      <div className="text-[10px] text-[#666A86] dark:text-[#A9ACC8]">Emails Valid</div>
                      <div className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                        {validEmailCount} / {recipientCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#666A86] dark:text-[#A9ACC8]">Domains</div>
                      <div className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                        {resendOverview?.permissionScope === 'sending_only'
                          ? 'Active'
                          : resendOverview?.verifiedDomains && resendOverview.verifiedDomains.length > 0
                          ? `${resendOverview.verifiedDomains.length} verified`
                          : 'Default'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#666A86] dark:text-[#A9ACC8]">Sent Total</div>
                      <div className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                        {(resendOverview?.usage?.totalEmailsSent ?? 0).toLocaleString()} sent
                      </div>
                    </div>
                  </div>
                  {validEmailCount === 0 && recipientCount > 0 && (
                    <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1">
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      <span>None of the {recipientCount} matched members have a valid email address on file.</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Audience ({recipientCount} matched)
              </label>
              <select
                value={audience}
                onChange={(e) => setAudience(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                <option value="all">All directory records ({members.length})</option>
                <option value="active">Active Members only ({activeMembersCount})</option>
                <option value="officers">
                  Church Officers &amp; Leaders ({officersCount})
                </option>
                <option value="absent">
                  Absent {safeThreshold}+ services ({absentMembersCount})
                </option>
                <option value="visitors">
                  Registered visitors ({visitorsCount})
                </option>
                <option value="inactive">
                  Inactive Members ({inactiveMembersCount})
                </option>
                <option value="backsliders">
                  Backsliders ({backslidersCount})
                </option>
                <option value="stopped">
                  Stopped Church ({stoppedChurchCount})
                </option>
                {activeGroups.map((g) => {
                  const cnt = members.filter((m) => memberMatchesChurchGroup(m, g.name)).length;
                  const catLabel =
                    g.category === 'ministry'
                      ? 'Ministry'
                      : g.category === 'fellowship'
                      ? 'Fellowship'
                      : 'Cell';
                  return (
                    <option key={g.id} value={g.name}>
                      [{catLabel}] {g.name} ({cnt})
                    </option>
                  );
                })}
              </select>
            </div>

            {(customMessageTemplates.length > 0 || onOpenTemplateSettings) && (
              <div>
                <div className="flex items-center justify-between mb-1 gap-2">
                  <label className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] inline-flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-[#6D5CF2]" />
                    <span>Church Message Template</span>
                  </label>
                  {onOpenTemplateSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenTemplateSettings();
                      }}
                      className="text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer"
                    >
                      Manage Templates
                    </button>
                  )}
                </div>
                {customMessageTemplates.length > 0 ? (
                  <select
                    value={selectedTemplateId}
                    onChange={(e) => handleSelectTemplate(e.target.value)}
                    className="w-full p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA]"
                  >
                    <option value="">Custom Message (Freehand)</option>
                    {customMessageTemplates.map((tpl) => {
                      const catLabel =
                        CHURCH_MESSAGE_TEMPLATE_CATEGORIES.find((c) => c.value === tpl.category)
                          ?.label || 'Template';
                      return (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.name} · {catLabel}
                        </option>
                      );
                    })}
                  </select>
                ) : (
                  <div className="p-2.5 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                    No saved church templates yet. Compose below and save it as a template, or open Manage Templates.
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Subject
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Message Body
                </label>
                {onSaveMessageTemplate && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowSaveTemplateInput((prev) => !prev);
                      setTemplateSaveError(null);
                      if (!newTemplateName && subject.trim()) {
                        setNewTemplateName(subject.trim().slice(0, 60));
                      }
                    }}
                    className="text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Save className="w-3 h-3" />
                    <span>{showSaveTemplateInput ? 'Hide Save Bar' : 'Save as Template'}</span>
                  </button>
                )}
              </div>
              <textarea
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA]"
              />
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                <span className="text-[10px] text-[#666A86] dark:text-[#A9ACC8]">
                  Insert placeholder:
                </span>
                {(['{{firstName}}', '{{fullName}}', '{{churchName}}', '{{contactPhone}}'] as const).map(
                  (token) => (
                    <button
                      key={token}
                      type="button"
                      onClick={() =>
                        setBody((prev) =>
                          prev ? `${prev.replace(/\s+$/, '')} ${token}` : token
                        )
                      }
                      className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2] cursor-pointer"
                    >
                      {token}
                    </button>
                  )
                )}
              </div>

              {showSaveTemplateInput && onSaveMessageTemplate && (
                <div className="mt-2 p-2.5 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] space-y-2">
                  <div className="text-[11px] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Save current message as reusable church template
                  </div>
                  {templateSaveError && (
                    <div className="text-[11px] text-rose-600 dark:text-rose-400">
                      {templateSaveError}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newTemplateName}
                      onChange={(e) => setNewTemplateName(e.target.value)}
                      placeholder="Template name (e.g. Midweek Prayer)"
                      className="flex-1 px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    />
                    <button
                      type="button"
                      disabled={isSavingTemplate}
                      onClick={handleSaveAsTemplate}
                      className="px-3 py-1.5 rounded-lg bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      {isSavingTemplate ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex gap-2 mt-6">
            <button
              type="button"
              onClick={onClose}
              disabled={isSending}
              className="flex-1 py-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-bold text-[#666A86] dark:text-[#A9ACC8] cursor-pointer disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSending}
              className="flex-1 py-2.5 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{isSending ? 'Sending...' : 'Send Broadcast'}</span>
            </button>
          </div>
        </form>
      </div>
    );
  }
);

export interface FollowupQueueModalProps {
  isOpen: boolean;
  onClose: () => void;
  followupTasks: FollowupTask[];
  members: Person[];
  absenteeThresholdServices?: number;
  firstTimerFollowupHours?: number;
  autoAssignCellLeaders?: boolean;
  isAutoAssigning?: boolean;
  onAutoAssignAbsentees?: () => Promise<unknown> | void;
  onOpenPastoralSettings?: () => void;
  onResolveTask: (
    id: string,
    outcome: string,
    nextStatus?: 'open' | 'contacted' | 'resolved' | 'dismissed'
  ) => void | Promise<void>;
  onEditTask?: (
    id: string,
    patch: {
      status?: 'open' | 'contacted' | 'resolved' | 'dismissed';
      outcome?: string;
      assignedToName?: string;
      notes?: string;
    }
  ) => Promise<unknown> | void;
  onDeleteTask?: (id: string) => Promise<unknown> | void;
  onSendTaskReminder?: (taskId: string) => Promise<unknown> | void;
  onNotify: (msg: string) => void;
}

export const FollowupQueueModal = React.memo<FollowupQueueModalProps>(
  ({
    isOpen,
    onClose,
    followupTasks,
    members,
    absenteeThresholdServices = 2,
    firstTimerFollowupHours = 24,
    autoAssignCellLeaders = true,
    isAutoAssigning = false,
    onAutoAssignAbsentees,
    onOpenPastoralSettings,
    onResolveTask,
    onEditTask,
    onDeleteTask,
    onSendTaskReminder,
  }) => {
    const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
    const [editAssignee, setEditAssignee] = useState('');
    const [editStatus, setEditStatus] = useState<'open' | 'contacted' | 'resolved' | 'dismissed'>('open');
    const [editOutcome, setEditOutcome] = useState('');
    const [editNotes, setEditNotes] = useState('');
    const [isSavingEdit, setIsSavingEdit] = useState(false);
    const [remindingTaskId, setRemindingTaskId] = useState<string | null>(null);
    const [confirmDeleteTaskId, setConfirmDeleteTaskId] = useState<string | null>(null);

    useEffect(() => {
      if (!confirmDeleteTaskId) return;
      const timer = setTimeout(() => setConfirmDeleteTaskId(null), 5000);
      return () => clearTimeout(timer);
    }, [confirmDeleteTaskId]);

    useEffect(() => {
      if (!isOpen) {
        setEditingTaskId(null);
        setConfirmDeleteTaskId(null);
      }
    }, [isOpen]);

    const tasksPagination = usePagination(followupTasks, {
      initialPageSize: 8,
      resetKey: isOpen ? 'open' : 'closed',
    });

    if (!isOpen) return null;

    const memberById = new Map(members.map((m) => [m.id, m]));
    const threshold = Math.max(1, absenteeThresholdServices || 2);

    const startEditTask = (t: FollowupTask) => {
      setEditingTaskId(t.id);
      setEditAssignee(t.assignedToName || '');
      setEditStatus(t.status);
      setEditOutcome(t.outcome || '');
      setEditNotes(t.notes || '');
      setConfirmDeleteTaskId(null);
    };

    const handleSaveTaskEdit = async (taskId: string) => {
      if (!onEditTask) return;
      setIsSavingEdit(true);
      try {
        await onEditTask(taskId, {
          assignedToName: editAssignee.trim() || undefined,
          status: editStatus,
          outcome: editOutcome.trim(),
          notes: editNotes.trim(),
        });
        setEditingTaskId(null);
      } finally {
        setIsSavingEdit(false);
      }
    };

    return (
      <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
        <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl sm:rounded-3xl max-w-2xl w-full p-5 sm:p-6 shadow-xl border border-[#E9EBF5] dark:border-[#2D2D55] max-h-[88dvh] flex flex-col">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                Pastoral Care Follow-up Queue
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                Active Rules: {threshold}+ absences alert · Visitors within {firstTimerFollowupHours}h ·{' '}
                {autoAssignCellLeaders
                  ? 'Auto-routing to Officers & Cell Leaders enabled'
                  : 'Assigned directly to Senior Pastor'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onAutoAssignAbsentees && (
                <button
                  type="button"
                  disabled={isAutoAssigning}
                  onClick={() => onAutoAssignAbsentees()}
                  className="px-2.5 py-1.5 rounded-xl bg-[#EFEDFF] dark:bg-[#2A2A55] border border-[#6D5CF2]/20 text-[11px] font-bold text-[#6D5CF2] dark:text-[#9D90FF] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {isAutoAssigning ? (
                    <RefreshCw className="w-3 h-3 animate-spin" />
                  ) : (
                    <UserCheck className="w-3 h-3" />
                  )}
                  <span>{isAutoAssigning ? 'Assigning...' : 'Auto-Assign Absentees'}</span>
                </button>
              )}
              {onOpenPastoralSettings && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenPastoralSettings();
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[11px] font-bold text-[#6D5CF2] dark:text-[#8C7DFF] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Settings className="w-3 h-3" />
                  <span>Pastoral Rules</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close pastoral follow-up queue"
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto space-y-3 pr-1 text-xs">
            {followupTasks.length === 0 ? (
              <div className="text-center py-10 text-[#666A86] dark:text-[#A9ACC8]">
                No pastoral follow-up tasks in the queue yet.
              </div>
            ) : (
              tasksPagination.pageItems.map((t) => {
                const person = memberById.get(t.personId);
                const personPhone = t.personPhone || person?.phoneE164 || person?.phoneNumber;
                const personEmail = t.personEmail || person?.email;
                const isActiveTask = t.status === 'open' || t.status === 'contacted';
                const isEditing = editingTaskId === t.id;

                return (
                  <div
                    key={t.id}
                    className="p-4 rounded-2xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <MemberAvatar
                          src={person?.imageUrl}
                          name={t.personName}
                          initials={person?.avatarInitials}
                          sizeClass="w-9 h-9"
                          textClass="text-xs font-bold"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-0.5">
                            <strong className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                              {t.personName}
                            </strong>
                            <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              ·{' '}
                              {t.reason === 'absent_3'
                                ? 'Absent 3 Weeks'
                                : t.reason === 'absent_2'
                                ? 'Absent 2 Weeks'
                                : t.reason === 'first_timer'
                                ? 'First Timer'
                                : 'Pastoral Care'}
                            </span>
                            {t.status === 'contacted' && (
                              <span className="px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                                Contacted
                              </span>
                            )}
                            {t.autoAssigned && (
                              <span className="px-1.5 py-0.5 rounded-md bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#9D90FF] text-[10px] font-bold">
                                Auto-Routed
                              </span>
                            )}
                          </div>
                          <div className="text-[#666A86] dark:text-[#A9ACC8]">
                            {t.groupName} · Assigned to:{' '}
                            <strong className="text-[#1D1B3A] dark:text-[#F2F2FA]">
                              {t.assignedToName}
                            </strong>
                            {t.assignedToRole ? ` (${t.assignedToRole})` : ''}
                          </div>
                          {personPhone && (
                            <div className="text-[11px] font-mono text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
                              {personPhone}
                            </div>
                          )}
                          {t.notes && (
                            <div className="mt-1 text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                              Notes: {t.notes}
                            </div>
                          )}
                          {((t.reminderCount ?? 0) > 0 || t.acknowledgedAt || t.serviceName) && (
                            <div className="mt-1 text-[11px] text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                              {t.serviceName ? `${t.serviceName} · ` : ''}
                              Reminders sent: <strong className="text-[#1D1B3A] dark:text-[#F2F2FA]">{t.reminderCount ?? 0}</strong>
                              {t.lastReminderAt
                                ? ` · Last: ${new Date(t.lastReminderAt).toLocaleString('en-GB', {
                                    day: 'numeric',
                                    month: 'short',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}`
                                : ''}
                              {t.acknowledgedAt ? ' · Acknowledged by leader' : ''}
                            </div>
                          )}
                          {t.outcome && (
                            <div className="mt-1 text-emerald-600 dark:text-emerald-400">
                              Outcome: {t.outcome}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {isActiveTask ? (
                          <>
                            <ContactCallButton
                              contactName={t.personName}
                              contactPhone={personPhone}
                              contactEmail={personEmail}
                              contactGroup={t.groupName}
                              label="Call"
                              onLogOutcome={async (outcome, markResolved) => {
                                await onResolveTask(
                                  t.id,
                                  outcome,
                                  markResolved ? 'resolved' : 'contacted'
                                );
                              }}
                            />
                            {onSendTaskReminder && (
                              <button
                                type="button"
                                disabled={remindingTaskId === t.id}
                                onClick={async () => {
                                  setRemindingTaskId(t.id);
                                  try {
                                    await onSendTaskReminder(t.id);
                                  } finally {
                                    setRemindingTaskId(null);
                                  }
                                }}
                                className="bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#9D90FF] px-2.5 py-1.5 min-h-[34px] rounded-xl font-bold whitespace-nowrap cursor-pointer disabled:opacity-60 inline-flex items-center gap-1"
                              >
                                {remindingTaskId === t.id ? (
                                  <RefreshCw className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Bell className="w-3 h-3" />
                                )}
                                <span>{remindingTaskId === t.id ? 'Sending...' : 'Remind Leader'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onResolveTask(t.id, 'Excused absence', 'resolved')}
                              className="bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8] px-2.5 py-1.5 min-h-[34px] rounded-xl font-semibold whitespace-nowrap cursor-pointer hover:border-emerald-400"
                            >
                              {t.status === 'contacted' ? 'Mark Resolved' : 'Mark Excused'}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onResolveTask(t.id, t.outcome || 'Reopened for follow-up', 'open')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-xl bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 font-bold cursor-pointer hover:opacity-90"
                            title="Click to reopen care task"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Resolved</span>
                          </button>
                        )}

                        {onEditTask && (
                          <button
                            type="button"
                            onClick={() => (isEditing ? setEditingTaskId(null) : startEditTask(t))}
                            title="Edit follow-up assignment"
                            aria-label={`Edit task for ${t.personName}`}
                            className={`p-2 min-h-[34px] rounded-xl border transition-colors cursor-pointer ${
                              isEditing
                                ? 'bg-[#6D5CF2] text-white border-[#6D5CF2]'
                                : 'bg-white dark:bg-[#1D1D3D] border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8] hover:text-[#6D5CF2]'
                            }`}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {onDeleteTask && (
                          confirmDeleteTaskId === t.id ? (
                            <button
                              type="button"
                              onClick={async () => {
                                setConfirmDeleteTaskId(null);
                                await onDeleteTask(t.id);
                              }}
                              className="px-2.5 py-1.5 min-h-[34px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                            >
                              Confirm
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTaskId(t.id)}
                              title="Delete care assignment"
                              aria-label={`Delete task for ${t.personName}`}
                              className="p-2 min-h-[34px] rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-slate-400 hover:text-rose-600 hover:border-rose-300 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )
                        )}
                      </div>
                    </div>

                    {isEditing && (
                      <div className="pt-3 border-t border-[#E9EBF5] dark:border-[#2D2D55] grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                            Assigned Officer / Leader
                          </label>
                          <input
                            type="text"
                            value={editAssignee}
                            onChange={(e) => setEditAssignee(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                            Status
                          </label>
                          <select
                            value={editStatus}
                            onChange={(e) =>
                              setEditStatus(
                                e.target.value as 'open' | 'contacted' | 'resolved' | 'dismissed'
                              )
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold"
                          >
                            <option value="open">Open</option>
                            <option value="contacted">Contacted</option>
                            <option value="resolved">Resolved</option>
                            <option value="dismissed">Dismissed</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                            Outcome Summary
                          </label>
                          <input
                            type="text"
                            value={editOutcome}
                            onChange={(e) => setEditOutcome(e.target.value)}
                            placeholder="Call or visit outcome..."
                            className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                            Care Notes
                          </label>
                          <input
                            type="text"
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            placeholder="Pastoral care notes..."
                            className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-xs"
                          />
                        </div>
                        <div className="sm:col-span-2 flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setEditingTaskId(null)}
                            className="px-3 py-1.5 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-[11px] font-semibold text-[#666A86] dark:text-[#A9ACC8] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isSavingEdit}
                            onClick={() => handleSaveTaskEdit(t.id)}
                            className="px-3 py-1.5 rounded-lg bg-[#6D5CF2] hover:bg-[#5b4be0] text-white text-[11px] font-bold cursor-pointer disabled:opacity-60"
                          >
                            {isSavingEdit ? 'Saving...' : 'Save Changes'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {followupTasks.length > 0 && (
            <PaginationBar
              compact
              currentPage={tasksPagination.currentPage}
              totalPages={tasksPagination.totalPages}
              totalItems={tasksPagination.totalItems}
              pageSize={tasksPagination.pageSize}
              startIndex={tasksPagination.startIndex}
              endIndex={tasksPagination.endIndex}
              onPageChange={tasksPagination.setCurrentPage}
              itemLabel="care tasks"
              className="mt-2 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55]"
            />
          )}

          <div className="pt-4 mt-3 border-t border-[#E9EBF5] dark:border-[#2D2D55] flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5A48DE] text-white font-bold text-xs transition-colors cursor-pointer"
            >
              Close Queue
            </button>
          </div>
        </div>
      </div>
    );
  }
);

export interface NewAssignmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  members: Person[];
  churchGroups?: ChurchGroup[];
  systemSettings?: SystemSettings;
  onCreateTask: (
    personId: string,
    reason: 'absent_2' | 'absent_3' | 'first_timer' | 'manual',
    notes?: string
  ) => void;
  onNotify: (msg: string) => void;
}

export const NewAssignmentModal = React.memo<NewAssignmentModalProps>(
  ({ isOpen, onClose, members, churchGroups = [], systemSettings, onCreateTask, onNotify }) => {
    const [memberId, setMemberId] = useState('');
    const [reason, setReason] = useState<'absent_2' | 'absent_3' | 'first_timer' | 'manual'>(
      'absent_3'
    );
    const [notes, setNotes] = useState('');

    if (!isOpen) return null;

    const selectedPerson = members.find((m) => m.id === memberId);
    const threshold = Math.max(1, systemSettings?.absenteeThresholdServices || 2);
    const previewAssignee =
      selectedPerson && systemSettings
        ? resolveFollowupAssignee(selectedPerson, churchGroups, systemSettings, reason)
        : null;
    const previewDueOn = systemSettings
      ? formatFollowupDueDateLabel(reason, systemSettings.firstTimerFollowupHours, threshold)
      : 'In 3 days';

    const handleSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      if (!memberId) {
        onNotify('Please select a member');
        return;
      }
      onCreateTask(memberId, reason, notes);
      setMemberId('');
      setNotes('');
      onClose();
    };

    return (
      <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#1D1D3D] rounded-2xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-xl border border-[#E9EBF5] dark:border-[#2D2D55] max-h-[90dvh] overflow-y-auto"
        >
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
              New Care Assignment
            </h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close new assignment modal"
              className="text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Member
              </label>
              <select
                value={memberId}
                onChange={(e) => setMemberId(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                <option value="">Select member...</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.firstName} {m.lastName} ({m.homeCellGroup || m.groupName})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Reason
              </label>
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value as any)}
                className="w-full p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                <option value="absent_3">Absent {threshold + 1}+ consecutive services (Pastoral Escalation)</option>
                <option value="absent_2">Absent {threshold} consecutive services (Group / Cell Leader)</option>
                <option value="first_timer">
                  First-time visitor welcome (Due within {systemSettings?.firstTimerFollowupHours || 24}h)
                </option>
                <option value="manual">Manual care inquiry</option>
              </select>
            </div>

            {previewAssignee && (
              <div className="p-2.5 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                Auto-routed via Settings to{' '}
                <strong className="text-[#1D1B3A] dark:text-[#F2F2FA]">{previewAssignee.assignedToName}</strong>{' '}
                ({previewAssignee.groupName}) · Due: <strong>{previewDueOn}</strong>
              </div>
            )}

            <div>
              <label className="block font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Notes / Context
              </label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Check on family wellbeing after hospitalization"
                className="w-full p-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50 dark:bg-black/20 text-[#1D1B3A] dark:text-[#F2F2FA]"
              />
            </div>
          </div>

          <div className="flex gap-2 mt-6">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-bold text-[#666A86] dark:text-[#A9ACC8] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 py-2.5 rounded-xl bg-[#6D5CF2] text-white text-xs font-bold cursor-pointer"
            >
              Assign Task
            </button>
          </div>
        </form>
      </div>
    );
  }
);

export interface ExportCsvModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentService: ServiceInstance;
  onConfirmExport: () => void;
}

export const ExportCsvModal = React.memo<ExportCsvModalProps>(
  ({ isOpen, onClose, currentService, onConfirmExport }) => {
    if (!isOpen) return null;

    return (
      <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
        <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl sm:rounded-3xl max-w-sm w-full p-5 sm:p-6 shadow-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-center max-h-[90dvh] overflow-y-auto">
          <div className="w-12 h-12 rounded-2xl bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] mx-auto flex items-center justify-center mb-3">
            <Download className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
            Download Attendance Export
          </h3>
          <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mb-4 leading-relaxed">
            Generates a full audit register for {currentService.name.split(',')[0]} including
            member names, cell groups, and check-in methods.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-bold text-[#666A86] dark:text-[#A9ACC8] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirmExport}
              className="flex-1 py-2.5 rounded-xl bg-[#6D5CF2] text-white text-xs font-bold cursor-pointer"
            >
              Download CSV
            </button>
          </div>
        </div>
      </div>
    );
  }
);
