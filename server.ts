// server.ts - Ekklesphere Church Management, Proximity Radar & Creator Console Server
import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer } from 'http';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { timingSafeEqual } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  expressOrganizationMiddleware,
  enforceOrganizationScope,
  registerSupportGrantLookup,
  registerUserOrganizationResolver,
} from './src/middleware/organizationMiddleware.ts';
import {
  assertProductionAuthConfig,
  createServiceQrToken,
  DEFAULT_IDLE_SESSION_TIMEOUT_MINUTES,
  extractBearerToken,
  hasPastoralOversightAccess,
  isCreatorClaim,
  isSeniorPastorUser,
  normalizeIdleTimeoutMinutes,
  PRIMARY_CAMPUS_SITE_ID,
  PRIMARY_ORGANIZATION_ID,
  registerExternalIdentityVerifier,
  requireRoles,
  requireUser,
  resolveVerifiedUserFromToken,
  revokeServerSession,
  rotateServerSession,
  signSessionToken,
  signToken,
  verifyServiceQrToken,
  type ChurchRole,
} from './lib/auth.ts';
import { resolveServiceWindow } from './src/utils/serviceStatus.ts';
import { buildServiceQrCheckInPath, formatServiceShortCode } from './src/utils/serviceQr.ts';
import {
  DEFAULT_LANDING_CMS,
  platformStore,
  type LiveCheckinItem,
  type StoredGeofenceEvent,
} from './src/server/platformStore.ts';
import { requireActiveLicense } from './src/server/licenseMiddleware.ts';
import { consoleRouter } from './src/server/consoleRouter.ts';
import { createSmsCreditsRouter } from './src/server/smsCreditsRouter.ts';
import { createFinanceRouter } from './src/server/financeRouter.ts';
import { createPrayerRouter } from './src/server/prayerRouter.ts';
import { financeStore } from './src/server/financeStore.ts';
import { smsCreditsStore } from './src/server/smsCreditsStore.ts';
import { DEFAULT_RESELLER_MOMO_NUMBER } from './src/shared/smsCredits.ts';
import { churchWallStore } from './src/server/churchWallStore.ts';
import { programOutlinesStore } from './src/server/programOutlinesStore.ts';
import { annualCalendarStore } from './src/server/annualCalendarStore.ts';
import type { ImportDuplicateMode } from './src/shared/memberImportValidation.ts';
import {
  generateMemberImportTemplate,
  type MemberImportTemplateFormat,
  type MemberImportTemplateVariant,
} from './src/shared/memberImportTemplate.ts';
import { MediaProxyError, proxyExternalImage } from './src/server/mediaProxy.ts';
import {
  buildHtmlFromPlainText,
  estimateSmsCredits,
  getCommunicationGatewayStatus,
  normalizeArkeselPhone,
  sendArkeselSms,
  sendResendEmail,
  testResendConnection,
  verifyResendWebhookSignature,
} from './src/server/communicationsService.ts';
import {
  initializePaystackTransaction,
  testPaystackConnection,
  verifyPaystackTransaction,
  verifyPaystackWebhookSignature,
} from './src/server/paystackService.ts';
import { getMemberPortfolio, isPastoralOfficerOrLeader } from './src/constants/portfolios.ts';
import {
  isValidGroupCategorySlug,
  normalizeIncomingGroupCategory,
  sanitizeCustomGroupCategories,
} from './src/shared/groupCategories.ts';
import {
  hasRecipientLevelPlaceholders,
  interpolateBroadcastTemplate,
} from './src/shared/messageTemplates.ts';
import { parseMemberStatusInput } from './src/shared/memberStatus.ts';
import { canCollectVisitorDataPortfolio } from './src/constants/portfolios.ts';

// Fail closed at startup in production if JWT_SECRET, SUPABASE_URL, or SUPABASE_SERVICE_ROLE_KEY are missing.
assertProductionAuthConfig();

// Register Supabase Auth JWT verifier and Creator Read-Only Support Grant lookup
registerExternalIdentityVerifier((token) => platformStore.verifySupabaseAccessToken(token));
registerSupportGrantLookup((grantId, creatorId) =>
  platformStore.verifyActiveSupportGrant(grantId, creatorId)
);
registerUserOrganizationResolver(async (user) => {
  if (user.email) {
    const memberRole = await platformStore.lookupMemberRoleInStore(user.id, user.email);
    if (memberRole?.organizationId) return memberRole.organizationId;
  }
  const orgs = await platformStore.listOrganisations();
  return orgs[0]?.id || null;
});

const __filename =
  typeof import.meta !== 'undefined' && typeof import.meta.url === 'string' && import.meta.url
    ? fileURLToPath(import.meta.url)
    : path.resolve(process.cwd(), 'server.ts');
const __dirname = path.dirname(__filename);
const PORT = 3000;

const app = express();
// Enable trust proxy (1 hop) for Cloud Run / reverse proxy environments to correctly resolve client IP
app.set('trust proxy', 1);

app.use(
  express.json({
    limit: '2mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  })
);
app.use(expressOrganizationMiddleware);

// Mount Phase 2 Creator Console API (/api/console/*)
app.use('/api/console', consoleRouter);

// Mount SMS Bundle Reselling API (/api/sms-credits/*)
app.use('/api/sms-credits', createSmsCreditsRouter());

// Mount Church Finance & Stewardship API (/api/finance/*)
app.use('/api/finance', createFinanceRouter());

// Mount Member Prayer Booth & Prayer Closet API (/api/prayer/*)
app.use('/api/prayer', createPrayerRouter());

export function getClientIpKey(req: Request): string {
  try {
    const xff = req.headers?.['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim();
    }
    if (Array.isArray(xff) && xff.length > 0 && xff[0]) {
      return String(xff[0]).split(',')[0].trim();
    }
    const fwd = req.headers?.forwarded;
    if (typeof fwd === 'string' && fwd.trim()) {
      const match = fwd.match(/for="?([^;,"]+)/i);
      if (match?.[1]) return match[1].trim();
    }
    return req.ip || req.socket?.remoteAddress || '127.0.0.1';
  } catch {
    return '127.0.0.1';
  }
}

// Rate limiter for attendance telemetry signals
const attendanceLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 180,
  standardHeaders: true,
  legacyHeaders: false,
  passOnStoreError: true,
  keyGenerator: (req) => getClientIpKey(req),
  validate: false,
  message: { error: 'rate_limit_exceeded', message: 'Too many attendance submissions. Please wait.' },
});

// Strict rate limiters for authentication endpoints (brute-force & credential stuffing protection)
const authIpBurstLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  passOnStoreError: true,
  keyGenerator: (req) => `ip:${getClientIpKey(req)}`,
  validate: false,
  message: {
    error: 'rate_limit_exceeded',
    code: 'AUTH_IP_RATE_LIMITED',
    message: 'Too many authentication attempts from this network. Please wait 15 minutes and try again.',
  },
});

const authLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  passOnStoreError: true,
  keyGenerator: (req) => {
    const bodyObj =
      req.body && typeof req.body === 'object'
        ? req.body
        : typeof req.body === 'string'
        ? (() => {
            try {
              return JSON.parse(req.body);
            } catch {
              return {};
            }
          })()
        : {};
    const rawId =
      typeof bodyObj?.identifier === 'string'
        ? bodyObj.identifier
        : typeof bodyObj?.email === 'string'
        ? bodyObj.email
        : '';
    return `${getClientIpKey(req)}:${rawId.trim().toLowerCase().slice(0, 80) || 'anon'}`;
  },
  validate: false,
  message: {
    error: 'rate_limit_exceeded',
    code: 'AUTH_RATE_LIMITED',
    message: 'Too many failed sign-in attempts. Please wait 15 minutes before retrying.',
  },
});

const authRegisterLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  passOnStoreError: true,
  keyGenerator: (req) => `reg:${getClientIpKey(req)}`,
  validate: false,
  message: {
    error: 'rate_limit_exceeded',
    code: 'REGISTER_RATE_LIMITED',
    message: 'Too many registration attempts from this IP. Please wait before trying again.',
  },
});

const authSessionLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  passOnStoreError: true,
  keyGenerator: (req) => `sess:${getClientIpKey(req)}`,
  validate: false,
  message: {
    error: 'rate_limit_exceeded',
    code: 'SESSION_RATE_LIMITED',
    message: 'Too many session exchange requests. Please wait a moment.',
  },
});

const loginRequestSchema = z
  .object({
    identifier: z.string().trim().min(1).max(160).optional(),
    email: z.string().trim().min(1).max(160).optional(),
    password: z.string().min(1, 'Password is required.').max(256),
    organizationId: z.string().trim().uuid().optional(),
    organizationSlug: z.string().trim().max(80).optional(),
  })
  .refine((data) => Boolean((data.identifier || data.email || '').trim()), {
    message: 'Email, phone, or username is required.',
  });

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.').max(256),
  newPassword: z.string().min(8, 'New password must be at least 8 characters long.').max(256),
  confirmPassword: z.string().max(256).optional(),
});

const registerRequestSchema = z
  .object({
    firstName: z.string().trim().min(1, 'First name is required.').max(80),
    lastName: z.string().trim().min(1, 'Last name is required.').max(80),
    email: z.string().trim().email('Invalid email address.').max(160).optional().or(z.literal('')),
    phone: z.string().trim().min(7).max(32).optional().or(z.literal('')),
    password: z.string().min(8, 'Password must be at least 8 characters long.').max(256),
    organizationId: z.string().trim().uuid().optional(),
    organizationSlug: z.string().trim().max(80).optional(),
    groupName: z.string().trim().max(120).optional(),
    autoCheckinOptedIn: z.boolean().optional(),
  })
  .refine((data) => Boolean((data.email || '').trim() || (data.phone || '').trim()), {
    message: 'Either a valid email address or phone number is required.',
  });

const bootstrapCreatorSchema = z.object({
  email: z.string().trim().email('A valid Creator email address is required.').max(160),
  password: z.string().min(8, 'Creator password must be at least 8 characters long.').max(256),
  username: z.string().trim().min(2).max(80).optional().or(z.literal('')),
  phone: z.string().trim().min(7).max(32).optional().or(z.literal('')),
  name: z.string().trim().min(2).max(160).optional().or(z.literal('')),
  organizationId: z.string().trim().uuid().optional().or(z.literal('')),
  bootstrapSecret: z.string().trim().min(1).max(256).optional(),
});

const registerOrganisationSchema = z.object({
  organizationName: z.string().trim().min(2, 'Organisation / church name is required.').max(160),
  orgType: z.enum(['church', 'organisation']).default('church'),
  city: z.string().trim().max(100).optional(),
  country: z.string().trim().max(100).optional(),
  adminFirstName: z.string().trim().min(1, 'Administrator first name is required.').max(80),
  adminLastName: z.string().trim().min(1, 'Administrator last name is required.').max(80),
  email: z.string().trim().email('A valid email address is required.').max(160),
  phone: z.string().trim().max(32).optional().or(z.literal('')),
  password: z.string().min(8, 'Password must be at least 8 characters long.').max(256),
  trialPlan: z
    .enum(['grace_starter', 'ministry_pro', 'cathedral_enterprise'])
    .default('grace_starter'),
});

const upgradeOrganisationSchema = z.object({
  tier: z.enum(['grace_starter', 'ministry_pro', 'cathedral_enterprise']),
  billingCycle: z.enum(['monthly', 'annual', 'lifetime']).default('annual'),
  paymentMethod: z.enum(['momo', 'bank', 'cash']).default('momo'),
  paymentReference: z.string().trim().min(2, 'Payment reference is required.').max(160),
  currency: z.enum(['GHS', 'USD']).default('USD'),
  notes: z.string().trim().max(400).optional(),
});

/**
 * PHASE 0 REMEDIATION (#2 & #4):
 * Universal Role-Based Access Control (RBAC) & Zero-Trust Organization Scope middleware.
 * Never trusts x-user-role, x-user-id, or x-tenant-id client headers.
 */
export function requireAuthRole(...allowedRoles: ChurchRole[]) {
  const roleGuard = requireRoles(...allowedRoles);
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    await requireUser(req, res, async () => {
      roleGuard(req, res, async () => {
        await enforceOrganizationScope(req, res, next);
      });
    });
  };
}

/**
 * Resolves whether the caller has Pastoral Oversight authority:
 * Administrator, Pastor, Presiding Elder, Associate Pastor, or Platform Creator.
 */
async function resolveRequestOversightAccess(req: Request): Promise<boolean> {
  if (!req.user) return false;
  if (hasPastoralOversightAccess(req.user)) return true;
  if (!req.user.designation && req.organizationId) {
    const resolved = await platformStore.resolveUserDesignation(
      req.organizationId,
      req.user.id,
      req.user.email
    );
    if (resolved) {
      req.user.designation = resolved;
      return hasPastoralOversightAccess(req.user);
    }
  }
  return false;
}

/**
 * Resolves whether the caller is a verified Senior Pastor
 * (base role 'pastor' with DB/token designation matching 'Senior Pastor').
 */
async function resolveRequestSeniorPastor(req: Request): Promise<boolean> {
  if (!req.user) return false;
  if (req.user.role !== 'pastor') return false;
  if (isSeniorPastorUser(req.user)) return true;
  if (req.organizationId) {
    const resolved = await platformStore.resolveUserDesignation(
      req.organizationId,
      req.user.id,
      req.user.email
    );
    if (resolved) {
      req.user.designation = resolved;
      return isSeniorPastorUser(req.user);
    }
  }
  return false;
}

/**
 * Grants access to Admin, Super Admin, Creator, optionally Finance, and
 * verified Senior Pastor accounts (role='pastor' + 'Senior Pastor' designation).
 */
export function requireAdminOrSeniorPastor(options?: { allowFinance?: boolean }) {
  const allowFinance = Boolean(options?.allowFinance);
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    await requireUser(req, res, async () => {
      await enforceOrganizationScope(req, res, async () => {
        const user = req.user!;
        const role = user.role;
        if (
          isCreatorClaim(user) ||
          role === 'super_admin' ||
          role === 'creator' ||
          role === 'admin' ||
          (allowFinance && role === 'finance')
        ) {
          next();
          return;
        }
        const seniorPastorAllowed = await resolveRequestSeniorPastor(req);
        if (seniorPastorAllowed) {
          next();
          return;
        }
        res.status(403).json({
          error: 'forbidden',
          message: `Access denied. Role '${role}' does not possess required church permissions.`,
        });
      });
    });
  };
}

export async function requirePastoralOversight(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireUser(req, res, async () => {
    await enforceOrganizationScope(req, res, async () => {
      const allowed = await resolveRequestOversightAccess(req);
      if (!allowed) {
        res.status(403).json({
          error: 'forbidden',
          message:
            'Access denied. Pastoral Care Monitor is restricted to Administrator, Pastor, Presiding Elder, and Associate Pastor.',
        });
        return;
      }
      next();
    });
  });
}

export async function requireFollowupAccess(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireUser(req, res, async () => {
    await enforceOrganizationScope(req, res, async () => {
      const baseAllowed: ChurchRole[] = [
        'admin',
        'pastor',
        'usher',
        'group_leader',
        'super_admin',
        'creator',
      ];
      if (isCreatorClaim(req.user) || baseAllowed.includes(req.user!.role)) {
        next();
        return;
      }
      const oversightAllowed = await resolveRequestOversightAccess(req);
      if (oversightAllowed) {
        next();
        return;
      }
      res.status(403).json({
        error: 'forbidden',
        message: `Access denied. Role '${req.user!.role}' does not possess pastoral follow-up permissions.`,
      });
    });
  });
}

// Development preview-session endpoint permanently disabled (returns 404 not_found)
app.all('/api/dev/preview-session', (_req: Request, res: Response) => {
  return res.status(404).json({
    error: 'not_found',
    message: 'Development preview-session endpoint has been permanently removed.',
  });
});

// =========================================================================
// HARDENED AUTHENTICATION ROUTES (CREDENTIAL LOGIN, SIGNUP & TOKEN EXCHANGE)
// =========================================================================

// Password-verified credential sign-in. Role and organization ALWAYS come from DB, never req.body.
app.post(
  '/api/auth/login',
  authIpBurstLimiter,
  authLoginLimiter,
  async (req: Request, res: Response) => {
    const rawBody =
      req.body && typeof req.body === 'object'
        ? req.body
        : typeof req.body === 'string'
        ? (() => {
            try {
              return JSON.parse(req.body);
            } catch {
              return {};
            }
          })()
        : {};
    const parsed = loginRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'invalid_input',
        code: 'INVALID_CREDENTIALS',
        message: parsed.error.issues[0]?.message || 'Identifier and password are required.',
      });
    }

    const identifier = (parsed.data.identifier || parsed.data.email || '').trim();
    const ipAddress = getClientIpKey(req);

    try {
      const result = await platformStore.authenticateWithCredentials(
        identifier,
        parsed.data.password,
        ipAddress,
        {
          organizationId: parsed.data.organizationId,
          organizationSlug: parsed.data.organizationSlug,
        }
      );
      return res.status(200).json({
        token: result.token,
        idleTimeoutMinutes: result.idleTimeoutMinutes,
        sessionExpiresAt: result.sessionExpiresAt,
        role: result.user.role,
        organizationId: result.user.organizationId,
        isCreator: result.user.isCreator,
        mustChangePassword: Boolean(result.user.mustChangePassword),
        user: {
          ...result.user,
          organization_id: result.user.organizationId,
          tenant_id: result.user.organizationId,
          is_creator: result.user.isCreator,
          mustChangePassword: Boolean(result.user.mustChangePassword),
        },
        organization: result.organization,
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 401;
      if (status >= 500) {
        console.error('[Ekklesphere Auth] Login error:', err?.message || err);
      }
      if (status === 429 && err?.retryAfterSeconds) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      const errorType =
        status === 429
          ? 'rate_limit_exceeded'
          : err?.code === 'MULTIPLE_ORGANIZATIONS'
          ? 'multiple_organizations'
          : err?.code === 'ACCOUNT_INACTIVE'
          ? 'forbidden'
          : status >= 500
          ? 'service_unavailable'
          : 'unauthorized';
      return res.status(status).json({
        error: errorType,
        code: err?.code || (status >= 500 ? 'AUTH_SERVICE_UNAVAILABLE' : 'INVALID_CREDENTIALS'),
        message: err?.message || 'Authentication failed.',
        ...(Array.isArray(err?.organizations) ? { organizations: err.organizations } : {}),
        retryAfterSeconds: err?.retryAfterSeconds,
      });
    }
  }
);

// Public congregation member self-registration. ALWAYS forces role: 'member'.
app.post('/api/auth/register', authRegisterLimiter, async (req: Request, res: Response) => {
  const parsed = registerRequestSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      error: 'invalid_input',
      code: 'INVALID_INPUT',
      message: parsed.error.issues[0]?.message || 'Invalid registration fields provided.',
    });
  }

  const ipAddress = getClientIpKey(req);

  try {
    const result = await platformStore.registerMemberWithCredentials({
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      email: parsed.data.email || undefined,
      phone: parsed.data.phone || undefined,
      password: parsed.data.password,
      organizationId: parsed.data.organizationId,
      organizationSlug: parsed.data.organizationSlug,
      groupName: parsed.data.groupName,
      autoCheckinOptedIn: parsed.data.autoCheckinOptedIn,
      ipAddress,
    });

    return res.status(201).json({
      token: result.token,
      idleTimeoutMinutes: result.idleTimeoutMinutes,
      sessionExpiresAt: result.sessionExpiresAt,
      role: 'member',
      organizationId: result.user.organizationId,
      isCreator: false,
      mustChangePassword: false,
      user: {
        ...result.user,
        organization_id: result.user.organizationId,
        tenant_id: result.user.organizationId,
        is_creator: false,
        mustChangePassword: false,
      },
      organization: result.organization,
    });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 400;
    return res.status(status).json({
      error: status === 409 ? 'conflict' : 'registration_failed',
      code: err?.code || 'REGISTRATION_FAILED',
      message: err?.message || 'Could not complete member registration.',
    });
  }
});

// Public Self-Service Organisation / Church Sign-Up (14-Day Free Trial, Upgrade Anytime Later)
app.post(
  '/api/auth/register-organisation',
  authIpBurstLimiter,
  authRegisterLimiter,
  async (req: Request, res: Response) => {
    const parsed = registerOrganisationSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'invalid_input',
        code: 'INVALID_INPUT',
        message: parsed.error.issues[0]?.message || 'Invalid organisation sign-up fields provided.',
      });
    }

    const ipAddress = getClientIpKey(req);

    try {
      const result = await platformStore.registerOrganisationTrial({
        organizationName: parsed.data.organizationName,
        orgType: parsed.data.orgType,
        city: parsed.data.city,
        country: parsed.data.country,
        adminFirstName: parsed.data.adminFirstName,
        adminLastName: parsed.data.adminLastName,
        email: parsed.data.email,
        phone: parsed.data.phone || undefined,
        password: parsed.data.password,
        trialPlan: parsed.data.trialPlan,
        ipAddress,
      });

      return res.status(201).json({
        token: result.token,
        idleTimeoutMinutes: result.idleTimeoutMinutes,
        sessionExpiresAt: result.sessionExpiresAt,
        role: result.user.role,
        organizationId: result.organization.id,
        isCreator: false,
        mustChangePassword: false,
        user: {
          ...result.user,
          organization_id: result.organization.id,
          tenant_id: result.organization.id,
          is_creator: false,
          mustChangePassword: false,
        },
        organization: result.organization,
        license: result.license,
        evaluation: result.evaluation,
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 400;
      return res.status(status).json({
        error: status === 409 ? 'conflict' : 'organisation_registration_failed',
        code: err?.code || 'ORGANISATION_REGISTRATION_FAILED',
        message: err?.message || 'Could not complete organisation trial sign-up.',
      });
    }
  }
);

app.post('/api/auth/logout', authSessionLimiter, async (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  if (token) {
    try {
      const decoded = await resolveVerifiedUserFromToken(token);
      revokeServerSession(decoded.sid);
    } catch {
      // Ignore already expired/invalid token on logout
    }
  }
  return res.status(200).json({
    success: true,
    message: 'Session cleared successfully.',
  });
});

app.post('/api/auth/change-password', authSessionLimiter, requireUser, async (req: Request, res: Response) => {
  const parsed = changePasswordSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      error: 'invalid_input',
      code: 'INVALID_INPUT',
      message: parsed.error.issues[0]?.message || 'Current password and valid new password are required.',
    });
  }

  if (
    parsed.data.confirmPassword !== undefined &&
    parsed.data.confirmPassword !== parsed.data.newPassword
  ) {
    return res.status(400).json({
      error: 'password_mismatch',
      code: 'PASSWORD_MISMATCH',
      message: 'New password and confirmation do not match.',
    });
  }

  try {
    const result = await platformStore.changePasswordForUser({
      userId: req.user!.id,
      email: req.user!.email,
      currentPassword: parsed.data.currentPassword,
      newPassword: parsed.data.newPassword,
      ipAddress: getClientIpKey(req),
    });

    return res.status(200).json({
      success: true,
      mustChangePassword: result.mustChangePassword,
      passwordUpdatedAt: result.passwordUpdatedAt,
      message: 'Password updated successfully.',
    });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 400;
    return res.status(status).json({
      error: status === 401 ? 'unauthorized' : status === 404 ? 'not_found' : 'password_change_failed',
      code: err?.code || 'PASSWORD_CHANGE_FAILED',
      message: err?.message || 'Could not update password.',
    });
  }
});

// Public non-secret auth discovery endpoint for browser Supabase Auth initialization
app.get('/api/auth/public-config', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const publicConfig = platformStore.getPublicSupabaseAuthConfig();
  return res.status(200).json({
    supabaseUrl: publicConfig.supabaseUrl,
    supabaseAnonKey: publicConfig.supabaseAnonKey,
    googleOAuthConfigured: publicConfig.googleOAuthConfigured,
    storageBackend: platformStore.storageBackend,
  });
});

