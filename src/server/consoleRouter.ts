// src/server/consoleRouter.ts
// Phase 2 Creator Console API Router (/api/console/*)
// Enforces verified identity + app_metadata.creator claim, rate limiting, Zod validation,
// privacy-preserving aggregates, CSV exports, cron rollup, and append-only audit logging on every write.

import express, { type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import Papa from 'papaparse';
import { z } from 'zod';
import {
  extractBearerToken,
  isCreatorClaim,
  requireCreator,
  requireUser,
  resolveVerifiedUserFromToken,
} from '../../lib/auth.ts';
import { platformStore } from './platformStore.ts';
import {
  buildHtmlFromPlainText,
  fetchArkeselBalanceDetails,
  normalizeArkeselPhone,
  sendArkeselSms,
  sendResendEmail,
  testResendConnection,
} from './communicationsService.ts';
import type { LicenseTier } from '../types/ekklesphere.ts';

export const consoleRouter = express.Router();

function clientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  const fwd = req.headers.forwarded;
  if (typeof fwd === 'string' && fwd.trim()) {
    const match = fwd.match(/for="?([^;,"]+)/i);
    if (match?.[1]) return match[1].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

const consoleRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  passOnStoreError: true,
  keyGenerator: (req) => clientIp(req),
  validate: false,
  message: {
    error: 'rate_limit_exceeded',
    message: 'Too many Creator Console requests. Please wait a moment and retry.',
  },
});

consoleRouter.use(consoleRateLimiter);

const LicenseTierEnum = z.enum(['grace_starter', 'ministry_pro', 'cathedral_enterprise']);
const BillingCycleEnum = z.enum(['monthly', 'annual', 'lifetime']);
const OrgStatusEnum = z.enum(['active', 'trial', 'suspended', 'maintenance', 'archived']);
const OrgTypeEnum = z.enum(['church', 'organisation']);

const CreateOrgSchema = z.object({
  name: z.string().trim().min(2, 'Organisation name is required').max(200),
  slug: z.string().trim().max(120).optional(),
  orgType: OrgTypeEnum.default('church'),
  country: z.string().trim().min(2).max(100).default('Ghana'),
  city: z.string().trim().min(1).max(100).default('Accra'),
  campusCode: z.string().trim().max(32).optional(),
  seniorPastor: z.string().trim().max(160).optional(),
  contactName: z.string().trim().max(160).optional(),
  contactEmail: z.string().trim().email('Valid contact email required').or(z.literal('')).optional(),
  contactPhone: z.string().trim().max(40).optional(),
  customDomain: z.string().trim().max(180).optional(),
  geofenceRadiusMeters: z.number().int().min(10).max(5000).optional(),
  denomination: z.string().trim().max(160).optional(),
  address: z.string().trim().max(280).optional(),
  timezone: z.string().trim().max(80).optional(),
  initialPlan: LicenseTierEnum.default('grace_starter'),
  autoIssueTrial: z.boolean().default(true),
  licensingMode: z.enum(['trial', 'active', 'grace_period', 'unlicensed']).optional(),
  trialDays: z.number().int().min(1).max(365).optional(),
  gracePeriodDays: z.number().int().min(0).max(90).optional(),
  billingCycle: BillingCycleEnum.optional(),
  durationDays: z.number().int().min(1).max(36500).optional(),
  expiresDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'expiresDate must be YYYY-MM-DD')
    .optional(),
  customAnnualCostUSD: z.number().nonnegative().max(1000000).optional(),
  licenseOverrides: z
    .object({
      seatsLimit: z.number().int().positive().max(250000).optional(),
      sitesLimit: z.number().int().positive().max(1000).optional(),
      monthlyCheckinsLimit: z.number().int().positive().max(5000000).optional(),
      features: z
        .object({
          bleRadar: z.boolean().optional(),
          smsGateway: z.boolean().optional(),
          biometrics: z.boolean().optional(),
          gdprPrivacyVault: z.boolean().optional(),
          multiCampus: z.boolean().optional(),
          mobileGivingMoMo: z.boolean().optional(),
          customDomain: z.boolean().optional(),
          exportAuditLogs: z.boolean().optional(),
        })
        .optional(),
    })
    .optional(),
  licenseNotes: z.string().trim().max(500).optional(),
  primarySite: z
    .object({
      name: z.string().trim().min(2).max(160),
      address: z.string().trim().max(280).optional(),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
      radiusMeters: z.number().int().min(10).max(5000).optional(),
      outerRadiusMeters: z.number().int().min(10).max(10000).optional(),
      dwellMinutes: z.number().int().min(1).max(180).optional(),
    })
    .optional(),
  initialAdmin: z
    .object({
      fullName: z.string().trim().min(2, 'Administrator full name is required').max(160),
      email: z.string().trim().email('Valid email address required').max(160).optional().or(z.literal('')),
      username: z.string().trim().max(80).optional().or(z.literal('')),
      phone: z.string().trim().max(32).optional().or(z.literal('')),
      password: z.string().min(8, 'Password must be at least 8 characters').max(256),
      role: z.enum(['admin', 'pastor']).default('admin'),
      requirePasswordChange: z.boolean().default(false),
    })
    .refine(
      (data) => Boolean((data.email && data.email.trim()) || (data.phone && data.phone.trim())),
      { message: 'Either an administrator email address or phone number is required.', path: ['email'] }
    )
    .optional(),
  initialPayment: z
    .object({
      amount: z.number().positive('Payment amount must be positive'),
      currency: z.enum(['GHS', 'USD']),
      method: z.enum(['momo', 'bank', 'cash']),
      reference: z.string().trim().min(2, 'Payment reference is required').max(160),
      paidAt: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
      notes: z.string().trim().max(500).optional(),
    })
    .optional(),
});

const UpdateOrgSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  orgType: OrgTypeEnum.optional(),
  country: z.string().trim().min(2).max(100).optional(),
  city: z.string().trim().min(1).max(100).optional(),
  campusCode: z.string().trim().max(32).optional(),
  seniorPastor: z.string().trim().max(160).optional(),
  contactName: z.string().trim().max(160).optional(),
  contactEmail: z.string().trim().email().or(z.literal('')).optional(),
  contactPhone: z.string().trim().max(40).optional(),
  status: OrgStatusEnum.optional(),
  customDomain: z.string().trim().max(180).nullable().optional(),
  geofenceRadiusMeters: z.number().int().min(10).max(5000).optional(),
  smsConfigured: z.boolean().optional(),
  pushConfigured: z.boolean().optional(),
  reason: z.string().trim().max(400).optional(),
});

const RevokeOrgSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'A clear audit reason (min 3 characters) is required to revoke an organisation.')
    .max(500),
});

const ProvisionOrgAdminSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Administrator full name is required').max(160),
    email: z.string().trim().email('Valid email address required').max(160).optional().or(z.literal('')),
    username: z.string().trim().max(80).optional().or(z.literal('')),
    phone: z.string().trim().max(32).optional().or(z.literal('')),
    password: z.string().min(8, 'Password must be at least 8 characters').max(256),
    role: z.enum(['admin', 'pastor']).default('admin'),
    requirePasswordChange: z.boolean().default(false),
  })
  .refine(
    (data) => Boolean((data.email && data.email.trim()) || (data.phone && data.phone.trim())),
    { message: 'Either an administrator email address or phone number is required.', path: ['email'] }
  );

const LicenseOverridesSchema = z
  .object({
    seatsLimit: z.number().int().positive().max(250000).optional(),
    sitesLimit: z.number().int().positive().max(1000).optional(),
    monthlyCheckinsLimit: z.number().int().positive().max(5000000).optional(),
    features: z
      .object({
        bleRadar: z.boolean().optional(),
        smsGateway: z.boolean().optional(),
        biometrics: z.boolean().optional(),
        gdprPrivacyVault: z.boolean().optional(),
        multiCampus: z.boolean().optional(),
        mobileGivingMoMo: z.boolean().optional(),
        customDomain: z.boolean().optional(),
        exportAuditLogs: z.boolean().optional(),
      })
      .optional(),
  })
  .optional();

