import React, { useMemo } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import {
  formatOutlineDateReadable,
  formatOutlineTimeRange,
  getProgramOutlineFormat,
} from '../../shared/programOutlinePresets';
import type {
  ProgramOutlineRecord,
  ProgramOutlineTemplateId,
} from '../../types/ekklesphere';

interface TemplateClassSet {
  page: string;
  frameOuter: string;
  frameInner?: string;
  header: string;
  headerTopStrip: string;
  headerBottomRule: string;
  headerEyebrow: string;
  headerSubtitle: string;
  headerTitle: string;
  headerOrnamentLine: string;
  headerOrnamentDiamond: string;
  headerTheme: string;
  headerScripture: string;
  logoRing: string;
  metaBox: string;
  metaLabel: string;
  metaValue: string;
  metaDivider: string;
  sectionLabel: string;
  sectionRule: string;
  dividerBand: string;
  dividerTitle: string;
  dividerNote: string;
  timeText: string;
  durationText: string;
  itemTitle: string;
  itemMeta: string;
  itemNote: string;
  itemDivider: string;
  annBox: string;
  annHeading: string;
  annTitle: string;
  annDetail: string;
  givingBox: string;
  givingHeading: string;
  givingText: string;
  footer: string;
  footerTopRule: string;
  footerBlessing: string;
  footerContact: string;
}

