import { jsPDF } from 'jspdf';
import {
  formatOutlineDateReadable,
  formatOutlineTimeRange,
  getProgramOutlineFormat,
  getProgramOutlineTemplate,
  type ProgramOutlineTemplateTheme,
} from '../shared/programOutlinePresets';
import type { ProgramOutlineItem, ProgramOutlineRecord } from '../types/ekklesphere';

export interface ProgramOutlineExportOptions {
  churchName: string;
  churchLogoUrl?: string | null;
  checkinQrDataUrl?: string | null;
  scale?: number;
  imageType?: 'png' | 'jpeg';
}

export function buildOutlineExportFilename(
  outline: Pick<ProgramOutlineRecord, 'title' | 'date'>,
  extension: 'pdf' | 'png' | 'jpg'
): string {
  const slug = (outline.title || 'service-outline')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const datePart = (outline.date || '').replace(/[^0-9-]/g, '').slice(0, 10);
  return `${slug || 'service-outline'}${datePart ? `-${datePart}` : ''}.${extension}`;
}

function getInitials(name: string): string {
  const parts = (name || 'CH')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0 && !/^(the|of|and|for)$/i.test(w));
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (name || 'CH').trim().slice(0, 2).toUpperCase();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];
  const paragraphs = clean.split(/\n+/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

async function loadImageSafe(url?: string | null): Promise<HTMLImageElement | null> {
  if (!url || typeof window === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timeout = window.setTimeout(() => resolve(null), 4000);
    img.onload = () => {
      window.clearTimeout(timeout);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timeout);
      resolve(null);
    };
    img.src = url;
  });
}

function getFontFamilies(outline: ProgramOutlineRecord) {
  const display =
    outline.fontStyle === 'editorial_serif'
      ? `'Fraunces', Georgia, 'Times New Roman', serif`
      : `'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif`;
  const body = `'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif`;
  const mono = `'JetBrains Mono', ui-monospace, SFMono-Regular, monospace`;
  return { display, body, mono };
}

function drawFrameBorder(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: ProgramOutlineTemplateTheme,
  enabled: boolean
) {
  if (!enabled) return;
  ctx.save();
  ctx.strokeStyle = theme.frameColor;
  ctx.lineWidth = theme.id === 'ivory_classic' ? 1.5 : 1;
  ctx.globalAlpha = 0.65;
  ctx.strokeRect(18, 18, width - 36, height - 36);
  if (theme.id === 'ivory_classic') {
    ctx.lineWidth = 0.75;
    ctx.globalAlpha = 0.45;
    ctx.strokeRect(24, 24, width - 48, height - 48);
  }
  ctx.restore();
}

