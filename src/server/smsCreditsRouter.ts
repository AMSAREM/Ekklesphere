// src/server/smsCreditsRouter.ts
// Express Router for SMS Bundle Reselling:
// - User wallet, server-defined bundles, order reservation & Paystack verification,
//   HMAC-SHA512 webhook handler, and per-user rate-limited single Ghana SMS send.
// - Admin pool top-up, settings, bundle CRUD, manual allocation & unused-only reversal,
//   order recheck, unknown-message resolution, and immutable ledger view.

import { Router, type Request, type Response, type NextFunction } from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { requireRoles, requireUser, type ChurchRole } from '../../lib/auth.ts';
import { enforceOrganizationScope } from '../middleware/organizationMiddleware.ts';
import {
  calculateSmsSegments,
  normalizeGhanaMobileNumber,
} from '../shared/smsCredits.ts';
import {
  initializePaystackTransaction,
  verifyPaystackTransaction,
  verifyPaystackWebhookSignature,
} from './paystackService.ts';
import {
  normalizeArkeselSenderId,
  resolveServerArkeselSandbox,
  sendResoldArkeselSms,
} from './smsCreditsService.ts';
import { SmsCreditsError, smsCreditsStore } from './smsCreditsStore.ts';
import { platformStore } from './platformStore.ts';

type FetchHook = typeof fetch | undefined;

let overrideArkeselFetch: FetchHook;
let overridePaystackFetch: FetchHook;

/** Allows automated tests to inject mocked Arkesel and Paystack fetch implementations. */
export function setSmsCreditsTestFetchers(hooks: {
  arkeselFetch?: typeof fetch;
  paystackFetch?: typeof fetch;
}): void {
  overrideArkeselFetch = hooks.arkeselFetch;
  overridePaystackFetch = hooks.paystackFetch;
}

export function resetSmsCreditsTestFetchers(): void {
  overrideArkeselFetch = undefined;
  overridePaystackFetch = undefined;
}

function requireAuthRoleLocal(...allowedRoles: ChurchRole[]) {
  const roleGuard = requireRoles(...allowedRoles);
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    await requireUser(req, res, async () => {
      roleGuard(req, res, async () => {
        await enforceOrganizationScope(req, res, next);
      });
    });
  };
}

function getOrgId(req: Request): string {
  return String(req.organizationId || req.user?.organization_id || req.user?.tenant_id || '')
    .trim()
    .toLowerCase();
}

function getUserId(req: Request): string {
  return String(req.user?.id || '').trim();
}

async function resolveTenantPaystackKeys(orgId: string): Promise<{
  publicKey: string;
  secretKey: string;
  source: string;
}> {
  try {
    const resolved = await platformStore.getResolvedPaystackKeys(orgId);
    if (resolved?.secretKey) return resolved;
  } catch {
    // Fallback to environment keys when tenant store/database is unavailable (preview/tests).
  }
  const envSecret = (process.env.PAYSTACK_SECRET_KEY || '').trim();
  const envPublic = (process.env.PAYSTACK_PUBLIC_KEY || '').trim();
  return {
    publicKey: envPublic,
    secretKey: envSecret,
    source: envSecret ? 'platform_env' : 'none',
  };
}

async function resolveTenantArkeselKey(orgId: string): Promise<{
  apiKey: string;
  source: string;
}> {
  try {
    const resolved = await platformStore.getResolvedArkeselApiKey(orgId);
    if (resolved?.apiKey) return resolved;
  } catch {
    // Fallback to environment key when tenant store/database is unavailable (preview/tests).
  }
  const envKey = (process.env.ARKESEL_API_KEY || '').trim();
  return {
    apiKey: envKey,
    source: envKey ? 'platform_env' : 'none',
  };
}

function handleError(res: Response, err: unknown): Response {
  if (err instanceof SmsCreditsError) {
    return res.status(err.status).json({
      error: err.code.toLowerCase(),
      message: err.message,
    });
  }
  const msg = err instanceof Error ? err.message : 'SMS credits operation failed.';
  return res.status(500).json({
    error: 'sms_credits_error',
    message: msg,
  });
}

function isAllowedCallbackUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

const estimateSchema = z.object({
  message: z.string().max(2000),
});

