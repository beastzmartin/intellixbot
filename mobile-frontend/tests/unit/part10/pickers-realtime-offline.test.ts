/**
 * Repo unit 10: picker state (incl. late answers through the real hook),
 * realtime routing, outbox allowlist and replay safety, deep links and
 * attachment path validation.
 */

const mockState = {current: 1, c: new AbortController()};
jest.mock('../../../src/features/workspaces', () => ({
  workspaceContext: {
    isCurrent: (e: number) => e === mockState.current,
    scopeSignal: () => mockState.c.signal,
    revalidate: jest.fn().mockResolvedValue(undefined),
    onScopeChange: jest.fn(() => () => undefined),
  },
  useScope: () => null,
}));
jest.mock('../../../src/session', () => ({
  sessionManager: {
    performProtectedRequest: jest.fn(),
    subscribeToSessionChanges: jest.fn(() => () => undefined),
  },
  refreshCoordinator: {getAccessToken: jest.fn(() => 'access-token-in-memory')},
}));

import {act, renderHook, waitFor} from '@testing-library/react-native';

import type {TaskDetail} from '../../../src/features/tasks/api/schemas';
import {
  LatestRequest,
  dropUnavailable,
  memberOptions,
  pageOptions,
  pickerKey,
  reconcileTaskList,
  type PickerOption,
} from '../../../src/features/tasks/collab/pickerState';
import {commentAlreadyDelivered, patchAlreadyApplied, replayTaskComment, replayTaskPatch} from '../../../src/features/tasks/collab/taskOfflineService';
import {eventTaskId, presenceNames, routeTaskEvent} from '../../../src/features/tasks/collab/taskRealtime';
import {usePickerContext} from '../../../src/features/tasks/pickers/TaskPickerFields';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {parseDeepLink} from '../../../src/infrastructure/deep-linking/deepLinkParser';
import {attachmentImageSource, fetchAttachmentText, safeAttachmentPath} from '../../../src/infrastructure/downloads/secureAttachment';
import {outboxQueue, type OutboxMutation} from '../../../src/infrastructure/offline/outboxQueue';
import {resetPersistentStorageAdapter, setPersistentStorageAdapter} from '../../../src/infrastructure/offline/storageAdapter';
import {sessionManager} from '../../../src/session';

const scope: ConfirmedScope = {
  epoch: 1,
  accountId: 'user-1',
  workspaceId: 'ws-1',
  workspaceName: 'WS',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Org',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set(),
  confirmedAt: 0,
} as unknown as ConfirmedScope;

const req = sessionManager.performProtectedRequest as jest.Mock;

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => Promise.resolve(m.get(k) ?? null),
    setItem: (k: string, v: string) => {
      m.set(k, v);
      return Promise.resolve();
    },
    removeItem: (k: string) => {
      m.delete(k);
      return Promise.resolve();
    },
    getAllKeys: () => Promise.resolve([...m.keys()]),
    multiRemove: (ks: readonly string[]) => {
      ks.forEach(k => m.delete(k));
      return Promise.resolve();
    },
  };
}

beforeEach(async () => {
  mockState.current = 1;
  mockState.c = new AbortController();
  req.mockReset();
  setPersistentStorageAdapter(memoryStorage() as unknown as Parameters<typeof setPersistentStorageAdapter>[0]);
  await outboxQueue.__resetForTests();
});
afterAll(() => resetPersistentStorageAdapter());

const ctxFor = (projectId: string | null) => ({
  workspaceTimezone: 'UTC',
  projects: [{id: 'p-1', name: 'P1'}],
  eligibleMembers: [{userId: projectId ?? 'ws-member', user: {id: 'u', displayName: projectId ?? 'Workspace member'}}],
  statuses: [],
  labels: [],
  selectedProjectContext: projectId != null ? {taskLists: [{id: `${projectId}-list`, name: 'List'}]} : null,
});

