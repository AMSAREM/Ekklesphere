// src/utils/annualCalendarExport.ts
// Client-side print-ready PDF booklet (jsPDF) and shareable PNG poster (Canvas 2D)
// exporters for the Annual Calendar of Activities.

import { jsPDF } from 'jspdf';
import {
  CALENDAR_CATEGORIES,
  CALENDAR_CATEGORY_MAP,
  MONTH_NAMES,
  MONTH_SHORT_NAMES,
  WEEKDAY_SHORT_NAMES,
  formatShortDateLabel,
  formatTimeDisplay,
  getDaysInMonth,
  getFirstWeekdayOfMonth,
  indexOccurrencesByDate,
  parseIsoDateParts,
  toIsoDate,
} from '../shared/annualCalendar';
import type { AnnualCalendarYearSettings, CalendarOccurrence } from '../types/ekklesphere';

export interface CalendarExportOptions {
  churchName: string;
  campusLine?: string;
  year: number;
  yearSettings?: AnnualCalendarYearSettings | null;
  occurrences: CalendarOccurrence[];
  filterLabel?: string;
}

function sanitizeFileSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'church'
  );
}

/**
 * Generates and downloads an editorial PDF booklet containing:
 * - Page 1: Cover header with church name, year theme, scripture, and 12-month mini-calendar grid
 * - Subsequent pages: Chronological monthly schedule table of activities
 */