const createOrderSchema = z
  .object({
    bundleId: z.string().trim().min(1, 'Bundle ID is required').max(120),
    idempotencyKey: z.string().trim().min(8, 'Unique request key is required').max(140),
    callbackUrl: z.string().trim().max(500).optional(),
  })
  .strict();

const sendSmsSchema = z
  .object({
    recipient: z.string().trim().min(7, 'A valid Ghana mobile number is required').max(32),
    message: z.string().trim().min(1, 'Message text is required').max(1600),
    requestKey: z.string().trim().min(8, 'Unique request key is required').max(140),
    senderId: z.string().trim().min(1).max(11).optional(),
  })
  .strict();

const topupPoolSchema = z.object({
  credits: z.number().int().positive('Credits must be a positive whole number').max(10_000_000),
  reason: z.string().trim().min(3, 'Reason is required').max(280),
  reference: z.string().trim().max(140).optional(),
  requestKey: z.string().trim().min(8, 'Unique request key is required').max(140),
});

const updateSettingsSchema = z.object({
  lowPoolThreshold: z.number().int().min(0).max(10_000_000).optional(),
  dailyUserCap: z.number().int().positive().max(1_000_000).nullable().optional(),
  defaultSenderId: z.string().trim().min(1).max(11).nullable().optional(),
});

const upsertBundleSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Bundle code may only contain letters, numbers, - and _.'),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(260).nullable().optional(),
  credits: z.number().int().positive().max(1_000_000),
  priceMinor: z.number().int().positive().max(100_000_000),
  currency: z.string().trim().length(3).optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

const manualAllocationSchema = z.object({
  userId: z.string().trim().min(1, 'Target user ID is required').max(140),
  credits: z.number().int().positive('Credits must be a positive whole number').max(1_000_000),
  reason: z.string().trim().min(3, 'Allocation reason is required').max(280),
  requestKey: z.string().trim().min(8, 'Unique request key is required').max(140),
});

const reverseAllocationSchema = z.object({
  credits: z.number().int().positive('Reversal credits must be a positive whole number').max(1_000_000),
  reason: z.string().trim().min(3, 'Reversal reason is required').max(280),
  requestKey: z.string().trim().min(8, 'Unique request key is required').max(140),
});

const resolveUnknownSchema = z.object({
  outcome: z.enum(['delivered', 'failed_refund']),
  note: z.string().trim().min(3, 'Resolution note is required').max(400),
});

async function verifyAndSettleOrder(params: {
  orgId: string;
  reference: string;
  paystackFetch?: typeof fetch;
}): Promise<{
  status: 'paid' | 'failed' | 'pending' | 'mismatch';
  alreadyPaid?: boolean;
  alreadyFailed?: boolean;
  message: string;
  order: any;
  wallet?: any;
}> {
  const order = await smsCreditsStore.getOrderByReference(params.orgId, params.reference);
  if (!order) {
    throw new SmsCreditsError('ORDER_NOT_FOUND', 'Order not found.', 404);
  }
  if (order.status === 'paid') {
    return {
      status: 'paid',
      alreadyPaid: true,
      message: 'Order has already been paid and credited.',
      order,
    };
  }
  if (order.status === 'failed') {
    return {
      status: 'failed',
      alreadyFailed: true,
      message: 'Order was already marked failed and reservation returned to the pool.',
      order,
    };
  }

  const keys = await resolveTenantPaystackKeys(params.orgId);
  const verify = await verifyPaystackTransaction({
    secretKey: keys.secretKey,
    reference: order.reference,
    fetchImpl: params.paystackFetch || overridePaystackFetch,
  });

  if (!verify.ok) {
    // Provider unreachable or unclear response -> keep reservation intact!
    return {
      status: 'pending',
      message: verify.message || 'Payment status is still unclear; credits remain reserved.',
      order,
    };
  }

  if (verify.status === 'paid') {
    // Strict server-side checks: reference, exact amountMinor, and exact currency
    const refMatch = verify.reference === order.reference;
    const amountMatch =
      typeof verify.amountMinor === 'number' && verify.amountMinor === order.amountMinor;
    const currencyMatch =
      typeof verify.currency === 'string' &&
      verify.currency.trim().toUpperCase() === order.currency.toUpperCase();

    if (!refMatch || !amountMatch || !currencyMatch) {
      return {
        status: 'mismatch',
        message:
          'Verified payment reference, amount, or currency does not match this order. Credits remain reserved for review.',
        order,
      };
    }

    const settled = await smsCreditsStore.settleOrderPaid({
      orgId: params.orgId,
      reference: order.reference,
      amountMinor: verify.amountMinor!,
      currency: verify.currency!,
      channel: verify.channel,
      metadata: {
        gatewayResponse: verify.gatewayResponse,
        paidAt: verify.paidAt,
      },
    });
    return {
      status: 'paid',
      alreadyPaid: settled.alreadyPaid,
      message: settled.alreadyPaid
        ? 'Order was already credited.'
        : 'Payment verified and SMS credits added to your wallet.',
      order: settled.order,
      wallet: settled.wallet,
    };
  }

  if (verify.status === 'failed') {
    const failed = await smsCreditsStore.failOrderAndRelease({
      orgId: params.orgId,
      reference: order.reference,
      providerStatus: verify.gatewayResponse || 'failed',
      metadata: {
        gatewayResponse: verify.gatewayResponse,
      },
    });
    return {
      status: 'failed',
      alreadyFailed: failed.alreadyFailed,
      message: failed.alreadyPaid
        ? 'Order was already paid.'
        : 'Confirmed payment failure. Reserved credits have been returned to the pool.',
      order: failed.order,
    };
  }

  // Pending / abandoned-unclear / awaiting bank response -> keep reserved
  return {
    status: 'pending',
    message: verify.message || 'Payment is still pending confirmation; credits remain reserved.',
    order,
  };
}