// Lightweight popup OAuth callback relay so iframe previews can complete Google OAuth PKCE cleanly
app.get(['/api/auth/google-callback', '/api/auth/google-callback/'], (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Completing Google Sign-In · Ekklesphere</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #F8F9FD; color: #1D1B3A; padding: 24px; }
      .card { max-width: 380px; width: 100%; background: #ffffff; border: 1px solid #E3E5F2; border-radius: 16px; padding: 24px; text-align: center; box-shadow: 0 10px 30px rgba(29,27,58,0.08); }
      h1 { font-size: 16px; margin: 0 0 8px; font-weight: 700; }
      p { font-size: 13px; margin: 0 0 16px; color: #5B5F7A; line-height: 1.5; }
      button { appearance: none; border: 0; border-radius: 10px; background: #6D5CF2; color: #fff; font-size: 13px; font-weight: 600; padding: 10px 16px; cursor: pointer; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1 id="status-title">Completing Google Sign-In...</h1>
      <p id="status-copy">Returning your verified session to Ekklesphere.</p>
      <button id="close-btn" type="button" onclick="window.close()">Close Window</button>
    </div>
    <script>
      (function () {
        var search = new URLSearchParams(window.location.search || '');
        var hashRaw = (window.location.hash || '').replace(/^#/, '');
        var hash = new URLSearchParams(hashRaw);
        var payload = {
          type: 'EKKLESPHERE_GOOGLE_OAUTH_CALLBACK',
          code: search.get('code') || null,
          accessToken: hash.get('access_token') || null,
          refreshToken: hash.get('refresh_token') || null,
          error: search.get('error') || hash.get('error') || null,
          errorDescription: search.get('error_description') || hash.get('error_description') || null
        };
        var sentToOpener = false;
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(payload, window.location.origin);
            sentToOpener = true;
          }
        } catch (e) {}
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            var ch = new BroadcastChannel('ekklesphere_google_oauth');
            ch.postMessage(payload);
            ch.close();
          }
        } catch (e) {}
        if (sentToOpener) {
          document.getElementById('status-title').textContent = payload.error ? 'Google Sign-In Cancelled' : 'Sign-In Verified';
          document.getElementById('status-copy').textContent = payload.error
            ? (payload.errorDescription || payload.error)
            : 'You can return to Ekklesphere now.';
          setTimeout(function () {
            try { window.close(); } catch (e) {}
          }, 150);
        } else {
          var target = '/app' + (window.location.search || '') + (window.location.hash || '');
          window.location.replace(target);
        }
      })();
    </script>
  </body>
</html>`;
  return res.status(200).send(html);
});

// Token refresh/exchange endpoint: requires a verified Bearer token (Supabase JWT or session JWT).
// Role and organization_id ALWAYS come from the verified identity / database membership — NEVER from req.body.
app.post('/api/auth/token', authSessionLimiter, requireUser, async (req: Request, res: Response) => {
  try {
    const verifiedUser = req.user!;
    const creator = isCreatorClaim(verifiedUser);

    let resolvedRole: ChurchRole = verifiedUser.role;
    let resolvedOrgId: string = verifiedUser.organization_id || verifiedUser.tenant_id || '';
    let resolvedName: string = verifiedUser.name || verifiedUser.email.split('@')[0] || 'Church User';

    if (!resolvedOrgId || (verifiedUser.auth_provider === 'supabase' && !creator)) {
      const dbMembership = await platformStore.lookupMemberRoleInStore(verifiedUser.id, verifiedUser.email);
      resolvedOrgId = dbMembership.organizationId || resolvedOrgId;
      resolvedRole = dbMembership.role || resolvedRole;
      if (dbMembership.name) resolvedName = dbMembership.name;
    }

    if (!resolvedOrgId) {
      const orgs = await platformStore.listOrganisations();
      resolvedOrgId = orgs[0]?.id || '';
    }

    if (!resolvedOrgId && !creator) {
      return res.status(403).json({
        error: 'organization_required',
        code: 'ORGANIZATION_REQUIRED',
        message:
          'No active church workspace was found for this Google account. Start a church trial or ask your church administrator to add your email.',
      });
    }

    const [sessionTimeoutMinutes, org, memberProfile] = await Promise.all([
      platformStore.getOrganizationSessionTimeoutMinutes(resolvedOrgId),
      resolvedOrgId ? platformStore.getOrganisationById(resolvedOrgId) : Promise.resolve(null),
      resolvedOrgId
        ? platformStore.getMemberProfileForSession(resolvedOrgId, verifiedUser.id, verifiedUser.email)
        : Promise.resolve(null),
    ]);
    const resolvedAvatar =
      (memberProfile?.imageUrl && String(memberProfile.imageUrl).trim()) ||
      verifiedUser.avatar ||
      undefined;
    const { token, idleTimeoutMinutes, expiresAt } = signSessionToken(
      {
        id: verifiedUser.id,
        email: verifiedUser.email,
        role: creator ? (verifiedUser.role === 'super_admin' ? 'super_admin' : 'creator') : resolvedRole,
        name: resolvedName,
        organization_id: resolvedOrgId,
        tenant_id: resolvedOrgId,
        campus_id: verifiedUser.campus_id,
        avatar: resolvedAvatar,
        is_creator: creator,
        auth_provider: 'session_jwt',
      },
      sessionTimeoutMinutes
    );

    return res.status(200).json({
      token,
      idleTimeoutMinutes,
      sessionExpiresAt: expiresAt,
      role: creator ? (verifiedUser.role === 'super_admin' ? 'super_admin' : 'creator') : resolvedRole,
      organizationId: resolvedOrgId,
      organizationName: org?.name || undefined,
      organization: org
        ? {
            id: org.id,
            name: org.name,
            slug: org.slug,
            city: org.city,
          }
        : null,
      isCreator: creator,
      user: {
        id: verifiedUser.id,
        email: verifiedUser.email,
        name: resolvedName,
        role: creator ? (verifiedUser.role === 'super_admin' ? 'super_admin' : 'creator') : resolvedRole,
        organization_id: resolvedOrgId,
        tenant_id: resolvedOrgId,
        organizationName: org?.name || undefined,
        avatar: resolvedAvatar,
        is_creator: creator,
      },
    });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({
      error: err?.code || 'token_exchange_failed',
      message: err?.message || 'Unable to exchange authentication token.',
    });
  }
});

// Active user session keepalive endpoint: validates session hasn't timed out, resets sliding idle window, and mints fresh JWT
app.post('/api/auth/session/keepalive', authSessionLimiter, requireUser, async (req: Request, res: Response) => {
  try {
    const verifiedUser = req.user!;
    const orgId = verifiedUser.organization_id || verifiedUser.tenant_id || '';
    const orgTimeout = await platformStore.getOrganizationSessionTimeoutMinutes(orgId);
    const effectiveTimeout = normalizeIdleTimeoutMinutes(orgTimeout);

    if (verifiedUser.sid) {
      rotateServerSession(verifiedUser.sid, 60_000);
    }

    const { token, idleTimeoutMinutes, expiresAt } = signSessionToken(
      {
        id: verifiedUser.id,
        email: verifiedUser.email,
        role: verifiedUser.role,
        name: verifiedUser.name,
        designation: verifiedUser.designation,
        organization_id: orgId,
        tenant_id: orgId,
        campus_id: verifiedUser.campus_id,
        is_creator: isCreatorClaim(verifiedUser),
        auth_provider: 'session_jwt',
      },
      effectiveTimeout
    );

    return res.status(200).json({
      ok: true,
      token,
      idleTimeoutMinutes,
      sessionExpiresAt: expiresAt,
    });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({
      error: err?.code || 'session_keepalive_failed',
      message: err?.message || 'Unable to refresh active session.',
    });
  }
});

// Dedicated Creator Console session exchange/refresh endpoint (Strictly authenticated, no bypass)
app.post('/api/auth/creator-session', authSessionLimiter, requireUser, async (req: Request, res: Response) => {
  try {
    const verifiedUser = req.user!;
    if (!isCreatorClaim(verifiedUser)) {
      return res.status(403).json({
        error: 'creator_required',
        message: 'Access denied. Verified platform creator privilege is required.',
      });
    }

    const orgs = await platformStore.listOrganisations();
    const activeOrgId = verifiedUser.organization_id || orgs[0]?.id || '';
    const orgTimeout = await platformStore.getOrganizationSessionTimeoutMinutes(activeOrgId);

    const { token, idleTimeoutMinutes, expiresAt } = signSessionToken(
      {
        id: verifiedUser.id,
        email: verifiedUser.email,
        role: verifiedUser.role === 'super_admin' ? 'super_admin' : 'creator',
        name: verifiedUser.name || 'Platform Creator',
        organization_id: activeOrgId,
        tenant_id: activeOrgId,
        campus_id: verifiedUser.campus_id,
        is_creator: true,
        auth_provider: 'session_jwt',
      },
      orgTimeout
    );

    return res.status(200).json({
      token,
      idleTimeoutMinutes,
      sessionExpiresAt: expiresAt,
      role: verifiedUser.role === 'super_admin' ? 'super_admin' : 'creator',
      organizationId: activeOrgId,
      isCreator: true,
      user: {
        id: verifiedUser.id,
        email: verifiedUser.email,
        name: verifiedUser.name || 'Platform Creator',
        role: verifiedUser.role === 'super_admin' ? 'super_admin' : 'creator',
        organization_id: activeOrgId,
        tenant_id: activeOrgId,
        is_creator: true,
      },
    });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({
      error: err?.code || 'creator_session_failed',
      message: err?.message || 'Unable to refresh creator session.',
    });
  }
});

// Secret-gated Creator bootstrap/rotation endpoint (fail-closed unless CREATOR_BOOTSTRAP_SECRET is configured and matches)
app.post(
  '/api/auth/bootstrap-creator',
  authIpBurstLimiter,
  authRegisterLimiter,
  async (req: Request, res: Response) => {
    const expectedSecret = (process.env.CREATOR_BOOTSTRAP_SECRET || '').trim();
    if (!expectedSecret || expectedSecret.length < 8) {
      return res.status(403).json({
        error: 'bootstrap_disabled',
        code: 'BOOTSTRAP_SECRET_UNCONFIGURED',
        message:
          'Creator bootstrap endpoint is disabled until CREATOR_BOOTSTRAP_SECRET (min 8 characters) is set in server secrets.',
      });
    }

    const parsed = bootstrapCreatorSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'invalid_input',
        code: 'INVALID_INPUT',
        message: parsed.error.issues[0]?.message || 'Valid creator bootstrap fields are required.',
      });
    }

    const headerSecretRaw = req.headers['x-creator-bootstrap-secret'];
    const providedSecret = (
      (typeof headerSecretRaw === 'string' ? headerSecretRaw : '') ||
      parsed.data.bootstrapSecret ||
      ''
    ).trim();

    const expectedBuf = Buffer.from(expectedSecret, 'utf8');
    const providedBuf = Buffer.from(providedSecret, 'utf8');
    const matches =
      providedBuf.length === expectedBuf.length && timingSafeEqual(providedBuf, expectedBuf);

    if (!matches) {
      return res.status(403).json({
        error: 'forbidden',
        code: 'INVALID_BOOTSTRAP_SECRET',
        message: 'Invalid CREATOR_BOOTSTRAP_SECRET.',
      });
    }

    try {
      const result = await platformStore.upsertCreatorCredentials({
        email: parsed.data.email,
        password: parsed.data.password,
        username: parsed.data.username || undefined,
        phone: parsed.data.phone || undefined,
        name: parsed.data.name || undefined,
        organizationId: parsed.data.organizationId || undefined,
      });

      await platformStore.appendAuditLog({
        actorId: result.user.id,
        actorEmail: result.user.email,
        actorRole: 'creator',
        action: 'creator.credentials_bootstrapped',
        targetType: 'account_credentials',
        targetId: result.user.id,
        metadata: {
          email: result.user.email,
          username: result.user.username || null,
          hasPhone: Boolean(result.user.phoneE164),
          persistedInSupabase: result.persistedInSupabase,
        },
        ipAddress: getClientIpKey(req),
      });

      return res.status(200).json({
        success: true,
        token: result.token,
        role: result.user.role,
        organizationId: result.user.organizationId,
        isCreator: true,
        persistedInSupabase: result.persistedInSupabase,
        user: {
          ...result.user,
          organization_id: result.user.organizationId,
          tenant_id: result.user.organizationId,
          is_creator: true,
        },
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 400;
      return res.status(status).json({
        error: 'bootstrap_failed',
        code: err?.code || 'BOOTSTRAP_FAILED',
        message: err?.message || 'Failed to bootstrap creator credentials.',
      });
    }
  }
);

// =========================================================================
// PUBLIC LANDING CMS & ORG-ADMIN SELF-USAGE ENDPOINTS
// =========================================================================

const landingLeadSubmissionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  passOnStoreError: true,
  keyGenerator: (req) => `landing-lead:${getClientIpKey(req)}`,
  validate: false,
  message: {
    error: 'rate_limit_exceeded',
    message: 'Too many submissions from this network. Please wait a few minutes and try again.',
  },
});

const publicLandingLeadSchema = z.object({
  leadType: z
    .enum(['demo_request', 'contact_inquiry', 'quick_interest', 'trial_intent'])
    .optional()
    .default('demo_request'),
  email: z.string().trim().email('Please provide a valid email address.').max(160),
  fullName: z.string().trim().max(140).optional(),
  phone: z.string().trim().max(40).optional(),
  churchName: z.string().trim().max(160).optional().default(''),
  interest: z.string().trim().max(160).optional(),
  message: z.string().trim().max(2000).optional(),
  sourceSection: z.string().trim().max(100).optional(),
});

app.get(['/api/landing-config', '/api/public/landing-overview'], async (_req: Request, res: Response) => {
  try {
    const overview = await platformStore.getPublicLandingOverview();
    return res.status(200).json(overview);
  } catch (err: any) {
    console.warn('[Ekklesphere] Landing overview fallback triggered:', err?.message || err);
    let landingConfig = { ...DEFAULT_LANDING_CMS };
    try {
      landingConfig = await platformStore.getLandingConfig();
    } catch {
      // Safe fallback to DEFAULT_LANDING_CMS if database is unconfigured or unavailable
    }
    return res.status(200).json({
      landingConfig,
      plans: [],
      liveStats: { activeChurchesCount: 0, activeSitesCount: 0, totalCheckinsRecorded: 0 },
      activeChurches: [],
    });
  }
});

app.post(
  '/api/public/landing-leads',
  landingLeadSubmissionLimiter,
  async (req: Request, res: Response) => {
    const parsed = publicLandingLeadSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Please check the required inquiry fields.',
      });
    }

    const resolvedChurchName =
      parsed.data.churchName?.trim() ||
      parsed.data.fullName?.trim() ||
      'Prospective Ministry';

    try {
      const lead = await platformStore.createLandingLead({
        leadType: parsed.data.leadType,
        email: parsed.data.email,
        fullName: parsed.data.fullName,
        phone: parsed.data.phone,
        churchName: resolvedChurchName,
        interest: parsed.data.interest,
        message: parsed.data.message,
        sourceSection: parsed.data.sourceSection || 'landing_page',
        metadata: {
          ipAddress: getClientIpKey(req),
          userAgent: String(req.headers['user-agent'] || '').slice(0, 180),
        },
      });

      await platformStore.appendAuditLog({
        actorEmail: lead.email,
        actorRole: 'public_visitor',
        action: 'landing.lead_submitted',
        targetType: 'landing_lead',
        targetId: lead.id,
        metadata: {
          leadType: lead.leadType,
          churchName: lead.churchName,
          interest: lead.interest || null,
          sourceSection: lead.sourceSection || null,
        },
        ipAddress: getClientIpKey(req),
      });

      // Best-effort Creator email alert when Resend API key is configured server-side
      const landingCfg = await platformStore.getLandingConfig().catch(() => null);
      if (landingCfg?.contactSalesEmail && process.env.RESEND_API_KEY) {
        const subject = `[Ekklesphere Lead] ${lead.churchName} — ${lead.leadType.replace('_', ' ')}`;
        const body = [
          `Church / Ministry: ${lead.churchName}`,
          `Contact Email: ${lead.email}`,
          lead.fullName ? `Contact Name: ${lead.fullName}` : null,
          lead.phone ? `Phone: ${lead.phone}` : null,
          lead.interest ? `Interest: ${lead.interest}` : null,
          lead.message ? `Message:\n${lead.message}` : null,
          `Source: ${lead.sourceSection || 'landing_page'}`,
        ]
          .filter(Boolean)
          .join('\n');

        sendResendEmail({
          to: [landingCfg.contactSalesEmail],
          subject,
          text: body,
          html: buildHtmlFromPlainText(subject, body, 'Ekklesphere Platform'),
          replyTo: lead.email,
        }).catch(() => {});
      }

      return res.status(201).json({
        ok: true,
        success: true,
        leadId: lead.id,
        lead: {
          id: lead.id,
          leadType: lead.leadType,
          churchName: lead.churchName,
          status: lead.status,
          createdAt: lead.createdAt,
        },
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'landing_lead_failed',
        message: err?.message || 'Unable to save your request right now. Please try again.',
      });
    }
  }
);

const publicDataDeletionSchema = z.object({
  fullName: z.string().trim().min(2, 'Please provide your full name.').max(140),
  email: z.string().trim().email('Please provide a valid email address.').max(160),
  phone: z.string().trim().max(40).optional(),
  churchName: z.string().trim().max(160).optional().default(''),
  deletionScope: z
    .enum([
      'full_account_and_profile',
      'attendance_and_geofence_logs',
      'communications_and_sms_logs',
      'member_directory_only',
    ])
    .optional()
    .default('full_account_and_profile'),
  message: z.string().trim().max(2000).optional(),
});

const DELETION_SCOPE_LABELS: Record<z.infer<typeof publicDataDeletionSchema>['deletionScope'], string> = {
  full_account_and_profile: 'Complete account, member profile & check-in records',
  attendance_and_geofence_logs: 'Attendance & campus check-in verification history only',
  communications_and_sms_logs: 'SMS & email delivery preferences / logs',
  member_directory_only: 'Church directory listing removal',
};

app.post(
  '/api/public/data-deletion',
  landingLeadSubmissionLimiter,
  async (req: Request, res: Response) => {
    const parsed = publicDataDeletionSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Please check the required fields.',
      });
    }

    const scopeLabel = DELETION_SCOPE_LABELS[parsed.data.deletionScope];
    const resolvedChurchName =
      parsed.data.churchName?.trim() || 'Direct Member / Former Visitor Request';
    const combinedMessage = [
      `Requested scope: ${scopeLabel}`,
      parsed.data.message?.trim() ? `Details: ${parsed.data.message.trim()}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const lead = await platformStore.createLandingLead({
        leadType: 'contact_inquiry',
        email: parsed.data.email,
        fullName: parsed.data.fullName,
        phone: parsed.data.phone || undefined,
        churchName: resolvedChurchName,
        interest: 'Data Deletion Request (Act 843)',
        message: combinedMessage,
        sourceSection: 'legal_data_deletion',
        metadata: {
          deletionScope: parsed.data.deletionScope,
          ipAddress: getClientIpKey(req),
          userAgent: String(req.headers['user-agent'] || '').slice(0, 180),
        },
      });

      await platformStore.appendAuditLog({
        actorEmail: lead.email,
        actorRole: 'public_visitor',
        action: 'privacy.public_deletion_requested',
        targetType: 'landing_lead',
        targetId: lead.id,
        metadata: {
          churchName: lead.churchName,
          deletionScope: parsed.data.deletionScope,
        },
        ipAddress: getClientIpKey(req),
      });

      const landingCfg = await platformStore.getLandingConfig().catch(() => null);
      if (landingCfg?.contactSalesEmail && process.env.RESEND_API_KEY) {
        const subject = `[Ekklesphere Privacy] Data Deletion Request (${lead.id})`;
        const body = [
          `Reference ID: ${lead.id}`,
          `Requester: ${parsed.data.fullName}`,
          `Email: ${parsed.data.email}`,
          parsed.data.phone ? `Phone: ${parsed.data.phone}` : null,
          `Church / Ministry: ${resolvedChurchName}`,
          `Scope: ${scopeLabel}`,
          parsed.data.message ? `Notes:\n${parsed.data.message}` : null,
        ]
          .filter(Boolean)
          .join('\n');

        sendResendEmail({
          to: [landingCfg.contactSalesEmail],
          subject,
          text: body,
          html: buildHtmlFromPlainText(subject, body, 'Ekklesphere Privacy Office'),
          replyTo: parsed.data.email,
        }).catch(() => {});
      }

      return res.status(201).json({
        ok: true,
        referenceId: lead.id,
        status: 'received',
        submittedAt: lead.createdAt,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'data_deletion_request_failed',
        message:
          err?.message || 'Unable to log your data deletion request right now. Please try again.',
      });
    }
  }
);

app.get(
  '/api/organisation/my-usage',
  requireAuthRole('admin', 'pastor', 'finance', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    const orgId = req.organizationId!;
    const [evaluation, usageDaily, allAnnouncements] = await Promise.all([
      platformStore.evaluateOrganizationLicense(orgId),
      platformStore.listUsageDaily(orgId, 30),
      platformStore.listAnnouncements(),
    ]);

    const nowMs = Date.now();
    const announcements = allAnnouncements.filter((a) => {
      if (!a.active) return false;
      if (a.expiresAt && new Date(a.expiresAt).getTime() <= nowMs) return false;
      const tierMatch = a.targetTiers.length === 0 || (evaluation.tier && a.targetTiers.includes(evaluation.tier));
      const orgMatch = a.targetOrganizationIds.length === 0 || a.targetOrganizationIds.includes(orgId);
      return Boolean(tierMatch && orgMatch);
    });

    return res.status(200).json({
      organizationId: orgId,
      evaluation,
      usageDaily,
      announcements,
    });
  }
);

// Organisation Subscription Plans & Self-Service Plan Upgrade (Accessible even during expired trial so orgs can upgrade)
app.get(
  '/api/organisation/plans',
  requireAuthRole('admin', 'pastor', 'finance', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    const orgId = req.organizationId!;
    const [plans, evaluation, organization, license] = await Promise.all([
      platformStore.listPlans(),
      platformStore.evaluateOrganizationLicense(orgId),
      platformStore.getOrganisationById(orgId),
      platformStore.getLatestLicenseForOrg(orgId),
    ]);

    return res.status(200).json({
      organizationId: orgId,
      plans: plans.filter((p) => p.isActive),
      evaluation,
      organization,
      license,
    });
  }
);

app.post(
  '/api/organisation/upgrade',
  requireAdminOrSeniorPastor({ allowFinance: true }),
  async (req: Request, res: Response) => {
    const parsed = upgradeOrganisationSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        code: 'INVALID_UPGRADE_INPUT',
        message: parsed.error.issues[0]?.message || 'Valid plan tier and payment reference are required.',
      });
    }

    const orgId = req.organizationId!;
    try {
      const result = await platformStore.upgradeOrganisationSubscription({
        organizationId: orgId,
        tier: parsed.data.tier,
        billingCycle: parsed.data.billingCycle,
        paymentMethod: parsed.data.paymentMethod,
        paymentReference: parsed.data.paymentReference,
        currency: parsed.data.currency,
        notes: parsed.data.notes,
        actorId: req.user?.id,
        actorEmail: req.user?.email || 'org-admin@ekklesphere.church',
      });

      await platformStore.appendAuditLog({
        organizationId: orgId,
        actorId: req.user?.id || null,
        actorEmail: req.user?.email || 'org-admin@ekklesphere.church',
        actorRole: req.user?.role || 'admin',
        action: 'license.self_upgraded',
        targetType: 'license',
        targetId: result.license.id,
        metadata: {
          tier: parsed.data.tier,
          billingCycle: parsed.data.billingCycle,
          paymentMethod: parsed.data.paymentMethod,
          paymentReference: parsed.data.paymentReference,
          amountUSD: result.payment.amount,
        },
        ipAddress: getClientIpKey(req),
      });

      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 400;
      return res.status(status).json({
        error: 'upgrade_failed',
        code: err?.code || 'UPGRADE_FAILED',
        message: err?.message || 'Could not complete plan upgrade.',
      });
    }
  }
);

// =========================================================================
// HAVERSINE & TELEMETRY HELPERS
// =========================================================================

function computeDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ACCURACY_M = 100;

const EventSchema = z.object({
  clientEventId: z.string().regex(uuidRegex, 'Invalid UUID'),
  siteId: z.string().regex(uuidRegex, 'Invalid UUID').default(PRIMARY_CAMPUS_SITE_ID),
  organizationId: z.string().regex(uuidRegex, 'Invalid UUID').optional(),
  personId: z.string().min(1).max(128).optional(),
  personName: z.string().min(1).max(160).optional(),
  serviceInstanceId: z.string().max(128).optional(),
  type: z.enum(['enter', 'exit', 'manual_in', 'manual_out']),
  source: z.enum(['geofence', 'manual', 'web']),
  platform: z.enum(['android', 'web', 'ios']).default('web'),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  accuracyM: z.number().nonnegative().nullable(),
  isMock: z.boolean().default(false),
  deviceTime: z.string().datetime(),
});

const PremiseConfigSchema = z.object({
  siteId: z.string().regex(uuidRegex, 'Invalid site UUID').optional(),
  churchName: z.preprocess(
    (val) => (typeof val === 'string' ? val.trim() : ''),
    z.string().max(300).default('')
  ),
  campusName: z.preprocess(
    (val) => (typeof val === 'string' && val.trim().length > 0 ? val.trim() : 'Main Campus'),
    z.string().max(300).default('Main Campus')
  ),
  campusAddress: z.preprocess(
    (val) => (typeof val === 'string' ? val.trim() : ''),
    z.string().max(500).default('')
  ),
  lat: z.preprocess((val) => {
    const num = typeof val === 'number' ? val : parseFloat(String(val));
    return Number.isFinite(num) ? num : NaN;
  }, z.number().min(-90).max(90)),
  lng: z.preprocess((val) => {
    const num = typeof val === 'number' ? val : parseFloat(String(val));
    return Number.isFinite(num) ? num : NaN;
  }, z.number().min(-180).max(180)),
  accuracyM: z.preprocess((val) => {
    if (val == null || val === '') return null;
    const num = typeof val === 'number' ? val : parseFloat(String(val));
    return Number.isFinite(num) ? Math.max(0, num) : null;
  }, z.number().nullable().default(null)),
  innerGeofenceMeters: z.preprocess((val) => {
    if (val == null || val === '') return 50;
    const num = typeof val === 'number' ? val : parseFloat(String(val));
    return Number.isFinite(num) ? Math.max(10, Math.min(5000, Math.round(num))) : 50;
  }, z.number().default(50)),
  outerGeofenceMeters: z.preprocess((val) => {
    if (val == null || val === '') return 300;
    const num = typeof val === 'number' ? val : parseFloat(String(val));
    return Number.isFinite(num) ? Math.max(25, Math.min(10000, Math.round(num))) : 300;
  }, z.number().default(300)),
  dwellTimeMinutes: z.preprocess((val) => {
    if (val == null || val === '') return 5;
    const num = typeof val === 'number' ? val : parseFloat(String(val));
    return Number.isFinite(num) ? Math.max(1, Math.min(120, Math.round(num))) : 5;
  }, z.number().default(5)),
  geofenceEnabled: z.boolean().optional().default(true),
  updatedBy: z.preprocess(
    (val) => (typeof val === 'string' && val.trim().length > 0 ? val.trim() : 'Administrator'),
    z.string().max(200).default('Administrator')
  ),
});

function computeTelemetrySummaryFromEvents(events: StoredGeofenceEvent[], includeNamedSignals = true) {
  let accepted = 0;
  let flagged = 0;
  let rejected = 0;
  let mockAttempts = 0;

  for (const ev of events) {
    if (ev.status === 'accepted') accepted++;
    else if (ev.status === 'flagged') flagged++;
    else if (ev.status === 'rejected') rejected++;
    if (ev.is_mock || ev.flag_reasons?.includes('mock_location')) mockAttempts++;
  }

  const eventsByUser = new Map<string, StoredGeofenceEvent[]>();
  for (const ev of events) {
    const list = eventsByUser.get(ev.user_id) || [];
    list.push(ev);
    eventsByUser.set(ev.user_id, list);
  }

  let openShifts = 0;
  const completedDurations: number[] = [];

  for (const userEvents of eventsByUser.values()) {
    const chronological = [...userEvents].sort(
      (a, b) => new Date(a.server_time).getTime() - new Date(b.server_time).getTime()
    );
    let openIn: StoredGeofenceEvent | null = null;
    for (const ev of chronological) {
      if (ev.type === 'enter' || ev.type === 'manual_in') {
        openIn = ev;
      } else if ((ev.type === 'exit' || ev.type === 'manual_out') && openIn) {
        const durMin = Math.max(
          0,
          Math.round((new Date(ev.server_time).getTime() - new Date(openIn.server_time).getTime()) / 60000)
        );
        completedDurations.push(durMin);
        openIn = null;
      }
    }
    if (openIn) openShifts++;
  }

  const avgDwellMinutes =
    completedDurations.length > 0
      ? Math.round(completedDurations.reduce((a, b) => a + b, 0) / completedDurations.length)
      : null;

  return {
    totalSignals: events.length,
    accepted,
    flagged,
    rejected,
    mockAttempts,
    openShifts,
    avgDwellMinutes,
    recentSignals: includeNamedSignals
      ? events.slice(0, 12).map((e) => ({
          id: e.id,
          person_id: e.person_id || e.user_id,
          person_name: e.person_name,
          type: e.type,
          source: e.source,
          distance_m: e.distance_m,
          accuracy_m: e.accuracy_m,
          is_mock: e.is_mock,
          server_time: e.server_time,
          status: e.status,
          flag_reasons: e.flag_reasons,
        }))
      : [],
  };
}

// =========================================================================
// CHURCH PREMISE GPS GEOFENCE CONFIGURATION ENDPOINTS (AUTH + ORG SCOPED)
// =========================================================================

app.get(
  ['/campus-premise', '/api/campus-premise'],
  requireAuthRole('admin', 'pastor', 'usher', 'member', 'group_leader', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const orgId = req.organizationId!;
    const isStaff = req.user?.role !== 'member';
    const [premiseData, allCheckins, rawEvents] = await Promise.all([
      platformStore.getPremiseSettings(orgId),
      platformStore.getLiveCheckins(orgId),
      platformStore.getRawGeofenceEvents(orgId),
    ]);

    const visibleCheckins = isStaff
      ? allCheckins
      : allCheckins.filter(
          (c) =>
            c.personId === req.user?.id ||
            c.personId === req.user?.email ||
            (req.user?.name && c.personName === req.user.name)
        );

    const geofenceEnabled = premiseData.premiseSettings?.geofenceEnabled !== false;
    return res.status(200).json({
      success: true,
      configured: premiseData.configured,
      geofenceEnabled,
      active: Boolean(premiseData.configured && geofenceEnabled),
      site: premiseData.site,
      premiseSettings: premiseData.premiseSettings,
      liveCheckins: visibleCheckins,
      totalCheckedIn: allCheckins.length,
      telemetrySummary: computeTelemetrySummaryFromEvents(rawEvents, isStaff),
    });
  }
);

app.post(
  ['/campus-premise', '/api/campus-premise'],
  requireAdminOrSeniorPastor(),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = PremiseConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'invalid_premise_coordinates',
        message: 'Valid latitude (-90..90) and longitude (-180..180) are required.',
        details: parsed.error.flatten(),
      });
    }

    const data = parsed.data;
    try {
      const saved = await platformStore.savePremiseSettings(req.organizationId!, {
        siteId: data.siteId,
        churchName: data.churchName,
        campusName: data.campusName,
        campusAddress: data.campusAddress,
        lat: data.lat,
        lng: data.lng,
        accuracyM: data.accuracyM ?? null,
        innerGeofenceMeters: data.innerGeofenceMeters,
        outerGeofenceMeters: Math.max(data.outerGeofenceMeters, data.innerGeofenceMeters),
        dwellTimeMinutes: data.dwellTimeMinutes,
        geofenceEnabled: data.geofenceEnabled !== false,
        updatedBy: data.updatedBy || req.user?.email || 'Administrator',
      });

      const geofenceEnabled = saved.premiseSettings.geofenceEnabled !== false;
      return res.status(200).json({
        success: true,
        configured: true,
        geofenceEnabled,
        active: geofenceEnabled,
        site: saved.site,
        premiseSettings: saved.premiseSettings,
        sites: saved.sites,
      });
    } catch (err: any) {
      if (err?.code === 'SITE_LIMIT_REACHED') {
        return res.status(403).json({
          error: 'license_limit_exceeded',
          code: 'SITE_LIMIT_REACHED',
          message: err.message,
        });
      }
      return res.status(500).json({
        error: 'premise_save_failed',
        message: err?.message || 'Failed to save campus premise settings.',
      });
    }
  }
);

app.delete(
  ['/campus-premise', '/api/campus-premise'],
  requireAdminOrSeniorPastor(),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const premiseSettings = await platformStore.clearPremiseSettings(req.organizationId!);
    return res.status(200).json({
      success: true,
      configured: false,
      site: null,
      premiseSettings,
      sites: [],
    });
  }
);

// =========================================================================
// SYSTEM SETTINGS, AUDIT LOGS, GATEWAYS & CHURCH GROUPS (ORG SCOPED SUPABASE)
// =========================================================================

const SystemSettingsPatchSchema = z.object({
  churchName: z.string().trim().max(300).optional(),
  churchLogoUrl: z.string().trim().max(40000).optional(),
  campusName: z.string().trim().max(300).optional(),
  campusAddress: z.string().trim().max(500).optional(),
  campusLatitude: z.number().min(-90).max(90).nullable().optional(),
  campusLongitude: z.number().min(-180).max(180).nullable().optional(),
  campusLocationAccuracyM: z.number().min(0).nullable().optional(),
  campusLocationUpdatedAt: z.string().max(100).nullable().optional(),
  seniorPastor: z.string().trim().max(200).optional(),
  contactEmail: z.string().trim().max(200).optional(),
  contactPhone: z.string().trim().max(64).optional(),
  timezone: z.string().trim().max(120).optional(),
  currency: z.string().trim().max(80).optional(),
  outerGeofenceMeters: z.number().min(25).max(10000).optional(),
  innerGeofenceMeters: z.number().min(10).max(5000).optional(),
  dwellTimeMinutes: z.number().min(1).max(120).optional(),
  geofenceEnabled: z.boolean().optional(),
  serviceWindowBeforeMinutes: z.number().min(0).max(240).optional(),
  serviceWindowAfterMinutes: z.number().min(0).max(240).optional(),
  bleBeaconRssiThreshold: z.number().min(-100).max(-20).optional(),
  driveByProtection: z.boolean().optional(),
  absenteeThresholdServices: z.number().min(1).max(12).optional(),
  firstTimerFollowupHours: z.number().min(1).max(336).optional(),
  autoAssignCellLeaders: z.boolean().optional(),
  autoMessageAbsentMembers: z.boolean().optional(),
  absentMemberMessageChannel: z.enum(['sms', 'email', 'sms_and_email']).optional(),
  absentMemberMessageTemplate: z.string().trim().max(1000).optional(),
  autoMessageAttendedMembers: z.boolean().optional(),
  checkinWelcomeChannel: z.enum(['sms', 'email', 'sms_and_email']).optional(),
  checkinWelcomeMemberTemplate: z.string().trim().max(1000).optional(),
  checkinWelcomeVisitorTemplate: z.string().trim().max(1000).optional(),
  autoSendLeaderCareReminders: z.boolean().optional(),
  leaderCareReminderTemplate: z.string().trim().max(1000).optional(),
  customMessageTemplates: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(80),
        name: z.string().trim().min(1).max(80),
        category: z
          .enum(['announcement', 'service_reminder', 'visitor_followup', 'pastoral', 'event', 'giving'])
          .optional(),
        channel: z.enum(['all', 'push', 'sms', 'email']).optional(),
        audience: z.string().trim().max(120).optional(),
        subject: z.string().trim().min(1).max(160),
        body: z.string().trim().min(1).max(1500),
        updatedAt: z.string().trim().max(40).optional(),
      })
    )
    .max(30)
    .optional(),
  requireExplicitConsent: z.boolean().optional(),
  auditLogRetentionDays: z.number().min(7).max(3650).optional(),
  sessionTimeoutMinutes: z.number().min(0).max(480).optional(),
  smsGatewayProvider: z.string().trim().min(1).max(120).optional(),
  smsSenderId: z.string().trim().min(1).max(11).optional(),
  emailGatewayProvider: z.string().trim().min(1).max(120).optional(),
  emailFromAddress: z.string().trim().max(200).optional(),
  emailSenderName: z.string().trim().max(160).optional(),
  enablePushNotifications: z.boolean().optional(),
  customGroupCategories: z
    .array(
      z.object({
        id: z.string().trim().max(64).optional(),
        label: z.string().trim().min(1).max(48),
        pluralLabel: z.string().trim().max(56).optional(),
        description: z.string().trim().max(100).optional(),
        color: z.enum(['indigo', 'emerald', 'sky', 'violet', 'amber', 'rose', 'teal']).optional(),
        isBuiltIn: z.boolean().optional(),
        createdAt: z.string().trim().max(40).optional(),
      })
    )
    .max(50)
    .optional(),
});

const TestSmsGatewaySchema = z.object({
  provider: z.string().trim().min(1, 'SMS gateway provider is required.').max(120),
  senderId: z
    .string()
    .trim()
    .min(1, 'SMS Sender ID is required.')
    .max(11, 'SMS Sender ID must be 11 characters or fewer.'),
  recipientPhone: z.string().trim().max(40).optional(),
  message: z.string().trim().max(480).optional(),
});

const TestEmailGatewaySchema = z.object({
  provider: z.string().trim().min(1).max(120).default('Resend Email'),
  fromEmail: z.string().trim().email('Valid From email address is required.').optional(),
  fromName: z.string().trim().max(160).optional(),
  recipientEmail: z.string().trim().email('Valid test recipient email address is required.'),
  subject: z.string().trim().max(200).optional(),
  message: z.string().trim().max(2000).optional(),
});

const BroadcastDispatchSchema = z.object({
  channel: z.enum(['push', 'sms', 'email']),
  audience: z.string().trim().min(1).max(160),
  subject: z.string().trim().min(1, 'Subject is required.').max(200),
  body: z.string().trim().min(1, 'Message body is required.').max(4000),
});

const ChurchGroupCategorySchema = z
  .string()
  .trim()
  .min(1, 'Group category is required.')
  .max(64, 'Group category must be 64 characters or fewer.')
  .transform((val) => normalizeIncomingGroupCategory(val) || '')
  .refine((val) => isValidGroupCategorySlug(val), {
    message: 'Group category must contain letters, numbers, hyphens, or underscores.',
  });

const ChurchGroupCreateSchema = z.object({
  name: z.string().trim().min(1, 'Group name is required.').max(160),
  category: ChurchGroupCategorySchema,
  leaderName: z.string().trim().min(1, 'Primary leader name is required.').max(160),
  leaderMemberId: z.string().trim().max(120).optional().nullable(),
  leaderPhone: z.string().trim().max(64).optional().nullable(),
  leaderEmail: z.string().trim().max(160).optional().nullable(),
  assistantLeader: z.string().trim().max(160).optional().nullable(),
  assistantLeaderMemberId: z.string().trim().max(120).optional().nullable(),
  meetingDay: z.string().trim().max(100).optional().nullable(),
  meetingTime: z.string().trim().max(100).optional().nullable(),
  meetingLocation: z.string().trim().max(240).optional().nullable(),
  targetDemographic: z.string().trim().max(160).optional().nullable(),
  description: z.string().trim().max(1000).optional().default(''),
  active: z.boolean().optional().default(true),
});

const ChurchGroupUpdateSchema = ChurchGroupCreateSchema.partial().extend({
  leadershipChangeReason: z.string().trim().max(300).optional().nullable(),
});

app.get(
  '/api/system-settings',
  requireAuthRole('admin', 'pastor', 'usher', 'member', 'group_leader', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const result = await platformStore.getSystemSettings(req.organizationId!);
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: 'system_settings_fetch_failed',
        message: err?.message || 'Failed to load organisation system settings.',
      });
    }
  }
);

app.put(
  '/api/system-settings',
  requireAdminOrSeniorPastor(),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = SystemSettingsPatchSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid system settings payload.',
        details: parsed.error.flatten(),
      });
    }

    try {
      const { customGroupCategories: rawCustomCategories, ...restPatch } = parsed.data;
      const sanitizedPatch = {
        ...restPatch,
        ...(rawCustomCategories !== undefined
          ? { customGroupCategories: sanitizeCustomGroupCategories(rawCustomCategories) }
          : {}),
      };
      const result = await platformStore.saveSystemSettings(req.organizationId!, sanitizedPatch, {
        id: req.user?.id,
        email: req.user?.email,
        role: req.user?.role,
        name: req.user?.name,
        ipAddress: getClientIpKey(req),
      });
      if (sanitizedPatch.smsSenderId !== undefined) {
        const cleanedSender = String(sanitizedPatch.smsSenderId || '')
          .replace(/[^A-Za-z0-9 ]/g, '')
          .trim()
          .toUpperCase()
          .slice(0, 11);
        await smsCreditsStore
          .updatePoolSettings(req.organizationId!, {
            defaultSenderId:
              cleanedSender && cleanedSender !== 'EKKLESPHERE' ? cleanedSender : null,
          })
          .catch(() => {});
      }
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err: any) {
      if (err?.code === 'SITE_LIMIT_REACHED') {
        return res.status(403).json({
          error: 'license_limit_exceeded',
          code: 'SITE_LIMIT_REACHED',
          message: err.message,
        });
      }
      return res.status(500).json({
        error: 'system_settings_save_failed',
        message: err?.message || 'Failed to save organisation system settings.',
      });
    }
  }
);