const IssueLicenseSchema = z.object({
  organizationId: z.string().min(1, 'Valid organization ID required'),
  tier: LicenseTierEnum,
  billingCycle: BillingCycleEnum.default('annual'),
  status: z.enum(['active', 'trial', 'grace_period']).default('active'),
  durationDays: z.number().int().min(1).max(36500).optional(),
  expiresDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'expiresDate must be YYYY-MM-DD')
    .optional(),
  gracePeriodDays: z.number().int().min(0).max(90).optional(),
  customAnnualCostUSD: z.number().nonnegative().max(1000000).optional(),
  overrides: LicenseOverridesSchema,
  notes: z.string().trim().max(500).optional(),
});

const LicenseActionSchema = z
  .object({
    action: z.enum([
      'renew',
      'upgrade',
      'downgrade',
      'start_trial',
      'suspend',
      'reactivate',
      'revoke',
      'set_overrides',
    ]),
    durationMonths: z.number().int().min(1).max(120).optional(),
    targetTier: LicenseTierEnum.optional(),
    billingCycle: BillingCycleEnum.optional(),
    expiresDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'expiresDate must be YYYY-MM-DD')
      .optional(),
    gracePeriodDays: z.number().int().min(0).max(90).optional(),
    customAnnualCostUSD: z.number().nonnegative().max(1000000).nullable().optional(),
    overrides: LicenseOverridesSchema,
    replaceOverrides: z.boolean().optional(),
    reason: z.string().trim().max(500).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .superRefine((val, ctx) => {
    if ((val.action === 'suspend' || val.action === 'revoke') && (!val.reason || val.reason.length < 3)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reason'],
        message: 'A clear audit reason (min 3 chars) is required when suspending or revoking a license.',
      });
    }
    if ((val.action === 'upgrade' || val.action === 'downgrade') && !val.targetTier) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetTier'],
        message: 'targetTier is required when upgrading or downgrading a license.',
      });
    }
  });

const RecordPaymentSchema = z.object({
  amount: z.number().positive('Payment amount must be positive'),
  currency: z.enum(['GHS', 'USD']),
  method: z.enum(['momo', 'bank', 'cash']),
  reference: z.string().trim().min(2, 'Payment reference is required').max(160),
  paidAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  notes: z.string().trim().max(500).optional(),
});

const UpdatePlanSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(400).optional(),
  monthlyCostUSD: z.number().nonnegative().max(100000).optional(),
  annualCostUSD: z.number().nonnegative().max(1000000).optional(),
  seatsLimit: z.number().int().positive().max(250000).optional(),
  sitesLimit: z.number().int().positive().max(1000).optional(),
  monthlyCheckinsLimit: z.number().int().positive().max(5000000).optional(),
  isActive: z.boolean().optional(),
  featureFlags: z
    .object({
      bleRadar: z.boolean(),
      smsGateway: z.boolean(),
      biometrics: z.boolean(),
      gdprPrivacyVault: z.boolean(),
      multiCampus: z.boolean(),
      mobileGivingMoMo: z.boolean(),
      customDomain: z.boolean(),
      exportAuditLogs: z.boolean(),
    })
    .optional(),
});

const UpdateAlertSchema = z.object({
  status: z.enum(['acknowledged', 'resolved']),
});

const CreateAnnouncementSchema = z.object({
  title: z.string().trim().min(3).max(180),
  body: z.string().trim().min(5).max(2000),
  severity: z.enum(['info', 'warning', 'critical']).default('info'),
  targetTiers: z.array(LicenseTierEnum).default([]),
  targetOrganizationIds: z.array(z.string().uuid()).default([]),
  expiresAt: z.string().nullable().optional(),
});

const ToggleAnnouncementSchema = z.object({
  active: z.boolean(),
});

const UpsertFeatureFlagSchema = z.object({
  name: z.string().trim().min(2).max(140).optional(),
  description: z.string().trim().max(500).optional(),
  enabledGlobally: z.boolean().optional(),
  enabledTiers: z.array(LicenseTierEnum).optional(),
  organizationOverrides: z.record(z.string(), z.boolean()).optional(),
});

const CreateDataRequestSchema = z.object({
  organizationId: z.string().min(1, 'Valid organization ID required'),
  requestType: z.enum(['export', 'deletion']),
  requestedByEmail: z.string().trim().email(),
  reason: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(500).optional(),
});

const UpdateDataRequestSchema = z.object({
  status: z.enum(['pending', 'in_progress', 'completed', 'rejected']),
  notes: z.string().trim().max(500).optional(),
});

const CreateSupportGrantSchema = z.object({
  organizationId: z.string().min(1, 'Valid organization ID required'),
  reason: z.string().trim().min(6, 'Explicit audit reason (min 6 characters) is required').max(500),
  durationMinutes: z.number().int().min(5).max(120).default(30),
});

const LandingConfigUpdateSchema = z.object({
  heroTitle: z.string().trim().min(3).max(240).optional(),
  heroSubtitle: z.string().trim().min(3).max(600).optional(),
  announcementBadge: z.string().trim().max(240).optional(),
  isAnnouncementActive: z.boolean().optional(),
  contactSalesEmail: z.string().trim().email().optional(),
  demoEnabled: z.boolean().optional(),
  showcaseHeadline: z.string().trim().max(240).optional(),
  featuredStats: z
    .object({
      congregationsServed: z.string().trim().max(60).optional(),
      checkinsRecorded: z.string().trim().max(60).optional(),
      proximityAccuracy: z.string().trim().max(60).optional(),
      networkUptime: z.string().trim().max(60).optional(),
    })
    .optional(),
});

// ============================================================================
// NIGHTLY USAGE ROLLUP & PROACTIVE ALERT CRON (Vercel Cron OR Verified Creator)
// ============================================================================

async function handleCronRollup(req: Request, res: Response) {
  const token = extractBearerToken(req);
  const configuredCronSecret = process.env.CRON_SECRET?.trim();

  let actorEmail = 'vercel-cron@system.ekklesphere';
  let actorId: string | null = null;
  let actorRole = 'cron';
  let authorized = false;

  if (configuredCronSecret && configuredCronSecret.length >= 8 && token === configuredCronSecret) {
    authorized = true;
  } else if (token) {
    try {
      const verified = await resolveVerifiedUserFromToken(token);
      if (isCreatorClaim(verified)) {
        authorized = true;
        actorEmail = verified.email;
        actorId = verified.id;
        actorRole = verified.role;
      }
    } catch {
      authorized = false;
    }
  }

  if (!authorized) {
    return res.status(401).json({
      error: 'unauthorized_cron',
      message: 'Valid CRON_SECRET or verified Platform Creator Bearer token is required.',
    });
  }

  const requestedDate =
    (typeof req.body?.date === 'string' && req.body.date) ||
    (typeof req.query?.date === 'string' && req.query.date) ||
    undefined;

  const result = await platformStore.runNightlyUsageRollup(requestedDate);
  await platformStore.appendAuditLog({
    actorId,
    actorEmail,
    actorRole,
    action: 'usage.rollup_executed',
    targetType: 'usage_daily',
    targetId: result.targetDate,
    metadata: result,
    ipAddress: clientIp(req),
  });

  return res.status(200).json({
    success: true,
    ...result,
  });
}

consoleRouter.post('/cron/rollup', handleCronRollup);
consoleRouter.get('/cron/rollup', handleCronRollup);

// ============================================================================
// STRICT SERVER-SIDE CREATOR ENFORCEMENT FOR ALL REMAINING CONSOLE ENDPOINTS
// ============================================================================

