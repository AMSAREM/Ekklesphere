import type {
  ProgramOutlineDisplayOptions,
  ProgramOutlineFormat,
  ProgramOutlineItem,
  ProgramOutlineRecord,
  ProgramOutlineTemplateId,
} from '../types/ekklesphere';

export interface ProgramOutlineTemplateTheme {
  id: ProgramOutlineTemplateId;
  name: string;
  description: string;
  isDark: boolean;
  pageBg: string;
  headerBg: string;
  headerInk: string;
  headerMuted: string;
  headerAccent: string;
  paperCardBg: string;
  ink: string;
  mutedInk: string;
  accent: string;
  accentSoft: string;
  divider: string;
  frameColor: string;
  dividerBandBg: string;
  dividerBandInk: string;
  timeColor: string;
  footerBg: string;
  footerInk: string;
  footerMuted: string;
  swatchColors: [string, string, string];
}

export const PROGRAM_OUTLINE_TEMPLATES: readonly ProgramOutlineTemplateTheme[] = [
  {
    id: 'royal_navy',
    name: 'Cathedral Navy',
    description: 'Deep navy header, alabaster paper & warm gold rules',
    isDark: false,
    pageBg: '#FBF9F4',
    headerBg: '#0B1F33',
    headerInk: '#FFFDF9',
    headerMuted: '#C5CFD8',
    headerAccent: '#E3B44B',
    paperCardBg: '#F4EFE4',
    ink: '#0F2236',
    mutedInk: '#546373',
    accent: '#A9781A',
    accentSoft: '#F3E9D2',
    divider: '#E2DAC8',
    frameColor: '#D5C39A',
    dividerBandBg: '#F2ECE0',
    dividerBandInk: '#8A5F12',
    timeColor: '#0B1F33',
    footerBg: '#0B1F33',
    footerInk: '#FFFDF9',
    footerMuted: '#B8C4CF',
    swatchColors: ['#0B1F33', '#E3B44B', '#FBF9F4'],
  },
  {
    id: 'ivory_classic',
    name: 'Sanctuary Ivory',
    description: 'Timeless double-framed cream bulletin with bronze ink',
    isDark: false,
    pageBg: '#FBF8F1',
    headerBg: '#FBF8F1',
    headerInk: '#1E232E',
    headerMuted: '#635B4C',
    headerAccent: '#8C6226',
    paperCardBg: '#F2ECE0',
    ink: '#1E232E',
    mutedInk: '#5D5649',
    accent: '#8C6226',
    accentSoft: '#EDE3D0',
    divider: '#DED3BE',
    frameColor: '#B89B6A',
    dividerBandBg: '#F0E8D9',
    dividerBandInk: '#77511A',
    timeColor: '#77511A',
    footerBg: '#F2ECE0',
    footerInk: '#1E232E',
    footerMuted: '#635B4C',
    swatchColors: ['#FBF8F1', '#8C6226', '#1E232E'],
  },
  {
    id: 'ekklesphere_indigo',
    name: 'Modern Indigo',
    description: 'Crisp white sheet with signature Ekklesphere indigo',
    isDark: false,
    pageBg: '#FFFFFF',
    headerBg: '#4638C9',
    headerInk: '#FFFFFF',
    headerMuted: '#DCD8FF',
    headerAccent: '#B8AEFF',
    paperCardBg: '#F4F3FF',
    ink: '#1D1B3A',
    mutedInk: '#5B607C',
    accent: '#5646E3',
    accentSoft: '#ECE9FF',
    divider: '#E5E7F2',
    frameColor: '#D4CFF8',
    dividerBandBg: '#F3F2FC',
    dividerBandInk: '#4A3BBF',
    timeColor: '#4638C9',
    footerBg: '#1D1B3A',
    footerInk: '#FFFFFF',
    footerMuted: '#C2C4DC',
    swatchColors: ['#4638C9', '#1D1B3A', '#FFFFFF'],
  },
  {
    id: 'sage_olive',
    name: 'Grace Botanical',
    description: 'Soft linen paper with deep forest green & muted sage',
    isDark: false,
    pageBg: '#F6F7F2',
    headerBg: '#1E3A32',
    headerInk: '#F7FAF7',
    headerMuted: '#C5D8D0',
    headerAccent: '#A6C6B4',
    paperCardBg: '#EBF0E8',
    ink: '#1A2E28',
    mutedInk: '#4F635B',
    accent: '#2D6252',
    accentSoft: '#DFECE5',
    divider: '#D6DFD6',
    frameColor: '#9FB8AA',
    dividerBandBg: '#E7EEE7',
    dividerBandInk: '#255244',
    timeColor: '#1E3A32',
    footerBg: '#1E3A32',
    footerInk: '#F7FAF7',
    footerMuted: '#BFD2C9',
    swatchColors: ['#1E3A32', '#A6C6B4', '#F6F7F2'],
  },
  {
    id: 'burgundy_vespers',
    name: 'Vespers Burgundy',
    description: 'Regal wine & champagne palette for communion & holidays',
    isDark: false,
    pageBg: '#FAF6F4',
    headerBg: '#5A1E2B',
    headerInk: '#FFF9F5',
    headerMuted: '#E5CDD1',
    headerAccent: '#DEC08A',
    paperCardBg: '#F3E9E6',
    ink: '#2A181C',
    mutedInk: '#695055',
    accent: '#6F2434',
    accentSoft: '#F1E2E4',
    divider: '#E2D2CE',
    frameColor: '#CCA9A0',
    dividerBandBg: '#F2E7E4',
    dividerBandInk: '#5A1E2B',
    timeColor: '#5A1E2B',
    footerBg: '#461621',
    footerInk: '#FFF9F5',
    footerMuted: '#DFC7CA',
    swatchColors: ['#5A1E2B', '#DEC08A', '#FAF6F4'],
  },
  {
    id: 'midnight_worship',
    name: 'Midnight Worship',
    description: 'Bold dark slate poster with warm gold highlights for social',
    isDark: true,
    pageBg: '#0F172A',
    headerBg: '#16213A',
    headerInk: '#F8FAFC',
    headerMuted: '#9FB0C8',
    headerAccent: '#F0C66A',
    paperCardBg: '#18243E',
    ink: '#F1F5F9',
    mutedInk: '#A8B7CC',
    accent: '#F0C66A',
    accentSoft: '#25314B',
    divider: '#273654',
    frameColor: '#8B7340',
    dividerBandBg: '#1B2844',
    dividerBandInk: '#F0C66A',
    timeColor: '#F0C66A',
    footerBg: '#090F1D',
    footerInk: '#F8FAFC',
    footerMuted: '#94A3B8',
    swatchColors: ['#0F172A', '#F0C66A', '#1E293B'],
  },
] as const;