describe('picker state', () => {
  const opts: PickerOption[] = Array.from({length: 75}, (_, i) => ({id: `m${i}`, label: `Member ${i}`}));

  it('pages and searches the authorised list', () => {
    expect(pageOptions(opts, '', 1)).toMatchObject({hasMore: true, total: 75});
    expect(pageOptions(opts, '', 3).items.length).toBe(75);
    expect(pageOptions(opts, 'member 7', 1).items.map(o => o.id)).toEqual(['m7', 'm70', 'm71', 'm72', 'm73', 'm74']);
  });

  it('clears a task list that is not in the new project', () => {
    expect(reconcileTaskList('l-1', [{id: 'l-1', name: 'A'}])).toBe('l-1');
    expect(reconcileTaskList('l-1', [{id: 'l-2', name: 'B'}])).toBeNull();
    expect(reconcileTaskList('l-1', [{id: 'l-1', name: 'A', isArchived: true}])).toBeNull();
    expect(reconcileTaskList('l-1', null)).toBeNull();
  });

  it('drops ids the server no longer offers', () => {
    expect(dropUnavailable(['m1', 'gone'], opts)).toEqual(['m1']);
  });

  it('guards against late answers and resets on scope change', () => {
    const g = new LatestRequest();
    const a = g.begin('A');
    const b = g.begin('B');
    expect(g.isCurrent(a)).toBe(false);
    expect(g.isCurrent(b)).toBe(true);
    g.reset();
    expect(g.isCurrent(b)).toBe(false);
  });

  it('keys picker answers by scope and parent', () => {
    expect(pickerKey(scope, 'p-1')).not.toBe(pickerKey(scope, null));
    expect(pickerKey({...scope, workspaceId: 'ws-2'}, 'p-1')).not.toBe(pickerKey(scope, 'p-1'));
  });

  it('labels members with workload when the server sends it', () => {
    expect(memberOptions([{userId: 'u', user: {id: 'u', displayName: 'Ana'}, workloadLevel: 'HIGH', activeTaskCount: 9}])[0]?.detail).toBe('9 open · high load');
  });
});

