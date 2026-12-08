import {act, renderHook, waitFor} from '@testing-library/react-native';
import {z} from 'zod';

// --- useScopedQuery stub: each test sets what the live query returns.
const mockLive = {
  status: 'ready' as string,
  data: null as unknown,
  error: null as string | null,
  refreshing: false,
  refresh: jest.fn(),
};
jest.mock('../../../src/api/scoped', () => ({
  useScopedQuery: () => mockLive,
  scopedRead: jest.fn(),
  scopedWrite: jest.fn(),
}));

const mockCheckIn = jest.fn();
jest.mock('../../../src/features/attendance/api', () => {
  const actual = jest.requireActual('../../../src/features/attendance/api');
  return {...actual, checkIn: (...a: unknown[]) => mockCheckIn(...a), checkOut: jest.fn()};
});
let mockOnline = true;
jest.mock('../../../src/infrastructure/offline/useConnectivity', () => ({
  useIsOnline: () => mockOnline,
}));

import {useTodayAttendance} from '../../../src/features/attendance/useTodayAttendance';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {writeScopedCache} from '../../../src/infrastructure/offline/cacheStore';
import {outboxQueue} from '../../../src/infrastructure/offline/outboxQueue';
import {
  resetPersistentStorageAdapter,
  setPersistentStorageAdapter,
} from '../../../src/infrastructure/offline/storageAdapter';
import {useCachedScopedQuery} from '../../../src/infrastructure/offline/useCachedScopedQuery';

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
};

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
  setPersistentStorageAdapter(memoryStorage() as unknown as Parameters<typeof setPersistentStorageAdapter>[0]);
  await outboxQueue.__resetForTests();
  mockOnline = true;
  mockLive.status = 'ready';
  mockLive.data = [];
  mockLive.error = null;
  mockLive.refresh = jest.fn();
  mockCheckIn.mockReset();
});
afterAll(() => resetPersistentStorageAdapter());

describe('useTodayAttendance', () => {
  it('sends one check-in for rapid repeated taps and reconciles afterwards', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    mockCheckIn.mockReturnValue(new Promise(r => (resolve = r)));
    const {result} = renderHook(() => useTodayAttendance(scope, true));
    await act(async () => {
      void result.current.act('in');
      void result.current.act('in');
      void result.current.act('in');
    });
    expect(mockCheckIn).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve({result: {ok: true, status: 200, data: {}}, stillCurrent: true});
    });
    expect(mockLive.refresh).toHaveBeenCalledTimes(1);
    expect(result.current.notice).toEqual({kind: 'success', text: 'Checked in.'});
  });

  it('treats the server’s "already checked in" as information and still reconciles', async () => {
    mockCheckIn.mockResolvedValue({
      result: {ok: false, status: 400, isNetworkError: false, isCancelled: false, problem: {type: 'x', title: 'x', status: 400, detail: 'You have already checked in today.'}},
      stillCurrent: true,
    });
    const {result} = renderHook(() => useTodayAttendance(scope, true));
    await act(async () => {
      await result.current.act('in');
    });
    expect(result.current.notice?.kind).toBe('info');
    expect(mockLive.refresh).toHaveBeenCalled();
  });

  it('does not retry after a lost connection', async () => {
    mockCheckIn.mockResolvedValue({
      result: {ok: false, status: 0, isNetworkError: true, isCancelled: false, problem: {type: 'x', title: 'x', status: 0}},
      stillCurrent: true,
    });
    const {result} = renderHook(() => useTodayAttendance(scope, true));
    await act(async () => {
      await result.current.act('in');
    });
    expect(mockCheckIn).toHaveBeenCalledTimes(1);
    expect(result.current.notice?.kind).toBe('error');
    expect(result.current.queuedOfflineCount).toBe(1);
    expect(mockLive.refresh).toHaveBeenCalledTimes(1);
  });

  it('queues punch with info notice when intentionally offline', async () => {
    mockOnline = false;
    const {result} = renderHook(() => useTodayAttendance(scope, true));
    await act(async () => {
      await result.current.act('in', {workMode: 'FIELD'});
    });
    expect(mockCheckIn).not.toHaveBeenCalled();
    expect(result.current.notice?.kind).toBe('info');
    expect(result.current.queuedOfflineCount).toBe(1);
  });

  it('surfaces queued, conflicted, and rejected offline entries cleanly without hiding failures', async () => {
    await outboxQueue.enqueueAttendancePunch(scope, {
      eventType: 'CHECK_IN',
      occurredAt: '2026-12-06T09:00:00.000Z',
      clientEventId: 'cli-queued-1',
    });
    const failed = await outboxQueue.enqueueAttendancePunch(scope, {
      eventType: 'CHECK_OUT',
      occurredAt: '2026-12-06T12:00:00.000Z',
      clientEventId: 'cli-failed-1',
    });
    await outboxQueue.updateStatus(failed.localMutationId, 'failed', {
      lastError: 'Geofence mismatch (640m > 200m)',
    });
    const conflicted = await outboxQueue.enqueueAttendancePunch(scope, {
      eventType: 'CHECK_IN',
      occurredAt: '2026-12-06T13:00:00.000Z',
      clientEventId: 'cli-conflict-1',
    });
    await outboxQueue.updateStatus(conflicted.localMutationId, 'conflict', {
      conflictCode: 'ALREADY_CHECKED_IN',
      lastError: 'Already checked in on server',
    });

    const {result} = renderHook(() => useTodayAttendance(scope, true));
    await waitFor(() => {
      expect(result.current.queuedOfflineCount).toBe(1);
      expect(result.current.rejectedOfflineCount).toBe(1);
      expect(result.current.conflictCount).toBe(1);
      expect(result.current.offlineFailureMessage).toContain('Geofence mismatch');
      expect(result.current.offlinePunches).toHaveLength(3);
    });

    await act(async () => {
      await result.current.discardOfflinePunch(failed.localMutationId);
    });
    await waitFor(() => {
      expect(result.current.rejectedOfflineCount).toBe(0);
      expect(result.current.offlinePunches).toHaveLength(2);
    });
  });

  it('preserves identical idempotencyKey when network transport fails and punch moves to outbox', async () => {
    mockCheckIn.mockResolvedValue({
      result: {ok: false, status: 0, isNetworkError: true, isCancelled: false, problem: {type: 'x', title: 'x', status: 0}},
      stillCurrent: true,
    });
    const {result} = renderHook(() => useTodayAttendance(scope, true));
    await act(async () => {
      await result.current.act('in', {idempotencyKey: 'shared-idem-777', isMocked: false, workMode: 'ON_SITE'});
    });
    expect(mockCheckIn).toHaveBeenCalledTimes(1);
    expect(result.current.offlinePunches[0]?.idempotencyKey).toBe('shared-idem-777');
    expect(result.current.offlinePunches[0]?.payload.isMocked).toBe(false);
  });
});

