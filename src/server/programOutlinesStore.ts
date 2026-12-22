// src/server/programOutlinesStore.ts
// Multi-tenant Service & Program Outlines persistence backed by Supabase Postgres (`program_outlines`)
// with an org-scoped in-memory fallback store for test environments and safe pre-migration signaling.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import { DEFAULT_DISPLAY_OPTIONS } from '../shared/programOutlinePresets.ts';
import type {
  ProgramOutlineAnnouncement,
  ProgramOutlineDisplayOptions,
  ProgramOutlineFontStyle,
  ProgramOutlineFormat,
  ProgramOutlineItem,
  ProgramOutlineRecord,
  ProgramOutlineTemplateId,
} from '../types/ekklesphere.ts';

const VALID_TEMPLATES = new Set<ProgramOutlineTemplateId>([
  'royal_navy',
  'ivory_classic',
  'ekklesphere_indigo',
  'sage_olive',
  'burgundy_vespers',
  'midnight_worship',
]);

const VALID_FORMATS = new Set<ProgramOutlineFormat>([
  'a4_portrait',
  'a5_card',
  'social_square',
  'story_vertical',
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

function sanitizeDisplayOptions(raw: unknown): ProgramOutlineDisplayOptions {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    showLogo: typeof src.showLogo === 'boolean' ? src.showLogo : DEFAULT_DISPLAY_OPTIONS.showLogo,
    showTimes: typeof src.showTimes === 'boolean' ? src.showTimes : DEFAULT_DISPLAY_OPTIONS.showTimes,
    showDurations:
      typeof src.showDurations === 'boolean' ? src.showDurations : DEFAULT_DISPLAY_OPTIONS.showDurations,
    showLeads: typeof src.showLeads === 'boolean' ? src.showLeads : DEFAULT_DISPLAY_OPTIONS.showLeads,
    showScriptureOrSong:
      typeof src.showScriptureOrSong === 'boolean'
        ? src.showScriptureOrSong
        : DEFAULT_DISPLAY_OPTIONS.showScriptureOrSong,
    showBorderFrame:
      typeof src.showBorderFrame === 'boolean'
        ? src.showBorderFrame
        : DEFAULT_DISPLAY_OPTIONS.showBorderFrame,
    showCheckinQr:
      typeof src.showCheckinQr === 'boolean' ? src.showCheckinQr : DEFAULT_DISPLAY_OPTIONS.showCheckinQr,
    showAnnouncements:
      typeof src.showAnnouncements === 'boolean'
        ? src.showAnnouncements
        : DEFAULT_DISPLAY_OPTIONS.showAnnouncements,
    showGivingInfo:
      typeof src.showGivingInfo === 'boolean' ? src.showGivingInfo : DEFAULT_DISPLAY_OPTIONS.showGivingInfo,
    showFooterContact:
      typeof src.showFooterContact === 'boolean'
        ? src.showFooterContact
        : DEFAULT_DISPLAY_OPTIONS.showFooterContact,
  };
}

function sanitizeItems(raw: unknown): ProgramOutlineItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 80)
    .map((entry, idx) => {
      const obj = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
      const type = obj.type === 'divider' ? 'divider' : 'segment';
      return {
        id: String(obj.id || `item-${idx + 1}`).slice(0, 80),
        type,
        time: String(obj.time || '').trim().slice(0, 40),
        durationMinutes:
          typeof obj.durationMinutes === 'number' && Number.isFinite(obj.durationMinutes)
            ? Math.max(0, Math.min(600, Math.round(obj.durationMinutes)))
            : undefined,
        title: String(obj.title || '').trim().slice(0, 160),
        lead: obj.lead ? String(obj.lead).trim().slice(0, 120) : undefined,
        category: obj.category ? String(obj.category).trim().slice(0, 60) : undefined,
        scriptureOrSong: obj.scriptureOrSong
          ? String(obj.scriptureOrSong).trim().slice(0, 160)
          : undefined,
        notes: obj.notes ? String(obj.notes).trim().slice(0, 400) : undefined,
      } satisfies ProgramOutlineItem;
    })
    .filter((item) => item.title.length > 0);
}