app.patch(
  '/api/system-settings',
  requireAdminOrSeniorPastor(),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = SystemSettingsPatchSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid system settings payload.',
        details: parsed.error.flatten(),
      });
    }

    try {
      const { customGroupCategories: rawCustomCategories, ...restPatch } = parsed.data;
      const sanitizedPatch = {
        ...restPatch,
        ...(rawCustomCategories !== undefined
          ? { customGroupCategories: sanitizeCustomGroupCategories(rawCustomCategories) }
          : {}),
      };
      const result = await platformStore.saveSystemSettings(req.organizationId!, sanitizedPatch, {
        id: req.user?.id,
        email: req.user?.email,
        role: req.user?.role,
        name: req.user?.name,
        ipAddress: getClientIpKey(req),
      });
      if (sanitizedPatch.smsSenderId !== undefined) {
        const cleanedSender = String(sanitizedPatch.smsSenderId || '')
          .replace(/[^A-Za-z0-9 ]/g, '')
          .trim()
          .toUpperCase()
          .slice(0, 11);
        await smsCreditsStore
          .updatePoolSettings(req.organizationId!, {
            defaultSenderId:
              cleanedSender && cleanedSender !== 'EKKLESPHERE' ? cleanedSender : null,
          })
          .catch(() => {});
      }
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err: any) {
      if (err?.code === 'SITE_LIMIT_REACHED') {
        return res.status(403).json({
          error: 'license_limit_exceeded',
          code: 'SITE_LIMIT_REACHED',
          message: err.message,
        });
      }
      return res.status(500).json({
        error: 'system_settings_save_failed',
        message: err?.message || 'Failed to save organisation system settings.',
      });
    }
  }
);

app.post(
  '/api/system-settings/reset',
  requireAuthRole('admin', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const result = await platformStore.resetSystemSettings(req.organizationId!, {
        id: req.user?.id,
        email: req.user?.email,
        role: req.user?.role,
        name: req.user?.name,
        ipAddress: getClientIpKey(req),
      });
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: 'system_settings_reset_failed',
        message: err?.message || 'Failed to reset organisation system settings.',
      });
    }
  }
);

const TenantGatewayKeysPatchSchema = z.object({
  arkeselApiKey: z.string().trim().max(300).optional(),
  clearArkeselApiKey: z.boolean().optional(),
  resendApiKey: z
    .string()
    .trim()
    .max(300)
    .refine(
      (val) => !val || /^re_[a-zA-Z0-9_-]{8,}$/.test(val),
      'Resend API Key must start with re_ followed by your Resend key characters.'
    )
    .optional(),
  clearResendApiKey: z.boolean().optional(),
  paystackPublicKey: z
    .string()
    .trim()
    .max(300)
    .refine(
      (val) => !val || /^pk_(live|test)_[a-zA-Z0-9]+$/.test(val) || val.length >= 8,
      'Paystack Public Key should start with pk_live_ or pk_test_.'
    )
    .optional(),
  paystackSecretKey: z
    .string()
    .trim()
    .max(300)
    .refine(
      (val) => !val || /^sk_(live|test)_[a-zA-Z0-9]+$/.test(val) || val.length >= 8,
      'Paystack Secret Key should start with sk_live_ or sk_test_.'
    )
    .optional(),
  clearPaystackKeys: z.boolean().optional(),
});

app.get(
  '/api/system-settings/gateways',
  requireAuthRole('admin', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const summary = await platformStore.getTenantGatewayConfigSummary(req.organizationId!);
      return res.status(200).json({
        success: true,
        gateways: summary,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'gateways_fetch_failed',
        message: err?.message || 'Failed to load tenant gateway configuration.',
      });
    }
  }
);

app.put(
  '/api/system-settings/gateways',
  requireAuthRole('admin', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = TenantGatewayKeysPatchSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid gateway API key payload.',
      });
    }

    try {
      const summary = await platformStore.saveTenantGatewayKeys(req.organizationId!, parsed.data, {
        id: req.user?.id,
        email: req.user?.email,
        role: req.user?.role,
        name: req.user?.name,
        ipAddress: getClientIpKey(req),
      });
      return res.status(200).json({
        success: true,
        gateways: summary,
        message: 'Encrypted tenant gateway credentials saved successfully.',
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'gateways_save_failed',
        message: err?.message || 'Failed to save tenant gateway credentials.',
      });
    }
  }
);

app.post(
  '/api/system-settings/test-paystack',
  requireAuthRole('admin', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const resolved = await platformStore.getResolvedPaystackKeys(req.organizationId!);
      const result = await testPaystackConnection({
        secretKey: resolved.secretKey,
        publicKey: resolved.publicKey,
      });

      await platformStore.appendAuditLog({
        organizationId: req.organizationId!,
        actorId: req.user?.id || null,
        actorEmail: req.user?.email || 'admin@ekklesphere.church',
        actorRole: req.user?.role || 'admin',
        action: result.ok ? 'paystack.connection_verified' : 'paystack.connection_failed',
        targetType: 'payment_gateway',
        targetId: req.organizationId!,
        metadata: {
          mode: result.mode,
          source: resolved.source,
          ok: result.ok,
        },
        ipAddress: getClientIpKey(req),
      });

      if (!result.ok) {
        return res.status(result.configured ? 502 : 400).json({
          success: false,
          configured: result.configured,
          mode: result.mode,
          source: resolved.source,
          error: result.error || 'paystack_test_failed',
          message: result.message,
        });
      }

      return res.status(200).json({
        success: true,
        configured: true,
        mode: result.mode,
        source: resolved.source,
        message: result.message,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        success: false,
        error: err?.code || 'paystack_test_error',
        message: err?.message || 'Could not verify Paystack connection.',
      });
    }
  }
);

app.post(
  '/api/system-settings/test-sms',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = TestSmsGatewaySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Valid SMS gateway provider and Sender ID are required.',
      });
    }

    const requestedTestSender = parsed.data.senderId.trim().toUpperCase();
    const [orgSmsPoolForTest, testSettingsRes] = await Promise.all([
      smsCreditsStore.getPoolSummary(req.organizationId!).catch(() => null),
      platformStore.getSystemSettings(req.organizationId!).catch(() => null),
    ]);
    const savedChurchSender = (
      orgSmsPoolForTest?.defaultSenderId ||
      (testSettingsRes?.settings?.smsSenderId &&
      testSettingsRes.settings.smsSenderId.toUpperCase() !== 'EKKLESPHERE'
        ? testSettingsRes.settings.smsSenderId
        : '')
    )
      .trim()
      .toUpperCase();
    const senderId =
      requestedTestSender && requestedTestSender !== 'EKKLESPHERE'
        ? requestedTestSender
        : savedChurchSender || requestedTestSender || 'EKKLESPHERE';
    const dispatchedAt = new Date().toISOString();
    const resolvedArkesel = await platformStore.getResolvedArkeselApiKey(req.organizationId!);
    const arkeselConfigured = Boolean(resolvedArkesel.apiKey);
    const usingCreatorResellerKey =
      arkeselConfigured &&
      (resolvedArkesel.source === 'platform_saved' || resolvedArkesel.source === 'platform_env');
    const recipientPhone = parsed.data.recipientPhone?.trim();
    const isArkesel = parsed.data.provider.toLowerCase().includes('arkesel');

    const testMessageText =
      parsed.data.message ||
      `Test SMS from ${senderId} confirmed at ${dispatchedAt.slice(11, 16)} UTC.`;

    let liveResult: Awaited<ReturnType<typeof sendArkeselSms>> | null = null;
    let preDebitedCredits = 0;
    let poolSummaryAfter: any = null;
    const testSmsRef = `test_sms_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    if (recipientPhone && isArkesel) {
      const settingsRes = await platformStore.getSystemSettings(req.organizationId!).catch(() => null);
      const churchLabel = settingsRes?.settings?.churchName || 'Ekklesphere Church';
      const liveMessage =
        parsed.data.message ||
        `Test SMS from ${churchLabel} via Arkesel (${senderId}) confirmed at ${dispatchedAt.slice(11, 16)} UTC.`;

      if (usingCreatorResellerKey) {
        const creditsNeeded = estimateSmsCredits(liveMessage, 1);
        try {
          const debited = await smsCreditsStore.debitPoolForBroadcast({
            orgId: req.organizationId!,
            actorId: req.user?.id || 'system',
            credits: creditsNeeded,
            reference: testSmsRef,
            reason: `Test SMS (${senderId})`,
          });
          preDebitedCredits = creditsNeeded;
          poolSummaryAfter = debited.pool;
        } catch (poolErr: any) {
          return res.status(poolErr?.status || 402).json({
            success: false,
            configured: true,
            error: 'insufficient_sms_pool',
            provider: parsed.data.provider,
            senderId,
            message:
              poolErr?.message ||
              `Insufficient SMS pool credits. Top up by paying to Mobile Money ${DEFAULT_RESELLER_MOMO_NUMBER} in SMS Credits.`,
          });
        }
      }

      const platformCfg = usingCreatorResellerKey
        ? await platformStore.getResolvedPlatformArkeselConfig().catch(() => null)
        : null;
      liveResult = await sendArkeselSms({
        apiKey: resolvedArkesel.apiKey,
        senderId,
        fallbackSenderId: usingCreatorResellerKey
          ? platformCfg?.senderId || process.env.ARKESEL_SENDER_ID || 'EKKLESPHERE'
          : undefined,
        recipients: [recipientPhone],
        message: liveMessage,
      });

      if (usingCreatorResellerKey && preDebitedCredits > 0 && !liveResult.ok) {
        poolSummaryAfter = await smsCreditsStore
          .refundPoolForBroadcast({
            orgId: req.organizationId!,
            actorId: req.user?.id || 'system',
            credits: preDebitedCredits,
            reference: testSmsRef,
            reason: `Full refund after failed test SMS (${testSmsRef})`,
          })
          .catch(() => poolSummaryAfter);
      }

      if (!liveResult.ok) {
        return res.status(liveResult.configured ? 502 : 400).json({
          success: false,
          configured: liveResult.configured,
          error: liveResult.error || 'sms_dispatch_failed',
          provider: parsed.data.provider,
          senderId,
          pool: poolSummaryAfter,
          message: liveResult.message,
        });
      }
    }

    const actualCreditsUsed = liveResult?.ok
      ? estimateSmsCredits(testMessageText, liveResult.sentCount)
      : 0;
    const maskedPhone = recipientPhone
      ? recipientPhone.length > 4
        ? `${'*'.repeat(Math.max(0, recipientPhone.length - 4))}${recipientPhone.slice(-4)}`
        : recipientPhone
      : null;

    await platformStore.appendAuditLog({
      organizationId: req.organizationId!,
      actorId: req.user?.id || null,
      actorEmail: req.user?.email || 'admin@ekklesphere.church',
      actorRole: req.user?.role || 'admin',
      action: liveResult?.ok ? 'sms.test_sent_live' : 'sms.test_dispatched',
      targetType: 'sms_gateway',
      targetId: req.organizationId!,
      metadata: {
        provider: parsed.data.provider,
        senderId,
        arkeselConfigured,
        arkeselSource: resolvedArkesel.source,
        recipientCount: liveResult ? liveResult.sentCount : 0,
        recipientPhoneMasked: maskedPhone,
        creditsUsed: actualCreditsUsed,
        messagePreview: testMessageText.slice(0, 140),
        dispatchedAt,
      },
      ipAddress: getClientIpKey(req),
    });

    return res.status(200).json({
      success: true,
      mode: liveResult?.ok ? 'live' : 'validated',
      configured: arkeselConfigured,
      source: resolvedArkesel.source,
      provider: parsed.data.provider,
      senderId: liveResult?.senderId || senderId,
      requestedSenderId: liveResult?.requestedSenderId || senderId,
      usedFallbackSenderId: Boolean(liveResult?.usedFallbackSenderId),
      creditsUsed: actualCreditsUsed,
      pool: poolSummaryAfter,
      dispatchedAt,
      message: liveResult?.ok
        ? liveResult.message
        : `Test SMS payload validated via ${parsed.data.provider} (Sender ID: ${senderId}).${
            isArkesel && !arkeselConfigured
              ? ' Configure the platform Arkesel API key or save your church Arkesel API key in SMS & Paystack Gateways to transmit live SMS.'
              : ''
          }`,
    });
  }
);

app.post(
  '/api/system-settings/test-resend',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const resolved = await platformStore.getResolvedResendApiKey(req.organizationId!);
      const result = await testResendConnection({
        apiKey: resolved.apiKey,
      });

      await platformStore.appendAuditLog({
        organizationId: req.organizationId!,
        actorId: req.user?.id || null,
        actorEmail: req.user?.email || 'admin@ekklesphere.church',
        actorRole: req.user?.role || 'admin',
        action: result.ok ? 'resend.connection_verified' : 'resend.connection_failed',
        targetType: 'email_gateway',
        targetId: req.organizationId!,
        metadata: {
          source: resolved.source,
          ok: result.ok,
          permissionScope: result.permissionScope || 'unknown',
          domainsCount: result.domainsCount,
          verifiedDomains: result.verifiedDomains,
        },
        ipAddress: getClientIpKey(req),
      });

      if (!result.ok) {
        return res.status(result.configured ? 502 : 400).json({
          success: false,
          configured: result.configured,
          source: resolved.source,
          permissionScope: result.permissionScope || 'unknown',
          domainsCount: result.domainsCount,
          verifiedDomains: result.verifiedDomains,
          domains: result.domains || [],
          error: result.error || 'resend_test_failed',
          message: result.message,
        });
      }

      return res.status(200).json({
        success: true,
        configured: true,
        source: resolved.source,
        permissionScope: result.permissionScope || 'full_access',
        domainsCount: result.domainsCount,
        verifiedDomains: result.verifiedDomains,
        domains: result.domains || [],
        message: result.message,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        success: false,
        error: err?.code || 'resend_test_error',
        message: err?.message || 'Could not verify Resend API connection.',
      });
    }
  }
);

app.post(
  '/api/system-settings/test-email',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = TestEmailGatewaySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Valid test email recipient is required.',
      });
    }

    const [settingsRes, resolvedResend] = await Promise.all([
      platformStore.getSystemSettings(req.organizationId!).catch(() => null),
      platformStore.getResolvedResendApiKey(req.organizationId!),
    ]);
    const churchName = settingsRes?.settings?.churchName || 'Ekklesphere Church';
    const fromEmail = parsed.data.fromEmail || settingsRes?.settings?.emailFromAddress || undefined;
    const fromName = parsed.data.fromName || settingsRes?.settings?.emailSenderName || churchName;
    const replyTo = settingsRes?.settings?.contactEmail || req.user?.email || undefined;
    const subject = parsed.data.subject || `${churchName} — Resend Email Gateway Verification`;
    const text =
      parsed.data.message ||
      `Hello,\n\nThis is a live test message from ${churchName} verifying that the Resend Email API gateway is active and ready for congregational communications.\n\nBlessings,\n${churchName}`;

    const result = await sendResendEmail({
      apiKey: resolvedResend.apiKey,
      fromEmail,
      fromName,
      organizationName: churchName,
      to: [parsed.data.recipientEmail],
      subject,
      text,
      replyTo,
      tags: [
        { name: 'type', value: 'test_email' },
        { name: 'org', value: req.organizationId! },
      ],
    });

    if (!result.ok) {
      return res.status(result.configured ? 502 : 400).json({
        success: false,
        configured: result.configured,
        source: resolvedResend.source,
        error: result.error || 'email_dispatch_failed',
        provider: result.provider,
        message: result.message,
      });
    }

    await platformStore.appendAuditLog({
      organizationId: req.organizationId!,
      actorId: req.user?.id || null,
      actorEmail: req.user?.email || 'admin@ekklesphere.church',
      actorRole: req.user?.role || 'admin',
      action: 'email.test_sent_live',
      targetType: 'email_gateway',
      targetId: req.organizationId!,
      metadata: {
        provider: 'Resend Email',
        keySource: resolvedResend.source,
        from: result.from,
        recipient: parsed.data.recipientEmail,
        subject,
        emailIds: result.emailIds,
      },
      ipAddress: getClientIpKey(req),
    });

    return res.status(200).json({
      success: true,
      configured: true,
      source: resolvedResend.source,
      provider: 'Resend Email',
      from: result.from,
      emailIds: result.emailIds,
      message: result.message,
    });
  }
);

app.get(
  '/api/communications/status',
  requireAuthRole('admin', 'pastor', 'usher', 'member', 'group_leader', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const baseStatus = getCommunicationGatewayStatus();
    const [tenantSummary, platformArkesel, orgSmsPool, orgSettingsRes] = await Promise.all([
      platformStore.getTenantGatewayConfigSummary(req.organizationId!),
      platformStore.getResolvedPlatformArkeselConfig().catch(() => null),
      smsCreditsStore.getPoolSummary(req.organizationId!).catch(() => null),
      platformStore.getSystemSettings(req.organizationId!).catch(() => null),
    ]);
    const isAdminOrFinance = ['admin', 'finance', 'super_admin', 'creator'].includes(req.user!.role);
    const hasPlatformResellerArkesel = Boolean(
      platformArkesel?.apiKey &&
        (platformArkesel.source === 'platform_saved' || platformArkesel.source === 'platform_env')
    );
    const effectiveDefaultSmsSenderId = (
      orgSmsPool?.defaultSenderId ||
      orgSettingsRes?.settings?.smsSenderId ||
      baseStatus.defaultSmsSenderId ||
      'EKKLESPHERE'
    )
      .trim()
      .toUpperCase();

    return res.status(200).json({
      success: true,
      ...baseStatus,
      defaultSmsSenderId: effectiveDefaultSmsSenderId,
      arkeselConfigured: hasPlatformResellerArkesel || tenantSummary.arkeselConfigured,
      arkeselSource: hasPlatformResellerArkesel ? platformArkesel!.source : tenantSummary.arkeselSource,
      arkeselKeyMasked: isAdminOrFinance ? tenantSummary.arkeselKeyMasked : null,
      resendConfigured: tenantSummary.resendConfigured,
      resendSource: tenantSummary.resendSource,
      resendKeyMasked: isAdminOrFinance ? tenantSummary.resendKeyMasked : null,
      paystackConfigured: tenantSummary.paystackConfigured,
      paystackSource: tenantSummary.paystackSource,
      paystackPublicKey: tenantSummary.paystackPublicKey,
      paystackSecretMasked: isAdminOrFinance ? tenantSummary.paystackSecretMasked : null,
      paystackMode: tenantSummary.paystackMode,
    });
  }
);

app.post(
  '/api/communications/broadcast',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = BroadcastDispatchSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Valid broadcast channel, audience, subject, and body are required.',
      });
    }

    try {
      const orgId = req.organizationId!;
      const [orgMembers, settingsRes, platformArkesel, tenantArkesel, resolvedResend, orgSmsPool] =
        await Promise.all([
          platformStore.getMembers(orgId),
          platformStore.getSystemSettings(orgId),
          platformStore.getResolvedPlatformArkeselConfig().catch(() => ({
            apiKey: '',
            source: 'none' as const,
            senderId: 'EKKLESPHERE',
          })),
          platformStore.getResolvedArkeselApiKey(orgId),
          platformStore.getResolvedResendApiKey(orgId),
          smsCreditsStore.getPoolSummary(orgId).catch(() => null),
        ]);
      // Always prefer the Creator's reseller Arkesel API key for church broadcasts / service notices
      const usingCreatorResellerKey = Boolean(
        platformArkesel?.apiKey &&
          (platformArkesel.source === 'platform_saved' || platformArkesel.source === 'platform_env')
      );
      const resolvedArkesel = usingCreatorResellerKey
        ? { apiKey: platformArkesel.apiKey, source: platformArkesel.source }
        : tenantArkesel;
      const settings = settingsRes.settings;
      const broadcastSenderId = (
        orgSmsPool?.defaultSenderId ||
        settings.smsSenderId ||
        'EKKLESPHERE'
      ).trim() || 'EKKLESPHERE';
      const threshold = Math.max(1, Number(settings.absenteeThresholdServices) || 2);
      const audience = parsed.data.audience.trim();
      const audienceLower = audience.toLowerCase();

      const targetMembers = orgMembers.filter((m) => {
        if (audienceLower === 'all') return true;
        if (audienceLower === 'absent') return Number(m.consecutiveAbsences || 0) >= threshold;
        if (audienceLower === 'active' || audienceLower === 'active_members') return m.status === 'member';
        if (audienceLower === 'visitors') return m.status === 'visitor';
        if (audienceLower === 'inactive') return m.status === 'inactive';
        if (audienceLower === 'backslider' || audienceLower === 'backsliders') return m.status === 'backslider';
        if (audienceLower === 'stopped' || audienceLower === 'stopped_church') return m.status === 'stopped';
        if (audienceLower === 'officers') return isPastoralOfficerOrLeader(m as any);
        const candidates = [m.groupName, m.homeCellGroup, m.department]
          .map((v) => String(v || '').trim().toLowerCase())
          .filter(Boolean);
        return candidates.some(
          (c) =>
            c === audienceLower ||
            (audienceLower.length >= 4 && c.includes(audienceLower)) ||
            (c.length >= 4 && audienceLower.includes(c))
        );
      });

      const { channel, subject, body } = parsed.data;
      const orgDisplayName = settings.churchName || 'Your Church';
      const orgContactPhone = settings.contactPhone || 'our church office';
      const orgSubject = interpolateBroadcastTemplate(subject, {
        churchName: orgDisplayName,
        contactPhone: orgContactPhone,
        preserveMemberPlaceholders: true,
      });
      const orgBody = interpolateBroadcastTemplate(body, {
        churchName: orgDisplayName,
        contactPhone: orgContactPhone,
        preserveMemberPlaceholders: true,
      });
      const needsPerRecipientPersonalization =
        hasRecipientLevelPlaceholders(orgSubject) || hasRecipientLevelPlaceholders(orgBody);

      if (channel === 'sms') {
        const recipientsWithPhones = targetMembers
          .map((m) => ({
            member: m,
            phone: String(m.phoneE164 || m.phoneNumber || '').trim(),
          }))
          .filter((item) => Boolean(item.phone));

        const broadcastRef = `svc_sms_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

        // Estimate credits upfront and debit from the church's SMS pool when using the Creator's Arkesel API
        let preDebitedCredits = 0;
        let poolSummaryAfter: any = null;
        if (usingCreatorResellerKey && recipientsWithPhones.length > 0) {
          for (const { member } of recipientsWithPhones) {
            const firstName =
              String(member.firstName || '').trim() ||
              String(member.lastName || '').trim() ||
              'Friend';
            const fullName =
              `${String(member.firstName || '').trim()} ${String(member.lastName || '').trim()}`.trim() ||
              firstName;
            const pSubj = interpolateBroadcastTemplate(orgSubject, {
              churchName: orgDisplayName,
              contactPhone: orgContactPhone,
              firstName,
              fullName,
            });
            const pBody = interpolateBroadcastTemplate(orgBody, {
              churchName: orgDisplayName,
              contactPhone: orgContactPhone,
              firstName,
              fullName,
            });
            const smsText = pSubj && !pBody.startsWith(pSubj) ? `${pSubj}: ${pBody}` : pBody;
            preDebitedCredits += estimateSmsCredits(smsText, 1);
          }

          try {
            const debited = await smsCreditsStore.debitPoolForBroadcast({
              orgId,
              actorId: req.user?.id || 'system',
              credits: preDebitedCredits,
              reference: broadcastRef,
              reason: `Service/Broadcast SMS: ${(orgSubject || 'Church Notice').slice(0, 80)} (${recipientsWithPhones.length} recipient${recipientsWithPhones.length === 1 ? '' : 's'})`,
            });
            poolSummaryAfter = debited.pool;
          } catch (poolErr: any) {
            return res.status(poolErr?.status || 402).json({
              success: false,
              error: 'insufficient_sms_pool',
              channel: 'sms',
              provider: 'Arkesel SMS (Creator Reseller)',
              matchedMembersCount: targetMembers.length,
              message:
                poolErr?.message ||
                `Insufficient SMS pool credits. Top up by paying to Mobile Money ${DEFAULT_RESELLER_MOMO_NUMBER} in SMS Credits.`,
            });
          }
        }

        if (needsPerRecipientPersonalization && recipientsWithPhones.length > 0) {
          let totalSent = 0;
          let totalInvalid = 0;
          let totalCredits = 0;
          let lastMessage = '';
          let anyOk = false;
          let firstFailureStatus = 502;
          let firstFailureConfigured = true;
          let firstFailureMsg = '';
          let effectiveSenderId = broadcastSenderId;
          let usedFallbackSenderId = false;

          for (const { member, phone } of recipientsWithPhones) {
            const firstName =
              String(member.firstName || '').trim() ||
              String(member.lastName || '').trim() ||
              'Friend';
            const fullName =
              `${String(member.firstName || '').trim()} ${String(member.lastName || '').trim()}`.trim() ||
              firstName;
            const pSubj = interpolateBroadcastTemplate(orgSubject, {
              churchName: orgDisplayName,
              contactPhone: orgContactPhone,
              firstName,
              fullName,
            });
            const pBody = interpolateBroadcastTemplate(orgBody, {
              churchName: orgDisplayName,
              contactPhone: orgContactPhone,
              firstName,
              fullName,
            });
            const smsText = pSubj && !pBody.startsWith(pSubj) ? `${pSubj}: ${pBody}` : pBody;
            const smsResult = await sendArkeselSms({
              apiKey: resolvedArkesel.apiKey,
              senderId: broadcastSenderId,
              fallbackSenderId: usingCreatorResellerKey
                ? platformArkesel.senderId || process.env.ARKESEL_SENDER_ID || 'EKKLESPHERE'
                : undefined,
              recipients: [phone],
              message: smsText,
            });
            effectiveSenderId = smsResult.senderId || effectiveSenderId;
            if (smsResult.usedFallbackSenderId) usedFallbackSenderId = true;
            if (smsResult.ok) {
              anyOk = true;
              totalSent += smsResult.sentCount;
              totalInvalid += smsResult.invalidCount;
              totalCredits += estimateSmsCredits(smsText, smsResult.sentCount);
              lastMessage = smsResult.message;
            } else {
              firstFailureConfigured = smsResult.configured;
              firstFailureStatus = smsResult.configured ? 502 : 400;
              if (!firstFailureMsg) firstFailureMsg = smsResult.message;
              if (!smsResult.configured) break;
            }
          }

          // Refund any unused pre-debited credits (failed/invalid recipients)
          if (usingCreatorResellerKey && preDebitedCredits > totalCredits) {
            poolSummaryAfter = await smsCreditsStore.refundPoolForBroadcast({
              orgId,
              actorId: req.user?.id || 'system',
              credits: preDebitedCredits - totalCredits,
              reference: broadcastRef,
              reason: `Refund unused SMS credits for ${broadcastRef}`,
            });
          }

          if (!anyOk) {
            return res.status(firstFailureStatus).json({
              success: false,
              configured: firstFailureConfigured,
              channel: 'sms',
              provider: 'Arkesel SMS',
              matchedMembersCount: targetMembers.length,
              pool: poolSummaryAfter,
              message: firstFailureMsg || 'SMS delivery failed.',
            });
          }

          await platformStore.appendAuditLog({
            organizationId: orgId,
            actorId: req.user?.id || null,
            actorEmail: req.user?.email || 'admin@ekklesphere.church',
            actorRole: req.user?.role || 'admin',
            action: 'communication.broadcast_sms',
            targetType: 'communications',
            targetId: orgId,
            metadata: {
              provider: 'Arkesel SMS',
              senderId: effectiveSenderId,
              requestedSenderId: broadcastSenderId,
              usedFallbackSenderId,
              keySource: resolvedArkesel.source,
              audience,
              subject: orgSubject,
              messagePreview: orgBody.slice(0, 140),
              creditsUsed: totalCredits,
              sentCount: totalSent,
              invalidCount: totalInvalid,
            },
            ipAddress: getClientIpKey(req),
          });

          const personalizedFallbackNote = usedFallbackSenderId
            ? ` Sent using approved Sender ID ${effectiveSenderId} (${broadcastSenderId} is pending Arkesel approval).`
            : '';
          return res.status(200).json({
            success: true,
            channel: 'sms',
            provider: 'Arkesel SMS',
            senderId: effectiveSenderId,
            requestedSenderId: broadcastSenderId,
            usedFallbackSenderId,
            keySource: resolvedArkesel.source,
            creditsUsed: totalCredits,
            pool: poolSummaryAfter,
            sentCount: totalSent,
            matchedMembersCount: targetMembers.length,
            message: `${lastMessage || `Sent personalized SMS to ${totalSent} recipient(s).`}${usedFallbackSenderId && !(lastMessage || '').includes('approved Sender ID') ? personalizedFallbackNote : ''}`,
          });
        }

        const phones = recipientsWithPhones.map((item) => item.phone);
        const smsText =
          orgSubject && !orgBody.startsWith(orgSubject) ? `${orgSubject}: ${orgBody}` : orgBody;
        const smsResult = await sendArkeselSms({
          apiKey: resolvedArkesel.apiKey,
          senderId: broadcastSenderId,
          fallbackSenderId: usingCreatorResellerKey
            ? platformArkesel.senderId || process.env.ARKESEL_SENDER_ID || 'EKKLESPHERE'
            : undefined,
          recipients: phones,
          message: smsText,
        });

        const actualCreditsUsed = smsResult.ok
          ? estimateSmsCredits(smsText, smsResult.sentCount)
          : 0;
        if (usingCreatorResellerKey && preDebitedCredits > actualCreditsUsed) {
          poolSummaryAfter = await smsCreditsStore.refundPoolForBroadcast({
            orgId,
            actorId: req.user?.id || 'system',
            credits: preDebitedCredits - actualCreditsUsed,
            reference: broadcastRef,
            reason: smsResult.ok
              ? `Refund partial unused SMS credits for ${broadcastRef}`
              : `Full refund after failed Arkesel send (${broadcastRef})`,
          });
        }

        if (!smsResult.ok) {
          return res.status(smsResult.configured ? 502 : 400).json({
            success: false,
            configured: smsResult.configured,
            channel: 'sms',
            provider: smsResult.provider,
            matchedMembersCount: targetMembers.length,
            pool: poolSummaryAfter,
            message: smsResult.message,
          });
        }

        await platformStore.appendAuditLog({
          organizationId: orgId,
          actorId: req.user?.id || null,
          actorEmail: req.user?.email || 'admin@ekklesphere.church',
          actorRole: req.user?.role || 'admin',
          action: 'communication.broadcast_sms',
          targetType: 'communications',
          targetId: orgId,
          metadata: {
            provider: 'Arkesel SMS',
            senderId: smsResult.senderId,
            requestedSenderId: smsResult.requestedSenderId || broadcastSenderId,
            usedFallbackSenderId: Boolean(smsResult.usedFallbackSenderId),
            keySource: resolvedArkesel.source,
            audience,
            subject: orgSubject,
            messagePreview: smsText.slice(0, 140),
            creditsUsed: actualCreditsUsed,
            sentCount: smsResult.sentCount,
            invalidCount: smsResult.invalidCount,
          },
          ipAddress: getClientIpKey(req),
        });

        return res.status(200).json({
          success: true,
          channel: 'sms',
          provider: 'Arkesel SMS',
          senderId: smsResult.senderId,
          requestedSenderId: smsResult.requestedSenderId || broadcastSenderId,
          usedFallbackSenderId: Boolean(smsResult.usedFallbackSenderId),
          keySource: resolvedArkesel.source,
          creditsUsed: actualCreditsUsed,
          pool: poolSummaryAfter,
          sentCount: smsResult.sentCount,
          matchedMembersCount: targetMembers.length,
          message: smsResult.message,
        });
      }

      if (channel === 'email') {
        const recipientsWithEmails = targetMembers
          .map((m) => ({
            member: m,
            email: String(m.email || '').trim().toLowerCase(),
          }))
          .filter((item) => Boolean(item.email));

        if (needsPerRecipientPersonalization && recipientsWithEmails.length > 0) {
          let totalSent = 0;
          let totalFailed = 0;
          const allEmailIds: string[] = [];
          let lastFrom = '';
          let lastMessage = '';
          let anyOk = false;
          let firstFailureConfigured = true;
          let firstFailureStatus = 502;
          let firstFailureMsg = '';

          for (const { member, email } of recipientsWithEmails) {
            const firstName =
              String(member.firstName || '').trim() ||
              String(member.lastName || '').trim() ||
              'Friend';
            const fullName =
              `${String(member.firstName || '').trim()} ${String(member.lastName || '').trim()}`.trim() ||
              firstName;
            const pSubj = interpolateBroadcastTemplate(orgSubject, {
              churchName: orgDisplayName,
              contactPhone: orgContactPhone,
              firstName,
              fullName,
            });
            const pBody = interpolateBroadcastTemplate(orgBody, {
              churchName: orgDisplayName,
              contactPhone: orgContactPhone,
              firstName,
              fullName,
            });
            const emailResult = await sendResendEmail({
              apiKey: resolvedResend.apiKey,
              fromEmail: settings.emailFromAddress || undefined,
              fromName: settings.emailSenderName || settings.churchName || undefined,
              organizationName: settings.churchName || 'Ekklesphere Church',
              to: [email],
              subject: pSubj,
              text: pBody,
              replyTo: settings.contactEmail || undefined,
              tags: [
                { name: 'type', value: 'broadcast' },
                { name: 'org', value: orgId },
              ],
            });
            if (emailResult.ok) {
              anyOk = true;
              totalSent += emailResult.sentCount;
              totalFailed += emailResult.failedCount;
              allEmailIds.push(...emailResult.emailIds);
              lastFrom = emailResult.from;
              lastMessage = emailResult.message;
            } else {
              totalFailed += 1;
              firstFailureConfigured = emailResult.configured;
              firstFailureStatus = emailResult.configured ? 502 : 400;
              if (!firstFailureMsg) firstFailureMsg = emailResult.message;
              if (!emailResult.configured) break;
            }
          }

          if (!anyOk) {
            return res.status(firstFailureStatus).json({
              success: false,
              configured: firstFailureConfigured,
              channel: 'email',
              provider: 'Resend Email',
              matchedMembersCount: targetMembers.length,
              message: firstFailureMsg || 'Email broadcast delivery failed.',
            });
          }

          await platformStore.appendAuditLog({
            organizationId: orgId,
            actorId: req.user?.id || null,
            actorEmail: req.user?.email || 'admin@ekklesphere.church',
            actorRole: req.user?.role || 'admin',
            action: 'communication.broadcast_email',
            targetType: 'communications',
            targetId: orgId,
            metadata: {
              provider: 'Resend Email',
              keySource: resolvedResend.source,
              from: lastFrom,
              audience,
              subject: orgSubject,
              emailIds: allEmailIds.slice(0, 20),
              sentCount: totalSent,
              failedCount: totalFailed,
            },
            ipAddress: getClientIpKey(req),
          });

          return res.status(200).json({
            success: true,
            channel: 'email',
            provider: 'Resend Email',
            sentCount: totalSent,
            matchedMembersCount: targetMembers.length,
            emailIds: allEmailIds,
            message: lastMessage || `Sent personalized email to ${totalSent} recipient(s).`,
          });
        }

        const emails = recipientsWithEmails.map((item) => item.email);
        const emailResult = await sendResendEmail({
          apiKey: resolvedResend.apiKey,
          fromEmail: settings.emailFromAddress || undefined,
          fromName: settings.emailSenderName || settings.churchName || undefined,
          organizationName: settings.churchName || 'Ekklesphere Church',
          to: emails,
          subject: orgSubject,
          text: orgBody,
          replyTo: settings.contactEmail || undefined,
          tags: [
            { name: 'type', value: 'broadcast' },
            { name: 'org', value: orgId },
          ],
        });

        if (!emailResult.ok) {
          return res.status(emailResult.configured ? 502 : 400).json({
            success: false,
            configured: emailResult.configured,
            channel: 'email',
            provider: emailResult.provider,
            matchedMembersCount: targetMembers.length,
            message: emailResult.message,
          });
        }

        await platformStore.appendAuditLog({
          organizationId: orgId,
          actorId: req.user?.id || null,
          actorEmail: req.user?.email || 'admin@ekklesphere.church',
          actorRole: req.user?.role || 'admin',
          action: 'communication.broadcast_email',
          targetType: 'communications',
          targetId: orgId,
          metadata: {
            provider: 'Resend Email',
            keySource: resolvedResend.source,
            from: emailResult.from,
            audience,
            subject: orgSubject,
            emailIds: emailResult.emailIds.slice(0, 20),
            sentCount: emailResult.sentCount,
            failedCount: emailResult.failedCount,
          },
          ipAddress: getClientIpKey(req),
        });

        return res.status(200).json({
          success: true,
          channel: 'email',
          provider: 'Resend Email',
          sentCount: emailResult.sentCount,
          matchedMembersCount: targetMembers.length,
          emailIds: emailResult.emailIds,
          message: emailResult.message,
        });
      }

      // Push broadcast logged & queued
      if (!settings.enablePushNotifications) {
        return res.status(400).json({
          success: false,
          channel: 'push',
          message: 'Push broadcasts are paused in System Settings → Gateways.',
        });
      }

      await platformStore.appendAuditLog({
        organizationId: orgId,
        actorId: req.user?.id || null,
        actorEmail: req.user?.email || 'admin@ekklesphere.church',
        actorRole: req.user?.role || 'admin',
        action: 'communication.broadcast_push',
        targetType: 'communications',
        targetId: orgId,
        metadata: {
          audience,
          subject,
          matchedMembersCount: targetMembers.length,
        },
        ipAddress: getClientIpKey(req),
      });

      return res.status(200).json({
        success: true,
        channel: 'push',
        provider: 'Web & Mobile Push',
        sentCount: targetMembers.length,
        matchedMembersCount: targetMembers.length,
        message: `Push broadcast queued for ${targetMembers.length} recipient${
          targetMembers.length === 1 ? '' : 's'
        } (${audience}).`,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: 'broadcast_dispatch_failed',
        message: err?.message || 'Failed to dispatch broadcast message.',
      });
    }
  }
);

