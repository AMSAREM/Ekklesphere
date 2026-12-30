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
import { isCreatorClaim, requireCreator, requireUser } from '../../lib/auth.ts';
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
import {
  checkArkeselSenderIdStatus,
  fetchArkeselBalanceDetails,
  registerArkeselSenderId,
} from './communicationsService.ts';

type FetchHook = typeof fetch | undefined;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

/** Strict Creator-only guard — church admins and members are rejected with 403. */
function requireCreatorAuth(req: Request, res: Response, next: NextFunction): void {
  requireUser(req, res, () => {
    requireCreator(req, res, next);
  });
}

function getOrgId(req: Request): string {
  return String(req.organizationId || req.user?.organization_id || req.user?.tenant_id || '')
    .trim()
    .toLowerCase();
}

function getUserId(req: Request): string {
  return String(req.user?.id || '').trim();
}

/**
 * Resolves the target church organisation for a Creator-only endpoint.
 * Accepts query/body `organizationId` (validated UUID), falling back to the creator's org if present.
 */
function resolveCreatorTargetOrgId(req: Request, bodyOrgId?: string): string | null {
  const queryOrg =
    typeof req.query?.organizationId === 'string'
      ? req.query.organizationId.trim().toLowerCase()
      : '';
  const candidate = (bodyOrgId || queryOrg || getOrgId(req)).trim().toLowerCase();
  if (!candidate) return null;
  if (!UUID_REGEX.test(candidate)) {
    throw new SmsCreditsError(
      'INVALID_ORGANIZATION_ID',
      'Target organizationId must be a valid UUID.',
      400
    );
  }
  return candidate;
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

async function resolvePlatformResellerArkeselKey(): Promise<{
  apiKey: string;
  source: 'platform_saved' | 'platform_env' | 'none';
}> {
  try {
    // Deliberately omit fallbackOrgId so a church's private Arkesel key is never mistaken for the Creator's reseller account.
    const resolved = await platformStore.getResolvedPlatformArkeselConfig();
    if (resolved?.apiKey && (resolved.source === 'platform_saved' || resolved.source === 'platform_env')) {
      return { apiKey: resolved.apiKey, source: resolved.source };
    }
  } catch {
    // Fallback to environment key when platform store/database is unavailable (preview/tests).
  }
  const envKey = (process.env.ARKESEL_API_KEY || '').trim();
  return {
    apiKey: envKey,
    source: envKey ? 'platform_env' : 'none',
  };
}

async function resolveTenantArkeselKey(orgId: string): Promise<{
  apiKey: string;
  source: string;
}> {
  // Prefer the Creator's reseller Arkesel account (platform_saved -> platform_env) for resold SMS credits.
  const reseller = await resolvePlatformResellerArkeselKey();
  if (reseller.apiKey) {
    return reseller;
  }
  try {
    const resolved = await platformStore.getResolvedArkeselApiKey(orgId);
    if (resolved?.apiKey) return resolved;
  } catch {
    // Fallback to none when tenant store/database is unavailable (preview/tests).
  }
  return {
    apiKey: '',
    source: 'none',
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
  organizationId: z.string().trim().uuid().optional(),
  credits: z.number().int().positive('Credits must be a positive whole number').max(10_000_000),
  reason: z.string().trim().min(3, 'Reason is required').max(280),
  reference: z.string().trim().max(140).optional(),
  requestKey: z.string().trim().min(8, 'Unique request key is required').max(140),
});

const updateSettingsSchema = z.object({
  organizationId: z.string().trim().uuid().optional(),
  lowPoolThreshold: z.number().int().min(0).max(10_000_000).optional(),
  dailyUserCap: z.number().int().positive().max(1_000_000).nullable().optional(),
  defaultSenderId: z.string().trim().min(1).max(11).nullable().optional(),
});

const churchSenderIdSchema = z.object({
  defaultSenderId: z
    .string()
    .trim()
    .max(11, 'Sender ID must be 11 characters or fewer.')
    .nullable()
    .optional(),
});

const upsertBundleSchema = z.object({
  organizationId: z.string().trim().uuid().optional(),
  applyToAll: z.boolean().optional(),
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

const updateBundleSchema = z.object({
  organizationId: z.string().trim().uuid().optional(),
  applyToAll: z.boolean().optional(),
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(260).nullable().optional(),
  credits: z.number().int().positive().max(1_000_000).optional(),
  priceMinor: z.number().int().positive().max(100_000_000).optional(),
  currency: z.string().trim().length(3).optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

const manualAllocationSchema = z.object({
  organizationId: z.string().trim().uuid().optional(),
  userId: z.string().trim().min(1, 'Target user ID is required').max(140),
  credits: z.number().int().positive('Credits must be a positive whole number').max(1_000_000),
  reason: z.string().trim().min(3, 'Allocation reason is required').max(280),
  requestKey: z.string().trim().min(8, 'Unique request key is required').max(140),
});

const reverseAllocationSchema = z.object({
  organizationId: z.string().trim().uuid().optional(),
  credits: z.number().int().positive('Reversal credits must be a positive whole number').max(1_000_000),
  reason: z.string().trim().min(3, 'Reversal reason is required').max(280),
  requestKey: z.string().trim().min(8, 'Unique request key is required').max(140),
});

const recheckOrderSchema = z.object({
  organizationId: z.string().trim().uuid().optional(),
});

const resolveUnknownSchema = z.object({
  organizationId: z.string().trim().uuid().optional(),
  outcome: z.enum(['delivered', 'failed_refund']),
  note: z.string().trim().min(3, 'Resolution note is required').max(400),
});

const momoPoolOrderSchema = z.object({
  bundleId: z.string().trim().min(1, 'Select an SMS bundle.').max(120),
  momoSenderPhone: z.string().trim().max(32).optional(),
  momoReference: z.string().trim().min(4, 'Enter the Mobile Money transaction ID or reference.').max(120),
  note: z.string().trim().max(280).optional(),
  idempotencyKey: z.string().trim().min(8, 'Unique request key is required').max(140),
});

const momoSettingsSchema = z.object({
  momoNumber: z.string().trim().min(7, 'Enter a valid Mobile Money number.').max(32).optional(),
  momoNetwork: z.string().trim().min(2).max(60).optional(),
  momoAccountName: z.string().trim().min(2).max(120).optional(),
  instructions: z.string().trim().max(400).optional(),
});

const momoReviewSchema = z.object({
  note: z.string().trim().max(300).optional(),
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

  // Pending / unclear -> keep reserved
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
  // AUTHENTICATED CHURCH ADMINISTRATIVE ROUTES (Shared Church SMS Pool)
  // Credits belong to the church's shared pool for administrative roles —
  // not assigned to individual users. Regular members receive 403 Forbidden.
  // =========================================================================
  const canUseChurchSmsPool = (req: Request): boolean => {
    if (isCreatorClaim(req.user)) return true;
    const role = String(req.user?.role || '').toLowerCase();
    return (
      role === 'admin' ||
      role === 'pastor' ||
      role === 'finance' ||
      role === 'super_admin' ||
      role === 'creator'
    );
  };

  const requireChurchSmsAdmin = (req: Request, res: Response, next: NextFunction) => {
    if (!canUseChurchSmsPool(req)) {
      return res.status(403).json({
        error: 'forbidden',
        message:
          'SMS credits are managed as a shared church pool for administrative roles (Admin, Pastor, Finance).',
      });
    }
    return next();
  };

  router.get(
    '/me',
    requireUser,
    enforceOrganizationScope,
    requireChurchSmsAdmin,
    async (req: Request, res: Response) => {
      try {
        const orgId = getOrgId(req);
        const userId = getUserId(req);
        const [overview, settingsRes] = await Promise.all([
          smsCreditsStore.getUserOverview(orgId, userId, { orgWide: true }),
          platformStore.getSystemSettings(orgId).catch(() => null),
        ]);
        const customSettingsSender =
          settingsRes?.settings?.smsSenderId &&
          settingsRes.settings.smsSenderId.trim().toUpperCase() !== 'EKKLESPHERE'
            ? settingsRes.settings.smsSenderId.trim().toUpperCase().slice(0, 11)
            : null;
        if (overview.pool && !overview.pool.defaultSenderId && customSettingsSender) {
          overview.pool = { ...overview.pool, defaultSenderId: customSettingsSender };
        }
        return res.status(200).json(overview);
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.get(
    '/pool',
    requireUser,
    enforceOrganizationScope,
    requireChurchSmsAdmin,
    async (req: Request, res: Response) => {
      try {
        const orgId = getOrgId(req);
        const [pool, settingsRes] = await Promise.all([
          smsCreditsStore.getPoolSummary(orgId),
          platformStore.getSystemSettings(orgId).catch(() => null),
        ]);
        const customSettingsSender =
          settingsRes?.settings?.smsSenderId &&
          settingsRes.settings.smsSenderId.trim().toUpperCase() !== 'EKKLESPHERE'
            ? settingsRes.settings.smsSenderId.trim().toUpperCase().slice(0, 11)
            : null;
        const effectivePool =
          !pool.defaultSenderId && customSettingsSender
            ? { ...pool, defaultSenderId: customSettingsSender }
            : pool;
        return res.status(200).json({ pool: effectivePool });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.patch(
    '/pool/sender-id',
    requireUser,
    enforceOrganizationScope,
    requireChurchSmsAdmin,
    async (req: Request, res: Response) => {
      try {
        const parsed = churchSenderIdSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({
            error: 'validation_error',
            message: parsed.error.issues[0]?.message || 'Enter a valid SMS Sender ID (max 11 characters).',
          });
        }
        const rawValue = typeof parsed.data.defaultSenderId === 'string' ? parsed.data.defaultSenderId.trim() : '';
        let normalized: string | null = null;
        if (rawValue) {
          const cleaned = rawValue.replace(/[^A-Za-z0-9 ]/g, '').trim().toUpperCase().slice(0, 11);
          if (!cleaned) {
            return res.status(400).json({
              error: 'validation_error',
              message: 'Sender ID must contain only letters, numbers, or spaces (max 11 characters).',
            });
          }
          normalized = cleaned;
        }
        const orgId = getOrgId(req);
        const pool = await smsCreditsStore.updatePoolSettings(orgId, {
          defaultSenderId: normalized,
        });
        // Keep System Settings smsSenderId in sync with the pool default Sender ID
        await platformStore
          .saveSystemSettings(
            orgId,
            { smsSenderId: normalized || 'EKKLESPHERE' },
            {
              id: getUserId(req),
              email: req.user?.email,
              role: req.user?.role,
              name: req.user?.name,
              ipAddress: req.ip,
            }
          )
          .catch(() => {});

        // Best-effort Arkesel v3 status check & auto-registration for custom church Sender IDs
        let registration: Awaited<ReturnType<typeof checkArkeselSenderIdStatus>> | null = null;
        if (normalized) {
          const resolvedKey = await resolveTenantArkeselKey(orgId);
          if (resolvedKey.apiKey) {
            const statusCheck = await checkArkeselSenderIdStatus({
              apiKey: resolvedKey.apiKey,
              senderId: normalized,
              fetchImpl: options?.arkeselFetch || overrideArkeselFetch,
            });
            if (statusCheck.status === 'not_registered') {
              registration = await registerArkeselSenderId({
                apiKey: resolvedKey.apiKey,
                senderId: normalized,
                fetchImpl: options?.arkeselFetch || overrideArkeselFetch,
              });
            } else {
              registration = statusCheck;
            }
          }
        }

        return res.status(200).json({
          success: true,
          defaultSenderId: pool.defaultSenderId,
          pool,
          registration,
        });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.get(
    '/pool/sender-id/status',
    requireUser,
    enforceOrganizationScope,
    requireChurchSmsAdmin,
    async (req: Request, res: Response) => {
      try {
        const orgId = getOrgId(req);
        const [pool, resolvedKey] = await Promise.all([
          smsCreditsStore.getPoolSummary(orgId),
          resolveTenantArkeselKey(orgId),
        ]);
        const targetSender = String(req.query.senderId || pool.defaultSenderId || '').trim();
        if (!targetSender) {
          return res.status(200).json({
            success: true,
            status: 'platform_default',
            senderId: null,
            message: 'Using the approved platform default Sender ID.',
          });
        }
        if (!resolvedKey.apiKey) {
          return res.status(200).json({
            success: true,
            status: 'unknown',
            senderId: normalizeArkeselSenderId(targetSender),
            message: 'Arkesel API key is not configured yet.',
          });
        }
        const check = await checkArkeselSenderIdStatus({
          apiKey: resolvedKey.apiKey,
          senderId: targetSender,
          fetchImpl: options?.arkeselFetch || overrideArkeselFetch,
        });
        return res.status(200).json({
          success: true,
          ...check,
        });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.post(
    '/pool/sender-id/register',
    requireUser,
    enforceOrganizationScope,
    requireChurchSmsAdmin,
    async (req: Request, res: Response) => {
      try {
        const orgId = getOrgId(req);
        const [pool, resolvedKey] = await Promise.all([
          smsCreditsStore.getPoolSummary(orgId),
          resolveTenantArkeselKey(orgId),
        ]);
        const rawSender = String(req.body?.senderId || pool.defaultSenderId || '').trim();
        if (!rawSender) {
          return res.status(400).json({
            error: 'sender_id_required',
            message: 'Save a custom church Sender ID first before registering it on Arkesel.',
          });
        }
        if (!resolvedKey.apiKey) {
          return res.status(400).json({
            error: 'arkesel_not_configured',
            message: 'Arkesel API key is not configured on the server.',
          });
        }
        const result = await registerArkeselSenderId({
          apiKey: resolvedKey.apiKey,
          senderId: rawSender,
          fetchImpl: options?.arkeselFetch || overrideArkeselFetch,
        });
        return res.status(200).json({
          success: result.ok,
          ...result,
        });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.get(
    '/bundles',
    requireUser,
    enforceOrganizationScope,
    requireChurchSmsAdmin,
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
    requireChurchSmsAdmin,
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
    requireChurchSmsAdmin,
    async (req: Request, res: Response) => {
      try {
        const orgId = getOrgId(req);
        const reference = String(req.params.reference || '').trim();
        if (!reference) {
          return res.status(400).json({ error: 'invalid_reference', message: 'Reference required.' });
        }

        const existing = await smsCreditsStore.getOrderByReference(orgId, reference);
        if (!existing) {
          return res.status(404).json({ error: 'order_not_found', message: 'Order not found.' });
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
    requireChurchSmsAdmin,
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
        const [pool, settingsRes] = await Promise.all([
          smsCreditsStore.getPoolSummary(orgId),
          platformStore.getSystemSettings(orgId).catch(() => null),
        ]);
        const senderId = normalizeArkeselSenderId(
          parsed.data.senderId || pool.defaultSenderId || settingsRes?.settings?.smsSenderId
        );
        const sandbox = resolveServerArkeselSandbox();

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
          debitFromPool: true,
        });

        if (prepared.duplicate) {
          return res.status(200).json({
            duplicate: true,
            message: prepared.message,
            wallet: prepared.wallet,
            pool: prepared.pool || (await smsCreditsStore.getPoolSummary(orgId)),
          });
        }

        const [resolvedKey, platformCfg] = await Promise.all([
          resolveTenantArkeselKey(orgId),
          platformStore.getResolvedPlatformArkeselConfig().catch(() => null),
        ]);
        const usingCreatorReseller =
          resolvedKey.source === 'platform_saved' || resolvedKey.source === 'platform_env';
        const fallbackSenderId = usingCreatorReseller
          ? platformCfg?.senderId || process.env.ARKESEL_SENDER_ID || 'EKKLESPHERE'
          : undefined;

        const arkeselResult = await sendResoldArkeselSms({
          recipient: normalizedRecipient,
          message: parsed.data.message,
          senderId,
          fallbackSenderId,
          apiKey: resolvedKey.apiKey,
          sandbox,
          fetchImpl: options?.arkeselFetch || overrideArkeselFetch,
        });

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
          effectiveSenderId: arkeselResult.senderId || senderId,
          requestedSenderId: arkeselResult.requestedSenderId || senderId,
          usedFallbackSenderId: Boolean(arkeselResult.usedFallbackSenderId),
          message: finalized.message,
          wallet: finalized.wallet || (await smsCreditsStore.getUserWallet(orgId, userId)),
          pool: finalized.pool || (await smsCreditsStore.getPoolSummary(orgId)),
        });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  // =========================================================================
  // CREATOR-ONLY RESELLER ROUTES (Creator sells SMS credits to churches)
  // Church admins, pastors, and members receive 403 Forbidden.
  // =========================================================================
  router.get('/admin/reseller-balance', requireCreatorAuth, async (_req: Request, res: Response) => {
    try {
      const [keyInfo, pools] = await Promise.all([
        resolvePlatformResellerArkeselKey(),
        smsCreditsStore.getGlobalResellerSummary(),
      ]);
      const arkeselResult = keyInfo.apiKey
        ? await fetchArkeselBalanceDetails({
            apiKey: keyInfo.apiKey,
            fetchImpl: options?.arkeselFetch || overrideArkeselFetch,
          })
        : {
            ok: false,
            configured: false,
            smsCredits: null,
            mainBalance: null,
            currency: 'GHS',
            fetchedAt: null,
            error: null,
          };

      const unallocatedCredits =
        arkeselResult.ok && typeof arkeselResult.smsCredits === 'number'
          ? arkeselResult.smsCredits - pools.totalCommittedCredits
          : null;

      return res.status(200).json({
        arkesel: {
          ...arkeselResult,
          source: keyInfo.source,
        },
        pools,
        unallocatedCredits,
      });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.get('/admin/users', requireCreatorAuth, async (req: Request, res: Response) => {
    try {
      const orgId = resolveCreatorTargetOrgId(req);
      if (!orgId) {
        return res.status(400).json({
          error: 'organization_required',
          message: 'Select a target church organisation.',
        });
      }
      try {
        const creds = await platformStore.listOrganisationAdminCredentials(orgId);
        const users = creds.map((c) => ({
          id: c.id,
          name: c.fullName,
          email: c.email || undefined,
          role: c.role,
          status: c.status,
        }));
        return res.status(200).json({ organizationId: orgId, users });
      } catch {
        return res.status(200).json({ organizationId: orgId, users: [] });
      }
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.get('/admin/overview', requireCreatorAuth, async (req: Request, res: Response) => {
    try {
      const orgId = resolveCreatorTargetOrgId(req);
      if (!orgId) {
        return res.status(400).json({
          error: 'organization_required',
          message: 'Select a target church organisation.',
        });
      }
      const overview = await smsCreditsStore.getAdminOverview(orgId);
      return res.status(200).json(overview);
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/admin/pool/topup', requireCreatorAuth, async (req: Request, res: Response) => {
    try {
      const parsed = topupPoolSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid pool top-up payload.',
        });
      }
      const orgId = resolveCreatorTargetOrgId(req, parsed.data.organizationId);
      if (!orgId) {
        return res.status(400).json({
          error: 'organization_required',
          message: 'Select a target church organisation.',
        });
      }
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

  router.patch('/admin/settings', requireCreatorAuth, async (req: Request, res: Response) => {
    try {
      const parsed = updateSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid SMS credit settings.',
        });
      }
      const orgId = resolveCreatorTargetOrgId(req, parsed.data.organizationId);
      if (!orgId) {
        return res.status(400).json({
          error: 'organization_required',
          message: 'Select a target church organisation.',
        });
      }
      const pool = await smsCreditsStore.updatePoolSettings(orgId, {
        lowPoolThreshold: parsed.data.lowPoolThreshold,
        dailyUserCap: parsed.data.dailyUserCap,
        defaultSenderId: parsed.data.defaultSenderId,
      });
      return res.status(200).json({ pool });
    } catch (err) {
      return handleError(res, err);
    }
  });

  const collectAllOrgIds = async (primaryOrgId: string): Promise<string[]> => {
    const ids = new Set<string>([primaryOrgId, ...smsCreditsStore.getKnownOrgIdsMem()]);
    try {
      const orgs = await platformStore.listOrganizations();
      for (const o of orgs || []) {
        if (o?.id && UUID_REGEX.test(o.id)) ids.add(o.id.toLowerCase());
      }
    } catch {
      // Non-fatal fallback to known org IDs
    }
    return Array.from(ids);
  };

  router.post('/admin/bundles', requireCreatorAuth, async (req: Request, res: Response) => {
    try {
      const parsed = upsertBundleSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid bundle configuration.',
        });
      }
      const orgId = resolveCreatorTargetOrgId(req, parsed.data.organizationId);
      if (!orgId) {
        return res.status(400).json({
          error: 'organization_required',
          message: 'Select a target church organisation.',
        });
      }
      const payload = {
        code: parsed.data.code,
        name: parsed.data.name,
        description: parsed.data.description,
        credits: parsed.data.credits,
        priceMinor: parsed.data.priceMinor,
        currency: parsed.data.currency,
        isActive: parsed.data.isActive,
        sortOrder: parsed.data.sortOrder,
      };
      const bundle = await smsCreditsStore.upsertBundle(orgId, payload);
      let syncedCount = 1;
      if (parsed.data.applyToAll) {
        const allOrgIds = await collectAllOrgIds(orgId);
        for (const targetId of allOrgIds) {
          if (targetId === orgId) continue;
          await smsCreditsStore.upsertBundle(targetId, payload);
          syncedCount += 1;
        }
      }
      return res.status(200).json({ bundle, syncedCount });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.patch('/admin/bundles/:bundleId', requireCreatorAuth, async (req: Request, res: Response) => {
    try {
      const parsed = updateBundleSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid bundle update payload.',
        });
      }
      const orgId = resolveCreatorTargetOrgId(req, parsed.data.organizationId);
      if (!orgId) {
        return res.status(400).json({
          error: 'organization_required',
          message: 'Select a target church organisation.',
        });
      }
      const bundleId = String(req.params.bundleId || '').trim();
      const bundle = await smsCreditsStore.updateBundle(orgId, bundleId, {
        name: parsed.data.name,
        description: parsed.data.description,
        credits: parsed.data.credits,
        priceMinor: parsed.data.priceMinor,
        currency: parsed.data.currency,
        isActive: parsed.data.isActive,
        sortOrder: parsed.data.sortOrder,
      });
      let syncedCount = 1;
      if (parsed.data.applyToAll) {
        const allOrgIds = await collectAllOrgIds(orgId);
        for (const targetId of allOrgIds) {
          if (targetId === orgId) continue;
          await smsCreditsStore.upsertBundle(targetId, {
            code: bundle.code,
            name: bundle.name,
            description: bundle.description,
            credits: bundle.credits,
            priceMinor: bundle.priceMinor,
            currency: bundle.currency,
            isActive: bundle.isActive,
            sortOrder: bundle.sortOrder,
          });
          syncedCount += 1;
        }
      }
      return res.status(200).json({ bundle, syncedCount });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.delete('/admin/bundles/:bundleId', requireCreatorAuth, async (req: Request, res: Response) => {
    try {
      const orgId = resolveCreatorTargetOrgId(
        req,
        typeof req.body?.organizationId === 'string' ? req.body.organizationId : undefined
      );
      if (!orgId) {
        return res.status(400).json({
          error: 'organization_required',
          message: 'Select a target church organisation.',
        });
      }
      const bundleId = String(req.params.bundleId || '').trim();
      const deleted = await smsCreditsStore.deleteBundle(orgId, bundleId);
      let syncedCount = 1;
      const applyToAll =
        req.query?.applyToAll === 'true' || req.body?.applyToAll === true;
      if (applyToAll) {
        const allOrgIds = await collectAllOrgIds(orgId);
        for (const targetId of allOrgIds) {
          if (targetId === orgId) continue;
          try {
            await smsCreditsStore.deleteBundle(targetId, deleted.code);
            syncedCount += 1;
          } catch {
            // Skip orgs that didn't have this package
          }
        }
      }
      return res.status(200).json({ ...deleted, syncedCount });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/admin/allocations', requireCreatorAuth, async (req: Request, res: Response) => {
    try {
      const parsed = manualAllocationSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid manual allocation payload.',
        });
      }
      const orgId = resolveCreatorTargetOrgId(req, parsed.data.organizationId);
      if (!orgId) {
        return res.status(400).json({
          error: 'organization_required',
          message: 'Select a target church organisation.',
        });
      }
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

  router.post(
    '/admin/allocations/:id/reverse',
    requireCreatorAuth,
    async (req: Request, res: Response) => {
      try {
        const parsed = reverseAllocationSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({
            error: 'validation_error',
            message: parsed.error.issues[0]?.message || 'Invalid reversal payload.',
          });
        }
        const orgId = resolveCreatorTargetOrgId(req, parsed.data.organizationId);
        if (!orgId) {
          return res.status(400).json({
            error: 'organization_required',
            message: 'Select a target church organisation.',
          });
        }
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
        return res.status(200).json(result);
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.post(
    '/admin/orders/:reference/recheck',
    requireCreatorAuth,
    async (req: Request, res: Response) => {
      try {
        const parsed = recheckOrderSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({
            error: 'validation_error',
            message: parsed.error.issues[0]?.message || 'Invalid recheck payload.',
          });
        }
        const orgId = resolveCreatorTargetOrgId(req, parsed.data.organizationId);
        if (!orgId) {
          return res.status(400).json({
            error: 'organization_required',
            message: 'Select a target church organisation.',
          });
        }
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
    }
  );

  router.post(
    '/admin/messages/:id/resolve',
    requireCreatorAuth,
    async (req: Request, res: Response) => {
      try {
        const parsed = resolveUnknownSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({
            error: 'validation_error',
            message: parsed.error.issues[0]?.message || 'Invalid resolution payload.',
          });
        }
        const orgId = resolveCreatorTargetOrgId(req, parsed.data.organizationId);
        if (!orgId) {
          return res.status(400).json({
            error: 'organization_required',
            message: 'Select a target church organisation.',
          });
        }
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
    }
  );

  // =========================================================================
  // DIRECT MOBILE MONEY POOL PURCHASES (Churches pay Creator MoMo 0551187045)
  // Works even when a church's SMS pool balance is 0.
  // =========================================================================
  router.get('/reseller-payment-info', requireUser, async (_req: Request, res: Response) => {
    try {
      const settings = await smsCreditsStore.getResellerPaymentSettings();
      return res.status(200).json({ settings });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.get(
    '/pool-orders/momo',
    requireUser,
    enforceOrganizationScope,
    async (req: Request, res: Response) => {
      try {
        const orgId = getOrgId(req);
        const orders = await smsCreditsStore.listMomoPoolOrders({ organizationId: orgId });
        return res.status(200).json({ orders });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.post(
    '/pool-orders/momo',
    requireUser,
    enforceOrganizationScope,
    async (req: Request, res: Response) => {
      try {
        const role = String(req.user?.role || '').toLowerCase();
        const isAllowed =
          isCreatorClaim(req.user) ||
          ['admin', 'pastor', 'finance', 'super_admin', 'creator'].includes(role);
        if (!isAllowed) {
          return res.status(403).json({
            error: 'forbidden',
            message: 'Only church admins, pastors, or finance officers can submit SMS pool payments.',
          });
        }

        const parsed = momoPoolOrderSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({
            error: 'validation_error',
            message: parsed.error.issues[0]?.message || 'Invalid Mobile Money payment details.',
          });
        }

        const orgId = getOrgId(req);
        let organizationName: string | null = null;
        try {
          const settingsRes = await platformStore.getSystemSettings(orgId);
          organizationName = settingsRes?.settings?.churchName || null;
        } catch {
          organizationName = null;
        }

        const result = await smsCreditsStore.createMomoPoolOrder({
          orgId,
          organizationName,
          requestedByUserId: getUserId(req),
          requestedByName: req.user?.name || null,
          requestedByEmail: req.user?.email || null,
          bundleId: parsed.data.bundleId,
          momoSenderPhone: parsed.data.momoSenderPhone || null,
          momoReference: parsed.data.momoReference,
          note: parsed.data.note || null,
          idempotencyKey: parsed.data.idempotencyKey,
        });

        return res.status(result.duplicate ? 200 : 201).json(result);
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.patch(
    '/admin/reseller-payment-info',
    requireCreatorAuth,
    async (req: Request, res: Response) => {
      try {
        const parsed = momoSettingsSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({
            error: 'validation_error',
            message: parsed.error.issues[0]?.message || 'Invalid Mobile Money settings.',
          });
        }
        const settings = await smsCreditsStore.updateResellerPaymentSettings(parsed.data);
        return res.status(200).json({ settings });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.get('/admin/momo-orders', requireCreatorAuth, async (req: Request, res: Response) => {
    try {
      const orgFilter =
        typeof req.query?.organizationId === 'string' && req.query.organizationId.trim()
          ? req.query.organizationId.trim().toLowerCase()
          : undefined;
      const statusFilter =
        req.query?.status === 'pending' || req.query?.status === 'paid' || req.query?.status === 'failed'
          ? req.query.status
          : undefined;
      const [orders, settings] = await Promise.all([
        smsCreditsStore.listMomoPoolOrders({
          organizationId: orgFilter,
          status: statusFilter,
        }),
        smsCreditsStore.getResellerPaymentSettings(),
      ]);
      return res.status(200).json({ orders, settings });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post(
    '/admin/momo-orders/:reference/approve',
    requireCreatorAuth,
    async (req: Request, res: Response) => {
      try {
        const parsed = momoReviewSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({
            error: 'validation_error',
            message: parsed.error.issues[0]?.message || 'Invalid approval payload.',
          });
        }
        const reference = String(req.params.reference || '').trim();
        const result = await smsCreditsStore.approveMomoPoolOrder({
          reference,
          actorId: getUserId(req),
          reviewNote: parsed.data.note || null,
        });
        return res.status(200).json(result);
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.post(
    '/admin/momo-orders/:reference/reject',
    requireCreatorAuth,
    async (req: Request, res: Response) => {
      try {
        const parsed = momoReviewSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({
            error: 'validation_error',
            message: parsed.error.issues[0]?.message || 'Invalid rejection payload.',
          });
        }
        const reference = String(req.params.reference || '').trim();
        const order = await smsCreditsStore.rejectMomoPoolOrder({
          reference,
          actorId: getUserId(req),
          reviewNote: parsed.data.note || null,
        });
        return res.status(200).json({ order });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  return router;
}
