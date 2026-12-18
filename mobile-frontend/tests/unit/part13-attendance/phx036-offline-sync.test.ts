import * as attendanceApi from '../../../src/features/attendance/api';
import {replayAttendancePunch} from '../../../src/features/attendance/attendanceOfflineService';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {outboxQueue} from '../../../src/infrastructure/offline/outboxQueue';
import {
  resetPersistentStorageAdapter,
  setPersistentStorageAdapter,
} from '../../../src/infrastructure/offline/storageAdapter';
import {offlineSyncEngine} from '../../../src/infrastructure/offline/syncEngine';

const scopeUserA_Ws1: ConfirmedScope = {
  epoch: 1,
  accountId: 'acc-a',
  workspaceId: 'ws-1',
  workspaceName: 'Workspace 1',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Org 1',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set(['ATTENDANCE_CREATE', 'ATTENDANCE_VIEW']),
  confirmedAt: 0,
};

const scopeUserA_Ws2: ConfirmedScope = {
  ...scopeUserA_Ws1,
  epoch: 2,
  workspaceId: 'ws-2',
  workspaceName: 'Workspace 2',
};

const scopeUserB_Ws1: ConfirmedScope = {
  ...scopeUserA_Ws1,
  epoch: 3,
  accountId: 'acc-b',
};

function makeMemStorage() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k: string): Promise<string | null> => Promise.resolve(store.get(k) ?? null),
    setItem: (k: string, v: string): Promise<void> => {
      store.set(k, v);
      return Promise.resolve();
    },
    removeItem: (k: string): Promise<void> => {
      store.delete(k);
      return Promise.resolve();
    },
    getAllKeys: (): Promise<readonly string[]> => Promise.resolve([...store.keys()]),
    multiRemove: (keys: readonly string[]): Promise<void> => {
      for (const k of keys) {
        store.delete(k);
      }
      return Promise.resolve();
    },
  };
}