consoleRouter.use(requireUser, requireCreator);

// 1. Dashboard Summary (Aggregates only)
consoleRouter.get(['/dashboard', '/overview'], async (_req: Request, res: Response) => {
  const summary = await platformStore.getDashboardSummary();
  const organisations = await platformStore.listOrganisations();
  return res.status(200).json({
    ...summary,
    kpis: summary,
    organisations,
    organizations: organisations,
  });
});

// 2. Organisations Directory & Provisioning
consoleRouter.get('/organisations', async (req: Request, res: Response) => {
  const list = await platformStore.listOrganisations({
    search: typeof req.query.search === 'string' ? req.query.search : undefined,
    status: typeof req.query.status === 'string' ? req.query.status : undefined,
    orgType: typeof req.query.orgType === 'string' ? req.query.orgType : undefined,
    tier: typeof req.query.tier === 'string' ? req.query.tier : undefined,
    country: typeof req.query.country === 'string' ? req.query.country : undefined,
  });
  return res.status(200).json({ organisations: list });
});

consoleRouter.post('/organisations', async (req: Request, res: Response) => {
  try {
    const parsed = CreateOrgSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Please check the organisation provisioning fields.',
        details: parsed.error.flatten(),
      });
    }

    const { initialAdmin, initialPayment, ...orgPayload } = parsed.data;
    const created = await platformStore.createOrganisation(orgPayload);

    let adminCredential: any = null;
    let adminWarning: string | null = null;
    if (initialAdmin) {
      try {
        const credRes = await platformStore.provisionOrganisationAdminCredentials({
          organizationId: created.organisation.id,
          fullName: initialAdmin.fullName,
          email: initialAdmin.email || undefined,
          username: initialAdmin.username || undefined,
          phone: initialAdmin.phone || undefined,
          password: initialAdmin.password,
          role: initialAdmin.role,
          requirePasswordChange: initialAdmin.requirePasswordChange,
          ipAddress: clientIp(req),
        });
        adminCredential = credRes.credential;
        await platformStore.appendAuditLog({
          actorId: req.user!.id,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          action: 'organisation.admin_credentials_provisioned',
          targetType: 'account_credentials',
          targetId: credRes.credential.id,
          organizationId: created.organisation.id,
          metadata: {
            email: credRes.credential.email || null,
            username: credRes.credential.username || null,
            hasPhone: Boolean(credRes.credential.phoneE164),
            role: credRes.credential.role,
            requirePasswordChange: credRes.credential.mustChangePassword,
            provisionedWithOrg: true,
          },
          ipAddress: clientIp(req),
        });
      } catch (adminErr: any) {
        adminWarning = adminErr?.message || 'Organisation created, but initial admin account could not be provisioned.';
      }
    }

    let recordedPayment: any = null;
    let paymentWarning: string | null = null;
    if (initialPayment && created.license) {
      try {
        recordedPayment = await platformStore.recordLicensePayment({
          licenseId: created.license.id,
          amount: initialPayment.amount,
          currency: initialPayment.currency,
          method: initialPayment.method,
          reference: initialPayment.reference,
          paidAt: initialPayment.paidAt,
          notes: initialPayment.notes || 'Initial payment recorded during organisation provisioning',
          recordedById: req.user!.id,
          recordedByEmail: req.user!.email,
        });
        await platformStore.appendAuditLog({
          actorId: req.user!.id,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          action: 'license.payment_recorded',
          targetType: 'license_payment',
          targetId: recordedPayment.id,
          organizationId: created.organisation.id,
          metadata: {
            licenseId: created.license.id,
            amount: recordedPayment.amount,
            currency: recordedPayment.currency,
            method: recordedPayment.method,
            reference: recordedPayment.reference,
            recordedWithProvisioning: true,
          },
          ipAddress: clientIp(req),
        });
      } catch (payErr: any) {
        paymentWarning = payErr?.message || 'Organisation created, but initial payment could not be recorded.';
      }
    }

    const evaluation = await platformStore.evaluateOrganizationLicense(created.organisation.id);

    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'organisation.provisioned',
      targetType: 'organization',
      targetId: created.organisation.id,
      organizationId: created.organisation.id,
      metadata: {
        name: created.organisation.name,
        slug: created.organisation.slug,
        orgType: created.organisation.orgType,
        initialPlan: orgPayload.initialPlan,
        licensingMode: orgPayload.licensingMode || (orgPayload.autoIssueTrial === false ? 'unlicensed' : 'trial'),
        autoIssuedTrialKey: created.license?.key || null,
        licenseStatus: created.license?.status || 'unlicensed',
        billingCycle: created.license?.billingCycle || null,
        expiresDate: created.license?.expiresDate || null,
        graceEndsDate: created.license?.graceEndsDate || null,
        overridesApplied: Boolean(orgPayload.licenseOverrides && Object.keys(orgPayload.licenseOverrides).length > 0),
        primarySiteCreated: Boolean(created.primarySite),
        adminProvisioned: Boolean(adminCredential),
        paymentRecorded: Boolean(recordedPayment),
      },
      ipAddress: clientIp(req),
    });

    await platformStore
      .recordNewOrganisationAlert({
        organisation: created.organisation,
        source: 'creator_onboard',
        contactName: initialAdmin?.fullName || created.organisation.contactName || undefined,
        contactEmail: initialAdmin?.email || created.organisation.contactEmail || undefined,
        contactPhone: initialAdmin?.phone || created.organisation.contactPhone || undefined,
        plan: orgPayload.initialPlan,
        licenseStatus: created.license?.status || 'unlicensed',
        actorEmail: req.user!.email,
      })
      .catch((alertErr) => {
        console.warn('[Console] Failed to record onboarding alert:', alertErr?.message || alertErr);
      });

    return res.status(201).json({
      ...created,
      adminCredential,
      payment: recordedPayment,
      evaluation,
      warnings: [adminWarning, paymentWarning].filter(Boolean),
    });
  } catch (err: any) {
    console.error('[Console] Failed to create organisation:', err);
    return res.status(500).json({
      error: 'create_organisation_failed',
      message: err?.message || 'Could not provision new organisation',
    });
  }
});

consoleRouter.get('/organisations/:orgId', async (req: Request, res: Response) => {
  const detail = await platformStore.getOrganisationDetail(req.params.orgId);
  if (!detail) {
    return res.status(404).json({ error: 'not_found', message: 'Organisation not found.' });
  }
  return res.status(200).json(detail);
});

consoleRouter.patch('/organisations/:orgId', async (req: Request, res: Response) => {
  const parsed = UpdateOrgSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_error',
      details: parsed.error.flatten(),
    });
  }

  try {
    const { reason, ...patch } = parsed.data;
    const updated = await platformStore.updateOrganisation(req.params.orgId, patch);
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'organisation.updated',
      targetType: 'organization',
      targetId: updated.id,
      organizationId: updated.id,
      reason: reason || null,
      metadata: patch,
      ipAddress: clientIp(req),
    });
    return res.status(200).json({ organisation: updated });
  } catch (err: any) {
    return res.status(404).json({ error: 'not_found', message: err?.message || 'Organisation not found' });
  }
});

consoleRouter.post('/organisations/:orgId/revoke', async (req: Request, res: Response) => {
  const parsed = RevokeOrgSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.error.issues[0]?.message || 'A valid audit reason is required to revoke an organisation.',
      details: parsed.error.flatten(),
    });
  }

  try {
    const result = await platformStore.revokeOrganisation(req.params.orgId, parsed.data.reason);
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'organisation.revoked',
      targetType: 'organization',
      targetId: result.organisation.id,
      organizationId: result.organisation.id,
      reason: parsed.data.reason,
      metadata: {
        name: result.organisation.name,
        revokedGrantsCount: result.revokedGrantsCount,
        suspendedCredentialsCount: result.suspendedCredentialsCount,
        licenseStatus: result.license?.status || null,
      },
      ipAddress: clientIp(req),
    });
    return res.status(200).json({ success: true, ...result });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 400;
    return res.status(status).json({
      error: status === 404 ? 'not_found' : 'revoke_organisation_failed',
      message: err?.message || 'Could not revoke organisation.',
    });
  }
});

