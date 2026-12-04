/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-non-null-assertion */
import type {ApiError} from '../../../src/api/client';
import {
  actionDef,
  availableActions,
  classifyFailure,
  deadlineText,
  fromDate,
  levelState,
  moreViews,
  proposedChange,
  stageLine,
  validateAction,
} from '../../../src/features/approvals/logic';
import type {ApprovalDetails, ApprovalInboxItem, ApprovalLevelDetail} from '../../../src/features/approvals/types';
import {ideaQuery, moveTargets, NO_IDEA_FILTERS} from '../../../src/features/ideas/logic';
import type {IdeaMeta} from '../../../src/features/ideas/types';

const NONE = {approve: false, requestChanges: false, reject: false, requestProof: false, comment: true, delegate: false, reassign: false, escalate: false, override: false, cancel: false, retryBlocked: false, retryActions: false, withdraw: false, resubmit: false, stageId: null};

const level = (over: Partial<ApprovalLevelDetail> = {}) =>
  ({nodeId: 'n1', stageId: 's1', levelNumber: 1, name: 'Manager', mode: 'ANY_ONE', status: 'ACTIVE', carriedOver: false, approvers: [], expected: [], reviewChecklist: [], requireComment: false, requireProof: false, allowDelegation: true, allowReassign: true, allowEscalate: true, ...over}) as ApprovalLevelDetail;

const details = (over: Record<string, unknown> = {}) =>
  ({id: 'a', actions: NONE, levels: [level()], task: null, ...over}) as unknown as ApprovalDetails;

const failure = (status: number, code?: string, isNetworkError = false) =>
  ({ok: false, status, isNetworkError, problem: {detail: 'server says', code}}) as unknown as ApiError;

describe('approval actions', () => {
  it('offers only what the server flags', () => {
    expect(availableActions(details())).toEqual({primary: [], more: []});
    const a = availableActions(details({actions: {...NONE, approve: true, reject: true, withdraw: true, stageId: 's1'}}));
    expect(a.primary.map(x => x.key)).toEqual(['approve', 'reject']);
    expect(a.more.map(x => x.key)).toEqual(['withdraw']);
  });

  it('requires a note to approve when the level does, and for every refusal', () => {
    const strict = level({requireComment: true});
    const d = details({levels: [strict], actions: {...NONE, approve: true, stageId: 's1'}});
    const approve = availableActions(d).primary[0]!;
    expect(approve.note).toBe('required');
    const input = {note: '  ', checked: [], target: null};
    expect(validateAction(approve, input, strict)).toContain('required');
    for (const key of ['reject', 'requestChanges', 'requestProof', 'cancel', 'escalate', 'override'] as const) {
      expect(validateAction(actionDef(key), input, null)).not.toBeNull();
    }
    expect(validateAction(actionDef('withdraw'), input, null)).toBeNull();
  });

  it('blocks approval until the required review points are confirmed', () => {
    const l = level({reviewChecklist: [{id: 'c1', label: 'Budget'}, {id: 'c2', label: 'Extra', required: false}]});
    expect(validateAction(actionDef('approve'), {note: '', checked: [], target: null}, l)).toContain('Budget');
    expect(validateAction(actionDef('approve'), {note: '', checked: ['c1'], target: null}, l)).toBeNull();
  });

  it('needs a person to delegate or reassign', () => {
    expect(validateAction(actionDef('delegate'), {note: 'away', checked: [], target: null}, null)).toBe('Choose a person.');
  });
});

describe('refused and failed writes', () => {
  it('treats a lost connection as an unknown outcome and never as success or queued', () => {
    const f = classifyFailure(failure(0, undefined, true));
    expect(f).toMatchObject({kind: 'unknown_outcome', refetch: true});
    expect(f.message).toContain('Nothing is queued');
  });

  it('treats a server error the same way', () => {
    expect(classifyFailure(failure(502)).kind).toBe('unknown_outcome');
  });

  it.each([
    [409, 'APPROVAL_ALREADY_RESOLVED', 'conflict'],
    [409, 'ALREADY_RESPONDED', 'conflict'],
    [409, 'NOT_AWAITING_REVIEW', 'conflict'],
    [403, 'APPROVER_NOT_ELIGIBLE', 'denied'],
    [403, 'REAUTH_REQUIRED', 'reauth'],
    [404, 'APPROVAL_NOT_FOUND', 'gone'],
    [401, undefined, 'session'],
    [400, 'REJECTION_REASON_REQUIRED', 'invalid'],
  ])('classifies %s %s as %s', (status, code, kind) => {
    expect(classifyFailure(failure(status as number, code as string | undefined)).kind).toBe(kind);
  });
});