function drawHeader(
  ctx: CanvasRenderingContext2D,
  outline: ProgramOutlineRecord,
  theme: ProgramOutlineTemplateTheme,
  width: number,
  churchName: string,
  logoImg: HTMLImageElement | null,
  isContinuation = false
): number {
  const fonts = getFontFamilies(outline);
  const padX = Math.round(width * 0.085);
  const innerW = width - padX * 2;
  const isLightHeader = theme.headerBg.toLowerCase() === theme.pageBg.toLowerCase();

  if (isContinuation) {
    const contH = 82;
    ctx.fillStyle = theme.headerBg;
    ctx.fillRect(0, 0, width, contH);
    ctx.fillStyle = theme.headerAccent;
    ctx.fillRect(0, contH - 3, width, 3);

    ctx.fillStyle = theme.headerAccent;
    ctx.font = `700 10px ${fonts.body}`;
    ctx.textAlign = 'left';
    ctx.fillText((churchName || 'CHURCH PROGRAM').toUpperCase(), padX, 34);

    ctx.fillStyle = theme.headerInk;
    ctx.font = `600 18px ${fonts.display}`;
    ctx.fillText(`${outline.title} — Continued`, padX, 59);
    return contH + 24;
  }

  // Measure header content first so header band adapts cleanly
  const titleFontSize = width < 720 ? 34 : 40;
  ctx.font = `700 ${titleFontSize}px ${fonts.display}`;
  const titleLines = wrapTextLines(ctx, outline.title || 'Service Program', innerW);

  ctx.font = `italic 400 16px ${fonts.display}`;
  const themeLines = outline.theme
    ? wrapTextLines(ctx, `"${outline.theme}"`, innerW - 30)
    : [];

  let cursorY = 48;
  if (outline.displayOptions.showLogo) {
    cursorY += 66;
  } else {
    cursorY += 18;
  }
  if (outline.subtitle?.trim()) {
    cursorY += 20;
  }
  cursorY += titleLines.length * (titleFontSize + 6) + 6;
  if (themeLines.length > 0) {
    cursorY += themeLines.length * 22 + 8;
  }
  if (outline.scriptureVerse?.trim()) {
    cursorY += 22;
  }
  const headerBottomPad = isLightHeader ? 26 : 36;
  const headerH = cursorY + headerBottomPad;

  // Draw header background band
  ctx.fillStyle = theme.headerBg;
  ctx.fillRect(0, 0, width, headerH);

  // Subtle decorative gold/accent hairline strip
  if (!isLightHeader) {
    ctx.fillStyle = theme.headerAccent;
    ctx.fillRect(0, 0, width, 5);
    ctx.fillRect(0, headerH - 3, width, 3);
  } else {
    ctx.fillStyle = theme.accent;
    ctx.fillRect(padX, headerH - 1, innerW, 1.5);
  }

  // Paint centered header content
  let y = 44;
  const centerX = width / 2;
  ctx.textAlign = 'center';

  if (outline.displayOptions.showLogo) {
    const logoSize = 54;
    if (logoImg) {
      const ratio = logoImg.width / Math.max(1, logoImg.height);
      const drawW = ratio >= 1 ? logoSize : logoSize * ratio;
      const drawH = ratio >= 1 ? logoSize / ratio : logoSize;
      ctx.drawImage(logoImg, centerX - drawW / 2, y + (logoSize - drawH) / 2, drawW, drawH);
    } else {
      ctx.save();
      ctx.strokeStyle = theme.headerAccent;
      ctx.lineWidth = 1.5;
      drawRoundedRect(ctx, centerX - 24, y + 3, 48, 48, 12);
      ctx.stroke();
      ctx.fillStyle = theme.headerAccent;
      ctx.font = `700 16px ${fonts.display}`;
      ctx.fillText(getInitials(churchName), centerX, y + 33);
      ctx.restore();
    }
    y += 66;
  }

  // Church name eyebrow
  ctx.fillStyle = theme.headerAccent;
  ctx.font = `700 11px ${fonts.body}`;
  ctx.fillText((churchName || 'Ekklesphere Sanctuary').toUpperCase().split('').join(' '), centerX, y);
  y += 20;

  if (outline.subtitle?.trim()) {
    ctx.fillStyle = theme.headerMuted;
    ctx.font = `600 11px ${fonts.body}`;
    ctx.fillText(outline.subtitle.trim().toUpperCase(), centerX, y);
    y += 18;
  }

  // Main title
  ctx.fillStyle = theme.headerInk;
  ctx.font = `700 ${titleFontSize}px ${fonts.display}`;
  for (const line of titleLines) {
    ctx.fillText(line, centerX, y + titleFontSize * 0.72);
    y += titleFontSize + 6;
  }
  y += 4;

  // Decorative short diamond divider rule
  ctx.strokeStyle = theme.headerAccent;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(centerX - 42, y + 4);
  ctx.lineTo(centerX - 8, y + 4);
  ctx.moveTo(centerX + 8, y + 4);
  ctx.lineTo(centerX + 42, y + 4);
  ctx.stroke();
  ctx.fillStyle = theme.headerAccent;
  ctx.beginPath();
  ctx.moveTo(centerX, y);
  ctx.lineTo(centerX + 4, y + 4);
  ctx.lineTo(centerX, y + 8);
  ctx.lineTo(centerX - 4, y + 4);
  ctx.closePath();
  ctx.fill();
  y += 18;

  if (themeLines.length > 0) {
    ctx.fillStyle = theme.headerInk;
    ctx.globalAlpha = 0.92;
    ctx.font = `italic 400 16px ${fonts.display}`;
    for (const line of themeLines) {
      ctx.fillText(line, centerX, y + 10);
      y += 22;
    }
    ctx.globalAlpha = 1;
  }

  if (outline.scriptureVerse?.trim()) {
    ctx.fillStyle = theme.headerAccent;
    ctx.font = `600 12px ${fonts.body}`;
    ctx.fillText(outline.scriptureVerse.trim(), centerX, y + 10);
    y += 20;
  }

  // Metadata strip below header
  const metaItems: Array<{ label: string; value: string }> = [];
  if (outline.date) {
    metaItems.push({ label: 'DATE', value: formatOutlineDateReadable(outline.date) });
  }
  const timeRange = formatOutlineTimeRange(outline.startTime, outline.endTime);
  if (timeRange) {
    metaItems.push({ label: 'TIME', value: timeRange });
  }
  if (outline.venue?.trim()) {
    metaItems.push({ label: 'VENUE', value: outline.venue.trim() });
  }
  if (outline.officiatingMinister?.trim()) {
    metaItems.push({ label: 'HOST / MINISTER', value: outline.officiatingMinister.trim() });
  }

  let nextY = headerH + 22;
  if (metaItems.length > 0) {
    const cols = metaItems.length >= 3 && width >= 660 ? metaItems.length : Math.min(2, metaItems.length);
    const rows = Math.ceil(metaItems.length / cols);
    const stripH = rows * 44 + 14;
    ctx.fillStyle = theme.paperCardBg;
    drawRoundedRect(ctx, padX, nextY, innerW, stripH, 10);
    ctx.fill();
    ctx.strokeStyle = theme.divider;
    ctx.lineWidth = 1;
    ctx.stroke();

    const colW = innerW / cols;
    metaItems.forEach((entry, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const cellCenterX = padX + c * colW + colW / 2;
      const cellY = nextY + 20 + r * 44;

      if (c > 0) {
        ctx.strokeStyle = theme.divider;
        ctx.beginPath();
        ctx.moveTo(padX + c * colW, nextY + 12 + r * 44);
        ctx.lineTo(padX + c * colW, nextY + 42 + r * 44);
        ctx.stroke();
      }

      ctx.textAlign = 'center';
      ctx.fillStyle = theme.accent;
      ctx.font = `700 9px ${fonts.body}`;
      ctx.fillText(entry.label, cellCenterX, cellY);

      ctx.fillStyle = theme.ink;
      ctx.font = `600 12px ${fonts.body}`;
      const fitted = entry.value.length > 34 ? `${entry.value.slice(0, 32)}…` : entry.value;
      ctx.fillText(fitted, cellCenterX, cellY + 16);
    });

    nextY += stripH + 26;
  }

  // Order of Service heading
  ctx.textAlign = 'left';
  ctx.fillStyle = theme.accent;
  ctx.font = `700 10px ${fonts.body}`;
  ctx.fillText('ORDER OF SERVICE', padX, nextY);
  ctx.strokeStyle = theme.divider;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX + 120, nextY - 3);
  ctx.lineTo(padX + innerW, nextY - 3);
  ctx.stroke();
  return nextY + 14;
}