consoleRouter.delete('/organisations/:orgId', async (req: Request, res: Response) => {
  try {
    const rawReason =
      typeof req.body?.reason === 'string'
        ? req.body.reason.trim()
        : typeof req.query?.reason === 'string'
        ? req.query.reason.trim()
        : '';

    const result = await platformStore.deleteOrganisation(req.params.orgId);

    // Record audit entry with organizationId: null so no FK/row ties back to the purged organisation
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'organisation.deleted',
      targetType: 'organization',
      targetId: result.organizationId,
      organizationId: null,
      reason: rawReason || 'Permanent deletion requested via Creator Console',
      metadata: {
        deletedAuthUsersCount: result.deletedAuthUsersCount,
        purgedFromServer: true,
      },
      ipAddress: clientIp(req),
    });

    return res.status(200).json({
      success: true,
      ...result,
    });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 400;
    return res.status(status).json({
      error: status === 404 ? 'not_found' : 'delete_organisation_failed',
      message: err?.message || 'Could not delete organisation.',
    });
  }
});

consoleRouter.get('/organisations/:orgId/admin-credentials', async (req: Request, res: Response) => {
  const org = await platformStore.getOrganisationById(req.params.orgId);
  if (!org) {
    return res.status(404).json({ error: 'not_found', message: 'Organisation not found.' });
  }
  const credentials = await platformStore.listOrganisationAdminCredentials(org.id);
  return res.status(200).json({
    organizationId: org.id,
    credentials,
  });
});

consoleRouter.post('/organisations/:orgId/admin-credentials', async (req: Request, res: Response) => {
  const parsed = ProvisionOrgAdminSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.error.issues[0]?.message || 'Invalid administrator credential fields.',
      details: parsed.error.flatten(),
    });
  }

  try {
    const result = await platformStore.provisionOrganisationAdminCredentials({
      organizationId: req.params.orgId,
      fullName: parsed.data.fullName,
      email: parsed.data.email || undefined,
      username: parsed.data.username || undefined,
      phone: parsed.data.phone || undefined,
      password: parsed.data.password,
      role: parsed.data.role,
      requirePasswordChange: parsed.data.requirePasswordChange,
      ipAddress: clientIp(req),
    });

    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: result.resetExisting
        ? 'organisation.admin_credentials_reset'
        : 'organisation.admin_credentials_provisioned',
      targetType: 'account_credentials',
      targetId: result.credential.id,
      organizationId: result.credential.organizationId,
      metadata: {
        email: result.credential.email || null,
        username: result.credential.username || null,
        hasPhone: Boolean(result.credential.phoneE164),
        role: result.credential.role,
        requirePasswordChange: result.credential.mustChangePassword,
        persistedInSupabase: result.persistedInSupabase,
      },
      ipAddress: clientIp(req),
    });

    return res.status(200).json({
      success: true,
      ...result,
    });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 400;
    return res.status(status).json({
      error: 'org_admin_provision_failed',
      code: err?.code || 'PROVISION_FAILED',
      message: err?.message || 'Could not provision organisation administrator credentials.',
    });
  }
});

// 3. Licenses & Lifecycle Orchestration
consoleRouter.get('/licenses', async (_req: Request, res: Response) => {
  const licenses = await platformStore.listLicenses();
  return res.status(200).json({ licenses });
});

consoleRouter.post('/licenses/issue', async (req: Request, res: Response) => {
  const parsed = IssueLicenseSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.error.issues[0]?.message || 'Invalid license fields.',
      details: parsed.error.flatten(),
    });
  }

  try {
    const license = await platformStore.issueLicense(parsed.data);
    const evaluation = await platformStore.evaluateOrganizationLicense(license.organizationId || license.tenantId);
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'license.issued',
      targetType: 'license',
      targetId: license.id,
      organizationId: license.organizationId || license.tenantId,
      reason: parsed.data.notes || null,
      metadata: {
        key: license.key,
        tier: license.tier,
        status: license.status,
        billingCycle: license.billingCycle,
        expiresDate: license.expiresDate,
        graceEndsDate: license.graceEndsDate,
        annualCostUSD: license.annualCostUSD,
        overrides: license.overrides,
      },
      ipAddress: clientIp(req),
    });

    return res.status(201).json({ license, evaluation });
  } catch (err: any) {
    return res.status(400).json({ error: 'issue_failed', message: err?.message || 'Could not issue license' });
  }
});

consoleRouter.post('/licenses/:licenseId/action', async (req: Request, res: Response) => {
  const parsed = LicenseActionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.error.issues[0]?.message || 'Invalid license action fields.',
      details: parsed.error.flatten(),
    });
  }

  try {
    const updated = await platformStore.performLicenseAction(req.params.licenseId, parsed.data);
    const evaluation = await platformStore.evaluateOrganizationLicense(updated.organizationId || updated.tenantId);
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: `license.${parsed.data.action}`,
      targetType: 'license',
      targetId: updated.id,
      organizationId: updated.organizationId || updated.tenantId,
      reason: parsed.data.reason || null,
      metadata: {
        action: parsed.data.action,
        tier: updated.tier,
        status: updated.status,
        billingCycle: updated.billingCycle,
        expiresDate: updated.expiresDate,
        graceEndsDate: updated.graceEndsDate,
        annualCostUSD: updated.annualCostUSD,
        overrides: updated.overrides,
      },
      ipAddress: clientIp(req),
    });

    return res.status(200).json({ license: updated, evaluation });
  } catch (err: any) {
    return res.status(404).json({ error: 'license_action_failed', message: err?.message || 'License not found' });
  }
});

// 4. Manual License Payments (GHS / USD · MoMo / Bank / Cash)
consoleRouter.get('/payments', async (req: Request, res: Response) => {
  const organizationId = typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined;
  const payments = await platformStore.listPayments(organizationId);
  return res.status(200).json({ payments });
});

consoleRouter.post('/licenses/:licenseId/payments', async (req: Request, res: Response) => {
  const parsed = RecordPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_error',
      details: parsed.error.flatten(),
    });
  }

  try {
    const payment = await platformStore.recordLicensePayment({
      licenseId: req.params.licenseId,
      ...parsed.data,
      recordedById: req.user!.id,
      recordedByEmail: req.user!.email,
    });

    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'license.payment_recorded',
      targetType: 'license_payment',
      targetId: payment.id,
      organizationId: payment.organizationId,
      metadata: {
        licenseId: payment.licenseId,
        amount: payment.amount,
        currency: payment.currency,
        method: payment.method,
        reference: payment.reference,
        paidAt: payment.paidAt,
      },
      ipAddress: clientIp(req),
    });

    return res.status(201).json({ payment });
  } catch (err: any) {
    return res.status(400).json({ error: 'payment_failed', message: err?.message || 'Could not record payment' });
  }
});

// 5. Plans & Tier Limits
consoleRouter.get('/plans', async (_req: Request, res: Response) => {
  const plans = await platformStore.listPlans();
  return res.status(200).json({ plans });
});

consoleRouter.patch('/plans/:planId', async (req: Request, res: Response) => {
  const tierParse = LicenseTierEnum.safeParse(req.params.planId);
  if (!tierParse.success) {
    return res.status(400).json({ error: 'invalid_plan_id', message: 'Unknown license tier ID' });
  }

  const parsed = UpdatePlanSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }

  const updated = await platformStore.updatePlan(tierParse.data as LicenseTier, parsed.data);
  await platformStore.appendAuditLog({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    actorRole: req.user!.role,
    action: 'plan.updated',
    targetType: 'plan',
    targetId: updated.id,
    metadata: parsed.data,
    ipAddress: clientIp(req),
  });

  return res.status(200).json({ plan: updated });
});