describe('presentation', () => {
  it('never calls an unreached level of a closed request upcoming', () => {
    expect(levelState({status: 'UPCOMING'}, 'IN_REVIEW').label).toBe('Upcoming');
    expect(levelState({status: 'UPCOMING'}, 'REJECTED').label).toBe('Not reached');
    expect(levelState({status: 'SKIPPED'}, 'APPROVED').label).toBe('Not needed');
    expect(levelState({status: 'ACTIVE'}, 'IN_REVIEW').phase).toBe('current');
  });

  it('shows deadlines only while the request can still move', () => {
    const now = Date.parse('2026-01-02T00:00:00Z');
    expect(deadlineText('2026-01-01T00:00:00Z', 'IN_REVIEW', now)).toEqual({text: '1d overdue', late: true});
    expect(deadlineText('2026-01-01T00:00:00Z', 'APPROVED', now)).toBeNull();
    expect(fromDate('', now)).toBeUndefined();
    expect(fromDate('7', now)).toBe('2025-12-26T00:00:00.000Z');
  });

  it('says who a request waits on only from what the server disclosed', () => {
    const item = {status: 'IN_REVIEW', currentStage: 1, totalStages: 2, canDecide: false, currentApprovers: []} as unknown as ApprovalInboxItem;
    expect(stageLine(item)).toBe('Level 1 of 2');
    expect(stageLine({...item, canDecide: true})).toBe('Level 1 of 2 · Waiting on you');
  });

  it('adds the Blocked and All views only with the matching permission', () => {
    expect(moreViews(undefined).map(v => v.key)).not.toContain('ALL');
    const keys = moreViews({viewDepartment: true, reassign: true}).map(v => v.key);
    expect(keys).toEqual(expect.arrayContaining(['ALL', 'BLOCKED']));
  });

  it('describes held changes per type and never dumps unknown payloads', () => {
    const lookups = {statusName: () => 'Done', personName: () => null};
    const task = {status: {name: 'To do'}, assignments: []};
    expect(proposedChange(details({task, pendingChange: {type: 'STATUS', statusId: 'x'}}), lookups)?.rows[0]).toEqual({label: 'Status', before: 'To do', after: 'Done'});
    expect(proposedChange(details({task, pendingChange: {type: 'ASSIGN', userIds: ['u1', 'u2']}}), lookups)?.rows[0]).toEqual({label: 'Assignees added', before: 'Unassigned', after: '2 people'});
    const unknown = proposedChange(details({pendingChange: {type: 'BUDGET', secret: 42}}), lookups);
    expect(unknown?.rows).toEqual([]);
    expect(JSON.stringify(unknown)).not.toContain('42');
    expect(proposedChange(details(), lookups)).toBeNull();
  });
});

describe('ideas queries', () => {
  it('maps views and shelves to the server parameters', () => {
    expect(ideaQuery('review', NO_IDEA_FILTERS)).toMatchObject({scope: 'all', review: 'PENDING', sort: 'recent'});
    expect(ideaQuery('trending', NO_IDEA_FILTERS)).toMatchObject({scope: 'trending', sort: 'popular'});
    expect(ideaQuery('mine', {...NO_IDEA_FILTERS, shelf: 'archived'})).toMatchObject({scope: 'archived'});
  });

  it('never offers the converted column as a manual move', () => {
    const meta = {stages: [{id: 'a', kind: 'CAPTURED'}, {id: 'b', kind: 'PLANNED'}, {id: 'c', kind: 'CONVERTED'}]} as unknown as IdeaMeta;
    expect(moveTargets({stageId: 'a'}, meta).map(s => s.id)).toEqual(['b']);
  });
});