describe('usePickerContext (real scoped query)', () => {
  it('drops a late answer for an earlier project', async () => {
    const pending: Record<string, (v: unknown) => void> = {};
    req.mockImplementation((path: string) => new Promise(r => (pending[path.includes('projectId=p-A') ? 'A' : path.includes('projectId=p-B') ? 'B' : 'none'] = r)));
    const {result, rerender} = renderHook(({pid}: {pid: string}) => usePickerContext(scope, pid, true), {initialProps: {pid: 'p-A'}});
    rerender({pid: 'p-B'});
    await act(async () => {
      pending.B?.({ok: true, status: 200, data: ctxFor('p-B')});
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    await act(async () => {
      pending.A?.({ok: true, status: 200, data: ctxFor('p-A')});
    });
    expect(result.current.data?.selectedProjectContext?.taskLists?.[0]?.id).toBe('p-B-list');
  });

  it('drops an answer that arrives after the workspace changed', async () => {
    let release: (v: unknown) => void = () => undefined;
    req.mockImplementation(() => new Promise(r => (release = r)));
    const {result} = renderHook(() => usePickerContext(scope, null, true));
    mockState.current = 2;
    await act(async () => {
      release({ok: true, status: 200, data: ctxFor(null)});
    });
    expect(result.current.data).toBeNull();
  });
});

describe('realtime routing', () => {
  it('accepts verified events for this task only', () => {
    expect(routeTaskEvent({eventType: 'comment.created', workspaceId: 'ws-1', resourceType: 'task', resourceId: 't1'}, 't1', 'ws-1')).toEqual({
      name: 'comment.created',
      refresh: ['comments', 'activity'],
    });
    expect(routeTaskEvent({eventType: 'comment.created', workspaceId: 'ws-2', resourceType: 'task', resourceId: 't1'}, 't1', 'ws-1')).toBeNull();
    expect(routeTaskEvent({eventType: 'comment.created', workspaceId: 'ws-1', resourceType: 'task', resourceId: 't2'}, 't1', 'ws-1')).toBeNull();
    expect(routeTaskEvent({eventType: 'task.secret.thing', workspaceId: 'ws-1', resourceType: 'task', resourceId: 't1'}, 't1', 'ws-1')).toBeNull();
  });

  it('finds the task id in comment-scoped and presence events', () => {
    expect(eventTaskId({eventType: 'comment.reaction.added', resourceType: 'comment', resourceId: 'c1', data: {taskId: 't1'}})).toBe('t1');
    expect(routeTaskEvent({eventType: 'task.assignee.added', resourceType: 'task', resourceId: 't1'}, 't1', 'ws-1')?.refresh).toContain('detail');
  });

  it('reads presence names and leaves out the signed-in person', () => {
    const e = {eventType: 'comment.typing.changed', data: {taskId: 't1', typingUsers: [{id: 'user-1', displayName: 'Me'}, {id: 'u2', displayName: 'Ana'}, {id: 'u3'}]}};
    expect(presenceNames(e, 'typingUsers', 'user-1')).toEqual(['Ana', 'Someone']);
    expect(presenceNames({eventType: 'task.viewers.changed', data: {viewers: 'bad'}}, 'viewers', 'user-1')).toEqual([]);
  });
});

describe('outbox allowlist', () => {
  it('queues simple field edits and merges edits made against the same version', async () => {
    await outboxQueue.enqueueTaskPatch(scope, {taskId: 't1', expectedVersion: 3, patch: {title: 'A'}});
    const merged = await outboxQueue.enqueueTaskPatch(scope, {taskId: 't1', expectedVersion: 3, patch: {priority: 'HIGH'}});
    expect(merged.payload.patch).toEqual({title: 'A', priority: 'HIGH'});
    expect(outboxQueue.getForScope(scope).length).toBe(1);
  });

  it('refuses moves, assignees and labels', async () => {
    await expect(outboxQueue.enqueueTaskPatch(scope, {taskId: 't1', expectedVersion: 3, patch: {projectId: 'p'}})).rejects.toThrow('OUTBOX_FIELD_NOT_QUEUEABLE');
    await expect(outboxQueue.enqueueTaskPatch(scope, {taskId: 't1', expectedVersion: 3, patch: {}})).rejects.toThrow();
  });

  it('keeps queued items per scope', async () => {
    await outboxQueue.enqueueTaskComment(scope, {taskId: 't1', content: 'hello'});
    expect(outboxQueue.getForScope({...scope, workspaceId: 'ws-2'})).toEqual([]);
  });
});

describe('replay safety', () => {
  const queuedAt = '2026-12-03T10:00:00.000Z';
  const comment = (over: Record<string, unknown> = {}) => ({authorId: 'user-1', content: 'hi', parentCommentId: null, createdAt: '2026-12-03T10:00:05.000Z', ...over});

  it('detects a comment that already reached the server', () => {
    expect(commentAlreadyDelivered([comment()], 'user-1', 'hi', undefined, queuedAt)).toBe(true);
    expect(commentAlreadyDelivered([comment({authorId: 'u2'})], 'user-1', 'hi', undefined, queuedAt)).toBe(false);
    expect(commentAlreadyDelivered([comment({createdAt: '2026-12-02T10:00:00.000Z'})], 'user-1', 'hi', undefined, queuedAt)).toBe(false);
  });

  it('recognises an already-applied patch, comparing instants not strings', () => {
    const fresh = {title: 'A', dueDate: '2026-12-10T00:00:00Z', priority: 'HIGH', isAllDay: true} as unknown as TaskDetail;
    expect(patchAlreadyApplied(fresh, {title: 'A', dueDate: '2026-12-10T00:00:00.000Z', hasExplicitTime: false})).toBe(true);
    expect(patchAlreadyApplied(fresh, {priority: 'LOW'})).toBe(false);
    expect(patchAlreadyApplied(fresh, {projectId: 'p'})).toBe(false);
  });

  function mutation(kind: 'task.comment' | 'task.patch', payload: object): OutboxMutation {
    return {
      localMutationId: 'm1',
      idempotencyKey: 'k1',
      accountId: 'user-1',
      workspaceId: 'ws-1',
      organizationId: 'org-1',
      queuedAt,
      status: 'syncing',
      kind,
      payload,
    } as OutboxMutation;
  }

  it('does not post a comment twice', async () => {
    req.mockResolvedValueOnce({ok: true, status: 200, data: [{id: 'c1', ...comment()}]});
    const r = await replayTaskComment(scope, mutation('task.comment', {taskId: 't1', content: 'hi'}));
    expect(r.outcome).toBe('succeeded');
    expect(req).toHaveBeenCalledTimes(1); // only the read
  });

  it('posts a comment that is not on the server yet', async () => {
    req.mockResolvedValueOnce({ok: true, status: 200, data: []});
    req.mockResolvedValueOnce({ok: true, status: 201, data: {id: 'c2', authorId: 'user-1', content: 'hi', createdAt: queuedAt}});
    const r = await replayTaskComment(scope, mutation('task.comment', {taskId: 't1', content: 'hi'}));
    expect(r.outcome).toBe('succeeded');
    expect(req.mock.calls[1]?.[1]).toMatchObject({method: 'POST', body: {content: 'hi'}});
  });

  it('turns a version change into a conflict instead of overwriting', async () => {
    req.mockResolvedValueOnce({ok: true, status: 200, data: {id: 't1', workspaceId: 'ws-1', title: 'Theirs', version: 5}});
    const r = await replayTaskPatch(scope, mutation('task.patch', {taskId: 't1', expectedVersion: 4, patch: {title: 'Mine'}}));
    expect(r).toMatchObject({outcome: 'conflict', code: 'TASK_VERSION_CONFLICT'});
    expect(req).toHaveBeenCalledTimes(1);
  });

  it('replays with the original expectedVersion when the task is unchanged', async () => {
    req.mockResolvedValueOnce({ok: true, status: 200, data: {id: 't1', workspaceId: 'ws-1', title: 'Old', version: 4}});
    req.mockResolvedValueOnce({ok: true, status: 200, data: {id: 't1', version: 5}});
    const r = await replayTaskPatch(scope, mutation('task.patch', {taskId: 't1', expectedVersion: 4, patch: {title: 'Mine'}}));
    expect(r.outcome).toBe('succeeded');
    expect(req.mock.calls[1]?.[1]).toMatchObject({method: 'PATCH', body: {title: 'Mine', expectedVersion: 4}});
  });

  it('retries later when the network is down', async () => {
    req.mockResolvedValueOnce({ok: false, status: 0, isNetworkError: true, isCancelled: false, problem: {type: 'about:blank', title: 'x', status: 0}});
    expect((await replayTaskComment(scope, mutation('task.comment', {taskId: 't1', content: 'hi'}))).outcome).toBe('retry_later');
  });
});

describe('deep links', () => {
  it('opens a task tab and refuses unknown sub-routes', () => {
    expect(parseDeepLink('atmp://workspaces/ws-1/tasks/t-1/comments')).toEqual({kind: 'task', workspaceId: 'ws-1', taskId: 't-1', tab: 'comments'});
    expect(parseDeepLink('https://app.atmp.io/tasks/t-1/files')).toEqual({kind: 'task', workspaceId: undefined, taskId: 't-1', tab: 'files'});
    expect(parseDeepLink('atmp://tasks/t-1')).toEqual({kind: 'task', workspaceId: undefined, taskId: 't-1'});
    expect(parseDeepLink('atmp://tasks/t-1/delete')).toBeNull();
  });
});

describe('secure attachment access', () => {
  it('builds the path only from a safe id', () => {
    expect(safeAttachmentPath('att_123-abc', true)).toBe('/attachments/att_123-abc/download?inline=1');
    expect(safeAttachmentPath('../../users', false)).toBeNull();
    expect(safeAttachmentPath('a?x=1', false)).toBeNull();
  });

  it('puts the token only in the request header for images', () => {
    const src = attachmentImageSource('att1');
    expect(src.ok && src.source.headers.Authorization).toBe('Bearer access-token-in-memory');
    expect(src.ok && src.source.uri).not.toContain('token');
  });

  it('refuses a mismatched content type and oversize text', async () => {
    const res = (type: string, len: string, body = 'x') =>
      ({ok: true, status: 200, headers: {get: (h: string) => (h === 'content-type' ? type : len)}, text: () => Promise.resolve(body)}) as unknown as Response;
    expect((await fetchAttachmentText('att1', 'text/plain', () => Promise.resolve(res('text/html', '1')))).ok).toBe(false);
    expect((await fetchAttachmentText('att1', 'text/plain', () => Promise.resolve(res('text/plain', String(10 * 1024 * 1024))))).ok).toBe(false);
    expect(await fetchAttachmentText('att1', 'text/plain', () => Promise.resolve(res('text/plain; charset=utf-8', '5', 'hello')))).toEqual({ok: true, text: 'hello'});
    expect((await fetchAttachmentText('att1', 'text/plain', () => Promise.reject(new Error('offline')))).ok).toBe(false);
  });
});