export function createSmsCreditsRouter(options?: {
  arkeselFetch?: typeof fetch;
  paystackFetch?: typeof fetch;
}): Router {
  const router = Router();
  const isAdmin = requireAuthRoleLocal('admin', 'super_admin', 'creator');

  const maxPerMin = Math.max(
    1,
    Number.parseInt(process.env.SMS_SEND_RATE_LIMIT_PER_MIN || '20', 10) || 20
  );

  const perUserSendLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: maxPerMin,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
      const uid = getUserId(req);
      if (uid) return `sms-send:${getOrgId(req)}:${uid}`;
      return `sms-send-ip:${ipKeyGenerator(req.ip || 'unknown')}`;
    },
    skip: () =>
      (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') &&
      process.env.SMS_TEST_ENABLE_RATE_LIMIT !== 'true',
    message: {
      error: 'rate_limit_exceeded',
      message: `Too many SMS send requests. Limit is ${maxPerMin} per minute per user.`,
    },
  });

  // =========================================================================
  // PUBLIC-TO-PROVIDER PAYSTACK WEBHOOK (HMAC-SHA512 + server-side verify)
  // =========================================================================
  router.post('/webhooks/paystack/:organizationId?', async (req: Request, res: Response) => {
    try {
      const paramOrg = req.params.organizationId?.trim().toLowerCase();
      const bodyOrg =
        typeof req.body?.data?.metadata?.organizationId === 'string'
          ? req.body.data.metadata.organizationId.trim().toLowerCase()
          : '';
      const orgId = paramOrg || bodyOrg;
      if (!orgId) {
        return res.status(400).json({
          error: 'organization_required',
          message: 'Organization ID is required on webhook path or transaction metadata.',
        });
      }

      const keys = await resolveTenantPaystackKeys(orgId);
      const signature = req.headers['x-paystack-signature'];
      const sigHeader = Array.isArray(signature) ? signature[0] : signature;
      const rawBody: Buffer | string = (req as any).rawBody || JSON.stringify(req.body || {});

      if (
        !keys.secretKey ||
        !verifyPaystackWebhookSignature({
          secretKey: keys.secretKey,
          rawBody,
          signature: sigHeader,
        })
      ) {
        return res.status(401).json({
          error: 'invalid_webhook_signature',
          message: 'Invalid Paystack webhook signature.',
        });
      }

      const eventType = String(req.body?.event || '').toLowerCase();
      const reference = String(req.body?.data?.reference || '').trim();
      if (!reference) {
        return res.status(200).json({ received: true });
      }

      // Never trust webhook body alone for amount/currency/status — verify server-side with Paystack
      if (eventType === 'charge.success' || eventType === 'charge.failed') {
        const order = await smsCreditsStore.getOrderByReference(orgId, reference);
        if (order) {
          const result = await verifyAndSettleOrder({
            orgId,
            reference,
            paystackFetch: options?.paystackFetch,
          });
          return res.status(200).json({
            received: true,
            status: result.status,
            alreadyPaid: result.alreadyPaid,
            alreadyFailed: result.alreadyFailed,
          });
        }
      }

      return res.status(200).json({ received: true });
    } catch (err) {
      return handleError(res, err);
    }
  });

  // =========================================================================
  // AUTHENTICATED USER ROUTES (userId ALWAYS taken from req.user.id)
  // =========================================================================
  router.get('/me', requireUser, enforceOrganizationScope, async (req: Request, res: Response) => {
    try {
      const orgId = getOrgId(req);
      const userId = getUserId(req);
      const overview = await smsCreditsStore.getUserOverview(orgId, userId);
      return res.status(200).json(overview);
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.get(
    '/bundles',
    requireUser,
    enforceOrganizationScope,
    async (req: Request, res: Response) => {
      try {
        const orgId = getOrgId(req);
        const bundles = await smsCreditsStore.listBundles(orgId, false);
        return res.status(200).json({ bundles });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.post(
    '/estimate',
    requireUser,
    enforceOrganizationScope,
    (req: Request, res: Response) => {
      const parsed = estimateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid message payload.',
        });
      }
      return res.status(200).json(calculateSmsSegments(parsed.data.message));
    }
  );

  router.post(
    '/orders',
    requireUser,
    enforceOrganizationScope,
    async (req: Request, res: Response) => {
      try {
        const parsed = createOrderSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({
            error: 'validation_error',
            message:
              'Only bundleId and idempotencyKey (plus optional callbackUrl) are accepted. Never send price or credit amounts.',
            details: parsed.error.issues,
          });
        }

        const orgId = getOrgId(req);
        const userId = getUserId(req);
        const reference = `smsb_${Date.now()}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

        // Step 1: Atomically create pending/reserved order & reserve credits from pool
        const reserved = await smsCreditsStore.createOrderAndReserve({
          orgId,
          userId,
          bundleId: parsed.data.bundleId,
          reference,
          idempotencyKey: parsed.data.idempotencyKey,
        });

        if (reserved.duplicate) {
          return res.status(200).json({
            duplicate: true,
            order: reserved.order,
            authorizationUrl: reserved.order.authorizationUrl ?? null,
          });
        }

        // Step 2: Initialize Paystack transaction using server-authoritative amount & currency
        const keys = await resolveTenantPaystackKeys(orgId);
        const userEmail =
          (typeof req.user?.email === 'string' && req.user.email.trim()) ||
          `user-${userId.slice(0, 8)}@ekklesphere.local`;
        const callbackUrl = isAllowedCallbackUrl(parsed.data.callbackUrl);

        const init = await initializePaystackTransaction({
          secretKey: keys.secretKey,
          publicKey: keys.publicKey,
          email: userEmail,
          amountMinor: reserved.order.amountMinor,
          currency: reserved.order.currency,
          reference: reserved.order.reference,
          callbackUrl,
          metadata: {
            organizationId: orgId,
            userId,
            orderId: reserved.order.id,
            bundleCode: reserved.order.bundleCode,
            purpose: 'sms_bundle_purchase',
          },
          fetchImpl: options?.paystackFetch || overridePaystackFetch,
        });

        if (!init.ok || !init.authorizationUrl) {
          // If Paystack is definitively not configured, release reservation right away so pool isn't locked
          if (!init.configured) {
            await smsCreditsStore.failOrderAndRelease({
              orgId,
              reference: reserved.order.reference,
              providerStatus: 'paystack_not_configured',
            });
            return res.status(503).json({
              error: 'paystack_not_configured',
              message: init.message,
            });
          }

          // Unclear/network failure during init -> keep reservation so it can be rechecked or retried safely
          return res.status(502).json({
            error: init.error || 'paystack_init_failed',
            message: init.message,
            order: reserved.order,
          });
        }

        await smsCreditsStore.attachOrderAuthorizationUrl(
          orgId,
          reserved.order.id,
          init.authorizationUrl
        );

        return res.status(201).json({
          duplicate: false,
          order: { ...reserved.order, authorizationUrl: init.authorizationUrl },
          authorizationUrl: init.authorizationUrl,
          mode: init.mode,
        });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.post(
    '/orders/:reference/verify',
    requireUser,
    enforceOrganizationScope,
    async (req: Request, res: Response) => {
      try {
        const orgId = getOrgId(req);
        const userId = getUserId(req);
        const reference = String(req.params.reference || '').trim();
        if (!reference) {
          return res.status(400).json({ error: 'invalid_reference', message: 'Reference required.' });
        }

        const existing = await smsCreditsStore.getOrderByReference(orgId, reference);
        if (!existing) {
          return res.status(404).json({ error: 'order_not_found', message: 'Order not found.' });
        }

        const role = String(req.user?.role || '').toLowerCase();
        const isAdminRole = role === 'admin' || role === 'super_admin' || role === 'creator';
        if (existing.userId !== userId && !isAdminRole) {
          return res.status(403).json({
            error: 'forbidden',
            message: 'You can only verify your own SMS bundle orders.',
          });
        }

        const result = await verifyAndSettleOrder({
          orgId,
          reference,
          paystackFetch: options?.paystackFetch,
        });

        const httpStatus = result.status === 'mismatch' ? 400 : 200;
        return res.status(httpStatus).json(result);
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.post(
    '/send',
    requireUser,
    enforceOrganizationScope,
    perUserSendLimiter,
    async (req: Request, res: Response) => {
      try {
        const parsed = sendSmsSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({
            error: 'validation_error',
            message: parsed.error.issues[0]?.message || 'Invalid SMS send payload.',
            details: parsed.error.issues,
          });
        }

        const normalizedRecipient = normalizeGhanaMobileNumber(parsed.data.recipient);
        if (!normalizedRecipient) {
          return res.status(400).json({
            error: 'invalid_ghana_number',
            message: 'Please provide one valid Ghana mobile number (e.g., 0241234567 or 233241234567).',
          });
        }

        const estimate = calculateSmsSegments(parsed.data.message);
        if (estimate.segments <= 0) {
          return res.status(400).json({
            error: 'empty_message',
            message: 'Message text cannot be empty.',
          });
        }

        const orgId = getOrgId(req);
        const userId = getUserId(req);
        const pool = await smsCreditsStore.getPoolSummary(orgId);
        const senderId = normalizeArkeselSenderId(parsed.data.senderId || pool.defaultSenderId);
        const sandbox = resolveServerArkeselSandbox();

        // Step 1: Atomically record pending message, enforce daily cap & balance >= segments,
        // debit manual FIFO first then purchased, and write ledger entry.
        const prepared = await smsCreditsStore.prepareSendAndDebit({
          orgId,
          userId,
          recipient: normalizedRecipient,
          senderId,
          message: parsed.data.message,
          encoding: estimate.encoding,
          segments: estimate.segments,
          sandbox,
          idempotencyKey: parsed.data.requestKey,
        });

        // Duplicate request key -> return original message without charging or calling Arkesel again
        if (prepared.duplicate) {
          return res.status(200).json({
            duplicate: true,
            message: prepared.message,
            wallet: prepared.wallet,
          });
        }

        // Step 2: Call Arkesel API v2 strictly from backend
        const resolvedKey = await resolveTenantArkeselKey(orgId);
        const arkeselResult = await sendResoldArkeselSms({
          recipient: normalizedRecipient,
          message: parsed.data.message,
          senderId,
          apiKey: resolvedKey.apiKey,
          sandbox,
          fetchImpl: options?.arkeselFetch || overrideArkeselFetch,
        });

        // Step 3: Persist outcome — refund once ONLY on definite rejection; never on unknown
        const finalized = await smsCreditsStore.finalizeSendResult({
          orgId,
          messageId: prepared.message.id,
          outcome: arkeselResult.outcome,
          arkeselMessageId: arkeselResult.arkeselMessageId,
          errorCode: arkeselResult.errorCode,
          errorMessage: arkeselResult.errorMessage,
          providerResponse: arkeselResult.providerResponse,
        });

        const httpStatus =
          arkeselResult.outcome === 'sent'
            ? 200
            : arkeselResult.outcome === 'unknown'
            ? 202
            : arkeselResult.httpStatus === 429
            ? 429
            : 502;

        return res.status(httpStatus).json({
          duplicate: false,
          outcome: arkeselResult.outcome,
          message: finalized.message,
          wallet: finalized.wallet || (await smsCreditsStore.getUserWallet(orgId, userId)),
        });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  // =========================================================================
  // ADMIN-ONLY ROUTES (pool, bundles, manual allocations, unknown resolution)
  // =========================================================================
  router.get('/admin/overview', isAdmin, async (req: Request, res: Response) => {
    try {
      const orgId = getOrgId(req);
      const overview = await smsCreditsStore.getAdminOverview(orgId);
      return res.status(200).json(overview);
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/admin/pool/topup', isAdmin, async (req: Request, res: Response) => {
    try {
      const parsed = topupPoolSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid pool top-up payload.',
        });
      }
      const orgId = getOrgId(req);
      const adminId = getUserId(req);
      const result = await smsCreditsStore.topupPool({
        orgId,
        adminId,
        credits: parsed.data.credits,
        reason: parsed.data.reason,
        reference: parsed.data.reference,
        idempotencyKey: parsed.data.requestKey,
      });
      return res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.patch('/admin/settings', isAdmin, async (req: Request, res: Response) => {
    try {
      const parsed = updateSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid SMS credit settings.',
        });
      }
      const orgId = getOrgId(req);
      const pool = await smsCreditsStore.updatePoolSettings(orgId, parsed.data);
      return res.status(200).json({ pool });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/admin/bundles', isAdmin, async (req: Request, res: Response) => {
    try {
      const parsed = upsertBundleSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid bundle configuration.',
        });
      }
      const orgId = getOrgId(req);
      const bundle = await smsCreditsStore.upsertBundle(orgId, parsed.data);
      return res.status(200).json({ bundle });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/admin/allocations', isAdmin, async (req: Request, res: Response) => {
    try {
      const parsed = manualAllocationSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid manual allocation payload.',
        });
      }
      const orgId = getOrgId(req);
      const adminId = getUserId(req);
      const result = await smsCreditsStore.allocateManualCredits({
        orgId,
        adminId,
        adminEmail: req.user?.email,
        userId: parsed.data.userId,
        credits: parsed.data.credits,
        reason: parsed.data.reason,
        idempotencyKey: parsed.data.requestKey,
      });
      return res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/admin/allocations/:id/reverse', isAdmin, async (req: Request, res: Response) => {
    try {
      const parsed = reverseAllocationSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid reversal payload.',
        });
      }
      const orgId = getOrgId(req);
      const adminId = getUserId(req);
      const allocationId = String(req.params.id || '').trim();
      const result = await smsCreditsStore.reverseManualAllocation({
        orgId,
        adminId,
        allocationId,
        credits: parsed.data.credits,
        reason: parsed.data.reason,
        idempotencyKey: parsed.data.requestKey,
      });
      return res.status(result.duplicate ? 200 : 200).json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/admin/orders/:reference/recheck', isAdmin, async (req: Request, res: Response) => {
    try {
      const orgId = getOrgId(req);
      const reference = String(req.params.reference || '').trim();
      const result = await verifyAndSettleOrder({
        orgId,
        reference,
        paystackFetch: options?.paystackFetch,
      });
      return res.status(result.status === 'mismatch' ? 400 : 200).json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/admin/messages/:id/resolve', isAdmin, async (req: Request, res: Response) => {
    try {
      const parsed = resolveUnknownSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid resolution payload.',
        });
      }
      const orgId = getOrgId(req);
      const adminId = getUserId(req);
      const messageId = String(req.params.id || '').trim();
      const result = await smsCreditsStore.resolveUnknownMessage({
        orgId,
        adminId,
        messageId,
        outcome: parsed.data.outcome,
        note: parsed.data.note,
      });
      return res.status(200).json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  return router;
}