export function getProgramOutlineTemplate(id?: ProgramOutlineTemplateId | string): ProgramOutlineTemplateTheme {
  return (
    PROGRAM_OUTLINE_TEMPLATES.find((t) => t.id === id) || PROGRAM_OUTLINE_TEMPLATES[0]
  );
}

export interface ProgramOutlineFormatSpec {
  id: ProgramOutlineFormat;
  label: string;
  shortLabel: string;
  dimensionsLabel: string;
  /** Logical canvas coordinate width in px (exported at 2x DPI) */
  widthPx: number;
  /** Minimum logical canvas height in px (auto-expands for PNG; paginates for PDF) */
  minHeightPx: number;
  /** jsPDF page width in mm */
  pdfWidthMm: number;
  /** jsPDF page height in mm */
  pdfHeightMm: number;
  /** Preview CSS aspect class hint */
  maxPreviewWidthPx: number;
}

export const PROGRAM_OUTLINE_FORMATS: readonly ProgramOutlineFormatSpec[] = [
  {
    id: 'a4_portrait',
    label: 'A4 Bulletin (Portrait)',
    shortLabel: 'A4',
    dimensionsLabel: '210 × 297 mm',
    widthPx: 794,
    minHeightPx: 1123,
    pdfWidthMm: 210,
    pdfHeightMm: 297,
    maxPreviewWidthPx: 660,
  },
  {
    id: 'a5_card',
    label: 'A5 Program Card',
    shortLabel: 'A5',
    dimensionsLabel: '148 × 210 mm',
    widthPx: 680,
    minHeightPx: 964,
    pdfWidthMm: 148,
    pdfHeightMm: 210,
    maxPreviewWidthPx: 540,
  },
  {
    id: 'social_square',
    label: 'Social Post (1:1)',
    shortLabel: 'Square',
    dimensionsLabel: '1080 × 1080 px',
    widthPx: 840,
    minHeightPx: 840,
    pdfWidthMm: 210,
    pdfHeightMm: 210,
    maxPreviewWidthPx: 600,
  },
  {
    id: 'story_vertical',
    label: 'WhatsApp / Story (9:16)',
    shortLabel: 'Story',
    dimensionsLabel: '1080 × 1920 px',
    widthPx: 720,
    minHeightPx: 1280,
    pdfWidthMm: 148,
    pdfHeightMm: 263,
    maxPreviewWidthPx: 460,
  },
] as const;

