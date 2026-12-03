/**
 * Repo unit 11: accessible reorder, checklist outbox kinds and replay safety
 * (list identity / membership), review queue parsing.
 */

const mockState = {current: 1, c: new AbortController()};
jest.mock('../../../src/features/workspaces', () => ({
  workspaceContext: {
    isCurrent: (e: number) => e === mockState.current,
    scopeSignal: () => mockState.c.signal,
    revalidate: jest.fn().mockResolvedValue(undefined),
    onScopeChange: jest.fn(() => () => undefined),
  },
}));
jest.mock('../../../src/session', () => ({
  sessionManager: {performProtectedRequest: jest.fn(), subscribeToSessionChanges: jest.fn(() => () => undefined)},
}));

import {ReviewQueueSchema} from '../../../src/features/tasks/api/unit11Schemas';
import {replayChecklistReorder, replayChecklistToggle} from '../../../src/features/tasks/collab/checklistOfflineService';
import {decideReorderReplay, decideToggleReplay, moveId, sameMembers} from '../../../src/features/tasks/collab/checklistOrder';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {outboxQueue, type OutboxMutation} from '../../../src/infrastructure/offline/outboxQueue';
import {resetPersistentStorageAdapter, setPersistentStorageAdapter} from '../../../src/infrastructure/offline/storageAdapter';
import {sessionManager} from '../../../src/session';

const scope = {epoch: 1, accountId: 'u1', workspaceId: 'ws-1', organizationId: 'org-1', isPersonal: false} as unknown as ConfirmedScope;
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
  req.mockReset();
  mockState.current = 1;
  setPersistentStorageAdapter(memoryStorage() as unknown as Parameters<typeof setPersistentStorageAdapter>[0]);
  await outboxQueue.__resetForTests();
});
afterAll(() => resetPersistentStorageAdapter());

describe('accessible reorder', () => {
  it('moves one place and refuses the ends', () => {
    expect(moveId(['a', 'b', 'c'], 'b', 'up')).toEqual(['b', 'a', 'c']);
    expect(moveId(['a', 'b', 'c'], 'b', 'down')).toEqual(['a', 'c', 'b']);
    expect(moveId(['a', 'b'], 'a', 'up')).toBeNull();
    expect(moveId(['a', 'b'], 'b', 'down')).toBeNull();
    expect(moveId(['a'], 'x', 'down')).toBeNull();
  });
});

