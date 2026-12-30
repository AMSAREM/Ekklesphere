import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../server.ts';
import { signToken } from '../lib/auth.ts';
import { financeStore } from '../src/server/financeStore.ts';
import { platformStore } from '../src/server/platformStore.ts';
import {
  computeBudgetVariance,
  convertToBaseMinor,
  safeCsvCell,
  toMinorUnits,
} from '../src/shared/finance.ts';

describe('Ekklesphere Church Finance & Stewardship Module', () => {
  const orgA = '22222222-2222-4222-8222-222222222222';
  const orgB = '33333333-3333-4333-8333-333333333333';

  const adminToken = signToken({
    id: 'usr-fin-admin',
    email: 'admin@cityofdavid.test',
    name: 'Admin User',
    role: 'admin',
    organization_id: orgA,
    tenant_id: orgA,
  });

  const financeOfficerToken = signToken({
    id: 'usr-fin-officer',
    email: 'treasurer@cityofdavid.test',
    name: 'Treasurer Grace',
    role: 'finance',
    organization_id: orgA,
    tenant_id: orgA,
  });

  const pastorToken = signToken({
    id: 'usr-fin-pastor',
    email: 'pastor@cityofdavid.test',
    name: 'Pastor Prince',
    role: 'pastor',
    organization_id: orgA,
    tenant_id: orgA,
  });

  const memberAliceToken = signToken({
    id: 'usr-fin-alice',
    email: 'alice@cityofdavid.test',
    name: 'Alice Mensah',
    role: 'member',
    organization_id: orgA,
    tenant_id: orgA,
  });

  const memberBobToken = signToken({
    id: 'usr-fin-bob',
    email: 'bob@cityofdavid.test',
    name: 'Bob Owusu',
    role: 'member',
    organization_id: orgA,
    tenant_id: orgA,
  });

  const usherToken = signToken({
    id: 'usr-fin-usher',
    email: 'usher@cityofdavid.test',
    name: 'Usher Sam',
    role: 'usher',
    organization_id: orgA,
    tenant_id: orgA,
  });

  const orgBAdminToken = signToken({
    id: 'usr-orgb-admin',
    email: 'admin@otherchurch.test',
    name: 'Org B Admin',
    role: 'admin',
    organization_id: orgB,
    tenant_id: orgB,
  });

  beforeAll(async () => {
    await platformStore.createOrganization({
      id: orgA,
      name: 'City of David Finance Test',
      slug: 'city-of-david-finance-test',
      autoIssueTrial: true,
    });
    await platformStore.createOrganization({
      id: orgB,
      name: 'Other Church Finance Test',
      slug: 'other-church-finance-test',
      autoIssueTrial: true,
    });
  });

  beforeEach(() => {
    financeStore.resetForTests();
  });

  it('computes minor-unit FX math, budget variances, and neutralizes CSV formula injection', () => {
    expect(toMinorUnits('125.45')).toBe(12545);
    expect(convertToBaseMinor(10000, 15.5)).toBe(155000); // USD 100 @ 15.50 = GHS 1550.00

    expect(computeBudgetVariance(100000, 50000).varianceState).toBe('under_budget');
    expect(computeBudgetVariance(100000, 80000).varianceState).toBe('near_limit');
    expect(computeBudgetVariance(100000, 105000).varianceState).toBe('over_budget');

    expect(safeCsvCell('=CMD|calc')).toBe("'=CMD|calc");
    expect(safeCsvCell('+123')).toBe("'+123");
    expect(safeCsvCell('-50')).toBe("'-50");
    expect(safeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(safeCsvCell('Sunday Offering, Morning')).toBe('"Sunday Offering, Morning"');
  });

  it('enforces RBAC on church finance endpoints and isolates member self-service receipts', async () => {
    // Members and ushers cannot access church-wide finance routes
    for (const tok of [memberAliceToken, usherToken]) {
      const ov = await request(app)
        .get('/api/finance/overview')
        .set('Authorization', `Bearer ${tok}`);
      expect(ov.status).toBe(403);

      const inc = await request(app)
        .get('/api/finance/income')
        .set('Authorization', `Bearer ${tok}`);
      expect(inc.status).toBe(403);

      const exp = await request(app)
        .get('/api/finance/expenses')
        .set('Authorization', `Bearer ${tok}`);
      expect(exp.status).toBe(403);
    }

    // Finance officer records a gift for Alice
    const rec = await request(app)
      .post('/api/finance/income')
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({
        personId: 'usr-fin-alice',
        personName: 'Alice Mensah',
        fundName: 'General Tithe',
        amountMinor: 25000,
        currency: 'GHS',
        method: 'momo',
        reference: 'MOMO-ALICE-001',
      });
    expect(rec.status).toBe(201);
    const aliceEntryId = rec.body.entry.id;

    // Alice can see her own history, statement, and receipt
    const myHist = await request(app)
      .get('/api/finance/me/giving-history')
      .set('Authorization', `Bearer ${memberAliceToken}`);
    expect(myHist.status).toBe(200);
    expect(myHist.body.entries.some((e: { id: string }) => e.id === aliceEntryId)).toBe(true);

    const myStmt = await request(app)
      .get('/api/finance/me/statement')
      .set('Authorization', `Bearer ${memberAliceToken}`);
    expect(myStmt.status).toBe(200);
    expect(myStmt.body.totalBaseMinor).toBeGreaterThanOrEqual(25000);

    const aliceReceipt = await request(app)
      .get(`/api/finance/me/receipts/${aliceEntryId}`)
      .set('Authorization', `Bearer ${memberAliceToken}`);
    expect(aliceReceipt.status).toBe(200);

    // Bob is strictly forbidden from reading Alice's receipt
    const bobPeek = await request(app)
      .get(`/api/finance/me/receipts/${aliceEntryId}`)
      .set('Authorization', `Bearer ${memberBobToken}`);
    expect(bobPeek.status).toBe(403);

    // Org B Admin cannot see Org A's income entries
    const orgBIncome = await request(app)
      .get('/api/finance/income')
      .set('Authorization', `Bearer ${orgBAdminToken}`);
    expect(orgBIncome.status).toBe(200);
    expect(orgBIncome.body.entries.some((e: { id: string }) => e.id === aliceEntryId)).toBe(false);
  });

  it('records multi-currency income with sequential receipts and voids safely without hard delete', async () => {
    const first = await request(app)
      .post('/api/finance/income')
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({
        personName: 'Visitor Gift',
        fundName: 'Building Fund',
        amountMinor: 10000,
        currency: 'USD',
        fxRateToBase: 15.2,
        method: 'bank',
        reference: 'WIRE-USD-100',
      });
    expect(first.status).toBe(201);
    expect(first.body.entry.receiptNumber).toMatch(/^RCP-\d{4}-\d{4}$/);
    expect(first.body.entry.baseAmountMinor).toBe(152000);

    const second = await request(app)
      .post('/api/finance/income')
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({
        personName: 'Sunday Offering',
        fundName: 'Sunday Offering',
        amountMinor: 50000,
        currency: 'GHS',
        method: 'cash',
      });
    expect(second.status).toBe(201);
    expect(second.body.entry.receiptNumber).not.toBe(first.body.entry.receiptNumber);

    // Void requires a reason
    const badVoid = await request(app)
      .post(`/api/finance/income/${first.body.entry.id}/void`)
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({ reason: '' });
    expect(badVoid.status).toBe(400);

    const voided = await request(app)
      .post(`/api/finance/income/${first.body.entry.id}/void`)
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({ reason: 'Duplicate wire posting' });
    expect(voided.status).toBe(200);
    expect(voided.body.entry.status).toBe('voided');
    expect(voided.body.entry.voidReason).toBe('Duplicate wire posting');
  });

  it('enforces expense voucher workflow, dual-control self-approval block, and auto-approve threshold', async () => {
    const draft = await request(app)
      .post('/api/finance/expenses')
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({
        payeeName: 'ECG Ghana',
        category: 'Utilities',
        fundName: 'General Tithe',
        amountMinor: 45000,
        currency: 'GHS',
        description: 'Monthly sanctuary electricity bill',
        paymentMethod: 'bank',
        submitNow: false,
      });
    expect(draft.status).toBe(201);
    expect(draft.body.voucher.status).toBe('draft');
    expect(draft.body.voucher.voucherNumber).toMatch(/^VCH-\d{4}-\d{4}$/);

    const id = draft.body.voucher.id;

    // Submit for approval
    const submitted = await request(app)
      .post(`/api/finance/expenses/${id}/submit`)
      .set('Authorization', `Bearer ${financeOfficerToken}`);
    expect(submitted.status).toBe(200);
    expect(submitted.body.voucher.status).toBe('pending_approval');

    // Requester CANNOT self-approve when dual control is active
    const selfApprove = await request(app)
      .post(`/api/finance/expenses/${id}/approve`)
      .set('Authorization', `Bearer ${financeOfficerToken}`);
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.error).toBe('self_approval_blocked');

    // Senior Pastor approves
    const approved = await request(app)
      .post(`/api/finance/expenses/${id}/approve`)
      .set('Authorization', `Bearer ${pastorToken}`);
    expect(approved.status).toBe(200);
    expect(approved.body.voucher.status).toBe('approved');

    // Finance officer marks as paid
    const paid = await request(app)
      .post(`/api/finance/expenses/${id}/pay`)
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({ paymentReference: 'BANK-TRF-9988' });
    expect(paid.status).toBe(200);
    expect(paid.body.voucher.status).toBe('paid');

    // Admin enables auto-approve below GHS 100.00 (10000 minor)
    const setRes = await request(app)
      .patch('/api/finance/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ autoApproveBelowMinor: 10000 });
    expect(setRes.status).toBe(200);

    // Finance officer cannot update settings
    const deniedSettings = await request(app)
      .patch('/api/finance/settings')
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({ autoApproveBelowMinor: 999999 });
    expect(deniedSettings.status).toBe(403);

    // Voucher below threshold auto-approves on submit
    const small = await request(app)
      .post('/api/finance/expenses')
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({
        payeeName: 'Local Stationery',
        category: 'Administration',
        amountMinor: 5000,
        currency: 'GHS',
        description: 'Printer paper pack',
        paymentMethod: 'cash',
        submitNow: true,
      });
    expect(small.status).toBe(201);
    expect(small.body.voucher.status).toBe('approved');
  });

  it('tracks pledges linked to Income Ledger and computes live budget variance', async () => {
    const pledge = await request(app)
      .post('/api/finance/pledges')
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({
        memberId: 'usr-fin-alice',
        memberName: 'Alice Mensah',
        fundName: 'Harvest',
        campaignName: 'Annual Harvest 2026',
        currency: 'GHS',
        targetAmountMinor: 100000,
        dueDate: '2026-12-31',
      });
    expect(pledge.status).toBe(201);

    const pay1 = await request(app)
      .post(`/api/finance/pledges/${pledge.body.pledge.id}/payments`)
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({ amountMinor: 40000, method: 'momo', reference: 'PLG-PAY-1' });
    expect(pay1.status).toBe(201);
    expect(pay1.body.pledge.fulfilledBaseMinor).toBe(40000);
    expect(pay1.body.pledge.status).toBe('active');
    expect(pay1.body.income.receiptNumber).toMatch(/^RCP-/);

    const pay2 = await request(app)
      .post(`/api/finance/pledges/${pledge.body.pledge.id}/payments`)
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({ amountMinor: 60000, method: 'bank', reference: 'PLG-PAY-2' });
    expect(pay2.status).toBe(201);
    expect(pay2.body.pledge.status).toBe('fulfilled');
    expect(pay2.body.pledge.outstandingBaseMinor).toBe(0);

    // Budget variance check
    const fy = new Date().getUTCFullYear();
    const bdg = await request(app)
      .post('/api/finance/budgets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fiscalYear: fy,
        periodType: 'annual',
        periodNumber: 0,
        category: 'Utilities',
        allocatedAmountMinor: 50000,
      });
    expect(bdg.status).toBe(200);
    expect(bdg.body.budget.varianceState).toBe('under_budget');
  });

  it('reconciles bank/MoMo statement lines with auto-suggestions and finalizes at zero difference', async () => {
    const acc = await request(app)
      .post('/api/finance/accounts')
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({
        name: 'MTN MoMo Merchant',
        accountType: 'momo',
        currency: 'GHS',
        openingBalanceMinor: 10000,
      });
    expect(acc.status).toBe(201);

    const today = new Date().toISOString().slice(0, 10);
    const inc = await request(app)
      .post('/api/finance/income')
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({
        personName: 'Tithe Donor',
        fundName: 'General Tithe',
        amountMinor: 30000,
        currency: 'GHS',
        method: 'momo',
        reference: 'MOMO-REC-777',
        accountId: acc.body.account.id,
        paidAt: today,
      });
    expect(inc.status).toBe(201);

    const recon = await request(app)
      .post('/api/finance/reconciliations')
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({
        accountId: acc.body.account.id,
        periodStart: today,
        periodEnd: today,
        statementOpeningMinor: 10000,
        statementClosingMinor: 40000,
        lines: [
          {
            txnDate: today,
            description: 'MoMo collection',
            reference: 'MOMO-REC-777',
            amountMinor: 30000,
            direction: 'in',
          },
        ],
      });
    expect(recon.status).toBe(201);
    const reconId = recon.body.reconciliation.id;
    const lineId = recon.body.reconciliation.lines[0].id;

    // Auto-suggest should find the exact donation match
    const suggest = await request(app)
      .post(`/api/finance/reconciliations/${reconId}/suggest`)
      .set('Authorization', `Bearer ${financeOfficerToken}`);
    expect(suggest.status).toBe(200);
    expect(suggest.body.suggestions.length).toBeGreaterThanOrEqual(1);
    expect(suggest.body.suggestions[0].entityId).toBe(inc.body.entry.id);

    // Match line -> difference becomes 0
    const matched = await request(app)
      .patch(`/api/finance/reconciliations/${reconId}/lines/${lineId}`)
      .set('Authorization', `Bearer ${financeOfficerToken}`)
      .send({
        matchStatus: 'matched',
        matchedEntityType: 'donation',
        matchedEntityId: inc.body.entry.id,
      });
    expect(matched.status).toBe(200);
    expect(matched.body.reconciliation.differenceMinor).toBe(0);
    expect(matched.body.reconciliation.unmatchedCount).toBe(0);

    // Finalize session
    const fin = await request(app)
      .post(`/api/finance/reconciliations/${reconId}/finalize`)
      .set('Authorization', `Bearer ${financeOfficerToken}`);
    expect(fin.status).toBe(200);
    expect(fin.body.reconciliation.status).toBe('reconciled');
  });
});
