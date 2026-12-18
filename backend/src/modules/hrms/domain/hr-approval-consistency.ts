import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { D, roundMoney, toMoneyString } from './payroll-calculator';

export type HrApprovalEntityType =
  | 'HRMS_EXPENSE_CLAIM'
  | 'HRMS_LOAN_ADVANCE'
  | 'HRMS_BENEFIT_ENROLLMENT'
  | 'HRMS_PERFORMANCE_RECOMMENDATION'
  | 'HRMS_JOB_REQUISITION'
  | 'HRMS_CANDIDATE_OFFER'
  | 'HRMS_OFFBOARDING'
  | 'HRMS_PROBATION_REVIEW';

export type HrReconcileOutcome = 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface LinkedSubmissionResult<
  TReq = { id: string; status: string; workspaceId?: string | null },
> {
  mode: 'WORKFLOW_LINKED' | 'NO_WORKFLOW';
  request: TReq | null;
}

/**
 * Only explicit workspace approval disablement (`APPROVALS_DISABLED`) represents
 * documented no-workflow mode when `approvalEngine.submit` throws.
 * Any infrastructure, database, timeout, authorization, or adapter failure MUST
 * propagate and roll back the enclosing transaction (PHX-026 SUB-02..05, SUB-09).
 */
export function isDocumentedNoWorkflowError(err: unknown): boolean {
  if (!(err instanceof BadRequestException)) return false;
  const response = err.getResponse();
  if (typeof response === 'object' && response !== null) {
    const code = (response as Record<string, unknown>).code;
    return code === 'APPROVALS_DISABLED';
  }
  return false;
}

/**
 * Invokes `approvalEngine.submit` inside the caller's Prisma transaction (`tx`).
 * - Returns `{ mode: 'WORKFLOW_LINKED', request }` when a workflow matches.
 * - Returns `{ mode: 'NO_WORKFLOW', request: null }` ONLY when approvals are disabled
 *   in workspace settings or no workflow rule matches.
 * - Rethrows every technical/adapter/DB/auth error so the transaction rolls back atomically.
 */
export async function submitLinkedApprovalInTx<
  TReq extends { id: string; status: string; workspaceId?: string | null },
>(
  engine:
    | {
        submit: (
          actorId: string,
          input: Record<string, unknown>,
          outer?: Prisma.TransactionClient,
        ) => Promise<TReq | null>;
      }
    | null
    | undefined,
  actorId: string,
  input: Record<string, unknown>,
  tx: Prisma.TransactionClient,
): Promise<LinkedSubmissionResult<TReq>> {
  if (!engine) {
    return { mode: 'NO_WORKFLOW', request: null };
  }
  try {
    const req = await engine.submit(actorId, input, tx);
    if (!req) {
      return { mode: 'NO_WORKFLOW', request: null };
    }
    return { mode: 'WORKFLOW_LINKED', request: req };
  } catch (err) {
    if (isDocumentedNoWorkflowError(err)) {
      return { mode: 'NO_WORKFLOW', request: null };
    }
    throw err;
  }
}

/**
 * Verifies that a linked ApprovalRequest belongs to the exact workspace and HR domain record,
 * and (when invoked from an approval callback) that its authoritative DB status genuinely
 * matches the claimed terminal outcome (PHX-026 SEC-02, SEC-03, SEC-10, SUB-10, CT-11).
 */
export function assertAuthoritativeLinkedApproval(
  request: {
    id: string;
    workspaceId: string;
    entityType: string;
    entityId: string | null;
    status: string;
  } | null,
  expected: {
    workspaceId: string;
    entityType: HrApprovalEntityType;
    entityId: string;
    expectedRequestId?: string | null;
    requiredTerminalOutcome?: HrReconcileOutcome;
  },
): void {
  if (!request) {
    throw new ConflictException({
      code: 'APPROVAL_REQUEST_MISSING',
      message: 'Authoritative linked approval request was not found in this workspace.',
    });
  }
  if (
    request.workspaceId !== expected.workspaceId ||
    request.entityType !== expected.entityType ||
    request.entityId !== expected.entityId
  ) {
    throw new ForbiddenException({
      code: 'APPROVAL_LINKAGE_MISMATCH',
      message: 'Linked approval request does not belong to this workspace or HR record.',
    });
  }
  if (expected.expectedRequestId && request.id !== expected.expectedRequestId) {
    throw new ConflictException({
      code: 'STALE_APPROVAL_CYCLE',
      message: 'Approval callback references a superseded or obsolete approval cycle.',
    });
  }
  if (expected.requiredTerminalOutcome) {
    const allowedStatuses: Record<HrReconcileOutcome, string[]> = {
      APPROVED: ['APPROVED'],
      REJECTED: ['REJECTED', 'CHANGES_REQUESTED'],
      CANCELLED: ['WITHDRAWN', 'CANCELLED'],
    };
    if (!allowedStatuses[expected.requiredTerminalOutcome].includes(request.status)) {
      throw new ConflictException({
        code: 'APPROVAL_STATUS_MISMATCH',
        message: `Authoritative approval request status (${request.status}) does not authorize ${expected.requiredTerminalOutcome}.`,
      });
    }
  }
}