function measureProgramItem(
  ctx: CanvasRenderingContext2D,
  item: ProgramOutlineItem,
  outline: ProgramOutlineRecord,
  innerW: number
): { height: number; titleLines: string[]; noteLines: string[]; metaLine: string } {
  const fonts = getFontFamilies(outline);
  if (item.type === 'divider') {
    const noteLines = item.notes ? wrapTextLines(ctx, item.notes, innerW - 28) : [];
    return {
      height: 36 + noteLines.length * 15,
      titleLines: [item.title],
      noteLines,
      metaLine: '',
    };
  }

  const timeColW = outline.displayOptions.showTimes ? 88 : 0;
  const contentW = innerW - timeColW - (timeColW > 0 ? 18 : 0);
  ctx.font = `700 14.5px ${fonts.body}`;
  const titleLines = wrapTextLines(ctx, item.title, contentW);

  const metaParts: string[] = [];
  if (outline.displayOptions.showLeads && item.lead?.trim()) metaParts.push(item.lead.trim());
  if (outline.displayOptions.showScriptureOrSong && item.scriptureOrSong?.trim()) {
    metaParts.push(item.scriptureOrSong.trim());
  }
  if (item.category?.trim()) {
    metaParts.push(item.category.trim());
  }
  const metaLine = metaParts.join('  ·  ');

  ctx.font = `400 12px ${fonts.body}`;
  const noteLines = item.notes ? wrapTextLines(ctx, item.notes, contentW) : [];

  let h = Math.max(24, titleLines.length * 19);
  if (metaLine) h += 17;
  if (noteLines.length > 0) h += noteLines.length * 16 + 2;
  h += 22; // row padding
  return { height: h, titleLines, noteLines, metaLine };
}

