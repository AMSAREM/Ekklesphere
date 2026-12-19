import React, { useEffect, useRef, useState } from 'react';
import { X, QrCode, Copy, Check, Download, Printer } from 'lucide-react';
import { QRCodeSVG, QRCodeCanvas } from 'qrcode.react';
import { useEkklesphere } from '../../context/EkklesphereContext';

export interface VisitorConnectQrModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const VisitorConnectQrModal: React.FC<VisitorConnectQrModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { currentUser, systemSettings, showToast } = useEkklesphere();
  const [churchSlug, setChurchSlug] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const canvasWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setCopied(false);
      return;
    }

    let cancelled = false;
    const orgLookup =
      currentUser?.organization_id || currentUser?.tenant_id || '';
    const query = orgLookup ? `?church=${encodeURIComponent(orgLookup)}` : '';

    fetch(`/api/public/connect-card${query}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.slug) {
          setChurchSlug(String(data.slug));
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [isOpen, currentUser?.organization_id, currentUser?.tenant_id]);

  if (!isOpen) return null;

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://ekklesphere.app';
  const churchName = (
    systemSettings.churchName ||
    currentUser?.organizationName ||
    'Your Church'
  ).trim();
  const slugSegment = churchSlug
    ? `/${encodeURIComponent(churchSlug)}`
    : currentUser?.organization_id
    ? `/${encodeURIComponent(currentUser.organization_id)}`
    : '';
  const connectUrl = `${origin}/connect${slugSegment}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(connectUrl);
      setCopied(true);
      showToast('Visitor Connect Card link copied!');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast('Copy link unavailable in this browser context.');
    }
  };

  const handleDownloadPng = () => {
    const canvas = canvasWrapRef.current?.querySelector('canvas');
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${(churchSlug || 'church').replace(/[^a-z0-9-_]/gi, '-')}-visitor-connect-qr.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast('Visitor Connect QR downloaded!');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="visitor-qr-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-[75] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-3xl shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#E9EBF5] dark:border-[#2D2D55] flex items-center justify-between gap-3 bg-[#F8F9FD] dark:bg-[#1C1C3C]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#6D5CF2]/10 dark:bg-[#6D5CF2]/20 text-[#6D5CF2] dark:text-[#9D90FF] flex items-center justify-center shrink-0">
              <QrCode className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h3
                id="visitor-qr-modal-title"
                className="text-sm sm:text-base font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate"
              >
                Visitor Connect Card QR
              </h3>
              <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] truncate">
                {churchName} · No sign-in required for guests
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Visitor QR modal"
            className="w-9 h-9 rounded-xl text-[#666A86] dark:text-[#A9ACC8] hover:bg-slate-200/60 dark:hover:bg-white/10 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-4 text-center">
          <div className="inline-flex flex-col items-center p-4 rounded-3xl bg-white border border-[#E9EBF5] shadow-xs">
            <QRCodeSVG value={connectUrl} size={200} level="M" includeMargin={false} />
            <div ref={canvasWrapRef} className="hidden" aria-hidden="true">
              <QRCodeCanvas value={connectUrl} size={512} level="H" includeMargin />
            </div>
          </div>

          <div className="space-y-1">
            <p className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
              Scan to share contact details, residence &amp; prayer requests
            </p>
            <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
              Print for pew cards, welcome banners, or let street-evangelism teams open on their phones.
            </p>
          </div>

          <div className="p-2.5 rounded-2xl bg-[#F8F9FD] dark:bg-[#1C1C3C] border border-[#E3E5F2] dark:border-[#2D2D55] flex items-center justify-between gap-2 text-left">
            <span className="text-[11px] font-mono text-[#1D1B3A] dark:text-[#D9DCF0] truncate">
              {connectUrl}
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleDownloadPng}
              className="min-h-[42px] px-3.5 py-2 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1C1C3C] text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#6D5CF2]" />
              <span>Download QR</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[42px] px-3.5 py-2 rounded-2xl border border-[#E3E5F2] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#1C1C3C] text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-[#6D5CF2]" />
              <span>Print Card</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
