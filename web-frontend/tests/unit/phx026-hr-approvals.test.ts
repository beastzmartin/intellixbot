import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function readWeb(relPath: string): string {
  return fs.readFileSync(path.join(WEB_ROOT, relPath), 'utf8');
}

describe('PHX-026 Web UI — Expense, Loan, Benefit & Performance Approval Consistency Contract', () => {
  it('binds expectedAmount/expectedReviewHash and exposes withdrawal/resubmit/benefit-decide APIs', () => {
    const payrollApi = readWeb('src/lib/api/hrms-payroll.api.ts');
    assert.match(payrollApi, /expectedAmount\?: number/);
    assert.match(payrollApi, /expectedReviewHash\?: string/);
    assert.match(payrollApi, /withdrawExpense:/);
    assert.match(payrollApi, /resubmitExpense:/);
    assert.match(payrollApi, /withdrawLoan:/);
    assert.match(payrollApi, /decideBenefitEnrollment:/);

    const lifecycleApi = readWeb('src/lib/api/hrms-lifecycle.api.ts');
    assert.match(lifecycleApi, /expectedCycleVersion\?: number/);
    assert.match(lifecycleApi, /expectedReviewHash\?: string/);
    assert.match(lifecycleApi, /withdrawRecommendation:/);
  });

  it('separates approval state from reimbursement/disbursement states and disables self-approval on Expenses/Loans/Benefits', () => {
    const expensesPage = readWeb('src/app/hrms/payroll/expenses/page.tsx');
    assert.match(expensesPage, /useAuth/);
    assert.match(expensesPage, /c\.employee\?\.userId === user\.id/);
    assert.match(expensesPage, /l\.employee\?\.userId === user\.id/);
    assert.match(expensesPage, /expectedReviewHash/);
    assert.match(expensesPage, /Approved · Not yet disbursed/);
    assert.match(expensesPage, /Pending benefit enrollment approvals/);
    assert.match(expensesPage, /handleDecideBenefit/);

    const subNav = readWeb('src/components/hrms/PayrollSubNav.tsx');
    assert.match(subNav, /REIMBURSEMENT_PENDING/);
    assert.match(subNav, /APPROVED_PENDING_DISBURSEMENT/);
    assert.match(subNav, /DISBURSED/);
  });

  it('exposes performance recommendation approval controls with payload binding & self-approval guard', () => {
    const perfPage = readWeb('src/app/hrms/performance/page.tsx');
    assert.match(perfPage, /useAuth/);
    assert.match(perfPage, /activeReview\.recommendationStatus === 'PENDING_APPROVAL'/);
    assert.match(perfPage, /proposedById === user\.id \|\| activeReview\.employee\?\.userId === user\.id/);
    assert.match(perfPage, /expectedCycleVersion/);
    assert.match(perfPage, /expectedReviewHash/);
  });
});
