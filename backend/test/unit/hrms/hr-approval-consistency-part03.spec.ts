import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import {
  assertAuthoritativeLinkedApproval,
  assertExpenseReviewPayloadMatches,
  computeExpenseReviewPayloadHash,
  computeLoanReviewPayloadHash,
  computeRecommendationReviewPayloadHash,
  deterministicHrEventId,
  deterministicSubmissionCode,
  isDocumentedNoWorkflowError,
  submitLinkedApprovalInTx,
} from '../../../src/modules/hrms/domain/hr-approval-consistency';

describe('PHX-026 — HR Approval Consistency Domain Helpers (Unit)', () => {
  it('SUB-08 & SUB-09: distinguishes documented NO_WORKFLOW (APPROVALS_DISABLED or null) from adapter failures', async () => {
    const tx: any = {};

    const noEngine = await submitLinkedApprovalInTx(null, 'u-1', {}, tx);
    expect(noEngine).toEqual({ mode: 'NO_WORKFLOW', request: null });

    const disabledEngine = {
      submit: jest.fn().mockRejectedValue(new BadRequestException({ code: 'APPROVALS_DISABLED', message: 'Off' })),
    };
    expect(isDocumentedNoWorkflowError(new BadRequestException({ code: 'APPROVALS_DISABLED' }))).toBe(true);
    const disabledRes = await submitLinkedApprovalInTx(disabledEngine, 'u-1', {}, tx);
    expect(disabledRes).toEqual({ mode: 'NO_WORKFLOW', request: null });

    const noMatchingRuleEngine = { submit: jest.fn().mockResolvedValue(null) };
    const noMatchRes = await submitLinkedApprovalInTx(noMatchingRuleEngine, 'u-1', {}, tx);
    expect(noMatchRes).toEqual({ mode: 'NO_WORKFLOW', request: null });

    const outageEngine = { submit: jest.fn().mockRejectedValue(new Error('DB_CONNECTION_LOST')) };
    await expect(submitLinkedApprovalInTx(outageEngine, 'u-1', {}, tx)).rejects.toThrow('DB_CONNECTION_LOST');

    const deniedEngine = {
      submit: jest.fn().mockRejectedValue(new ForbiddenException({ code: 'PERMISSION_DENIED' })),
    };
    await expect(submitLinkedApprovalInTx(deniedEngine, 'u-1', {}, tx)).rejects.toThrow(ForbiddenException);
  });

  it('SEC-02, SEC-03, SEC-10 & SUB-10: enforces workspace, entity, cycle, and status authority on linked approval', () => {
    const validReq = {
      id: 'req-2',
      workspaceId: 'ws-a',
      entityType: 'HRMS_EXPENSE_CLAIM',
      entityId: 'exp-1',
      status: 'APPROVED',
    };

    expect(() =>
      assertAuthoritativeLinkedApproval(validReq, {
        workspaceId: 'ws-a',
        entityType: 'HRMS_EXPENSE_CLAIM',
        entityId: 'exp-1',
        expectedRequestId: 'req-2',
        requiredTerminalOutcome: 'APPROVED',
      }),
    ).not.toThrow();

    expect(() =>
      assertAuthoritativeLinkedApproval(null, {
        workspaceId: 'ws-a',
        entityType: 'HRMS_EXPENSE_CLAIM',
        entityId: 'exp-1',
      }),
    ).toThrow(ConflictException);

    // Cross-workspace or wrong entity
    expect(() =>
      assertAuthoritativeLinkedApproval(
        { ...validReq, workspaceId: 'ws-b' },
        { workspaceId: 'ws-a', entityType: 'HRMS_EXPENSE_CLAIM', entityId: 'exp-1' },
      ),
    ).toThrow(ForbiddenException);

    // Wrong object binding
    expect(() =>
      assertAuthoritativeLinkedApproval(
        { ...validReq, entityId: 'exp-99' },
        { workspaceId: 'ws-a', entityType: 'HRMS_EXPENSE_CLAIM', entityId: 'exp-1' },
      ),
    ).toThrow(ForbiddenException);

    // Stale approval cycle callback
    expect(() =>
      assertAuthoritativeLinkedApproval(
        { ...validReq, id: 'req-1' },
        {
          workspaceId: 'ws-a',
          entityType: 'HRMS_EXPENSE_CLAIM',
          entityId: 'exp-1',
          expectedRequestId: 'req-2',
        },
      ),
    ).toThrow(ConflictException);

    // Forged outcome mismatch (request still PENDING)
    expect(() =>
      assertAuthoritativeLinkedApproval(
        { ...validReq, status: 'PENDING' },
        {
          workspaceId: 'ws-a',
          entityType: 'HRMS_EXPENSE_CLAIM',
          entityId: 'exp-1',
          expectedRequestId: 'req-2',
          requiredTerminalOutcome: 'APPROVED',
        },
      ),
    ).toThrow(ConflictException);
  });

  it('EXP-06: validates exact reviewed financial payload hashes across Decimal normalization', () => {
    const hash = computeExpenseReviewPayloadHash({
      workspaceId: 'ws-a',
      claimId: 'exp-1',
      employeeId: 'emp-1',
      categoryId: 'cat-1',
      amount: 10000.25,
      currency: 'INR',
      payoutMode: 'PAYROLL',
    });

    expect(() =>
      assertExpenseReviewPayloadMatches(
        {
          id: 'exp-1',
          workspaceId: 'ws-a',
          employeeId: 'emp-1',
          categoryId: 'cat-1',
          amount: '10000.25',
          currency: 'INR',
          payoutMode: 'PAYROLL',
        },
        { expectedAmount: 10000.25, expectedReviewHash: hash },
      ),
    ).not.toThrow();

    expect(() =>
      assertExpenseReviewPayloadMatches(
        {
          id: 'exp-1',
          workspaceId: 'ws-a',
          employeeId: 'emp-1',
          categoryId: 'cat-1',
          amount: '10001.00',
          currency: 'INR',
          payoutMode: 'PAYROLL',
        },
        { expectedAmount: 10000.25, expectedReviewHash: hash },
      ),
    ).toThrow(ConflictException);
  });

  it('generates deterministic UUIDv5-shaped outbox IDs, loan/recommendation payload hashes, and submission codes', () => {
    const id1 = deterministicHrEventId('hrms.expense.decided', 'ws-a', 'exp-1', 'req-1:APPROVED');
    const id2 = deterministicHrEventId('hrms.expense.decided', 'ws-a', 'exp-1', 'req-1:APPROVED');
    const id3 = deterministicHrEventId('hrms.expense.decided', 'ws-a', 'exp-1', 'req-2:APPROVED');
    expect(id1).toBe(id2);
    expect(id1).not.toBe(id3);
    expect(id1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    expect(deterministicSubmissionCode('EXP', 'ws-a', 'emp-1', 'k1')).toBe(
      deterministicSubmissionCode('EXP', 'ws-a', 'emp-1', 'k1'),
    );

    const loanH1 = computeLoanReviewPayloadHash({
      workspaceId: 'ws-a',
      loanId: 'ln-1',
      employeeId: 'emp-1',
      loanType: 'EMPLOYEE_LOAN',
      principalAmount: '50000.00',
      interestRateAnnualPct: 0,
      interestMethod: 'ZERO',
      installmentCount: 5,
      repaymentStartPeriod: '2026-12',
    });
    const loanH2 = computeLoanReviewPayloadHash({
      workspaceId: 'ws-a',
      loanId: 'ln-1',
      employeeId: 'emp-1',
      loanType: 'EMPLOYEE_LOAN',
      principalAmount: 50000,
      interestRateAnnualPct: '0.00',
      interestMethod: 'ZERO',
      installmentCount: 5,
      repaymentStartPeriod: '2026-12',
    });
    expect(loanH1).toBe(loanH2);

    const recH1 = computeRecommendationReviewPayloadHash({
      workspaceId: 'ws-a',
      reviewId: 'rev-1',
      employeeId: 'emp-1',
      recommendationType: 'ROLE_CHANGE',
      proposedDesignationId: 'des-1',
      cycleVersion: 1,
    });
    const recH2 = computeRecommendationReviewPayloadHash({
      workspaceId: 'ws-a',
      reviewId: 'rev-1',
      employeeId: 'emp-1',
      recommendationType: 'ROLE_CHANGE',
      proposedDesignationId: 'des-1',
      cycleVersion: 2,
    });
    expect(recH1).not.toBe(recH2);
  });
});