// 6. Privacy-Preserving Daily Usage Aggregates (NO GPS trails, NO member names, NO individual giving)
consoleRouter.get('/usage', async (req: Request, res: Response) => {
  const organizationId = typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined;
  const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));
  const usage = await platformStore.listUsageDaily(organizationId, days);
  return res.status(200).json({ usage });
});

// 7. Proactive Platform Alerts
consoleRouter.get('/alerts', async (req: Request, res: Response) => {
  const alerts = await platformStore.listAlerts({
    status: typeof req.query.status === 'string' ? req.query.status : undefined,
    severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
  });
  return res.status(200).json({ alerts });
});

consoleRouter.patch('/alerts/:alertId', async (req: Request, res: Response) => {
  const parsed = UpdateAlertSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }

  try {
    const alert = await platformStore.updateAlertStatus(req.params.alertId, parsed.data.status);
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: `alert.${parsed.data.status}`,
      targetType: 'alert',
      targetId: alert.id,
      organizationId: alert.organizationId,
      metadata: { alertType: alert.alertType, status: alert.status },
      ipAddress: clientIp(req),
    });
    return res.status(200).json({ alert });
  } catch (err: any) {
    return res.status(404).json({ error: 'not_found', message: err?.message || 'Alert not found' });
  }
});

// 8. Platform Announcements
consoleRouter.get('/announcements', async (_req: Request, res: Response) => {
  const announcements = await platformStore.listAnnouncements();
  return res.status(200).json({ announcements });
});

consoleRouter.post('/announcements', async (req: Request, res: Response) => {
  const parsed = CreateAnnouncementSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }

  const announcement = await platformStore.createAnnouncement({
    ...parsed.data,
    createdByEmail: req.user!.email,
  });

  await platformStore.appendAuditLog({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    actorRole: req.user!.role,
    action: 'announcement.created',
    targetType: 'announcement',
    targetId: announcement.id,
    metadata: { title: announcement.title, severity: announcement.severity },
    ipAddress: clientIp(req),
  });

  return res.status(201).json({ announcement });
});

consoleRouter.patch('/announcements/:id', async (req: Request, res: Response) => {
  const parsed = ToggleAnnouncementSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }

  try {
    const announcement = await platformStore.toggleAnnouncement(req.params.id, parsed.data.active);
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'announcement.toggled',
      targetType: 'announcement',
      targetId: announcement.id,
      metadata: { active: announcement.active },
      ipAddress: clientIp(req),
    });
    return res.status(200).json({ announcement });
  } catch (err: any) {
    return res.status(404).json({ error: 'not_found', message: err?.message || 'Announcement not found' });
  }
});

// 9. Feature Flags
consoleRouter.get('/feature-flags', async (_req: Request, res: Response) => {
  const featureFlags = await platformStore.listFeatureFlags();
  return res.status(200).json({ featureFlags });
});

const handleUpsertFeatureFlag = async (req: Request, res: Response) => {
  const key = req.params.key.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const parsed = UpsertFeatureFlagSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }

  const existingFlags = await platformStore.listFeatureFlags();
  const existing = existingFlags.find((f) => f.key === key);

  const mergedData = {
    name: parsed.data.name ?? existing?.name ?? key,
    description: parsed.data.description ?? existing?.description ?? '',
    enabledGlobally: parsed.data.enabledGlobally ?? existing?.enabledGlobally ?? false,
    enabledTiers: parsed.data.enabledTiers ?? existing?.enabledTiers ?? [],
    organizationOverrides: parsed.data.organizationOverrides ?? existing?.organizationOverrides,
  };

  const flag = await platformStore.upsertFeatureFlag(key, mergedData);
  await platformStore.appendAuditLog({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    actorRole: req.user!.role,
    action: 'feature_flag.updated',
    targetType: 'feature_flag',
    targetId: flag.key,
    metadata: mergedData,
    ipAddress: clientIp(req),
  });

  return res.status(200).json({ featureFlag: flag });
};

consoleRouter.put('/feature-flags/:key', handleUpsertFeatureFlag);
consoleRouter.patch('/feature-flags/:key', handleUpsertFeatureFlag);

// 10. Data Export & Deletion Request Tracker (Act 843 / GDPR)
consoleRouter.get('/data-requests', async (_req: Request, res: Response) => {
  const dataRequests = await platformStore.listDataRequests();
  return res.status(200).json({ dataRequests });
});

consoleRouter.post('/data-requests', async (req: Request, res: Response) => {
  const parsed = CreateDataRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }

  try {
    const dataRequest = await platformStore.createDataRequest(parsed.data);
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'data_request.created',
      targetType: 'data_request',
      targetId: dataRequest.id,
      organizationId: dataRequest.organizationId,
      reason: parsed.data.reason || null,
      metadata: {
        requestType: dataRequest.requestType,
        requestedByEmail: dataRequest.requestedByEmail,
      },
      ipAddress: clientIp(req),
    });
    return res.status(201).json({ dataRequest });
  } catch (err: any) {
    return res.status(400).json({ error: 'request_failed', message: err?.message || 'Failed to log data request' });
  }
});

consoleRouter.patch('/data-requests/:id', async (req: Request, res: Response) => {
  const parsed = UpdateDataRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }

  try {
    const dataRequest = await platformStore.updateDataRequestStatus(
      req.params.id,
      parsed.data.status,
      parsed.data.notes
    );
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'data_request.updated',
      targetType: 'data_request',
      targetId: dataRequest.id,
      organizationId: dataRequest.organizationId,
      metadata: parsed.data,
      ipAddress: clientIp(req),
    });
    return res.status(200).json({ dataRequest });
  } catch (err: any) {
    return res.status(404).json({ error: 'not_found', message: err?.message || 'Data request not found' });
  }
});

// 11. Audited, Time-Limited Read-Only "View as Organisation Admin" Support Grants
consoleRouter.get('/support-grants', async (_req: Request, res: Response) => {
  const supportGrants = await platformStore.listSupportGrants();
  return res.status(200).json({ supportGrants });
});

consoleRouter.post('/support-grants', async (req: Request, res: Response) => {
  const parsed = CreateSupportGrantSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }

  try {
    const grant = await platformStore.createSupportGrant({
      organizationId: parsed.data.organizationId,
      creatorUserId: req.user!.id,
      creatorEmail: req.user!.email,
      reason: parsed.data.reason,
      durationMinutes: parsed.data.durationMinutes,
    });

    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'support_grant.issued',
      targetType: 'support_grant',
      targetId: grant.id,
      organizationId: grant.organizationId,
      reason: grant.reason,
      metadata: {
        accessLevel: grant.accessLevel,
        expiresAt: grant.expiresAt,
        durationMinutes: parsed.data.durationMinutes,
      },
      ipAddress: clientIp(req),
    });

    return res.status(201).json({ supportGrant: grant });
  } catch (err: any) {
    return res.status(400).json({ error: 'grant_failed', message: err?.message || 'Could not issue support grant' });
  }
});

consoleRouter.post('/support-grants/:grantId/revoke', async (req: Request, res: Response) => {
  try {
    const grant = await platformStore.revokeSupportGrant(req.params.grantId);
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'support_grant.revoked',
      targetType: 'support_grant',
      targetId: grant.id,
      organizationId: grant.organizationId,
      reason: grant.reason,
      ipAddress: clientIp(req),
    });
    return res.status(200).json({ supportGrant: grant });
  } catch (err: any) {
    return res.status(404).json({ error: 'not_found', message: err?.message || 'Support grant not found' });
  }
});