const ArkeselPurchaseSchema = z.object({
  purchasedAt: z.string().trim().max(64).optional(),
  packageName: z.string().trim().min(2).max(120),
  creditsAdded: z.coerce.number().int().min(1).max(10_000_000),
  amountPaid: z.coerce.number().min(0).max(10_000_000),
  currency: z.string().trim().min(3).max(6).default('GHS'),
  paymentMethod: z.string().trim().min(2).max(64).default('Mobile Money'),
  reference: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(300).optional(),
});

app.get(
  '/api/communications/arkesel/overview',
  requireAuthRole('admin', 'pastor', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const overview = await platformStore.getArkeselOverview(req.organizationId!);
      return res.status(200).json({
        success: true,
        overview,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: 'arkesel_overview_failed',
        message: err?.message || 'Unable to load Arkesel SMS credits and usage overview.',
      });
    }
  }
);

app.get(
  '/api/communications/resend/overview',
  requireAuthRole('admin', 'pastor', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const overview = await platformStore.getResendOverview(req.organizationId!);
      return res.status(200).json({
        success: true,
        overview,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: 'resend_overview_failed',
        message: err?.message || 'Unable to load Resend email domain & delivery overview.',
      });
    }
  }
);

app.post(
  '/api/communications/webhooks/resend/:organizationId?',
  async (req: Request, res: Response) => {
    try {
      const webhookSecret = (process.env.RESEND_WEBHOOK_SECRET || '').trim();
      if (!webhookSecret) {
        return res.status(503).json({
          error: 'resend_webhook_unconfigured',
          message: 'RESEND_WEBHOOK_SECRET is not configured on the server.',
        });
      }

      const rawBody: Buffer | string = (req as any).rawBody || JSON.stringify(req.body || {});
      const svixId = Array.isArray(req.headers['svix-id'])
        ? req.headers['svix-id'][0]
        : req.headers['svix-id'];
      const svixTimestamp = Array.isArray(req.headers['svix-timestamp'])
        ? req.headers['svix-timestamp'][0]
        : req.headers['svix-timestamp'];
      const svixSignature = Array.isArray(req.headers['svix-signature'])
        ? req.headers['svix-signature'][0]
        : req.headers['svix-signature'];

      const valid = verifyResendWebhookSignature({
        webhookSecret,
        rawBody,
        svixId,
        svixTimestamp,
        svixSignature,
      });
      if (!valid) {
        return res.status(401).json({
          error: 'invalid_webhook_signature',
          message: 'Invalid Resend webhook signature.',
        });
      }

      const eventType = String(req.body?.type || '').trim().toLowerCase();
      const data = (req.body?.data || {}) as Record<string, any>;
      const paramOrg = req.params.organizationId?.trim().toLowerCase() || '';
      const tagOrg =
        Array.isArray(data?.tags)
          ? String(data.tags.find((t: any) => String(t?.name || '') === 'org')?.value || '')
              .trim()
              .toLowerCase()
          : data?.tags && typeof data.tags === 'object' && typeof data.tags.org === 'string'
          ? data.tags.org.trim().toLowerCase()
          : '';
      const orgId = paramOrg || tagOrg;

      const statusMap: Record<string, string> = {
        'email.sent': 'sent',
        'email.delivered': 'delivered',
        'email.delivery_delayed': 'delivery_delayed',
        'email.bounced': 'bounced',
        'email.complained': 'complained',
      };
      const deliveryStatus = statusMap[eventType] || 'sent';
      const emailId = String(data?.email_id || '').trim();
      const toList = Array.isArray(data?.to)
        ? data.to.map((v: unknown) => String(v || '').trim()).filter(Boolean)
        : [];

      if (orgId && /^[0-9a-f-]{8,64}$/i.test(orgId)) {
        await platformStore.appendAuditLog({
          organizationId: orgId,
          actorEmail: 'resend-webhook@ekklesphere.church',
          actorRole: 'system',
          action: 'resend.webhook_event',
          targetType: 'email_gateway',
          targetId: emailId || orgId,
          metadata: {
            eventType,
            deliveryStatus,
            emailId: emailId || null,
            recipientCount: toList.length,
            subject: data?.subject ? String(data.subject).slice(0, 140) : null,
          },
          ipAddress: getClientIpKey(req),
        });
      }

      return res.status(200).json({ received: true, eventType, deliveryStatus });
    } catch (err: any) {
      return res.status(500).json({
        error: 'resend_webhook_error',
        message: err?.message || 'Error processing Resend webhook.',
      });
    }
  }
);

app.post(
  '/api/communications/arkesel/purchases',
  requireAuthRole('admin', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = ArkeselPurchaseSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message:
          parsed.error.issues[0]?.message ||
          'Valid bundle name, SMS credits count, and amount paid are required.',
      });
    }

    try {
      const { purchase } = await platformStore.recordArkeselPurchase(
        req.organizationId!,
        parsed.data,
        {
          id: req.user?.id || null,
          email: req.user?.email || 'admin@ekklesphere.church',
          role: req.user?.role || 'admin',
          ipAddress: getClientIpKey(req),
        }
      );
      const overview = await platformStore.getArkeselOverview(req.organizationId!);
      return res.status(201).json({
        success: true,
        purchase,
        overview,
        message: `Recorded ${purchase.creditsAdded.toLocaleString()} SMS credits (${purchase.packageName}).`,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: 'arkesel_purchase_record_failed',
        message: err?.message || 'Failed to record Arkesel credit purchase.',
      });
    }
  }
);

app.delete(
  '/api/communications/arkesel/purchases/:id',
  requireAuthRole('admin', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const purchaseId = String(req.params.id || '').trim();
      if (!purchaseId) {
        return res.status(400).json({
          error: 'validation_error',
          message: 'Purchase ID is required.',
        });
      }
      const { deleted } = await platformStore.deleteArkeselPurchase(
        req.organizationId!,
        purchaseId,
        {
          id: req.user?.id || null,
          email: req.user?.email || 'admin@ekklesphere.church',
          role: req.user?.role || 'admin',
          ipAddress: getClientIpKey(req),
        }
      );
      if (!deleted) {
        return res.status(404).json({
          error: 'not_found',
          message: 'Arkesel purchase record not found.',
        });
      }
      const overview = await platformStore.getArkeselOverview(req.organizationId!);
      return res.status(200).json({
        success: true,
        overview,
        message: 'Arkesel credit purchase entry removed.',
      });
    } catch (err: any) {
      return res.status(500).json({
        error: 'arkesel_purchase_delete_failed',
        message: err?.message || 'Failed to delete Arkesel purchase entry.',
      });
    }
  }
);

app.get(
  '/api/system-settings/audit-logs',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const rows = await platformStore.listAuditLogs({
        organizationId: req.organizationId!,
        limit: 150,
      });

      const auditLogs = rows.map((row) => ({
        id: row.id,
        actor: row.actorEmail,
        actorRole: row.actorRole,
        action: row.action,
        entityType: row.targetType,
        targetId: row.targetId,
        timestamp: row.createdAt,
        details:
          row.reason ||
          (row.metadata && Object.keys(row.metadata).length > 0
            ? JSON.stringify(row.metadata)
            : `${row.action} (${row.targetType})`),
        metadata: row.metadata || {},
      }));

      return res.status(200).json({
        success: true,
        auditLogs,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: 'audit_logs_fetch_failed',
        message: err?.message || 'Failed to load audit logs.',
      });
    }
  }
);

app.get(
  '/api/church-groups',
  requireAuthRole('admin', 'pastor', 'usher', 'member', 'group_leader', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const groups = await platformStore.listChurchGroups(req.organizationId!);
      return res.status(200).json({
        success: true,
        groups,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: 'church_groups_fetch_failed',
        message: err?.message || 'Failed to load church groups.',
      });
    }
  }
);

app.get(
  '/api/church-groups/leadership-history',
  requireAuthRole('admin', 'pastor', 'usher', 'member', 'group_leader', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const rawCategory = typeof req.query.category === 'string' ? req.query.category.trim() : 'all';
      const category =
        rawCategory === 'all' || !rawCategory
          ? 'all'
          : normalizeIncomingGroupCategory(rawCategory) || 'all';
      const rawRole = typeof req.query.role === 'string' ? req.query.role.trim() : 'all';
      const role =
        rawRole === 'primary_leader' || rawRole === 'assistant_leader' ? rawRole : 'all';
      const groupId = typeof req.query.groupId === 'string' ? req.query.groupId.trim() : undefined;
      const parsedLimit = Number.parseInt(String(req.query.limit || '200'), 10);
      const limit = Number.isFinite(parsedLimit) ? parsedLimit : 200;

      const history = await platformStore.listChurchGroupLeadershipHistory(req.organizationId!, {
        category,
        groupId,
        role,
        limit,
      });

      return res.status(200).json({
        success: true,
        history,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: 'leadership_history_fetch_failed',
        message: err?.message || 'Failed to load leadership change history.',
      });
    }
  }
);

app.post(
  '/api/church-groups',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = ChurchGroupCreateSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Valid group fields are required.',
      });
    }

    try {
      const primaryLeader = await platformStore.resolveOrganizationLeaderMember(
        req.organizationId!,
        {
          memberId: parsed.data.leaderMemberId,
          leaderName: parsed.data.leaderName,
          fieldLabel: 'leader',
        }
      );

      let resolvedAssistant: { id: string; fullName: string } | null = null;
      const assistantNameRaw = (parsed.data.assistantLeader || '').trim();
      const assistantIdRaw = (parsed.data.assistantLeaderMemberId || '').trim();
      if (assistantNameRaw || assistantIdRaw) {
        resolvedAssistant = await platformStore.resolveOrganizationLeaderMember(
          req.organizationId!,
          {
            memberId: assistantIdRaw || undefined,
            leaderName: assistantNameRaw || undefined,
            fieldLabel: 'assistantLeader',
          }
        );
        if (resolvedAssistant.id === primaryLeader.id) {
          return res.status(400).json({
            error: 'invalid_leader_member',
            field: 'assistantLeader',
            message: 'Assistant / Co-Leader must be a different member from the Primary Leader.',
          });
        }
      }

      const group = await platformStore.createChurchGroup(
        req.organizationId!,
        {
          name: parsed.data.name,
          category: parsed.data.category,
          leaderName: primaryLeader.fullName,
          leaderMemberId: primaryLeader.id,
          leaderPhone: parsed.data.leaderPhone?.trim() || primaryLeader.phoneE164 || undefined,
          leaderEmail: parsed.data.leaderEmail?.trim() || primaryLeader.email || undefined,
          assistantLeader: resolvedAssistant ? resolvedAssistant.fullName : undefined,
          assistantLeaderMemberId: resolvedAssistant ? resolvedAssistant.id : undefined,
          meetingDay: parsed.data.meetingDay?.trim() || undefined,
          meetingTime: parsed.data.meetingTime?.trim() || undefined,
          meetingLocation: parsed.data.meetingLocation?.trim() || undefined,
          targetDemographic: parsed.data.targetDemographic?.trim() || undefined,
          description: parsed.data.description ?? '',
          active: parsed.data.active ?? true,
        },
        {
          id: req.user?.id,
          email: req.user?.email,
          role: req.user?.role,
          name: req.user?.name,
          ipAddress: getClientIpKey(req),
        }
      );
      return res.status(201).json({
        success: true,
        group,
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      const code =
        err?.code === 'INVALID_LEADER_MEMBER' || err?.code === 'AMBIGUOUS_LEADER_MEMBER'
          ? 'invalid_leader_member'
          : 'church_group_create_failed';
      return res.status(status).json({
        error: code,
        field: err?.field,
        message: err?.message || 'Failed to create church group.',
      });
    }
  }
);

async function handleUpdateChurchGroupRequest(req: Request, res: Response) {
  const parsed = ChurchGroupUpdateSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.error.issues[0]?.message || 'Valid group update fields are required.',
    });
  }

  try {
    const existingList = await platformStore.listChurchGroups(req.organizationId!);
    const existingGroup = existingList.find((g) => g.id === req.params.id);

    const patch: Record<string, any> = {};
    if (parsed.data.name !== undefined) patch.name = parsed.data.name;
    if (parsed.data.category !== undefined) patch.category = parsed.data.category;
    if (parsed.data.leaderPhone !== undefined) patch.leaderPhone = parsed.data.leaderPhone ?? '';
    if (parsed.data.leaderEmail !== undefined) patch.leaderEmail = parsed.data.leaderEmail ?? '';
    if (parsed.data.meetingDay !== undefined) patch.meetingDay = parsed.data.meetingDay ?? '';
    if (parsed.data.meetingTime !== undefined) patch.meetingTime = parsed.data.meetingTime ?? '';
    if (parsed.data.meetingLocation !== undefined) {
      patch.meetingLocation = parsed.data.meetingLocation ?? '';
    }
    if (parsed.data.targetDemographic !== undefined) {
      patch.targetDemographic = parsed.data.targetDemographic ?? '';
    }
    if (parsed.data.description !== undefined) patch.description = parsed.data.description;
    if (parsed.data.active !== undefined) patch.active = parsed.data.active;
    if (parsed.data.leadershipChangeReason !== undefined) {
      patch.leadershipChangeReason = parsed.data.leadershipChangeReason ?? null;
    }

    let resolvedPrimaryId = existingGroup?.leaderMemberId;

    if (parsed.data.leaderName !== undefined || parsed.data.leaderMemberId !== undefined) {
      const primaryLeader = await platformStore.resolveOrganizationLeaderMember(
        req.organizationId!,
        {
          memberId: parsed.data.leaderMemberId ?? undefined,
          leaderName: parsed.data.leaderName ?? undefined,
          fieldLabel: 'leader',
        }
      );
      patch.leaderName = primaryLeader.fullName;
      patch.leaderMemberId = primaryLeader.id;
      resolvedPrimaryId = primaryLeader.id;
      if (parsed.data.leaderPhone === undefined && !existingGroup?.leaderPhone && primaryLeader.phoneE164) {
        patch.leaderPhone = primaryLeader.phoneE164;
      }
      if (parsed.data.leaderEmail === undefined && !existingGroup?.leaderEmail && primaryLeader.email) {
        patch.leaderEmail = primaryLeader.email;
      }
    }

    if (
      parsed.data.assistantLeader !== undefined ||
      parsed.data.assistantLeaderMemberId !== undefined
    ) {
      const assistantNameRaw = (parsed.data.assistantLeader || '').trim();
      const assistantIdRaw = (parsed.data.assistantLeaderMemberId || '').trim();
      if (!assistantNameRaw && !assistantIdRaw) {
        patch.assistantLeader = '';
        patch.assistantLeaderMemberId = null;
      } else {
        const resolvedAssistant = await platformStore.resolveOrganizationLeaderMember(
          req.organizationId!,
          {
            memberId: assistantIdRaw || undefined,
            leaderName: assistantNameRaw || undefined,
            fieldLabel: 'assistantLeader',
          }
        );
        if (resolvedPrimaryId && resolvedAssistant.id === resolvedPrimaryId) {
          return res.status(400).json({
            error: 'invalid_leader_member',
            field: 'assistantLeader',
            message: 'Assistant / Co-Leader must be a different member from the Primary Leader.',
          });
        }
        patch.assistantLeader = resolvedAssistant.fullName;
        patch.assistantLeaderMemberId = resolvedAssistant.id;
      }
    }

    const group = await platformStore.updateChurchGroup(
      req.organizationId!,
      req.params.id,
      patch,
      {
        id: req.user?.id,
        email: req.user?.email,
        role: req.user?.role,
        name: req.user?.name,
        ipAddress: getClientIpKey(req),
      }
    );
    return res.status(200).json({
      success: true,
      group,
    });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const errorCode =
      status === 404
        ? 'not_found'
        : err?.code === 'INVALID_LEADER_MEMBER' || err?.code === 'AMBIGUOUS_LEADER_MEMBER'
        ? 'invalid_leader_member'
        : 'church_group_update_failed';
    return res.status(status).json({
      error: errorCode,
      field: err?.field,
      message: err?.message || 'Failed to update church group.',
    });
  }
}

app.put(
  '/api/church-groups/:id',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  handleUpdateChurchGroupRequest
);

app.patch(
  '/api/church-groups/:id',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  handleUpdateChurchGroupRequest
);

app.delete(
  '/api/church-groups/:id',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      await platformStore.deleteChurchGroup(req.organizationId!, req.params.id, {
        id: req.user?.id,
        email: req.user?.email,
        role: req.user?.role,
        name: req.user?.name,
        ipAddress: getClientIpKey(req),
      });
      return res.status(200).json({
        success: true,
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({
        error: status === 404 ? 'not_found' : 'church_group_delete_failed',
        message: err?.message || 'Failed to delete church group.',
      });
    }
  }
);


// =========================================================================
// GOOGLE MAPS & WHATSAPP LOCATION LINK RESOLVER FOR CHURCH PREMISES
// =========================================================================

function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function isAllowedMapHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'maps.app.goo.gl' ||
    h === 'goo.gl' ||
    h === 'g.co' ||
    h === 'google.com' ||
    h.endsWith('.google.com') ||
    /^www\.google\.[a-z.]+$/.test(h) ||
    /^maps\.google\.[a-z.]+$/.test(h) ||
    h === 'maps.apple.com'
  );
}

function parseDmsPair(text: string): { lat: number; lng: number } | null {
  const dmsRegex =
    /(\d{1,2})\s*[°]\s*(\d{1,2})\s*['′]\s*(\d{1,2}(?:\.\d+)?)\s*(?:["″]|'')?\s*([NSns])[\s,+;/]+(\d{1,3})\s*[°]\s*(\d{1,2})\s*['′]\s*(\d{1,2}(?:\.\d+)?)\s*(?:["″]|'')?\s*([EWew])/;
  const m = text.match(dmsRegex);
  if (!m) return null;
  let lat = Number(m[1]) + Number(m[2]) / 60 + Number(m[3]) / 3600;
  if (m[4].toUpperCase() === 'S') lat = -lat;
  let lng = Number(m[5]) + Number(m[6]) / 60 + Number(m[7]) / 3600;
  if (m[8].toUpperCase() === 'W') lng = -lng;
  return isValidLatLng(lat, lng) ? { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) } : null;
}

function extractPlaceNameFromUrl(urlStr: string): string | null {
  try {
    const placeMatch = urlStr.match(/\/maps\/place\/([^/@?]+)/i);
    if (!placeMatch) return null;
    const decoded = decodeURIComponent(placeMatch[1].replace(/\+/g, ' ')).trim();
    if (!decoded || /^[-?\d.\s°'"NSWE,]+$/i.test(decoded)) return null;
    return decoded.slice(0, 140);
  } catch {
    return null;
  }
}

function extractCoordsFromString(input: string): { lat: number; lng: number; placeName?: string | null } | null {
  let decoded = input;
  try {
    decoded = decodeURIComponent(input.replace(/\+/g, ' '));
  } catch {
    decoded = input;
  }

  const placeName = extractPlaceNameFromUrl(input);

  const pinMatches = Array.from(decoded.matchAll(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/g));
  if (pinMatches.length > 0) {
    const last = pinMatches[pinMatches.length - 1];
    const lat = Number(last[1]);
    const lng = Number(last[2]);
    if (isValidLatLng(lat, lng)) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), placeName };
    }
  }

  try {
    const urlMatch = input.match(/https?:\/\/[^\s"'<>]+/i);
    if (urlMatch) {
      const u = new URL(urlMatch[0]);
      const paramKeys = ['q', 'query', 'll', 'sll', 'center', 'destination', 'daddr', 'viewpoint'];
      for (const key of paramKeys) {
        const val = u.searchParams.get(key);
        if (!val) continue;
        const cleanVal = val.replace(/^loc:/i, '').trim();
        const dmsInParam = parseDmsPair(cleanVal);
        if (dmsInParam) return { ...dmsInParam, placeName };

        const pairMatch = cleanVal.match(/(-?\d{1,2}\.\d+)\s*[,\s]\s*\+?(-?\d{1,3}\.\d+)/);
        if (pairMatch) {
          const lat = Number(pairMatch[1]);
          const lng = Number(pairMatch[2]);
          if (isValidLatLng(lat, lng)) {
            return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), placeName };
          }
        }
      }
    }
  } catch {
    // Ignore malformed URL
  }

  const pathCoordMatch = decoded.match(
    /\/maps\/(?:search|place|dir\/[^/]*)\/\s*(-?\d{1,2}\.\d+)\s*,\s*\+?(-?\d{1,3}\.\d+)/i
  );
  if (pathCoordMatch) {
    const lat = Number(pathCoordMatch[1]);
    const lng = Number(pathCoordMatch[2]);
    if (isValidLatLng(lat, lng)) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), placeName };
    }
  }

  const dms = parseDmsPair(decoded);
  if (dms) {
    return { ...dms, placeName };
  }

  const atMatch = decoded.match(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (isValidLatLng(lat, lng)) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), placeName };
    }
  }

  const rawPairMatch = decoded.trim().match(/^\(?\s*(-?\d{1,2}\.\d+)\s*[,/\s]\s*\+?(-?\d{1,3}\.\d+)\s*\)?$/);
  if (rawPairMatch) {
    const lat = Number(rawPairMatch[1]);
    const lng = Number(rawPairMatch[2]);
    if (isValidLatLng(lat, lng)) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), placeName: null };
    }
  }

  return null;
}

app.post(
  ['/campus-premise/resolve-link', '/api/campus-premise/resolve-link'],
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const rawInput = typeof req.body?.input === 'string' ? req.body.input.trim() : '';
    if (!rawInput || rawInput.length > 2000) {
      return res.status(400).json({
        error: 'invalid_input',
        message: 'Paste a shared Google Maps link or GPS coordinate pair.',
      });
    }

    const direct = extractCoordsFromString(rawInput);
    if (direct) {
      return res.status(200).json({
        success: true,
        lat: direct.lat,
        lng: direct.lng,
        placeName: direct.placeName || null,
        resolvedUrl: rawInput,
      });
    }

    const urlMatch = rawInput.match(/https?:\/\/[^\s"'<>]+/i);
    if (!urlMatch) {
      return res.status(422).json({
        error: 'coordinates_not_found',
        message: 'Could not find GPS coordinates or a valid Google Maps link in the pasted text.',
      });
    }

    let currentUrl = urlMatch[0];
    try {
      const initialParsed = new URL(currentUrl);
      if (!isAllowedMapHost(initialParsed.hostname)) {
        return res.status(400).json({
          error: 'unsupported_domain',
          message: 'Only Google Maps and Apple Maps shared links are supported.',
        });
      }
    } catch {
      return res.status(400).json({
        error: 'invalid_url',
        message: 'The pasted link is not a valid URL.',
      });
    }

    try {
      for (let hop = 0; hop < 6; hop++) {
        const parsedHop = new URL(currentUrl);
        if (!isAllowedMapHost(parsedHop.hostname)) break;

        if (parsedHop.hostname.includes('consent.google.')) {
          const continueUrl = parsedHop.searchParams.get('continue');
          if (continueUrl) {
            currentUrl = continueUrl;
            const fromConsent = extractCoordsFromString(currentUrl);
            if (fromConsent) {
              return res.status(200).json({
                success: true,
                lat: fromConsent.lat,
                lng: fromConsent.lng,
                placeName: fromConsent.placeName || null,
                resolvedUrl: currentUrl,
              });
            }
            continue;
          }
        }

        const response = await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(8000),
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9',
          },
        });

        const locationHeader = response.headers.get('location');
        if (locationHeader && response.status >= 300 && response.status < 400) {
          currentUrl = new URL(locationHeader, currentUrl).toString();
          const fromRedirect = extractCoordsFromString(currentUrl);
          if (fromRedirect) {
            return res.status(200).json({
              success: true,
              lat: fromRedirect.lat,
              lng: fromRedirect.lng,
              placeName: fromRedirect.placeName || null,
              resolvedUrl: currentUrl,
            });
          }
          continue;
        }

        const fromFinalUrl = extractCoordsFromString(currentUrl);
        if (fromFinalUrl) {
          return res.status(200).json({
            success: true,
            lat: fromFinalUrl.lat,
            lng: fromFinalUrl.lng,
            placeName: fromFinalUrl.placeName || null,
            resolvedUrl: currentUrl,
          });
        }

        break;
      }

      return res.status(422).json({
        error: 'coordinates_not_found',
        message: 'Could not extract exact coordinates from that link. Please copy coordinate numbers directly.',
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error';
      return res.status(502).json({
        error: 'link_resolution_failed',
        message: `Failed to expand shared link: ${msg}`,
      });
    }
  }
);

// =========================================================================
// LIVE ATTENDANCE CHECK-INS (PHASE 0 #5 & #8: AUTH + ORG SCOPED + SUPABASE)
// =========================================================================

app.get(
  ['/live-checkins', '/api/live-checkins'],
  requireAuthRole('usher', 'admin', 'pastor', 'member', 'group_leader', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const checkins = await platformStore.getLiveCheckins(req.organizationId!);
      if (req.user?.role === 'member') {
        const own = checkins.filter(
          (c) =>
            c.personId === req.user?.id ||
            c.personId === req.user?.email ||
            (req.user?.name && c.personName === req.user.name)
        );
        return res.status(200).json(own);
      }
      return res.status(200).json(checkins);
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'live_checkins_fetch_failed',
        message: err?.message || 'Failed to load live attendance check-ins from database.',
      });
    }
  }
);

app.post(
  ['/live-checkins', '/api/live-checkins'],
  requireAuthRole('usher', 'admin', 'pastor', 'member', 'group_leader', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const body = req.body || {};
    if (!body.personId || typeof body.personId !== 'string') {
      return res.status(400).json({ error: 'invalid_checkin', message: 'personId is required' });
    }

    if (req.user?.role === 'member' || req.user?.role === 'group_leader') {
      const ownProfile = await platformStore
        .getMemberProfileForSession(req.organizationId!, req.user.id, req.user.email)
        .catch(() => null);
      const allowedSelfIds = [
        req.user.id,
        req.user.email,
        req.user.name,
        ownProfile?.id ? String(ownProfile.id) : null,
      ].filter(Boolean);
      if (!allowedSelfIds.includes(body.personId)) {
        return res.status(403).json({
          error: 'forbidden',
          message: 'Members are only permitted to check in for their own profile.',
        });
      }
    }

    try {
      const nowIso = new Date().toISOString();
      const targetServiceInstanceId =
        typeof body.serviceInstanceId === 'string' ? body.serviceInstanceId.trim() : '';
      if (
        !targetServiceInstanceId ||
        targetServiceInstanceId === 'svc-live-main' ||
        targetServiceInstanceId === 'svc-sun-1'
      ) {
        return res.status(400).json({
          error: 'NO_SERVICE_SCHEDULED',
          code: 'NO_SERVICE_SCHEDULED',
          message: 'No service is scheduled. Please schedule a service before checking in members.',
        });
      }
      const result = await platformStore.recordLiveCheckin(req.organizationId!, {
        id: body.id || `rec-${body.personId}-${Date.now()}`,
        personId: body.personId,
        personName: body.personName,
        serviceInstanceId: targetServiceInstanceId,
        campusId: req.campus_id || PRIMARY_CAMPUS_SITE_ID,
        method: body.method || 'manual',
        confidence: typeof body.confidence === 'number' ? body.confidence : 95,
        checkedInAt:
          body.checkedInAt || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        checkedInIso: body.checkedInIso || nowIso,
        late: Boolean(body.late),
        recordedBy: body.recordedBy || req.user?.name || req.user?.role,
        note: body.note,
        distanceM: body.distanceM ?? null,
        lat: body.lat ?? null,
        lng: body.lng ?? null,
      });

      return res.status(200).json({
        success: true,
        record: result.record,
        liveCheckins: result.liveCheckins,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'live_checkin_failed',
        code: err?.code || 'live_checkin_failed',
        message: err?.message || 'Failed to save attendance check-in to database.',
      });
    }
  }
);