describe('PHX-036 Attendance Offline Synchronization (OFF-01..OFF-12)', () => {
  let mem: ReturnType<typeof makeMemStorage>;

  beforeEach(async () => {
    mem = makeMemStorage();
    setPersistentStorageAdapter(mem);
    await outboxQueue.__resetForTests();
    offlineSyncEngine.configure({
      revalidator: async () => true,
      canExecuteKind: () => true,
      executor: async () => ({outcome: 'failed', message: 'unused'}),
    });
    offlineSyncEngine.registerKind('attendance.punch', replayAttendancePunch);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    resetPersistentStorageAdapter();
  });

  it('OFF-01 & storage failure safety: persists original identity + timestamp and never claims queued if storage fails', async () => {
    const fixedTime = '2026-12-09T09:15:30.000Z';
    const created = await outboxQueue.enqueueAttendancePunch(
      scopeUserA_Ws1,
      {
        eventType: 'CHECK_IN',
        occurredAt: fixedTime,
        clientEventId: 'cli-off-1',
        workMode: 'ON_SITE',
      },
      {idempotencyKey: 'idem-off-1'},
    );

    // Repeating same client identity in queue reuses the persisted entry rather than duplicating
    const deduped = await outboxQueue.enqueueAttendancePunch(
      scopeUserA_Ws1,
      {
        eventType: 'CHECK_IN',
        occurredAt: '2026-12-09T09:16:00.000Z',
        clientEventId: 'cli-off-1',
        workMode: 'ON_SITE',
      },
      {idempotencyKey: 'idem-off-1'},
    );
    expect(deduped.localMutationId).toBe(created.localMutationId);
    expect(deduped.payload.occurredAt).toBe(fixedTime);

    // Simulate persistent storage failure
    setPersistentStorageAdapter({
      ...mem,
      setItem: () => Promise.reject(new Error('DISK_FULL')),
    });
    await expect(
      outboxQueue.enqueueAttendancePunch(
        scopeUserA_Ws1,
        {
          eventType: 'CHECK_OUT',
          occurredAt: '2026-12-09T18:00:00.000Z',
          clientEventId: 'cli-disk-full',
        },
        {idempotencyKey: 'idem-disk-full'},
      ),
    ).rejects.toThrow('DISK_FULL');

    // Memory state remains unpolluted (only the first persisted entry exists)
    expect(outboxQueue.getForScope(scopeUserA_Ws1)).toHaveLength(1);
  });

  it('OFF-02 & OFF-10: recovers queued entries and interrupted syncing items across app restart preserving occurredAt', async () => {
    const occurredAt = '2026-12-09T03:45:00.000Z';
    const item = await outboxQueue.enqueueAttendancePunch(
      scopeUserA_Ws1,
      {
        eventType: 'CHECK_IN',
        occurredAt,
        clientEventId: 'cli-restart-1',
        workMode: 'FIELD',
      },
      {idempotencyKey: 'idem-restart-1'},
    );
    await outboxQueue.updateStatus(item.localMutationId, 'syncing');

    let loadPromise: Promise<unknown> | undefined;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const storageMod = require('../../../src/infrastructure/offline/storageAdapter');
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const outboxMod = require('../../../src/infrastructure/offline/outboxQueue');
      storageMod.setPersistentStorageAdapter(mem);
      loadPromise = outboxMod.outboxQueue.ensureLoaded().then(() => {
        const recovered = outboxMod.outboxQueue.getForScope(scopeUserA_Ws1);
        expect(recovered).toHaveLength(1);
        expect(recovered[0]?.status).toBe('queued');
        expect(recovered[0]?.idempotencyKey).toBe('idem-restart-1');
        expect(recovered[0]?.kind === 'attendance.punch' && recovered[0]?.payload.occurredAt).toBe(occurredAt);
      });
    });
    await loadPromise;
  });

  it('OFF-03, OFF-05 & runtime crash recovery: survives thrown executor error and deduplicates lost-response retries', async () => {
    await outboxQueue.enqueueAttendancePunch(
      scopeUserA_Ws1,
      {
        eventType: 'CHECK_IN',
        occurredAt: '2026-12-09T09:00:00.000Z',
        clientEventId: 'cli-lost-1',
      },
      {idempotencyKey: 'idem-lost-1'},
    );

    const syncSpy = jest
      .spyOn(attendanceApi, 'syncOfflineAttendance')
      .mockRejectedValueOnce(new Error('UNEXPECTED_IPC_DROP'))
      .mockResolvedValueOnce({
        stillCurrent: true,
        result: {
          ok: false,
          status: 0,
          isNetworkError: true,
          isCancelled: false,
          problem: {type: 'about:blank', title: 'Lost response', detail: 'Timed out after server commit', status: 0},
        },
      })
      .mockResolvedValueOnce({
        stillCurrent: true,
        result: {
          ok: true,
          status: 200,
          data: {
            total: 1,
            syncedCount: 1,
            conflictCount: 0,
            outcomes: [
              {
                idempotencyKey: 'idem-lost-1',
                eventType: 'CHECK_IN',
                outcome: 'DUPLICATE_IDEMPOTENT',
                dateKey: '2026-12-09',
                verificationStatus: 'PENDING',
              },
            ],
          },
        },
      });

    // 1. Thrown executor error recovers from 'syncing' back to 'queued'
    await offlineSyncEngine.flushScope(scopeUserA_Ws1, {ignoreBackoff: true});
    expect(outboxQueue.getForScope(scopeUserA_Ws1)[0]?.status).toBe('queued');

    // 2. Network error after commit keeps same idempotencyKey
    await offlineSyncEngine.flushScope(scopeUserA_Ws1, {ignoreBackoff: true});
    expect(outboxQueue.getForScope(scopeUserA_Ws1)[0]?.status).toBe('queued');

    // 3. Recovery retry receives DUPLICATE_IDEMPOTENT and records PENDING review receipt
    await offlineSyncEngine.flushScope(scopeUserA_Ws1, {ignoreBackoff: true});
    expect(syncSpy).toHaveBeenCalledTimes(3);
    expect(syncSpy.mock.calls[1]?.[1]?.[0]?.idempotencyKey).toBe('idem-lost-1');
    expect(syncSpy.mock.calls[2]?.[1]?.[0]?.idempotencyKey).toBe('idem-lost-1');
    expect(outboxQueue.getForScope(scopeUserA_Ws1)).toHaveLength(0);
    const receipts = outboxQueue.getReceiptsForScope(scopeUserA_Ws1);
    expect(receipts[0]?.outcome).toBe('DUPLICATE_IDEMPOTENT');
    expect(receipts[0]?.verificationStatus).toBe('PENDING');
  });

  it('OFF-06 & OFF-07: isolates Workspace A vs Workspace B and prevents cross-account exposure or clearing', async () => {
    await outboxQueue.enqueueAttendancePunch(
      scopeUserA_Ws1,
      {eventType: 'CHECK_IN', occurredAt: '2026-12-09T09:00:00.000Z', clientEventId: 'cli-a-ws1'},
      {idempotencyKey: 'idem-a-ws1'},
    );
    await outboxQueue.enqueueAttendancePunch(
      scopeUserB_Ws1,
      {eventType: 'CHECK_IN', occurredAt: '2026-12-09T09:05:00.000Z', clientEventId: 'cli-b-ws1'},
      {idempotencyKey: 'idem-b-ws1'},
    );

    const syncSpy = jest.spyOn(attendanceApi, 'syncOfflineAttendance').mockResolvedValue({
      stillCurrent: true,
      result: {
        ok: true,
        status: 200,
        data: {
          total: 1,
          syncedCount: 1,
          conflictCount: 0,
          outcomes: [{idempotencyKey: 'idem-a-ws1', eventType: 'CHECK_IN', outcome: 'SYNCED', dateKey: '2026-12-09'}],
        },
      },
    });

    // Flushing Workspace B submits nothing for User A in Workspace 1
    await offlineSyncEngine.flushScope(scopeUserA_Ws2, {ignoreBackoff: true});
    expect(syncSpy).not.toHaveBeenCalled();
    expect(outboxQueue.getForScope(scopeUserA_Ws1)).toHaveLength(1);
    expect(outboxQueue.getForScope(scopeUserB_Ws1)).toHaveLength(1);
    expect(outboxQueue.getForScope(scopeUserB_Ws1)[0]?.payload).toMatchObject({clientEventId: 'cli-b-ws1'});

    // Explicit sign-out of User B clears only User B without wiping User A's pending event
    await outboxQueue.clearForAccount('acc-b');
    expect(outboxQueue.getForScope(scopeUserB_Ws1)).toHaveLength(0);
    expect(outboxQueue.getForScope(scopeUserA_Ws1)).toHaveLength(1);
  });

  it('OFF-08: HTTP 401 pauses queue in auth_required state and resumes automatically after re-auth keeping original keys', async () => {
    await outboxQueue.enqueueAttendancePunch(
      scopeUserA_Ws1,
      {eventType: 'CHECK_IN', occurredAt: '2026-12-09T08:30:00.000Z', clientEventId: 'cli-401'},
      {idempotencyKey: 'idem-401'},
    );

    const syncSpy = jest
      .spyOn(attendanceApi, 'syncOfflineAttendance')
      .mockResolvedValueOnce({
        stillCurrent: true,
        result: {
          ok: false,
          status: 401,
          isNetworkError: false,
          isCancelled: false,
          problem: {type: 'about:blank', title: 'Unauthorized', detail: 'Refresh token expired', status: 401, code: 'TOKEN_EXPIRED'},
        },
      })
      .mockResolvedValueOnce({
        stillCurrent: true,
        result: {
          ok: true,
          status: 200,
          data: {
            total: 1,
            syncedCount: 1,
            conflictCount: 0,
            outcomes: [{idempotencyKey: 'idem-401', eventType: 'CHECK_IN', outcome: 'SYNCED', dateKey: '2026-12-09'}],
          },
        },
      });

    await offlineSyncEngine.flushScope(scopeUserA_Ws1, {ignoreBackoff: true});
    expect(outboxQueue.getForScope(scopeUserA_Ws1)[0]?.status).toBe('auth_required');
    expect(outboxQueue.getPendingForAccountCount('acc-a')).toBe(1);

    // Subsequent automatic flush does not spam requests while unauthenticated
    await offlineSyncEngine.flushScope(scopeUserA_Ws1);
    expect(syncSpy).toHaveBeenCalledTimes(1);

    // After same user re-authenticates, paused punches resume with same key and timestamp
    await outboxQueue.resumeAuthPausedForAccount('acc-a');
    expect(outboxQueue.getForScope(scopeUserA_Ws1)[0]?.status).toBe('queued');
    await offlineSyncEngine.flushScope(scopeUserA_Ws1);
    expect(syncSpy).toHaveBeenCalledTimes(2);
    expect(syncSpy.mock.calls[1]?.[1]?.[0]).toMatchObject({
      idempotencyKey: 'idem-401',
      occurredAt: '2026-12-09T08:30:00.000Z',
    });
  });

  it('OFF-09 & OFF-12: halts dependent CHECK_OUT when predecessor CHECK_IN fails and avoids infinite retries on 403/backoff', async () => {
    await outboxQueue.enqueueAttendancePunch(
      scopeUserA_Ws1,
      {eventType: 'CHECK_IN', occurredAt: '2026-12-09T09:00:00.000Z', clientEventId: 'cli-seq-in'},
      {idempotencyKey: 'idem-seq-in'},
    );
    await outboxQueue.enqueueAttendancePunch(
      scopeUserA_Ws1,
      {eventType: 'CHECK_OUT', occurredAt: '2026-12-09T18:00:00.000Z', clientEventId: 'cli-seq-out'},
      {idempotencyKey: 'idem-seq-out'},
    );

    const syncSpy = jest.spyOn(attendanceApi, 'syncOfflineAttendance').mockResolvedValueOnce({
      stillCurrent: true,
      result: {
        ok: false,
        status: 403,
        isNetworkError: false,
        isCancelled: false,
        problem: {type: 'about:blank', title: 'Forbidden', detail: 'Attendance creation permission revoked', status: 403, code: 'FORBIDDEN'},
      },
    });

    await offlineSyncEngine.flushScope(scopeUserA_Ws1, {ignoreBackoff: true});
    // Only predecessor attempted; permanent 403 stops dependent CHECK_OUT and stops auto retries
    expect(syncSpy).toHaveBeenCalledTimes(1);
    const items = outboxQueue.getForScope(scopeUserA_Ws1);
    expect(items[0]?.status).toBe('failed');
    expect(items[1]?.status).toBe('queued');

    // Subsequent flush also leaves both safe because predecessor FAILED blocks dependent punch
    await offlineSyncEngine.flushScope(scopeUserA_Ws1);
    expect(syncSpy).toHaveBeenCalledTimes(1);
  });
});
