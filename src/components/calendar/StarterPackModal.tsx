// src/components/calendar/StarterPackModal.tsx
// Checklist modal letting admins pick which Church Year observances to import for a given year.

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Check } from 'lucide-react';
import {
  CALENDAR_CATEGORY_MAP,
  buildChurchYearStarterPack,
  formatRecurrenceSummary,
  formatShortDateLabel,
  type StarterActivityTemplate,
} from '../../shared/annualCalendar';

export interface StarterPackModalProps {
  isOpen: boolean;
  year: number;
  existingTitles: string[];
  isImporting?: boolean;
  onClose: () => void;
  onImport: (items: StarterActivityTemplate[]) => Promise<void> | void;
}

export const StarterPackModal: React.FC<StarterPackModalProps> = ({
  isOpen,
  year,
  existingTitles,
  isImporting = false,
  onClose,
  onImport,
}) => {
  const templates = useMemo(() => buildChurchYearStarterPack(year), [year]);
  const existingSet = useMemo(
    () => new Set(existingTitles.map((t) => t.trim().toLowerCase())),
    [existingTitles]
  );

  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!isOpen) return;
    const next = new Set<string>();
    for (const tpl of templates) {
      if (tpl.defaultSelected && !existingSet.has(tpl.title.trim().toLowerCase())) {
        next.add(tpl.key);
      }
    }
    setSelectedKeys(next);
  }, [isOpen, templates, existingSet]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isImporting) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, isImporting, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const toggle = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const chosenItems = templates.filter((t) => selectedKeys.has(t.key));

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-3 sm:p-5 bg-[#0B0B1E]/60 backdrop-blur-[2px]"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isImporting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="starter-pack-title"
        className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-[#E9EBF5] dark:border-[#2D2D55]">
          <div>
            <h2 id="starter-pack-title" className="text-base sm:text-lg font-bold tracking-tight">
              {year} Church Year Starter Pack
            </h2>
            <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
              Select the observances and recurring gatherings you want added to {year}. Dates such as Easter are calculated automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close starter pack"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#666A86] dark:text-[#A9ACC8] hover:bg-[#F6F7FC] dark:hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
          {templates.map((tpl) => {
            const cat = CALENDAR_CATEGORY_MAP[tpl.category];
            const alreadyAdded = existingSet.has(tpl.title.trim().toLowerCase());
            const checked = selectedKeys.has(tpl.key);
            return (
              <label
                key={tpl.key}
                className={`flex items-start gap-3 px-5 py-3.5 transition-colors cursor-pointer ${
                  checked
                    ? 'bg-[#EFEDFF]/50 dark:bg-[#2A2A55]/50'
                    : 'hover:bg-[#F8F9FD] dark:hover:bg-white/5'
                } ${alreadyAdded ? 'opacity-60' : ''}`}
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  disabled={alreadyAdded}
                  onClick={() => !alreadyAdded && toggle(tpl.key)}
                  className={`mt-0.5 w-5 h-5 rounded-md flex items-center justify-center border shrink-0 transition-colors ${
                    checked
                      ? 'bg-[#6D5CF2] border-[#6D5CF2] text-white'
                      : 'border-[#CBD0E4] dark:border-[#3E3E6B] bg-white dark:bg-[#14142E]'
                  }`}
                >
                  {checked && <Check className="w-3.5 h-3.5" />}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {tpl.title}
                    </span>
                    <span className="text-xs font-medium tabular-nums text-[#6D5CF2] dark:text-[#B7ADFF]">
                      {formatShortDateLabel(tpl.startDate)}
                    </span>
                  </div>
                  <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
                    {tpl.description}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: cat.dotColor }}
                      />
                      {cat.shortLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatRecurrenceSummary(tpl.recurrence)}</span>
                    {alreadyAdded && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#12503D] dark:text-[#7AD3B6] font-medium">
                          Already on calendar
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </label>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E]">
          <span className="text-xs text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
            {chosenItems.length} {chosenItems.length === 1 ? 'activity' : 'activities'} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isImporting}
              className="px-4 py-2 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] hover:bg-white dark:hover:bg-white/10 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={chosenItems.length === 0 || isImporting}
              onClick={() => onImport(chosenItems)}
              className="px-5 py-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4CE0] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              {isImporting ? 'Importing…' : `Import ${chosenItems.length || ''} Selected`}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
