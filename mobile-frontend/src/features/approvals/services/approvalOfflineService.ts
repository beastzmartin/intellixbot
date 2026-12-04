/**
 * Approval decisions are never queued: a consequential decision is only sent
 * while the person watches the answer. This module keeps the offline engine's
 * scope revalidator (shared by the other outbox kinds) and retires decisions
 * an earlier build may have queued, without sending them.
 */

import {offlineSyncEngine, outboxQueue, type OutboxMutation, type SyncHandlerOutcome} from '../../../infrastructure/offline';
import {workspaceContext} from '../../workspaces';
import type {ConfirmedScope} from '../../workspaces/types';

export const UNSENT_DECISION = 'Decisions are no longer sent from the queue. Open the request and decide again.';

export function registerApprovalSyncHandlers(): void {
  offlineSyncEngine.configure({
    revalidator: async (scope: ConfirmedScope): Promise<boolean> => {
      if (!workspaceContext.isCurrent(scope.epoch)) {
        return false;
      }
      await workspaceContext.revalidate();
      return workspaceContext.isCurrent(scope.epoch);
    },
    executor: async (_scope: ConfirmedScope, mutation: OutboxMutation): Promise<SyncHandlerOutcome> =>
      mutation.kind === 'approval.decision'
        ? {outcome: 'failed', code: 'DECISION_NOT_SENT', message: UNSENT_DECISION}
        : {outcome: 'failed', message: 'Not an approval decision.'},
  });
}

export async function dismissQueuedDecision(localMutationId: string): Promise<void> {
  await outboxQueue.remove(localMutationId);
}
