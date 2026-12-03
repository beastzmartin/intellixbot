/**
 * Repo unit 10: bulk outcomes from contract-shaped server answers, including
 * partial failures and ambiguous results that must be re-read before retry.
 */
import type {ApiResult} from '../../../src/api/client';
import type {BulkMoveResult, BulkResult} from '../../../src/features/tasks/api/collabSchemas';
import {BulkMoveResultSchema, BulkResultSchema} from '../../../src/features/tasks/api/collabSchemas';
import type {TaskRow} from '../../../src/features/tasks/api/schemas';
import {
  describeSummary,
  outcomesFromBulk,
  outcomesFromBulkMove,
  remainingSelection,
  retryableIds,
  settleUnknown,
  summarise,
} from '../../../src/features/tasks/collab/bulkOutcome';
import {bodyFor, runBulk, type BulkDeps} from '../../../src/features/tasks/collab/bulkRunner';

const okRes = <T>(data: T): ApiResult<T> => ({ok: true, status: 200, data});
const errRes = (status: number, network = false): ApiResult<never> => ({
  ok: false,
  status,
  isNetworkError: network,
  isCancelled: false,
  problem: {type: 'about:blank', title: 'x', status, detail: status === 400 ? 'Bulk operations can only target valid tasks within a single workspace.' : 'boom', code: status === 400 ? 'CROSS_WORKSPACE_BULK_FORBIDDEN' : undefined},
});

const row = (id: string, extra: Partial<TaskRow> = {}): TaskRow => ({id, workspaceId: 'ws', title: id, ...extra}) as TaskRow;

describe('contract shapes', () => {
  it('parses the backend bulk answers', () => {
    expect(BulkResultSchema.parse({success: false, count: 1, errors: [{taskId: 't2', message: 'No'}]}).errors[0]?.taskId).toBe('t2');
    expect(BulkMoveResultSchema.parse({movedCount: 1, movedIds: ['t1'], conflictCount: 0, conflicts: []}).movedIds).toEqual(['t1']);
  });
});

describe('outcomesFromBulk', () => {
  it('confirms all when count matches', () => {
    const o = outcomesFromBulk(['t1', 't2'], okRes<BulkResult>({success: true, count: 2, errors: []}));
    expect(summarise(o)).toEqual({succeeded: 2, failed: 0, unknown: 0});
  });

  it('names per-task failures from server evidence', () => {
    const o = outcomesFromBulk(['t1', 't2', 't3'], okRes<BulkResult>({success: false, count: 2, errors: [{taskId: 't2', code: 'PROOF_REQUIRED', message: 'Proof is required.'}]}));
    expect(o.t2).toEqual({status: 'failed', message: 'Proof is required.', code: 'PROOF_REQUIRED'});
    expect(o.t1?.status).toBe('succeeded');
    expect(retryableIds(o)).toEqual(['t2']);
    expect(remainingSelection(o)).toEqual(['t2']);
  });

  it('treats a short count without named errors as ambiguous', () => {
    // archive fast path: updateMany count only
    const o = outcomesFromBulk(['t1', 't2', 't3'], okRes<BulkResult>({success: true, count: 2, errors: []}));
    expect(summarise(o)).toEqual({succeeded: 0, failed: 0, unknown: 3});
    expect(retryableIds(o)).toEqual([]);
    expect(remainingSelection(o)).toEqual(['t1', 't2', 't3']);
  });

  it('4xx refusals fail every task; 5xx and lost connections are unknown', () => {
    expect(summarise(outcomesFromBulk(['a', 'b'], errRes(400)))).toEqual({succeeded: 0, failed: 2, unknown: 0});
    expect(summarise(outcomesFromBulk(['a', 'b'], errRes(403)))).toEqual({succeeded: 0, failed: 2, unknown: 0});
    expect(summarise(outcomesFromBulk(['a', 'b'], errRes(502)))).toEqual({succeeded: 0, failed: 0, unknown: 2});
    expect(summarise(outcomesFromBulk(['a', 'b'], errRes(0, true)))).toEqual({succeeded: 0, failed: 0, unknown: 2});
  });
});

describe('outcomesFromBulkMove', () => {
  it('uses movedIds and conflicts; anything else is unknown', () => {
    const o = outcomesFromBulkMove(
      ['t1', 't2', 't3'],
      okRes<BulkMoveResult>({movedCount: 1, movedIds: ['t1'], conflictCount: 1, conflicts: [{taskId: 't2', code: 'ASSIGNEE_NOT_ELIGIBLE', message: 'Assignee not in project.'}]}),
    );
    expect(o.t1?.status).toBe('succeeded');
    expect(o.t2?.status).toBe('failed');
    expect(o.t3?.status).toBe('unknown');
  });
});

