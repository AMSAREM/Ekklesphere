// src/server/financeRouter.ts
// Express Router for Ekklesphere Church Finance & Stewardship Module (/api/finance/*)
// - Church-wide routes require sign-in, active license, org scope, and finance/admin/pastor role.
// - Voucher approval/rejection enforces dual-control (requester cannot self-approve).
// - Member self-service routes (/me/*) strictly scope every query to the authenticated member.

import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireRoles, requireUser } from '../../lib/auth.ts';
import { enforceOrganizationScope } from '../middleware/organizationMiddleware.ts';
import { requireActiveLicense } from './licenseMiddleware.ts';
import {
  SUPPORTED_FINANCE_CURRENCIES,
  getPeriodBounds,
  normalizeCurrencyCode,
  type FinanceCurrency,
  type FinanceReportType,
} from '../shared/finance.ts';
import { FinanceStoreError, financeStore } from './financeStore.ts';
import { platformStore } from './platformStore.ts';

const currencyEnum = z.enum(SUPPORTED_FINANCE_CURRENCIES as unknown as [FinanceCurrency, ...FinanceCurrency[]]);
const paymentMethodEnum = z.enum(['cash', 'momo', 'bank', 'card', 'cheque']);
const accountTypeEnum = z.enum(['cash', 'bank', 'momo', 'card_settlement']);
const pledgeFreqEnum = z.enum(['one_time', 'monthly', 'quarterly', 'annual']);
const reportTypeEnum = z.enum([
  'income_expenditure',
  'fund_summary',
  'budget_variance',
  'pledge_fulfillment',
  'detailed_ledger',
]);

function actorFromReq(req: Request) {
  return {
    id: String(req.user?.id || '').trim(),
    name: String(req.user?.name || req.user?.email || 'Officer').trim(),
    email: String(req.user?.email || 'finance@ekklesphere.church').trim(),
    role: String(req.user?.role || 'finance').trim(),
  };
}

function handleError(res: Response, err: unknown): Response {
  if (err instanceof FinanceStoreError) {
    return res.status(err.status).json({
      error: err.code.toLowerCase(),
      message: err.message,
    });
  }
  const msg = err instanceof Error ? err.message : 'Finance operation failed.';
  return res.status(500).json({ error: 'finance_error', message: msg });
}

function resolveDateRange(req: Request): { start: string; end: string } {
  const startQ = typeof req.query.startDate === 'string' ? req.query.startDate.trim() : '';
  const endQ = typeof req.query.endDate === 'string' ? req.query.endDate.trim() : '';
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (dateRe.test(startQ) && dateRe.test(endQ)) {
    return { start: startQ, end: endQ };
  }
  return getPeriodBounds('this_month');
}

const updateSettingsSchema = z.object({
  baseCurrency: currencyEnum.optional(),
  autoApproveBelowMinor: z.number().int().min(0).max(1_000_000_000).optional(),
  requireDualApproval: z.boolean().optional(),
  receiptPrefix: z.string().trim().min(2).max(8).optional(),
  voucherPrefix: z.string().trim().min(2).max(8).optional(),
  fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
});

const upsertFundSchema = z.object({
  id: z.string().trim().max(120).optional(),
  name: z.string().trim().min(2).max(100),
  code: z.string().trim().min(2).max(32),
  description: z.string().trim().max(300).nullable().optional(),
  targetAmountMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  currency: currencyEnum.optional(),
  isRestricted: z.boolean().optional(),
  active: z.boolean().optional(),
});

const createAccountSchema = z.object({
  name: z.string().trim().min(2).max(120),
  accountType: accountTypeEnum,
  currency: currencyEnum.optional(),
  provider: z.string().trim().max(100).nullable().optional(),
  maskedNumber: z.string().trim().max(40).nullable().optional(),
  openingBalanceMinor: z.number().int().min(-100_000_000_000).max(100_000_000_000).optional(),
});