function drawProgramItem(
  ctx: CanvasRenderingContext2D,
  item: ProgramOutlineItem,
  outline: ProgramOutlineRecord,
  theme: ProgramOutlineTemplateTheme,
  x: number,
  y: number,
  innerW: number,
  measured: ReturnType<typeof measureProgramItem>,
  showBottomLine: boolean
): number {
  const fonts = getFontFamilies(outline);

  if (item.type === 'divider') {
    const bandH = measured.height - 8;
    ctx.fillStyle = theme.dividerBandBg;
    drawRoundedRect(ctx, x, y + 2, innerW, bandH, 6);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.fillStyle = theme.dividerBandInk;
    ctx.font = `700 10.5px ${fonts.body}`;
    ctx.fillText(item.title.toUpperCase(), x + 14, y + 20);

    if (measured.noteLines.length > 0) {
      ctx.fillStyle = theme.mutedInk;
      ctx.font = `italic 400 11.5px ${fonts.body}`;
      measured.noteLines.forEach((line, idx) => {
        ctx.fillText(line, x + 14, y + 36 + idx * 15);
      });
    }
    return y + measured.height;
  }

  const timeColW = outline.displayOptions.showTimes ? 88 : 0;
  const contentX = timeColW > 0 ? x + timeColW + 18 : x;
  const topY = y + 10;

  if (outline.displayOptions.showTimes) {
    ctx.textAlign = 'left';
    ctx.fillStyle = theme.timeColor;
    ctx.font = `600 12px ${fonts.mono}`;
    ctx.fillText(item.time || '—', x, topY + 13);

    if (outline.displayOptions.showDurations && item.durationMinutes) {
      ctx.fillStyle = theme.mutedInk;
      ctx.font = `500 10px ${fonts.mono}`;
      ctx.fillText(`${item.durationMinutes} min`, x, topY + 28);
    }
  }

  let curY = topY;
  ctx.textAlign = 'left';
  ctx.fillStyle = theme.ink;
  ctx.font = `700 14.5px ${fonts.body}`;
  for (const line of measured.titleLines) {
    ctx.fillText(line, contentX, curY + 13);
    curY += 19;
  }

  if (measured.metaLine) {
    ctx.fillStyle = theme.accent;
    ctx.font = `500 11.5px ${fonts.body}`;
    ctx.fillText(measured.metaLine, contentX, curY + 11);
    curY += 17;
  }

  if (measured.noteLines.length > 0) {
    ctx.fillStyle = theme.mutedInk;
    ctx.font = `400 11.5px ${fonts.body}`;
    for (const line of measured.noteLines) {
      ctx.fillText(line, contentX, curY + 11);
      curY += 16;
    }
  }

  if (showBottomLine) {
    ctx.strokeStyle = theme.divider;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + measured.height - 2);
    ctx.lineTo(x + innerW, y + measured.height - 2);
    ctx.stroke();
  }

  return y + measured.height;
}

