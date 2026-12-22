import type {
  ChurchMessageTemplate,
  ChurchMessageTemplateCategory,
  ChurchMessageTemplateChannel,
} from '../types/ekklesphere';

export const DEFAULT_LEADER_CARE_REMINDER_TEMPLATE =
  'Pastoral Care Reminder ({{churchName}}): Dear {{leaderName}}, please follow up with {{memberCount}} member{{memberPlural}} needing care{{serviceContext}}: {{memberList}}. Due: {{dueOn}}.';

export const CHURCH_MESSAGE_TEMPLATE_CATEGORIES: ReadonlyArray<{
  value: ChurchMessageTemplateCategory;
  label: string;
}> = [
  { value: 'announcement', label: 'Announcement' },
  { value: 'service_reminder', label: 'Service Reminder' },
  { value: 'visitor_followup', label: 'Visitor Follow-Up' },
  { value: 'pastoral', label: 'Pastoral Care' },
  { value: 'event', label: 'Event & Fellowship' },
  { value: 'giving', label: 'Giving & Thanksgiving' },
];

export const STARTER_CHURCH_MESSAGE_TEMPLATES: readonly Omit<
  ChurchMessageTemplate,
  'id' | 'updatedAt'
>[] = [
  {
    name: 'Sunday Service Invitation',
    category: 'service_reminder',
    channel: 'all',
    audience: 'all',
    subject: 'Join Us This Sunday at {{churchName}}',
    body: 'Shalom {{firstName}}! We look forward to worshipping with you at {{churchName}} ({{serviceTime}}). Invite a friend and arrive early—if you have Auto Check-In enabled, your arrival will be marked automatically.',
  },
  {
    name: 'First-Time Visitor Appreciation',
    category: 'visitor_followup',
    channel: 'sms',
    audience: 'visitors',
    subject: 'Thank You for Visiting {{churchName}}',
    body: 'Hello {{firstName}}, thank you for worshipping with {{churchName}}! It was a joy hosting you. Our Welcome Team is here anytime for prayer or questions on {{contactPhone}}.',
  },
  {
    name: 'Midweek Prayer & Word',
    category: 'announcement',
    channel: 'all',
    audience: 'active',
    subject: 'Midweek Prayer & Bible Study',
    body: 'Beloved {{firstName}}, remember our midweek prayer & teaching gathering at {{churchName}}. Come expectant for renewal and fellowship. Need prayer support? Reach {{contactPhone}}.',
  },
  {
    name: 'Giving Appreciation Note',
    category: 'giving',
    channel: 'email',
    audience: 'active',
    subject: 'Thank You for Your Faithfulness — {{churchName}}',
    body: 'Dear {{fullName}}, thank you for your generous support toward the ministry of {{churchName}}. We pray the Lord multiplies grace and provision back to your household.',
  },
];

const VALID_CATEGORIES = new Set<ChurchMessageTemplateCategory>([
  'announcement',
  'service_reminder',
  'visitor_followup',
  'pastoral',
  'event',
  'giving',
]);

const VALID_CHANNELS = new Set<ChurchMessageTemplateChannel>(['all', 'push', 'sms', 'email']);

export function sanitizeCustomMessageTemplates(input: unknown): ChurchMessageTemplate[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const result: ChurchMessageTemplate[] = [];

  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const name = String(item.name || '').trim().slice(0, 80);
    const subject = String(item.subject || '').trim().slice(0, 160);
    const body = String(item.body || '').trim().slice(0, 1500);
    if (!name || !body) continue;

    const rawId = String(item.id || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 80);
    const id =
      rawId ||
      `tpl_${name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40)}_${result.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const category: ChurchMessageTemplateCategory = VALID_CATEGORIES.has(
      item.category as ChurchMessageTemplateCategory
    )
      ? (item.category as ChurchMessageTemplateCategory)
      : 'announcement';

    const channel: ChurchMessageTemplateChannel = VALID_CHANNELS.has(
      item.channel as ChurchMessageTemplateChannel
    )
      ? (item.channel as ChurchMessageTemplateChannel)
      : 'all';

    const audience =
      typeof item.audience === 'string' && item.audience.trim()
        ? item.audience.trim().slice(0, 120)
        : undefined;

    result.push({
      id,
      name,
      category,
      channel,
      ...(audience ? { audience } : {}),
      subject: subject || name,
      body,
      updatedAt:
        typeof item.updatedAt === 'string' && item.updatedAt.trim()
          ? item.updatedAt.trim()
          : new Date().toISOString(),
    });

    if (result.length >= 30) break;
  }

  return result;
}

export function hasRecipientLevelPlaceholders(text: string): boolean {
  return /\{\{\s*(firstName|fullName)\s*\}\}/i.test(text || '');
}

export function interpolateBroadcastTemplate(
  template: string,
  vars: {
    churchName?: string;
    serviceTime?: string;
    contactPhone?: string;
    firstName?: string;
    fullName?: string;
    preserveMemberPlaceholders?: boolean;
  }
): string {
  let out = String(template || '');
  out = out
    .replace(/\{\{\s*churchName\s*\}\}/gi, vars.churchName || 'Your Church')
    .replace(/\{\{\s*serviceTime\s*\}\}/gi, vars.serviceTime || 'Sunday Service')
    .replace(/\{\{\s*contactPhone\s*\}\}/gi, vars.contactPhone || 'our church office');

  if (!vars.preserveMemberPlaceholders) {
    out = out
      .replace(/\{\{\s*firstName\s*\}\}/gi, vars.firstName || 'Friend')
      .replace(/\{\{\s*fullName\s*\}\}/gi, vars.fullName || vars.firstName || 'Beloved Member');
  }
  return out;
}

export function buildDefaultServiceScheduleMessage(params: {
  serviceName?: string;
  dateLabel?: string;
  startsAt?: string;
  endsAt?: string;
  churchName?: string;
  contactPhone?: string;
}): { subject: string; body: string } {
  const cleanName = String(params.serviceName || '').trim() || 'Church Service';
  const cleanChurch = String(params.churchName || '').trim() || 'our church';
  const cleanDate = String(params.dateLabel || '').trim();
  const start = String(params.startsAt || '').trim() || '08:00';
  const end = String(params.endsAt || '').trim();
  const timeRange = end ? `${start}-${end}` : start;
  const schedulePhrase = cleanDate ? `on ${cleanDate} (${timeRange})` : `at ${timeRange}`;

  const subject = `${cleanName}`.slice(0, 160);
  const body = `Shalom {{firstName}}! Join us for ${cleanName} ${schedulePhrase} at ${cleanChurch}. We look forward to worshipping with you!`;

  return { subject, body };
}