function sanitizeAnnouncements(raw: unknown): ProgramOutlineAnnouncement[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 20)
    .map((entry, idx) => {
      const obj = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
      return {
        id: String(obj.id || `ann-${idx + 1}`).slice(0, 80),
        title: String(obj.title || '').trim().slice(0, 120),
        detail: String(obj.detail || '').trim().slice(0, 400),
      };
    })
    .filter((ann) => ann.title.length > 0 || ann.detail.length > 0);
}

function mapRow(row: any): ProgramOutlineRecord {
  const tpl = String(row.template_id || 'royal_navy') as ProgramOutlineTemplateId;
  const fmt = String(row.format || 'a4_portrait') as ProgramOutlineFormat;
  const font: ProgramOutlineFontStyle =
    row.font_style === 'modern_sans' ? 'modern_sans' : 'editorial_serif';
  const status =
    row.status === 'ready' || row.status === 'archived' ? row.status : 'draft';

  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    serviceId: row.service_id ? String(row.service_id) : null,
    title: String(row.title || 'Untitled Program'),
    subtitle: row.subtitle ? String(row.subtitle) : '',
    theme: row.theme ? String(row.theme) : '',
    scriptureVerse: row.scripture_verse ? String(row.scripture_verse) : '',
    date: String(row.date || ''),
    startTime: String(row.start_time || '09:00'),
    endTime: row.end_time ? String(row.end_time) : '',
    venue: row.venue ? String(row.venue) : '',
    officiatingMinister: row.officiating_minister ? String(row.officiating_minister) : '',
    templateId: VALID_TEMPLATES.has(tpl) ? tpl : 'royal_navy',
    format: VALID_FORMATS.has(fmt) ? fmt : 'a4_portrait',
    fontStyle: font,
    items: sanitizeItems(row.items),
    announcements: sanitizeAnnouncements(row.announcements),
    givingNote: row.giving_note ? String(row.giving_note) : '',
    footerBlessing: row.footer_blessing ? String(row.footer_blessing) : '',
    contactLine: row.contact_line ? String(row.contact_line) : '',
    displayOptions: sanitizeDisplayOptions(row.display_options),
    status,
    createdBy: row.created_by ? String(row.created_by) : undefined,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || row.created_at || new Date().toISOString()),
  };
}

export interface ProgramOutlineWriteInput {
  id?: string;
  serviceId?: string | null;
  title: string;
  subtitle?: string;
  theme?: string;
  scriptureVerse?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  venue?: string;
  officiatingMinister?: string;
  templateId?: ProgramOutlineTemplateId;
  format?: ProgramOutlineFormat;
  fontStyle?: ProgramOutlineFontStyle;
  items?: ProgramOutlineItem[];
  announcements?: ProgramOutlineAnnouncement[];
  givingNote?: string;
  footerBlessing?: string;
  contactLine?: string;
  displayOptions?: Partial<ProgramOutlineDisplayOptions>;
  status?: 'draft' | 'ready' | 'archived';
  createdBy?: string;
}

class ProgramOutlinesStore {
  private readonly fallbackByOrg = new Map<string, ProgramOutlineRecord[]>();
  private readonly isTestRuntime: boolean = Boolean(
    process.env.VITEST || process.env.NODE_ENV === 'test'
  );
  private readonly supabase: SupabaseClient | null = this.isTestRuntime
    ? null
    : buildServiceClient();

  private isMissingTableError(error: { code?: string; message?: string } | null): boolean {
    if (!error) return false;
    if (error.code === 'PGRST205' || error.code === '42P01') return true;
    return /Could not find the table .*program_outlines|relation "?(?:public\.)?program_outlines"? does not exist|schema cache/i.test(
      error.message || ''
    );
  }

  private createMissingTableError(): Error {
    const err: any = new Error(
      'Table public.program_outlines is not initialized in Supabase yet. Run supabase/migrations/20261220000000_program_outlines.sql in the Supabase SQL Editor.'
    );
    err.code = 'PROGRAM_OUTLINES_TABLE_MISSING';
    err.status = 503;
    return err;
  }