export function getProgramOutlineFormat(id?: ProgramOutlineFormat | string): ProgramOutlineFormatSpec {
  return (
    PROGRAM_OUTLINE_FORMATS.find((f) => f.id === id) || PROGRAM_OUTLINE_FORMATS[0]
  );
}

export const DEFAULT_DISPLAY_OPTIONS: ProgramOutlineDisplayOptions = {
  showLogo: true,
  showTimes: true,
  showDurations: true,
  showLeads: true,
  showScriptureOrSong: true,
  showBorderFrame: true,
  showCheckinQr: false,
  showAnnouncements: true,
  showGivingInfo: true,
  showFooterContact: true,
};

function makeItemId(prefix: string, idx: number): string {
  return `${prefix}-${idx}-${Math.random().toString(36).slice(2, 7)}`;
}

export function parseTimeToMinutes(rawTime?: string | null): number | null {
  if (!rawTime) return null;
  const clean = rawTime.trim().toUpperCase();
  const match24 = /^(\d{1,2}):(\d{2})$/.exec(clean);
  if (match24) {
    const h = Number(match24[1]);
    const m = Number(match24[2]);
    if (h >= 0 && h < 24 && m >= 0 && m < 60) return h * 60 + m;
    return null;
  }
  const match12 = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/.exec(clean);
  if (match12) {
    let h = Number(match12[1]);
    const m = Number(match12[2]);
    const suffix = match12[3];
    if (h < 1 || h > 12 || m < 0 || m > 59) return null;
    if (suffix === 'PM' && h !== 12) h += 12;
    if (suffix === 'AM' && h === 12) h = 0;
    return h * 60 + m;
  }
  return null;
}