const upsertFxRateSchema = z.object({
  fromCurrency: currencyEnum,
  toCurrency: currencyEnum,
  rate: z.number().positive('Exchange rate must be positive.').max(1_000_000),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const recordIncomeSchema = z.object({
  personId: z.string().trim().max(120).optional(),
  personName: z.string().trim().max(150).optional(),
  fundId: z.string().trim().max(120).optional(),
  fundName: z.string().trim().min(1, 'Fund is required.').max(120),
  amountMinor: z.number().int().positive('Amount must be greater than zero.').max(100_000_000_000),
  currency: currencyEnum.optional(),
  fxRateToBase: z.number().positive().max(1_000_000).optional(),
  method: paymentMethodEnum,
  reference: z.string().trim().max(140).optional(),
  serviceId: z.string().trim().max(120).optional(),
  accountId: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(500).optional(),
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  pledgeId: z.string().trim().max(120).optional(),
});

const voidReasonSchema = z.object({
  reason: z.string().trim().min(3, 'Provide a clear reason (at least 3 characters).').max(400),
});

const createExpenseSchema = z.object({
  payeeName: z.string().trim().min(2, 'Payee name is required.').max(160),
  category: z.string().trim().min(2, 'Category is required.').max(100),
  fundId: z.string().trim().max(120).nullable().optional(),
  fundName: z.string().trim().max(120).nullable().optional(),
  accountId: z.string().trim().max(120).nullable().optional(),
  currency: currencyEnum.optional(),
  amountMinor: z.number().int().positive('Amount must be greater than zero.').max(100_000_000_000),
  fxRateToBase: z.number().positive().max(1_000_000).optional(),
  description: z.string().trim().min(3, 'Description is required.').max(500),
  receiptReference: z.string().trim().max(160).nullable().optional(),
  paymentMethod: paymentMethodEnum,
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  submitNow: z.boolean().optional(),
});

const payVoucherSchema = z.object({
  paymentReference: z.string().trim().max(140).optional(),
  accountId: z.string().trim().max(120).optional(),
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const createPledgeSchema = z.object({
  memberId: z.string().trim().max(120).nullable().optional(),
  memberName: z.string().trim().min(2, 'Member name is required.').max(160),
  fundId: z.string().trim().max(120).nullable().optional(),
  fundName: z.string().trim().min(1).max(120),
  campaignName: z.string().trim().min(2, 'Campaign name is required.').max(160),
  currency: currencyEnum.optional(),
  targetAmountMinor: z.number().int().positive('Pledge amount must be positive.').max(100_000_000_000),
  fxRateToBase: z.number().positive().max(1_000_000).optional(),
  frequency: pledgeFreqEnum.optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

const pledgePaymentSchema = z.object({
  amountMinor: z.number().int().positive().max(100_000_000_000),
  currency: currencyEnum.optional(),
  fxRateToBase: z.number().positive().max(1_000_000).optional(),
  method: paymentMethodEnum,
  reference: z.string().trim().max(140).optional(),
  accountId: z.string().trim().max(120).optional(),
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().trim().max(400).optional(),
});

const upsertBudgetSchema = z.object({
  id: z.string().trim().max(120).optional(),
  fiscalYear: z.number().int().min(2000).max(2100),
  periodType: z.enum(['annual', 'quarterly']).optional(),
  periodNumber: z.number().int().min(0).max(4).optional(),
  fundId: z.string().trim().max(120).nullable().optional(),
  fundName: z.string().trim().max(120).nullable().optional(),
  category: z.string().trim().min(2).max(100),
  allocatedAmountMinor: z.number().int().min(0).max(100_000_000_000),
  notes: z.string().trim().max(400).nullable().optional(),
});

const reconLineInputSchema = z.object({
  txnDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().trim().min(1).max(240),
  reference: z.string().trim().max(120).nullable().optional(),
  amountMinor: z.number().int().positive().max(100_000_000_000),
  direction: z.enum(['in', 'out']),
});

const createReconSchema = z.object({
  accountId: z.string().trim().min(1, 'Account is required.').max(120),
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  statementOpeningMinor: z.number().int().min(-100_000_000_000).max(100_000_000_000),
  statementClosingMinor: z.number().int().min(-100_000_000_000).max(100_000_000_000),
  notes: z.string().trim().max(400).nullable().optional(),
  lines: z.array(reconLineInputSchema).max(2000).optional(),
});

const matchLineSchema = z.object({
  matchStatus: z.enum(['matched', 'unmatched', 'ignored']),
  matchedEntityType: z.enum(['donation', 'expense']).nullable().optional(),
  matchedEntityId: z.string().trim().max(120).nullable().optional(),
});

export function createFinanceRouter(): Router {
  const router = Router();
  const financeStaff = [
    requireUser,
    enforceOrganizationScope,
    requireActiveLicense,
    requireRoles('admin', 'finance', 'pastor', 'super_admin', 'creator'),
  ];
  const approvers = [
    requireUser,
    enforceOrganizationScope,
    requireActiveLicense,
    requireRoles('admin', 'pastor', 'finance', 'super_admin', 'creator'),
  ];

  // =========================================================================
  // MEMBER SELF-SERVICE (Strictly scoped to signed-in user's own giving)
  // =========================================================================
  router.get(
    '/me/giving-history',
    requireUser,
    enforceOrganizationScope,
    requireActiveLicense,
    async (req: Request, res: Response) => {
      try {
        const orgId = req.organizationId!;
        const profile = await platformStore.getMemberProfileForSession(
          orgId,
          req.user!.id,
          req.user!.email
        );
        const personId = profile?.id ? String(profile.id) : req.user!.id;
        const entries = await financeStore.listIncome(orgId, { personId });
        const settings = await financeStore.getSettings(orgId);
        return res.status(200).json({
          baseCurrency: settings.baseCurrency,
          entries: entries.filter((e) => e.status === 'paid' || e.status === 'pending'),
        });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.get(
    '/me/statement',
    requireUser,
    enforceOrganizationScope,
    requireActiveLicense,
    async (req: Request, res: Response) => {
      try {
        const orgId = req.organizationId!;
        const profile = await platformStore.getMemberProfileForSession(
          orgId,
          req.user!.id,
          req.user!.email
        );
        const personId = profile?.id ? String(profile.id) : req.user!.id;
        const personName = profile
          ? `${profile.firstName || ''} ${profile.lastName || ''}`.trim()
          : req.user?.name || req.user?.email || 'Church Member';
        const yearParam = Number(req.query.year);
        const range =
          Number.isInteger(yearParam) && yearParam >= 2000 && yearParam <= 2100
            ? { start: `${yearParam}-01-01`, end: `${yearParam}-12-31` }
            : getPeriodBounds('ytd');
        const statement = await financeStore.getMemberStatement(
          orgId,
          personId,
          range.start,
          range.end,
          personName
        );
        return res.status(200).json(statement);
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.get(
    '/me/receipts/:donationId',
    requireUser,
    enforceOrganizationScope,
    requireActiveLicense,
    async (req: Request, res: Response) => {
      try {
        const orgId = req.organizationId!;
        const donationId = String(req.params.donationId || '').trim();
        const profile = await platformStore.getMemberProfileForSession(
          orgId,
          req.user!.id,
          req.user!.email
        );
        const personId = profile?.id ? String(profile.id) : req.user!.id;
        const all = await financeStore.listIncome(orgId);
        const entry = all.find((e) => e.id === donationId);
        if (!entry) {
          return res.status(404).json({ error: 'receipt_not_found', message: 'Receipt not found.' });
        }
        const canViewAny = ['admin', 'finance', 'pastor', 'super_admin', 'creator'].includes(
          String(req.user?.role || '').toLowerCase()
        );
        if (!canViewAny && entry.personId !== personId && entry.personId !== req.user!.id) {
          return res.status(403).json({
            error: 'forbidden',
            message: 'You can only view your own giving receipts.',
          });
        }
        return res.status(200).json({ entry });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  // =========================================================================
  // OVERVIEW & SETTINGS
  // =========================================================================
  router.get('/overview', ...financeStaff, async (req: Request, res: Response) => {
    try {
      const range = resolveDateRange(req);
      const overview = await financeStore.getOverview(req.organizationId!, range.start, range.end);
      return res.status(200).json(overview);
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.get('/settings', ...financeStaff, async (req: Request, res: Response) => {
    try {
      const settings = await financeStore.getSettings(req.organizationId!);
      return res.status(200).json({ settings });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.patch(
    '/settings',
    requireUser,
    enforceOrganizationScope,
    requireActiveLicense,
    requireRoles('admin', 'super_admin', 'creator'),
    async (req: Request, res: Response) => {
      const parsed = updateSettingsSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid finance settings.',
        });
      }
      try {
        const settings = await financeStore.updateSettings(
          req.organizationId!,
          parsed.data,
          actorFromReq(req)
        );
        return res.status(200).json({ settings });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  // =========================================================================
  // FUNDS, ACCOUNTS & FX RATES
  // =========================================================================
  router.get('/funds', ...financeStaff, async (req: Request, res: Response) => {
    try {
      const includeArchived = req.query.includeArchived !== 'false';
      const funds = await financeStore.listFunds(req.organizationId!, includeArchived);
      return res.status(200).json({ funds });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/funds', ...financeStaff, async (req: Request, res: Response) => {
    const parsed = upsertFundSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid fund details.',
      });
    }
    try {
      const fund = await financeStore.upsertFund(req.organizationId!, parsed.data, actorFromReq(req));
      return res.status(200).json({ fund });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.get('/accounts', ...financeStaff, async (req: Request, res: Response) => {
    try {
      const accounts = await financeStore.listAccounts(req.organizationId!);
      return res.status(200).json({ accounts });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/accounts', ...financeStaff, async (req: Request, res: Response) => {
    const parsed = createAccountSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid account details.',
      });
    }
    try {
      const account = await financeStore.createAccount(
        req.organizationId!,
        parsed.data,
        actorFromReq(req)
      );
      return res.status(201).json({ account });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.get('/fx-rates', ...financeStaff, async (req: Request, res: Response) => {
    try {
      const rates = await financeStore.listFxRates(req.organizationId!);
      return res.status(200).json({ rates });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/fx-rates', ...financeStaff, async (req: Request, res: Response) => {
    const parsed = upsertFxRateSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid exchange rate.',
      });
    }
    try {
      const rate = await financeStore.upsertFxRate(
        req.organizationId!,
        parsed.data,
        actorFromReq(req)
      );
      return res.status(200).json({ rate });
    } catch (err) {
      return handleError(res, err);
    }
  });

  // =========================================================================
  // INCOME LEDGER (MANUAL + PAYSTACK)
  // =========================================================================
  router.get('/income', ...financeStaff, async (req: Request, res: Response) => {
    try {
      const entries = await financeStore.listIncome(req.organizationId!, {
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        fund: typeof req.query.fund === 'string' ? req.query.fund : undefined,
        method: typeof req.query.method === 'string' ? req.query.method : undefined,
        source: typeof req.query.source === 'string' ? req.query.source : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        currency: typeof req.query.currency === 'string' ? req.query.currency : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      return res.status(200).json({ entries });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/income', ...financeStaff, async (req: Request, res: Response) => {
    const parsed = recordIncomeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid income entry.',
      });
    }
    try {
      const entry = await financeStore.recordIncome(
        req.organizationId!,
        parsed.data,
        actorFromReq(req)
      );
      return res.status(201).json({ entry });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/income/:id/void', ...financeStaff, async (req: Request, res: Response) => {
    const parsed = voidReasonSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Void reason is required.',
      });
    }
    try {
      const entry = await financeStore.voidIncome(
        req.organizationId!,
        String(req.params.id || ''),
        parsed.data.reason,
        actorFromReq(req)
      );
      return res.status(200).json({ entry });
    } catch (err) {
      return handleError(res, err);
    }
  });

  // =========================================================================
  // EXPENSE VOUCHERS & DUAL-CONTROL APPROVALS
  // =========================================================================
  router.get('/expenses', ...financeStaff, async (req: Request, res: Response) => {
    try {
      const vouchers = await financeStore.listExpenses(req.organizationId!, {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      return res.status(200).json({ vouchers });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/expenses', ...financeStaff, async (req: Request, res: Response) => {
    const parsed = createExpenseSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid expense voucher.',
      });
    }
    try {
      const voucher = await financeStore.createExpenseVoucher(
        req.organizationId!,
        parsed.data,
        actorFromReq(req)
      );
      return res.status(201).json({ voucher });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/expenses/:id/submit', ...financeStaff, async (req: Request, res: Response) => {
    try {
      const voucher = await financeStore.submitVoucher(
        req.organizationId!,
        String(req.params.id || ''),
        actorFromReq(req)
      );
      return res.status(200).json({ voucher });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/expenses/:id/approve', ...approvers, async (req: Request, res: Response) => {
    try {
      const voucher = await financeStore.approveVoucher(
        req.organizationId!,
        String(req.params.id || ''),
        actorFromReq(req)
      );
      return res.status(200).json({ voucher });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/expenses/:id/reject', ...approvers, async (req: Request, res: Response) => {
    const parsed = voidReasonSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Rejection reason is required.',
      });
    }
    try {
      const voucher = await financeStore.rejectVoucher(
        req.organizationId!,
        String(req.params.id || ''),
        parsed.data.reason,
        actorFromReq(req)
      );
      return res.status(200).json({ voucher });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/expenses/:id/pay', ...financeStaff, async (req: Request, res: Response) => {
    const parsed = payVoucherSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid disbursement payload.',
      });
    }
    try {
      const voucher = await financeStore.payVoucher(
        req.organizationId!,
        String(req.params.id || ''),
        parsed.data,
        actorFromReq(req)
      );
      return res.status(200).json({ voucher });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/expenses/:id/void', ...financeStaff, async (req: Request, res: Response) => {
    const parsed = voidReasonSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Void reason is required.',
      });
    }
    try {
      const voucher = await financeStore.voidVoucher(
        req.organizationId!,
        String(req.params.id || ''),
        parsed.data.reason,
        actorFromReq(req)
      );
      return res.status(200).json({ voucher });
    } catch (err) {
      return handleError(res, err);
    }
  });

  // =========================================================================
  // PLEDGES, HARVESTS & BUDGETS
  // =========================================================================
  router.get('/pledges', ...financeStaff, async (req: Request, res: Response) => {
    try {
      const pledges = await financeStore.listPledges(req.organizationId!);
      return res.status(200).json({ pledges });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/pledges', ...financeStaff, async (req: Request, res: Response) => {
    const parsed = createPledgeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid pledge details.',
      });
    }
    try {
      const pledge = await financeStore.createPledge(
        req.organizationId!,
        parsed.data,
        actorFromReq(req)
      );
      return res.status(201).json({ pledge });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/pledges/:id/payments', ...financeStaff, async (req: Request, res: Response) => {
    const parsed = pledgePaymentSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid pledge payment.',
      });
    }
    try {
      const result = await financeStore.recordPledgeFulfillment(
        req.organizationId!,
        String(req.params.id || ''),
        parsed.data,
        actorFromReq(req)
      );
      return res.status(201).json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.get('/budgets', ...financeStaff, async (req: Request, res: Response) => {
    try {
      const yearParam = Number(req.query.fiscalYear) || new Date().getUTCFullYear();
      const budgets = await financeStore.listBudgets(req.organizationId!, yearParam);
      return res.status(200).json({ budgets, fiscalYear: yearParam });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/budgets', ...financeStaff, async (req: Request, res: Response) => {
    const parsed = upsertBudgetSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid budget payload.',
      });
    }
    try {
      const budget = await financeStore.upsertBudget(
        req.organizationId!,
        parsed.data,
        actorFromReq(req)
      );
      return res.status(200).json({ budget });
    } catch (err) {
      return handleError(res, err);
    }
  });

  // =========================================================================
  // REPORTS & ADMIN MEMBER STATEMENTS
  // =========================================================================
  router.get('/reports', ...financeStaff, async (req: Request, res: Response) => {
    const rawType = String(req.query.type || 'income_expenditure');
    const parsedType = reportTypeEnum.safeParse(rawType);
    if (!parsedType.success) {
      return res.status(400).json({
        error: 'invalid_report_type',
        message: 'Unsupported financial report type.',
      });
    }
    try {
      const range = resolveDateRange(req);
      const fiscalYear = Number(req.query.fiscalYear) || undefined;
      const report = await financeStore.buildReport(
        req.organizationId!,
        parsedType.data as FinanceReportType,
        range.start,
        range.end,
        fiscalYear
      );
      return res.status(200).json(report);
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.get(
    '/members/:memberId/statement',
    ...financeStaff,
    async (req: Request, res: Response) => {
      try {
        const range = resolveDateRange(req);
        const fallbackName =
          typeof req.query.memberName === 'string' ? req.query.memberName.trim() : undefined;
        const statement = await financeStore.getMemberStatement(
          req.organizationId!,
          String(req.params.memberId || '').trim(),
          range.start,
          range.end,
          fallbackName
        );
        return res.status(200).json(statement);
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  // =========================================================================
  // BANK & MOMO RECONCILIATION
  // =========================================================================
  router.get('/reconciliations', ...financeStaff, async (req: Request, res: Response) => {
    try {
      const reconciliations = await financeStore.listReconciliations(req.organizationId!);
      return res.status(200).json({ reconciliations });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/reconciliations', ...financeStaff, async (req: Request, res: Response) => {
    const parsed = createReconSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.error.issues[0]?.message || 'Invalid reconciliation session.',
      });
    }
    try {
      const reconciliation = await financeStore.createReconciliation(
        req.organizationId!,
        parsed.data,
        actorFromReq(req)
      );
      return res.status(201).json({ reconciliation });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post(
    '/reconciliations/:id/lines',
    ...financeStaff,
    async (req: Request, res: Response) => {
      const schema = z.object({ lines: z.array(reconLineInputSchema).min(1).max(2000) });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid statement lines.',
        });
      }
      try {
        const lines = await financeStore.addReconciliationLines(
          req.organizationId!,
          String(req.params.id || ''),
          parsed.data.lines
        );
        const all = await financeStore.listReconciliations(req.organizationId!);
        const reconciliation = all.find((r) => r.id === String(req.params.id || ''));
        return res.status(201).json({ lines, reconciliation });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.post(
    '/reconciliations/:id/suggest',
    ...financeStaff,
    async (req: Request, res: Response) => {
      try {
        const suggestions = await financeStore.autoSuggestMatches(
          req.organizationId!,
          String(req.params.id || '')
        );
        return res.status(200).json({ suggestions });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.patch(
    '/reconciliations/:id/lines/:lineId',
    ...financeStaff,
    async (req: Request, res: Response) => {
      const parsed = matchLineSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid match update.',
        });
      }
      try {
        const reconciliation = await financeStore.updateReconLineMatch(
          req.organizationId!,
          String(req.params.id || ''),
          String(req.params.lineId || ''),
          parsed.data,
          actorFromReq(req)
        );
        return res.status(200).json({ reconciliation });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  router.post(
    '/reconciliations/:id/finalize',
    ...financeStaff,
    async (req: Request, res: Response) => {
      try {
        const reconciliation = await financeStore.finalizeReconciliation(
          req.organizationId!,
          String(req.params.id || ''),
          actorFromReq(req)
        );
        return res.status(200).json({ reconciliation });
      } catch (err) {
        return handleError(res, err);
      }
    }
  );

  // Utility endpoint to fetch members safely for finance donor/pledge pickers
  router.get('/members', ...financeStaff, async (req: Request, res: Response) => {
    try {
      const members = await platformStore.getMembers(req.organizationId!);
      return res.status(200).json({
        members: members.map((m) => ({
          id: m.id,
          name: `${m.firstName || ''} ${m.lastName || ''}`.trim() || m.email || 'Member',
          email: m.email || null,
          phone: m.phone || null,
        })),
      });
    } catch (err) {
      return handleError(res, err);
    }
  });

  // Expose safe currency formatter fallback check
  router.get('/meta', ...financeStaff, async (req: Request, res: Response) => {
    try {
      const settings = await financeStore.getSettings(req.organizationId!);
      return res.status(200).json({
        baseCurrency: normalizeCurrencyCode(settings.baseCurrency),
        supportedCurrencies: SUPPORTED_FINANCE_CURRENCIES,
      });
    } catch (err) {
      return handleError(res, err);
    }
  });

  return router;
}
