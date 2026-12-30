// src/server/prayerStore.ts
// Org-scoped persistence layer for Ekklesphere Prayer Booth & Prayer Closet.
// Enforces anonymous-by-default identity stripping strictly on the server:
// - `private` items are NEVER returned to pastors, admins, or other members.
// - `pastors_only` and `church_wall` items strip name, email, phone, and authorId
//   whenever `shareIdentity !== true` — including for pastors and admins.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import {
  DEFAULT_PRAYER_PREFERENCES,
  computeConsecutiveStreak,
  getStarterDevotionalForDate,
  getTodayIsoLocal,
  type PastoralPrayerRequestItem,
  type PastoralPrayerStatus,
  type PrayerDevotional,
  type PrayerFocusMode,
  type PrayerItemAuthorView,
  type PrayerOverviewResponse,
  type PrayerPreferences,
  type PrayerSessionRecord,
  type PrayerStatus,
  type PrayerVisibility,
  type PrayerWallItem,
} from '../shared/prayer.ts';

export class PrayerStoreError extends Error {
  public code: string;
  public status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

interface InternalPrayerRow {
  id: string;
  organizationId: string;
  authorId: string;
  authorNameSnapshot: string | null;
  authorEmailSnapshot: string | null;
  authorPhoneSnapshot: string | null;
  title: string;
  body: string;
  category: string;
  visibility: PrayerVisibility;
  shareIdentity: boolean;
  identitySharedAt: string | null;
  isUrgent: boolean;
  status: PrayerStatus;
  pastoralStatus: PastoralPrayerStatus;
  pastoralNote: string | null;
  answeredAt: string | null;
  testimonyText: string | null;
  isTestimonyShared: boolean;
  shareTestimonyIdentity: boolean;
  supportCount: number;
  createdAt: string;
  updatedAt: string;
}

interface InternalDevotionalRow {
  id: string;
  organizationId: string;
  devotionalDate: string;
  title: string;
  scriptureRef: string;
  scriptureText: string;
  reflection: string;
  prayerPrompt: string;
  publishedBy: string | null;
  publishedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

function mapSupabasePrayerRow(r: any): InternalPrayerRow {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    authorId: String(r.author_id),
    authorNameSnapshot: r.author_name_snapshot ?? null,
    authorEmailSnapshot: r.author_email_snapshot ?? null,
    authorPhoneSnapshot: r.author_phone_snapshot ?? null,
    title: String(r.title || ''),
    body: String(r.body || ''),
    category: String(r.category || 'Guidance'),
    visibility: (r.visibility as PrayerVisibility) || 'private',
    shareIdentity: Boolean(r.share_identity),
    identitySharedAt: r.identity_shared_at ?? null,
    isUrgent: Boolean(r.is_urgent),
    status: (r.status as PrayerStatus) || 'active',
    pastoralStatus: (r.pastoral_status as PastoralPrayerStatus) || 'new',
    pastoralNote: r.pastoral_note ?? null,
    answeredAt: r.answered_at ?? null,
    testimonyText: r.testimony_text ?? null,
    isTestimonyShared: Boolean(r.is_testimony_shared),
    shareTestimonyIdentity: Boolean(r.share_testimony_identity),
    supportCount: Math.max(0, Number(r.support_count || 0)),
    createdAt: String(r.created_at || new Date().toISOString()),
    updatedAt: String(r.updated_at || new Date().toISOString()),
  };
}

function mapSupabaseDevotionalRow(r: any): InternalDevotionalRow {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    devotionalDate: String(r.devotional_date).slice(0, 10),
    title: String(r.title || ''),
    scriptureRef: String(r.scripture_ref || ''),
    scriptureText: String(r.scripture_text || ''),
    reflection: String(r.reflection || ''),
    prayerPrompt: String(r.prayer_prompt || ''),
    publishedBy: r.published_by ?? null,
    publishedByName: r.published_by_name ?? null,
    createdAt: String(r.created_at || new Date().toISOString()),
    updatedAt: String(r.updated_at || new Date().toISOString()),
  };
}