const TEMPLATE_CLASSES: Record<ProgramOutlineTemplateId, TemplateClassSet> = {
  royal_navy: {
    page: 'bg-[#FBF9F4] text-[#0F2236]',
    frameOuter: 'border-[#D5C39A]/70',
    header: 'bg-[#0B1F33] text-[#FFFDF9]',
    headerTopStrip: 'bg-[#E3B44B] h-[5px]',
    headerBottomRule: 'bg-[#E3B44B] h-[3px]',
    headerEyebrow: 'text-[#E3B44B]',
    headerSubtitle: 'text-[#C5CFD8]',
    headerTitle: 'text-[#FFFDF9]',
    headerOrnamentLine: 'bg-[#E3B44B]',
    headerOrnamentDiamond: 'bg-[#E3B44B]',
    headerTheme: 'text-[#FFFDF9]/90',
    headerScripture: 'text-[#E3B44B]',
    logoRing: 'border-[#E3B44B] text-[#E3B44B]',
    metaBox: 'bg-[#F4EFE4] border-[#E2DAC8]',
    metaLabel: 'text-[#A9781A]',
    metaValue: 'text-[#0F2236]',
    metaDivider: 'border-[#E2DAC8]',
    sectionLabel: 'text-[#A9781A]',
    sectionRule: 'bg-[#E2DAC8]',
    dividerBand: 'bg-[#F2ECE0]',
    dividerTitle: 'text-[#8A5F12]',
    dividerNote: 'text-[#546373]',
    timeText: 'text-[#0B1F33]',
    durationText: 'text-[#546373]',
    itemTitle: 'text-[#0F2236]',
    itemMeta: 'text-[#A9781A]',
    itemNote: 'text-[#546373]',
    itemDivider: 'border-[#E2DAC8]',
    annBox: 'bg-[#F4EFE4] border-[#E2DAC8]',
    annHeading: 'text-[#A9781A]',
    annTitle: 'text-[#0F2236]',
    annDetail: 'text-[#546373]',
    givingBox: 'bg-[#F3E9D2]',
    givingHeading: 'text-[#A9781A]',
    givingText: 'text-[#0F2236]',
    footer: 'bg-[#0B1F33] text-[#FFFDF9]',
    footerTopRule: 'bg-[#E3B44B]',
    footerBlessing: 'text-[#FFFDF9]',
    footerContact: 'text-[#B8C4CF]',
  },
  ivory_classic: {
    page: 'bg-[#FBF8F1] text-[#1E232E]',
    frameOuter: 'border-[#B89B6A]/70',
    frameInner: 'border-[#B89B6A]/45',
    header: 'bg-[#FBF8F1] text-[#1E232E]',
    headerTopStrip: 'h-0',
    headerBottomRule: 'bg-[#8C6226] h-[1.5px] mx-8 sm:mx-12',
    headerEyebrow: 'text-[#8C6226]',
    headerSubtitle: 'text-[#635B4C]',
    headerTitle: 'text-[#1E232E]',
    headerOrnamentLine: 'bg-[#8C6226]',
    headerOrnamentDiamond: 'bg-[#8C6226]',
    headerTheme: 'text-[#1E232E]/90',
    headerScripture: 'text-[#8C6226]',
    logoRing: 'border-[#8C6226] text-[#8C6226]',
    metaBox: 'bg-[#F2ECE0] border-[#DED3BE]',
    metaLabel: 'text-[#8C6226]',
    metaValue: 'text-[#1E232E]',
    metaDivider: 'border-[#DED3BE]',
    sectionLabel: 'text-[#8C6226]',
    sectionRule: 'bg-[#DED3BE]',
    dividerBand: 'bg-[#F0E8D9]',
    dividerTitle: 'text-[#77511A]',
    dividerNote: 'text-[#5D5649]',
    timeText: 'text-[#77511A]',
    durationText: 'text-[#5D5649]',
    itemTitle: 'text-[#1E232E]',
    itemMeta: 'text-[#8C6226]',
    itemNote: 'text-[#5D5649]',
    itemDivider: 'border-[#DED3BE]',
    annBox: 'bg-[#F2ECE0] border-[#DED3BE]',
    annHeading: 'text-[#8C6226]',
    annTitle: 'text-[#1E232E]',
    annDetail: 'text-[#5D5649]',
    givingBox: 'bg-[#EDE3D0]',
    givingHeading: 'text-[#8C6226]',
    givingText: 'text-[#1E232E]',
    footer: 'bg-[#F2ECE0] text-[#1E232E]',
    footerTopRule: 'bg-[#B89B6A]',
    footerBlessing: 'text-[#1E232E]',
    footerContact: 'text-[#635B4C]',
  },
  ekklesphere_indigo: {
    page: 'bg-white text-[#1D1B3A]',
    frameOuter: 'border-[#D4CFF8]/75',
    header: 'bg-[#4638C9] text-white',
    headerTopStrip: 'bg-[#B8AEFF] h-[5px]',
    headerBottomRule: 'bg-[#B8AEFF] h-[3px]',
    headerEyebrow: 'text-[#DCD8FF]',
    headerSubtitle: 'text-[#DCD8FF]',
    headerTitle: 'text-white',
    headerOrnamentLine: 'bg-[#B8AEFF]',
    headerOrnamentDiamond: 'bg-[#B8AEFF]',
    headerTheme: 'text-white/90',
    headerScripture: 'text-[#DCD8FF]',
    logoRing: 'border-[#B8AEFF] text-white',
    metaBox: 'bg-[#F4F3FF] border-[#E5E7F2]',
    metaLabel: 'text-[#5646E3]',
    metaValue: 'text-[#1D1B3A]',
    metaDivider: 'border-[#E5E7F2]',
    sectionLabel: 'text-[#5646E3]',
    sectionRule: 'bg-[#E5E7F2]',
    dividerBand: 'bg-[#F3F2FC]',
    dividerTitle: 'text-[#4A3BBF]',
    dividerNote: 'text-[#5B607C]',
    timeText: 'text-[#4638C9]',
    durationText: 'text-[#5B607C]',
    itemTitle: 'text-[#1D1B3A]',
    itemMeta: 'text-[#5646E3]',
    itemNote: 'text-[#5B607C]',
    itemDivider: 'border-[#E5E7F2]',
    annBox: 'bg-[#F4F3FF] border-[#E5E7F2]',
    annHeading: 'text-[#5646E3]',
    annTitle: 'text-[#1D1B3A]',
    annDetail: 'text-[#5B607C]',
    givingBox: 'bg-[#ECE9FF]',
    givingHeading: 'text-[#5646E3]',
    givingText: 'text-[#1D1B3A]',
    footer: 'bg-[#1D1B3A] text-white',
    footerTopRule: 'bg-[#B8AEFF]',
    footerBlessing: 'text-white',
    footerContact: 'text-[#C2C4DC]',
  },
  sage_olive: {
    page: 'bg-[#F6F7F2] text-[#1A2E28]',
    frameOuter: 'border-[#9FB8AA]/75',
    header: 'bg-[#1E3A32] text-[#F7FAF7]',
    headerTopStrip: 'bg-[#A6C6B4] h-[5px]',
    headerBottomRule: 'bg-[#A6C6B4] h-[3px]',
    headerEyebrow: 'text-[#A6C6B4]',
    headerSubtitle: 'text-[#C5D8D0]',
    headerTitle: 'text-[#F7FAF7]',
    headerOrnamentLine: 'bg-[#A6C6B4]',
    headerOrnamentDiamond: 'bg-[#A6C6B4]',
    headerTheme: 'text-[#F7FAF7]/90',
    headerScripture: 'text-[#A6C6B4]',
    logoRing: 'border-[#A6C6B4] text-[#A6C6B4]',
    metaBox: 'bg-[#EBF0E8] border-[#D6DFD6]',
    metaLabel: 'text-[#2D6252]',
    metaValue: 'text-[#1A2E28]',
    metaDivider: 'border-[#D6DFD6]',
    sectionLabel: 'text-[#2D6252]',
    sectionRule: 'bg-[#D6DFD6]',
    dividerBand: 'bg-[#E7EEE7]',
    dividerTitle: 'text-[#255244]',
    dividerNote: 'text-[#4F635B]',
    timeText: 'text-[#1E3A32]',
    durationText: 'text-[#4F635B]',
    itemTitle: 'text-[#1A2E28]',
    itemMeta: 'text-[#2D6252]',
    itemNote: 'text-[#4F635B]',
    itemDivider: 'border-[#D6DFD6]',
    annBox: 'bg-[#EBF0E8] border-[#D6DFD6]',
    annHeading: 'text-[#2D6252]',
    annTitle: 'text-[#1A2E28]',
    annDetail: 'text-[#4F635B]',
    givingBox: 'bg-[#DFECE5]',
    givingHeading: 'text-[#2D6252]',
    givingText: 'text-[#1A2E28]',
    footer: 'bg-[#1E3A32] text-[#F7FAF7]',
    footerTopRule: 'bg-[#A6C6B4]',
    footerBlessing: 'text-[#F7FAF7]',
    footerContact: 'text-[#BFD2C9]',
  },
  burgundy_vespers: {
    page: 'bg-[#FAF6F4] text-[#2A181C]',
    frameOuter: 'border-[#CCA9A0]/75',
    header: 'bg-[#5A1E2B] text-[#FFF9F5]',
    headerTopStrip: 'bg-[#DEC08A] h-[5px]',
    headerBottomRule: 'bg-[#DEC08A] h-[3px]',
    headerEyebrow: 'text-[#DEC08A]',
    headerSubtitle: 'text-[#E5CDD1]',
    headerTitle: 'text-[#FFF9F5]',
    headerOrnamentLine: 'bg-[#DEC08A]',
    headerOrnamentDiamond: 'bg-[#DEC08A]',
    headerTheme: 'text-[#FFF9F5]/90',
    headerScripture: 'text-[#DEC08A]',
    logoRing: 'border-[#DEC08A] text-[#DEC08A]',
    metaBox: 'bg-[#F3E9E6] border-[#E2D2CE]',
    metaLabel: 'text-[#6F2434]',
    metaValue: 'text-[#2A181C]',
    metaDivider: 'border-[#E2D2CE]',
    sectionLabel: 'text-[#6F2434]',
    sectionRule: 'bg-[#E2D2CE]',
    dividerBand: 'bg-[#F2E7E4]',
    dividerTitle: 'text-[#5A1E2B]',
    dividerNote: 'text-[#695055]',
    timeText: 'text-[#5A1E2B]',
    durationText: 'text-[#695055]',
    itemTitle: 'text-[#2A181C]',
    itemMeta: 'text-[#6F2434]',
    itemNote: 'text-[#695055]',
    itemDivider: 'border-[#E2D2CE]',
    annBox: 'bg-[#F3E9E6] border-[#E2D2CE]',
    annHeading: 'text-[#6F2434]',
    annTitle: 'text-[#2A181C]',
    annDetail: 'text-[#695055]',
    givingBox: 'bg-[#F1E2E4]',
    givingHeading: 'text-[#6F2434]',
    givingText: 'text-[#2A181C]',
    footer: 'bg-[#461621] text-[#FFF9F5]',
    footerTopRule: 'bg-[#DEC08A]',
    footerBlessing: 'text-[#FFF9F5]',
    footerContact: 'text-[#DFC7CA]',
  },
  midnight_worship: {
    page: 'bg-[#0F172A] text-[#F1F5F9]',
    frameOuter: 'border-[#8B7340]/70',
    header: 'bg-[#16213A] text-[#F8FAFC]',
    headerTopStrip: 'bg-[#F0C66A] h-[5px]',
    headerBottomRule: 'bg-[#F0C66A] h-[3px]',
    headerEyebrow: 'text-[#F0C66A]',
    headerSubtitle: 'text-[#9FB0C8]',
    headerTitle: 'text-[#F8FAFC]',
    headerOrnamentLine: 'bg-[#F0C66A]',
    headerOrnamentDiamond: 'bg-[#F0C66A]',
    headerTheme: 'text-[#F8FAFC]/90',
    headerScripture: 'text-[#F0C66A]',
    logoRing: 'border-[#F0C66A] text-[#F0C66A]',
    metaBox: 'bg-[#18243E] border-[#273654]',
    metaLabel: 'text-[#F0C66A]',
    metaValue: 'text-[#F1F5F9]',
    metaDivider: 'border-[#273654]',
    sectionLabel: 'text-[#F0C66A]',
    sectionRule: 'bg-[#273654]',
    dividerBand: 'bg-[#1B2844]',
    dividerTitle: 'text-[#F0C66A]',
    dividerNote: 'text-[#A8B7CC]',
    timeText: 'text-[#F0C66A]',
    durationText: 'text-[#A8B7CC]',
    itemTitle: 'text-[#F1F5F9]',
    itemMeta: 'text-[#F0C66A]',
    itemNote: 'text-[#A8B7CC]',
    itemDivider: 'border-[#273654]',
    annBox: 'bg-[#18243E] border-[#273654]',
    annHeading: 'text-[#F0C66A]',
    annTitle: 'text-[#F1F5F9]',
    annDetail: 'text-[#A8B7CC]',
    givingBox: 'bg-[#25314B]',
    givingHeading: 'text-[#F0C66A]',
    givingText: 'text-[#F1F5F9]',
    footer: 'bg-[#090F1D] text-[#F8FAFC]',
    footerTopRule: 'bg-[#F0C66A]',
    footerBlessing: 'text-[#F8FAFC]',
    footerContact: 'text-[#94A3B8]',
  },
};