function measureExtrasHeight(
  ctx: CanvasRenderingContext2D,
  outline: ProgramOutlineRecord,
  innerW: number,
  hasQr: boolean
): number {
  const fonts = getFontFamilies(outline);
  let h = 0;

  const hasAnnouncements =
    outline.displayOptions.showAnnouncements && outline.announcements.length > 0;
  const hasGiving =
    outline.displayOptions.showGivingInfo && Boolean(outline.givingNote?.trim());

  if (hasAnnouncements || hasGiving) {
    h += 24;
    if (hasAnnouncements) {
      h += 26;
      ctx.font = `400 12px ${fonts.body}`;
      for (const ann of outline.announcements) {
        const lines = wrapTextLines(ctx, ann.detail || '', innerW - 28);
        h += 20 + Math.max(1, lines.length) * 16 + 8;
      }
    }
    if (hasGiving) {
      ctx.font = `400 12px ${fonts.body}`;
      const lines = wrapTextLines(ctx, outline.givingNote || '', innerW - 28);
      h += 38 + lines.length * 16;
    }
    h += 16;
  }

  // Footer band height
  const blessingLines = outline.footerBlessing?.trim()
    ? (() => {
        ctx.font = `italic 400 13px ${fonts.display}`;
        return wrapTextLines(ctx, outline.footerBlessing, hasQr ? innerW - 108 : innerW - 24);
      })()
    : [];

  const footerH = Math.max(hasQr ? 104 : 74, 48 + blessingLines.length * 18 + (outline.displayOptions.showFooterContact && outline.contactLine ? 20 : 0));
  return h + footerH;
}

