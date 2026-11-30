import { describe, it } from 'node:test';
import assert from 'node:assert';

interface StageRequirement {
  policy: 'ANY_ONE' | 'ALL_MUST_APPROVE' | 'MINIMUM_COUNT';
  minApprovals?: number;
  approvedUserIds: string[];
  eligibleApproverIds: string[];
}

function evaluateStageCompletion(stage: StageRequirement): boolean {
  if (stage.approvedUserIds.length === 0) return false;

  switch (stage.policy) {
    case 'ANY_ONE':
      return stage.approvedUserIds.some((id) => stage.eligibleApproverIds.includes(id));
    case 'ALL_MUST_APPROVE':
      return (
        stage.eligibleApproverIds.length > 0 &&
        stage.eligibleApproverIds.every((id) => stage.approvedUserIds.includes(id))
      );
    case 'MINIMUM_COUNT': {
      const required = stage.minApprovals ?? 1;
      const validApprovedCount = stage.approvedUserIds.filter((id) =>
        stage.eligibleApproverIds.includes(id)
      ).length;
      return validApprovedCount >= required;
    }
    default:
      return false;
  }
}

function canUserApprove(params: {
  userId: string;
  requesterId: string;
  allowSelfApproval: boolean;
  isWorkspaceOwner: boolean;
  eligibleApproverIds: string[];
}): { allowed: boolean; reason?: string } {
  const { userId, requesterId, allowSelfApproval, isWorkspaceOwner, eligibleApproverIds } = params;

  if (userId === requesterId && !allowSelfApproval && !isWorkspaceOwner) {
    return {
      allowed: false,
      reason: 'Self-approval is forbidden by workspace governance policy',
    };
  }

  if (!eligibleApproverIds.includes(userId) && !isWorkspaceOwner) {
    return {
      allowed: false,
      reason: 'User is not an authorized approver for this stage',
    };
  }

  return { allowed: true };
}

function validateDecisionPayload(decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES', comment?: string): {
  valid: boolean;
  error?: string;
} {
  if (decision === 'REJECT') {
    if (!comment || comment.trim().length === 0) {
      return { valid: false, error: 'Rejection reason is mandatory' };
    }
  }

  if (decision === 'REQUEST_CHANGES') {
    if (!comment || comment.trim().length === 0) {
      return { valid: false, error: 'Revision instructions are mandatory' };
    }
  }

  return { valid: true };
}

function calculateAverageTurnaroundHours(durationsMinutes: number[]): number {
  if (durationsMinutes.length === 0) return 0;
  const total = durationsMinutes.reduce((sum, d) => sum + d, 0);
  const avgMinutes = total / durationsMinutes.length;
  return Math.round((avgMinutes / 60) * 10) / 10;
}

function checkOverdueStatus(requestedAtIso: string, deadlineHours: number): boolean {
  const requestedAt = new Date(requestedAtIso).getTime();
  const deadlineMs = deadlineHours * 60 * 60 * 1000;
  return Date.now() > requestedAt + deadlineMs;
}

describe('Approvals Management Engine', () => {
  it('correctly evaluates ANY_ONE approval stage policy', () => {
    const stage: StageRequirement = {
      policy: 'ANY_ONE',
      eligibleApproverIds: ['usr_1', 'usr_2', 'usr_3'],
      approvedUserIds: ['usr_2'],
    };
    assert.strictEqual(evaluateStageCompletion(stage), true);

    const emptyStage: StageRequirement = {
      policy: 'ANY_ONE',
      eligibleApproverIds: ['usr_1', 'usr_2'],
      approvedUserIds: [],
    };
    assert.strictEqual(evaluateStageCompletion(emptyStage), false);
  });

  it('correctly evaluates ALL_MUST_APPROVE policy', () => {
    const stage: StageRequirement = {
      policy: 'ALL_MUST_APPROVE',
      eligibleApproverIds: ['mgr_1', 'lead_2'],
      approvedUserIds: ['mgr_1'],
    };
    assert.strictEqual(evaluateStageCompletion(stage), false);

    stage.approvedUserIds.push('lead_2');
    assert.strictEqual(evaluateStageCompletion(stage), true);
  });

  it('correctly evaluates MINIMUM_COUNT policy', () => {
    const stage: StageRequirement = {
      policy: 'MINIMUM_COUNT',
      minApprovals: 2,
      eligibleApproverIds: ['vp_1', 'vp_2', 'vp_3'],
      approvedUserIds: ['vp_1'],
    };
    assert.strictEqual(evaluateStageCompletion(stage), false);

    stage.approvedUserIds.push('vp_3');
    assert.strictEqual(evaluateStageCompletion(stage), true);
  });

  it('enforces self-approval guardrails', () => {
    const normalUser = canUserApprove({
      userId: 'usr_emp1',
      requesterId: 'usr_emp1',
      allowSelfApproval: false,
      isWorkspaceOwner: false,
      eligibleApproverIds: ['usr_emp1', 'usr_emp2'],
    });
    assert.strictEqual(normalUser.allowed, false);
    assert.match(normalUser.reason || '', /Self-approval is forbidden/);

    const ownerBypass = canUserApprove({
      userId: 'usr_owner',
      requesterId: 'usr_owner',
      allowSelfApproval: false,
      isWorkspaceOwner: true,
      eligibleApproverIds: ['usr_owner'],
    });
    assert.strictEqual(ownerBypass.allowed, true);
  });

  it('validates mandatory comments for rejections and change requests', () => {
    const rejectNoReason = validateDecisionPayload('REJECT');
    assert.strictEqual(rejectNoReason.valid, false);
    assert.strictEqual(rejectNoReason.error, 'Rejection reason is mandatory');

    const rejectWithReason = validateDecisionPayload('REJECT', 'Missing code coverage metrics');
    assert.strictEqual(rejectWithReason.valid, true);

    const changeRequestNoNotes = validateDecisionPayload('REQUEST_CHANGES', '  ');
    assert.strictEqual(changeRequestNoNotes.valid, false);

    const approveWithoutComment = validateDecisionPayload('APPROVE');
    assert.strictEqual(approveWithoutComment.valid, true);
  });

  it('computes turnaround hours and overdue status accurately', () => {
    const turnaround = calculateAverageTurnaroundHours([120, 180, 240]); // 2h, 3h, 4h = 3h avg
    assert.strictEqual(turnaround, 3.0);

    const pastDate = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
    assert.strictEqual(checkOverdueStatus(pastDate, 48), true);

    const recentDate = new Date(Date.now() - 12 * 3600 * 1000).toISOString();
    assert.strictEqual(checkOverdueStatus(recentDate, 48), false);
  });
});
