/**
 * Repo unit 10: edit diffs, save sequencing, conflict recovery and partial rollback.
 */
import type {ApiResult} from '../../../src/api/client';
import type {TaskDetail} from '../../../src/features/tasks/api/schemas';
import {
  buildEditPatch,
  buildMoveRequest,
  describeConflict,
  diffSets,
  isSimpleFieldPatch,
  reapplyOnFresh,
  rollbackFailed,
  snapshotFromDetail,
  validateDraft,
  type EditableFields,
} from '../../../src/features/tasks/editor/editDiff';
import {hasChanges, mapFieldIssues, saveTaskEdit, type EditSaveDeps} from '../../../src/features/tasks/editor/editSave';

const base: EditableFields = {
  title: 'Draft brief',
  description: 'Old text',
  priority: 'MEDIUM',
  statusId: 'st-open',
  dueDate: '2026-12-10T00:00:00.000Z',
  isAllDay: true,
  dueTimezone: 'Asia/Kolkata',
  startDate: null,
  estimatedMinutes: 30,
  projectId: 'p-1',
  taskListId: 'l-1',
};

const ok = <T>(data: T): Promise<{result: ApiResult<T>; stillCurrent: boolean}> =>
  Promise.resolve({result: {ok: true, status: 200, data}, stillCurrent: true});
const fail = (status: number, extra: Record<string, unknown> = {}, isNetworkError = false): Promise<{result: ApiResult<unknown>; stillCurrent: boolean}> =>
  Promise.resolve({
    result: {ok: false, status, isNetworkError, isCancelled: false, problem: {type: 'about:blank', title: 'x', status, detail: `failed ${status}`, ...extra}},
    stillCurrent: true,
  });

function deps(over: Partial<EditSaveDeps> = {}): EditSaveDeps & {calls: string[]} {
  const calls: string[] = [];
  const d: EditSaveDeps = {
    patch: jest.fn((p, v) => {
      calls.push(`patch:${Object.keys(p).sort().join(',')}@${v}`);
      return ok({id: 't'});
    }),
    move: jest.fn(b => {
      calls.push(`move:${JSON.stringify(b)}`);
      return ok({id: 't'});
    }),
    addAssignees: jest.fn(ids => {
      calls.push(`add:${ids.join(',')}`);
      return ok([]);
    }),
    removeAssignee: jest.fn(id => {
      calls.push(`remove:${id}`);
      return ok({});
    }),
    setLabels: jest.fn(ids => {
      calls.push(`labels:${ids.join(',')}`);
      return ok({});
    }),
    ...over,
  };
  return Object.assign(d, {calls});
}

describe('buildEditPatch', () => {
  it('sends nothing when nothing changed, including whitespace-only title edits', () => {
    expect(buildEditPatch(base, {...base})).toEqual({});
    expect(buildEditPatch(base, {...base, title: '  Draft brief '})).toEqual({});
  });

  it('distinguishes clearing a field from leaving it untouched', () => {
    const patch = buildEditPatch(base, {...base, description: '   ', estimatedMinutes: null});
    expect(patch).toEqual({description: '', estimatedMinutes: null});
    expect('title' in patch).toBe(false);
  });

  it('clearing the due date sends null without stale time fields', () => {
    expect(buildEditPatch(base, {...base, dueDate: null})).toEqual({dueDate: null});
  });

  it('sends the whole due-date group when any part changes', () => {
    expect(buildEditPatch(base, {...base, isAllDay: false, dueDate: '2026-12-10T09:30:00.000Z'})).toEqual({
      dueDate: '2026-12-10T09:30:00.000Z',
      isAllDay: false,
      hasExplicitTime: true,
      dueTimezone: 'Asia/Kolkata',
    });
  });

  it('never patches project or task list (moves go to /move)', () => {
    const patch = buildEditPatch(base, {...base, projectId: 'p-2', taskListId: null});
    expect(patch).toEqual({});
  });

  it('priority cleared becomes NONE, a value the DTO accepts', () => {
    expect(buildEditPatch(base, {...base, priority: null})).toEqual({priority: 'NONE'});
  });

  it('marks only simple-field patches as queueable', () => {
    expect(isSimpleFieldPatch({title: 'x', hasExplicitTime: true})).toBe(true);
    expect(isSimpleFieldPatch({projectId: 'p'})).toBe(false);
    expect(isSimpleFieldPatch({})).toBe(false);
  });
});

describe('buildMoveRequest', () => {
  it('returns null when project and list are unchanged', () => {
    expect(buildMoveRequest(base, {...base, title: 'x'})).toBeNull();
  });
  it('moves project and list together', () => {
    expect(buildMoveRequest(base, {...base, projectId: 'p-2', taskListId: 'l-9'})).toEqual({targetProjectId: 'p-2', targetTaskListId: 'l-9'});
  });
  it('detaches when the project is cleared', () => {
    expect(buildMoveRequest(base, {...base, projectId: null, taskListId: null})).toEqual({detachFromProject: true});
  });
});

describe('validateDraft', () => {
  it('requires a title and a whole-minute estimate', () => {
    expect(validateDraft({...base, title: ' '}).map(i => i.field)).toEqual(['title']);
    expect(validateDraft({...base, estimatedMinutes: Number.NaN}).map(i => i.field)).toEqual(['estimatedMinutes']);
    expect(validateDraft({...base, title: 'x'.repeat(256)})[0]?.field).toBe('title');
  });
});