function drawExtrasAndFooter(
  ctx: CanvasRenderingContext2D,
  outline: ProgramOutlineRecord,
  theme: ProgramOutlineTemplateTheme,
  width: number,
  height: number,
  startY: number,
  qrImg: HTMLImageElement | null,
  pageNumber?: number,
  totalPages?: number
) {
  const fonts = getFontFamilies(outline);
  const padX = Math.round(width * 0.085);
  const innerW = width - padX * 2;
  let y = startY;

  const hasAnnouncements =
    outline.displayOptions.showAnnouncements && outline.announcements.length > 0;
  const hasGiving =
    outline.displayOptions.showGivingInfo && Boolean(outline.givingNote?.trim());

  if (hasAnnouncements || hasGiving) {
    y += 14;
    if (hasAnnouncements) {
      const boxStart = y;
      const annContent: Array<{ title: string; detailLines: string[] }> = [];
      ctx.font = `400 12px ${fonts.body}`;
      let boxH = 38;
      for (const ann of outline.announcements) {
        const detailLines = wrapTextLines(ctx, ann.detail || '', innerW - 32);
        annContent.push({ title: ann.title, detailLines });
        boxH += 19 + Math.max(0, detailLines.length) * 16 + 8;
      }
      boxH += 6;

      ctx.fillStyle = theme.paperCardBg;
      drawRoundedRect(ctx, padX, boxStart, innerW, boxH, 10);
      ctx.fill();
      ctx.strokeStyle = theme.divider;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.fillStyle = theme.accent;
      ctx.font = `700 10px ${fonts.body}`;
      ctx.fillText('ANNOUNCEMENTS & HIGHLIGHTS', padX + 16, boxStart + 22);

      let ay = boxStart + 40;
      for (const item of annContent) {
        if (item.title) {
          ctx.fillStyle = theme.ink;
          ctx.font = `700 12.5px ${fonts.body}`;
          ctx.fillText(item.title, padX + 16, ay);
          ay += 16;
        }
        ctx.fillStyle = theme.mutedInk;
        ctx.font = `400 11.5px ${fonts.body}`;
        for (const line of item.detailLines) {
          ctx.fillText(line, padX + 16, ay);
          ay += 16;
        }
        ay += 8;
      }
      y = boxStart + boxH + 14;
    }

    if (hasGiving) {
      ctx.font = `400 12px ${fonts.body}`;
      const givingLines = wrapTextLines(ctx, outline.givingNote || '', innerW - 32);
      const boxH = 34 + givingLines.length * 16 + 8;
      ctx.fillStyle = theme.accentSoft;
      drawRoundedRect(ctx, padX, y, innerW, boxH, 10);
      ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = theme.accent;
      ctx.font = `700 10px ${fonts.body}`;
      ctx.fillText('TITHES & OFFERINGS', padX + 16, y + 20);
      ctx.fillStyle = theme.ink;
      ctx.font = `400 12px ${fonts.body}`;
      let gy = y + 36;
      for (const line of givingLines) {
        ctx.fillText(line, padX + 16, gy);
        gy += 16;
      }
    }
  }

  // Footer band anchored neatly to bottom of page
  const hasQr = Boolean(qrImg && outline.displayOptions.showCheckinQr);
  const footerBlessingLines = outline.footerBlessing?.trim()
    ? (() => {
        ctx.font = `italic 400 13px ${fonts.display}`;
        return wrapTextLines(ctx, outline.footerBlessing, hasQr ? innerW - 108 : innerW - 12);
      })()
    : [];

  const footerH = Math.max(
    hasQr ? 104 : 74,
    46 +
      footerBlessingLines.length * 18 +
      (outline.displayOptions.showFooterContact && outline.contactLine ? 18 : 0)
  );
  const footerY = height - footerH;

  ctx.fillStyle = theme.footerBg;
  ctx.fillRect(0, footerY, width, footerH);

  ctx.fillStyle = theme.headerAccent;
  ctx.fillRect(0, footerY, width, 2);

  let fy = footerY + 28;
  ctx.textAlign = hasQr ? 'left' : 'center';
  const textAnchorX = hasQr ? padX : width / 2;

  if (footerBlessingLines.length > 0) {
    ctx.fillStyle = theme.footerInk;
    ctx.font = `italic 400 13px ${fonts.display}`;
    for (const line of footerBlessingLines) {
      ctx.fillText(line, textAnchorX, fy);
      fy += 18;
    }
  }

  if (outline.displayOptions.showFooterContact && outline.contactLine?.trim()) {
    ctx.fillStyle = theme.footerMuted;
    ctx.font = `500 10.5px ${fonts.body}`;
    ctx.fillText(outline.contactLine.trim(), textAnchorX, fy + 6);
  }

  if (pageNumber && totalPages && totalPages > 1) {
    ctx.textAlign = 'right';
    ctx.fillStyle = theme.footerMuted;
    ctx.font = `500 10px ${fonts.mono}`;
    ctx.fillText(`Page ${pageNumber} of ${totalPages}`, width - padX, height - 14);
  }

  if (hasQr && qrImg) {
    const qrBox = 72;
    const qrX = width - padX - qrBox;
    const qrY = footerY + (footerH - qrBox) / 2 - 4;
    ctx.fillStyle = '#FFFFFF';
    drawRoundedRect(ctx, qrX - 5, qrY - 5, qrBox + 10, qrBox + 22, 8);
    ctx.fill();
    ctx.drawImage(qrImg, qrX, qrY, qrBox, qrBox);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0B1F33';
    ctx.font = `700 8px ${fonts.body}`;
    ctx.fillText('SCAN TO CHECK IN', qrX + qrBox / 2, qrY + qrBox + 11);
  }
}

async function ensureFontsReady(): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 1200)),
      ]);
    } catch {
      // Proceed with fallback system fonts cleanly
    }
  }
}

/**
 * Renders the full program outline to an auto-height retina canvas for crisp PNG/JPEG download.
 */
