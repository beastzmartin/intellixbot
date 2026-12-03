/**
 * Approval concurrency, conflict detection & offline outbox execution.
 *
 * Enforces:
 *  - No silent last-write-wins overwrites.
 *  - HTTP 409 (STAGE_ALREADY_DECIDED, APPROVAL_ALREADY_RESOLVED, ALREADY_RESPONDED,
 *    APPROVAL_STALE, TASK_NOT_AVAILABLE) immediately halts the mutation, reloads
 *    authoritative server state, updates local cache, and reports the conflict.
 *  - Offline queuing is permitted ONLY when stage policy requirements (comments,
 *    proofs, checklist) are satisfied and step-up reauth is not required.
 */

import {invalidateScoped} from '../../../api/scoped';
import {
  offlineSyncEngine,
  outboxQueue,
  writeScopedCache,
  type OutboxMutation,
  type SyncHandlerOutcome,
} from '../../../infrastructure/offline';
import {workspaceContext} from '../../workspaces';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchApprovalDetails, submitApprovalDecision} from '../api/approvalsApi';
import type {ApprovalDecisionType, ApprovalDetails, ApprovalLevelDetail} from '../types';

export const APPROVAL_CONFLICT_CODES = new Set([
  'STAGE_ALREADY_DECIDED',
  'APPROVAL_ALREADY_RESOLVED',
  'ALREADY_RESPONDED',
  'APPROVAL_STALE',
  'TASK_NOT_AVAILABLE',
]);

export function isApprovalConflict(status: number, code?: string): boolean {
  return status === 409 || (code != null && APPROVAL_CONFLICT_CODES.has(code));
}

export function canQueueDecisionOffline(
  details: ApprovalDetails,
  stage: ApprovalLevelDetail | null,
  decision: ApprovalDecisionType,
  comment: string,
  checkedIds: ReadonlyArray<string>,
): {allowed: boolean; reason?: string} {
  if (stage?.requireProof === true && decision === 'APPROVE') {
    return {
      allowed: false,
      reason: 'This stage requires online proof verification and cannot be queued offline.',
    };
  }
  if ((decision === 'REJECT' || decision === 'REQUEST_CHANGES') && comment.trim() === '') {
    return {allowed: false, reason: 'Please enter review notes before queuing this decision.'};
  }
  if (decision === 'APPROVE' && stage?.requireComment === true && comment.trim() === '') {
    return {allowed: false, reason: 'A review comment is required by policy.'};
  }
  if (decision === 'APPROVE' && stage != null) {
    const missing = stage.reviewChecklist.filter(
      item => item.required !== false && !checkedIds.includes(item.id),
    );
    if (missing.length > 0) {
      return {allowed: false, reason: 'Complete all required review checklist items first.'};
    }
  }
  if (!details.actions.approve && decision === 'APPROVE') {
    return {allowed: false, reason: 'You are not currently eligible to approve this stage.'};
  }
  return {allowed: true};
}

export async function reconcileApprovalAfterConflict(
  scope: ConfirmedScope,
  approvalId: string,
): Promise<ApprovalDetails | null> {
  invalidateScoped(['approvals'], scope);
  invalidateScoped(['approval-detail', approvalId], scope);
  const fresh = await fetchApprovalDetails(scope, approvalId);
  if (fresh != null && fresh.ok) {
    await writeScopedCache(scope, `approval-detail:${approvalId}`, fresh.data);
    return fresh.data;
  }
  return null;
}

export function registerApprovalSyncHandlers(): void {
  offlineSyncEngine.configure({
    revalidator: async (scope: ConfirmedScope): Promise<boolean> => {
      if (!workspaceContext.isCurrent(scope.epoch)) {
        return false;
      }
      await workspaceContext.revalidate();
      return workspaceContext.isCurrent(scope.epoch);
    },
    executor: async (scope: ConfirmedScope, mutation: OutboxMutation): Promise<SyncHandlerOutcome> => {
      if (mutation.kind !== 'approval.decision') {
        return {outcome: 'failed', message: 'Not an approval decision.'};
      }
      const {payload} = mutation;
      // 1. Re-fetch authoritative state before replaying queued decision
      const current = await fetchApprovalDetails(scope, payload.approvalId);
      if (current == null) {
        return {outcome: 'retry_later', message: 'Workspace scope changed.'};
      }
      if (!current.ok) {
        if (current.isNetworkError) {
          return {outcome: 'retry_later', message: 'Network unavailable.'};
        }
        if (current.status === 403 && current.problem.code === 'REAUTH_REQUIRED') {
          return {outcome: 'reauth_required'};
        }
        return {
          outcome: isApprovalConflict(current.status, current.problem.code) ? 'conflict' : 'failed',
          code: current.problem.code,
          message: current.problem.detail ?? 'Approval is no longer accessible.',
        };
      }

      const fresh = current.data;
      const canAct =
        (payload.decision === 'APPROVE' && fresh.actions.approve) ||
        (payload.decision === 'REJECT' && fresh.actions.reject) ||
        (payload.decision === 'REQUEST_CHANGES' && fresh.actions.requestChanges);

      if (!canAct || (payload.submissionVersion != null && fresh.submissionVersion !== payload.submissionVersion)) {
        await writeScopedCache(scope, `approval-detail:${payload.approvalId}`, fresh);
        invalidateScoped(['approvals'], scope);
        return {
          outcome: 'conflict',
          code: 'STAGE_ALREADY_DECIDED',
          message: `Approval state changed on the server (${fresh.displayStatus}). Your queued decision was not applied.`,
        };
      }

      // 2. Submit with original idempotency key
      const write = await submitApprovalDecision(scope, payload.approvalId, {
        decision: payload.decision,
        comment: payload.comment,
        rejectionReason: payload.decision === 'REJECT' ? payload.comment : undefined,
        revisionInstructions: payload.decision === 'REQUEST_CHANGES' ? payload.comment : undefined,
        stageId: payload.stageId,
        submissionVersion: payload.submissionVersion,
        checklist: payload.checklist,
        idempotencyKey: mutation.idempotencyKey,
      });

      if (write.result.ok) {
        await reconcileApprovalAfterConflict(scope, payload.approvalId);
        return {outcome: 'succeeded'};
      }

      if (write.result.isNetworkError) {
        return {outcome: 'retry_later', message: 'Network dropped while syncing.'};
      }

      if (write.result.status === 403 && write.result.problem.code === 'REAUTH_REQUIRED') {
        return {outcome: 'reauth_required'};
      }

      if (isApprovalConflict(write.result.status, write.result.problem.code)) {
        await reconcileApprovalAfterConflict(scope, payload.approvalId);
        return {
          outcome: 'conflict',
          code: write.result.problem.code ?? 'STAGE_ALREADY_DECIDED',
          message:
            write.result.problem.detail ??
            'This approval stage was already decided before your offline decision synced.',
        };
      }

      return {
        outcome: 'failed',
        code: write.result.problem.code,
        message: write.result.problem.detail ?? 'Failed to synchronize queued decision.',
      };
    },
  });
}

export async function dismissQueuedDecision(localMutationId: string): Promise<void> {
  await outboxQueue.remove(localMutationId);
}
