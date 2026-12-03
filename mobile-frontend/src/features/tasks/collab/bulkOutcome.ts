/**
 * Per-task outcomes of a bulk action (repo unit 10), taken only from server
 * evidence.
 *
 * POST /tasks/bulk answers `{success, count, errors[{taskId, code?, message}]}`
 * (tasks.service.ts bulkOperations). `errors` names the tasks that failed, but
 * `count` is the only signal for the rest: the archive fast path counts rows
 * updated by one `updateMany`, so a count below "requested − errors" means
 * some tasks are neither confirmed nor named. Those are `unknown` until a
 * refresh shows their real state; retry is offered only after that.
 *
 * POST /tasks/bulk-move-project answers `{movedIds, conflicts[{taskId, code, message}]}`.
 *
 * A 4xx answer is refused before anything is applied (validation, permission
 * and cross-workspace checks run first), so every task failed. A 5xx, timeout
 * or lost connection may have applied part of the batch: every task is unknown.
 */

import type {ApiResult} from '../../../api/client';
import type {BulkMoveResult, BulkResult} from '../api/collabSchemas';
import type {TaskRow} from '../api/schemas';

export type BulkActionKind = 'complete' | 'archive' | 'unarchive' | 'trash' | 'assign' | 'label' | 'move';

export type ItemOutcome =
  | {status: 'succeeded'}
  | {status: 'failed'; message: string; code?: string | undefined}
  | {status: 'unknown'; message: string};

export type OutcomeMap = Record<string, ItemOutcome>;

const UNKNOWN_MESSAGE = 'Not confirmed by the server. Refreshing to check.';

function allWith(ids: ReadonlyArray<string>, outcome: ItemOutcome): OutcomeMap {
  const out: OutcomeMap = {};
  for (const id of ids) {
    out[id] = outcome;
  }
  return out;
}

function transportFailure(ids: ReadonlyArray<string>, result: Extract<ApiResult<unknown>, {ok: false}>): OutcomeMap {
  if (result.isNetworkError || result.isCancelled || result.status >= 500 || result.status === 0) {
    return allWith(ids, {status: 'unknown', message: UNKNOWN_MESSAGE});
  }
  return allWith(ids, {
    status: 'failed',
    message: result.problem.detail ?? 'The server refused this action.',
    code: result.problem.code,
  });
}

export function outcomesFromBulk(ids: ReadonlyArray<string>, result: ApiResult<BulkResult>): OutcomeMap {
  if (!result.ok) {
    return transportFailure(ids, result);
  }
  const out: OutcomeMap = {};
  const failed = new Map(result.data.errors.map(e => [e.taskId, e]));
  for (const [taskId, e] of failed) {
    if (ids.includes(taskId)) {
      out[taskId] = {status: 'failed', message: e.message, code: e.code ?? undefined};
    }
  }
  const rest = ids.filter(id => !failed.has(id));
  const confirmed = result.data.count === rest.length;
  for (const id of rest) {
    out[id] = confirmed ? {status: 'succeeded'} : {status: 'unknown', message: UNKNOWN_MESSAGE};
  }
  return out;
}

export function outcomesFromBulkMove(ids: ReadonlyArray<string>, result: ApiResult<BulkMoveResult>): OutcomeMap {
  if (!result.ok) {
    return transportFailure(ids, result);
  }
  const moved = new Set(result.data.movedIds);
  const conflicts = new Map(result.data.conflicts.map(c => [c.taskId, c]));
  const out: OutcomeMap = {};
  for (const id of ids) {
    const c = conflicts.get(id);
    out[id] = moved.has(id)
      ? {status: 'succeeded'}
      : c != null
        ? {status: 'failed', message: c.message, code: c.code}
        : {status: 'unknown', message: UNKNOWN_MESSAGE};
  }
  return out;
}

export interface BulkTarget {
  kind: BulkActionKind;
  /** assign: the user; label: the label; move: the target project (null = no project). */
  targetId?: string | null;
}

/**
 * Settles `unknown` outcomes from freshly read rows. A task whose row shows the
 * intended state succeeded; one that shows the old state failed; one missing
 * from the refreshed rows stays unknown (except trash, where leaving the list
 * is the evidence).
 */
export function settleUnknown(outcomes: OutcomeMap, target: BulkTarget, freshRows: ReadonlyArray<TaskRow>): OutcomeMap {
  const byId = new Map(freshRows.map(r => [r.id, r]));
  const out: OutcomeMap = {...outcomes};
  for (const [id, o] of Object.entries(outcomes)) {
    if (o.status !== 'unknown') {
      continue;
    }
    const row = byId.get(id);
    if (row == null) {
      if (target.kind === 'trash') {
        out[id] = {status: 'succeeded'};
      }
      continue;
    }
    const applied = isApplied(row, target);
    out[id] = applied ? {status: 'succeeded'} : {status: 'failed', message: 'The server did not apply this change.'};
  }
  return out;
}

export function isApplied(row: TaskRow, target: BulkTarget): boolean {
  switch (target.kind) {
    case 'complete':
      return row.completedAt != null;
    case 'archive':
      return row.isArchived === true;
    case 'unarchive':
      return row.isArchived !== true;
    case 'trash':
      return row.deletedAt != null;
    case 'assign':
      return (row.assignments ?? []).some(a => a.userId === target.targetId);
    case 'label':
      return (row.labels ?? []).some(l => (l.labelId ?? l.label?.id) === target.targetId);
    case 'move':
      return (row.projectId ?? row.project?.id ?? null) === (target.targetId ?? null);
  }
}

export interface BulkSummary {
  succeeded: number;
  failed: number;
  unknown: number;
}

export function summarise(outcomes: OutcomeMap): BulkSummary {
  const s = {succeeded: 0, failed: 0, unknown: 0};
  for (const o of Object.values(outcomes)) {
    s[o.status] += 1;
  }
  return s;
}

/** Failures (and anything still unconfirmed) stay selected so the person can act on them. */
export function remainingSelection(outcomes: OutcomeMap): string[] {
  return Object.entries(outcomes)
    .filter(([, o]) => o.status !== 'succeeded')
    .map(([id]) => id);
}

/** Retry only what the server confirmed as failed, never unconfirmed tasks. */
export function retryableIds(outcomes: OutcomeMap): string[] {
  return Object.entries(outcomes)
    .filter(([, o]) => o.status === 'failed')
    .map(([id]) => id);
}

export function describeSummary(kind: BulkActionKind, s: BulkSummary): string {
  const verb: Record<BulkActionKind, string> = {
    complete: 'completed',
    archive: 'archived',
    unarchive: 'restored',
    trash: 'moved to trash',
    assign: 'assigned',
    label: 'labelled',
    move: 'moved',
  };
  const parts = [`${s.succeeded} ${verb[kind]}`];
  if (s.failed > 0) {
    parts.push(`${s.failed} failed`);
  }
  if (s.unknown > 0) {
    parts.push(`${s.unknown} not confirmed`);
  }
  return parts.join(' · ');
}