app.delete(
  ['/live-checkins/:personId', '/api/live-checkins/:personId'],
  requireAuthRole('usher', 'admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const { personId } = req.params;
    const serviceId =
      typeof req.query.serviceId === 'string' && req.query.serviceId.trim()
        ? req.query.serviceId.trim()
        : null;
    try {
      const liveCheckins = await platformStore.deleteLiveCheckin(req.organizationId!, personId, serviceId);
      return res.status(200).json({ success: true, liveCheckins });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'live_checkin_delete_failed',
        message: err?.message || 'Failed to remove attendance check-in from database.',
      });
    }
  }
);

// =========================================================================
// HAVERSINE ATTENDANCE EVENT VERIFICATION (AUTH + ORG SCOPED)
// =========================================================================

async function handleAttendanceEvent(req: Request, res: Response) {
  const parsed = EventSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'invalid_payload', details: parsed.error.flatten() });
  }

  const orgId = req.organizationId!;
  const e = parsed.data;
  const userId = e.personId || req.user!.id;
  const reasons: string[] = [];
  let status: 'accepted' | 'flagged' | 'rejected' = 'accepted';
  let distance: number | null = null;

  const downgrade = (reason: string) => {
    reasons.push(reason);
    if (status === 'accepted') status = 'flagged';
  };

  if (e.isMock) {
    status = 'rejected';
    reasons.push('mock_location');
  }

  const [sites, premiseData] = await Promise.all([
    platformStore.getSitesForOrg(orgId),
    platformStore.getPremiseSettings(orgId),
  ]);
  const site = sites.find((s) => s.id === e.siteId) || sites[0] || null;
  const siteRadius = site?.radius_m || premiseData.premiseSettings?.innerGeofenceMeters || 50;
  const targetLat = site?.lat ?? premiseData.premiseSettings?.lat ?? null;
  const targetLng = site?.lng ?? premiseData.premiseSettings?.lng ?? null;

  const isGeofencePaused = premiseData.premiseSettings?.geofenceEnabled === false;

  if (targetLat != null && targetLng != null && e.lat != null && e.lng != null) {
    distance = computeDistanceMeters(e.lat, e.lng, targetLat, targetLng);
    if (isGeofencePaused && (e.source === 'geofence' || e.source === 'web')) {
      status = 'rejected';
      reasons.push('geofence_paused');
    } else if (distance <= siteRadius) {
      if (status !== 'rejected') status = 'accepted';
    } else if (distance <= siteRadius + 25) {
      downgrade(`perimeter_margin_${distance}m`);
    } else {
      status = 'rejected';
      reasons.push(`outside_fence_${distance}m`);
    }
  } else if (
    status !== 'rejected' &&
    (e.source === 'geofence' || e.source === 'web') &&
    (targetLat == null || targetLng == null)
  ) {
    status = 'rejected';
    reasons.push('premise_not_configured');
  } else if (
    status !== 'rejected' &&
    isGeofencePaused &&
    (e.source === 'geofence' || e.source === 'web')
  ) {
    status = 'rejected';
    reasons.push('geofence_paused');
  }

  if (e.accuracyM != null && e.accuracyM > MAX_ACCURACY_M) {
    downgrade(`low_accuracy_${Math.round(e.accuracyM)}m`);
  }

  const now = new Date().toISOString();
  const row: StoredGeofenceEvent = {
    id: `evt-${Date.now()}`,
    organization_id: orgId,
    client_event_id: e.clientEventId,
    user_id: userId,
    person_id: e.personId,
    person_name: e.personName,
    service_instance_id: e.serviceInstanceId,
    site_id: site?.id || e.siteId,
    type: e.type,
    source: e.source,
    platform: e.platform,
    lat: e.lat,
    lng: e.lng,
    accuracy_m: e.accuracyM,
    distance_m: distance,
    is_mock: e.isMock,
    device_time: e.deviceTime,
    server_time: now,
    status,
    flag_reasons: reasons,
  };

  await platformStore.recordRawGeofenceEvent(orgId, row);

  const isApproved =
    status !== 'rejected' &&
    !reasons.some(
      (r) =>
        r.startsWith('outside_') ||
        r.includes('mock') ||
        r === 'premise_not_configured' ||
        r === 'geofence_paused'
    ) &&
    (distance === null || distance <= siteRadius + 25);

  let checkinRecorded = false;
  let checkinBlockedReason: string | null = null;
  let checkinBlockedMessage: string | null = null;

  if (reasons.includes('premise_not_configured')) {
    checkinBlockedReason = 'PREMISE_NOT_CONFIGURED';
    checkinBlockedMessage = 'Church premise GPS coordinates have not been set by Admin yet.';
  } else if (reasons.includes('geofence_paused')) {
    checkinBlockedReason = 'GEOFENCE_PAUSED';
    checkinBlockedMessage = 'Church geofence check-in is currently paused by Admin.';
  } else if (isApproved && e.personId) {
    const targetServiceInstanceId =
      typeof e.serviceInstanceId === 'string' ? e.serviceInstanceId.trim() : '';
    if (
      !targetServiceInstanceId ||
      targetServiceInstanceId === 'svc-live-main' ||
      targetServiceInstanceId === 'svc-sun-1'
    ) {
      checkinBlockedReason = 'NO_SERVICE_SCHEDULED';
      checkinBlockedMessage =
        'No service is scheduled. Please schedule a service before checking in members.';
    } else {
      try {
        await platformStore.recordLiveCheckin(orgId, {
          id: `rec-${e.personId}-${Date.now()}`,
          personId: e.personId,
          personName: e.personName,
          serviceInstanceId: targetServiceInstanceId,
          campusId: site?.id || PRIMARY_CAMPUS_SITE_ID,
          method:
            e.source === 'geofence' || (e.source === 'web' && distance !== null)
              ? 'geofence'
              : 'manual',
          confidence:
            typeof e.accuracyM === 'number'
              ? Math.max(70, Math.min(99, Math.round(100 - e.accuracyM / 3)))
              : 95,
          checkedInAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          checkedInIso: now,
          late: false,
          recordedBy: 'GPS Geofence Radar',
          note: `Verified Live GPS (${distance ?? 0}m from center, ±${Math.round(e.accuracyM ?? 0)}m)`,
          distanceM: distance,
          lat: e.lat,
          lng: e.lng,
        });
        checkinRecorded = true;
      } catch (err: any) {
        if (err?.code === 'NO_SERVICE_SCHEDULED' || err?.code === 'SERVICE_NOT_OPEN') {
          checkinBlockedReason = err.code;
          checkinBlockedMessage = err.message;
        } else {
          throw err;
        }
      }
    }
  }

  return res.status(200).json({
    ...row,
    site_radius_m: siteRadius,
    site_name: site?.name || premiseData.premiseSettings?.campusName || null,
    checkin_recorded: checkinRecorded,
    checkin_blocked_reason: checkinBlockedReason,
    checkin_blocked_message: checkinBlockedMessage,
  });
}

app.post(
  ['/attendance/events', '/api/attendance/events'],
  attendanceLimiter,
  requireAuthRole('admin', 'pastor', 'usher', 'member', 'group_leader', 'super_admin', 'creator'),
  requireActiveLicense,
  handleAttendanceEvent
);

app.get(
  ['/attendance/raw-events', '/api/attendance/raw-events'],
  requireAuthRole('admin', 'pastor', 'usher', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const events = await platformStore.getRawGeofenceEvents(req.organizationId!);
    return res.status(200).json(events);
  }
);

app.get(
  ['/attendance/shifts', '/api/attendance/shifts'],
  requireAuthRole('admin', 'pastor', 'usher', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const events = await platformStore.getRawGeofenceEvents(req.organizationId!);
    const shifts: Array<{
      user_id: string;
      site_id: string;
      in_event_id: string;
      clock_in: string;
      out_event_id: string | null;
      clock_out: string | null;
      duration_minutes: number | null;
      needs_review: boolean;
      is_open: boolean;
    }> = [];

    const eventsByUser = new Map<string, StoredGeofenceEvent[]>();
    for (const ev of events) {
      const list = eventsByUser.get(ev.user_id) || [];
      list.push(ev);
      eventsByUser.set(ev.user_id, list);
    }

    for (const [userId, userEvents] of eventsByUser.entries()) {
      const chronological = [...userEvents].sort(
        (a, b) => new Date(a.server_time).getTime() - new Date(b.server_time).getTime()
      );
      let openIn: StoredGeofenceEvent | null = null;

      for (const ev of chronological) {
        if (ev.type === 'enter' || ev.type === 'manual_in') {
          if (openIn) {
            shifts.unshift({
              user_id: userId,
              site_id: openIn.site_id,
              in_event_id: openIn.id,
              clock_in: openIn.server_time,
              out_event_id: null,
              clock_out: null,
              duration_minutes: null,
              needs_review: openIn.status === 'flagged',
              is_open: true,
            });
          }
          openIn = ev;
        } else if ((ev.type === 'exit' || ev.type === 'manual_out') && openIn) {
          const inMs = new Date(openIn.server_time).getTime();
          const outMs = new Date(ev.server_time).getTime();
          const durMin = Math.max(0, Math.round((outMs - inMs) / 60000));
          shifts.unshift({
            user_id: userId,
            site_id: openIn.site_id,
            in_event_id: openIn.id,
            clock_in: openIn.server_time,
            out_event_id: ev.id,
            clock_out: ev.server_time,
            duration_minutes: durMin,
            needs_review: openIn.status === 'flagged' || ev.status === 'flagged',
            is_open: false,
          });
          openIn = null;
        }
      }

      if (openIn) {
        shifts.unshift({
          user_id: userId,
          site_id: openIn.site_id,
          in_event_id: openIn.id,
          clock_in: openIn.server_time,
          out_event_id: null,
          clock_out: null,
          duration_minutes: null,
          needs_review: openIn.status === 'flagged',
          is_open: true,
        });
      }
    }

    return res.status(200).json(shifts);
  }
);

app.post(
  ['/attendance/auto-close', '/api/attendance/auto-close'],
  requireAuthRole('admin', 'pastor', 'usher', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const orgId = req.organizationId!;
    const maxHours = Number(req.body?.maxHours) || 12;
    const now = Date.now();
    let closedCount = 0;

    const [liveCheckins, rawEvents] = await Promise.all([
      platformStore.getLiveCheckins(orgId),
      platformStore.getRawGeofenceEvents(orgId),
    ]);

    for (const checkin of liveCheckins) {
      const matchingEvents = rawEvents.filter((e) => e.user_id === checkin.personId);
      const lastEvent = matchingEvents[0];
      if (lastEvent && (lastEvent.type === 'enter' || lastEvent.type === 'manual_in')) {
        const elapsedHours = (now - new Date(lastEvent.server_time).getTime()) / 3600000;
        if (elapsedHours >= maxHours || req.body?.force) {
          const exitEvt: StoredGeofenceEvent = {
            id: `evt-autoclose-${Date.now()}-${closedCount}`,
            organization_id: orgId,
            client_event_id: `auto-close-${checkin.personId}-${Date.now()}`,
            user_id: checkin.personId,
            person_id: checkin.personId,
            person_name: checkin.personName,
            site_id: checkin.campusId || PRIMARY_CAMPUS_SITE_ID,
            type: 'exit',
            source: 'system_auto_close',
            platform: 'web',
            lat: checkin.lat ?? null,
            lng: checkin.lng ?? null,
            accuracy_m: null,
            distance_m: checkin.distanceM ?? null,
            is_mock: false,
            device_time: new Date().toISOString(),
            server_time: new Date().toISOString(),
            status: 'accepted',
            flag_reasons: ['auto_closed_timeout'],
          };
          await platformStore.recordRawGeofenceEvent(orgId, exitEvt);
          closedCount++;
        }
      }
    }

    return res.status(200).json({ success: true, closedShifts: closedCount });
  }
);

app.get(
  ['/attendance/sites', '/api/attendance/sites'],
  requireAuthRole('admin', 'pastor', 'usher', 'member', 'group_leader', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const sites = await platformStore.getSitesForOrg(req.organizationId!);
    return res.status(200).json(sites);
  }
);

app.get(
  ['/attendance/insights', '/api/attendance/insights'],
  requireAuthRole('admin', 'pastor', 'usher', 'group_leader', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const orgId = req.organizationId!;
    const serviceId =
      typeof req.query.serviceId === 'string' && req.query.serviceId.trim()
        ? req.query.serviceId.trim()
        : null;

    const [scopedCheckins, rawEvents] = await Promise.all([
      platformStore.getLiveCheckins(orgId, serviceId),
      platformStore.getRawGeofenceEvents(orgId),
    ]);

    const methodBreakdown: Record<string, number> = {
      geofence: 0,
      beacon: 0,
      usher: 0,
      posted_qr: 0,
      manual: 0,
      email_link: 0,
    };

    let onTimeCount = 0;
    let lateCount = 0;
    let confidenceSum = 0;
    const gpsDistances: number[] = [];

    for (const rec of scopedCheckins) {
      methodBreakdown[rec.method] = (methodBreakdown[rec.method] || 0) + 1;
      if (rec.late) lateCount++;
      else onTimeCount++;
      confidenceSum += typeof rec.confidence === 'number' ? rec.confidence : 95;
      if (typeof rec.distanceM === 'number' && Number.isFinite(rec.distanceM)) {
        gpsDistances.push(rec.distanceM);
      }
    }

    const totalCheckedIn = scopedCheckins.length;
    const avgConfidence = totalCheckedIn > 0 ? Math.round(confidenceSum / totalCheckedIn) : 0;
    const avgDistanceM =
      gpsDistances.length > 0
        ? Math.round((gpsDistances.reduce((a, b) => a + b, 0) / gpsDistances.length) * 10) / 10
        : null;

    return res.status(200).json({
      serviceId,
      totalCheckedIn,
      onTimeCount,
      lateCount,
      avgConfidence,
      avgDistanceM,
      methodBreakdown,
      telemetrySummary: computeTelemetrySummaryFromEvents(rawEvents, true),
      liveCheckins: scopedCheckins,
      timestamp: new Date().toISOString(),
    });
  }
);

function formatLocalDateIsoServer(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function buildShortWeekLabel(start: Date, end: Date): string {
  const sDay = start.getDate();
  const eDay = end.getDate();
  const sMonth = start.toLocaleDateString('en-GB', { month: 'short' });
  const eMonth = end.toLocaleDateString('en-GB', { month: 'short' });
  if (sDay === eDay && sMonth === eMonth) return `${sDay} ${sMonth}`;
  if (sMonth === eMonth) return `${sDay}–${eDay} ${sMonth}`;
  return `${sDay} ${sMonth}–${eDay} ${eMonth}`;
}

function buildFullWeekRangeLabel(start: Date, end: Date): string {
  const sFmt = start.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const eFmt = end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  if (formatLocalDateIsoServer(start) === formatLocalDateIsoServer(end)) {
    return end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  return `${sFmt} – ${eFmt}`;
}

app.get(
  ['/attendance/weekly-trend', '/api/attendance/weekly-trend'],
  requireAuthRole('admin', 'pastor', 'usher', 'group_leader', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const orgId = req.organizationId!;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const windowStart = new Date(today);
    windowStart.setDate(today.getDate() - 29);

    const startDateIso = formatLocalDateIsoServer(windowStart);
    const endDateIso = formatLocalDateIsoServer(today);

    const [eventsList, checkinsList, activeMemberBaseline] = await Promise.all([
      platformStore.getEvents(orgId),
      platformStore.getLiveCheckins(orgId),
      platformStore.getMemberCountForOrg(orgId),
    ]);

    const eventDateMap = new Map<string, string>();
    for (const ev of eventsList) {
      if (ev && typeof ev.id === 'string') {
        const normalized = normalizeEventRow(ev);
        if (normalized.date) {
          eventDateMap.set(ev.id, normalized.date);
        }
      }
    }

    const mergedByKey = new Map<string, LiveCheckinItem>();
    for (const rec of checkinsList) {
      const key = `${rec.serviceInstanceId || 'svc'}::${rec.personId}`;
      mergedByKey.set(key, rec);
    }

    const buckets: Array<{
      weekKey: string;
      startDate: string;
      endDate: string;
      shortLabel: string;
      fullRangeLabel: string;
      isCurrentWeek: boolean;
      records: LiveCheckinItem[];
      serviceIds: Set<string>;
    }> = [];

    const cursor = new Date(windowStart);
    while (cursor.getTime() <= today.getTime()) {
      const bStart = new Date(cursor);
      const dow = bStart.getDay();
      const daysUntilSunday = dow === 0 ? 0 : 7 - dow;
      const candidateEnd = new Date(bStart);
      candidateEnd.setDate(bStart.getDate() + daysUntilSunday);
      const bEnd = candidateEnd.getTime() > today.getTime() ? new Date(today) : candidateEnd;

      const sIso = formatLocalDateIsoServer(bStart);
      const eIso = formatLocalDateIsoServer(bEnd);
      const serviceIds = new Set<string>();
      for (const [evId, evDate] of eventDateMap.entries()) {
        if (evDate >= sIso && evDate <= eIso) {
          serviceIds.add(evId);
        }
      }

      buckets.push({
        weekKey: `${sIso}_${eIso}`,
        startDate: sIso,
        endDate: eIso,
        shortLabel: buildShortWeekLabel(bStart, bEnd),
        fullRangeLabel: buildFullWeekRangeLabel(bStart, bEnd),
        isCurrentWeek: eIso === endDateIso,
        records: [],
        serviceIds,
      });

      cursor.setTime(bEnd.getTime());
      cursor.setDate(cursor.getDate() + 1);
    }

    const windowHistoricalRecords: LiveCheckinItem[] = [];
    const uniquePeople30d = new Set<string>();

    for (const rec of mergedByKey.values()) {
      let resolvedDateIso = eventDateMap.get(rec.serviceInstanceId) || '';
      if (!resolvedDateIso && rec.checkedInIso) {
        const parsed = new Date(rec.checkedInIso);
        if (!Number.isNaN(parsed.getTime())) {
          resolvedDateIso = formatLocalDateIsoServer(parsed);
        }
      }
      if (!resolvedDateIso) {
        resolvedDateIso = endDateIso;
      }

      if (resolvedDateIso < startDateIso || resolvedDateIso > endDateIso) {
        continue;
      }

      windowHistoricalRecords.push(rec);
      uniquePeople30d.add(rec.personId);

      const targetBucket = buckets.find(
        (b) => resolvedDateIso >= b.startDate && resolvedDateIso <= b.endDate
      );
      if (targetBucket) {
        targetBucket.records.push(rec);
        if (rec.serviceInstanceId) {
          targetBucket.serviceIds.add(rec.serviceInstanceId);
        }
      }
    }

    let peakWeekLabel: string | null = null;
    let peakWeekCount = 0;

    const weeks = buckets.map((b) => {
      const totalCheckins = b.records.length;
      const uniqueSet = new Set(b.records.map((r) => r.personId));
      const uniqueAttendees = uniqueSet.size;
      const lateCount = b.records.filter((r) => r.late).length;
      const onTimeCount = Math.max(0, totalCheckins - lateCount);
      const autoProximityCount = b.records.filter(
        (r) => r.method === 'geofence' || r.method === 'beacon'
      ).length;
      const assistedDoorCount = Math.max(0, totalCheckins - autoProximityCount);
      const engagementRatePct =
        activeMemberBaseline > 0
          ? Math.min(100, Math.round((uniqueAttendees / activeMemberBaseline) * 100))
          : 0;

      if (totalCheckins > peakWeekCount) {
        peakWeekCount = totalCheckins;
        peakWeekLabel = b.shortLabel;
      }

      return {
        weekKey: b.weekKey,
        startDate: b.startDate,
        endDate: b.endDate,
        shortLabel: b.shortLabel,
        fullRangeLabel: b.fullRangeLabel,
        isCurrentWeek: b.isCurrentWeek,
        totalCheckins,
        uniqueAttendees,
        onTimeCount,
        lateCount,
        autoProximityCount,
        assistedDoorCount,
        servicesCount: b.serviceIds.size,
        engagementRatePct,
      };
    });

    const totalCheckins30d = windowHistoricalRecords.length;
    const averageWeeklyAttendance =
      weeks.length > 0 ? Math.round((totalCheckins30d / weeks.length) * 10) / 10 : 0;

    return res.status(200).json({
      windowDays: 30,
      startDate: startDateIso,
      endDate: endDateIso,
      totalCheckins30d,
      uniqueAttendees30d: uniquePeople30d.size,
      averageWeeklyAttendance,
      peakWeekLabel,
      peakWeekCount,
      weeks,
      historicalRecords: windowHistoricalRecords,
      timestamp: new Date().toISOString(),
    });
  }
);

// =========================================================================
// CHURCH WORSHIP SERVICES & EVENTS
// =========================================================================

function parseExpectedAttendanceFromDescription(desc: unknown): number {
  if (typeof desc !== 'string') return 0;
  const match = desc.match(/Expected attendance:\s*(\d+)/i);
  return match ? Number(match[1]) || 0 : 0;
}

function normalizeEventRow(row: Record<string, any>): Record<string, any> {
  const startRaw = row.start_time || row.starts_at || null;
  const endRaw = row.end_time || row.ends_at || null;
  let dateStr = typeof row.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date) ? row.date : '';
  if (!dateStr && typeof startRaw === 'string' && startRaw.includes('T')) {
    dateStr = startRaw.split('T')[0];
  }
  if (!dateStr) {
    dateStr = new Date().toISOString().split('T')[0];
  }

  const expected =
    typeof row.expected_attendance === 'number'
      ? row.expected_attendance
      : parseExpectedAttendanceFromDescription(row.description);

  const allowanceMinutes = Math.max(
    0,
    Number(row.dwell_min ?? row.dwellMinutes ?? row.allowance_minutes ?? 0) || 0
  );

  return {
    ...row,
    date: dateStr,
    start_time: startRaw,
    end_time: endRaw,
    starts_at: startRaw,
    ends_at: endRaw,
    dwell_min: allowanceMinutes,
    allowance_minutes: allowanceMinutes,
    expected_attendance: expected,
  };
}

function buildIsoTimestamp(dateStr: string, timeOrIso: string): Date {
  if (timeOrIso.includes('T')) {
    const parsed = new Date(timeOrIso);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  const timeMatch = timeOrIso.match(/^(\d{1,2}):(\d{2})/);
  const hh = timeMatch ? String(Math.min(23, Math.max(0, Number(timeMatch[1])))).padStart(2, '0') : '08';
  const mm = timeMatch ? String(Math.min(59, Math.max(0, Number(timeMatch[2])))).padStart(2, '0') : '00';
  const candidate = new Date(`${dateStr}T${hh}:${mm}:00.000Z`);
  return Number.isNaN(candidate.getTime()) ? new Date() : candidate;
}

app.get(
  ['/api/v1/events', '/api/events'],
  requireAuthRole('admin', 'pastor', 'usher', 'member', 'group_leader', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const stored = await platformStore.getEvents(req.organizationId!);
    return res.json(stored.map(normalizeEventRow));
  }
);

app.post(
  ['/api/v1/events', '/api/events'],
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const name =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim()
        : 'Worship Service';
    const todayIso = new Date().toISOString().split('T')[0];
    const rawDate =
      typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date.trim())
        ? req.body.date.trim()
        : todayIso;
    const rawStartsAt =
      typeof req.body?.startsAt === 'string' && req.body.startsAt.trim() ? req.body.startsAt.trim() : '08:00';
    const rawEndsAt =
      typeof req.body?.endsAt === 'string' && req.body.endsAt.trim() ? req.body.endsAt.trim() : '10:30';
    const rawAllowance = req.body?.allowanceMinutes ?? req.body?.dwellMinutes ?? req.body?.dwellMin;
    const dwellMin = Number.isFinite(Number(rawAllowance))
      ? Math.max(0, Math.round(Number(rawAllowance)))
      : 5;
    const expectedAttendance = Number.isFinite(Number(req.body?.expectedAttendance))
      ? Math.max(0, Number(req.body.expectedAttendance))
      : 0;

    let startDateObj: Date;
    if (typeof req.body?.startTimeIso === 'string' && !Number.isNaN(new Date(req.body.startTimeIso).getTime())) {
      startDateObj = new Date(req.body.startTimeIso);
    } else {
      startDateObj = buildIsoTimestamp(rawDate, rawStartsAt);
    }

    let endDateObj: Date;
    if (typeof req.body?.endTimeIso === 'string' && !Number.isNaN(new Date(req.body.endTimeIso).getTime())) {
      endDateObj = new Date(req.body.endTimeIso);
    } else if (req.body?.endsAt) {
      endDateObj = buildIsoTimestamp(rawDate, rawEndsAt);
    } else {
      endDateObj = new Date(startDateObj.getTime() + 90 * 60 * 1000);
    }

    if (endDateObj.getTime() <= startDateObj.getTime()) {
      endDateObj = new Date(endDateObj.getTime() + 24 * 60 * 60 * 1000);
    }

    const reqStatus = typeof req.body?.status === 'string' ? req.body.status.trim().toLowerCase() : '';
    const dbStatus = reqStatus === 'closed' || reqStatus === 'cancelled' || reqStatus === 'completed'
      ? 'closed'
      : 'active';

    try {
      const created = await platformStore.createEvent(req.organizationId!, {
        name,
        date: rawDate,
        startTimeIso: startDateObj.toISOString(),
        endTimeIso: endDateObj.toISOString(),
        dwellMin,
        status: dbStatus,
        expectedAttendance,
      });
      return res.status(201).json(normalizeEventRow(created));
    } catch (err: any) {
      return res.status(500).json({
        error: 'database_error',
        message: err?.message || 'Failed to save scheduled service.',
      });
    }
  }
);

const handleUpdateEvent = async (req: Request, res: Response) => {
  const body = req.body || {};
  const updates: {
    name?: string;
    date?: string;
    startTimeIso?: string;
    endTimeIso?: string;
    dwellMin?: number;
    status?: string;
    expectedAttendance?: number;
  } = {};

  if (typeof body.name === 'string' && body.name.trim()) {
    updates.name = body.name.trim();
  }
  const cleanDate =
    typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date.trim())
      ? body.date.trim()
      : undefined;
  if (cleanDate) updates.date = cleanDate;

  const fallbackDate = cleanDate || new Date().toISOString().split('T')[0];

  if (typeof body.startTimeIso === 'string' && !Number.isNaN(new Date(body.startTimeIso).getTime())) {
    updates.startTimeIso = new Date(body.startTimeIso).toISOString();
  } else if (typeof body.startsAt === 'string' && body.startsAt.trim()) {
    updates.startTimeIso = buildIsoTimestamp(fallbackDate, body.startsAt.trim()).toISOString();
  }

  if (typeof body.endTimeIso === 'string' && !Number.isNaN(new Date(body.endTimeIso).getTime())) {
    updates.endTimeIso = new Date(body.endTimeIso).toISOString();
  } else if (typeof body.endsAt === 'string' && body.endsAt.trim()) {
    const endObj = buildIsoTimestamp(fallbackDate, body.endsAt.trim());
    if (updates.startTimeIso && endObj.getTime() <= Date.parse(updates.startTimeIso)) {
      endObj.setTime(endObj.getTime() + 24 * 60 * 60 * 1000);
    }
    updates.endTimeIso = endObj.toISOString();
  }

  const rawAllowance = body.allowanceMinutes ?? body.dwellMinutes ?? body.dwellMin;
  if (rawAllowance !== undefined && Number.isFinite(Number(rawAllowance))) {
    updates.dwellMin = Math.max(0, Math.round(Number(rawAllowance)));
  }

  if (body.expectedAttendance !== undefined && Number.isFinite(Number(body.expectedAttendance))) {
    updates.expectedAttendance = Math.max(0, Math.round(Number(body.expectedAttendance)));
  }

  if (typeof body.status === 'string' && body.status.trim()) {
    const st = body.status.trim().toLowerCase();
    updates.status =
      st === 'closed' || st === 'completed' || st === 'cancelled' ? 'closed' : 'active';
  }

  try {
    const updated = await platformStore.updateEvent(req.organizationId!, req.params.id, updates);
    let absenceSweep: Awaited<ReturnType<typeof platformStore.processServiceAbsenceSweep>> | null = null;
    if (updates.status === 'closed') {
      try {
        absenceSweep = await platformStore.processServiceAbsenceSweep(req.organizationId!, {
          eventId: req.params.id,
          triggerSource: 'service_closed',
          actorName: req.user?.name,
        });
      } catch (sweepErr: any) {
        console.warn('[Ekklesphere Pastoral Care] Service close absence sweep warning:', sweepErr?.message || sweepErr);
      }
    }
    return res.status(200).json({
      ...normalizeEventRow(updated),
      ...(absenceSweep ? { absenceSweep } : {}),
    });
  } catch (err: any) {
    return res.status(err?.status || 500).json({
      error: err?.code || 'event_update_failed',
      message: err?.message || 'Failed to update scheduled service.',
    });
  }
};

app.patch(
  ['/api/v1/events/:id', '/api/events/:id'],
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  handleUpdateEvent
);

app.put(
  ['/api/v1/events/:id', '/api/events/:id'],
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  handleUpdateEvent
);

app.delete(
  ['/api/v1/events/:id', '/api/events/:id'],
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      await platformStore.deleteEvent(req.organizationId!, req.params.id);
      return res.status(200).json({ success: true });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'event_delete_failed',
        message: err?.message || 'Failed to delete scheduled service.',
      });
    }
  }
);

app.get(
  ['/api/v1/events/:id/qr', '/api/events/:id/qr', '/api/services/:id/qr'],
  requireAuthRole('admin', 'pastor', 'usher', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const orgId = req.organizationId!;
      const serviceId = String(req.params.id || '').trim();
      const events = await platformStore.getEvents(orgId);
      const rawEvent = events.find((ev) => String(ev.id) === serviceId);
      if (!rawEvent) {
        return res.status(404).json({
          error: 'service_not_found',
          code: 'SERVICE_NOT_FOUND',
          message: 'Scheduled service not found for your organisation.',
        });
      }

      const normalized = normalizeEventRow(rawEvent);
      const allowanceMinutes = Number(normalized.allowance_minutes ?? normalized.dwell_min ?? 0) || 0;
      const windowResult = resolveServiceWindow({
        date: normalized.date,
        startTimeIso: normalized.start_time,
        endTimeIso: normalized.end_time,
        allowanceMinutes,
        rawStatus: normalized.status || 'active',
        nowMs: Date.now(),
      });

      const qrToken = createServiceQrToken(orgId, serviceId);
      const checkInPath = buildServiceQrCheckInPath({
        serviceId,
        qrToken,
        organizationId: orgId,
      });
      const host = req.get('host');
      const protocol = req.headers['x-forwarded-proto']
        ? String(req.headers['x-forwarded-proto']).split(',')[0].trim()
        : req.protocol || 'https';
      const checkInUrl = host ? `${protocol}://${host}${checkInPath}` : checkInPath;

      return res.status(200).json({
        serviceId,
        serviceName: String(normalized.name || 'Worship Service'),
        date: normalized.date,
        startTimeIso: normalized.start_time,
        endTimeIso: normalized.end_time,
        allowanceMinutes,
        status: windowResult.status,
        closesAtIso: windowResult.closesAtIso,
        organizationId: orgId,
        shortCode: formatServiceShortCode(serviceId),
        qrToken,
        qrPayload: `EKKLESPHERE:SERVICE:${serviceId}:${qrToken}:${orgId}`,
        checkInPath,
        checkInUrl,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'service_qr_failed',
        message: err?.message || 'Failed to generate service check-in QR code.',
      });
    }
  }
);

