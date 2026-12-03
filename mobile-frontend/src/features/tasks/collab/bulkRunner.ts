/**
 * Runs one bulk action and settles every task's outcome from server evidence
 * (repo unit 10). Online only; never queued.
 *
 *  1. Send POST /tasks/bulk (or /tasks/bulk-move-project).
 *  2. Map the answer to per-task outcomes (bulkOutcome.ts).
 *  3. Re-read each task the answer did not settle (GET /tasks/{id}, at most
 *     MAX_SETTLE_READS) and decide from its real state. A task still unknown
 *     after that is reported as "not confirmed" and is NOT offered for retry.
 */

import type {ApiResult} from '../../../api/client';
import type {BulkBody} from '../api/collaboration';
import type {BulkMoveResult, BulkResult} from '../api/collabSchemas';
import type {TaskRow} from '../api/schemas';

import {
  isApplied,
  outcomesFromBulk,
  outcomesFromBulkMove,
  type BulkActionKind,
  type BulkTarget,
  type OutcomeMap,
} from './bulkOutcome';

export const MAX_SETTLE_READS = 50;
/** Server-side DTO has no explicit cap; keep one request bounded on a phone. */
export const MAX_BULK_SELECTION = 200;

export interface BulkDeps {
  bulk: (body: BulkBody) => Promise<{result: ApiResult<BulkResult>; stillCurrent: boolean}>;
  bulkMove: (body: {taskIds: string[]; targetProjectId?: string | null; detachFromProject?: boolean}) => Promise<{
    result: ApiResult<BulkMoveResult>;
    stillCurrent: boolean;
  }>;
  /** GET /tasks/{id}; null = gone (404) or unreadable. */
  readTask: (taskId: string) => Promise<{row: TaskRow | null; gone: boolean}>;
}

export function bodyFor(kind: BulkActionKind, taskIds: string[], targetId?: string | null): BulkBody {
  switch (kind) {
    case 'complete':
      return {taskIds, complete: true};
    case 'archive':
      return {taskIds, isArchived: true};
    case 'unarchive':
      return {taskIds, isArchived: false};
    case 'trash':
      return {taskIds, moveToTrash: true};
    case 'assign':
      return {taskIds, addAssigneeId: targetId ?? ''};
    case 'label':
      return {taskIds, addLabelIds: targetId != null ? [targetId] : []};
    case 'move':
      return {taskIds};
  }
}

export async function runBulk(
  deps: BulkDeps,
  target: BulkTarget,
  taskIds: ReadonlyArray<string>,
): Promise<{outcomes: OutcomeMap; abandoned: boolean}> {
  const ids = [...new Set(taskIds)].slice(0, MAX_BULK_SELECTION);
  let outcomes: OutcomeMap;
  if (target.kind === 'move') {
    const {result, stillCurrent} = await deps.bulkMove(
      target.targetId == null ? {taskIds: ids, detachFromProject: true} : {taskIds: ids, targetProjectId: target.targetId},
    );
    if (!stillCurrent) {
      return {outcomes: {}, abandoned: true};
    }
    outcomes = outcomesFromBulkMove(ids, result);
  } else {
    const {result, stillCurrent} = await deps.bulk(bodyFor(target.kind, ids, target.targetId));
    if (!stillCurrent) {
      return {outcomes: {}, abandoned: true};
    }
    outcomes = outcomesFromBulk(ids, result);
  }

  const unknown = Object.entries(outcomes)
    .filter(([, o]) => o.status === 'unknown')
    .map(([id]) => id)
    .slice(0, MAX_SETTLE_READS);
  if (unknown.length === 0) {
    return {outcomes, abandoned: false};
  }
  const settled: OutcomeMap = {...outcomes};
  for (const id of unknown) {
    const r = await deps.readTask(id);
    if (r.row != null) {
      settled[id] = isApplied(r.row, target) ? {status: 'succeeded'} : {status: 'failed', message: 'The server did not apply this change.'};
    } else if (r.gone && target.kind === 'trash') {
      settled[id] = {status: 'succeeded'};
    }
    // Unreadable: stays unknown ("not confirmed"), never offered for retry.
  }
  return {outcomes: settled, abandoned: false};
}
