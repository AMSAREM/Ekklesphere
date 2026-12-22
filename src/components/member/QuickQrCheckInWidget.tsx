import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Maximize2,
  QrCode,
  X,
} from 'lucide-react';

export interface QuickQrCheckInWidgetProps {
  memberId: string;
  fullName: string;
  churchName?: string;
  groupName?: string;
  serviceName?: string;
  hasScheduledService?: boolean;
  isCheckedIn?: boolean;
  checkedInLabel?: string;
  onOpenScanner?: () => void;
  onNotify?: (message: string) => void;
}

export const QuickQrCheckInWidget: React.FC<QuickQrCheckInWidgetProps> = ({
  memberId,
  fullName,
  churchName,
  groupName,
  serviceName,
  hasScheduledService = false,
  isCheckedIn = false,
  checkedInLabel,
  onOpenScanner,
  onNotify,
}) => {
  const [copied, setCopied] = useState(false);
  const [isEnlarged, setIsEnlarged] = useState(false);

  useEffect(() => {
    if (!isEnlarged) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsEnlarged(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isEnlarged]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopyId = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(memberId);
      } else {
        throw new Error('Clipboard unavailable');
      }
      setCopied(true);
      onNotify?.(`Copied Member ID ${memberId}`);
    } catch {
      onNotify?.(`Member ID: ${memberId}`);
    }
  };

  const statusText = isCheckedIn
    ? checkedInLabel || `Checked in${serviceName ? ` · ${serviceName}` : ''}`
    : hasScheduledService && serviceName
    ? `${serviceName} · Ready for door scan`
    : 'Ready for instant door scanning';

  return (
    <>
      <section
        aria-label="Quick QR Door Check-In"
        data-testid="quick-qr-checkin-widget"
        className="bg-white dark:bg-[#1C1C3C] rounded-3xl p-4 sm:p-5 border border-[#E3E5F2] dark:border-[#2D2D55] shadow-sm"
      >
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          {/* Instant Scannable QR Pad (Pure White Quiet Zone for Door Readers) */}
          <button
            type="button"
            onClick={() => setIsEnlarged(true)}
            aria-label={`Enlarge quick check-in QR code for ${fullName} (${memberId})`}
            className="group relative mx-auto sm:mx-0 bg-white p-2.5 rounded-2xl border-2 border-[#E3E5F2] hover:border-[#6D5CF2] shadow-xs hover:shadow-md transition-[border-color,box-shadow] shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#6D5CF2] focus-visible:outline-offset-2"
          >
            <QRCodeSVG
              value={memberId}
              size={104}
              level="H"
              bgColor="#FFFFFF"
              fgColor="#111827"
              marginSize={1}
              title={`Quick Door Check-In QR code for ${fullName} (${memberId})`}
            />
            <span className="absolute -bottom-1.5 -right-1.5 w-6 h-6 rounded-full bg-[#6D5CF2] text-white flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform">
              <Maximize2 className="w-3 h-3" />
            </span>
          </button>

          {/* Details & One-Tap Actions */}
          <div className="flex-1 min-w-0 space-y-3 text-center sm:text-left">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#6D5CF2] dark:text-[#9D90FF]">
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Quick QR Check-In</span>
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                    isCheckedIn
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : hasScheduledService
                      ? 'text-[#5B5F7A] dark:text-[#C5C8E3]'
                      : 'text-[#666A86] dark:text-[#A9ACC8]'
                  }`}
                >
                  {isCheckedIn && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                  <span className="truncate max-w-[260px]">{statusText}</span>
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                <h2 className="text-base sm:text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                  Door Scan Pass
                </h2>
                <button
                  type="button"
                  onClick={handleCopyId}
                  aria-label={`Copy Member ID ${memberId}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#F4F5FB] dark:bg-white/10 hover:bg-[#EAEBF6] dark:hover:bg-white/15 text-[#1D1B3A] dark:text-[#E2E4F3] text-xs font-mono font-bold tabular-nums transition-colors cursor-pointer"
                >
                  <span>{memberId}</span>
                  {copied ? (
                    <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3 opacity-60" />
                  )}
                </button>
              </div>

              <p className="text-xs text-[#5B5F7A] dark:text-[#A9ACC8] leading-relaxed">
                Show this code to a door steward, tap it to brighten full screen, or scan the entrance poster QR.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
              <button
                type="button"
                onClick={() => setIsEnlarged(true)}
                className="min-h-[42px] px-4 py-2 rounded-2xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Enlarge Pass</span>
              </button>

              {onOpenScanner && (
                <button
                  type="button"
                  onClick={onOpenScanner}
                  className="min-h-[42px] px-4 py-2 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] hover:border-[#6D5CF2]/60 text-[#1D1B3A] dark:text-[#F2F2FA] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5 text-[#6D5CF2] dark:text-[#9D90FF]" />
                  <span>Scan Service QR</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* High-Contrast Full-Screen Door Scan Modal */}
      {isEnlarged &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Full-screen check-in QR pass for ${fullName}`}
            onClick={() => setIsEnlarged(false)}
            className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          >
          <div
            onClick={(event) => event.stopPropagation()}
            className="bg-white text-[#111827] rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-200 text-center space-y-4"
          >
            <div className="flex items-start justify-between gap-2 text-left">
              <div className="min-w-0">
                {churchName && (
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#6D5CF2] truncate">
                    {churchName}
                  </p>
                )}
                <h3 className="text-lg font-bold text-[#111827] truncate">{fullName}</h3>
                {groupName && (
                  <p className="text-xs text-slate-500 truncate">{groupName}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setIsEnlarged(false)}
                aria-label="Close full-screen QR pass"
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-white p-4 rounded-3xl border-4 border-[#6D5CF2] inline-flex items-center justify-center shadow-sm">
              <QRCodeSVG
                value={memberId}
                size={232}
                level="H"
                bgColor="#FFFFFF"
                fgColor="#111827"
                marginSize={2}
                title={`Full-screen Door Check-In QR code for ${fullName} (${memberId})`}
              />
            </div>

            <div className="space-y-1">
              <p className="font-mono font-bold text-base text-[#111827] tabular-nums tracking-wide">
                {memberId}
              </p>
              <p
                className={`text-xs font-semibold inline-flex items-center justify-center gap-1 ${
                  isCheckedIn ? 'text-emerald-700' : 'text-slate-600'
                }`}
              >
                {isCheckedIn && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                <span>{statusText}</span>
              </p>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={handleCopyId}
                className="flex-1 min-h-[42px] px-3 py-2 rounded-2xl border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copied ? 'Copied' : 'Copy ID'}</span>
              </button>
              <button
                type="button"
                onClick={() => setIsEnlarged(false)}
                className="flex-1 min-h-[42px] px-3 py-2 rounded-2xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-bold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>,
          document.body
        )}
    </>
  );
};