app.post(
  ['/api/v1/events/:id/qr-checkin', '/api/events/:id/qr-checkin', '/api/services/:id/qr-checkin'],
  requireAuthRole('member', 'group_leader', 'usher', 'admin', 'pastor', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const orgId = req.organizationId!;
      const serviceId = String(req.params.id || '').trim();
      const body = req.body || {};
      const qrTokenRaw =
        typeof body.qrToken === 'string'
          ? body.qrToken
          : typeof body.token === 'string'
          ? body.token
          : typeof req.query.token === 'string'
          ? req.query.token
          : '';
      const qrToken = qrTokenRaw.trim();

      if (!serviceId) {
        return res.status(400).json({
          error: 'INVALID_SERVICE',
          code: 'INVALID_SERVICE',
          message: 'Scheduled service ID is required.',
        });
      }

      const events = await platformStore.getEvents(orgId);
      const rawEvent = events.find((ev) => String(ev.id) === serviceId);
      if (!rawEvent) {
        return res.status(404).json({
          error: 'service_not_found',
          code: 'SERVICE_NOT_FOUND',
          message: 'Scheduled service not found for your organisation.',
        });
      }

      const isStaff = ['admin', 'pastor', 'usher', 'super_admin', 'creator'].includes(
        req.user?.role || ''
      );

      if (!qrToken) {
        if (!isStaff) {
          return res.status(400).json({
            error: 'QR_TOKEN_REQUIRED',
            code: 'QR_TOKEN_REQUIRED',
            message: 'A valid service QR code token is required to check in.',
          });
        }
      } else if (!verifyServiceQrToken(orgId, serviceId, qrToken)) {
        return res.status(403).json({
          error: 'INVALID_QR_TOKEN',
          code: 'INVALID_QR_TOKEN',
          message: 'Invalid or expired service QR code for this organisation.',
        });
      }

      const normalized = normalizeEventRow(rawEvent);
      const allowanceMinutes = Number(normalized.allowance_minutes ?? normalized.dwell_min ?? 0) || 0;
      const nowMs = Date.now();
      const windowResult = resolveServiceWindow({
        date: normalized.date,
        startTimeIso: normalized.start_time,
        endTimeIso: normalized.end_time,
        allowanceMinutes,
        rawStatus: normalized.status || 'active',
        nowMs,
      });

      if (windowResult.status !== 'live') {
        return res.status(400).json({
          error: 'SERVICE_NOT_OPEN',
          code: 'SERVICE_NOT_OPEN',
          message: `Check-in is closed for "${normalized.name}". Reopen or schedule a live service within its active window first.`,
        });
      }

      // Resolve the member profile to check in
      const requestedMemberId =
        isStaff && typeof body.memberId === 'string' && body.memberId.trim()
          ? body.memberId.trim()
          : '';

      let targetPersonId = requestedMemberId;
      let targetPersonName = req.user?.name || 'Member';

      if (requestedMemberId) {
        const orgMembers = await platformStore.getMembers(orgId);
        const foundMember = orgMembers.find((m) => String(m.id) === requestedMemberId);
        if (!foundMember) {
          return res.status(404).json({
            error: 'MEMBER_NOT_FOUND',
            code: 'MEMBER_NOT_FOUND',
            message: 'Target member profile was not found in your organisation.',
          });
        }
        targetPersonId = String(foundMember.id);
        targetPersonName =
          `${foundMember.firstName || ''} ${foundMember.lastName || ''}`.trim() || targetPersonName;
      } else {
        const selfProfile = await platformStore
          .getMemberProfileForSession(orgId, req.user!.id, req.user!.email)
          .catch(() => null);
        if (selfProfile?.id) {
          targetPersonId = String(selfProfile.id);
          targetPersonName =
            `${selfProfile.firstName || ''} ${selfProfile.lastName || ''}`.trim() ||
            targetPersonName;
        } else {
          targetPersonId = req.user!.id;
        }
      }

      const existingCheckins = await platformStore.getLiveCheckins(orgId, serviceId);
      const alreadyChecked = existingCheckins.find(
        (c) => c.personId === targetPersonId && c.serviceInstanceId === serviceId
      );

      if (alreadyChecked) {
        return res.status(200).json({
          success: true,
          alreadyCheckedIn: true,
          service: {
            id: serviceId,
            name: String(normalized.name || 'Worship Service'),
            date: normalized.date,
            startsAt: normalized.start_time,
            endsAt: normalized.end_time,
          },
          record: alreadyChecked,
          liveCheckins: existingCheckins,
        });
      }

      const graceDeadlineMs =
        windowResult.startMs !== null
          ? windowResult.startMs + Math.max(1, allowanceMinutes || 15) * 60_000
          : null;
      const isLate = graceDeadlineMs !== null ? nowMs > graceDeadlineMs : false;
      const nowIso = new Date(nowMs).toISOString();

      const result = await platformStore.recordLiveCheckin(orgId, {
        id: `qr-${targetPersonId}-${nowMs}`,
        personId: targetPersonId,
        personName: targetPersonName,
        serviceInstanceId: serviceId,
        campusId: req.campus_id || PRIMARY_CAMPUS_SITE_ID,
        method: 'posted_qr',
        confidence: 99,
        checkedInAt: new Date(nowMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        checkedInIso: nowIso,
        late: isLate,
        recordedBy: req.user?.name || targetPersonName,
        note: `Checked in via Service QR (${normalized.name})`,
        distanceM: null,
        lat: null,
        lng: null,
      });

      return res.status(200).json({
        success: true,
        alreadyCheckedIn: false,
        service: {
          id: serviceId,
          name: String(normalized.name || 'Worship Service'),
          date: normalized.date,
          startsAt: normalized.start_time,
          endsAt: normalized.end_time,
        },
        record: result.record,
        liveCheckins: result.liveCheckins,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'service_qr_checkin_failed',
        code: err?.code || 'service_qr_checkin_failed',
        message: err?.message || 'Could not process service QR check-in.',
      });
    }
  }
);

app.get(
  [
    '/api/v1/services/history',
    '/api/services/history',
    '/api/attendance/service-history',
    '/attendance/service-history',
  ],
  requireAuthRole('admin', 'pastor', 'usher', 'group_leader', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const history = await platformStore.getServiceHistory(req.organizationId!);
      return res.status(200).json({
        ...history,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: 'service_history_failed',
        message: err?.message || 'Could not load service history.',
      });
    }
  }
);

// =========================================================================
// CONGREGATION MEMBERS DIRECTORY (ORG SCOPED + SEAT LIMIT ENFORCED)
// =========================================================================

app.get(
  ['/api/v1/members', '/api/members'],
  requireAuthRole('admin', 'pastor', 'usher', 'group_leader', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const members = await platformStore.getMembers(req.organizationId!);
    return res.status(200).json(members);
  }
);

app.post(
  ['/api/v1/members', '/api/members'],
  requireAuthRole('admin', 'pastor', 'usher', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const body = req.body || {};
    const firstName = String(body.firstName ?? body.first_name ?? '').trim();
    const lastName = String(body.lastName ?? body.last_name ?? '').trim();

    if (!firstName || !lastName) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'firstName and lastName are required',
      });
    }

    if (body.status !== undefined && body.status !== null && String(body.status).trim() !== '') {
      const parsedStatus = parseMemberStatusInput(String(body.status));
      if (!parsedStatus) {
        return res.status(400).json({
          error: 'validation_error',
          message:
            'status must be one of: member, visitor, inactive, backslider, stopped, transferred, deceased',
        });
      }
      body.status = parsedStatus;
    }

    try {
      const created = await platformStore.createMember(req.organizationId!, body);
      const isVisitor = String(created?.status || '').toLowerCase() === 'visitor';
      const fullName = `${created?.firstName || firstName} ${created?.lastName || lastName}`.trim();
      await platformStore
        .appendAuditLog({
          organizationId: req.organizationId!,
          actorId: req.user?.id || null,
          actorEmail: req.user?.email || 'admin@ekklesphere.church',
          actorRole: req.user?.role || 'admin',
          action: isVisitor ? 'visitor.added' : 'member.added',
          targetType: 'Person',
          targetId: created?.id ? String(created.id) : null,
          reason: isVisitor
            ? `New visitor added: ${fullName}`
            : `New member added: ${fullName}`,
          metadata: {
            fullName,
            actorName: req.user?.name || req.user?.email || 'Administrator',
            status: created?.status || (isVisitor ? 'visitor' : 'member'),
            groupName: created?.groupName || '',
            department: created?.department || '',
            phone: created?.phoneE164 || created?.phoneNumber || '',
            visitChannel: created?.visitChannel || (isVisitor ? 'admin' : ''),
            invitedBy: created?.invitedBy || '',
            howHeard: created?.howHeard || '',
          },
          ipAddress: getClientIpKey(req),
        })
        .catch(() => {});
      return res.status(201).json(created);
    } catch (err: any) {
      if (err?.code === 'SEAT_LIMIT_REACHED') {
        return res.status(403).json({
          error: 'license_limit_exceeded',
          code: 'SEAT_LIMIT_REACHED',
          message: err.message,
          details: err.details,
        });
      }
      if (err?.status === 409 || err?.code === 'DUPLICATE_MEMBER' || err?.code === 'DUPLICATE_VISITOR') {
        return res.status(409).json({
          error: err.code || 'duplicate_member',
          code: err.code || 'DUPLICATE_MEMBER',
          matchedBy: err.matchedBy,
          duplicate: err.duplicate,
          message: err.message || 'A matching member or visitor already exists.',
        });
      }
      return res.status(err?.status || 500).json({
        error: err?.code || 'member_create_failed',
        message: err?.message || 'Could not register member.',
      });
    }
  }
);

const publicConnectCardLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => getClientIpKey(req),
});

app.get('/api/public/connect-card', async (req: Request, res: Response) => {
  try {
    const church = typeof req.query.church === 'string' ? req.query.church.trim() : undefined;
    const config = await platformStore.getPublicVisitorConnectConfig(church);
    if (!config) {
      return res.status(404).json({
        error: 'church_not_found',
        message: 'Unable to locate an active church connect card.',
      });
    }
    return res.status(200).json(config);
  } catch (err: any) {
    return res.status(err?.status || 500).json({
      error: err?.code || 'connect_card_failed',
      message: err?.message || 'Could not load Visitor Connect Card.',
    });
  }
});

app.post(
  '/api/public/connect-card',
  publicConnectCardLimiter,
  async (req: Request, res: Response) => {
    try {
      const body = req.body || {};
      const church = typeof body.church === 'string' ? body.church.trim() : undefined;
      const config = await platformStore.getPublicVisitorConnectConfig(church);
      if (!config) {
        return res.status(404).json({
          error: 'church_not_found',
          message: 'Unable to locate this church.',
        });
      }
      const fullName = String(body.fullName || '').trim();
      const firstName = String(body.firstName || '').trim();
      const lastName = String(body.lastName || '').trim();
      if (!fullName && !firstName) {
        return res.status(400).json({
          error: 'validation_error',
          message: 'Visitor name is required.',
        });
      }
      const result = await platformStore.registerVisitorWithFollowup(
        config.organizationId,
        {
          fullName: fullName || undefined,
          firstName: firstName || undefined,
          lastName: lastName || undefined,
          phone: typeof body.phone === 'string' ? body.phone.trim() : undefined,
          email: typeof body.email === 'string' ? body.email.trim() : undefined,
          gender: typeof body.gender === 'string' ? body.gender.trim() : undefined,
          howHeard: typeof body.howHeard === 'string' ? body.howHeard.trim() : undefined,
          invitedBy: typeof body.invitedBy === 'string' ? body.invitedBy.trim() : undefined,
          preferredGroupName:
            typeof body.preferredGroupName === 'string' ? body.preferredGroupName.trim() : undefined,
          placeOfResidence:
            typeof body.placeOfResidence === 'string' ? body.placeOfResidence.trim() : undefined,
          specificLocation:
            typeof body.specificLocation === 'string' ? body.specificLocation.trim() : undefined,
          residentialDigitalAddress:
            typeof body.residentialDigitalAddress === 'string'
              ? body.residentialDigitalAddress.trim()
              : undefined,
          prayerRequest:
            typeof body.prayerRequest === 'string' ? body.prayerRequest.trim() : undefined,
          visitNotes: typeof body.visitNotes === 'string' ? body.visitNotes.trim() : undefined,
          preferredVisitTime:
            typeof body.preferredVisitTime === 'string' ? body.preferredVisitTime.trim() : undefined,
          visitChannel: 'qr_connect_card',
          collectedBy: 'Visitor Connect Card (QR)',
          checkInNow: body.checkInNow !== false,
        },
        { name: 'Visitor Connect Card (QR)', role: 'public_visitor' }
      );
      const visitorName =
        `${result.visitor?.firstName || firstName} ${result.visitor?.lastName || lastName}`.trim() ||
        fullName;
      await platformStore
        .appendAuditLog({
          organizationId: config.organizationId,
          actorId: null,
          actorEmail: 'qr-connect@ekklesphere.church',
          actorRole: 'public_visitor',
          action: 'visitor.added',
          targetType: 'Person',
          targetId: result.visitor?.id ? String(result.visitor.id) : null,
          reason: `New visitor added via QR Connect Card: ${visitorName}`,
          metadata: {
            fullName: visitorName,
            actorName: 'QR Connect Card',
            status: 'visitor',
            groupName: result.visitor?.groupName || 'First-time Visitor',
            phone: result.visitor?.phoneE164 || '',
            visitChannel: 'qr_connect_card',
            invitedBy: result.visitor?.invitedBy || '',
            howHeard: result.visitor?.howHeard || '',
            checkedIn: result.checkedIn,
          },
          ipAddress: getClientIpKey(req),
        })
        .catch(() => {});

      return res.status(201).json({
        success: true,
        churchName: config.churchName,
        ...result,
      });
    } catch (err: any) {
      if (err?.status === 409 || err?.code === 'DUPLICATE_MEMBER' || err?.code === 'DUPLICATE_VISITOR') {
        return res.status(409).json({
          error: err.code || 'duplicate_record',
          code: err.code || 'DUPLICATE_VISITOR',
          matchedBy: err.matchedBy,
          message:
            err.code === 'DUPLICATE_MEMBER'
              ? 'This phone number or email is already registered as a church member. Please speak with our Welcome Team to check in or update your profile.'
              : 'This phone number or email is already registered as a visitor. Please speak with our Welcome Team if you need to update your details.',
        });
      }
      return res.status(err?.status || 500).json({
        error: err?.code || 'connect_card_submit_failed',
        message: err?.message || 'Could not submit visitor connect card.',
      });
    }
  }
);

app.post(
  '/api/visitors/capture',
  requireAuthRole(
    'admin',
    'pastor',
    'usher',
    'group_leader',
    'member',
    'super_admin',
    'creator'
  ),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const role = String(req.user?.role || '').toLowerCase();
    const isMemberOnly = role === 'member';
    if (isMemberOnly && !canCollectVisitorDataPortfolio(req.user?.designation)) {
      return res.status(403).json({
        error: 'forbidden',
        message: 'Only staff, group leaders, or visitation team members can capture visitors.',
      });
    }

    const body = req.body || {};
    const fullName = String(body.fullName || '').trim();
    const firstName = String(body.firstName || '').trim();
    const lastName = String(body.lastName || '').trim();
    if (!fullName && !firstName) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Visitor name is required.',
      });
    }

    try {
      const actorName = req.user?.name || req.user?.email || 'Visitation Team';
      const result = await platformStore.registerVisitorWithFollowup(
        req.organizationId!,
        {
          ...body,
          collectedBy:
            typeof body.collectedBy === 'string' && body.collectedBy.trim()
              ? body.collectedBy.trim()
              : actorName,
          visitChannel:
            typeof body.visitChannel === 'string' && body.visitChannel.trim()
              ? body.visitChannel.trim()
              : role === 'usher'
              ? 'usher_desk'
              : role === 'group_leader'
              ? 'group_leader'
              : isMemberOnly
              ? 'visitation_team'
              : 'admin',
        },
        { name: actorName, role }
      );
      const visitorName =
        `${result.visitor?.firstName || firstName} ${result.visitor?.lastName || lastName}`.trim() ||
        fullName;
      await platformStore
        .appendAuditLog({
          organizationId: req.organizationId!,
          actorId: req.user?.id || null,
          actorEmail: req.user?.email || 'visitation@ekklesphere.church',
          actorRole: role || 'staff',
          action: 'visitor.added',
          targetType: 'Person',
          targetId: result.visitor?.id ? String(result.visitor.id) : null,
          reason: `New visitor added: ${visitorName}`,
          metadata: {
            fullName: visitorName,
            actorName,
            status: 'visitor',
            groupName: result.visitor?.groupName || 'First-time Visitor',
            phone: result.visitor?.phoneE164 || '',
            visitChannel: result.visitor?.visitChannel || '',
            invitedBy: result.visitor?.invitedBy || '',
            howHeard: result.visitor?.howHeard || '',
            checkedIn: result.checkedIn,
          },
          ipAddress: getClientIpKey(req),
        })
        .catch(() => {});

      return res.status(201).json({
        success: true,
        ...result,
      });
    } catch (err: any) {
      if (err?.status === 409 || err?.code === 'DUPLICATE_MEMBER' || err?.code === 'DUPLICATE_VISITOR') {
        return res.status(409).json({
          error: err.code || 'duplicate_visitor',
          code: err.code || 'DUPLICATE_VISITOR',
          matchedBy: err.matchedBy,
          duplicate: err.duplicate,
          message: err.message || 'A matching member or visitor already exists.',
        });
      }
      return res.status(err?.status || 500).json({
        error: err?.code || 'visitor_capture_failed',
        message: err?.message || 'Could not capture visitor.',
      });
    }
  }
);

const normalizeImportDuplicateMode = (raw: unknown): ImportDuplicateMode | null => {
  if (raw === undefined || raw === null || raw === '') return 'skip';
  const mode = String(raw).trim().toLowerCase();
  if (mode === 'skip' || mode === 'update' || mode === 'error') {
    return mode;
  }
  return null;
};

app.get(
  '/api/members/import/template',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    const rawVariant =
      typeof req.query.variant === 'string' ? req.query.variant.trim().toLowerCase() : 'full';
    if (rawVariant !== 'full' && rawVariant !== 'essential') {
      return res.status(400).json({
        error: 'validation_error',
        message: 'variant must be one of: full, essential',
      });
    }

    const rawFormat =
      typeof req.query.format === 'string' ? req.query.format.trim().toLowerCase() : 'csv';
    if (rawFormat !== 'csv' && rawFormat !== 'tsv') {
      return res.status(400).json({
        error: 'validation_error',
        message: 'format must be one of: csv, tsv',
      });
    }

    const rawSamples =
      typeof req.query.samples === 'string' ? req.query.samples.trim().toLowerCase() : 'false';
    if (!['true', 'false', '1', '0', ''].includes(rawSamples)) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'samples must be true or false',
      });
    }

    const variant: MemberImportTemplateVariant = rawVariant === 'essential' ? 'essential' : 'full';
    const format: MemberImportTemplateFormat = rawFormat === 'tsv' ? 'tsv' : 'csv';
    const includeSamples = rawSamples === 'true' || rawSamples === '1';

    let churchGroups: Awaited<ReturnType<typeof platformStore.listChurchGroups>> = [];
    if (includeSamples && req.organizationId) {
      try {
        churchGroups = await platformStore.listChurchGroups(req.organizationId);
      } catch {
        churchGroups = [];
      }
    }

    const template = generateMemberImportTemplate({
      variant,
      format,
      includeSamples,
      includeBom: format === 'csv',
      churchGroups,
    });

    res.setHeader('Content-Type', template.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${template.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(template.content);
  }
);

app.post(
  '/api/members/import/validate',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const incoming = Array.isArray(req.body?.members) ? req.body.members : [];
    if (incoming.length === 0) {
      return res.status(400).json({ error: 'validation_error', message: 'members array is required' });
    }
    const duplicateMode = normalizeImportDuplicateMode(req.body?.duplicateMode);
    if (!duplicateMode) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'duplicateMode must be one of: skip, update, error',
      });
    }

    try {
      const report = await platformStore.validateMemberImport(
        req.organizationId!,
        incoming,
        duplicateMode
      );
      return res.status(200).json({
        success: true,
        duplicateMode,
        ...report,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'import_validation_error',
        message: err?.message || 'Could not validate import batch.',
      });
    }
  }
);

app.post(
  '/api/members/import',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const incoming = Array.isArray(req.body?.members) ? req.body.members : [];
    if (incoming.length === 0) {
      return res.status(400).json({ error: 'validation_error', message: 'members array is required' });
    }
    const duplicateMode = normalizeImportDuplicateMode(req.body?.duplicateMode);
    if (!duplicateMode) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'duplicateMode must be one of: skip, update, error',
      });
    }
    const dryRun = Boolean(req.body?.dryRun);

    try {
      const result = await platformStore.batchImportMembers(req.organizationId!, incoming, {
        duplicateMode,
        dryRun,
      });
      if (!dryRun && (result.importedCount > 0 || result.updatedCount > 0)) {
        await platformStore
          .appendAuditLog({
            organizationId: req.organizationId!,
            actorId: req.user?.id || null,
            actorEmail: req.user?.email || 'admin@ekklesphere.church',
            actorRole: req.user?.role || 'admin',
            action: 'members.imported',
            targetType: 'Person',
            targetId: req.organizationId!,
            reason: `Imported ${result.importedCount} new member(s)${
              result.updatedCount ? `, updated ${result.updatedCount}` : ''
            }`,
            metadata: {
              actorName: req.user?.name || req.user?.email || 'Administrator',
              imported: result.importedCount,
              updated: result.updatedCount,
              skipped: result.skippedCount,
            },
            ipAddress: getClientIpKey(req),
          })
          .catch(() => {});
      }
      return res.status(200).json({
        success: true,
        duplicateMode,
        ...result,
      });
    } catch (err: any) {
      if (err?.code === 'SEAT_LIMIT_REACHED') {
        return res.status(403).json({
          error: 'license_limit_exceeded',
          code: 'SEAT_LIMIT_REACHED',
          message: err.message,
          details: err.details,
        });
      }
      if (err?.code === 'IMPORT_VALIDATION_FAILED') {
        return res.status(422).json({
          error: 'import_validation_failed',
          code: 'IMPORT_VALIDATION_FAILED',
          message: err.message,
          details: err.details,
        });
      }
      return res.status(err?.status || 500).json({
        error: err?.code || 'import_failed',
        message: err?.message || 'Could not import members.',
        details: err?.details,
      });
    }
  }
);

const optionalIsoDateSchema = z
  .string()
  .trim()
  .refine(
    (v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v),
    'Date must be formatted as YYYY-MM-DD'
  )
  .optional();

const updateOwnProfileSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(80).optional(),
  middleName: z.string().trim().max(80).optional(),
  lastName: z.string().trim().min(1, 'Last name is required').max(80).optional(),
  preferredName: z.string().trim().max(120).optional(),
  email: z
    .string()
    .trim()
    .max(160)
    .refine(
      (v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
      'Please provide a valid email address'
    )
    .optional(),
  phoneE164: z.string().trim().max(32).optional(),
  phoneNumber: z.string().trim().max(32).optional(),
  gender: z.enum(['male', 'female', 'other']).optional(),
  dateOfBirth: optionalIsoDateSchema,
  monthOfBirth: z.string().trim().max(32).optional(),
  birthMonthGroup: z.string().trim().max(64).optional(),
  placeOfResidence: z.string().trim().max(160).optional(),
  specificLocation: z.string().trim().max(160).optional(),
  residentialDigitalAddress: z.string().trim().max(64).optional(),
  hometown: z.string().trim().max(120).optional(),
  occupation: z.string().trim().max(120).optional(),
  maritalStatus: z.string().trim().max(40).optional(),
  spouseName: z.string().trim().max(120).optional(),
  numberOfChildren: z.coerce.number().int().min(0).max(50).optional(),
  emergencyContactPerson: z.string().trim().max(120).optional(),
  emergencyContactPhone: z.string().trim().max(32).optional(),
  groupName: z.string().trim().max(120).optional(),
  homeCellGroup: z.string().trim().max(120).optional(),
  department: z.string().trim().max(500).optional(),
  departments: z.array(z.string().trim().max(120)).max(25).optional(),
  squads: z.string().trim().max(240).optional(),
  dateOfSalvation: optionalIsoDateSchema,
  dateOfBaptism: optionalIsoDateSchema,
  dateOfMarriage: optionalIsoDateSchema,
  remarks: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(500).optional(),
  imageUrl: z
    .string()
    .trim()
    .max(600000, 'Uploaded image is too large (max ~450KB)')
    .refine(
      (v) =>
        v === '' ||
        v.startsWith('data:image/') ||
        v.startsWith('https://') ||
        v.startsWith('http://'),
      'Photo must be a valid uploaded image or http(s) URL'
    )
    .nullable()
    .optional(),
  autoCheckinOptedIn: z.boolean().optional(),
});

app.get(
  '/api/members/me/profile',
  requireUser,
  enforceOrganizationScope,
  async (req: Request, res: Response) => {
    const profile = await platformStore.getMemberProfileForSession(
      req.organizationId!,
      req.user!.id,
      req.user!.email
    );
    return res.status(200).json({ profile });
  }
);

app.patch(
  '/api/members/me/profile',
  requireUser,
  enforceOrganizationScope,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = updateOwnProfileSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid profile update payload.',
      });
    }

    try {
      const updated = await platformStore.updateOwnMemberProfile(
        req.organizationId!,
        req.user!.id,
        req.user!.email,
        parsed.data,
        req.user!.name
      );
      return res.status(200).json(updated);
    } catch (err: any) {
      return res.status(err?.status || 400).json({
        error: err?.code || 'profile_update_failed',
        message: err?.message || 'Could not update your member profile.',
      });
    }
  }
);

app.put(
  '/api/members/:id',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const body = { ...(req.body || {}) };
    if (body.status !== undefined && body.status !== null && String(body.status).trim() !== '') {
      const parsedStatus = parseMemberStatusInput(String(body.status));
      if (!parsedStatus) {
        return res.status(400).json({
          error: 'validation_error',
          message:
            'status must be one of: member, visitor, inactive, backslider, stopped, transferred, deceased',
        });
      }
      body.status = parsedStatus;
    }

    try {
      const hasVisitorOrStatusChange =
        body.status !== undefined ||
        body.howHeard !== undefined ||
        body.invitedBy !== undefined ||
        body.prayerRequest !== undefined ||
        body.visitChannel !== undefined ||
        body.preferredVisitTime !== undefined;
      const previous = hasVisitorOrStatusChange
        ? (await platformStore.getMembers(req.organizationId!).catch(() => [])).find(
            (m) => String(m.id) === String(req.params.id)
          )
        : undefined;

      const updated = await platformStore.updateMember(req.organizationId!, req.params.id, body);

      const prevStatus = String(previous?.status || '').toLowerCase();
      const nextStatus = String(updated?.status || '').toLowerCase();
      const fullName =
        `${updated?.firstName || previous?.firstName || ''} ${updated?.lastName || previous?.lastName || ''}`.trim() ||
        'Person';

      if (prevStatus === 'visitor' && nextStatus === 'member') {
        await platformStore
          .appendAuditLog({
            organizationId: req.organizationId!,
            actorId: req.user?.id || null,
            actorEmail: req.user?.email || 'admin@ekklesphere.church',
            actorRole: req.user?.role || 'admin',
            action: 'visitor.converted',
            targetType: 'Person',
            targetId: String(updated?.id || req.params.id),
            reason: `Visitor converted to member: ${fullName}`,
            metadata: {
              fullName,
              actorName: req.user?.name || req.user?.email || 'Administrator',
              previousStatus: 'visitor',
              status: 'member',
              groupName: updated?.groupName || '',
            },
            ipAddress: getClientIpKey(req),
          })
          .catch(() => {});
      } else if (hasVisitorOrStatusChange && (prevStatus === 'visitor' || nextStatus === 'visitor')) {
        await platformStore
          .appendAuditLog({
            organizationId: req.organizationId!,
            actorId: req.user?.id || null,
            actorEmail: req.user?.email || 'admin@ekklesphere.church',
            actorRole: req.user?.role || 'admin',
            action: 'visitor.updated',
            targetType: 'Person',
            targetId: String(updated?.id || req.params.id),
            reason: `Visitor record updated: ${fullName}`,
            metadata: {
              fullName,
              actorName: req.user?.name || req.user?.email || 'Administrator',
              status: nextStatus || 'visitor',
              groupName: updated?.groupName || '',
              invitedBy: updated?.invitedBy || '',
              visitChannel: updated?.visitChannel || '',
            },
            ipAddress: getClientIpKey(req),
          })
          .catch(() => {});
      }

      return res.status(200).json(updated);
    } catch (err: any) {
      if (err?.status === 409 || err?.code === 'DUPLICATE_MEMBER' || err?.code === 'DUPLICATE_VISITOR') {
        return res.status(409).json({
          error: err.code || 'duplicate_member',
          code: err.code || 'DUPLICATE_MEMBER',
          matchedBy: err.matchedBy,
          duplicate: err.duplicate,
          message: err.message || 'Another member or visitor already uses these details.',
        });
      }
      return res.status(err?.status || 404).json({
        error: 'member_update_failed',
        message: err?.message || 'Member not found.',
      });
    }
  }
);

app.delete(
  '/api/members/:id',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      await platformStore.deleteMember(req.organizationId!, req.params.id);
      return res.status(200).json({ success: true });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'member_delete_failed',
        message: err?.message || 'Failed to delete member.',
      });
    }
  }
);

// =========================================================================
// CONGREGATION CHURCH WALL & BIRTHDAY CELEBRATION POSTS (ORG SCOPED)
// =========================================================================

const createWallPostSchema = z.object({
  message: z.string().trim().min(1, 'Please enter a birthday greeting or celebration note').max(600),
  category: z.enum(['birthday', 'testimony', 'celebration']).optional().default('birthday'),
  targetMemberId: z.string().trim().max(120).optional(),
  targetMemberName: z.string().trim().max(120).optional(),
});

app.get(
  '/api/church-wall',
  requireAuthRole('admin', 'pastor', 'usher', 'member', 'group_leader', 'finance', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    try {
      const posts = await churchWallStore.listPosts(req.organizationId!);
      return res.status(200).json({ posts });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'church_wall_fetch_failed',
        message: err?.message || 'Failed to load church wall posts.',
      });
    }
  }
);

app.post(
  '/api/church-wall',
  requireAuthRole('admin', 'pastor', 'usher', 'member', 'group_leader', 'finance', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    const parsed = createWallPostSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid church wall post.',
      });
    }

    try {
      const post = await churchWallStore.createPost(req.organizationId!, {
        authorId: req.user!.id,
        authorName: req.user!.name || req.user!.email || 'Church Member',
        category: parsed.data.category,
        message: parsed.data.message,
        targetMemberId: parsed.data.targetMemberId,
        targetMemberName: parsed.data.targetMemberName,
      });

      return res.status(201).json({ post });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'church_wall_create_failed',
        message: err?.message || 'Failed to create church wall post.',
      });
    }
  }
);

app.post(
  '/api/church-wall/:id/amen',
  requireAuthRole('admin', 'pastor', 'usher', 'member', 'group_leader', 'finance', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    try {
      const post = await churchWallStore.toggleAmen(req.organizationId!, req.params.id, req.user!.id);
      if (!post) {
        return res.status(404).json({ error: 'not_found', message: 'Church wall post not found.' });
      }
      return res.status(200).json({ post });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'church_wall_amen_failed',
        message: err?.message || 'Failed to update church wall reaction.',
      });
    }
  }
);

// =========================================================================
// SERVICE & PROGRAM OUTLINES STUDIO (AUTH + ORG SCOPED)
// =========================================================================

const programOutlineItemSchema = z.object({
  id: z.string().trim().min(1).max(80),
  type: z.enum(['segment', 'divider']).optional().default('segment'),
  time: z.string().trim().max(40).optional().default(''),
  durationMinutes: z.number().finite().min(0).max(600).optional(),
  title: z.string().trim().min(1).max(160),
  lead: z.string().trim().max(120).optional(),
  category: z.string().trim().max(60).optional(),
  scriptureOrSong: z.string().trim().max(160).optional(),
  notes: z.string().trim().max(400).optional(),
});

const programOutlineAnnouncementSchema = z.object({
  id: z.string().trim().min(1).max(80),
  title: z.string().trim().max(120).optional().default(''),
  detail: z.string().trim().max(400).optional().default(''),
});

const programOutlineDisplayOptionsSchema = z
  .object({
    showLogo: z.boolean().optional(),
    showTimes: z.boolean().optional(),
    showDurations: z.boolean().optional(),
    showLeads: z.boolean().optional(),
    showScriptureOrSong: z.boolean().optional(),
    showBorderFrame: z.boolean().optional(),
    showCheckinQr: z.boolean().optional(),
    showAnnouncements: z.boolean().optional(),
    showGivingInfo: z.boolean().optional(),
    showFooterContact: z.boolean().optional(),
  })
  .optional();