describe('replay decisions', () => {
  it('replays a reorder only for the same members', () => {
    expect(sameMembers(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(decideReorderReplay(['b', 'a'], ['a', 'b'])).toBe('send');
    expect(decideReorderReplay(['b', 'a'], ['b', 'a'])).toBe('already_done');
    expect(decideReorderReplay(['b', 'a'], ['a', 'b', 'c'])).toBe('conflict');
    expect(decideReorderReplay(['b', 'a'], ['a'])).toBe('conflict');
    expect(decideReorderReplay(['b', 'a'], null)).toBe('gone');
  });

  it('replays a toggle only when it still applies', () => {
    expect(decideToggleReplay(true, {isCompleted: false})).toBe('send');
    expect(decideToggleReplay(true, {isCompleted: true})).toBe('already_done');
    expect(decideToggleReplay(true, {isCompleted: false, isArchived: true})).toBe('gone');
    expect(decideToggleReplay(true, null)).toBe('gone');
    expect(decideToggleReplay(true, {isCompleted: false, proofRequired: true})).toBe('conflict');
    expect(decideToggleReplay(false, {isCompleted: true, proofRequired: true})).toBe('send');
  });
});

describe('outbox kinds', () => {
  it('keeps only the latest toggle per item and reorder per checklist', async () => {
    await outboxQueue.enqueueChecklistToggle(scope, {taskId: 't', checklistId: 'c', itemId: 'i', isCompleted: true});
    await outboxQueue.enqueueChecklistToggle(scope, {taskId: 't', checklistId: 'c', itemId: 'i', isCompleted: false});
    await outboxQueue.enqueueChecklistReorder(scope, {taskId: 't', checklistId: 'c', orderedItemIds: ['a', 'b']});
    await outboxQueue.enqueueChecklistReorder(scope, {taskId: 't', checklistId: 'c', orderedItemIds: ['b', 'a']});
    const items = outboxQueue.getForScope(scope);
    expect(items.length).toBe(2);
    const t = items.find(i => i.kind === 'checklist.toggle');
    expect(t?.kind === 'checklist.toggle' && t.payload.isCompleted).toBe(false);
    const r = items.find(i => i.kind === 'checklist.reorder');
    expect(r?.kind === 'checklist.reorder' && r.payload.orderedItemIds).toEqual(['b', 'a']);
  });

  it('refuses an empty reorder', async () => {
    await expect(outboxQueue.enqueueChecklistReorder(scope, {taskId: 't', checklistId: 'c', orderedItemIds: []})).rejects.toThrow();
  });
});

const list = (items: Array<{id: string; isCompleted?: boolean; isArchived?: boolean; proofRequired?: boolean}>) => ({
  ok: true,
  status: 200,
  data: [{id: 'c', title: 'C', items: items.map(i => ({title: i.id, isCompleted: false, ...i}))}],
});

function mutation(kind: 'checklist.toggle' | 'checklist.reorder', payload: object): OutboxMutation {
  return {localMutationId: 'm', idempotencyKey: 'k', accountId: 'u1', workspaceId: 'ws-1', organizationId: 'org-1', queuedAt: 'x', status: 'syncing', kind, payload} as OutboxMutation;
}

describe('replay executors re-read first', () => {
  it('sends a reorder only when the active members are unchanged', async () => {
    req.mockResolvedValueOnce(list([{id: 'a'}, {id: 'b'}, {id: 'x', isArchived: true}]));
    req.mockResolvedValueOnce({ok: true, status: 200, data: {}});
    const r = await replayChecklistReorder(scope, mutation('checklist.reorder', {taskId: 't', checklistId: 'c', orderedItemIds: ['b', 'a']}));
    expect(r.outcome).toBe('succeeded');
    expect(req.mock.calls[1]?.[1]).toMatchObject({method: 'PATCH', body: {orderedItemIds: ['b', 'a']}});
  });

  it('turns a competing change into a conflict without sending', async () => {
    req.mockResolvedValueOnce(list([{id: 'a'}, {id: 'b'}, {id: 'c2'}]));
    const r = await replayChecklistReorder(scope, mutation('checklist.reorder', {taskId: 't', checklistId: 'c', orderedItemIds: ['b', 'a']}));
    expect(r.outcome).toBe('conflict');
    expect(req).toHaveBeenCalledTimes(1);
  });

  it('treats an already-applied toggle as done and does not resend', async () => {
    req.mockResolvedValueOnce(list([{id: 'i', isCompleted: true}]));
    const r = await replayChecklistToggle(scope, mutation('checklist.toggle', {taskId: 't', checklistId: 'c', itemId: 'i', isCompleted: true}));
    expect(r.outcome).toBe('succeeded');
    expect(req).toHaveBeenCalledTimes(1);
  });

  it('will not tick an item that now needs proof', async () => {
    req.mockResolvedValueOnce(list([{id: 'i', proofRequired: true}]));
    const r = await replayChecklistToggle(scope, mutation('checklist.toggle', {taskId: 't', checklistId: 'c', itemId: 'i', isCompleted: true}));
    expect(r).toMatchObject({outcome: 'conflict'});
  });

  it('retries later when offline', async () => {
    req.mockResolvedValueOnce({ok: false, status: 0, isNetworkError: true, isCancelled: false, problem: {type: 'about:blank', title: 'x', status: 0}});
    const r = await replayChecklistToggle(scope, mutation('checklist.toggle', {taskId: 't', checklistId: 'c', itemId: 'i', isCompleted: true}));
    expect(r.outcome).toBe('retry_later');
  });
});

describe('review queue', () => {
  it('parses queue rows with task context and drops attachment storage keys', () => {
    const q = ReviewQueueSchema.parse({
      showPage: true,
      policy: {allowSelfApproval: false},
      items: [
        {
          id: 'i',
          title: 'Photo of meter',
          isCompleted: false,
          approvalStatus: 'PENDING',
          checklist: {id: 'c', title: 'Visit', task: {id: 't', taskKey: 'OPS-1', title: 'Meter check', project: {id: 'p', name: 'Ops'}}},
          submissions: [{id: 's', version: 1, proofType: 'PHOTO', status: 'SUBMITTED', submittedById: 'u', submittedAt: 'x', attachments: [{fileName: 'a.jpg', mimeType: 'image/jpeg', storageKey: 'k'}]}],
        },
      ],
    });
    expect(q.items[0]?.checklist?.task?.taskKey).toBe('OPS-1');
    expect(JSON.stringify(q)).not.toContain('storageKey');
  });
});