  public async listOutlines(
    organizationId: string
  ): Promise<{ outlines: ProgramOutlineRecord[]; migrationRequired: boolean }> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('program_outlines')
        .select('*')
        .eq('organization_id', organizationId)
        .order('updated_at', { ascending: false })
        .limit(100);

      if (error) {
        if (this.isMissingTableError(error)) {
          return { outlines: [], migrationRequired: true };
        }
        throw new Error(`Failed to load program outlines: ${error.message}`);
      }
      return {
        outlines: Array.isArray(data) ? data.map(mapRow) : [],
        migrationRequired: false,
      };
    }

    const list = [...(this.fallbackByOrg.get(organizationId) || [])];
    list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { outlines: list, migrationRequired: !this.isTestRuntime };
  }

  public async createOutline(
    organizationId: string,
    input: ProgramOutlineWriteInput
  ): Promise<ProgramOutlineRecord> {
    const nowIso = new Date().toISOString();
    const id = input.id && UUID_REGEX.test(input.id) ? input.id : randomUUID();
    const tpl: ProgramOutlineTemplateId =
      input.templateId && VALID_TEMPLATES.has(input.templateId) ? input.templateId : 'royal_navy';
    const fmt: ProgramOutlineFormat =
      input.format && VALID_FORMATS.has(input.format) ? input.format : 'a4_portrait';
    const fontStyle: ProgramOutlineFontStyle =
      input.fontStyle === 'modern_sans' ? 'modern_sans' : 'editorial_serif';

    const record: ProgramOutlineRecord = {
      id,
      organizationId,
      serviceId: input.serviceId || null,
      title: input.title.trim().slice(0, 180),
      subtitle: (input.subtitle || '').trim().slice(0, 160),
      theme: (input.theme || '').trim().slice(0, 200),
      scriptureVerse: (input.scriptureVerse || '').trim().slice(0, 200),
      date: (input.date || nowIso.slice(0, 10)).trim().slice(0, 32),
      startTime: (input.startTime || '09:00').trim().slice(0, 20),
      endTime: (input.endTime || '').trim().slice(0, 20),
      venue: (input.venue || '').trim().slice(0, 180),
      officiatingMinister: (input.officiatingMinister || '').trim().slice(0, 140),
      templateId: tpl,
      format: fmt,
      fontStyle,
      items: sanitizeItems(input.items),
      announcements: sanitizeAnnouncements(input.announcements),
      givingNote: (input.givingNote || '').trim().slice(0, 400),
      footerBlessing: (input.footerBlessing || '').trim().slice(0, 360),
      contactLine: (input.contactLine || '').trim().slice(0, 220),
      displayOptions: sanitizeDisplayOptions(input.displayOptions),
      status: input.status === 'ready' || input.status === 'archived' ? input.status : 'draft',
      createdBy: input.createdBy,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('program_outlines')
        .insert({
          id: record.id,
          organization_id: record.organizationId,
          service_id: record.serviceId || null,
          title: record.title,
          subtitle: record.subtitle || null,
          theme: record.theme || null,
          scripture_verse: record.scriptureVerse || null,
          date: record.date,
          start_time: record.startTime,
          end_time: record.endTime || null,
          venue: record.venue || null,
          officiating_minister: record.officiatingMinister || null,
          template_id: record.templateId,
          format: record.format,
          font_style: record.fontStyle,
          items: record.items,
          announcements: record.announcements,
          giving_note: record.givingNote || null,
          footer_blessing: record.footerBlessing || null,
          contact_line: record.contactLine || null,
          display_options: record.displayOptions,
          status: record.status,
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
        throw new Error(`Failed to create program outline: ${error.message}`);
      }
      return mapRow(data);
    }

    const existing = this.fallbackByOrg.get(organizationId) || [];
    this.fallbackByOrg.set(organizationId, [record, ...existing].slice(0, 100));
    return record;
  }

  public async updateOutline(
    organizationId: string,
    outlineId: string,
    patch: Partial<ProgramOutlineWriteInput>
  ): Promise<ProgramOutlineRecord | null> {
    const nowIso = new Date().toISOString();

    if (this.supabase) {
      const { data: existing, error: fetchErr } = await this.supabase
        .from('program_outlines')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('id', outlineId)
        .maybeSingle();

      if (fetchErr) {
        if (this.isMissingTableError(fetchErr)) {
          throw this.createMissingTableError();
        }
        throw new Error(`Failed to load program outline: ${fetchErr.message}`);
      }
      if (!existing) return null;

      const current = mapRow(existing);
      const next: ProgramOutlineRecord = {
        ...current,
        serviceId: patch.serviceId !== undefined ? patch.serviceId : current.serviceId,
        title: patch.title !== undefined ? patch.title.trim().slice(0, 180) : current.title,
        subtitle: patch.subtitle !== undefined ? patch.subtitle.trim().slice(0, 160) : current.subtitle,
        theme: patch.theme !== undefined ? patch.theme.trim().slice(0, 200) : current.theme,
        scriptureVerse:
          patch.scriptureVerse !== undefined
            ? patch.scriptureVerse.trim().slice(0, 200)
            : current.scriptureVerse,
        date: patch.date !== undefined ? patch.date.trim().slice(0, 32) : current.date,
        startTime:
          patch.startTime !== undefined ? patch.startTime.trim().slice(0, 20) : current.startTime,
        endTime: patch.endTime !== undefined ? patch.endTime.trim().slice(0, 20) : current.endTime,
        venue: patch.venue !== undefined ? patch.venue.trim().slice(0, 180) : current.venue,
        officiatingMinister:
          patch.officiatingMinister !== undefined
            ? patch.officiatingMinister.trim().slice(0, 140)
            : current.officiatingMinister,
        templateId:
          patch.templateId && VALID_TEMPLATES.has(patch.templateId)
            ? patch.templateId
            : current.templateId,
        format:
          patch.format && VALID_FORMATS.has(patch.format) ? patch.format : current.format,
        fontStyle:
          patch.fontStyle === 'modern_sans' || patch.fontStyle === 'editorial_serif'
            ? patch.fontStyle
            : current.fontStyle,
        items: patch.items !== undefined ? sanitizeItems(patch.items) : current.items,
        announcements:
          patch.announcements !== undefined
            ? sanitizeAnnouncements(patch.announcements)
            : current.announcements,
        givingNote:
          patch.givingNote !== undefined ? patch.givingNote.trim().slice(0, 400) : current.givingNote,
        footerBlessing:
          patch.footerBlessing !== undefined
            ? patch.footerBlessing.trim().slice(0, 360)
            : current.footerBlessing,
        contactLine:
          patch.contactLine !== undefined
            ? patch.contactLine.trim().slice(0, 220)
            : current.contactLine,
        displayOptions: patch.displayOptions
          ? sanitizeDisplayOptions({ ...current.displayOptions, ...patch.displayOptions })
          : current.displayOptions,
        status:
          patch.status === 'ready' || patch.status === 'archived' || patch.status === 'draft'
            ? patch.status
            : current.status,
        updatedAt: nowIso,
      };

      const { data: updated, error: updErr } = await this.supabase
        .from('program_outlines')
        .update({
          service_id: next.serviceId || null,
          title: next.title,
          subtitle: next.subtitle || null,
          theme: next.theme || null,
          scripture_verse: next.scriptureVerse || null,
          date: next.date,
          start_time: next.startTime,
          end_time: next.endTime || null,
          venue: next.venue || null,
          officiating_minister: next.officiatingMinister || null,
          template_id: next.templateId,
          format: next.format,
          font_style: next.fontStyle,
          items: next.items,
          announcements: next.announcements,
          giving_note: next.givingNote || null,
          footer_blessing: next.footerBlessing || null,
          contact_line: next.contactLine || null,
          display_options: next.displayOptions,
          status: next.status,
          updated_at: next.updatedAt,
        })
        .eq('organization_id', organizationId)
        .eq('id', outlineId)
        .select('*')
        .single();

      if (updErr || !updated) {
        throw new Error(`Failed to update program outline: ${updErr?.message || 'unknown error'}`);
      }
      return mapRow(updated);
    }

    const list = this.fallbackByOrg.get(organizationId) || [];
    const idx = list.findIndex((o) => o.id === outlineId);
    if (idx === -1) return null;
    const current = list[idx];
    const updated: ProgramOutlineRecord = {
      ...current,
      serviceId: patch.serviceId !== undefined ? patch.serviceId : current.serviceId,
      title: patch.title !== undefined ? patch.title.trim().slice(0, 180) : current.title,
      subtitle: patch.subtitle !== undefined ? patch.subtitle.trim().slice(0, 160) : current.subtitle,
      theme: patch.theme !== undefined ? patch.theme.trim().slice(0, 200) : current.theme,
      scriptureVerse:
        patch.scriptureVerse !== undefined
          ? patch.scriptureVerse.trim().slice(0, 200)
          : current.scriptureVerse,
      date: patch.date !== undefined ? patch.date.trim().slice(0, 32) : current.date,
      startTime:
        patch.startTime !== undefined ? patch.startTime.trim().slice(0, 20) : current.startTime,
      endTime: patch.endTime !== undefined ? patch.endTime.trim().slice(0, 20) : current.endTime,
      venue: patch.venue !== undefined ? patch.venue.trim().slice(0, 180) : current.venue,
      officiatingMinister:
        patch.officiatingMinister !== undefined
          ? patch.officiatingMinister.trim().slice(0, 140)
          : current.officiatingMinister,
      templateId:
        patch.templateId && VALID_TEMPLATES.has(patch.templateId)
          ? patch.templateId
          : current.templateId,
      format: patch.format && VALID_FORMATS.has(patch.format) ? patch.format : current.format,
      fontStyle:
        patch.fontStyle === 'modern_sans' || patch.fontStyle === 'editorial_serif'
          ? patch.fontStyle
          : current.fontStyle,
      items: patch.items !== undefined ? sanitizeItems(patch.items) : current.items,
      announcements:
        patch.announcements !== undefined
          ? sanitizeAnnouncements(patch.announcements)
          : current.announcements,
      givingNote:
        patch.givingNote !== undefined ? patch.givingNote.trim().slice(0, 400) : current.givingNote,
      footerBlessing:
        patch.footerBlessing !== undefined
          ? patch.footerBlessing.trim().slice(0, 360)
          : current.footerBlessing,
      contactLine:
        patch.contactLine !== undefined
          ? patch.contactLine.trim().slice(0, 220)
          : current.contactLine,
      displayOptions: patch.displayOptions
        ? sanitizeDisplayOptions({ ...current.displayOptions, ...patch.displayOptions })
        : current.displayOptions,
      status:
        patch.status === 'ready' || patch.status === 'archived' || patch.status === 'draft'
          ? patch.status
          : current.status,
      updatedAt: nowIso,
    };
    const nextList = [...list];
    nextList[idx] = updated;
    this.fallbackByOrg.set(organizationId, nextList);
    return updated;
  }

  public async deleteOutline(organizationId: string, outlineId: string): Promise<boolean> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('program_outlines')
        .delete()
        .eq('organization_id', organizationId)
        .eq('id', outlineId)
        .select('id');

      if (error) {
        if (this.isMissingTableError(error)) {
          throw this.createMissingTableError();
        }
        throw new Error(`Failed to delete program outline: ${error.message}`);
      }
      return Array.isArray(data) && data.length > 0;
    }

    const list = this.fallbackByOrg.get(organizationId) || [];
    const nextList = list.filter((o) => o.id !== outlineId);
    if (nextList.length === list.length) return false;
    this.fallbackByOrg.set(organizationId, nextList);
    return true;
  }

  public resetForTests(): void {
    this.fallbackByOrg.clear();
  }
}

export const programOutlinesStore = new ProgramOutlinesStore();