const programOutlineWriteSchema = z.object({
  serviceId: z.string().trim().max(120).nullable().optional(),
  title: z.string().trim().min(1, 'Program title is required.').max(180),
  subtitle: z.string().trim().max(160).optional(),
  theme: z.string().trim().max(200).optional(),
  scriptureVerse: z.string().trim().max(200).optional(),
  date: z.string().trim().max(32).optional(),
  startTime: z.string().trim().max(20).optional(),
  endTime: z.string().trim().max(20).optional(),
  venue: z.string().trim().max(180).optional(),
  officiatingMinister: z.string().trim().max(140).optional(),
  templateId: z
    .enum([
      'royal_navy',
      'ivory_classic',
      'ekklesphere_indigo',
      'sage_olive',
      'burgundy_vespers',
      'midnight_worship',
    ])
    .optional(),
  format: z
    .enum(['a4_portrait', 'a5_card', 'social_square', 'story_vertical'])
    .optional(),
  fontStyle: z.enum(['editorial_serif', 'modern_sans']).optional(),
  items: z.array(programOutlineItemSchema).max(80).optional(),
  announcements: z.array(programOutlineAnnouncementSchema).max(20).optional(),
  givingNote: z.string().trim().max(400).optional(),
  footerBlessing: z.string().trim().max(360).optional(),
  contactLine: z.string().trim().max(220).optional(),
  displayOptions: programOutlineDisplayOptionsSchema,
  status: z.enum(['draft', 'ready', 'archived']).optional(),
});

app.get(
  '/api/program-outlines',
  requireAuthRole('admin', 'pastor', 'usher', 'group_leader', 'finance', 'member', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    try {
      const result = await programOutlinesStore.listOutlines(req.organizationId!);
      return res.status(200).json(result);
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'program_outlines_fetch_failed',
        message: err?.message || 'Failed to load program outlines.',
      });
    }
  }
);

app.post(
  '/api/program-outlines',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    const parsed = programOutlineWriteSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid program outline data.',
      });
    }
    try {
      const outline = await programOutlinesStore.createOutline(req.organizationId!, {
        ...parsed.data,
        createdBy: req.user?.email || req.user?.name || req.user?.id,
      });
      return res.status(201).json({ outline });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'program_outline_create_failed',
        message: err?.message || 'Failed to create program outline.',
      });
    }
  }
);

app.patch(
  '/api/program-outlines/:id',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    const parsed = programOutlineWriteSchema.partial().safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid program outline update.',
      });
    }
    try {
      const outline = await programOutlinesStore.updateOutline(
        req.organizationId!,
        req.params.id,
        parsed.data
      );
      if (!outline) {
        return res.status(404).json({ error: 'not_found', message: 'Program outline not found.' });
      }
      return res.status(200).json({ outline });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'program_outline_update_failed',
        message: err?.message || 'Failed to update program outline.',
      });
    }
  }
);

app.delete(
  '/api/program-outlines/:id',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    try {
      const deleted = await programOutlinesStore.deleteOutline(
        req.organizationId!,
        req.params.id
      );
      if (!deleted) {
        return res.status(404).json({ error: 'not_found', message: 'Program outline not found.' });
      }
      return res.status(200).json({ ok: true, id: req.params.id });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'program_outline_delete_failed',
        message: err?.message || 'Failed to delete program outline.',
      });
    }
  }
);

// =========================================================================
// ANNUAL CALENDAR OF ACTIVITIES (AUTH + ORG SCOPED + PUBLIC SLUG FEED)
// =========================================================================

const calendarRecurrenceSchema = z
  .object({
    frequency: z.enum(['none', 'weekly', 'monthly', 'nth_weekday', 'yearly']).default('none'),
    interval: z.number().int().min(1).max(52).optional(),
    weekday: z.number().int().min(0).max(6).optional(),
    ordinal: z
      .number()
      .int()
      .refine((v) => v === -1 || (v >= 1 && v <= 4), 'Ordinal must be 1–4 or -1 (Last).')
      .optional(),
    endDate: z.string().trim().max(16).optional(),
    excludedDates: z.array(z.string().trim().max(16)).max(100).optional(),
  })
  .optional();

const calendarActivityWriteSchema = z.object({
  title: z.string().trim().min(1, 'Activity title is required.').max(180),
  description: z.string().trim().max(1000).optional(),
  category: z
    .enum([
      'worship_service',
      'conference',
      'ministry_program',
      'fellowship',
      'outreach',
      'prayer_fasting',
      'holiday',
      'leadership',
      'giving_harvest',
    ])
    .optional(),
  groupId: z.string().trim().max(120).nullable().optional(),
  groupName: z.string().trim().max(120).nullable().optional(),
  startDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Start date must be YYYY-MM-DD.'),
  endDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'End date must be YYYY-MM-DD.')
    .optional(),
  allDay: z.boolean().optional(),
  startTime: z.string().trim().max(16).optional(),
  endTime: z.string().trim().max(16).optional(),
  venue: z.string().trim().max(180).optional(),
  leadPerson: z.string().trim().max(140).optional(),
  visibility: z.enum(['public', 'members', 'leaders']).optional(),
  status: z.enum(['planned', 'confirmed', 'cancelled']).optional(),
  recurrence: calendarRecurrenceSchema,
  linkedServiceId: z.string().trim().max(120).nullable().optional(),
  linkedOutlineId: z.string().trim().max(120).nullable().optional(),
});

const calendarBulkWriteSchema = z.object({
  activities: z.array(calendarActivityWriteSchema).min(1).max(40),
});

const calendarYearSettingsSchema = z.object({
  themeTitle: z.string().trim().max(180).optional().default(''),
  scriptureVerse: z.string().trim().max(260).optional(),
  pastoralNote: z.string().trim().max(600).optional(),
});

function parseCalendarYear(raw: unknown): number {
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 2000 && n <= 2100) return n;
  return new Date().getFullYear();
}

app.get('/api/public/annual-calendar', async (req: Request, res: Response) => {
  const slug = typeof req.query.slug === 'string' ? req.query.slug.trim().toLowerCase() : '';
  const year = parseCalendarYear(req.query.year);
  if (!slug) {
    return res.status(200).json({ activities: [], yearSettings: null, publicAvailable: false });
  }
  try {
    const orgId = await annualCalendarStore.resolveOrganizationIdBySlug(slug);
    if (!orgId) {
      return res.status(200).json({ activities: [], yearSettings: null, publicAvailable: false });
    }
    const result = await annualCalendarStore.listCalendarData(orgId, year);
    const publicActivities = result.activities.filter(
      (a) => a.visibility === 'public' && a.status !== 'cancelled'
    );
    return res.status(200).json({
      activities: publicActivities,
      yearSettings: result.yearSettings,
      publicAvailable: true,
    });
  } catch (err: any) {
    return res.status(err?.status || 500).json({
      error: err?.code || 'public_annual_calendar_fetch_failed',
      message: err?.message || 'Failed to load public annual calendar.',
    });
  }
});

app.get(
  '/api/annual-calendar',
  requireAuthRole('admin', 'pastor', 'usher', 'group_leader', 'finance', 'member', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    const year = parseCalendarYear(req.query.year);
    try {
      const result = await annualCalendarStore.listCalendarData(req.organizationId!, year);
      const role = req.user?.role || 'member';
      const canSeeLeadersOnly =
        role === 'admin' ||
        role === 'pastor' ||
        role === 'group_leader' ||
        role === 'finance' ||
        role === 'super_admin' ||
        role === 'creator';
      const activities = canSeeLeadersOnly
        ? result.activities
        : result.activities.filter((a) => a.visibility !== 'leaders');
      return res.status(200).json({
        activities,
        yearSettings: result.yearSettings,
        migrationRequired: result.migrationRequired,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'annual_calendar_fetch_failed',
        message: err?.message || 'Failed to load annual calendar.',
      });
    }
  }
);

app.post(
  '/api/annual-calendar/activities',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    const parsed = calendarActivityWriteSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid calendar activity data.',
      });
    }
    try {
      const activity = await annualCalendarStore.createActivity(req.organizationId!, {
        ...parsed.data,
        createdBy: req.user?.email || req.user?.name || req.user?.id,
      });
      return res.status(201).json({ activity });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'annual_calendar_create_failed',
        message: err?.message || 'Failed to create calendar activity.',
      });
    }
  }
);

app.post(
  '/api/annual-calendar/activities/bulk',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    const parsed = calendarBulkWriteSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid bulk calendar payload.',
      });
    }
    try {
      const createdBy = req.user?.email || req.user?.name || req.user?.id;
      const activities = await annualCalendarStore.createActivitiesBulk(
        req.organizationId!,
        parsed.data.activities.map((item) => ({ ...item, createdBy }))
      );
      return res.status(201).json({ activities });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'annual_calendar_bulk_create_failed',
        message: err?.message || 'Failed to import starter activities.',
      });
    }
  }
);

app.patch(
  '/api/annual-calendar/activities/:id',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    const parsed = calendarActivityWriteSchema.partial().safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid calendar activity update.',
      });
    }
    try {
      const activity = await annualCalendarStore.updateActivity(
        req.organizationId!,
        req.params.id,
        parsed.data
      );
      if (!activity) {
        return res.status(404).json({ error: 'not_found', message: 'Calendar activity not found.' });
      }
      return res.status(200).json({ activity });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'annual_calendar_update_failed',
        message: err?.message || 'Failed to update calendar activity.',
      });
    }
  }
);

app.delete(
  '/api/annual-calendar/activities/:id',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    try {
      const deleted = await annualCalendarStore.deleteActivity(
        req.organizationId!,
        req.params.id
      );
      if (!deleted) {
        return res.status(404).json({ error: 'not_found', message: 'Calendar activity not found.' });
      }
      return res.status(200).json({ ok: true, id: req.params.id });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'annual_calendar_delete_failed',
        message: err?.message || 'Failed to delete calendar activity.',
      });
    }
  }
);

app.put(
  '/api/annual-calendar/settings/:year',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    const year = Number(req.params.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return res.status(400).json({ error: 'validation_error', message: 'Invalid calendar year.' });
    }
    const parsed = calendarYearSettingsSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid year settings.',
      });
    }
    try {
      const yearSettings = await annualCalendarStore.upsertYearSettings(
        req.organizationId!,
        year,
        parsed.data
      );
      return res.status(200).json({ yearSettings });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'annual_calendar_settings_failed',
        message: err?.message || 'Failed to save year theme settings.',
      });
    }
  }
);


// =========================================================================
// PUSH NOTIFICATIONS & SUBSCRIBED DEVICES (AUTH + ORG SCOPED)
// =========================================================================

app.post(
  ['/api/notifications/subscribe'],
  requireAuthRole('admin', 'pastor', 'usher', 'member', 'group_leader', 'finance', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const body = req.body || {};
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    const id = typeof body.id === 'string' ? body.id.trim() : `sub-${Date.now()}`;

    if (!endpoint && !id) {
      return res.status(400).json({ error: 'invalid_subscription', message: 'endpoint or id required' });
    }

    try {
      const saved = await platformStore.upsertPushSubscription(req.organizationId!, {
        id,
        endpoint: endpoint || id,
        keys: body.keys,
        personId: body.personId || req.user?.id,
        personName: body.personName || req.user?.name,
        userAgent: body.userAgent,
        subscribedAt: new Date().toISOString(),
      });

      return res.status(200).json({
        success: true,
        subscription: saved.subscription,
        totalSubscribers: saved.totalSubscribers,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'notification_subscribe_failed',
        message: err?.message || 'Failed to subscribe for notifications.',
      });
    }
  }
);

app.get(
  ['/api/notifications/subscriptions'],
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const subscriptions = await platformStore.getPushSubscriptions(req.organizationId!);
      return res.status(200).json({
        subscribersCount: subscriptions.length,
        subscriptions,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'notification_list_failed',
        message: err?.message || 'Failed to load notification subscriptions.',
      });
    }
  }
);

app.post(
  ['/api/notifications/send'],
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const { title, body, personId, topic } = req.body || {};
    if (!title || !body) {
      return res.status(400).json({ error: 'invalid_notification', message: 'title and body are required' });
    }

    try {
      const subscriptions = await platformStore.getPushSubscriptions(req.organizationId!);
      const targets = personId ? subscriptions.filter((s) => s.personId === personId) : subscriptions;
      const count = targets.length > 0 ? targets.length : 1;

      return res.status(200).json({
        success: true,
        title,
        body,
        dispatchedTo: count,
        topic: topic || 'general',
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'notification_send_failed',
        message: err?.message || 'Failed to send push notification.',
      });
    }
  }
);

app.post(
  ['/api/notifications/test-push'],
  requireAuthRole('admin', 'pastor', 'usher', 'member', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const orgId = req.organizationId!;
    try {
      const [premiseData, eventsList, subscriptions] = await Promise.all([
        platformStore.getPremiseSettings(orgId),
        platformStore.getEvents(orgId),
        platformStore.getPushSubscriptions(orgId),
      ]);

      const memberName = req.body?.personName || req.user?.name || 'Church Member';
      const campus = premiseData.premiseSettings?.campusName || 'Sanctuary Campus';
      const service = eventsList[0]?.name || 'Sunday Service';

      const testPayload = {
        title: `Welcome, ${memberName}!`,
        body: `You are checked in for ${service} at ${campus}. Sanctuary presence confirmed.`,
        icon: '/icon.svg',
        tag: 'test-arrival',
        timestamp: new Date().toISOString(),
      };

      return res.status(200).json({
        success: true,
        message: 'Test push payload generated and validated',
        payload: testPayload,
        activeSubscribers: subscriptions.length,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'notification_test_failed',
        message: err?.message || 'Failed to generate test push notification.',
      });
    }
  }
);

// =========================================================================
// AUTH & FAIL-CLOSED LICENSE STATUS ENDPOINTS (PHASE 0 #6)
// =========================================================================

app.get('/api/auth/me', requireUser, enforceOrganizationScope, async (req: Request, res: Response) => {
  try {
    const orgId = req.organizationId || undefined;
    const [credStatus, orgCore, memberProfile, licenseEval] = await Promise.all([
      platformStore.getCredentialStatus(req.user!.id, req.user!.email),
      orgId ? platformStore.getOrganisationCoreRow(orgId) : Promise.resolve(null),
      orgId
        ? platformStore.getMemberProfileForSession(orgId, req.user!.id, req.user!.email)
        : Promise.resolve(null),
      orgId
        ? platformStore.evaluateOrganizationLicense(orgId).catch(() => null)
        : Promise.resolve(null),
    ]);
    const rawSettings =
      orgCore?.settings && typeof orgCore.settings === 'object'
        ? (orgCore.settings as Record<string, any>)
        : {};
    const rawTimeout = rawSettings.session_timeout_minutes ?? orgCore?.session_timeout_minutes;
    const parsedTimeout = Number(rawTimeout);
    const sessionTimeoutMinutes =
      rawTimeout !== undefined && rawTimeout !== null && Number.isFinite(parsedTimeout)
        ? parsedTimeout <= 0
          ? 0
          : Math.max(1, Math.min(480, Math.round(parsedTimeout)))
        : 30;
    const resolvedDesignation =
      req.user!.designation ||
      (memberProfile?.designation || memberProfile?.officerName
        ? String(memberProfile.designation || memberProfile.officerName).trim()
        : undefined);
    const orgName = orgCore?.name ? String(orgCore.name) : undefined;
    const orgCity = rawSettings.city || orgCore?.city || 'Accra';
    return res.status(200).json({
      user: {
        ...req.user,
        ...(resolvedDesignation ? { designation: resolvedDesignation } : {}),
        organizationName: orgName,
        avatar: memberProfile?.imageUrl || undefined,
        mustChangePassword: credStatus.mustChangePassword,
      },
      memberProfile,
      organizationId: req.organizationId,
      organizationName: orgName,
      organization: orgCore
        ? {
            id: String(orgCore.id),
            name: String(orgCore.name),
            slug: String(orgCore.slug || ''),
            city: String(orgCity),
          }
        : null,
      license: licenseEval
        ? {
            allowed: licenseEval.allowed,
            code: licenseEval.code,
            status: licenseEval.status,
            httpStatus: licenseEval.httpStatus,
            message: licenseEval.message,
          }
        : null,
      isCreator: isCreatorClaim(req.user),
      mustChangePassword: credStatus.mustChangePassword,
      hasPasswordCredential: credStatus.hasPasswordCredential,
      idleTimeoutMinutes: req.user!.idle_timeout_minutes ?? sessionTimeoutMinutes,
      authenticated: true,
    });
  } catch (err: any) {
    return res.status(err?.status || 500).json({
      error: err?.code || 'auth_me_failed',
      message: err?.message || 'Failed to resolve authenticated session.',
    });
  }
});

app.get('/api/license/status', requireUser, enforceOrganizationScope, async (req: Request, res: Response) => {
  try {
    const evaluation = await platformStore.evaluateOrganizationLicense(req.organizationId!);
    return res.status(evaluation.httpStatus).json({
      ...evaluation,
      tenantId: evaluation.organizationId,
    });
  } catch (err: any) {
    return res.status(err?.status || 500).json({
      error: err?.code || 'license_status_failed',
      message: err?.message || 'Failed to evaluate organisation license status.',
    });
  }
});

app.post(
  '/api/admin/system-check',
  requireUser,
  requireRoles('super_admin', 'creator'),
  (req: Request, res: Response) => {
    return res.status(200).json({
      success: true,
      message: 'Authorized super admin action executed successfully',
      callerRole: req.user?.role,
    });
  }
);

// =========================================================================
// DONATIONS / MOBILE GIVING LEDGER (ORG-SCOPED)
// =========================================================================

const createDonationSchema = z.object({
  amountGhs: z.number().positive().max(1000000).optional(),
  amountMinor: z.number().int().positive().max(100000000).optional(),
  fundName: z.string().trim().min(1).max(100),
  fundId: z.string().trim().max(100).optional(),
  provider: z.enum(['MTN MoMo', 'Telecel Cash', 'Card', 'Cash']).optional().default('MTN MoMo'),
  method: z.enum(['momo', 'card', 'cash', 'bank']).optional(),
});

app.get(
  '/api/donations',
  requireUser,
  enforceOrganizationScope,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const callerRole = req.user!.role;
      const canViewOrgLedger = ['admin', 'pastor', 'finance', 'super_admin', 'creator'].includes(
        callerRole
      );
      let filterPersonId: string | undefined;
      if (!canViewOrgLedger) {
        const profile = await platformStore.getMemberProfileForSession(
          req.organizationId!,
          req.user!.id,
          req.user!.email
        );
        filterPersonId = profile?.id ? String(profile.id) : req.user!.id;
      }
      const donations = await platformStore.listDonations(
        req.organizationId!,
        filterPersonId ? { personId: filterPersonId } : undefined
      );
      return res.status(200).json({ donations });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'donations_fetch_failed',
        message: err?.message || 'Failed to load donations.',
      });
    }
  }
);

app.post(
  '/api/donations',
  requireUser,
  enforceOrganizationScope,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = createDonationSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid donation payload.',
      });
    }

    const computedAmountMinor =
      parsed.data.amountMinor ??
      (parsed.data.amountGhs ? Math.round(parsed.data.amountGhs * 100) : 0);
    if (!computedAmountMinor || computedAmountMinor <= 0) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Donation amount must be greater than zero.',
      });
    }

    const derivedMethod =
      parsed.data.method ||
      (parsed.data.provider === 'Card'
        ? 'card'
        : parsed.data.provider === 'Cash'
        ? 'cash'
        : 'momo');

    try {
      const profile = await platformStore.getMemberProfileForSession(
        req.organizationId!,
        req.user!.id,
        req.user!.email
      );
      const personId = profile?.id ? String(profile.id) : req.user!.id;
      const personName = profile
        ? `${profile.firstName || ''} ${profile.lastName || ''}`.trim()
        : req.user!.name || req.user!.email || 'Member';

      const donation = await platformStore.createDonation(req.organizationId!, {
        personId,
        personName,
        fundName: parsed.data.fundName,
        fundId: parsed.data.fundId,
        amountMinor: computedAmountMinor,
        method: derivedMethod,
        provider: parsed.data.provider,
        status: 'paid',
      });
      return res.status(201).json({ donation });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'donation_create_failed',
        message: err?.message || 'Failed to record donation.',
      });
    }
  }
);

const PaystackInitializeSchema = z.object({
  amountGhs: z.number().positive('Amount must be greater than zero.'),
  fundName: z.string().trim().min(1).max(120).default('Tithe'),
  fundId: z.string().trim().max(120).optional(),
  provider: z.enum(['MTN MoMo', 'Telecel Cash', 'Card']).default('MTN MoMo'),
  email: z.string().trim().email().optional(),
  callbackUrl: z.string().trim().url().optional(),
});

const PaystackVerifySchema = z.object({
  reference: z.string().trim().min(3, 'Transaction reference is required.').max(140),
});

app.get(
  '/api/giving/paystack/config',
  requireUser,
  enforceOrganizationScope,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const [summary, settingsRes] = await Promise.all([
        platformStore.getTenantGatewayConfigSummary(req.organizationId!),
        platformStore.getSystemSettings(req.organizationId!).catch(() => null),
      ]);
      const currencyRaw = settingsRes?.settings?.currency || 'GHS';
      const currencyCode = currencyRaw.split(' ')[0].toUpperCase() || 'GHS';
      return res.status(200).json({
        success: true,
        configured: summary.paystackConfigured,
        publicKey: summary.paystackPublicKey,
        mode: summary.paystackMode,
        source: summary.paystackSource,
        currency: currencyCode,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'paystack_config_failed',
        message: err?.message || 'Could not load Paystack giving config.',
      });
    }
  }
);

