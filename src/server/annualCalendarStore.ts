// src/server/annualCalendarStore.ts
// Multi-tenant Annual Calendar of Activities persistence backed by Supabase Postgres
// (`annual_calendar_activities`, `annual_calendar_year_settings`) with an org-scoped in-memory
// fallback store for tests and safe pre-migration signaling.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import { isValidIsoDate } from '../shared/annualCalendar.ts';
import type {
  AnnualCalendarActivity,
  AnnualCalendarYearSettings,
  CalendarActivityCategory,
  CalendarActivityStatus,
  CalendarActivityVisibility,
  CalendarRecurrenceFrequency,
  CalendarRecurrenceRule,
} from '../types/ekklesphere.ts';

const VALID_CATEGORIES = new Set<CalendarActivityCategory>([
  'worship_service',
  'conference',
  'ministry_program',
  'fellowship',
  'outreach',
  'prayer_fasting',
  'holiday',
  'leadership',
  'giving_harvest',
]);

const VALID_VISIBILITIES = new Set<CalendarActivityVisibility>(['public', 'members', 'leaders']);
const VALID_STATUSES = new Set<CalendarActivityStatus>(['planned', 'confirmed', 'cancelled']);
const VALID_FREQUENCIES = new Set<CalendarRecurrenceFrequency>([
  'none',
  'weekly',
  'monthly',
  'nth_weekday',
  'yearly',
]);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function buildServiceClient(): SupabaseClient | null {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ''
  ).trim();
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    ''
  ).trim();
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function sanitizeRecurrence(raw: unknown): CalendarRecurrenceRule {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const freq = String(src.frequency || 'none') as CalendarRecurrenceFrequency;
  const frequency = VALID_FREQUENCIES.has(freq) ? freq : 'none';
  if (frequency === 'none') return { frequency: 'none' };

  const interval =
    typeof src.interval === 'number' && Number.isFinite(src.interval)
      ? Math.max(1, Math.min(52, Math.round(src.interval)))
      : 1;
  const weekday =
    typeof src.weekday === 'number' && Number.isFinite(src.weekday) && src.weekday >= 0 && src.weekday <= 6
      ? Math.round(src.weekday)
      : undefined;
  const ordinal =
    src.ordinal === -1 ||
    (typeof src.ordinal === 'number' && Number.isFinite(src.ordinal) && src.ordinal >= 1 && src.ordinal <= 4)
      ? Math.round(src.ordinal as number)
      : undefined;
  const endDate =
    typeof src.endDate === 'string' && isValidIsoDate(src.endDate.trim())
      ? src.endDate.trim()
      : undefined;
  const excludedDates = Array.isArray(src.excludedDates)
    ? src.excludedDates
        .filter((d): d is string => typeof d === 'string' && isValidIsoDate(d.trim()))
        .map((d) => d.trim())
        .slice(0, 100)
    : undefined;

  return {
    frequency,
    interval,
    ...(weekday !== undefined ? { weekday } : {}),
    ...(ordinal !== undefined ? { ordinal } : {}),
    ...(endDate ? { endDate } : {}),
    ...(excludedDates && excludedDates.length > 0 ? { excludedDates } : {}),
  };
}

function mapActivityRow(row: any): AnnualCalendarActivity {
  const cat = String(row.category || 'ministry_program') as CalendarActivityCategory;
  const vis = String(row.visibility || 'members') as CalendarActivityVisibility;
  const status = String(row.status || 'planned') as CalendarActivityStatus;
  const startDate = String(row.start_date || '');
  const endDate = row.end_date ? String(row.end_date) : startDate;

  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    title: String(row.title || 'Untitled Activity'),
    description: row.description ? String(row.description) : '',
    category: VALID_CATEGORIES.has(cat) ? cat : 'ministry_program',
    groupId: row.group_id ? String(row.group_id) : null,
    groupName: row.group_name ? String(row.group_name) : null,
    startDate,
    endDate,
    allDay: Boolean(row.all_day),
    startTime: row.start_time ? String(row.start_time) : '',
    endTime: row.end_time ? String(row.end_time) : '',
    venue: row.venue ? String(row.venue) : '',
    leadPerson: row.lead_person ? String(row.lead_person) : '',
    visibility: VALID_VISIBILITIES.has(vis) ? vis : 'members',
    status: VALID_STATUSES.has(status) ? status : 'planned',
    recurrence: sanitizeRecurrence(row.recurrence),
    linkedServiceId: row.linked_service_id ? String(row.linked_service_id) : null,
    linkedOutlineId: row.linked_outline_id ? String(row.linked_outline_id) : null,
    createdBy: row.created_by ? String(row.created_by) : undefined,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || row.created_at || new Date().toISOString()),
  };
}