describe('conflict recovery', () => {
  const draft = {...base, title: 'Mine', priority: 'HIGH'};
  const fresh = {...base, title: 'Theirs', description: 'Their text'};

  it('describes mine, theirs and overlapping fields', () => {
    expect(describeConflict(base, draft, fresh)).toEqual({
      mine: ['title', 'priority'],
      theirs: ['title', 'description'],
      overlapping: ['title'],
    });
  });

  it('reapplies only my changed fields on top of the fresh record', () => {
    const next = reapplyOnFresh(base, draft, fresh);
    expect(next).toEqual({...fresh, title: 'Mine', priority: 'HIGH'});
    expect(next.description).toBe('Their text');
  });
});

describe('set diffs and rollback', () => {
  it('rolls back only the failed parts', () => {
    const d = diffSets(['a', 'b'], ['b', 'c', 'd']);
    expect(d).toEqual({add: ['c', 'd'], remove: ['a']});
    expect(rollbackFailed(['b', 'c', 'd'], d, {add: ['d'], remove: []}).sort()).toEqual(['b', 'c']);
    expect(rollbackFailed(['b', 'c', 'd'], d, {add: [], remove: ['a']}).sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('saveTaskEdit', () => {
  const input = {
    base,
    draft: {...base, title: 'New title', projectId: 'p-2', taskListId: null},
    version: 7,
    baseAssignees: ['u1'],
    draftAssignees: ['u2'],
    baseLabels: ['L1'],
    draftLabels: ['L1', 'L2'],
  };

  it('runs fields → move → assignees → labels in order with expectedVersion', async () => {
    const d = deps();
    const out = await saveTaskEdit(d, input);
    expect(d.calls).toEqual(['patch:title@7', 'move:{"targetProjectId":"p-2","targetTaskListId":null}', 'add:u2', 'remove:u1', 'labels:L1,L2']);
    expect(out.failures).toEqual([]);
    expect(out.succeeded).toEqual(['fields', 'move', 'assignees', 'labels']);
  });

  it('stops after a 409 and sends nothing else', async () => {
    const d = deps({patch: () => fail(409, {code: 'TASK_VERSION_CONFLICT'})});
    const out = await saveTaskEdit(d, input);
    // The backend filter does not forward currentVersion; the sheet re-reads the task instead.
    expect(out.conflict).toEqual({currentVersion: null, message: 'failed 409'});
    expect(d.move).not.toHaveBeenCalled();
    expect(d.addAssignees).not.toHaveBeenCalled();
    expect(out.assigneesAfter).toEqual(['u1']);
  });

  it('uses a forwarded currentVersion extension when present', async () => {
    const d = deps({patch: () => fail(409, {code: 'TASK_VERSION_CONFLICT', extensions: {currentVersion: 9}})});
    expect((await saveTaskEdit(d, input)).conflict?.currentVersion).toBe(9);
  });

  it('keeps going after a field failure and maps field issues inline', async () => {
    const d = deps({patch: () => fail(400, {fieldIssues: [{field: 'title', code: 'TOO_LONG', message: 'Too long'}, {field: 'weird', code: 'X', message: 'Other'}]})});
    const out = await saveTaskEdit(d, input);
    expect(out.failures.map(f => f.step)).toEqual(['fields']);
    expect(out.fieldIssues).toEqual([
      {field: 'title', message: 'Too long'},
      {field: 'other', message: 'Other'},
    ]);
    expect(out.succeeded).toEqual(['move', 'assignees', 'labels']);
  });

  it('rolls back only a failed assignee removal', async () => {
    const d = deps({removeAssignee: () => fail(403, {code: 'FORBIDDEN'})});
    const out = await saveTaskEdit(d, {...input, draft: input.base});
    expect(out.assigneesAfter.sort()).toEqual(['u1', 'u2']);
    expect(out.failures[0]?.message).toBe('failed 403');
  });

  it('restores the base labels when the label PUT fails', async () => {
    const d = deps({setLabels: () => fail(0, {}, true)});
    const out = await saveTaskEdit(d, {...input, draft: input.base, draftAssignees: ['u1']});
    expect(out.labelsAfter).toEqual(['L1']);
    expect(out.failures[0]?.message).toMatch(/No connection/);
  });

  it('abandons quietly when the workspace changed mid-save', async () => {
    const d = deps({patch: () => Promise.resolve({result: {ok: true, status: 200, data: {}}, stillCurrent: false})});
    const out = await saveTaskEdit(d, input);
    expect(out.abandoned).toBe(true);
    expect(d.move).not.toHaveBeenCalled();
  });

  it('hasChanges sees every kind of change', () => {
    const none = {base, draft: base, version: 1, baseAssignees: ['a'], draftAssignees: ['a'], baseLabels: [], draftLabels: []};
    expect(hasChanges(none)).toBe(false);
    expect(hasChanges({...none, draftAssignees: ['b']})).toBe(true);
    expect(hasChanges({...none, draftLabels: ['x']})).toBe(true);
    expect(hasChanges({...none, draft: {...base, taskListId: 'l-2'}})).toBe(true);
  });

  it('mapFieldIssues folds DTO aliases onto editor fields', () => {
    expect(mapFieldIssues([{field: 'targetProjectId', code: 'X', message: 'm'}])).toEqual([{field: 'projectId', message: 'm'}]);
    expect(mapFieldIssues(undefined)).toEqual([]);
  });
});

describe('snapshotFromDetail', () => {
  it('reads status and project from nested objects when flat ids are missing', () => {
    const detail = {
      id: 't',
      workspaceId: 'w',
      title: 'T',
      version: 3,
      status: {id: 'st', name: 'Open', category: 'ACTIVE'},
      project: {id: 'p', name: 'P'},
      taskList: {id: 'l', name: 'L'},
    } as unknown as TaskDetail;
    const snap = snapshotFromDetail(detail);
    expect(snap.statusId).toBe('st');
    expect(snap.projectId).toBe('p');
    expect(snap.taskListId).toBe('l');
    expect(snap.isAllDay).toBe(true);
  });
});
