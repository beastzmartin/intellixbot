import { ConflictException, ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import { D } from './payroll-calculator';

export interface MakerCheckerCheckInput {
  actorId: string;
  initiatorIds: Array<string | null | undefined>;
  affectedEmployeeUserIds?: Array<string | null | undefined>;
  operation: string;
}

/**
 * Enforces person-level separation of duties and affected-employee conflict-of-interest
 * for restricted payroll financial corrections (retro adjustments, retro reversals, and
 * full payroll-run reversals).
 *
 * Security invariants:
 * - Compares stable authenticated user IDs (never role IDs or client-supplied actor IDs).
 * - Never grants an implicit workspace-owner bypass (single-owner exception remains an
 *   explicit Founder product decision FD-02).
 */
export function assertPayrollMakerCheckerIndependence(input: MakerCheckerCheckInput): void {
  const actor = String(input.actorId || '').trim();
  if (!actor) {
    throw new ForbiddenException({
      code: 'PAYROLL_ACTOR_REQUIRED',
      message: 'Authenticated reviewer identity is required.',
    });
  }

  const initiators = new Set(
    input.initiatorIds
      .map((id) => (typeof id === 'string' ? id.trim() : ''))
      .filter((id) => id.length > 0),
  );
  if (initiators.has(actor)) {
    throw new ForbiddenException({
      code: 'PAYROLL_MAKER_CHECKER_VIOLATION',
      message:
        'Separation of duties requires an independent authorized reviewer distinct from the initiator or preparer.',
      operation: input.operation,
    });
  }

  const affectedUsers = new Set(
    (input.affectedEmployeeUserIds || [])
      .map((id) => (typeof id === 'string' ? id.trim() : ''))
      .filter((id) => id.length > 0),
  );
  if (affectedUsers.has(actor)) {
    throw new ForbiddenException({
      code: 'SELF_APPROVAL_DISALLOWED',
      message:
        'Conflict-of-interest policy blocks approving or reversing a payroll correction that affects your own payroll record.',
      operation: input.operation,
    });
  }
}

export interface RetroReviewPayloadLike {
  employeeId: string;
  sourcePeriodKey?: string | null;
  targetPeriodKey: string;
  deltaCategory?: string | null;
  deltaPayableDays?: unknown;
  deltaLopDays?: unknown;
  deltaOvertimeHours?: unknown;
  deltaAmount?: unknown;
  reversalOfId?: string | null;
}

/**
 * Computes a deterministic SHA-256 fingerprint of the financial payload of a retro
 * adjustment or retro reversal request so a checker's decision is bound to the exact
 * reviewed financial values.
 */
export function computeRetroReviewPayloadHash(adj: RetroReviewPayloadLike): string {
  const canonical = JSON.stringify({
    employeeId: adj.employeeId,
    sourcePeriodKey: adj.sourcePeriodKey || null,
    targetPeriodKey: adj.targetPeriodKey,
    deltaCategory: adj.deltaCategory || 'ATTENDANCE_CHANGE',
    deltaPayableDays: D(adj.deltaPayableDays as never)
      .toDecimalPlaces(4)
      .toFixed(4),
    deltaLopDays: D(adj.deltaLopDays as never)
      .toDecimalPlaces(4)
      .toFixed(4),
    deltaOvertimeHours: D(adj.deltaOvertimeHours as never)
      .toDecimalPlaces(2)
      .toFixed(2),
    deltaAmount: D(adj.deltaAmount as never)
      .toDecimalPlaces(2)
      .toFixed(2),
    reversalOfId: adj.reversalOfId || null,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export interface ExpectedRetroPayloadCheck {
  expectedDeltaAmount?: number | string | null;
  expectedDeltaPayableDays?: number | string | null;
  expectedReviewHash?: string | null;
}

/**
 * Validates that the current persisted retro adjustment matches the financial payload
 * reviewed by the independent checker (preventing concurrent amount-tampering races).
 */
export function assertRetroReviewPayloadMatches(
  adj: RetroReviewPayloadLike,
  expected?: ExpectedRetroPayloadCheck,
): void {
  if (!expected) return;

  if (expected.expectedReviewHash) {
    const actualHash = computeRetroReviewPayloadHash(adj);
    if (actualHash !== expected.expectedReviewHash.trim()) {
      throw new ConflictException({
        code: 'REVIEWED_PAYLOAD_MISMATCH',
        message:
          'This retro adjustment was modified after you loaded it. Refresh and review the latest financial values before deciding.',
      });
    }
  }

  if (expected.expectedDeltaAmount !== undefined && expected.expectedDeltaAmount !== null) {
    const actualAmt = D(adj.deltaAmount as never).toDecimalPlaces(2);
    const expAmt = D(expected.expectedDeltaAmount).toDecimalPlaces(2);
    if (!actualAmt.equals(expAmt)) {
      throw new ConflictException({
        code: 'REVIEWED_PAYLOAD_MISMATCH',
        message:
          'The retro adjustment amount changed after review. Refresh and review the latest financial values before deciding.',
      });
    }
  }

  if (
    expected.expectedDeltaPayableDays !== undefined &&
    expected.expectedDeltaPayableDays !== null
  ) {
    const actualDays = D(adj.deltaPayableDays as never).toDecimalPlaces(4);
    const expDays = D(expected.expectedDeltaPayableDays).toDecimalPlaces(4);
    if (!actualDays.equals(expDays)) {
      throw new ConflictException({
        code: 'REVIEWED_PAYLOAD_MISMATCH',
        message:
          'The retro adjustment payable days changed after review. Refresh and review the latest financial values before deciding.',
      });
    }
  }
}

/**
 * Produces a deterministic UUID-formatted event ID for idempotent in-transaction Outbox writes.
 */
export function deterministicPayrollEventId(
  prefix: string,
  workspaceId: string,
  resourceId: string,
): string {
  const hex = crypto
    .createHash('sha256')
    .update(`${prefix}:${workspaceId}:${resourceId}`)
    .digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