export async function renderProgramOutlineToCanvas(
  outline: ProgramOutlineRecord,
  options: ProgramOutlineExportOptions
): Promise<HTMLCanvasElement> {
  await ensureFontsReady();
  const format = getProgramOutlineFormat(outline.format);
  const theme = getProgramOutlineTemplate(outline.templateId);
  const scale = options.scale ?? 2;
  const width = format.widthPx;
  const padX = Math.round(width * 0.085);
  const innerW = width - padX * 2;

  const [logoImg, qrImg] = await Promise.all([
    outline.displayOptions.showLogo ? loadImageSafe(options.churchLogoUrl) : Promise.resolve(null),
    outline.displayOptions.showCheckinQr
      ? loadImageSafe(options.checkinQrDataUrl)
      : Promise.resolve(null),
  ]);

  // Measurement pass
  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = width;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext('2d')!;
  const contentStartY = drawHeader(mctx, outline, theme, width, options.churchName, logoImg, false);
  const measuredItems = outline.items.map((item) => measureProgramItem(mctx, item, outline, innerW));
  const itemsH = measuredItems.reduce((acc, m) => acc + m.height, 0);
  const extrasH = measureExtrasHeight(mctx, outline, innerW, Boolean(qrImg));

  const totalHeight = Math.max(format.minHeightPx, contentStartY + itemsH + extrasH + 28);

  // Actual retina render pass
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(totalHeight * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  // Base paper background
  ctx.fillStyle = theme.pageBg;
  ctx.fillRect(0, 0, width, totalHeight);

  // Draw Header & Metadata
  let y = drawHeader(ctx, outline, theme, width, options.churchName, logoImg, false);

  // Draw Schedule items
  for (let i = 0; i < outline.items.length; i++) {
    const nextItem = outline.items[i + 1];
    const showLine = Boolean(nextItem && nextItem.type !== 'divider');
    y = drawProgramItem(ctx, outline.items[i], outline, theme, padX, y, innerW, measuredItems[i], showLine);
  }

  // Draw extras + footer anchored to bottom
  drawExtrasAndFooter(ctx, outline, theme, width, totalHeight, y, qrImg);
  drawFrameBorder(ctx, width, totalHeight, theme, outline.displayOptions.showBorderFrame);

  return canvas;
}

/**
 * Triggers a high-DPI PNG or JPEG image download of the program outline.
 */
export async function exportProgramOutlineAsImage(
  outline: ProgramOutlineRecord,
  options: ProgramOutlineExportOptions
): Promise<string> {
  const imageType = options.imageType || 'png';
  const canvas = await renderProgramOutlineToCanvas(outline, options);
  const mime = imageType === 'jpeg' ? 'image/jpeg' : 'image/png';
  const dataUrl = canvas.toDataURL(mime, imageType === 'jpeg' ? 0.94 : undefined);
  const filename = buildOutlineExportFilename(outline, imageType === 'jpeg' ? 'jpg' : 'png');

  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return filename;
}

/**
 * Generates and downloads a true paginated PDF matching the selected paper format.
 */
export async function exportProgramOutlineAsPdf(
  outline: ProgramOutlineRecord,
  options: ProgramOutlineExportOptions
): Promise<string> {
  await ensureFontsReady();
  const format = getProgramOutlineFormat(outline.format);
  const theme = getProgramOutlineTemplate(outline.templateId);
  const scale = options.scale ?? 2;
  const width = format.widthPx;
  const pageHeight = format.minHeightPx;
  const padX = Math.round(width * 0.085);
  const innerW = width - padX * 2;

  const [logoImg, qrImg] = await Promise.all([
    outline.displayOptions.showLogo ? loadImageSafe(options.churchLogoUrl) : Promise.resolve(null),
    outline.displayOptions.showCheckinQr
      ? loadImageSafe(options.checkinQrDataUrl)
      : Promise.resolve(null),
  ]);

  // Measure items and group cleanly into pages
  const mCanvas = document.createElement('canvas');
  mCanvas.width = width;
  mCanvas.height = 100;
  const mctx = mCanvas.getContext('2d')!;
  const firstStartY = drawHeader(mctx, outline, theme, width, options.churchName, logoImg, false);
  const contStartY = drawHeader(mctx, outline, theme, width, options.churchName, logoImg, true);
  const measuredItems = outline.items.map((item) => measureProgramItem(mctx, item, outline, innerW));
  const extrasH = measureExtrasHeight(mctx, outline, innerW, Boolean(qrImg));

  const pages: Array<{ indices: number[]; isFirst: boolean; drawExtras: boolean }> = [];
  let currentIndices: number[] = [];
  let cursorY = firstStartY;
  const safeBottomWithoutExtras = pageHeight - 54;

  for (let i = 0; i < outline.items.length; i++) {
    const h = measuredItems[i].height;
    if (currentIndices.length > 0 && cursorY + h > safeBottomWithoutExtras) {
      pages.push({ indices: currentIndices, isFirst: pages.length === 0, drawExtras: false });
      currentIndices = [];
      cursorY = contStartY;
    }
    currentIndices.push(i);
    cursorY += h;
  }

  // Decide whether extras & footer fit on the current final page
  if (cursorY + extrasH + 14 <= pageHeight) {
    pages.push({ indices: currentIndices, isFirst: pages.length === 0, drawExtras: true });
  } else {
    pages.push({ indices: currentIndices, isFirst: pages.length === 0, drawExtras: false });
    pages.push({ indices: [], isFirst: false, drawExtras: true });
  }

  const orientation = format.pdfWidthMm > format.pdfHeightMm ? 'landscape' : 'portrait';
  const pdf = new jsPDF({
    orientation,
    unit: 'mm',
    format: [format.pdfWidthMm, format.pdfHeightMm],
    compress: true,
  });

  for (let p = 0; p < pages.length; p++) {
    const pageSpec = pages[p];
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(pageHeight * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(scale, scale);

    ctx.fillStyle = theme.pageBg;
    ctx.fillRect(0, 0, width, pageHeight);

    let y = drawHeader(
      ctx,
      outline,
      theme,
      width,
      options.churchName,
      logoImg,
      !pageSpec.isFirst
    );

    for (let j = 0; j < pageSpec.indices.length; j++) {
      const idx = pageSpec.indices[j];
      const nextIdx = pageSpec.indices[j + 1];
      const nextItem = nextIdx !== undefined ? outline.items[nextIdx] : undefined;
      const showLine = Boolean(nextItem && nextItem.type !== 'divider');
      y = drawProgramItem(
        ctx,
        outline.items[idx],
        outline,
        theme,
        padX,
        y,
        innerW,
        measuredItems[idx],
        showLine
      );
    }

    if (pageSpec.drawExtras) {
      drawExtrasAndFooter(
        ctx,
        outline,
        theme,
        width,
        pageHeight,
        y,
        qrImg,
        p + 1,
        pages.length
      );
    } else if (pages.length > 1) {
      const fonts = getFontFamilies(outline);
      ctx.textAlign = 'right';
      ctx.fillStyle = theme.mutedInk;
      ctx.font = `500 10px ${fonts.mono}`;
      ctx.fillText(`Page ${p + 1} of ${pages.length}`, width - padX, pageHeight - 28);
    }

    drawFrameBorder(ctx, width, pageHeight, theme, outline.displayOptions.showBorderFrame);

    if (p > 0) {
      pdf.addPage([format.pdfWidthMm, format.pdfHeightMm], orientation);
    }
    const imgData = canvas.toDataURL('image/png');
    pdf.addImage(imgData, 'PNG', 0, 0, format.pdfWidthMm, format.pdfHeightMm, undefined, 'FAST');
  }

  const filename = buildOutlineExportFilename(outline, 'pdf');
  pdf.save(filename);
  return filename;
}