function mapSettingsRow(row: any): AnnualCalendarYearSettings {
  return {
    organizationId: String(row.organization_id),
    year: Number(row.year) || new Date().getFullYear(),
    themeTitle: String(row.theme_title || ''),
    scriptureVerse: row.scripture_verse ? String(row.scripture_verse) : '',
    pastoralNote: row.pastoral_note ? String(row.pastoral_note) : '',
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

export interface AnnualCalendarWriteInput {
  id?: string;
  title: string;
  description?: string;
  category?: CalendarActivityCategory;
  groupId?: string | null;
  groupName?: string | null;
  startDate: string;
  endDate?: string;
  allDay?: boolean;
  startTime?: string;
  endTime?: string;
  venue?: string;
  leadPerson?: string;
  visibility?: CalendarActivityVisibility;
  status?: CalendarActivityStatus;
  recurrence?: CalendarRecurrenceRule;
  linkedServiceId?: string | null;
  linkedOutlineId?: string | null;
  createdBy?: string;
}

class AnnualCalendarStore {
  private readonly fallbackActivities = new Map<string, AnnualCalendarActivity[]>();
  private readonly fallbackSettings = new Map<string, AnnualCalendarYearSettings>();
  private readonly isTestRuntime: boolean = Boolean(
    process.env.VITEST || process.env.NODE_ENV === 'test'
  );
  private readonly supabase: SupabaseClient | null = this.isTestRuntime
    ? null
    : buildServiceClient();

  private isMissingTableError(error: { code?: string; message?: string } | null): boolean {
    if (!error) return false;
    if (error.code === 'PGRST205' || error.code === '42P01') return true;
    return /Could not find the table .*annual_calendar|relation "?(?:public\.)?annual_calendar_(?:activities|year_settings)"? does not exist|schema cache/i.test(
      error.message || ''
    );
  }

  private createMissingTableError(): Error {
    const err: any = new Error(
      'Annual calendar tables are not initialized in Supabase yet. Run supabase/migrations/20261223000000_annual_calendar.sql in the Supabase SQL Editor.'
    );
    err.code = 'ANNUAL_CALENDAR_TABLE_MISSING';
    err.status = 503;
    return err;
  }

  private buildActivityRecord(
    organizationId: string,
    input: AnnualCalendarWriteInput
  ): AnnualCalendarActivity {
    const nowIso = new Date().toISOString();
    const id = input.id && UUID_REGEX.test(input.id) ? input.id : randomUUID();
    const category: CalendarActivityCategory =
      input.category && VALID_CATEGORIES.has(input.category)
        ? input.category
        : 'ministry_program';
    const visibility: CalendarActivityVisibility =
      input.visibility && VALID_VISIBILITIES.has(input.visibility)
        ? input.visibility
        : 'members';
    const status: CalendarActivityStatus =
      input.status && VALID_STATUSES.has(input.status) ? input.status : 'planned';
    const startDate = input.startDate.trim();
    const endDate =
      input.endDate && isValidIsoDate(input.endDate.trim()) && input.endDate.trim() >= startDate
        ? input.endDate.trim()
        : startDate;
    const allDay = Boolean(input.allDay);

    return {
      id,
      organizationId,
      title: input.title.trim().slice(0, 180),
      description: (input.description || '').trim().slice(0, 1000),
      category,
      groupId: input.groupId ? String(input.groupId).trim().slice(0, 120) : null,
      groupName: input.groupName ? String(input.groupName).trim().slice(0, 120) : null,
      startDate,
      endDate,
      allDay,
      startTime: allDay ? '' : (input.startTime || '').trim().slice(0, 16),
      endTime: allDay ? '' : (input.endTime || '').trim().slice(0, 16),
      venue: (input.venue || '').trim().slice(0, 180),
      leadPerson: (input.leadPerson || '').trim().slice(0, 140),
      visibility,
      status,
      recurrence: sanitizeRecurrence(input.recurrence),
      linkedServiceId: input.linkedServiceId
        ? String(input.linkedServiceId).trim().slice(0, 120)
        : null,
      linkedOutlineId: input.linkedOutlineId
        ? String(input.linkedOutlineId).trim().slice(0, 120)
        : null,
      createdBy: input.createdBy,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  public async resolveOrganizationIdBySlug(slug: string): Promise<string | null> {
    const clean = slug.trim().toLowerCase();
    if (!clean) return null;
    if (!this.supabase) return null;
    const { data, error } = await this.supabase
      .from('organizations')
      .select('id')
      .eq('slug', clean)
      .maybeSingle();
    if (error || !data?.id) return null;
    return String(data.id);
  }

  public async listCalendarData(
    organizationId: string,
    year: number
  ): Promise<{
    activities: AnnualCalendarActivity[];
    yearSettings: AnnualCalendarYearSettings | null;
    migrationRequired: boolean;
  }> {
    if (this.supabase) {
      const [actRes, setRes] = await Promise.all([
        this.supabase
          .from('annual_calendar_activities')
          .select('*')
          .eq('organization_id', organizationId)
          .order('start_date', { ascending: true })
          .limit(500),
        this.supabase
          .from('annual_calendar_year_settings')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('year', year)
          .maybeSingle(),
      ]);

      if (actRes.error) {
        if (this.isMissingTableError(actRes.error)) {
          return { activities: [], yearSettings: null, migrationRequired: true };
        }
        throw new Error(`Failed to load annual calendar activities: ${actRes.error.message}`);
      }
      const settingsMissing = setRes.error && this.isMissingTableError(setRes.error);
      if (setRes.error && !settingsMissing) {
        throw new Error(`Failed to load annual calendar settings: ${setRes.error.message}`);
      }

      return {
        activities: Array.isArray(actRes.data) ? actRes.data.map(mapActivityRow) : [],
        yearSettings: setRes.data ? mapSettingsRow(setRes.data) : null,
        migrationRequired: Boolean(settingsMissing),
      };
    }

    const list = [...(this.fallbackActivities.get(organizationId) || [])];
    list.sort((a, b) => a.startDate.localeCompare(b.startDate));
    const settings = this.fallbackSettings.get(`${organizationId}:${year}`) || null;
    return {
      activities: list,
      yearSettings: settings,
      migrationRequired: !this.isTestRuntime,
    };
  }

  public async createActivity(
    organizationId: string,
    input: AnnualCalendarWriteInput
  ): Promise<AnnualCalendarActivity> {
    const record = this.buildActivityRecord(organizationId, input);

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('annual_calendar_activities')
        .insert({
          id: record.id,
          organization_id: record.organizationId,
          title: record.title,
          description: record.description || null,
          category: record.category,
          group_id: record.groupId || null,
          group_name: record.groupName || null,
          start_date: record.startDate,
          end_date: record.endDate || record.startDate,
          all_day: record.allDay,
          start_time: record.startTime || null,
          end_time: record.endTime || null,
          venue: record.venue || null,
          lead_person: record.leadPerson || null,
          visibility: record.visibility,
          status: record.status,
          recurrence: record.recurrence,
          linked_service_id: record.linkedServiceId || null,
          linked_outline_id: record.linkedOutlineId || null,
          created_by: record.createdBy || null,
          created_at: record.createdAt,
          updated_at: record.updatedAt,
        })
        .select('*')
        .single();

      if (error) {
        if (this.isMissingTableError(error)) {
          throw this.createMissingTableError();
        }
        throw new Error(`Failed to create calendar activity: ${error.message}`);
      }
      return mapActivityRow(data);
    }

    const existing = this.fallbackActivities.get(organizationId) || [];
    this.fallbackActivities.set(organizationId, [...existing, record].slice(0, 500));
    return record;
  }

  public async createActivitiesBulk(
    organizationId: string,
    inputs: AnnualCalendarWriteInput[]
  ): Promise<AnnualCalendarActivity[]> {
    const records = inputs.slice(0, 40).map((item) => this.buildActivityRecord(organizationId, item));
    if (records.length === 0) return [];

    if (this.supabase) {
      const rows = records.map((record) => ({
        id: record.id,
        organization_id: record.organizationId,
        title: record.title,
        description: record.description || null,
        category: record.category,
        group_id: record.groupId || null,
        group_name: record.groupName || null,
        start_date: record.startDate,
        end_date: record.endDate || record.startDate,
        all_day: record.allDay,
        start_time: record.startTime || null,
        end_time: record.endTime || null,
        venue: record.venue || null,
        lead_person: record.leadPerson || null,
        visibility: record.visibility,
        status: record.status,
        recurrence: record.recurrence,
        linked_service_id: record.linkedServiceId || null,
        linked_outline_id: record.linkedOutlineId || null,
        created_by: record.createdBy || null,
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      }));
      const { data, error } = await this.supabase
        .from('annual_calendar_activities')
        .insert(rows)
        .select('*');

      if (error) {
        if (this.isMissingTableError(error)) {
          throw this.createMissingTableError();
        }
        throw new Error(`Failed to import calendar activities: ${error.message}`);
      }
      return Array.isArray(data) ? data.map(mapActivityRow) : records;
    }

    const existing = this.fallbackActivities.get(organizationId) || [];
    this.fallbackActivities.set(organizationId, [...existing, ...records].slice(0, 500));
    return records;
  }

  public async updateActivity(
    organizationId: string,
    activityId: string,
    patch: Partial<AnnualCalendarWriteInput>
  ): Promise<AnnualCalendarActivity | null> {
    const nowIso = new Date().toISOString();

    const mergeRecord = (current: AnnualCalendarActivity): AnnualCalendarActivity => {
      const startDate =
        patch.startDate !== undefined && isValidIsoDate(patch.startDate.trim())
          ? patch.startDate.trim()
          : current.startDate;
      const candidateEnd =
        patch.endDate !== undefined
          ? patch.endDate.trim()
          : current.endDate || startDate;
      const endDate =
        isValidIsoDate(candidateEnd) && candidateEnd >= startDate ? candidateEnd : startDate;
      const allDay = patch.allDay !== undefined ? Boolean(patch.allDay) : current.allDay;

      return {
        ...current,
        title: patch.title !== undefined ? patch.title.trim().slice(0, 180) : current.title,
        description:
          patch.description !== undefined
            ? patch.description.trim().slice(0, 1000)
            : current.description,
        category:
          patch.category && VALID_CATEGORIES.has(patch.category)
            ? patch.category
            : current.category,
        groupId: patch.groupId !== undefined ? patch.groupId || null : current.groupId,
        groupName: patch.groupName !== undefined ? patch.groupName || null : current.groupName,
        startDate,
        endDate,
        allDay,
        startTime: allDay
          ? ''
          : patch.startTime !== undefined
          ? patch.startTime.trim().slice(0, 16)
          : current.startTime,
        endTime: allDay
          ? ''
          : patch.endTime !== undefined
          ? patch.endTime.trim().slice(0, 16)
          : current.endTime,
        venue: patch.venue !== undefined ? patch.venue.trim().slice(0, 180) : current.venue,
        leadPerson:
          patch.leadPerson !== undefined
            ? patch.leadPerson.trim().slice(0, 140)
            : current.leadPerson,
        visibility:
          patch.visibility && VALID_VISIBILITIES.has(patch.visibility)
            ? patch.visibility
            : current.visibility,
        status:
          patch.status && VALID_STATUSES.has(patch.status) ? patch.status : current.status,
        recurrence:
          patch.recurrence !== undefined
            ? sanitizeRecurrence(patch.recurrence)
            : current.recurrence,
        linkedServiceId:
          patch.linkedServiceId !== undefined
            ? patch.linkedServiceId || null
            : current.linkedServiceId,
        linkedOutlineId:
          patch.linkedOutlineId !== undefined
            ? patch.linkedOutlineId || null
            : current.linkedOutlineId,
        updatedAt: nowIso,
      };
    };

    if (this.supabase) {
      const { data: existing, error: fetchErr } = await this.supabase
        .from('annual_calendar_activities')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('id', activityId)
        .maybeSingle();

      if (fetchErr) {
        if (this.isMissingTableError(fetchErr)) {
          throw this.createMissingTableError();
        }
        throw new Error(`Failed to load calendar activity: ${fetchErr.message}`);
      }
      if (!existing) return null;

      const next = mergeRecord(mapActivityRow(existing));
      const { data: updated, error: updErr } = await this.supabase
        .from('annual_calendar_activities')
        .update({
          title: next.title,
          description: next.description || null,
          category: next.category,
          group_id: next.groupId || null,
          group_name: next.groupName || null,
          start_date: next.startDate,
          end_date: next.endDate || next.startDate,
          all_day: next.allDay,
          start_time: next.startTime || null,
          end_time: next.endTime || null,
          venue: next.venue || null,
          lead_person: next.leadPerson || null,
          visibility: next.visibility,
          status: next.status,
          recurrence: next.recurrence,
          linked_service_id: next.linkedServiceId || null,
          linked_outline_id: next.linkedOutlineId || null,
          updated_at: next.updatedAt,
        })
        .eq('organization_id', organizationId)
        .eq('id', activityId)
        .select('*')
        .single();

      if (updErr || !updated) {
        throw new Error(`Failed to update calendar activity: ${updErr?.message || 'unknown error'}`);
      }
      return mapActivityRow(updated);
    }

    const list = this.fallbackActivities.get(organizationId) || [];
    const idx = list.findIndex((a) => a.id === activityId);
    if (idx === -1) return null;
    const updated = mergeRecord(list[idx]);
    const nextList = [...list];
    nextList[idx] = updated;
    this.fallbackActivities.set(organizationId, nextList);
    return updated;
  }

  public async deleteActivity(organizationId: string, activityId: string): Promise<boolean> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('annual_calendar_activities')
        .delete()
        .eq('organization_id', organizationId)
        .eq('id', activityId)
        .select('id');

      if (error) {
        if (this.isMissingTableError(error)) {
          throw this.createMissingTableError();
        }
        throw new Error(`Failed to delete calendar activity: ${error.message}`);
      }
      return Array.isArray(data) && data.length > 0;
    }

    const list = this.fallbackActivities.get(organizationId) || [];
    const nextList = list.filter((a) => a.id !== activityId);
    if (nextList.length === list.length) return false;
    this.fallbackActivities.set(organizationId, nextList);
    return true;
  }

  public async upsertYearSettings(
    organizationId: string,
    year: number,
    input: { themeTitle?: string; scriptureVerse?: string; pastoralNote?: string }
  ): Promise<AnnualCalendarYearSettings> {
    const nowIso = new Date().toISOString();
    const record: AnnualCalendarYearSettings = {
      organizationId,
      year,
      themeTitle: (input.themeTitle || '').trim().slice(0, 180),
      scriptureVerse: (input.scriptureVerse || '').trim().slice(0, 260),
      pastoralNote: (input.pastoralNote || '').trim().slice(0, 600),
      updatedAt: nowIso,
    };

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('annual_calendar_year_settings')
        .upsert(
          {
            organization_id: record.organizationId,
            year: record.year,
            theme_title: record.themeTitle,
            scripture_verse: record.scriptureVerse || null,
            pastoral_note: record.pastoralNote || null,
            updated_at: record.updatedAt,
          },
          { onConflict: 'organization_id,year' }
        )
        .select('*')
        .single();

      if (error) {
        if (this.isMissingTableError(error)) {
          throw this.createMissingTableError();
        }
        throw new Error(`Failed to save year theme settings: ${error.message}`);
      }
      return mapSettingsRow(data);
    }

    this.fallbackSettings.set(`${organizationId}:${year}`, record);
    return record;
  }

  public resetForTests(): void {
    this.fallbackActivities.clear();
    this.fallbackSettings.clear();
  }
}

export const annualCalendarStore = new AnnualCalendarStore();