// 12. Append-Only Audit Log
consoleRouter.get('/audit-log', async (req: Request, res: Response) => {
  const logs = await platformStore.listAuditLogs({
    organizationId: typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined,
    action: typeof req.query.action === 'string' ? req.query.action : undefined,
    actorEmail: typeof req.query.actorEmail === 'string' ? req.query.actorEmail : undefined,
    limit: req.query.limit ? Number(req.query.limit) : 150,
  });
  return res.status(200).json({ auditLogs: logs });
});

consoleRouter.all('/audit-log/:id', (_req: Request, res: Response) => {
  return res.status(405).json({
    error: 'audit_log_immutable',
    message: 'audit_log is strictly append-only; UPDATE and DELETE operations are prohibited.',
  });
});

// 13. Server-Side Audited CSV Exports
consoleRouter.get('/export/:dataset', async (req: Request, res: Response) => {
  const dataset = req.params.dataset.replace(/\.csv$/i, '').toLowerCase();
  let rows: Record<string, unknown>[] = [];

  switch (dataset) {
    case 'organisations':
    case 'organizations': {
      const orgs = await platformStore.listOrganisations();
      rows = orgs.map((o) => ({
        id: o.id,
        name: o.name,
        slug: o.slug,
        type: o.orgType || 'church',
        status: o.status,
        city: o.city,
        country: o.country,
        contact_email: o.contactEmail,
        license_tier: o.licenseTier,
        license_status: o.licenseStatus || 'active',
        seats_used: o.memberCount,
        seats_limit: o.maxCapacity,
        sites_used: o.sitesCount ?? 0,
        sites_limit: o.sitesLimit ?? 1,
        renewal_date: o.renewalDate,
        created_at: o.createdAt,
      }));
      break;
    }
    case 'licenses': {
      const licenses = await platformStore.listLicenses();
      rows = licenses.map((l) => ({
        id: l.id,
        organization_id: l.organizationId || l.tenantId,
        organization_name: l.tenantName,
        license_key: l.key,
        tier: l.tier,
        status: l.status,
        billing_cycle: l.billingCycle,
        annual_cost_usd: l.annualCostUSD,
        seats_limit: l.seatsLimit,
        sites_limit: l.sitesLimit ?? 1,
        issued_date: l.issuedDate,
        expires_date: l.expiresDate,
        grace_ends_date: l.graceEndsDate || '',
      }));
      break;
    }
    case 'payments': {
      const payments = await platformStore.listPayments();
      rows = payments.map((p) => ({
        id: p.id,
        organization_id: p.organizationId,
        organization_name: p.organizationName || '',
        license_id: p.licenseId,
        amount: p.amount,
        currency: p.currency,
        method: p.method,
        reference: p.reference,
        paid_at: p.paidAt,
        recorded_by: p.recordedByEmail,
      }));
      break;
    }
    case 'usage': {
      const usage = await platformStore.listUsageDaily(undefined, 30);
      rows = usage.map((u) => ({
        usage_date: u.usageDate,
        organization_id: u.organizationId,
        organization_name: u.organizationName || '',
        active_users: u.activeUsers,
        checkins_count: u.checkinsCount,
        flagged_count: u.flaggedCount,
        rejected_count: u.rejectedCount,
        mock_location_attempts: u.mockLocationAttempts,
        sites_count: u.sitesCount,
        push_subscribers: u.pushSubscribers,
      }));
      break;
    }
    case 'audit-log':
    case 'audit': {
      const logs = await platformStore.listAuditLogs({ limit: 500 });
      rows = logs.map((a) => ({
        created_at: a.createdAt,
        actor_email: a.actorEmail,
        actor_role: a.actorRole,
        action: a.action,
        target_type: a.targetType,
        target_id: a.targetId || '',
        organization_id: a.organizationId || '',
        reason: a.reason || '',
      }));
      break;
    }
    case 'data-requests': {
      const reqs = await platformStore.listDataRequests();
      rows = reqs.map((r) => ({
        id: r.id,
        organization_id: r.organizationId,
        organization_name: r.organizationName || '',
        request_type: r.requestType,
        status: r.status,
        requested_by_email: r.requestedByEmail,
        due_at: r.dueAt,
        completed_at: r.completedAt || '',
      }));
      break;
    }
    default:
      return res.status(400).json({
        error: 'invalid_dataset',
        message: 'Supported datasets: organisations, licenses, payments, usage, audit-log, data-requests',
      });
  }

  const csv = Papa.unparse(rows);
  await platformStore.appendAuditLog({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    actorRole: req.user!.role,
    action: 'console.csv_exported',
    targetType: dataset,
    metadata: { rowCount: rows.length },
    ipAddress: clientIp(req),
  });

  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="ekklesphere-${dataset}-${stamp}.csv"`);
  return res.status(200).send(csv);
});

// 14. Landing Page CMS (Stored in Supabase landing_cms_config)
consoleRouter.get(['/landing-config', '/landing-cms'], async (_req: Request, res: Response) => {
  const config = await platformStore.getLandingConfig();
  return res.status(200).json({ landingConfig: config });
});

consoleRouter.put(['/landing-config', '/landing-cms'], async (req: Request, res: Response) => {
  const parsed = LandingConfigUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }

  const updated = await platformStore.updateLandingConfig(parsed.data as any, req.user!.email);
  await platformStore.appendAuditLog({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    actorRole: req.user!.role,
    action: 'landing_cms.updated',
    targetType: 'landing_cms_config',
    targetId: 'default',
    metadata: { updatedKeys: Object.keys(parsed.data) },
    ipAddress: clientIp(req),
  });

  return res.status(200).json({ landingConfig: updated });
});

// 14b. Landing Page Leads & Inquiries Inbox (Stored in Supabase public.landing_leads)
const UpdateLandingLeadSchema = z.object({
  status: z.enum(['new', 'contacted', 'qualified', 'converted', 'archived']).optional(),
  creatorNotes: z.string().trim().max(2000).nullable().optional(),
});

const ReplyLandingLeadSchema = z
  .object({
    channel: z.enum(['email', 'sms', 'both']).default('email'),
    subject: z.string().trim().max(160).optional(),
    message: z.string().trim().min(2).max(4000).optional(),
    smsMessage: z.string().trim().max(960).optional(),
    phoneOverride: z.string().trim().max(40).optional(),
  })
  .superRefine((data, ctx) => {
    const needsEmail = data.channel === 'email' || data.channel === 'both';
    const needsSms = data.channel === 'sms' || data.channel === 'both';

    if (needsEmail && (!data.subject || data.subject.trim().length < 2)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['subject'],
        message: 'Subject is required when sending an email reply.',
      });
    }
    if (needsEmail && (!data.message || data.message.trim().length < 2)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['message'],
        message: 'Email message is required.',
      });
    }
    if (needsSms) {
      const effectiveSms = (data.smsMessage?.trim() || data.message?.trim() || '').trim();
      if (effectiveSms.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['smsMessage'],
          message: 'SMS message must be at least 2 characters.',
        });
      } else if (effectiveSms.length > 960) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['smsMessage'],
          message: 'SMS message must be 960 characters or fewer.',
        });
      }
    }
  });

consoleRouter.get('/landing-leads', async (req: Request, res: Response) => {
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const leadType = typeof req.query.leadType === 'string' ? req.query.leadType : undefined;
  const leads = await platformStore.listLandingLeads({ status, leadType });
  return res.status(200).json({ leads });
});

consoleRouter.patch('/landing-leads/:id', async (req: Request, res: Response) => {
  const parsed = UpdateLandingLeadSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
  }

  try {
    const lead = await platformStore.updateLandingLead(req.params.id, {
      status: parsed.data.status,
      creatorNotes: parsed.data.creatorNotes,
    });
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'landing_lead.updated',
      targetType: 'landing_lead',
      targetId: lead.id,
      metadata: parsed.data,
      ipAddress: clientIp(req),
    });
    return res.status(200).json({ lead });
  } catch (err: any) {
    return res.status(err?.status || 404).json({
      error: err?.code || 'not_found',
      message: err?.message || 'Landing lead not found.',
    });
  }
});

consoleRouter.post('/landing-leads/:id/convert', async (req: Request, res: Response) => {
  try {
    const result = await platformStore.convertLandingLeadToOrganization(
      req.params.id,
      req.user!.email
    );
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'landing_lead.converted_to_trial',
      targetType: 'organization',
      targetId: result.organisation.id,
      organizationId: result.organisation.id,
      metadata: {
        leadId: result.lead.id,
        churchName: result.organisation.name,
        licenseKey: result.license.key,
      },
      ipAddress: clientIp(req),
    });
    return res.status(201).json(result);
  } catch (err: any) {
    return res.status(err?.status || 400).json({
      error: err?.code || 'convert_failed',
      message: err?.message || 'Unable to convert lead to organisation trial.',
    });
  }
});

consoleRouter.post('/landing-leads/:id/reply', async (req: Request, res: Response) => {
  const parsed = ReplyLandingLeadSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.error.issues[0]?.message || 'Invalid reply payload.',
      details: parsed.error.flatten(),
    });
  }

  try {
    const leads = await platformStore.listLandingLeads();
    const lead = leads.find((l) => l.id === req.params.id);
    if (!lead) {
      return res.status(404).json({ error: 'not_found', message: 'Landing lead not found.' });
    }

    const channel = parsed.data.channel;
    const sendsEmail = channel === 'email' || channel === 'both';
    const sendsSms = channel === 'sms' || channel === 'both';
    const rawPhone = (parsed.data.phoneOverride || lead.phone || '').trim();
    const normalizedPhone = sendsSms ? normalizeArkeselPhone(rawPhone) : null;

    if (sendsSms && !normalizedPhone) {
      return res.status(400).json({
        error: 'invalid_phone',
        message: rawPhone
          ? 'Enter a valid recipient phone number (e.g. 0241234567 or +233241234567).'
          : 'This lead has no phone number yet. Enter a phone number to send SMS.',
      });
    }

    let emailResult = null;
    if (sendsEmail) {
      const resendCfg = await platformStore.getResolvedPlatformResendConfig();
      emailResult = await sendResendEmail({
        to: [lead.email],
        subject: parsed.data.subject!.trim(),
        text: parsed.data.message!.trim(),
        html: buildHtmlFromPlainText(
          parsed.data.subject!.trim(),
          parsed.data.message!.trim(),
          resendCfg.fromName || 'Ekklesphere Platform'
        ),
        fromEmail: resendCfg.fromEmail,
        fromName: resendCfg.fromName,
        apiKey: resendCfg.apiKey || undefined,
        replyTo: req.user!.email,
      });
    }

    let smsResult = null;
    if (sendsSms && normalizedPhone) {
      const orgId = (req.user?.organization_id || req.user?.tenant_id || '').trim();
      const arkeselCfg = await platformStore.getResolvedPlatformArkeselConfig(orgId);
      const smsText = (parsed.data.smsMessage?.trim() || parsed.data.message?.trim() || '').trim();
      smsResult = await sendArkeselSms({
        senderId: arkeselCfg.senderId,
        recipients: [normalizedPhone],
        message: smsText,
        apiKey: arkeselCfg.apiKey || undefined,
      });
    }

    const noteSnippet =
      channel === 'sms'
        ? `Replied via SMS by ${req.user!.email}: "${(
            parsed.data.smsMessage ||
            parsed.data.message ||
            ''
          ).slice(0, 80)}"`
        : channel === 'both'
        ? `Replied via email & SMS by ${req.user!.email}: "${parsed.data.subject}"`
        : `Replied by ${req.user!.email}: "${parsed.data.subject}"`;

    const updated = await platformStore.updateLandingLead(lead.id, {
      status: lead.status === 'converted' ? 'converted' : 'contacted',
      creatorNotes: lead.creatorNotes || noteSnippet,
    });

    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'landing_lead.replied',
      targetType: 'landing_lead',
      targetId: lead.id,
      metadata: {
        channel,
        subject: parsed.data.subject || null,
        emailSent: Boolean(emailResult?.ok),
        smsSent: Boolean(smsResult?.ok),
        smsRecipientCount: smsResult?.sentCount ?? 0,
      },
      ipAddress: clientIp(req),
    });

    return res.status(200).json({ lead: updated, channel, emailResult, smsResult });
  } catch (err: any) {
    return res.status(err?.status || 500).json({
      error: err?.code || 'reply_failed',
      message: err?.message || 'Failed to reply to landing lead.',
    });
  }
});