describe('settleUnknown', () => {
  it('decides from refreshed rows', () => {
    const o = {a: {status: 'unknown' as const, message: ''}, b: {status: 'unknown' as const, message: ''}, c: {status: 'unknown' as const, message: ''}};
    const s = settleUnknown(o, {kind: 'archive'}, [row('a', {isArchived: true}), row('b', {isArchived: false})]);
    expect(s.a?.status).toBe('succeeded');
    expect(s.b?.status).toBe('failed');
    expect(s.c?.status).toBe('unknown');
    expect(settleUnknown(o, {kind: 'trash'}, []).a?.status).toBe('succeeded');
  });
});

describe('runBulk', () => {
  function deps(bulkResult: ApiResult<BulkResult>, reads: Record<string, {row: TaskRow | null; gone: boolean}> = {}): BulkDeps & {reads: string[]} {
    const readsSeen: string[] = [];
    return {
      reads: readsSeen,
      bulk: jest.fn(() => Promise.resolve({result: bulkResult, stillCurrent: true})),
      bulkMove: jest.fn(() => Promise.resolve({result: okRes<BulkMoveResult>({movedCount: 0, movedIds: [], conflictCount: 0, conflicts: []}), stillCurrent: true})),
      readTask: jest.fn((id: string) => {
        readsSeen.push(id);
        return Promise.resolve(reads[id] ?? {row: null, gone: false});
      }),
    };
  }

  it('builds the contract body for each action', () => {
    expect(bodyFor('complete', ['a'])).toEqual({taskIds: ['a'], complete: true});
    expect(bodyFor('unarchive', ['a'])).toEqual({taskIds: ['a'], isArchived: false});
    expect(bodyFor('assign', ['a'], 'u1')).toEqual({taskIds: ['a'], addAssigneeId: 'u1'});
    expect(bodyFor('label', ['a'], 'L')).toEqual({taskIds: ['a'], addLabelIds: ['L']});
  });

  it('does not re-read when the answer is conclusive', async () => {
    const d = deps(okRes({success: true, count: 2, errors: []}));
    const r = await runBulk(d, {kind: 'complete'}, ['a', 'b', 'a']);
    expect(d.bulk).toHaveBeenCalledWith({taskIds: ['a', 'b'], complete: true});
    expect(d.reads).toEqual([]);
    expect(summarise(r.outcomes).succeeded).toBe(2);
  });

  it('re-reads ambiguous tasks and settles them before offering retry', async () => {
    const d = deps(errRes(504), {
      a: {row: row('a', {completedAt: '2026-12-03T10:00:00Z'}), gone: false},
      b: {row: row('b', {completedAt: null}), gone: false},
      c: {row: null, gone: false},
    });
    const r = await runBulk(d, {kind: 'complete'}, ['a', 'b', 'c']);
    expect(d.reads).toEqual(['a', 'b', 'c']);
    expect(r.outcomes.a?.status).toBe('succeeded');
    expect(r.outcomes.b?.status).toBe('failed');
    expect(r.outcomes.c?.status).toBe('unknown');
    expect(retryableIds(r.outcomes)).toEqual(['b']);
    expect(describeSummary('complete', summarise(r.outcomes))).toBe('1 completed · 1 failed · 1 not confirmed');
  });

  it('treats a 404 after trash as moved to trash', async () => {
    const d = deps(errRes(0, true), {a: {row: null, gone: true}});
    const r = await runBulk(d, {kind: 'trash'}, ['a']);
    expect(r.outcomes.a?.status).toBe('succeeded');
  });

  it('settles assignment from the refreshed assignees', async () => {
    const d = deps(okRes({success: true, count: 0, errors: []}), {
      a: {row: row('a', {assignments: [{userId: 'u9'}]}), gone: false},
    });
    const r = await runBulk(d, {kind: 'assign', targetId: 'u9'}, ['a']);
    expect(r.outcomes.a?.status).toBe('succeeded');
  });

  it('detaches with bulk-move when no project is chosen', async () => {
    const d = deps(okRes({success: true, count: 0, errors: []}));
    await runBulk(d, {kind: 'move', targetId: null}, ['a']);
    expect(d.bulkMove).toHaveBeenCalledWith({taskIds: ['a'], detachFromProject: true});
  });

  it('abandons when the workspace changed', async () => {
    const d = deps(okRes({success: true, count: 1, errors: []}));
    (d.bulk as jest.Mock).mockResolvedValueOnce({result: okRes({success: true, count: 1, errors: []}), stillCurrent: false});
    expect((await runBulk(d, {kind: 'complete'}, ['a'])).abandoned).toBe(true);
  });
});