export function deterministicHrEventId(
  eventType: string,
  workspaceId: string,
  entityId: string,
  cycleOrOutcomeKey: string,
): string {
  const hash = crypto
    .createHash('sha256')
    .update(`phx026:${eventType}:${workspaceId}:${entityId}:${cycleOrOutcomeKey}`)
    .digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString('hex').slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function deterministicSubmissionCode(
  prefix: string,
  workspaceId: string,
  employeeId: string,
  idempotencyKey: string,
): string {
  const digest = crypto
    .createHash('sha256')
    .update(`phx026_sub:${prefix}:${workspaceId}:${employeeId}:${idempotencyKey.trim()}`)
    .digest('hex')
    .slice(0, 12)
    .toUpperCase();
  return `${prefix}-IDEM-${digest}`;
}

export function computeExpenseReviewPayloadHash(input: {
  workspaceId: string;
  claimId: string;
  employeeId: string;
  categoryId: string;
  amount: Prisma.Decimal | number | string;
  currency: string;
  payoutMode: string;
}): string {
  const canonical = JSON.stringify({
    workspaceId: input.workspaceId,
    claimId: input.claimId,
    employeeId: input.employeeId,
    categoryId: input.categoryId,
    amount: toMoneyString(roundMoney(D(input.amount), 'TWO_DECIMALS')),
    currency: (input.currency || 'INR').toUpperCase(),
    payoutMode: input.payoutMode || 'PAYROLL',
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function assertExpenseReviewPayloadMatches(
  claim: {
    id: string;
    workspaceId: string;
    employeeId: string;
    categoryId: string;
    amount: Prisma.Decimal | number | string;
    currency: string;
    payoutMode: string;
  },
  expected?: {
    expectedAmount?: number | string | null;
    expectedReviewHash?: string | null;
  },
): void {
  if (!expected) return;
  if (expected.expectedAmount !== undefined && expected.expectedAmount !== null) {
    const actualDec = roundMoney(D(claim.amount), 'TWO_DECIMALS');
    const expDec = roundMoney(D(expected.expectedAmount), 'TWO_DECIMALS');
    if (!actualDec.equals(expDec)) {
      throw new ConflictException({
        code: 'REVIEWED_PAYLOAD_MISMATCH',
        message: `Expense amount changed after review (expected ${toMoneyString(expDec)}, current ${toMoneyString(actualDec)}). Reload before deciding.`,
      });
    }
  }
  if (expected.expectedReviewHash) {
    const currentHash = computeExpenseReviewPayloadHash({
      workspaceId: claim.workspaceId,
      claimId: claim.id,
      employeeId: claim.employeeId,
      categoryId: claim.categoryId,
      amount: claim.amount,
      currency: claim.currency,
      payoutMode: claim.payoutMode,
    });
    if (expected.expectedReviewHash.trim() !== currentHash) {
      throw new ConflictException({
        code: 'REVIEWED_PAYLOAD_MISMATCH',
        message:
          'Expense claim payload changed after review. Reload and re-verify before deciding.',
      });
    }
  }
}

export function computeLoanReviewPayloadHash(input: {
  workspaceId: string;
  loanId: string;
  employeeId: string;
  loanType: string;
  principalAmount: Prisma.Decimal | number | string;
  interestRateAnnualPct: Prisma.Decimal | number | string;
  interestMethod: string;
  installmentCount: number;
  repaymentStartPeriod: string;
}): string {
  const canonical = JSON.stringify({
    workspaceId: input.workspaceId,
    loanId: input.loanId,
    employeeId: input.employeeId,
    loanType: input.loanType,
    principalAmount: toMoneyString(roundMoney(D(input.principalAmount), 'TWO_DECIMALS')),
    interestRateAnnualPct: D(input.interestRateAnnualPct).toFixed(2),
    interestMethod: input.interestMethod,
    installmentCount: Number(input.installmentCount),
    repaymentStartPeriod: input.repaymentStartPeriod,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function computeRecommendationReviewPayloadHash(input: {
  workspaceId: string;
  reviewId: string;
  employeeId: string;
  recommendationType: string;
  proposedDesignationId?: string | null;
  proposedDepartmentId?: string | null;
  proposedIncrementPct?: number | string | null;
  effectiveDate?: string | null;
  cycleVersion?: number | null;
}): string {
  const canonical = JSON.stringify({
    workspaceId: input.workspaceId,
    reviewId: input.reviewId,
    employeeId: input.employeeId,
    recommendationType: input.recommendationType,
    proposedDesignationId: input.proposedDesignationId || null,
    proposedDepartmentId: input.proposedDepartmentId || null,
    proposedIncrementPct:
      input.proposedIncrementPct !== null && input.proposedIncrementPct !== undefined
        ? D(input.proposedIncrementPct).toFixed(2)
        : null,
    effectiveDate: input.effectiveDate || null,
    cycleVersion: Number(input.cycleVersion || 1),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}
