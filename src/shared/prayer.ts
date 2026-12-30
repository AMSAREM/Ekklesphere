// src/shared/prayer.ts
// Browser-safe types, privacy helpers, ACTS focus stages, streak math,
// and original starter devotionals for Ekklesphere Prayer Booth & Prayer Closet.

export type PrayerVisibility = 'private' | 'pastors_only' | 'church_wall';
export type PrayerStatus = 'active' | 'answered' | 'archived';
export type PastoralPrayerStatus = 'new' | 'praying' | 'follow_up' | 'answered';
export type PrayerFocusMode = 'acts' | 'quiet' | 'scripture';

export const PRAYER_CATEGORIES = [
  'Family',
  'Health',
  'Guidance',
  'Provision',
  'Spiritual Growth',
  'Thanksgiving',
  'Church',
  'Other',
] as const;

export type PrayerCategory = (typeof PRAYER_CATEGORIES)[number];

export interface PrayerItemAuthorView {
  id: string;
  organizationId: string;
  authorId: string;
  authorName: string;
  title: string;
  body: string;
  category: string;
  visibility: PrayerVisibility;
  shareIdentity: boolean;
  identitySharedAt: string | null;
  isUrgent: boolean;
  status: PrayerStatus;
  pastoralStatus: PastoralPrayerStatus;
  answeredAt: string | null;
  testimonyText: string | null;
  isTestimonyShared: boolean;
  shareTestimonyIdentity: boolean;
  supportCount: number;
  hasPrayed?: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Sanitized representation sent to the Prayer Wall or to other members.
 * When shareIdentity is false (the default), authorId, authorEmail, authorPhone,
 * and authorName are strictly withheld by the server.
 */
export interface PrayerWallItem {
  id: string;
  title: string;
  body: string;
  category: string;
  visibility: 'church_wall';
  shareIdentity: boolean;
  displayAuthor: string;
  isMine: boolean;
  isUrgent: boolean;
  status: PrayerStatus;
  answeredAt: string | null;
  testimonyText: string | null;
  isTestimonyShared: boolean;
  shareTestimonyIdentity: boolean;
  displayTestimonyAuthor: string;
  supportCount: number;
  hasPrayed: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Sanitized representation sent to authorized pastoral leadership.
 * Private items are NEVER included. Contact details and authorName are
 * strictly stripped unless the member explicitly opted in (shareIdentity === true).
 */
export interface PastoralPrayerRequestItem {
  id: string;
  title: string;
  body: string;
  category: string;
  visibility: 'pastors_only' | 'church_wall';
  shareIdentity: boolean;
  displayAuthor: string;
  contactEmail: string | null;
  contactPhone: string | null;
  isUrgent: boolean;
  status: PrayerStatus;
  pastoralStatus: PastoralPrayerStatus;
  pastoralNote: string | null;
  supportCount: number;
  answeredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PrayerDevotional {
  id: string;
  devotionalDate: string; // YYYY-MM-DD
  title: string;
  scriptureRef: string;
  scriptureText: string;
  reflection: string;
  prayerPrompt: string;
  isChurchAuthored: boolean;
  publishedByName: string | null;
  isRead: boolean;
}

export interface PrayerPreferences {
  reminderEnabled: boolean;
  reminderTime: string; // HH:MM
  defaultTimerMinutes: number;
  preferredFocusMode: PrayerFocusMode;
}

export interface PrayerSessionRecord {
  id: string;
  durationMinutes: number;
  mode: PrayerFocusMode;
  prayerId: string | null;
  completedAt: string;
}

export interface PrayerOverviewResponse {
  todayDate: string;
  devotional: PrayerDevotional;
  streakDays: number;
  totalMinutesPrayed: number;
  weeklyMinutesPrayed: number;
  activeClosetCount: number;
  answeredCount: number;
  sentToPastorsCount: number;
  wallPrayerCount: number;
  preferences: PrayerPreferences;
}

export interface ActsStage {
  id: 'adoration' | 'confession' | 'thanksgiving' | 'supplication';
  label: string;
  prompt: string;
  fractionStart: number;
  fractionEnd: number;
}

export const ACTS_PRAYER_STAGES: readonly ActsStage[] = [
  {
    id: 'adoration',
    label: 'Adoration',
    prompt: 'Begin by honoring God for who He is — faithful, patient, wise, and present with you right now.',
    fractionStart: 0,
    fractionEnd: 0.25,
  },
  {
    id: 'confession',
    label: 'Confession',
    prompt: 'Pause honestly before God. Release any burden, worry, or shortcoming and receive fresh grace.',
    fractionStart: 0.25,
    fractionEnd: 0.45,
  },
  {
    id: 'thanksgiving',
    label: 'Thanksgiving',
    prompt: 'Name two or three specific mercies, answered prayers, or quiet kindnesses from recent days.',
    fractionStart: 0.45,
    fractionEnd: 0.7,
  },
  {
    id: 'supplication',
    label: 'Supplication',
    prompt: 'Bring your personal needs, your family, and fellow members gently before the Lord in faith.',
    fractionStart: 0.7,
    fractionEnd: 1.01,
  },
];

export const DEFAULT_PRAYER_PREFERENCES: PrayerPreferences = {
  reminderEnabled: false,
  reminderTime: '06:00',
  defaultTimerMinutes: 10,
  preferredFocusMode: 'acts',
};

interface StarterDevotionalSeed {
  title: string;
  scriptureRef: string;
  scriptureText: string;
  reflection: string;
  prayerPrompt: string;
}

// Original devotional reflections and paraphrases used when a church has not scheduled
// a custom devotional for the requested date.
export const STARTER_DEVOTIONALS: readonly StarterDevotionalSeed[] = [
  {
    title: 'Led Beside Still Waters',
    scriptureRef: 'Psalm 23:1–3',
    scriptureText: 'The Lord cares for me like a shepherd, guiding me toward rest and renewing my strength.',
    reflection: 'Busy days tempt us to rush past God before our hearts settle. Take two unhurried minutes to remember that you are guided and cared for rather than carrying everything alone.',
    prayerPrompt: 'Lord, slow my pace today. Lead my thoughts toward quiet trust and renew my strength for the people I will serve.',
  },
  {
    title: 'Strength for the Next Step',
    scriptureRef: 'Isaiah 40:29–31',
    scriptureText: 'Those who place their hope in God receive fresh strength even when the road feels long.',
    reflection: 'We rarely receive tomorrow’s energy today. God meets us in the present hour, offering steady courage for the single faithful step right in front of us.',
    prayerPrompt: 'Father, I surrender my fatigue to You. Give me steady grace for the conversations, decisions, and duties before me today.',
  },
  {
    title: 'Peace That Guards the Heart',
    scriptureRef: 'Philippians 4:6–7',
    scriptureText: 'Bring every concern to God with gratitude, and His peace will guard your heart and mind.',
    reflection: 'Prayer trades anxious repetition for honest conversation. Name the specific concern weighing on you, pair it with one gratitude, and release the outcome into God’s hands.',
    prayerPrompt: 'Lord, I hand over what I cannot control. Keep my mind calm and my spirit anchored in Your faithfulness.',
  },
  {
    title: 'Wisdom Without Measure',
    scriptureRef: 'James 1:5',
    scriptureText: 'When anyone lacks wisdom, God gladly invites them to ask Him without hesitation.',
    reflection: 'Seeking guidance is not a sign of weakness — it is the posture of a disciple. Before choosing a direction today, invite God into the details and wait patiently for clarity.',
    prayerPrompt: 'Lord, clarify what matters most this week. Close doors that distract me and give me courage to walk through the right ones.',
  },
  {
    title: 'Daily Bread and Mercy',
    scriptureRef: 'Lamentations 3:22–23',
    scriptureText: 'God’s steadfast love never runs out; every sunrise arrives with fresh mercy.',
    reflection: 'Yesterday’s mistakes do not cancel today’s grace. Step into this morning knowing that mercy is already waiting for you and for everyone around you.',
    prayerPrompt: 'Thank You, Lord, for starting today with fresh compassion. Help me extend that same patience and forgiveness to others.',
  },
  {
    title: 'Light Along the Path',
    scriptureRef: 'Psalm 119:105',
    scriptureText: 'God’s word serves as a steady lamp for the next step and a light along the road ahead.',
    reflection: 'A lamp rarely illuminates the whole journey at once — it reveals the next safe foothold. Trusting scripture daily builds quiet confidence one step at a time.',
    prayerPrompt: 'Lord, shape my choices today through Your truth. Let Your word stay warm in my memory throughout the day.',
  },
  {
    title: 'Carrying One Another in Prayer',
    scriptureRef: 'Galatians 6:2',
    scriptureText: 'Stand beside one another by helping carry heavy burdens, reflecting the love of Christ.',
    reflection: 'Intercession turns lonely pain into shared strength. As you pray for your own needs today, lift up an anonymous brother or sister in the congregation who may feel weary.',
    prayerPrompt: 'Lord, surround those in our church carrying unspoken burdens today. Comfort them, encourage them, and meet their practical needs.',
  },
  {
    title: 'Anchored in Quiet Hope',
    scriptureRef: 'Romans 12:12',
    scriptureText: 'Stay joyful in hope, steady in hardship, and faithful in ongoing prayer.',
    reflection: 'Hope is not denial of hardship; it is choosing to stay connected to God while waiting for His answer. Keep returning to prayer with simple persistence.',
    prayerPrompt: 'Lord, steady my heart while I wait on unanswered prayers. Help me stay hopeful, attentive, and thankful in the waiting.',
  },
  {
    title: 'A Heart Ready to Listen',
    scriptureRef: '1 Samuel 3:10',
    scriptureText: 'Speak gently, Lord — Your servant is ready to listen and respond.',
    reflection: 'Good prayer leaves room for silence. Spend part of today’s quiet time simply listening without rushing to fill every moment with words.',
    prayerPrompt: 'Quiet my heart, Lord. Make me attentive to Your gentle promptings and willing to obey with joy.',
  },
  {
    title: 'Rooted in Gratitude',
    scriptureRef: '1 Thessalonians 5:16–18',
    scriptureText: 'Practice joy, keep praying continuously, and cultivate gratitude in every season.',
    reflection: 'Gratitude reframes our attention around God’s faithfulness. Even on hard days, naming small gifts steadies the soul and renews expectation.',
    prayerPrompt: 'Thank You, Lord, for breath, community, and grace today. Teach me to notice Your goodness in ordinary moments.',
  },
];

export function getTodayIsoLocal(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getStarterDevotionalForDate(dateIso: string): Omit<PrayerDevotional, 'isRead'> {
  const parsed = new Date(`${dateIso}T00:00:00Z`);
  const dayIndex = Number.isNaN(parsed.getTime())
    ? 0
    : Math.abs(Math.floor(parsed.getTime() / 86_400_000));
  const seed = STARTER_DEVOTIONALS[dayIndex % STARTER_DEVOTIONALS.length];
  return {
    id: `starter-${dateIso}`,
    devotionalDate: dateIso,
    title: seed.title,
    scriptureRef: seed.scriptureRef,
    scriptureText: seed.scriptureText,
    reflection: seed.reflection,
    prayerPrompt: seed.prayerPrompt,
    isChurchAuthored: false,
    publishedByName: null,
  };
}

export function computeConsecutiveStreak(dateStrings: string[], refDateIso: string): number {
  const unique = new Set(dateStrings.map((d) => String(d).slice(0, 10)).filter(Boolean));
  if (unique.size === 0) return 0;

  const parseUtc = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  };
  const fmtUtc = (dt: Date) =>
    `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
      dt.getUTCDate()
    ).padStart(2, '0')}`;

  let cursor = parseUtc(refDateIso);
  if (!unique.has(fmtUtc(cursor))) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    if (!unique.has(fmtUtc(cursor))) return 0;
  }

  let streak = 0;
  while (unique.has(fmtUtc(cursor))) {
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

export function formatVisibilityLabel(visibility: PrayerVisibility, shareIdentity: boolean): string {
  if (visibility === 'private') return 'Private';
  if (visibility === 'pastors_only') {
    return shareIdentity ? 'Pastors · Name Shared' : 'Pastors · Anonymous';
  }
  return shareIdentity ? 'Wall · Name Shared' : 'Wall · Anonymous';
}

export function formatPastoralStatusLabel(status: PastoralPrayerStatus): string {
  switch (status) {
    case 'new':
      return 'New';
    case 'praying':
      return 'Praying';
    case 'follow_up':
      return 'Follow-Up';
    case 'answered':
      return 'Answered';
    default:
      return status;
  }
}

export function canManagePastoralPrayers(role?: string | null): boolean {
  return ['pastor', 'admin', 'super_admin', 'creator'].includes(
    String(role || '').trim().toLowerCase()
  );
}
