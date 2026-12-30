// src/server/prayerRouter.ts
// Express Router for Ekklesphere Prayer Booth & Prayer Closet (/api/prayer/*)
// Strict privacy invariants:
// - `private` items are only ever returned to their authenticated author.
// - `pastors_only` and `church_wall` items strip name/email/phone/authorId
//   unless the member explicitly opted in (`shareIdentity: true`).

import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireRoles, requireUser } from '../../lib/auth.ts';
import { enforceOrganizationScope } from '../middleware/organizationMiddleware.ts';
import { requireActiveLicense } from './licenseMiddleware.ts';
import { getTodayIsoLocal } from '../shared/prayer.ts';
import { PrayerStoreError, prayerStore } from './prayerStore.ts';

const visibilityEnum = z.enum(['private', 'pastors_only', 'church_wall']);
const focusModeEnum = z.enum(['acts', 'quiet', 'scripture']);
const statusEnum = z.enum(['active', 'answered', 'archived']);
const pastoralStatusEnum = z.enum(['new', 'praying', 'follow_up', 'answered']);

const createPrayerSchema = z.object({
  title: z.string().trim().min(2, 'Please add a short title.').max(140),
  body: z.string().trim().min(3, 'Please write your prayer request.').max(2000),
  category: z.string().trim().min(2).max(60).default('Guidance'),
  visibility: visibilityEnum.default('private'),
  // Privacy mandate: defaults strictly to false unless explicitly approved by member.
  shareIdentity: z.boolean().optional().default(false),
  isUrgent: z.boolean().optional().default(false),
});

const updatePrayerSchema = z.object({
  title: z.string().trim().min(2).max(140).optional(),
  body: z.string().trim().min(3).max(2000).optional(),
  category: z.string().trim().min(2).max(60).optional(),
  visibility: visibilityEnum.optional(),
  shareIdentity: z.boolean().optional(),
  isUrgent: z.boolean().optional(),
  status: statusEnum.optional(),
});

const answerPrayerSchema = z.object({
  testimonyText: z.string().trim().max(2000).nullable().optional(),
  shareTestimony: z.boolean().optional().default(false),
  // Separate explicit opt-in consent for showing name on testimony (defaults to false).
  shareTestimonyIdentity: z.boolean().optional().default(false),
});

const preferencesSchema = z.object({
  reminderEnabled: z.boolean().optional(),
  reminderTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM format.').optional(),
  defaultTimerMinutes: z.number().int().min(1).max(120).optional(),
  preferredFocusMode: focusModeEnum.optional(),
});

const sessionSchema = z.object({
  durationMinutes: z.number().int().min(1).max(240),
  mode: focusModeEnum.default('acts'),
  prayerId: z.string().trim().max(120).nullable().optional(),
});

const pastoralUpdateSchema = z.object({
  pastoralStatus: pastoralStatusEnum.optional(),
  pastoralNote: z.string().trim().max(1000).nullable().optional(),
});

const devotionalUpsertSchema = z.object({
  devotionalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format.'),
  title: z.string().trim().min(2).max(140),
  scriptureRef: z.string().trim().min(2).max(100),
  scriptureText: z.string().trim().min(3).max(1000),
  reflection: z.string().trim().min(3).max(2000),
  prayerPrompt: z.string().trim().min(3).max(1000),
});

function handleError(res: Response, err: unknown): Response {
  if (err instanceof PrayerStoreError) {
    return res.status(err.status).json({
      error: err.code.toLowerCase(),
      message: err.message,
    });
  }
  const message = err instanceof Error ? err.message : 'Prayer Closet request failed.';
  return res.status(500).json({ error: 'prayer_error', message });
}