describe('useCachedScopedQuery', () => {
  const schema = z.object({n: z.number()});

  it('shows the saved snapshot, flagged stale, when offline with no live data', async () => {
    await writeScopedCache(scope, 'test.ns', {n: 7});
    mockLive.status = 'offline';
    mockLive.data = null;
    mockLive.error = 'You are offline.';
    const {result} = renderHook(() =>
      useCachedScopedQuery({scope, key: ['t'], enabled: true, namespace: 'test.ns', schema, load: () => Promise.resolve(null)}),
    );
    await waitFor(() => expect(result.current.data).toEqual({n: 7}));
    expect(result.current.stale).toBe(true);
    expect(result.current.syncedAt).not.toBeNull();
  });

  it('never shows another workspace’s snapshot', async () => {
    await writeScopedCache({...scope, workspaceId: 'ws-2'}, 'test.ns', {n: 9});
    mockLive.status = 'offline';
    mockLive.data = null;
    const {result} = renderHook(() =>
      useCachedScopedQuery({scope, key: ['t'], enabled: true, namespace: 'test.ns', schema, load: () => Promise.resolve(null)}),
    );
    await new Promise(r => setTimeout(r, 20));
    expect(result.current.data).toBeNull();
    expect(result.current.status).toBe('offline');
  });

  it('rejects a snapshot that no longer matches the schema', async () => {
    await writeScopedCache(scope, 'test.ns', {n: 'seven'});
    mockLive.status = 'error';
    mockLive.data = null;
    const {result} = renderHook(() =>
      useCachedScopedQuery({scope, key: ['t'], enabled: true, namespace: 'test.ns', schema, load: () => Promise.resolve(null)}),
    );
    await new Promise(r => setTimeout(r, 20));
    expect(result.current.data).toBeNull();
  });

  it('marks live data as not stale and persists it', async () => {
    mockLive.status = 'ready';
    mockLive.data = {n: 1};
    const {result} = renderHook(() =>
      useCachedScopedQuery({scope, key: ['t'], enabled: true, namespace: 'live.ns', schema, load: () => Promise.resolve(null)}),
    );
    expect(result.current.stale).toBe(false);
    expect(result.current.data).toEqual({n: 1});
  });
});