// 14c. Platform-Wide Creator SMS (Arkesel) & Email (Resend) Gateway Configuration
const PlatformGatewayConfigSchema = z.object({
  arkeselApiKey: z
    .string()
    .trim()
    .max(300)
    .refine((val) => !val || val.length >= 6, 'Arkesel API key must be at least 6 characters.')
    .optional(),
  clearArkeselApiKey: z.boolean().optional(),
  arkeselSenderId: z.string().trim().max(11).optional(),
  resendApiKey: z
    .string()
    .trim()
    .max(300)
    .refine(
      (val) => !val || /^re_[a-zA-Z0-9_-]{8,}$/.test(val),
      'Resend API Key must start with re_ followed by your key characters.'
    )
    .optional(),
  clearResendApiKey: z.boolean().optional(),
  resendFromEmail: z
    .string()
    .trim()
    .max(160)
    .refine(
      (val) => !val || /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(val),
      'Enter a valid sender email address (e.g. contact@ekklesphere.xyz).'
    )
    .optional(),
  resendFromName: z.string().trim().max(120).optional(),
  alertEmail: z
    .string()
    .trim()
    .refine((v) => !v || z.string().email().safeParse(v).success, {
      message: 'Please enter a valid alert email address.',
    })
    .optional(),
  alertPhone: z.string().trim().max(32).optional(),
});

const PlatformTestSmsSchema = z.object({
  phone: z.string().trim().min(7).max(32),
  senderId: z.string().trim().max(11).optional(),
  message: z.string().trim().min(2).max(480).optional(),
});

const PlatformTestEmailSchema = z.object({
  email: z.string().trim().email().max(160),
  subject: z.string().trim().min(2).max(160).optional(),
  message: z.string().trim().min(2).max(2000).optional(),
});

consoleRouter.get('/communications/gateways', async (_req: Request, res: Response) => {
  try {
    const gateways = await platformStore.getPlatformGatewaySummary();
    return res.status(200).json({ success: true, gateways });
  } catch (err: any) {
    return res.status(500).json({
      error: 'platform_gateways_load_failed',
      message: err?.message || 'Unable to load platform SMS & email gateway configuration.',
    });
  }
});

consoleRouter.put('/communications/gateways', async (req: Request, res: Response) => {
  const parsed = PlatformGatewayConfigSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.error.issues[0]?.message || 'Invalid gateway configuration.',
      details: parsed.error.flatten(),
    });
  }
  try {
    const gateways = await platformStore.savePlatformGatewayConfig(parsed.data, {
      id: req.user!.id,
      email: req.user!.email,
      role: req.user!.role,
      ipAddress: clientIp(req),
    });
    return res.status(200).json({ success: true, gateways });
  } catch (err: any) {
    return res.status(500).json({
      error: 'platform_gateways_save_failed',
      message: err?.message || 'Failed to save platform gateway configuration.',
    });
  }
});