function getInitials(name: string): string {
  const words = (name || 'CH')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0 && !/^(the|of|and|for)$/i.test(w));
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return (name || 'CH').trim().slice(0, 2).toUpperCase();
}

export interface ProgramOutlinePreviewProps {
  outline: ProgramOutlineRecord;
  churchName: string;
  churchLogoUrl?: string | null;
  checkinQrValue?: string | null;
  compact?: boolean;
}

export const ProgramOutlinePreview: React.FC<ProgramOutlinePreviewProps> = ({
  outline,
  churchName,
  churchLogoUrl,
  checkinQrValue,
  compact = false,
}) => {
  const styles = TEMPLATE_CLASSES[outline.templateId] || TEMPLATE_CLASSES.royal_navy;
  const formatSpec = getProgramOutlineFormat(outline.format);
  const displayFontClass =
    outline.fontStyle === 'editorial_serif' ? 'font-display' : 'font-sans tracking-tight';

  const metaEntries = useMemo(() => {
    const entries: Array<{ label: string; value: string }> = [];
    if (outline.date) {
      entries.push({ label: 'Date', value: formatOutlineDateReadable(outline.date) });
    }
    const timeRange = formatOutlineTimeRange(outline.startTime, outline.endTime);
    if (timeRange) {
      entries.push({ label: 'Time', value: timeRange });
    }
    if (outline.venue?.trim()) {
      entries.push({ label: 'Venue', value: outline.venue.trim() });
    }
    if (outline.officiatingMinister?.trim()) {
      entries.push({ label: 'Minister / Host', value: outline.officiatingMinister.trim() });
    }
    return entries;
  }, [outline.date, outline.startTime, outline.endTime, outline.venue, outline.officiatingMinister]);

  const showQr = Boolean(outline.displayOptions.showCheckinQr && checkinQrValue);
  const showAnnouncements =
    outline.displayOptions.showAnnouncements && outline.announcements.length > 0;
  const showGiving = outline.displayOptions.showGivingInfo && Boolean(outline.givingNote?.trim());

  const maxWidthClass =
    formatSpec.id === 'story_vertical'
      ? 'max-w-[440px]'
      : formatSpec.id === 'a5_card'
        ? 'max-w-[540px]'
        : formatSpec.id === 'social_square'
          ? 'max-w-[580px]'
          : 'max-w-[660px]';

  return (
    <article
      aria-label={`Preview of ${outline.title}`}
      className={`relative mx-auto w-full ${maxWidthClass} ${styles.page} shadow-xl rounded-sm overflow-hidden transition-colors duration-200 flex flex-col justify-between ${
        formatSpec.id === 'social_square' ? 'min-h-[560px]' : compact ? 'min-h-[420px]' : 'min-h-[760px]'
      }`}
    >
      {/* Optional decorative print frame */}
      {outline.displayOptions.showBorderFrame && (
        <>
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-3 border ${styles.frameOuter} z-10`}
          />
          {styles.frameInner && (
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-4 border ${styles.frameInner} z-10`}
            />
          )}
        </>
      )}

      {/* Header Band */}
      <div>
        <div className={styles.header}>
          <div className={styles.headerTopStrip} />
          <div className="px-7 sm:px-12 pt-8 pb-7 text-center">
            {outline.displayOptions.showLogo && (
              <div className="flex justify-center mb-3.5">
                {churchLogoUrl ? (
                  <img
                    src={churchLogoUrl}
                    alt={`${churchName} logo`}
                    referrerPolicy="no-referrer"
                    className="h-12 w-auto max-w-[120px] object-contain bg-transparent"
                  />
                ) : (
                  <div
                    className={`h-11 w-11 rounded-xl border flex items-center justify-center ${styles.logoRing} ${displayFontClass} font-bold text-sm`}
                  >
                    {getInitials(churchName)}
                  </div>
                )}
              </div>
            )}

            <p className={`text-[10px] font-bold uppercase tracking-[0.22em] ${styles.headerEyebrow}`}>
              {churchName || 'Ekklesphere Sanctuary'}
            </p>

            {outline.subtitle?.trim() && (
              <p className={`mt-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] ${styles.headerSubtitle}`}>
                {outline.subtitle.trim()}
              </p>
            )}

            <h2
              className={`mt-2.5 text-2xl sm:text-3xl font-bold leading-[1.1] text-balance ${displayFontClass} ${styles.headerTitle}`}
            >
              {outline.title || 'Service Program'}
            </h2>

            {/* Center diamond ornament */}
            <div className="mt-3.5 mb-3 flex items-center justify-center gap-2" aria-hidden="true">
              <span className={`h-px w-9 ${styles.headerOrnamentLine}`} />
              <span className={`h-1.5 w-1.5 rotate-45 ${styles.headerOrnamentDiamond}`} />
              <span className={`h-px w-9 ${styles.headerOrnamentLine}`} />
            </div>

            {outline.theme?.trim() && (
              <p className={`text-sm italic leading-relaxed ${displayFontClass} ${styles.headerTheme}`}>
                &ldquo;{outline.theme.trim()}&rdquo;
              </p>
            )}

            {outline.scriptureVerse?.trim() && (
              <p className={`mt-1.5 text-[11px] font-semibold tracking-wide ${styles.headerScripture}`}>
                {outline.scriptureVerse.trim()}
              </p>
            )}
          </div>
          <div className={styles.headerBottomRule} />
        </div>

        {/* Metadata Strip */}
        <div className="px-7 sm:px-12 pt-5">
          {metaEntries.length > 0 && (
            <div
              className={`rounded-lg border ${styles.metaBox} grid ${
                metaEntries.length >= 3 ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2'
              } overflow-hidden`}
            >
              {metaEntries.map((entry, idx) => (
                <div
                  key={entry.label}
                  className={`px-3 py-2.5 text-center ${
                    idx > 0 ? `border-t sm:border-t-0 sm:border-l ${styles.metaDivider}` : ''
                  }`}
                >
                  <p className={`text-[9px] font-bold uppercase tracking-[0.14em] ${styles.metaLabel}`}>
                    {entry.label}
                  </p>
                  <p className={`mt-0.5 text-[11.5px] font-semibold leading-snug ${styles.metaValue}`}>
                    {entry.value}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Order of Service Heading */}
          <div className="mt-6 flex items-center gap-3">
            <span className={`text-[10px] font-bold uppercase tracking-[0.16em] whitespace-nowrap ${styles.sectionLabel}`}>
              Order of Service
            </span>
            <span className={`h-px flex-1 ${styles.sectionRule}`} aria-hidden="true" />
          </div>

          {/* Schedule Rows */}
          <div className="mt-3 pb-4">
            {outline.items.length === 0 ? (
              <p className={`py-8 text-center text-xs italic ${styles.itemNote}`}>
                Add program segments to build your order of service.
              </p>
            ) : (
              outline.items.map((item, idx) => {
                if (item.type === 'divider') {
                  return (
                    <div
                      key={item.id}
                      className={`my-2.5 rounded-md px-3.5 py-2 ${styles.dividerBand}`}
                    >
                      <p className={`text-[10px] font-bold uppercase tracking-[0.14em] ${styles.dividerTitle}`}>
                        {item.title}
                      </p>
                      {item.notes?.trim() && (
                        <p className={`mt-0.5 text-[11px] italic ${styles.dividerNote}`}>
                          {item.notes.trim()}
                        </p>
                      )}
                    </div>
                  );
                }

                const nextItem = outline.items[idx + 1];
                const showBorder = Boolean(nextItem && nextItem.type !== 'divider');
                const metaParts: string[] = [];
                if (outline.displayOptions.showLeads && item.lead?.trim()) {
                  metaParts.push(item.lead.trim());
                }
                if (outline.displayOptions.showScriptureOrSong && item.scriptureOrSong?.trim()) {
                  metaParts.push(item.scriptureOrSong.trim());
                }
                if (item.category?.trim()) {
                  metaParts.push(item.category.trim());
                }

                return (
                  <div
                    key={item.id}
                    className={`flex items-start gap-4 py-2.5 ${
                      showBorder ? `border-b ${styles.itemDivider}` : ''
                    }`}
                  >
                    {outline.displayOptions.showTimes && (
                      <div className="w-[74px] shrink-0 pt-0.5 font-mono tabular-nums">
                        <p className={`text-[11px] font-semibold leading-tight ${styles.timeText}`}>
                          {item.time || '—'}
                        </p>
                        {outline.displayOptions.showDurations && item.durationMinutes ? (
                          <p className={`mt-0.5 text-[9.5px] leading-tight ${styles.durationText}`}>
                            {item.durationMinutes} min
                          </p>
                        ) : null}
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <p className={`text-[13px] font-bold leading-snug ${styles.itemTitle}`}>
                        {item.title || 'Untitled item'}
                      </p>
                      {metaParts.length > 0 && (
                        <p className={`mt-0.5 text-[11px] font-medium leading-snug ${styles.itemMeta}`}>
                          {metaParts.join(' · ')}
                        </p>
                      )}
                      {item.notes?.trim() && (
                        <p className={`mt-1 text-[11px] leading-relaxed ${styles.itemNote}`}>
                          {item.notes.trim()}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Announcements & Giving Info */}
          {(showAnnouncements || showGiving) && (
            <div className="space-y-3 pb-6">
              {showAnnouncements && (
                <div className={`rounded-lg border p-4 ${styles.annBox}`}>
                  <p className={`text-[9.5px] font-bold uppercase tracking-[0.15em] ${styles.annHeading}`}>
                    Announcements &amp; Highlights
                  </p>
                  <div className="mt-2.5 space-y-2.5">
                    {outline.announcements.map((ann) => (
                      <div key={ann.id}>
                        {ann.title?.trim() && (
                          <p className={`text-xs font-bold leading-snug ${styles.annTitle}`}>
                            {ann.title}
                          </p>
                        )}
                        {ann.detail?.trim() && (
                          <p className={`mt-0.5 text-[11px] leading-relaxed ${styles.annDetail}`}>
                            {ann.detail}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {showGiving && (
                <div className={`rounded-lg p-3.5 ${styles.givingBox}`}>
                  <p className={`text-[9.5px] font-bold uppercase tracking-[0.15em] ${styles.givingHeading}`}>
                    Tithes &amp; Offerings
                  </p>
                  <p className={`mt-1 text-[11.5px] leading-relaxed ${styles.givingText}`}>
                    {outline.givingNote}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Footer Band */}
      <footer className={styles.footer}>
        <div className={`h-[2px] w-full ${styles.footerTopRule}`} />
        <div
          className={`px-7 sm:px-12 py-5 flex ${
            showQr ? 'items-center justify-between gap-5 text-left' : 'flex-col items-center text-center'
          }`}
        >
          <div className="min-w-0 flex-1">
            {outline.footerBlessing?.trim() && (
              <p className={`text-[12.5px] italic leading-relaxed ${displayFontClass} ${styles.footerBlessing}`}>
                {outline.footerBlessing}
              </p>
            )}
            {outline.displayOptions.showFooterContact && outline.contactLine?.trim() && (
              <p className={`mt-1.5 text-[10px] font-medium ${styles.footerContact}`}>
                {outline.contactLine}
              </p>
            )}
          </div>

          {showQr && checkinQrValue && (
            <div className="shrink-0 rounded-lg bg-white p-1.5 text-center shadow-sm">
              <QRCodeCanvas value={checkinQrValue} size={62} level="M" includeMargin={false} />
              <p className="mt-1 text-[7.5px] font-bold uppercase tracking-wide text-[#0B1F33]">
                Scan to check in
              </p>
            </div>
          )}
        </div>
      </footer>
    </article>
  );
};