function toAuthorView(row: InternalPrayerRow, hasPrayed = false): PrayerItemAuthorView {
  return {
    id: row.id,
    organizationId: row.organizationId,
    authorId: row.authorId,
    authorName: row.authorNameSnapshot || 'Member',
    title: row.title,
    body: row.body,
    category: row.category,
    visibility: row.visibility,
    shareIdentity: row.shareIdentity,
    identitySharedAt: row.identitySharedAt,
    isUrgent: row.isUrgent,
    status: row.status,
    pastoralStatus: row.pastoralStatus,
    answeredAt: row.answeredAt,
    testimonyText: row.testimonyText,
    isTestimonyShared: row.isTestimonyShared,
    shareTestimonyIdentity: row.shareTestimonyIdentity,
    supportCount: row.supportCount,
    hasPrayed,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Strictly strips author identity whenever shareIdentity is false (default).
 * Testimony identity is controlled separately by shareTestimonyIdentity.
 */
function toWallView(row: InternalPrayerRow, viewerUserId: string, hasPrayed: boolean): PrayerWallItem {
  const isMine = row.authorId === viewerUserId;
  const displayAuthor =
    row.shareIdentity && row.authorNameSnapshot
      ? row.authorNameSnapshot
      : 'Anonymous Member';
  const displayTestimonyAuthor =
    row.shareTestimonyIdentity && row.authorNameSnapshot
      ? row.authorNameSnapshot
      : 'Anonymous Member';

  return {
    id: row.id,
    title: row.title,
    body: row.body,
    category: row.category,
    visibility: 'church_wall',
    shareIdentity: row.shareIdentity,
    displayAuthor,
    isMine,
    isUrgent: row.isUrgent,
    status: row.status,
    answeredAt: row.answeredAt,
    testimonyText: row.isTestimonyShared ? row.testimonyText : null,
    isTestimonyShared: row.isTestimonyShared,
    shareTestimonyIdentity: row.shareTestimonyIdentity,
    displayTestimonyAuthor,
    supportCount: row.supportCount,
    hasPrayed,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Strictly strips author identity and contact fields for pastors/admins
 * whenever the member has NOT explicitly opted in (shareIdentity === false).
 */
function toPastoralView(row: InternalPrayerRow): PastoralPrayerRequestItem {
  const allowIdentity = row.shareIdentity === true;
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    category: row.category,
    visibility: row.visibility === 'church_wall' ? 'church_wall' : 'pastors_only',
    shareIdentity: allowIdentity,
    displayAuthor:
      allowIdentity && row.authorNameSnapshot
        ? row.authorNameSnapshot
        : 'Anonymous Member',
    contactEmail: allowIdentity ? row.authorEmailSnapshot : null,
    contactPhone: allowIdentity ? row.authorPhoneSnapshot : null,
    isUrgent: row.isUrgent,
    status: row.status,
    pastoralStatus: row.pastoralStatus,
    pastoralNote: row.pastoralNote,
    supportCount: row.supportCount,
    answeredAt: row.answeredAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

class PrayerStore {
  private supabase: SupabaseClient | null;
  private itemsByOrg = new Map<string, InternalPrayerRow[]>();
  private supportsByOrg = new Map<string, Set<string>>(); // `${prayerId}::${userId}`
  private devotionalsByOrg = new Map<string, InternalDevotionalRow[]>();
  private readsByOrg = new Map<string, Set<string>>(); // `${userId}::${dateIso}`
  private sessionsByOrg = new Map<string, Array<PrayerSessionRecord & { userId: string }>>();
  private prefsByOrg = new Map<string, Map<string, PrayerPreferences>>();

  constructor() {
    const isTest =
      process.env.VITEST === 'true' ||
      process.env.NODE_ENV === 'test' ||
      Boolean(process.env.VITEST_WORKER_ID);
    const url = process.env.SUPABASE_URL?.trim();
    const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '').trim();
    this.supabase = !isTest && url && key ? createClient(url, key, { auth: { persistSession: false } }) : null;
  }

  public resetForTests(): void {
    this.itemsByOrg.clear();
    this.supportsByOrg.clear();
    this.devotionalsByOrg.clear();
    this.readsByOrg.clear();
    this.sessionsByOrg.clear();
    this.prefsByOrg.clear();
  }

  private isMissingTable(err: any): boolean {
    return /does not exist|schema cache|42P01|PGRST205/i.test(String(err?.message || ''));
  }

  private orgItems(orgId: string): InternalPrayerRow[] {
    let list = this.itemsByOrg.get(orgId);
    if (!list) {
      list = [];
      this.itemsByOrg.set(orgId, list);
    }
    return list;
  }

  private orgSupports(orgId: string): Set<string> {
    let s = this.supportsByOrg.get(orgId);
    if (!s) {
      s = new Set<string>();
      this.supportsByOrg.set(orgId, s);
    }
    return s;
  }

  private orgDevotionals(orgId: string): InternalDevotionalRow[] {
    let list = this.devotionalsByOrg.get(orgId);
    if (!list) {
      list = [];
      this.devotionalsByOrg.set(orgId, list);
    }
    return list;
  }

  private orgReads(orgId: string): Set<string> {
    let s = this.readsByOrg.get(orgId);
    if (!s) {
      s = new Set<string>();
      this.readsByOrg.set(orgId, s);
    }
    return s;
  }

  private orgSessions(orgId: string): Array<PrayerSessionRecord & { userId: string }> {
    let list = this.sessionsByOrg.get(orgId);
    if (!list) {
      list = [];
      this.sessionsByOrg.set(orgId, list);
    }
    return list;
  }

  private orgPrefs(orgId: string): Map<string, PrayerPreferences> {
    let map = this.prefsByOrg.get(orgId);
    if (!map) {
      map = new Map<string, PrayerPreferences>();
      this.prefsByOrg.set(orgId, map);
    }
    return map;
  }

  private async fetchAllOrgRows(orgId: string): Promise<InternalPrayerRow[]> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('prayer_items')
        .select('*')
        .eq('organization_id', orgId)
        .order('created_at', { ascending: false })
        .limit(500);
      if (!error && Array.isArray(data)) {
        return data.map(mapSupabasePrayerRow);
      }
      if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }
    return [...this.orgItems(orgId)].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  private async fetchSupportSetForUser(orgId: string, userId: string): Promise<Set<string>> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('prayer_supports')
        .select('prayer_id')
        .eq('organization_id', orgId)
        .eq('user_id', userId);
      if (!error && Array.isArray(data)) {
        return new Set(data.map((r: any) => String(r.prayer_id)));
      }
      if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }
    const result = new Set<string>();
    const prefix = `::${userId}`;
    for (const key of this.orgSupports(orgId)) {
      if (key.endsWith(prefix)) {
        result.add(key.slice(0, key.length - prefix.length));
      }
    }
    return result;
  }

  private async fetchReadDatesForUser(orgId: string, userId: string): Promise<string[]> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('prayer_devotional_reads')
        .select('devotional_date')
        .eq('organization_id', orgId)
        .eq('user_id', userId)
        .order('devotional_date', { ascending: false })
        .limit(365);
      if (!error && Array.isArray(data)) {
        return data.map((r: any) => String(r.devotional_date).slice(0, 10));
      }
      if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }
    const prefix = `${userId}::`;
    const dates: string[] = [];
    for (const key of this.orgReads(orgId)) {
      if (key.startsWith(prefix)) dates.push(key.slice(prefix.length));
    }
    return dates;
  }

  private async fetchSessionsForUser(orgId: string, userId: string): Promise<PrayerSessionRecord[]> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('prayer_sessions')
        .select('*')
        .eq('organization_id', orgId)
        .eq('user_id', userId)
        .order('completed_at', { ascending: false })
        .limit(200);
      if (!error && Array.isArray(data)) {
        return data.map((r: any) => ({
          id: String(r.id),
          durationMinutes: Number(r.duration_minutes || 0),
          mode: (r.mode as PrayerFocusMode) || 'acts',
          prayerId: r.prayer_id ?? null,
          completedAt: String(r.completed_at),
        }));
      }
      if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }
    return this.orgSessions(orgId)
      .filter((s) => s.userId === userId)
      .sort((a, b) => b.completedAt.localeCompare(a.completedAt))
      .map(({ userId: _u, ...rest }) => rest);
  }

  // =========================================================================
  // PREFERENCES & DEVOTIONALS
  // =========================================================================

  public async getPreferences(orgId: string, userId: string): Promise<PrayerPreferences> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('prayer_preferences')
        .select('*')
        .eq('organization_id', orgId)
        .eq('user_id', userId)
        .maybeSingle();
      if (!error && data) {
        return {
          reminderEnabled: Boolean(data.reminder_enabled),
          reminderTime: String(data.reminder_time || '06:00'),
          defaultTimerMinutes: Number(data.default_timer_minutes || 10),
          preferredFocusMode: (data.preferred_focus_mode as PrayerFocusMode) || 'acts',
        };
      }
      if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }
    return this.orgPrefs(orgId).get(userId) || { ...DEFAULT_PRAYER_PREFERENCES };
  }

  public async updatePreferences(
    orgId: string,
    userId: string,
    patch: Partial<PrayerPreferences>
  ): Promise<PrayerPreferences> {
    const current = await this.getPreferences(orgId, userId);
    const next: PrayerPreferences = {
      reminderEnabled:
        patch.reminderEnabled !== undefined ? Boolean(patch.reminderEnabled) : current.reminderEnabled,
      reminderTime:
        patch.reminderTime && /^\d{2}:\d{2}$/.test(patch.reminderTime)
          ? patch.reminderTime
          : current.reminderTime,
      defaultTimerMinutes:
        patch.defaultTimerMinutes !== undefined
          ? Math.max(1, Math.min(120, Math.round(patch.defaultTimerMinutes)))
          : current.defaultTimerMinutes,
      preferredFocusMode: patch.preferredFocusMode || current.preferredFocusMode,
    };

    if (this.supabase) {
      const { error } = await this.supabase.from('prayer_preferences').upsert(
        {
          organization_id: orgId,
          user_id: userId,
          reminder_enabled: next.reminderEnabled,
          reminder_time: next.reminderTime,
          default_timer_minutes: next.defaultTimerMinutes,
          preferred_focus_mode: next.preferredFocusMode,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'organization_id,user_id' }
      );
      if (!error) return next;
      if (!this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }

    this.orgPrefs(orgId).set(userId, next);
    return next;
  }

  public async getDevotional(orgId: string, userId: string, dateIso: string): Promise<PrayerDevotional> {
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(dateIso) ? dateIso : getTodayIsoLocal();
    const readDates = new Set(await this.fetchReadDatesForUser(orgId, userId));

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('prayer_devotionals')
        .select('*')
        .eq('organization_id', orgId)
        .eq('devotional_date', cleanDate)
        .maybeSingle();
      if (!error && data) {
        const row = mapSupabaseDevotionalRow(data);
        return {
          id: row.id,
          devotionalDate: row.devotionalDate,
          title: row.title,
          scriptureRef: row.scriptureRef,
          scriptureText: row.scriptureText,
          reflection: row.reflection,
          prayerPrompt: row.prayerPrompt,
          isChurchAuthored: true,
          publishedByName: row.publishedByName,
          isRead: readDates.has(cleanDate),
        };
      }
      if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }

    const custom = this.orgDevotionals(orgId).find((d) => d.devotionalDate === cleanDate);
    if (custom) {
      return {
        id: custom.id,
        devotionalDate: custom.devotionalDate,
        title: custom.title,
        scriptureRef: custom.scriptureRef,
        scriptureText: custom.scriptureText,
        reflection: custom.reflection,
        prayerPrompt: custom.prayerPrompt,
        isChurchAuthored: true,
        publishedByName: custom.publishedByName,
        isRead: readDates.has(cleanDate),
      };
    }

    const starter = getStarterDevotionalForDate(cleanDate);
    return { ...starter, isRead: readDates.has(cleanDate) };
  }

  public async markDevotionalRead(
    orgId: string,
    userId: string,
    dateIso: string
  ): Promise<{ devotionalDate: string; streakDays: number }> {
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(dateIso) ? dateIso : getTodayIsoLocal();

    if (this.supabase) {
      const { error } = await this.supabase.from('prayer_devotional_reads').upsert(
        {
          organization_id: orgId,
          user_id: userId,
          devotional_date: cleanDate,
          read_at: new Date().toISOString(),
        },
        { onConflict: 'organization_id,user_id,devotional_date' }
      );
      if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    } else {
      this.orgReads(orgId).add(`${userId}::${cleanDate}`);
    }

    const streakDays = await this.computeUserStreak(orgId, userId, getTodayIsoLocal());
    return { devotionalDate: cleanDate, streakDays };
  }

  public async listChurchDevotionals(orgId: string): Promise<PrayerDevotional[]> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('prayer_devotionals')
        .select('*')
        .eq('organization_id', orgId)
        .order('devotional_date', { ascending: false })
        .limit(60);
      if (!error && Array.isArray(data)) {
        return data.map((r: any) => {
          const row = mapSupabaseDevotionalRow(r);
          return {
            id: row.id,
            devotionalDate: row.devotionalDate,
            title: row.title,
            scriptureRef: row.scriptureRef,
            scriptureText: row.scriptureText,
            reflection: row.reflection,
            prayerPrompt: row.prayerPrompt,
            isChurchAuthored: true,
            publishedByName: row.publishedByName,
            isRead: false,
          };
        });
      }
      if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }
    return [...this.orgDevotionals(orgId)]
      .sort((a, b) => b.devotionalDate.localeCompare(a.devotionalDate))
      .map((row) => ({
        id: row.id,
        devotionalDate: row.devotionalDate,
        title: row.title,
        scriptureRef: row.scriptureRef,
        scriptureText: row.scriptureText,
        reflection: row.reflection,
        prayerPrompt: row.prayerPrompt,
        isChurchAuthored: true,
        publishedByName: row.publishedByName,
        isRead: false,
      }));
  }

  public async upsertChurchDevotional(
    orgId: string,
    input: {
      devotionalDate: string;
      title: string;
      scriptureRef: string;
      scriptureText: string;
      reflection: string;
      prayerPrompt: string;
    },
    actor: { id: string; name: string }
  ): Promise<PrayerDevotional> {
    const now = new Date().toISOString();
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('prayer_devotionals')
        .upsert(
          {
            organization_id: orgId,
            devotional_date: input.devotionalDate,
            title: input.title,
            scripture_ref: input.scriptureRef,
            scripture_text: input.scriptureText,
            reflection: input.reflection,
            prayer_prompt: input.prayerPrompt,
            published_by: actor.id,
            published_by_name: actor.name,
            updated_at: now,
          },
          { onConflict: 'organization_id,devotional_date' }
        )
        .select('*')
        .single();
      if (!error && data) {
        const row = mapSupabaseDevotionalRow(data);
        return {
          id: row.id,
          devotionalDate: row.devotionalDate,
          title: row.title,
          scriptureRef: row.scriptureRef,
          scriptureText: row.scriptureText,
          reflection: row.reflection,
          prayerPrompt: row.prayerPrompt,
          isChurchAuthored: true,
          publishedByName: row.publishedByName,
          isRead: false,
        };
      }
      if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }

    const list = this.orgDevotionals(orgId);
    const idx = list.findIndex((d) => d.devotionalDate === input.devotionalDate);
    const row: InternalDevotionalRow = {
      id: idx >= 0 ? list[idx].id : randomUUID(),
      organizationId: orgId,
      devotionalDate: input.devotionalDate,
      title: input.title,
      scriptureRef: input.scriptureRef,
      scriptureText: input.scriptureText,
      reflection: input.reflection,
      prayerPrompt: input.prayerPrompt,
      publishedBy: actor.id,
      publishedByName: actor.name,
      createdAt: idx >= 0 ? list[idx].createdAt : now,
      updatedAt: now,
    };
    if (idx >= 0) list[idx] = row;
    else list.push(row);

    return {
      id: row.id,
      devotionalDate: row.devotionalDate,
      title: row.title,
      scriptureRef: row.scriptureRef,
      scriptureText: row.scriptureText,
      reflection: row.reflection,
      prayerPrompt: row.prayerPrompt,
      isChurchAuthored: true,
      publishedByName: row.publishedByName,
      isRead: false,
    };
  }

  private async computeUserStreak(orgId: string, userId: string, todayIso: string): Promise<number> {
    const readDates = await this.fetchReadDatesForUser(orgId, userId);
    const sessions = await this.fetchSessionsForUser(orgId, userId);
    const sessionDates = sessions.map((s) => String(s.completedAt).slice(0, 10));
    return computeConsecutiveStreak([...readDates, ...sessionDates], todayIso);
  }

  // =========================================================================
  // OVERVIEW & SESSIONS
  // =========================================================================

  public async getOverview(orgId: string, userId: string): Promise<PrayerOverviewResponse> {
    const todayIso = getTodayIsoLocal();
    const [devotional, preferences, rows, sessions, streakDays] = await Promise.all([
      this.getDevotional(orgId, userId, todayIso),
      this.getPreferences(orgId, userId),
      this.fetchAllOrgRows(orgId),
      this.fetchSessionsForUser(orgId, userId),
      this.computeUserStreak(orgId, userId, todayIso),
    ]);

    const myRows = rows.filter((r) => r.authorId === userId && r.status !== 'archived');
    const wallRows = rows.filter((r) => r.visibility === 'church_wall' && r.status !== 'archived');
    const totalMinutesPrayed = sessions.reduce((sum, s) => sum + s.durationMinutes, 0);
    const weekAgo = Date.now() - 7 * 86_400_000;
    const weeklyMinutesPrayed = sessions
      .filter((s) => new Date(s.completedAt).getTime() >= weekAgo)
      .reduce((sum, s) => sum + s.durationMinutes, 0);

    return {
      todayDate: todayIso,
      devotional,
      streakDays,
      totalMinutesPrayed,
      weeklyMinutesPrayed,
      activeClosetCount: myRows.filter((r) => r.status === 'active').length,
      answeredCount: myRows.filter((r) => r.status === 'answered').length,
      sentToPastorsCount: myRows.filter((r) => r.visibility === 'pastors_only').length,
      wallPrayerCount: wallRows.length,
      preferences,
    };
  }

  public async logSession(
    orgId: string,
    userId: string,
    input: { durationMinutes: number; mode: PrayerFocusMode; prayerId?: string | null }
  ): Promise<{ session: PrayerSessionRecord; streakDays: number; totalMinutesPrayed: number }> {
    const now = new Date().toISOString();
    const duration = Math.max(1, Math.min(240, Math.round(input.durationMinutes)));
    let session: PrayerSessionRecord = {
      id: randomUUID(),
      durationMinutes: duration,
      mode: input.mode,
      prayerId: input.prayerId || null,
      completedAt: now,
    };

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('prayer_sessions')
        .insert({
          organization_id: orgId,
          user_id: userId,
          duration_minutes: duration,
          mode: input.mode,
          prayer_id: input.prayerId || null,
          completed_at: now,
        })
        .select('*')
        .single();
      if (!error && data) {
        session = {
          id: String(data.id),
          durationMinutes: Number(data.duration_minutes || duration),
          mode: (data.mode as PrayerFocusMode) || input.mode,
          prayerId: data.prayer_id ?? null,
          completedAt: String(data.completed_at || now),
        };
      } else if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      } else {
        this.orgSessions(orgId).push({ ...session, userId });
      }
    } else {
      this.orgSessions(orgId).push({ ...session, userId });
    }

    const sessions = await this.fetchSessionsForUser(orgId, userId);
    const totalMinutesPrayed = sessions.reduce((sum, s) => sum + s.durationMinutes, 0);
    const streakDays = await this.computeUserStreak(orgId, userId, getTodayIsoLocal());
    return { session, streakDays, totalMinutesPrayed };
  }

  // =========================================================================
  // MEMBER PRAYER ITEMS (MY CLOSET + WALL)
  // =========================================================================

  public async listMyItems(orgId: string, userId: string): Promise<PrayerItemAuthorView[]> {
    const [rows, supported] = await Promise.all([
      this.fetchAllOrgRows(orgId),
      this.fetchSupportSetForUser(orgId, userId),
    ]);
    return rows
      .filter((r) => r.authorId === userId)
      .map((r) => toAuthorView(r, supported.has(r.id)));
  }

  public async listWallItems(
    orgId: string,
    viewerUserId: string,
    filters?: { category?: string; tab?: 'prayers' | 'testimonies' }
  ): Promise<PrayerWallItem[]> {
    const [rows, supported] = await Promise.all([
      this.fetchAllOrgRows(orgId),
      this.fetchSupportSetForUser(orgId, viewerUserId),
    ]);

    return rows
      .filter((r) => {
        if (r.status === 'archived') return false;
        if (filters?.tab === 'testimonies') {
          return r.isTestimonyShared && Boolean(r.testimonyText);
        }
        return r.visibility === 'church_wall' && r.status === 'active';
      })
      .filter((r) => {
        if (!filters?.category || filters.category === 'all') return true;
        return r.category.toLowerCase() === filters.category.toLowerCase();
      })
      .map((r) => toWallView(r, viewerUserId, supported.has(r.id)));
  }

  public async createItem(
    orgId: string,
    actor: { id: string; name: string; email?: string | null; phone?: string | null },
    input: {
      title: string;
      body: string;
      category: string;
      visibility: PrayerVisibility;
      shareIdentity?: boolean;
      isUrgent?: boolean;
    }
  ): Promise<PrayerItemAuthorView> {
    const now = new Date().toISOString();
    // Privacy mandate: shareIdentity defaults STRICTLY to false.
    // On private items, identity sharing is always false.
    const allowShare = input.visibility !== 'private' && input.shareIdentity === true;
    const identitySharedAt = allowShare ? now : null;

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('prayer_items')
        .insert({
          organization_id: orgId,
          author_id: actor.id,
          author_name_snapshot: actor.name || null,
          author_email_snapshot: actor.email || null,
          author_phone_snapshot: actor.phone || null,
          title: input.title,
          body: input.body,
          category: input.category,
          visibility: input.visibility,
          share_identity: allowShare,
          identity_shared_at: identitySharedAt,
          is_urgent: Boolean(input.isUrgent),
          status: 'active',
          pastoral_status: 'new',
          support_count: 0,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();
      if (!error && data) {
        return toAuthorView(mapSupabasePrayerRow(data), false);
      }
      if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }

    const row: InternalPrayerRow = {
      id: randomUUID(),
      organizationId: orgId,
      authorId: actor.id,
      authorNameSnapshot: actor.name || null,
      authorEmailSnapshot: actor.email || null,
      authorPhoneSnapshot: actor.phone || null,
      title: input.title,
      body: input.body,
      category: input.category,
      visibility: input.visibility,
      shareIdentity: allowShare,
      identitySharedAt,
      isUrgent: Boolean(input.isUrgent),
      status: 'active',
      pastoralStatus: 'new',
      pastoralNote: null,
      answeredAt: null,
      testimonyText: null,
      isTestimonyShared: false,
      shareTestimonyIdentity: false,
      supportCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.orgItems(orgId).unshift(row);
    return toAuthorView(row, false);
  }

  public async updateMyItem(
    orgId: string,
    userId: string,
    itemId: string,
    patch: {
      title?: string;
      body?: string;
      category?: string;
      visibility?: PrayerVisibility;
      shareIdentity?: boolean;
      isUrgent?: boolean;
      status?: PrayerStatus;
    }
  ): Promise<PrayerItemAuthorView> {
    const rows = await this.fetchAllOrgRows(orgId);
    const existing = rows.find((r) => r.id === itemId);
    if (!existing) throw new PrayerStoreError('NOT_FOUND', 'Prayer item not found.', 404);
    if (existing.authorId !== userId) {
      throw new PrayerStoreError('FORBIDDEN', 'You can only update your own prayer items.', 403);
    }

    const now = new Date().toISOString();
    const nextVisibility = patch.visibility ?? existing.visibility;
    const requestedShare =
      patch.shareIdentity !== undefined ? patch.shareIdentity : existing.shareIdentity;
    const nextShare = nextVisibility !== 'private' && requestedShare === true;
    const nextIdentitySharedAt =
      nextShare && !existing.shareIdentity
        ? now
        : nextShare
        ? existing.identitySharedAt || now
        : null;

    const updated: InternalPrayerRow = {
      ...existing,
      title: patch.title ?? existing.title,
      body: patch.body ?? existing.body,
      category: patch.category ?? existing.category,
      visibility: nextVisibility,
      shareIdentity: nextShare,
      identitySharedAt: nextIdentitySharedAt,
      isUrgent: patch.isUrgent !== undefined ? patch.isUrgent : existing.isUrgent,
      status: patch.status ?? existing.status,
      updatedAt: now,
    };

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('prayer_items')
        .update({
          title: updated.title,
          body: updated.body,
          category: updated.category,
          visibility: updated.visibility,
          share_identity: updated.shareIdentity,
          identity_shared_at: updated.identitySharedAt,
          is_urgent: updated.isUrgent,
          status: updated.status,
          updated_at: now,
        })
        .eq('organization_id', orgId)
        .eq('id', itemId)
        .eq('author_id', userId)
        .select('*')
        .single();
      if (!error && data) {
        return toAuthorView(mapSupabasePrayerRow(data), false);
      }
      if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }

    const list = this.orgItems(orgId);
    const idx = list.findIndex((r) => r.id === itemId);
    if (idx >= 0) list[idx] = updated;
    return toAuthorView(updated, false);
  }

  public async markItemAnswered(
    orgId: string,
    userId: string,
    itemId: string,
    input: {
      testimonyText?: string | null;
      shareTestimony?: boolean;
      shareTestimonyIdentity?: boolean;
    }
  ): Promise<PrayerItemAuthorView> {
    const rows = await this.fetchAllOrgRows(orgId);
    const existing = rows.find((r) => r.id === itemId);
    if (!existing) throw new PrayerStoreError('NOT_FOUND', 'Prayer item not found.', 404);
    if (existing.authorId !== userId) {
      throw new PrayerStoreError('FORBIDDEN', 'You can only update your own prayer items.', 403);
    }

    const now = new Date().toISOString();
    const hasTestimony = Boolean(input.testimonyText?.trim());
    const isTestimonyShared = hasTestimony && input.shareTestimony === true;
    // Separate opt-in consent for showing name on a shared testimony (default FALSE).
    const shareTestimonyIdentity = isTestimonyShared && input.shareTestimonyIdentity === true;

    const updated: InternalPrayerRow = {
      ...existing,
      status: 'answered',
      pastoralStatus: 'answered',
      answeredAt: now,
      testimonyText: hasTestimony ? input.testimonyText!.trim() : existing.testimonyText,
      isTestimonyShared,
      shareTestimonyIdentity,
      updatedAt: now,
    };

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('prayer_items')
        .update({
          status: 'answered',
          pastoral_status: 'answered',
          answered_at: now,
          testimony_text: updated.testimonyText,
          is_testimony_shared: updated.isTestimonyShared,
          share_testimony_identity: updated.shareTestimonyIdentity,
          updated_at: now,
        })
        .eq('organization_id', orgId)
        .eq('id', itemId)
        .eq('author_id', userId)
        .select('*')
        .single();
      if (!error && data) {
        return toAuthorView(mapSupabasePrayerRow(data), false);
      }
      if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }

    const list = this.orgItems(orgId);
    const idx = list.findIndex((r) => r.id === itemId);
    if (idx >= 0) list[idx] = updated;
    return toAuthorView(updated, false);
  }

  public async deleteMyItem(orgId: string, userId: string, itemId: string): Promise<void> {
    const rows = await this.fetchAllOrgRows(orgId);
    const existing = rows.find((r) => r.id === itemId);
    if (!existing) throw new PrayerStoreError('NOT_FOUND', 'Prayer item not found.', 404);
    if (existing.authorId !== userId) {
      throw new PrayerStoreError('FORBIDDEN', 'You can only delete your own prayer items.', 403);
    }

    if (this.supabase) {
      const { error } = await this.supabase
        .from('prayer_items')
        .delete()
        .eq('organization_id', orgId)
        .eq('id', itemId)
        .eq('author_id', userId);
      if (!error) return;
      if (!this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }

    const list = this.orgItems(orgId);
    const idx = list.findIndex((r) => r.id === itemId);
    if (idx >= 0) list.splice(idx, 1);
  }

  public async toggleSupport(
    orgId: string,
    userId: string,
    itemId: string
  ): Promise<{ itemId: string; hasPrayed: boolean; supportCount: number }> {
    const rows = await this.fetchAllOrgRows(orgId);
    const existing = rows.find((r) => r.id === itemId);
    if (!existing) throw new PrayerStoreError('NOT_FOUND', 'Prayer request not found.', 404);
    if (existing.visibility !== 'church_wall' && !existing.isTestimonyShared) {
      throw new PrayerStoreError('FORBIDDEN', 'This prayer is not shared on the church wall.', 403);
    }

    if (this.supabase) {
      const { data: existingSup } = await this.supabase
        .from('prayer_supports')
        .select('id')
        .eq('organization_id', orgId)
        .eq('prayer_id', itemId)
        .eq('user_id', userId)
        .maybeSingle();
      let hasPrayed: boolean;
      if (existingSup?.id) {
        await this.supabase
          .from('prayer_supports')
          .delete()
          .eq('id', existingSup.id);
        hasPrayed = false;
      } else {
        const { error: insErr } = await this.supabase.from('prayer_supports').insert({
          organization_id: orgId,
          prayer_id: itemId,
          user_id: userId,
        });
        if (insErr && !this.isMissingTable(insErr)) {
          throw new PrayerStoreError('DB_ERROR', insErr.message, 500);
        }
        hasPrayed = true;
      }
      const { count } = await this.supabase
        .from('prayer_supports')
        .select('*', { count: 'exact', head: true })
        .eq('organization_id', orgId)
        .eq('prayer_id', itemId);
      const nextCount = Math.max(0, Number(count || 0));
      await this.supabase
        .from('prayer_items')
        .update({ support_count: nextCount })
        .eq('organization_id', orgId)
        .eq('id', itemId);
      return { itemId, hasPrayed, supportCount: nextCount };
    }

    const supports = this.orgSupports(orgId);
    const key = `${itemId}::${userId}`;
    let hasPrayed: boolean;
    if (supports.has(key)) {
      supports.delete(key);
      hasPrayed = false;
    } else {
      supports.add(key);
      hasPrayed = true;
    }
    const nextCount = Math.max(
      0,
      Array.from(supports).filter((k) => k.startsWith(`${itemId}::`)).length
    );
    const list = this.orgItems(orgId);
    const idx = list.findIndex((r) => r.id === itemId);
    if (idx >= 0) list[idx] = { ...list[idx], supportCount: nextCount };
    return { itemId, hasPrayed, supportCount: nextCount };
  }

  // =========================================================================
  // PASTORAL CARE QUEUE (NEVER EXPOSES PRIVATE ITEMS OR UNAPPROVED NAMES)
  // =========================================================================

  public async listPastoralRequests(
    orgId: string,
    pastoralStatusFilter?: string
  ): Promise<PastoralPrayerRequestItem[]> {
    const rows = await this.fetchAllOrgRows(orgId);
    return rows
      .filter((r) => r.visibility === 'pastors_only' || r.visibility === 'church_wall')
      .filter((r) => r.status !== 'archived')
      .filter((r) => {
        if (!pastoralStatusFilter || pastoralStatusFilter === 'all') return true;
        return r.pastoralStatus === pastoralStatusFilter;
      })
      .map(toPastoralView);
  }

  public async updatePastoralRequest(
    orgId: string,
    itemId: string,
    patch: { pastoralStatus?: PastoralPrayerStatus; pastoralNote?: string | null }
  ): Promise<PastoralPrayerRequestItem> {
    const rows = await this.fetchAllOrgRows(orgId);
    const existing = rows.find((r) => r.id === itemId);
    if (!existing || existing.visibility === 'private') {
      throw new PrayerStoreError('NOT_FOUND', 'Prayer request not found.', 404);
    }

    const now = new Date().toISOString();
    const updated: InternalPrayerRow = {
      ...existing,
      pastoralStatus: patch.pastoralStatus ?? existing.pastoralStatus,
      pastoralNote: patch.pastoralNote !== undefined ? patch.pastoralNote : existing.pastoralNote,
      status: patch.pastoralStatus === 'answered' ? 'answered' : existing.status,
      answeredAt:
        patch.pastoralStatus === 'answered' ? existing.answeredAt || now : existing.answeredAt,
      updatedAt: now,
    };

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('prayer_items')
        .update({
          pastoral_status: updated.pastoralStatus,
          pastoral_note: updated.pastoralNote,
          status: updated.status,
          answered_at: updated.answeredAt,
          updated_at: now,
        })
        .eq('organization_id', orgId)
        .eq('id', itemId)
        .neq('visibility', 'private')
        .select('*')
        .single();
      if (!error && data) {
        return toPastoralView(mapSupabasePrayerRow(data));
      }
      if (error && !this.isMissingTable(error)) {
        throw new PrayerStoreError('DB_ERROR', error.message, 500);
      }
    }

    const list = this.orgItems(orgId);
    const idx = list.findIndex((r) => r.id === itemId);
    if (idx >= 0) list[idx] = updated;
    return toPastoralView(updated);
  }
}

export const prayerStore = new PrayerStore();