export function createPrayerRouter(): Router {
  const router = Router();
  const memberAuth = [requireUser, enforceOrganizationScope, requireActiveLicense];
  const pastoralAuth = [
    requireUser,
    enforceOrganizationScope,
    requireActiveLicense,
    requireRoles('pastor', 'admin', 'super_admin', 'creator'),
  ];

  // Overview (today's devotional, streak, counts, reminder prefs)
  router.get('/overview', ...memberAuth, async (req: Request, res: Response) => {
    try {
      const overview = await prayerStore.getOverview(req.organizationId!, req.user!.id);
      return res.status(200).json(overview);
    } catch (err) {
      return handleError(res, err);
    }
  });

  // Daily Devotional
  router.get('/devotionals', ...memberAuth, async (req: Request, res: Response) => {
    try {
      const dateParam =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : getTodayIsoLocal();
      const devotional = await prayerStore.getDevotional(req.organizationId!, req.user!.id, dateParam);
      return res.status(200).json({ devotional });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/devotionals/:date/read', ...memberAuth, async (req: Request, res: Response) => {
    try {
      const dateParam = String(req.params.date || getTodayIsoLocal());
      const result = await prayerStore.markDevotionalRead(req.organizationId!, req.user!.id, dateParam);
      return res.status(200).json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  // Reminder & Focus preferences
  router.patch('/preferences', ...memberAuth, async (req: Request, res: Response) => {
    const parsed = preferencesSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid preferences.',
      });
    }
    try {
      const preferences = await prayerStore.updatePreferences(
        req.organizationId!,
        req.user!.id,
        parsed.data
      );
      return res.status(200).json({ preferences });
    } catch (err) {
      return handleError(res, err);
    }
  });

  // Guided Focus Timer sessions
  router.post('/sessions', ...memberAuth, async (req: Request, res: Response) => {
    const parsed = sessionSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid prayer session.',
      });
    }
    try {
      const result = await prayerStore.logSession(req.organizationId!, req.user!.id, parsed.data);
      return res.status(201).json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  // My Prayer Closet items (author-only)
  router.get('/items/mine', ...memberAuth, async (req: Request, res: Response) => {
    try {
      const items = await prayerStore.listMyItems(req.organizationId!, req.user!.id);
      return res.status(200).json({ items });
    } catch (err) {
      return handleError(res, err);
    }
  });

  // Shared Church Prayer Wall (strictly anonymous unless shareIdentity === true)
  router.get('/wall', ...memberAuth, async (req: Request, res: Response) => {
    try {
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      const tab = req.query.tab === 'testimonies' ? 'testimonies' : 'prayers';
      const items = await prayerStore.listWallItems(req.organizationId!, req.user!.id, {
        category,
        tab,
      });
      return res.status(200).json({ items });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/items', ...memberAuth, async (req: Request, res: Response) => {
    const parsed = createPrayerSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid prayer entry.',
      });
    }
    try {
      const item = await prayerStore.createItem(
        req.organizationId!,
        {
          id: req.user!.id,
          name: String(req.user?.name || req.user?.email || 'Church Member').trim(),
          email: req.user?.email || null,
          phone: null,
        },
        parsed.data
      );
      return res.status(201).json({ item });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.patch('/items/:id', ...memberAuth, async (req: Request, res: Response) => {
    const parsed = updatePrayerSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid update.',
      });
    }
    try {
      const item = await prayerStore.updateMyItem(
        req.organizationId!,
        req.user!.id,
        String(req.params.id || ''),
        parsed.data
      );
      return res.status(200).json({ item });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/items/:id/answer', ...memberAuth, async (req: Request, res: Response) => {
    const parsed = answerPrayerSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid testimony payload.',
      });
    }
    try {
      const item = await prayerStore.markItemAnswered(
        req.organizationId!,
        req.user!.id,
        String(req.params.id || ''),
        parsed.data
      );
      return res.status(200).json({ item });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.delete('/items/:id', ...memberAuth, async (req: Request, res: Response) => {
    try {
      await prayerStore.deleteMyItem(req.organizationId!, req.user!.id, String(req.params.id || ''));
      return res.status(200).json({ ok: true });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/items/:id/pray', ...memberAuth, async (req: Request, res: Response) => {
    try {
      const result = await prayerStore.toggleSupport(
        req.organizationId!,
        req.user!.id,
        String(req.params.id || '')
      );
      return res.status(200).json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  // =========================================================================
  // PASTORAL CARE QUEUE (Pastors/Admins only; private items excluded;
  // names & contacts strictly stripped unless member opted in)
  // =========================================================================
  router.get('/pastoral/requests', ...pastoralAuth, async (req: Request, res: Response) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const requests = await prayerStore.listPastoralRequests(req.organizationId!, status);
      return res.status(200).json({ requests });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.patch('/pastoral/requests/:id', ...pastoralAuth, async (req: Request, res: Response) => {
    const parsed = pastoralUpdateSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid pastoral update.',
      });
    }
    try {
      const request = await prayerStore.updatePastoralRequest(
        req.organizationId!,
        String(req.params.id || ''),
        parsed.data
      );
      return res.status(200).json({ request });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.get('/pastoral/devotionals', ...pastoralAuth, async (req: Request, res: Response) => {
    try {
      const devotionals = await prayerStore.listChurchDevotionals(req.organizationId!);
      return res.status(200).json({ devotionals });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/pastoral/devotionals', ...pastoralAuth, async (req: Request, res: Response) => {
    const parsed = devotionalUpsertSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid devotional details.',
      });
    }
    try {
      const devotional = await prayerStore.upsertChurchDevotional(
        req.organizationId!,
        parsed.data,
        {
          id: req.user!.id,
          name: String(req.user?.name || req.user?.email || 'Pastor').trim(),
        }
      );
      return res.status(200).json({ devotional });
    } catch (err) {
      return handleError(res, err);
    }
  });

  return router;
}