export function exportAnnualCalendarPdf(opts: CalendarExportOptions): void {
  const { churchName, campusLine, year, yearSettings, occurrences, filterLabel } = opts;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth(); // 595.28
  const pageH = doc.internal.pageSize.getHeight(); // 841.89
  const margin = 38;
  const contentW = pageW - margin * 2;
  const byDate = indexOccurrencesByDate(occurrences, year);

  // Page 1 — Navy Header Band + 12-Month Overview
  doc.setFillColor(29, 27, 58); // #1D1B3A
  doc.rect(0, 0, pageW, 134, 'F');
  doc.setFillColor(109, 92, 242); // #6D5CF2 accent bar
  doc.rect(0, 130, pageW, 4, 'F');

  doc.setTextColor(218, 212, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(`${churchName.toUpperCase()}  ·  ANNUAL CALENDAR`, margin, 42);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(28);
  doc.text(`${year} Calendar of Activities`, margin, 74);

  if (yearSettings?.themeTitle) {
    doc.setFont('helvetica', 'bolditalic');
    doc.setFontSize(12);
    doc.setTextColor(244, 213, 139); // warm gold accent
    doc.text(`Theme: ${yearSettings.themeTitle}`, margin, 97);
  }
  const subParts: string[] = [];
  if (yearSettings?.scriptureVerse) subParts.push(yearSettings.scriptureVerse);
  else if (campusLine) subParts.push(campusLine);
  if (filterLabel) subParts.push(`Filter: ${filterLabel}`);
  if (subParts.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(220, 224, 242);
    doc.text(subParts.join('  ·  '), margin, 115, { maxWidth: contentW });
  }

  // 3x4 Mini-Month Grid
  const cols = 3;
  const rows = 4;
  const gapX = 18;
  const gapY = 18;
  const boxW = (contentW - gapX * (cols - 1)) / cols;
  const boxH = 140;
  const gridTop = 160;

  for (let m = 0; m < 12; m += 1) {
    const col = m % cols;
    const row = Math.floor(m / cols);
    const x = margin + col * (boxW + gapX);
    const y = gridTop + row * (boxH + gapY);

    doc.setDrawColor(233, 235, 245);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, y, boxW, boxH, 6, 6, 'FD');

    const monthCount = occurrences.filter((occ) => {
      if (occ.status === 'cancelled') return false;
      const p = parseIsoDateParts(occ.date);
      return p.year === year && p.month === m;
    }).length;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(29, 27, 58);
    doc.text(MONTH_NAMES[m], x + 10, y + 18);

    if (monthCount > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(109, 92, 242);
      doc.text(`${monthCount} ${monthCount === 1 ? 'item' : 'items'}`, x + boxW - 10, y + 18, {
        align: 'right',
      });
    }

    const cellW = (boxW - 16) / 7;
    const wdY = y + 34;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(138, 143, 170);
    for (let wd = 0; wd < 7; wd += 1) {
      doc.text(WEEKDAY_SHORT_NAMES[wd][0], x + 8 + wd * cellW + cellW / 2, wdY, {
        align: 'center',
      });
    }

    const daysInMonth = getDaysInMonth(year, m);
    const firstDow = getFirstWeekdayOfMonth(year, m);
    doc.setFontSize(7.5);
    for (let d = 1; d <= daysInMonth; d += 1) {
      const idx = firstDow + d - 1;
      const c = idx % 7;
      const r = Math.floor(idx / 7);
      const cx = x + 8 + c * cellW + cellW / 2;
      const cy = wdY + 15 + r * 15;
      const iso = toIsoDate(year, m, d);
      const dayOccs = (byDate.get(iso) || []).filter((o) => o.status !== 'cancelled');

      if (dayOccs.length > 0) {
        const primaryCat = CALENDAR_CATEGORY_MAP[dayOccs[0].category];
        const [rr, gg, bb] = primaryCat?.pdfRgb || [109, 92, 242];
        doc.setFillColor(rr, gg, bb);
        doc.circle(cx, cy - 2.5, 6.2, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
      } else {
        doc.setTextColor(55, 58, 86);
        doc.setFont('helvetica', 'normal');
      }
      doc.text(String(d), cx, cy, { align: 'center' });
    }
  }

  // Category legend at bottom of page 1
  const legY = pageH - 42;
  let legX = margin;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  for (const cat of CALENDAR_CATEGORIES.slice(0, 6)) {
    doc.setFillColor(cat.pdfRgb[0], cat.pdfRgb[1], cat.pdfRgb[2]);
    doc.circle(legX + 3, legY - 2.5, 2.8, 'F');
    doc.setTextColor(80, 84, 112);
    doc.text(cat.shortLabel, legX + 9, legY);
    legX += doc.getTextWidth(cat.shortLabel) + 22;
  }

  doc.setFontSize(7.5);
  doc.setTextColor(140, 144, 170);
  doc.text('Page 1', pageW - margin, pageH - 20, { align: 'right' });

  // Page 2+: Detailed Monthly Schedule
  const activeOccurrences = occurrences.filter((o) => o.status !== 'cancelled');
  if (activeOccurrences.length > 0) {
    doc.addPage();
    let pageNum = 2;
    let cursorY = 56;

    const drawHeader = () => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(29, 27, 58);
      doc.text(`${churchName} — ${year} Activity Schedule`, margin, 32);
      doc.setDrawColor(233, 235, 245);
      doc.line(margin, 40, pageW - margin, 40);
    };

    const drawFooter = () => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(140, 144, 170);
      doc.text(
        yearSettings?.themeTitle ? `${year} Theme: ${yearSettings.themeTitle}` : churchName,
        margin,
        pageH - 20
      );
      doc.text(`Page ${pageNum}`, pageW - margin, pageH - 20, { align: 'right' });
    };

    drawHeader();

    for (let m = 0; m < 12; m += 1) {
      const monthItems = activeOccurrences.filter((occ) => {
        const p = parseIsoDateParts(occ.date);
        return p.year === year && p.month === m;
      });
      if (monthItems.length === 0) continue;

      if (cursorY > pageH - 96) {
        drawFooter();
        doc.addPage();
        pageNum += 1;
        drawHeader();
        cursorY = 56;
      }

      doc.setFillColor(239, 237, 255);
      doc.roundedRect(margin, cursorY, contentW, 22, 4, 4, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(79, 63, 214);
      doc.text(`${MONTH_NAMES[m]} ${year}`, margin + 10, cursorY + 14.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.text(`${monthItems.length} ${monthItems.length === 1 ? 'activity' : 'activities'}`, pageW - margin - 10, cursorY + 14.5, {
        align: 'right',
      });
      cursorY += 30;

      for (const occ of monthItems) {
        const cat = CALENDAR_CATEGORY_MAP[occ.category];
        const titleLines = doc.splitTextToSize(occ.title, contentW - 140);
        const metaBits: string[] = [cat.shortLabel];
        if (occ.allDay) metaBits.push('All day');
        else if (occ.startTime) {
          metaBits.push(
            `${formatTimeDisplay(occ.startTime)}${
              occ.endTime ? ` – ${formatTimeDisplay(occ.endTime)}` : ''
            }`
          );
        }
        if (occ.venue) metaBits.push(occ.venue);
        if (occ.groupName) metaBits.push(occ.groupName);

        const rowH = Math.max(28, titleLines.length * 12 + 16);
        if (cursorY + rowH > pageH - 42) {
          drawFooter();
          doc.addPage();
          pageNum += 1;
          drawHeader();
          cursorY = 56;
        }

        const dateLabel = occ.isMultiDay
          ? `${MONTH_SHORT_NAMES[parseIsoDateParts(occ.date).month]} ${parseIsoDateParts(occ.date).day}–${parseIsoDateParts(occ.endDate).day}`
          : formatShortDateLabel(occ.date);

        doc.setFillColor(cat.pdfRgb[0], cat.pdfRgb[1], cat.pdfRgb[2]);
        doc.circle(margin + 6, cursorY + 9, 3, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(79, 63, 214);
        doc.text(dateLabel, margin + 16, cursorY + 12);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(29, 27, 58);
        doc.text(titleLines, margin + 112, cursorY + 12);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(102, 106, 134);
        doc.text(metaBits.join('  ·  '), margin + 112, cursorY + titleLines.length * 12 + 11, {
          maxWidth: contentW - 120,
        });

        doc.setDrawColor(239, 240, 248);
        doc.line(margin, cursorY + rowH - 2, pageW - margin, cursorY + rowH - 2);
        cursorY += rowH + 2;
      }
      cursorY += 10;
    }

    drawFooter();
  }

  doc.save(`${sanitizeFileSlug(churchName)}-${year}-calendar.pdf`);
}

/**
 * Generates and downloads a crisp 1600x2000 shareable PNG poster summarizing the year's highlights.
 */
export function exportAnnualCalendarPosterPng(opts: CalendarExportOptions): boolean {
  if (typeof document === 'undefined') return false;
  const { churchName, campusLine, year, yearSettings, occurrences } = opts;
  const width = 1600;
  const height = 2000;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  // Soft ivory-indigo backdrop
  ctx.fillStyle = '#F6F7FC';
  ctx.fillRect(0, 0, width, height);

  // Header band
  ctx.fillStyle = '#1D1B3A';
  ctx.fillRect(0, 0, width, 310);
  ctx.fillStyle = '#6D5CF2';
  ctx.fillRect(0, 302, width, 8);

  // Subtle decorative gold rule
  ctx.fillStyle = '#F4D58B';
  ctx.fillRect(88, 72, 64, 4);

  ctx.fillStyle = '#DAD4FF';
  ctx.font = '700 24px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(churchName.toUpperCase(), 170, 82);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 66px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(`${year} Calendar of Activities`, 88, 166);

  if (yearSettings?.themeTitle) {
    ctx.fillStyle = '#F4D58B';
    ctx.font = 'italic 600 32px Georgia, serif';
    ctx.fillText(`“${yearSettings.themeTitle}”`, 88, 224);
  }
  const subtitle = yearSettings?.scriptureVerse || campusLine || 'Annual Church Program & Highlights';
  ctx.fillStyle = '#C9CBE4';
  ctx.font = '500 23px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(subtitle.slice(0, 95), 88, 268);

  // 3x4 Month Cards
  const padX = 72;
  const gapX = 28;
  const gapY = 26;
  const cardW = (width - padX * 2 - gapX * 2) / 3;
  const cardH = 358;
  const startY = 358;
  const active = occurrences.filter((o) => o.status !== 'cancelled');

  for (let m = 0; m < 12; m += 1) {
    const col = m % 3;
    const row = Math.floor(m / 3);
    const x = padX + col * (cardW + gapX);
    const y = startY + row * (cardH + gapY);

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.roundRect(x, y, cardW, cardH, 22);
    ctx.fill();
    ctx.strokeStyle = '#E3E5F2';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#1D1B3A';
    ctx.font = '800 28px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(MONTH_NAMES[m], x + 28, y + 48);

    ctx.strokeStyle = '#EFEFF8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 28, y + 66);
    ctx.lineTo(x + cardW - 28, y + 66);
    ctx.stroke();

    const monthItems = active.filter((occ) => {
      const p = parseIsoDateParts(occ.date);
      return p.year === year && p.month === m;
    });

    if (monthItems.length === 0) {
      ctx.fillStyle = '#9BA0BE';
      ctx.font = '500 20px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillText('No activities listed', x + 28, y + 114);
    } else {
      const visible = monthItems.slice(0, 5);
      let iy = y + 104;
      for (const occ of visible) {
        const cat = CALENDAR_CATEGORY_MAP[occ.category];
        const dayNum = parseIsoDateParts(occ.date).day;
        ctx.fillStyle = cat.dotColor;
        ctx.beginPath();
        ctx.arc(x + 36, iy - 7, 7, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#6D5CF2';
        ctx.font = '700 20px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.fillText(String(dayNum).padStart(2, '0'), x + 54, iy);

        ctx.fillStyle = '#1D1B3A';
        ctx.font = '600 20px "Plus Jakarta Sans", system-ui, sans-serif';
        const title = occ.title.length > 26 ? `${occ.title.slice(0, 25)}…` : occ.title;
        ctx.fillText(title, x + 92, iy);

        const timeText = occ.allDay ? 'All day' : formatTimeDisplay(occ.startTime) || cat.shortLabel;
        ctx.fillStyle = '#666A86';
        ctx.font = '500 16px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.fillText(timeText, x + 92, iy + 22);

        iy += 48;
      }
      if (monthItems.length > 5) {
        ctx.fillStyle = '#6D5CF2';
        ctx.font = '700 18px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.fillText(`+ ${monthItems.length - 5} more in ${MONTH_SHORT_NAMES[m]}`, x + 28, y + cardH - 22);
      }
    }
  }

  // Footer
  ctx.fillStyle = '#666A86';
  ctx.font = '600 20px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(`${churchName}  ·  ${year} Annual Calendar`, padX, height - 48);
  ctx.textAlign = 'right';
  ctx.fillText('Published via Ekklesphere', width - padX, height - 48);

  const dataUrl = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `${sanitizeFileSlug(churchName)}-${year}-calendar-poster.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return true;
}