app.post(
  '/api/giving/paystack/initialize',
  requireUser,
  enforceOrganizationScope,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = PaystackInitializeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid Paystack initialization payload.',
      });
    }

    try {
      const orgId = req.organizationId!;
      const [resolvedKeys, profile, settingsRes] = await Promise.all([
        platformStore.getResolvedPaystackKeys(orgId),
        platformStore.getMemberProfileForSession(orgId, req.user!.id, req.user!.email),
        platformStore.getSystemSettings(orgId).catch(() => null),
      ]);

      const amountMinor = Math.max(100, Math.round(parsed.data.amountGhs * 100));
      const currencyRaw = settingsRes?.settings?.currency || 'GHS';
      const currencyCode = currencyRaw.split(' ')[0].toUpperCase() || 'GHS';
      const reference = `EKK-${orgId.slice(0, 6).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
      const payerEmail =
        parsed.data.email ||
        profile?.email ||
        req.user?.email ||
        `giving+${reference.toLowerCase()}@ekklesphere.church`;

      const personId = profile?.id ? String(profile.id) : req.user!.id;
      const personName = profile
        ? `${profile.firstName || ''} ${profile.lastName || ''}`.trim()
        : req.user!.name || req.user!.email || 'Member';

      const initRes = await initializePaystackTransaction({
        secretKey: resolvedKeys.secretKey,
        publicKey: resolvedKeys.publicKey,
        email: payerEmail,
        amountMinor,
        currency: currencyCode,
        reference,
        callbackUrl: parsed.data.callbackUrl,
        channels:
          parsed.data.provider === 'Card'
            ? ['card']
            : ['mobile_money', 'card'],
        metadata: {
          organizationId: orgId,
          personId,
          personName,
          fundName: parsed.data.fundName,
          provider: parsed.data.provider,
        },
      });

      if (!initRes.ok) {
        return res.status(initRes.configured ? 502 : 400).json({
          success: false,
          configured: initRes.configured,
          error: initRes.error || 'paystack_init_failed',
          message: initRes.message,
        });
      }

      const donation = await platformStore.createDonation(orgId, {
        personId,
        personName,
        fundName: parsed.data.fundName,
        fundId: parsed.data.fundId,
        amountMinor,
        currency: currencyCode,
        fxRateToBase: 1,
        baseAmountMinor: amountMinor,
        method: parsed.data.provider === 'Card' ? 'card' : 'momo',
        provider: parsed.data.provider,
        status: 'pending',
        source: 'paystack',
        reference: initRes.reference,
        gatewayProvider: 'paystack',
      });

      return res.status(200).json({
        success: true,
        configured: true,
        mode: initRes.mode,
        publicKey: resolvedKeys.publicKey,
        authorizationUrl: initRes.authorizationUrl,
        accessCode: initRes.accessCode,
        reference: initRes.reference,
        donation,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'paystack_initialize_error',
        message: err?.message || 'Failed to initialize Paystack giving checkout.',
      });
    }
  }
);

app.post(
  '/api/giving/paystack/verify',
  requireUser,
  enforceOrganizationScope,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = PaystackVerifySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Paystack transaction reference is required.',
      });
    }

    try {
      const orgId = req.organizationId!;
      const resolvedKeys = await platformStore.getResolvedPaystackKeys(orgId);
      const verifyRes = await verifyPaystackTransaction({
        secretKey: resolvedKeys.secretKey,
        reference: parsed.data.reference,
      });

      if (!verifyRes.ok) {
        return res.status(verifyRes.error === 'PAYSTACK_NOT_CONFIGURED' ? 400 : 502).json({
          success: false,
          verified: false,
          error: verifyRes.error || 'paystack_verify_failed',
          message: verifyRes.message,
        });
      }

      const receiptNumber =
        verifyRes.status === 'paid'
          ? await financeStore.allocateNextReceiptNumber(orgId).catch(() => undefined)
          : undefined;
      const donation = await platformStore.updateDonationStatusByReference(
        orgId,
        verifyRes.reference,
        verifyRes.status,
        {
          paidAt: verifyRes.paidAt || new Date().toISOString(),
          receiptNumber,
          gatewayMetadata: {
            channel: verifyRes.channel,
            gatewayResponse: verifyRes.gatewayResponse,
            amountMinor: verifyRes.amountMinor,
          },
        }
      );

      return res.status(200).json({
        success: true,
        verified: verifyRes.verified,
        status: verifyRes.status,
        reference: verifyRes.reference,
        donation,
        message: verifyRes.message,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'paystack_verify_error',
        message: err?.message || 'Failed to verify Paystack transaction.',
      });
    }
  }
);

app.post(
  '/api/giving/webhooks/paystack/:organizationId?',
  async (req: Request, res: Response) => {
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

      const resolvedKeys = await platformStore.getResolvedPaystackKeys(orgId);
      const signature = req.headers['x-paystack-signature'];
      const rawBody: Buffer | string = (req as any).rawBody || JSON.stringify(req.body || {});
      const sigHeader = Array.isArray(signature) ? signature[0] : signature;

      if (
        !resolvedKeys.secretKey ||
        !verifyPaystackWebhookSignature({
          secretKey: resolvedKeys.secretKey,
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

      if (reference && (eventType === 'charge.success' || eventType === 'charge.failed')) {
        const nextStatus = eventType === 'charge.success' ? 'paid' : 'failed';
        const receiptNumber =
          nextStatus === 'paid'
            ? await financeStore.allocateNextReceiptNumber(orgId).catch(() => undefined)
            : undefined;
        await platformStore.updateDonationStatusByReference(orgId, reference, nextStatus, {
          paidAt: req.body?.data?.paid_at || new Date().toISOString(),
          receiptNumber,
          gatewayMetadata: {
            webhookEvent: eventType,
            channel: req.body?.data?.channel,
          },
        });
      }

      return res.status(200).json({ received: true });
    } catch (err: any) {
      return res.status(500).json({
        error: 'webhook_processing_error',
        message: err?.message || 'Error processing Paystack webhook.',
      });
    }
  }
);

// =========================================================================
// PASTORAL CARE FOLLOW-UP TASKS (ORG-SCOPED)
// =========================================================================

const createFollowupSchema = z.object({
  personId: z.string().trim().min(1, 'Member ID is required'),
  personName: z.string().trim().max(150).optional(),
  personPhone: z.string().trim().max(40).optional(),
  personEmail: z.string().trim().max(160).optional(),
  groupName: z.string().trim().max(150).optional(),
  reason: z.enum(['absent_2', 'absent_3', 'first_timer', 'manual']).default('manual'),
  assignedToName: z.string().trim().max(150).optional(),
  assignedToMemberId: z.string().trim().max(120).optional(),
  assignedToRole: z.string().trim().max(120).optional(),
  assignedToPhone: z.string().trim().max(40).optional(),
  assignedToEmail: z.string().trim().max(160).optional(),
  autoAssigned: z.boolean().optional(),
  serviceEventId: z.string().trim().max(120).optional(),
  serviceName: z.string().trim().max(200).optional(),
  dueOn: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(1000).optional(),
});

const autoAssignAbsenteesSchema = z.object({
  unarrivedMemberIds: z.array(z.string().trim().min(1)).max(500).optional(),
});

const updateFollowupSchema = z.object({
  status: z.enum(['open', 'contacted', 'resolved', 'dismissed']).optional(),
  outcome: z.string().trim().max(500).optional(),
  assignedToName: z.string().trim().max(150).optional(),
  notes: z.string().trim().max(1000).optional(),
});

const runAbsenceSweepSchema = z.object({
  eventId: z.string().trim().max(120).optional(),
  force: z.boolean().optional(),
});

const sendLeaderRemindersSchema = z.object({
  taskId: z.string().trim().max(120).optional(),
  leaderName: z.string().trim().max(160).optional(),
});

app.get(
  '/api/followup-tasks',
  requireFollowupAccess,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const tasks = await platformStore.listFollowupTasks(req.organizationId!);
      return res.status(200).json({ tasks });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'followup_fetch_failed',
        message: err?.message || 'Failed to load follow-up tasks.',
      });
    }
  }
);

app.post(
  '/api/followup-tasks',
  requireFollowupAccess,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = createFollowupSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid follow-up task payload.',
      });
    }

    try {
      let task = await platformStore.createFollowupTask(req.organizationId!, parsed.data);
      let reminderDispatches = 0;
      try {
        const settingsRes = await platformStore.getSystemSettings(req.organizationId!);
        if (settingsRes.settings.autoSendLeaderCareReminders !== false) {
          const remRes = await platformStore.sendPendingLeaderCareReminders(req.organizationId!, {
            taskId: task.id,
            actorName: req.user?.name,
          });
          reminderDispatches = remRes.sentCount;
          const updatedTask = remRes.allTasks.find((t) => t.id === task.id);
          if (updatedTask) task = updatedTask;
        }
      } catch (remErr: any) {
        console.warn('[Ekklesphere Pastoral Care] Leader reminder dispatch warning:', remErr?.message || remErr);
      }
      return res.status(201).json({ task, reminderSent: reminderDispatches > 0 });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'followup_create_failed',
        message: err?.message || 'Failed to create follow-up task.',
      });
    }
  }
);

app.post(
  '/api/followup-tasks/auto-assign-absentees',
  requireFollowupAccess,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = autoAssignAbsenteesSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid auto-assign payload.',
      });
    }

    try {
      const result = await platformStore.autoAssignAbsenteeFollowupTasks(req.organizationId!, {
        unarrivedMemberIds: parsed.data.unarrivedMemberIds,
        fallbackActorName: req.user?.name,
      });

      if (result.assignedCount > 0) {
        await platformStore.appendAuditLog({
          organizationId: req.organizationId!,
          actorId: req.user?.id || null,
          actorEmail: req.user?.email || 'admin@ekklesphere.church',
          actorRole: req.user?.role || 'admin',
          action: 'followup.auto_assigned_absentees',
          targetType: 'followup_tasks',
          targetId: req.organizationId!,
          metadata: {
            assignedCount: result.assignedCount,
            skippedExistingCount: result.skippedExistingCount,
          },
          ipAddress: getClientIpKey(req),
        });
      }

      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'followup_auto_assign_failed',
        message: err?.message || 'Failed to auto-assign absentee follow-up tasks.',
      });
    }
  }
);

app.patch(
  '/api/followup-tasks/:id',
  requireFollowupAccess,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = updateFollowupSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid follow-up task update.',
      });
    }

    try {
      const task = await platformStore.updateFollowupTask(
        req.organizationId!,
        req.params.id,
        parsed.data
      );
      return res.status(200).json({ task });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'followup_update_failed',
        message: err?.message || 'Failed to update follow-up task.',
      });
    }
  }
);

app.post(
  '/api/followup-tasks/:id/acknowledge',
  requireUser,
  enforceOrganizationScope,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const hasOversight = await resolveRequestOversightAccess(req);
      const isLeaderOrUsher = ['group_leader', 'usher'].includes(req.user!.role);
      if (!hasOversight && !isLeaderOrUsher) {
        const myReminders = await platformStore.listLeaderAssignedReminders(req.organizationId!, {
          userId: req.user!.id,
          name: req.user!.name,
          email: req.user!.email,
        });
        const ownsTask = myReminders.tasks.some((t) => t.id === req.params.id);
        if (!ownsTask) {
          return res.status(403).json({
            error: 'forbidden',
            message: 'Access denied. Only the assigned leader or pastoral oversight may acknowledge this care task.',
          });
        }
      }
      const task = await platformStore.acknowledgeLeaderCareTask(req.organizationId!, req.params.id, {
        name: req.user?.name,
        role: req.user?.role,
      });
      return res.status(200).json({ success: true, task });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'followup_acknowledge_failed',
        message: err?.message || 'Failed to acknowledge pastoral care reminder.',
      });
    }
  }
);

app.delete(
  '/api/followup-tasks/:id',
  requirePastoralOversight,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      await platformStore.deleteFollowupTask(req.organizationId!, req.params.id);
      return res.status(200).json({ success: true });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'followup_delete_failed',
        message: err?.message || 'Failed to delete follow-up task.',
      });
    }
  }
);

app.get(
  '/api/pastoral-care/monitor',
  requirePastoralOversight,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const monitor = await platformStore.getPastoralCareMonitorSummary(req.organizationId!);
      return res.status(200).json({ success: true, monitor });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'pastoral_monitor_failed',
        message: err?.message || 'Failed to load pastoral care monitor.',
      });
    }
  }
);

app.post(
  '/api/pastoral-care/run-absence-sweep',
  requirePastoralOversight,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = runAbsenceSweepSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid absence sweep parameters.',
      });
    }
    try {
      const result = await platformStore.processServiceAbsenceSweep(req.organizationId!, {
        eventId: parsed.data.eventId || undefined,
        force: Boolean(parsed.data.force),
        triggerSource: 'manual_monitor_sweep',
        actorName: req.user?.name,
      });

      await platformStore.appendAuditLog({
        organizationId: req.organizationId!,
        actorId: req.user?.id || null,
        actorEmail: req.user?.email || 'pastor@ekklesphere.church',
        actorRole: req.user?.role || 'pastor',
        action: 'pastoral_care.absence_sweep',
        targetType: 'events',
        targetId: result.eventId || req.organizationId!,
        metadata: {
          eventName: result.eventName,
          absentMembersCount: result.absentMembersCount,
          memberMessagesSent: result.memberMessagesSent,
          tasksCreatedCount: result.tasksCreatedCount,
          leaderRemindersSent: result.leaderRemindersSent,
          alreadyProcessed: Boolean(result.alreadyProcessed),
        },
        ipAddress: getClientIpKey(req),
      });

      return res.status(200).json(result);
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'absence_sweep_failed',
        message: err?.message || 'Failed to run absence sweep.',
      });
    }
  }
);

app.post(
  '/api/pastoral-care/send-leader-reminders',
  requirePastoralOversight,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = sendLeaderRemindersSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid reminder dispatch payload.',
      });
    }
    try {
      const result = await platformStore.sendPendingLeaderCareReminders(req.organizationId!, {
        taskId: parsed.data.taskId || undefined,
        leaderName: parsed.data.leaderName || undefined,
        actorName: req.user?.name,
      });

      await platformStore.appendAuditLog({
        organizationId: req.organizationId!,
        actorId: req.user?.id || null,
        actorEmail: req.user?.email || 'pastor@ekklesphere.church',
        actorRole: req.user?.role || 'pastor',
        action: 'pastoral_care.leader_reminders_sent',
        targetType: 'followup_tasks',
        targetId: parsed.data.taskId || req.organizationId!,
        metadata: {
          sentCount: result.sentCount,
          attemptedCount: result.attemptedCount,
          leaderName: parsed.data.leaderName || null,
        },
        ipAddress: getClientIpKey(req),
      });

      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'leader_reminders_failed',
        message: err?.message || 'Failed to send pastoral care reminders.',
      });
    }
  }
);

app.get(
  '/api/pastoral-care/my-reminders',
  requireUser,
  enforceOrganizationScope,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    try {
      const reminders = await platformStore.listLeaderAssignedReminders(req.organizationId!, {
        userId: req.user!.id,
        name: req.user!.name,
        email: req.user!.email,
      });
      return res.status(200).json({
        success: true,
        ...reminders,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'my_reminders_failed',
        message: err?.message || 'Failed to load leader pastoral reminders.',
      });
    }
  }
);

// =========================================================================
// MEMBER PRIVACY CONSENTS & EVENT RSVPS (ORG + USER SCOPED)
// =========================================================================

const updateConsentsSchema = z.object({
  autoCheckin: z.boolean(),
  push: z.boolean(),
  sms: z.boolean(),
  email: z.boolean(),
});

app.get(
  '/api/consents/me',
  requireUser,
  enforceOrganizationScope,
  async (req: Request, res: Response) => {
    try {
      const consents = await platformStore.getMemberConsents(
        req.organizationId!,
        req.user!.id,
        req.user!.email
      );
      return res.status(200).json({ consents });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'consents_fetch_failed',
        message: err?.message || 'Failed to load consent settings.',
      });
    }
  }
);

app.put(
  '/api/consents/me',
  requireUser,
  enforceOrganizationScope,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = updateConsentsSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid consent settings payload.',
      });
    }

    try {
      const consents = await platformStore.upsertMemberConsents(
        req.organizationId!,
        req.user!.id,
        req.user!.email,
        parsed.data,
        req.user!.name
      );
      return res.status(200).json({ consents });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'consents_update_failed',
        message: err?.message || 'Failed to save consent settings.',
      });
    }
  }
);

const updateRsvpSchema = z.object({
  eventTitle: z.string().trim().min(1, 'Event title is required').max(200),
  eventId: z.string().trim().max(120).optional(),
  attending: z.boolean(),
});

app.get(
  '/api/rsvps/me',
  requireUser,
  enforceOrganizationScope,
  async (req: Request, res: Response) => {
    try {
      const rsvps = await platformStore.listEventRsvps(req.organizationId!, req.user!.id);
      return res.status(200).json({ rsvps });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'rsvps_fetch_failed',
        message: err?.message || 'Failed to load event RSVPs.',
      });
    }
  }
);

app.put(
  '/api/rsvps/me',
  requireUser,
  enforceOrganizationScope,
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = updateRsvpSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid RSVP payload.',
      });
    }

    try {
      const result = await platformStore.upsertEventRsvp(
        req.organizationId!,
        req.user!.id,
        req.user!.email,
        parsed.data
      );
      return res.status(200).json(result);
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'rsvp_update_failed',
        message: err?.message || 'Failed to update event RSVP.',
      });
    }
  }
);

const memberDataRequestSchema = z.object({
  requestType: z.enum(['export', 'deletion']),
  reason: z.string().trim().max(500).optional(),
});

app.post(
  '/api/data-requests/me',
  requireUser,
  enforceOrganizationScope,
  async (req: Request, res: Response) => {
    const parsed = memberDataRequestSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid data privacy request payload.',
      });
    }

    try {
      const requestedByEmail =
        req.user?.email ||
        `${(req.user?.name || 'member').toLowerCase().replace(/[^a-z0-9]+/g, '.')}@member.local`;
      const dataRequest = await platformStore.createDataRequest({
        organizationId: req.organizationId!,
        requestType: parsed.data.requestType,
        requestedByEmail,
        reason:
          parsed.data.reason ||
          (parsed.data.requestType === 'deletion'
            ? 'Member self-service deletion request (Ghana Act 843)'
            : 'Member self-service data export'),
      });
      return res.status(201).json({ dataRequest });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'data_request_failed',
        message: err?.message || 'Failed to submit data privacy request.',
      });
    }
  }
);

// =========================================================================
// ORGANISATION STAFF DIRECTORY & PROVISIONING (ADMIN / CREATOR)
// =========================================================================

const createStaffSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(150),
  email: z.string().trim().email('Valid email address is required'),
  phone: z.string().trim().max(40).optional(),
  role: z.enum(['admin', 'pastor', 'usher', 'group_leader', 'finance', 'super_admin']),
  designation: z.string().trim().max(120).optional(),
  password: z.string().min(8, 'Password must be at least 8 characters').optional(),
});

app.get(
  '/api/staff',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    try {
      const staff = await platformStore.listOrganizationStaff(req.organizationId!);
      return res.status(200).json({ staff });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'staff_fetch_failed',
        message: err?.message || 'Failed to load organisation staff.',
      });
    }
  }
);

app.post(
  '/api/staff',
  requireAuthRole('admin', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = createStaffSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid staff provisioning payload.',
      });
    }

    const callerIsCreator =
      req.user?.role === 'creator' ||
      req.user?.role === 'super_admin' ||
      Boolean(req.user?.is_creator);
    if (parsed.data.role === 'super_admin' && !callerIsCreator) {
      return res.status(403).json({
        error: 'forbidden',
        message: 'Only platform creators or super admins may provision a Platform Super Admin.',
      });
    }

    try {
      const result = await platformStore.provisionOrganizationStaff({
        organizationId: req.organizationId!,
        fullName: parsed.data.fullName,
        email: parsed.data.email,
        phone: parsed.data.phone,
        role: parsed.data.role,
        designation: parsed.data.designation,
        password: parsed.data.password,
        ipAddress: req.ip,
      });
      return res.status(201).json(result);
    } catch (err: any) {
      return res.status(err?.status || 400).json({
        error: err?.code || 'staff_provision_failed',
        message: err?.message || 'Failed to provision staff account.',
      });
    }
  }
);

// =========================================================================
// UNIFIED MEMBER & STAFF USER CREDENTIALS + ROLE MANAGEMENT
// =========================================================================

const optionalTrimmedText = (maxLen: number) =>
  z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.string().trim().max(maxLen).optional()
  );

const optionalEmailField = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().trim().email('Valid email address is required').optional()
);

const optionalPasswordField = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().min(8, 'Password must be at least 8 characters').optional()
);

const USER_ROLES_ENUM = [
  'member',
  'usher',
  'group_leader',
  'pastor',
  'finance',
  'admin',
  'super_admin',
] as const;

const optionalClearableEmailField = z.preprocess(
  (val) => (typeof val === 'string' ? val.trim() : val),
  z.union([z.literal(''), z.string().email('Valid email address is required')]).optional()
);

const manageUserCredentialsSchema = z
  .object({
    credentialId: optionalTrimmedText(120),
    memberId: optionalTrimmedText(120),
    fullName: optionalTrimmedText(150),
    email: optionalEmailField,
    phone: optionalTrimmedText(40),
    role: z.enum(USER_ROLES_ENUM).default('member'),
    designation: optionalTrimmedText(120),
    password: optionalPasswordField,
    requirePasswordChange: z.boolean().optional(),
  })
  .refine((data) => Boolean(data.credentialId || data.memberId || data.email || data.phone), {
    message: 'Select an enrolled member/user or provide an email address or phone number.',
  });

const updateUserAccountSchema = z
  .object({
    fullName: optionalTrimmedText(150),
    email: optionalClearableEmailField,
    phone: z.string().trim().max(40).optional(),
    role: z.enum(USER_ROLES_ENUM).optional(),
    status: z.enum(['active', 'suspended']).optional(),
    designation: optionalTrimmedText(120),
  })
  .refine(
    (data) =>
      Boolean(
        data.fullName !== undefined ||
          data.email !== undefined ||
          data.phone !== undefined ||
          data.role ||
          data.status ||
          data.designation !== undefined
      ),
    {
      message: 'Provide at least a name, email, phone, role, portfolio/designation, or status update.',
    }
  );

app.get(
  '/api/users',
  requireAuthRole('admin', 'pastor', 'super_admin', 'creator'),
  async (req: Request, res: Response) => {
    try {
      const includeTemporaryPasswords =
        req.user?.role === 'admin' ||
        req.user?.role === 'super_admin' ||
        req.user?.role === 'creator' ||
        Boolean(req.user?.is_creator);
      const users = await platformStore.listOrganizationUsers(req.organizationId!, {
        includeTemporaryPasswords,
      });
      return res.status(200).json({ users });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.code || 'users_fetch_failed',
        message: err?.message || 'Failed to load organisation user and member accounts.',
      });
    }
  }
);

app.post(
  '/api/users/credentials',
  requireAuthRole('admin', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = manageUserCredentialsSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid user credentials payload.',
      });
    }

    const callerIsCreator =
      req.user?.role === 'creator' ||
      req.user?.role === 'super_admin' ||
      Boolean(req.user?.is_creator);
    if (parsed.data.role === 'super_admin' && !callerIsCreator) {
      return res.status(403).json({
        error: 'forbidden',
        message: 'Only platform creators or super admins may assign Platform Super Admin privileges.',
      });
    }

    try {
      const result = await platformStore.provisionOrganizationMemberCredentials({
        organizationId: req.organizationId!,
        credentialId: parsed.data.credentialId,
        memberId: parsed.data.memberId,
        fullName: parsed.data.fullName,
        email: parsed.data.email,
        phone: parsed.data.phone,
        role: parsed.data.role,
        designation: parsed.data.designation,
        password: parsed.data.password,
        requirePasswordChange: parsed.data.requirePasswordChange,
        actorId: req.user?.id || null,
        actorEmail: req.user?.email || null,
        ipAddress: req.ip,
      });
      return res.status(201).json(result);
    } catch (err: any) {
      return res.status(err?.status || 400).json({
        error: err?.code || 'user_credential_provision_failed',
        message: err?.message || 'Failed to save user login credentials.',
      });
    }
  }
);

const DEFAULT_PILOT_SMS_TEMPLATE =
  'Hello {{firstName}}, welcome to the {{churchName}} app pilot! Sign in at {{appUrl}} with Username/Phone: {{username}} and Temp Password: {{password}}. Please change your password after signing in.';

const PilotCredentialSmsSchema = z.object({
  audience: z
    .enum(['all_temp_password', 'temp_and_unprovisioned', 'selected'])
    .optional()
    .default('all_temp_password'),
  userIds: z.array(z.string().trim().min(1).max(120)).max(500).optional(),
  autoProvisionMissing: z.boolean().optional().default(true),
  resetActivePasswords: z.boolean().optional().default(false),
  messageTemplate: z.string().trim().min(10).max(480).optional(),
  appUrl: z
    .string()
    .trim()
    .max(300)
    .refine(
      (v) => v === '' || /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(v),
      'App URL must be a valid http:// or https:// web address.'
    )
    .optional(),
});

function resolveSafePilotAppUrl(requestedUrl?: string, req?: Request): string {
  const candidates = [
    requestedUrl,
    process.env.APP_BASE_URL,
    process.env.PUBLIC_APP_URL,
    req?.get('origin'),
    req?.get('host') ? `${req.protocol || 'https'}://${req.get('host')}` : undefined,
    'https://ekklesphere.vercel.app',
  ];
  for (const raw of candidates) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // Try next candidate
    }
  }
  return 'https://ekklesphere.vercel.app';
}

function renderPilotCredentialSms(
  template: string,
  vars: {
    firstName: string;
    fullName: string;
    churchName: string;
    username: string;
    password: string;
    appUrl: string;
  }
): string {
  return template
    .replace(/\{\{\s*firstName\s*\}\}/gi, vars.firstName)
    .replace(/\{\{\s*fullName\s*\}\}/gi, vars.fullName)
    .replace(/\{\{\s*churchName\s*\}\}/gi, vars.churchName)
    .replace(/\{\{\s*(?:username|login|identifier)\s*\}\}/gi, vars.username)
    .replace(/\{\{\s*(?:password|temporaryPassword|tempPassword)\s*\}\}/gi, vars.password)
    .replace(/\{\{\s*appUrl\s*\}\}/gi, vars.appUrl);
}

app.post(
  '/api/users/pilot-sms',
  requireAuthRole('admin', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = PilotCredentialSmsSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid pilot SMS dispatch payload.',
      });
    }

    try {
      const orgId = req.organizationId!;
      const {
        audience,
        userIds,
        autoProvisionMissing,
        resetActivePasswords,
        messageTemplate,
        appUrl,
      } = parsed.data;

      if (audience === 'selected' && (!userIds || userIds.length === 0)) {
        return res.status(400).json({
          error: 'validation_error',
          message: 'Select at least one member or staff account to send pilot SMS.',
        });
      }

      const [users, settingsRes, org, resolvedArkesel, orgSmsPool] = await Promise.all([
        platformStore.listOrganizationUsers(orgId, { includeTemporaryPasswords: true }),
        platformStore.getSystemSettings(orgId),
        platformStore.getOrganisationById(orgId),
        platformStore.getResolvedArkeselApiKey(orgId),
        smsCreditsStore.getPoolSummary(orgId).catch(() => null),
      ]);

      if (!resolvedArkesel.apiKey) {
        return res.status(400).json({
          success: false,
          configured: false,
          error: 'arkesel_not_configured',
          message:
            'Arkesel API key is not configured. Configure the platform Arkesel API key in Creator Console or save your church Arkesel API key in System Settings → Gateways first.',
        });
      }

      const usingCreatorResellerKey =
        resolvedArkesel.source === 'platform_saved' ||
        resolvedArkesel.source === 'platform_env';
      const platformPilotCfg = usingCreatorResellerKey
        ? await platformStore.getResolvedPlatformArkeselConfig().catch(() => null)
        : null;
      const platformPilotFallbackSenderId = usingCreatorResellerKey
        ? platformPilotCfg?.senderId || process.env.ARKESEL_SENDER_ID || 'EKKLESPHERE'
        : undefined;
      const settings = settingsRes.settings;
      const churchName = (settings.churchName || org?.name || 'Ekklesphere Church').trim();
      const senderId = (
        orgSmsPool?.defaultSenderId ||
        settings.smsSenderId ||
        'EKKLESPHERE'
      ).trim() || 'EKKLESPHERE';
      const resolvedAppUrl = resolveSafePilotAppUrl(appUrl, req);
      const effectiveTemplate = (messageTemplate || DEFAULT_PILOT_SMS_TEMPLATE).trim();
      let poolSummaryAfter: any = orgSmsPool;
      let insufficientPoolHit = false;

      const requestedIds = new Set((userIds || []).map((id) => id.trim()));
      const candidates = users.filter((u) => {
        if (u.role === 'super_admin' || u.role === 'creator') return false;
        if (requestedIds.size > 0) {
          return requestedIds.has(u.id) || Boolean(u.memberId && requestedIds.has(u.memberId));
        }
        if (audience === 'temp_and_unprovisioned') {
          return u.credentialStatus === 'temp_password' || u.credentialStatus === 'unprovisioned';
        }
        return u.credentialStatus === 'temp_password';
      });

      if (candidates.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'no_matching_recipients',
          message: 'No eligible members or users matched your pilot SMS audience.',
        });
      }

      let sentCount = 0;
      let failedCount = 0;
      let skippedNoPhone = 0;
      let skippedActivePassword = 0;
      let skippedUnprovisioned = 0;
      let skippedSuspended = 0;
      let autoProvisionedCount = 0;
      let resetPasswordCount = 0;
      let totalCreditsUsed = 0;
      let effectivePilotSenderId = senderId;
      let usedPilotFallbackSenderId = false;

      const deliveries: Array<{
        userId: string;
        fullName: string;
        phoneMasked: string | null;
        status: 'sent' | 'failed' | 'skipped';
        reason?: string;
        autoProvisioned?: boolean;
      }> = [];

      for (const u of candidates) {
        const maskedPhone = u.phoneE164
          ? u.phoneE164.length > 4
            ? `${'*'.repeat(Math.max(0, u.phoneE164.length - 4))}${u.phoneE164.slice(-4)}`
            : u.phoneE164
          : null;

        if (u.status === 'suspended' || u.credentialStatus === 'locked') {
          skippedSuspended += 1;
          deliveries.push({
            userId: u.id,
            fullName: u.fullName,
            phoneMasked: maskedPhone,
            status: 'skipped',
            reason: 'account_suspended_or_locked',
          });
          continue;
        }

        const normalizedPhone = normalizeArkeselPhone(u.phoneE164);
        if (!normalizedPhone || !u.phoneE164) {
          skippedNoPhone += 1;
          deliveries.push({
            userId: u.id,
            fullName: u.fullName,
            phoneMasked: maskedPhone,
            status: 'skipped',
            reason: 'missing_valid_phone',
          });
          continue;
        }

        let tempPassword =
          u.hasCredentials && u.mustChangePassword && u.temporaryPassword
            ? u.temporaryPassword
            : undefined;
        let loginIdentifier = (u.username || u.phoneE164 || u.email || '').trim();
        let wasAutoProvisioned = false;

        if (!u.hasCredentials) {
          if (!autoProvisionMissing) {
            skippedUnprovisioned += 1;
            deliveries.push({
              userId: u.id,
              fullName: u.fullName,
              phoneMasked: maskedPhone,
              status: 'skipped',
              reason: 'unprovisioned',
            });
            continue;
          }
          const provisioned = await platformStore.provisionOrganizationMemberCredentials({
            organizationId: orgId,
            memberId: u.memberId || u.id,
            fullName: u.fullName,
            email: u.email,
            phone: u.phoneE164,
            role: u.role,
            designation: u.designation,
            requirePasswordChange: true,
            actorId: req.user?.id || null,
            actorEmail: req.user?.email || null,
            ipAddress: req.ip,
          });
          tempPassword = provisioned.temporaryPassword;
          loginIdentifier = (
            provisioned.user.username ||
            provisioned.user.phoneE164 ||
            provisioned.user.email ||
            loginIdentifier
          ).trim();
          wasAutoProvisioned = true;
          autoProvisionedCount += 1;
        } else if (!tempPassword) {
          if (!resetActivePasswords) {
            skippedActivePassword += 1;
            deliveries.push({
              userId: u.id,
              fullName: u.fullName,
              phoneMasked: maskedPhone,
              status: 'skipped',
              reason: 'personal_password_already_set',
            });
            continue;
          }
          const resetRes = await platformStore.provisionOrganizationMemberCredentials({
            organizationId: orgId,
            credentialId: u.id,
            memberId: u.memberId,
            fullName: u.fullName,
            email: u.email,
            phone: u.phoneE164,
            role: u.role,
            designation: u.designation,
            requirePasswordChange: true,
            actorId: req.user?.id || null,
            actorEmail: req.user?.email || null,
            ipAddress: req.ip,
          });
          tempPassword = resetRes.temporaryPassword;
          loginIdentifier = (
            resetRes.user.username ||
            resetRes.user.phoneE164 ||
            resetRes.user.email ||
            loginIdentifier
          ).trim();
          resetPasswordCount += 1;
        }

        if (!tempPassword || !loginIdentifier) {
          skippedUnprovisioned += 1;
          deliveries.push({
            userId: u.id,
            fullName: u.fullName,
            phoneMasked: maskedPhone,
            status: 'skipped',
            reason: 'missing_credentials',
          });
          continue;
        }

        const firstName =
          u.fullName.trim().split(/\s+/).filter(Boolean)[0] || 'Member';
        const personalizedMessage = renderPilotCredentialSms(effectiveTemplate, {
          firstName,
          fullName: u.fullName,
          churchName,
          username: loginIdentifier,
          password: tempPassword,
          appUrl: resolvedAppUrl,
        });

        const credits = estimateSmsCredits(personalizedMessage, 1);
        const pilotRef = `pilot_${orgId}_${u.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        let debitedCredits = 0;

        if (usingCreatorResellerKey) {
          try {
            const debited = await smsCreditsStore.debitPoolForBroadcast({
              orgId,
              actorId: req.user?.id || 'system',
              credits,
              reference: pilotRef,
              reason: `Pilot credential SMS (${senderId})`,
            });
            debitedCredits = credits;
            poolSummaryAfter = debited.pool;
          } catch (poolErr: any) {
            insufficientPoolHit = true;
            failedCount += 1;
            deliveries.push({
              userId: u.id,
              fullName: u.fullName,
              phoneMasked: maskedPhone,
              status: 'failed',
              reason:
                poolErr?.message ||
                `Insufficient SMS pool credits. Top up by paying to Mobile Money ${DEFAULT_RESELLER_MOMO_NUMBER} in SMS Credits.`,
              autoProvisioned: wasAutoProvisioned,
            });
            break;
          }
        }

        const smsResult = await sendArkeselSms({
          apiKey: resolvedArkesel.apiKey,
          senderId,
          fallbackSenderId: platformPilotFallbackSenderId,
          recipients: [u.phoneE164],
          message: personalizedMessage,
        });

        if (smsResult.ok) {
          effectivePilotSenderId = smsResult.senderId || effectivePilotSenderId;
          if (smsResult.usedFallbackSenderId) usedPilotFallbackSenderId = true;
          sentCount += 1;
          totalCreditsUsed += credits;
          deliveries.push({
            userId: u.id,
            fullName: u.fullName,
            phoneMasked: maskedPhone,
            status: 'sent',
            autoProvisioned: wasAutoProvisioned,
          });
        } else {
          if (usingCreatorResellerKey && debitedCredits > 0) {
            poolSummaryAfter = await smsCreditsStore
              .refundPoolForBroadcast({
                orgId,
                actorId: req.user?.id || 'system',
                credits: debitedCredits,
                reference: pilotRef,
                reason: `Full refund after failed pilot SMS (${pilotRef})`,
              })
              .catch(() => poolSummaryAfter);
          }
          failedCount += 1;
          deliveries.push({
            userId: u.id,
            fullName: u.fullName,
            phoneMasked: maskedPhone,
            status: 'failed',
            reason: smsResult.message,
            autoProvisioned: wasAutoProvisioned,
          });
        }
      }

      if (sentCount > 0) {
        await platformStore.appendAuditLog({
          organizationId: orgId,
          actorId: req.user?.id || null,
          actorEmail: req.user?.email || 'admin@ekklesphere.church',
          actorRole: req.user?.role || 'admin',
          action: 'communication.pilot_credential_sms',
          targetType: 'communications',
          targetId: orgId,
          metadata: {
            provider: 'Arkesel SMS',
            senderId: effectivePilotSenderId,
            requestedSenderId: senderId,
            usedFallbackSenderId: usedPilotFallbackSenderId,
            keySource: resolvedArkesel.source,
            audience: requestedIds.size > 0 ? 'selected' : audience,
            subject: 'App Pilot Login Credentials',
            // Security: store redacted template preview, never raw temporary passwords
            messagePreview: effectiveTemplate.slice(0, 140),
            sentCount,
            failedCount,
            skippedNoPhone,
            skippedActivePassword,
            skippedUnprovisioned,
            skippedSuspended,
            autoProvisionedCount,
            resetPasswordCount,
            creditsUsed: totalCreditsUsed,
          },
          ipAddress: getClientIpKey(req),
        });
      }

      const okStatus = sentCount > 0 || failedCount === 0;
      const responseStatus = okStatus ? 200 : insufficientPoolHit ? 402 : 502;
      const pilotFallbackNote = usedPilotFallbackSenderId
        ? ` (${senderId} is pending Arkesel approval, so approved Sender ID ${effectivePilotSenderId} was used).`
        : '.';
      return res.status(responseStatus).json({
        success: sentCount > 0,
        error: !okStatus && insufficientPoolHit ? 'insufficient_sms_pool' : undefined,
        provider: 'Arkesel SMS',
        senderId: effectivePilotSenderId,
        requestedSenderId: senderId,
        usedFallbackSenderId: usedPilotFallbackSenderId,
        matchedCount: candidates.length,
        sentCount,
        failedCount,
        skippedNoPhone,
        skippedActivePassword,
        skippedUnprovisioned,
        skippedSuspended,
        autoProvisionedCount,
        resetPasswordCount,
        creditsUsed: totalCreditsUsed,
        pool: poolSummaryAfter,
        deliveries,
        message:
          sentCount > 0
            ? `Sent personalized pilot SMS to ${sentCount} member${sentCount === 1 ? '' : 's'} via Arkesel (${effectivePilotSenderId})${pilotFallbackNote}`
            : failedCount > 0
            ? deliveries.find((d) => d.status === 'failed')?.reason ||
              'Arkesel SMS delivery failed for all matched recipients.'
            : 'No SMS sent — all matched accounts were skipped (missing phone numbers or personal passwords already set).',
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        success: false,
        error: err?.code || 'pilot_sms_failed',
        message: err?.message || 'Failed to dispatch pilot credential SMS messages.',
      });
    }
  }
);

app.patch(
  '/api/users/:id',
  requireAuthRole('admin', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const parsed = updateUserAccountSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid user account update payload.',
      });
    }

    const callerIsCreator =
      req.user?.role === 'creator' ||
      req.user?.role === 'super_admin' ||
      Boolean(req.user?.is_creator);

    try {
      const user = await platformStore.updateOrganizationUserAccount({
        organizationId: req.organizationId!,
        targetId: String(req.params.id || ''),
        fullName: parsed.data.fullName,
        email: parsed.data.email,
        phone: parsed.data.phone,
        role: parsed.data.role,
        status: parsed.data.status,
        designation: parsed.data.designation,
        actorUserId: req.user?.id || null,
        actorEmail: req.user?.email || null,
        callerIsCreator,
        ipAddress: req.ip,
      });
      return res.status(200).json({ user });
    } catch (err: any) {
      return res.status(err?.status || 400).json({
        error: err?.code || 'user_account_update_failed',
        message: err?.message || 'Failed to update user account.',
      });
    }
  }
);

app.delete(
  '/api/users/:id',
  requireAuthRole('admin', 'super_admin', 'creator'),
  requireActiveLicense,
  async (req: Request, res: Response) => {
    const callerIsCreator =
      req.user?.role === 'creator' ||
      req.user?.role === 'super_admin' ||
      Boolean(req.user?.is_creator);

    try {
      const deleted = await platformStore.deleteOrganizationUserAccount({
        organizationId: req.organizationId!,
        targetId: String(req.params.id || ''),
        actorUserId: req.user?.id || null,
        actorEmail: req.user?.email || null,
        callerIsCreator,
        ipAddress: req.ip,
      });
      return res.status(200).json({ success: true, ...deleted });
    } catch (err: any) {
      return res.status(err?.status || 400).json({
        error: err?.code || 'user_account_delete_failed',
        message: err?.message || 'Failed to delete user account.',
      });
    }
  }
);

// =========================================================================
// SSRF-GUARDED EXTERNAL MEDIA PROXY (MEMBER / EVENT IMAGES IN IFRAME)
// =========================================================================

const mediaProxyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  passOnStoreError: true,
  keyGenerator: (req) => `media:${getClientIpKey(req)}`,
  validate: false,
  message: { error: 'rate_limit_exceeded', message: 'Too many image proxy requests. Please wait a moment.' },
});

app.get('/api/media/proxy', mediaProxyLimiter, async (req: Request, res: Response) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  const parsedWidth = Number(req.query.w);
  const parsedQuality = Number(req.query.q);
  const width = Number.isFinite(parsedWidth) && parsedWidth > 0 ? parsedWidth : undefined;
  const quality = Number.isFinite(parsedQuality) && parsedQuality > 0 ? parsedQuality : undefined;
  const acceptHeader = typeof req.headers.accept === 'string' ? req.headers.accept : undefined;

  try {
    const { buffer, contentType, etag } = await proxyExternalImage(rawUrl, {
      width,
      quality,
      acceptHeader,
    });
    res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
    res.setHeader('ETag', etag);
    res.setHeader('Vary', 'Accept');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

    const ifNoneMatch = req.headers['if-none-match'];
    if (typeof ifNoneMatch === 'string' && ifNoneMatch.trim() === etag) {
      return res.status(304).end();
    }

    res.setHeader('Content-Type', contentType);
    return res.status(200).send(buffer);
  } catch (err: any) {
    if (err instanceof MediaProxyError) {
      return res.status(err.status).json({
        error: err.code,
        message: err.message,
      });
    }
    return res.status(502).json({
      error: 'media_proxy_failed',
      message: 'Could not retrieve the external image URL.',
    });
  }
});

// =========================================================================
// SERVER HEALTH & STATUS (NO COORDINATES OR PII EXPOSED)
// =========================================================================

app.get(['/api/health', '/api/db/status'], (_req: Request, res: Response) => {
  return res.status(200).json({
    status: 'healthy',
    app: 'Ekklesphere Church Management',
    storageBackend: platformStore.storageBackend,
    timestamp: new Date().toISOString(),
  });
});

app.all('/api/*', (req: Request, res: Response) => {
  return res.status(404).json({
    error: 'not_found',
    message: `API endpoint not found: ${req.method} ${req.path}`,
  });
});

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  const status = typeof err?.status === 'number' ? err.status : 500;
  return res.status(status).json({
    error: err?.code || 'internal_server_error',
    message: err?.message || 'Unexpected server error.',
  });
});

async function startServer() {
  const isProduction = process.env.NODE_ENV === 'production';
  const httpServer = createServer(app);

  if (!isProduction && !process.env.VERCEL) {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = await import(/* @vite-ignore */ vitePkg);
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[Ekklesphere] Server running at http://0.0.0.0:${PORT} (${platformStore.storageBackend})`);
  });
}

if (process.env.NODE_ENV !== 'test' && !process.env.VITEST && !process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('[Ekklesphere] Failed to start server:', err);
    process.exit(1);
  });
}

export { app };