export function formatMinutesToDisplayTime(totalMinutes: number): string {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hours24 = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  const suffix = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(mins).padStart(2, '0')} ${suffix}`;
}

export function formatMinutesTo24hTime(totalMinutes: number): string {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hours24 = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  return `${String(hours24).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

/**
 * Recalculates start times sequentially for every segment based on service startTime + each segment duration.
 */
export function recalculateScheduleTimes(
  startTime: string,
  items: ProgramOutlineItem[]
): { items: ProgramOutlineItem[]; endTime: string | null } {
  const startMins = parseTimeToMinutes(startTime);
  if (startMins === null) {
    return { items, endTime: null };
  }
  let cursor = startMins;
  const updated = items.map((item) => {
    if (item.type === 'divider') {
      return { ...item };
    }
    const duration =
      typeof item.durationMinutes === 'number' && Number.isFinite(item.durationMinutes) && item.durationMinutes > 0
        ? Math.round(item.durationMinutes)
        : 10;
    const nextItem: ProgramOutlineItem = {
      ...item,
      time: formatMinutesToDisplayTime(cursor),
      durationMinutes: duration,
    };
    cursor += duration;
    return nextItem;
  });
  return {
    items: updated,
    endTime: formatMinutesTo24hTime(cursor),
  };
}

export function formatOutlineDateReadable(isoDate?: string): string {
  if (!isoDate) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function formatOutlineTimeRange(startTime?: string, endTime?: string): string {
  const sMins = parseTimeToMinutes(startTime);
  const eMins = parseTimeToMinutes(endTime);
  const startFormatted = sMins !== null ? formatMinutesToDisplayTime(sMins) : startTime || '';
  const endFormatted = eMins !== null ? formatMinutesToDisplayTime(eMins) : endTime || '';
  if (startFormatted && endFormatted) return `${startFormatted} – ${endFormatted}`;
  return startFormatted || endFormatted || '';
}

export interface ProgramStarterPreset {
  id: string;
  label: string;
  tagline: string;
  templateId: ProgramOutlineTemplateId;
  format: ProgramOutlineFormat;
  defaultTitle: string;
  defaultSubtitle: string;
  defaultTheme: string;
  defaultScripture: string;
  defaultStartTime: string;
  defaultFooterBlessing: string;
  items: Omit<ProgramOutlineItem, 'id'>[];
  announcements: { title: string; detail: string }[];
}

export const PROGRAM_STARTER_PRESETS: readonly ProgramStarterPreset[] = [
  {
    id: 'sunday_worship',
    label: 'Sunday Worship Service',
    tagline: 'Complete liturgy from call to worship to benediction',
    templateId: 'royal_navy',
    format: 'a4_portrait',
    defaultTitle: 'Sunday Worship Service',
    defaultSubtitle: 'Order of Service',
    defaultTheme: 'Rooted in Grace, Sent in Hope',
    defaultScripture: 'Colossians 2:6–7',
    defaultStartTime: '09:00',
    defaultFooterBlessing:
      'May the grace of the Lord Jesus Christ, the love of God, and the fellowship of the Holy Spirit be with you all.',
    items: [
      { type: 'divider', time: '', title: 'Gathering & Praise', notes: 'Sanctuary doors open 15 minutes prior' },
      { type: 'segment', time: '9:00 AM', durationMinutes: 5, title: 'Prelude & Quiet Reflection', lead: 'Instrumental Team', category: 'Music' },
      { type: 'segment', time: '9:05 AM', durationMinutes: 10, title: 'Opening Prayer & Call to Worship', lead: 'Presiding Elder', category: 'Prayer', scriptureOrSong: 'Psalm 100' },
      { type: 'segment', time: '9:15 AM', durationMinutes: 25, title: 'Praise & Worship', lead: 'Worship & Choir Team', category: 'Worship' },
      { type: 'segment', time: '9:40 AM', durationMinutes: 10, title: 'Welcome & First-Time Guest Recognition', lead: 'Hospitality Lead', category: 'Welcome' },
      { type: 'divider', time: '', title: 'The Word & Response' },
      { type: 'segment', time: '9:50 AM', durationMinutes: 10, title: 'Scripture Reading & Intercessory Prayer', lead: 'Ministry Leader', category: 'Scripture', scriptureOrSong: 'Colossians 2:1–10' },
      { type: 'segment', time: '10:00 AM', durationMinutes: 10, title: 'Tithes, Offerings & Thanksgiving', lead: 'Finance Steward', category: 'Giving' },
      { type: 'segment', time: '10:10 AM', durationMinutes: 35, title: 'Sermon / Teaching of the Word', lead: 'Senior Pastor', category: 'Word' },
      { type: 'segment', time: '10:45 AM', durationMinutes: 10, title: 'Ministry Time & Altar Response', lead: 'Pastoral Team', category: 'Prayer' },
      { type: 'segment', time: '10:55 AM', durationMinutes: 10, title: 'Announcements & Benediction', lead: 'Church Secretary', category: 'Closing' },
    ],
    announcements: [
      {
        title: 'Midweek Bible Study',
        detail: 'Every Wednesday at 6:30 PM in the Fellowship Hall and online.',
      },
      {
        title: 'New Members Welcome Reception',
        detail: 'Join our pastors immediately after service in the courtyard.',
      },
    ],
  },
  {
    id: 'communion_thanksgiving',
    label: 'Communion Service',
    tagline: 'Solemn burgundy & champagne Lord’s Table order',
    templateId: 'burgundy_vespers',
    format: 'a4_portrait',
    defaultTitle: 'Holy Communion & Thanksgiving',
    defaultSubtitle: 'Service at the Lord’s Table',
    defaultTheme: 'In Remembrance of Me',
    defaultScripture: '1 Corinthians 11:23–26',
    defaultStartTime: '09:00',
    defaultFooterBlessing: 'Go in peace, remembering His faithfulness in every season.',
    items: [
      { type: 'segment', time: '9:00 AM', durationMinutes: 10, title: 'Opening Hymn & Invocation', lead: 'Worship Leader', category: 'Worship', scriptureOrSong: 'Great Is Thy Faithfulness' },
      { type: 'segment', time: '9:10 AM', durationMinutes: 20, title: 'Songs of Adoration & Gratitude', lead: 'Sanctuary Choir', category: 'Worship' },
      { type: 'segment', time: '9:30 AM', durationMinutes: 10, title: 'Congregational Confession & Assurance', lead: 'Presiding Elder', category: 'Prayer', scriptureOrSong: 'Psalm 51:10–12' },
      { type: 'segment', time: '9:40 AM', durationMinutes: 25, title: 'Communion Meditation', lead: 'Senior Pastor', category: 'Word' },
      { type: 'segment', time: '10:05 AM', durationMinutes: 20, title: 'Distribution of the Bread & Cup', lead: 'Elders & Deacons', category: 'Sacrament' },
      { type: 'segment', time: '10:25 AM', durationMinutes: 15, title: 'Thanksgiving Offering & Testimonies', lead: 'Stewardship Team', category: 'Giving' },
      { type: 'segment', time: '10:40 AM', durationMinutes: 10, title: 'Closing Hymn & Benediction', lead: 'Senior Pastor', category: 'Closing' },
    ],
    announcements: [
      {
        title: 'Benevolence Support',
        detail: 'Communion offerings support families and outreach initiatives across our community.',
      },
    ],
  },
  {
    id: 'prayer_vigil',
    label: 'Prayer & Vigil Night',
    tagline: 'Atmospheric dark-mode poster ready for WhatsApp & print',
    templateId: 'midnight_worship',
    format: 'story_vertical',
    defaultTitle: 'Night of Prayer & Renewal',
    defaultSubtitle: 'All-Night Vigil',
    defaultTheme: 'Watch and Pray Together',
    defaultScripture: 'Isaiah 40:31',
    defaultStartTime: '22:00',
    defaultFooterBlessing: 'Those who wait on the Lord shall renew their strength.',
    items: [
      { type: 'segment', time: '10:00 PM', durationMinutes: 20, title: 'Opening Praise & Thanksgiving', lead: 'Prayer Choir', category: 'Worship' },
      { type: 'segment', time: '10:20 PM', durationMinutes: 25, title: 'Prayers for Families & Households', lead: 'Family Ministry', category: 'Prayer' },
      { type: 'segment', time: '10:45 PM', durationMinutes: 30, title: 'Short Exhortation on Faith', lead: 'Associate Pastor', category: 'Word', scriptureOrSong: 'Mark 11:22–24' },
      { type: 'segment', time: '11:15 PM', durationMinutes: 30, title: 'Intercession for the City & Nation', lead: 'Intercessory Team', category: 'Prayer' },
      { type: 'segment', time: '11:45 PM', durationMinutes: 15, title: 'Midnight Declarations & Benediction', lead: 'Senior Pastor', category: 'Closing' },
    ],
    announcements: [
      {
        title: 'Light Refreshments',
        detail: 'Warm tea and hospitality available in the foyer after the vigil.',
      },
    ],
  },
  {
    id: 'wedding_dedication',
    label: 'Ceremony & Dedication',
    tagline: 'Classic ivory bulletin for weddings, naming & dedications',
    templateId: 'ivory_classic',
    format: 'a5_card',
    defaultTitle: 'Special Dedication Service',
    defaultSubtitle: 'Order of Ceremony',
    defaultTheme: 'A Celebration of Covenant & Joy',
    defaultScripture: 'Numbers 6:24–26',
    defaultStartTime: '11:00',
    defaultFooterBlessing: 'The Lord bless you and keep you; the Lord make His face shine upon you.',
    items: [
      { type: 'segment', time: '11:00 AM', durationMinutes: 10, title: 'Processional & Seating of Guests', lead: 'Ushers & Strings', category: 'Welcome' },
      { type: 'segment', time: '11:10 AM', durationMinutes: 10, title: 'Opening Prayer & Welcome Remarks', lead: 'Officiating Minister', category: 'Prayer' },
      { type: 'segment', time: '11:20 AM', durationMinutes: 15, title: 'Hymn of Thanksgiving', lead: 'Congregation', category: 'Worship' },
      { type: 'segment', time: '11:35 AM', durationMinutes: 15, title: 'Scripture Charge & Blessing', lead: 'Senior Pastor', category: 'Word', scriptureOrSong: 'Psalm 127:1–3' },
      { type: 'segment', time: '11:50 AM', durationMinutes: 15, title: 'Vows & Prayer of Dedication', lead: 'Elders & Family', category: 'Ceremony' },
      { type: 'segment', time: '12:05 PM', durationMinutes: 10, title: 'Closing Prayer & Photographs', lead: 'Master of Ceremonies', category: 'Closing' },
    ],
    announcements: [
      {
        title: 'Fellowship Reception',
        detail: 'All guests are warmly invited to the garden hall immediately after photographs.',
      },
    ],
  },
  {
    id: 'conference_schedule',
    label: 'Conference / Summit',
    tagline: 'Modern indigo multi-session schedule with tracks & breaks',
    templateId: 'ekklesphere_indigo',
    format: 'a4_portrait',
    defaultTitle: 'Annual Leaders Summit',
    defaultSubtitle: 'Conference Program',
    defaultTheme: 'Building Healthy Churches Together',
    defaultScripture: 'Ephesians 4:11–13',
    defaultStartTime: '08:30',
    defaultFooterBlessing: 'Equipped for every good work.',
    items: [
      { type: 'divider', time: '', title: 'Morning Sessions' },
      { type: 'segment', time: '8:30 AM', durationMinutes: 30, title: 'Registration & Morning Coffee', lead: 'Welcome Desk', category: 'Welcome' },
      { type: 'segment', time: '9:00 AM', durationMinutes: 25, title: 'Worship & Opening Charge', lead: 'Worship Team', category: 'Worship' },
      { type: 'segment', time: '9:25 AM', durationMinutes: 45, title: 'Keynote Session I: Shepherding with Clarity', lead: 'Guest Speaker', category: 'Session' },
      { type: 'segment', time: '10:10 AM', durationMinutes: 20, title: 'Fellowship Break', lead: 'Hospitality Team', category: 'Break' },
      { type: 'divider', time: '', title: 'Breakout Workshops & Closing' },
      { type: 'segment', time: '10:30 AM', durationMinutes: 50, title: 'Workshop Tracks: Hospitality, Youth & Care', lead: 'Ministry Heads', category: 'Workshop' },
      { type: 'segment', time: '11:20 AM', durationMinutes: 40, title: 'Panel Q&A & Commissioning Prayer', lead: 'Leadership Panel', category: 'Closing' },
    ],
    announcements: [
      {
        title: 'Resource Slides',
        detail: 'Presentation notes will be sent to all registered attendees after the summit.',
      },
    ],
  },
  {
    id: 'youth_fellowship',
    label: 'Youth & Fellowship',
    tagline: 'Serene botanical layout suited for social square posts',
    templateId: 'sage_olive',
    format: 'social_square',
    defaultTitle: 'Youth Fellowship Night',
    defaultSubtitle: 'Community Gathering',
    defaultTheme: 'Faith, Friendship & Purpose',
    defaultScripture: '1 Timothy 4:12',
    defaultStartTime: '17:30',
    defaultFooterBlessing: 'See you there — invite a friend!',
    items: [
      { type: 'segment', time: '5:30 PM', durationMinutes: 15, title: 'Hangout & Icebreakers', lead: 'Youth Hosts', category: 'Welcome' },
      { type: 'segment', time: '5:45 PM', durationMinutes: 20, title: 'Acoustic Worship Set', lead: 'Youth Band', category: 'Worship' },
      { type: 'segment', time: '6:05 PM', durationMinutes: 25, title: 'Interactive Table Discussion', lead: 'Small Group Leads', category: 'Word' },
      { type: 'segment', time: '6:30 PM', durationMinutes: 15, title: 'Prayer & Encouragement', lead: 'Youth Pastor', category: 'Prayer' },
      { type: 'segment', time: '6:45 PM', durationMinutes: 30, title: 'Dinner & Games', lead: 'Hospitality Crew', category: 'Fellowship' },
    ],
    announcements: [
      {
        title: 'Next Outreach Saturday',
        detail: 'Sign up at the welcome table to volunteer with our community meal drive.',
      },
    ],
  },
] as const;

export function buildOutlineFromPreset(
  preset: ProgramStarterPreset,
  ctx: {
    organizationId: string;
    date?: string;
    venue?: string;
    contactLine?: string;
    serviceId?: string | null;
    serviceTitle?: string;
    serviceStartTime?: string;
    serviceEndTime?: string;
  }
): ProgramOutlineRecord {
  const nowIso = new Date().toISOString();
  const baseStart = ctx.serviceStartTime || preset.defaultStartTime;
  const rawItems: ProgramOutlineItem[] = preset.items.map((item, idx) => ({
    ...item,
    id: makeItemId('item', idx + 1),
  }));
  const recalc = recalculateScheduleTimes(baseStart, rawItems);
  const todayIso = ctx.date || nowIso.slice(0, 10);

  return {
    id: `outline-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    organizationId: ctx.organizationId,
    serviceId: ctx.serviceId || null,
    title: ctx.serviceTitle || preset.defaultTitle,
    subtitle: preset.defaultSubtitle,
    theme: preset.defaultTheme,
    scriptureVerse: preset.defaultScripture,
    date: todayIso,
    startTime: baseStart,
    endTime: ctx.serviceEndTime || recalc.endTime || '',
    venue: ctx.venue || 'Main Sanctuary',
    officiatingMinister: '',
    templateId: preset.templateId,
    format: preset.format,
    fontStyle: preset.templateId === 'ekklesphere_indigo' ? 'modern_sans' : 'editorial_serif',
    items: recalc.items,
    announcements: preset.announcements.map((a, idx) => ({
      id: makeItemId('ann', idx + 1),
      title: a.title,
      detail: a.detail,
    })),
    givingNote: 'Tithes & offerings may be given in person or through your Member Portal.',
    footerBlessing: preset.defaultFooterBlessing,
    contactLine: ctx.contactLine || '',
    displayOptions: { ...DEFAULT_DISPLAY_OPTIONS },
    status: 'draft',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}