consoleRouter.post('/communications/gateways/test-arkesel', async (req: Request, res: Response) => {
  try {
    const orgId = (req.user?.organization_id || req.user?.tenant_id || '').trim();
    const resolved = await platformStore.getResolvedPlatformArkeselConfig(orgId);
    if (!resolved.apiKey) {
      return res.status(400).json({
        success: false,
        configured: false,
        source: 'none',
        error: 'ARKESEL_NOT_CONFIGURED',
        message: 'No Arkesel API key is saved yet. Enter and save your key first.',
      });
    }
    const result = await fetchArkeselBalanceDetails({ apiKey: resolved.apiKey });
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: result.ok ? 'platform_gateways.arkesel_verified' : 'platform_gateways.arkesel_failed',
      targetType: 'platform_gateway_secrets',
      targetId: 'default',
      metadata: {
        source: resolved.source,
        ok: result.ok,
        smsCredits: result.smsCredits,
      },
      ipAddress: clientIp(req),
    });
    return res.status(result.ok ? 200 : 502).json({
      success: result.ok,
      configured: true,
      source: resolved.source,
      smsCredits: result.smsCredits,
      mainBalance: result.mainBalance,
      currency: result.currency,
      message: result.ok
        ? `Arkesel SMS API verified${
            result.smsCredits !== null ? ` (${result.smsCredits.toLocaleString()} SMS credits available)` : ''
          }.`
        : result.error || 'Arkesel rejected the API key.',
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: 'arkesel_test_failed',
      message: err?.message || 'Unable to verify Arkesel SMS API.',
    });
  }
});

consoleRouter.post('/communications/gateways/test-sms', async (req: Request, res: Response) => {
  const parsed = PlatformTestSmsSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.error.issues[0]?.message || 'Enter a valid recipient phone number.',
    });
  }
  const normalizedPhone = normalizeArkeselPhone(parsed.data.phone);
  if (!normalizedPhone) {
    return res.status(400).json({
      error: 'invalid_phone',
      message: 'Enter a valid mobile number (e.g. 0241234567 or +233241234567).',
    });
  }
  try {
    const orgId = (req.user?.organization_id || req.user?.tenant_id || '').trim();
    const resolved = await platformStore.getResolvedPlatformArkeselConfig(orgId);
    const result = await sendArkeselSms({
      senderId: parsed.data.senderId || resolved.senderId,
      recipients: [normalizedPhone],
      message:
        parsed.data.message ||
        'Ekklesphere Creator Console test SMS: Arkesel SMS gateway is live and ready.',
      apiKey: resolved.apiKey || undefined,
    });
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'platform_gateways.test_sms_sent',
      targetType: 'platform_gateway_secrets',
      targetId: 'default',
      metadata: {
        ok: result.ok,
        source: resolved.source,
        recipient: normalizedPhone,
        senderId: result.senderId,
      },
      ipAddress: clientIp(req),
    });
    return res.status(result.ok ? 200 : result.configured ? 502 : 400).json({
      success: result.ok,
      ...result,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: 'test_sms_failed',
      message: err?.message || 'Unable to send test SMS.',
    });
  }
});

consoleRouter.post('/communications/gateways/test-resend', async (req: Request, res: Response) => {
  try {
    const resolved = await platformStore.getResolvedPlatformResendConfig();
    const result = await testResendConnection({ apiKey: resolved.apiKey || undefined });
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: result.ok ? 'platform_gateways.resend_verified' : 'platform_gateways.resend_failed',
      targetType: 'platform_gateway_secrets',
      targetId: 'default',
      metadata: {
        source: resolved.source,
        ok: result.ok,
        permissionScope: result.permissionScope,
        domainsCount: result.domainsCount,
      },
      ipAddress: clientIp(req),
    });
    return res.status(result.ok ? 200 : result.configured ? 502 : 400).json({
      success: result.ok,
      source: resolved.source,
      ...result,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: 'resend_test_failed',
      message: err?.message || 'Unable to verify Resend Email API.',
    });
  }
});

consoleRouter.post('/communications/gateways/test-email', async (req: Request, res: Response) => {
  const parsed = PlatformTestEmailSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.error.issues[0]?.message || 'Enter a valid recipient email address.',
    });
  }
  try {
    const resolved = await platformStore.getResolvedPlatformResendConfig();
    const subject = parsed.data.subject || 'Ekklesphere Creator Console — Resend Test Email';
    const message =
      parsed.data.message ||
      'This confirms your Ekklesphere Creator Console Resend Email gateway is connected and sending live.';
    const result = await sendResendEmail({
      to: [parsed.data.email],
      subject,
      text: message,
      html: buildHtmlFromPlainText(subject, message, resolved.fromName),
      fromEmail: resolved.fromEmail,
      fromName: resolved.fromName,
      apiKey: resolved.apiKey || undefined,
      replyTo: req.user!.email,
    });
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'platform_gateways.test_email_sent',
      targetType: 'platform_gateway_secrets',
      targetId: 'default',
      metadata: {
        ok: result.ok,
        source: resolved.source,
        fromEmail: resolved.fromEmail,
        recipient: parsed.data.email,
      },
      ipAddress: clientIp(req),
    });
    return res.status(result.ok ? 200 : result.configured ? 502 : 400).json({
      success: result.ok,
      ...result,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: 'test_email_failed',
      message: err?.message || 'Unable to send test email.',
    });
  }
});

// 15. Safe Re-Runnable Legacy Tenants -> Organizations Migration (Dry-Run Default)
consoleRouter.post('/migrations/tenants', async (req: Request, res: Response) => {
  const dryRun = req.body?.dryRun !== false;
  const report = await platformStore.migrateTenantsToOrganizations(dryRun);

  if (!dryRun) {
    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'migration.tenants_applied',
      targetType: 'migration',
      targetId: 'migrate_tenants_to_organizations',
      metadata: report,
      ipAddress: clientIp(req),
    });
  }

  return res.status(200).json({ success: true, report });
});

// 16. Platform Creator Profile & Credentials Management (Database + Secrets)
const CreatorCredentialsUpdateSchema = z.object({
  email: z.string().trim().email('Valid email address is required.').max(160),
  username: z.string().trim().max(80).optional().or(z.literal('')),
  phone: z.string().trim().max(32).optional().or(z.literal('')),
  name: z.string().trim().min(2, 'Full name is required.').max(160),
  password: z.string().min(8, 'New password must be at least 8 characters.').max(256).optional().or(z.literal('')),
  organizationId: z.string().trim().uuid().optional().or(z.literal('')),
});

consoleRouter.get('/profile/credentials', async (req: Request, res: Response) => {
  const summary = await platformStore.getCreatorProfileSummary(req.user!.id, req.user!.email);
  return res.status(200).json({
    credentials: summary,
  });
});

consoleRouter.patch('/profile/credentials', async (req: Request, res: Response) => {
  const parsed = CreatorCredentialsUpdateSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.error.issues[0]?.message || 'Invalid creator credential fields.',
      details: parsed.error.flatten(),
    });
  }

  try {
    const result = await platformStore.upsertCreatorCredentials({
      id: req.user!.id,
      email: parsed.data.email,
      username: parsed.data.username ?? undefined,
      phone: parsed.data.phone ?? undefined,
      name: parsed.data.name,
      password: parsed.data.password || undefined,
      organizationId: parsed.data.organizationId || undefined,
    });

    await platformStore.appendAuditLog({
      actorId: req.user!.id,
      actorEmail: result.user.email,
      actorRole: req.user!.role,
      action: 'creator.credentials_updated',
      targetType: 'account_credentials',
      targetId: result.user.id,
      metadata: {
        email: result.user.email,
        username: result.user.username || null,
        hasPhone: Boolean(result.user.phoneE164),
        passwordRotated: Boolean(parsed.data.password && parsed.data.password.trim().length > 0),
        persistedInSupabase: result.persistedInSupabase,
      },
      ipAddress: clientIp(req),
    });

    return res.status(200).json({
      success: true,
      token: result.token,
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
      error: 'credentials_update_failed',
      code: err?.code || 'CREDENTIALS_UPDATE_FAILED',
      message: err?.message || 'Could not update Creator credentials.',
    });
  }
});
