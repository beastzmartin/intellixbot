import * as attendanceApi from '../../../src/features/attendance/api';
import {replayAttendancePunch} from '../../../src/features/attendance/attendanceOfflineService';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {clearAllOfflineStateOnSignOut, readScopedCache, writeScopedCache} from '../../../src/infrastructure/offline/cacheStore';
import {outboxQueue} from '../../../src/infrastructure/offline/outboxQueue';
import {
  resetPersistentStorageAdapter,
  setPersistentStorageAdapter,
} from '../../../src/infrastructure/offline/storageAdapter';
import {offlineSyncEngine} from '../../../src/infrastructure/offline/syncEngine';

const scope1: ConfirmedScope = {
  epoch: 1,
  accountId: 'acc-1',
  workspaceId: 'ws-1',
  workspaceName: 'Workspace 1',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Org 1',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set(),
  confirmedAt: 0,
};

const scope2: ConfirmedScope = {
  ...scope1,
  workspaceId: 'ws-2',
  workspaceName: 'Workspace 2',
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

describe('Attendance offline outbox lifecycle, breaks, expiry & logout purge', () => {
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

  it('preserves breakCategory across BREAK_START enqueue + replay and records server SyncedReceipt', async () => {
    const syncSpy = jest.spyOn(attendanceApi, 'syncOfflineAttendance').mockResolvedValue({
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
              idempotencyKey: 'idem-brk-1',
              eventType: 'BREAK_START',
              outcome: 'SYNCED',
              dateKey: '2026-12-08',
              verificationStatus: 'VERIFIED',
            },
          ],
        },
      },
    });

    await outboxQueue.enqueueAttendancePunch(
      scope1,
      {
        eventType: 'BREAK_START',
        occurredAt: '2026-12-08T12:30:00.000Z',
        clientEventId: 'cli-brk-1',
        breakCategory: 'LUNCH',
        workMode: 'ON_SITE',
      },
      {idempotencyKey: 'idem-brk-1'},
    );

    await offlineSyncEngine.flushScope(scope1);

    expect(syncSpy).toHaveBeenCalledTimes(1);
    const forwardedEvents = syncSpy.mock.calls[0]?.[1];
    expect(forwardedEvents?.[0]?.breakCategory).toBe('LUNCH');

    expect(outboxQueue.getForScope(scope1)).toHaveLength(0);
    const receipts = outboxQueue.getReceiptsForScope(scope1);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.outcome).toBe('SYNCED');
    expect(receipts[0]?.verificationStatus).toBe('VERIFIED');
  });

  it('expires stale offline attendance punches past policy window and isolates workspaces', async () => {
    const now = Date.parse('2026-12-08T18:00:00.000Z');
    await outboxQueue.enqueueAttendancePunch(
      scope1,
      {
        eventType: 'CHECK_IN',
        occurredAt: '2026-12-06T09:00:00.000Z', // 57h old
        clientEventId: 'cli-old-1',
      },
      {idempotencyKey: 'idem-old-1'},
    );
    await outboxQueue.enqueueAttendancePunch(
      scope2,
      {
        eventType: 'CHECK_IN',
        occurredAt: '2026-12-08T16:00:00.000Z', // 2h old in ws-2
        clientEventId: 'cli-fresh-2',
      },
      {idempotencyKey: 'idem-fresh-2'},
    );

    const expired = await outboxQueue.expireStaleAttendanceForScope(scope1, 24, now);
    expect(expired).toBe(1);

    const ws1Items = outboxQueue.getForScope(scope1);
    expect(ws1Items[0]?.status).toBe('expired');
    expect(ws1Items[0]?.conflictCode).toBe('OFFLINE_EVENT_EXPIRED');

    const ws2Items = outboxQueue.getForScope(scope2);
    expect(ws2Items[0]?.status).toBe('queued');
  });

  it('wipes scoped caches, offline outbox & sync receipts completely on sign-out', async () => {
    await writeScopedCache(scope1, 'attendance.today', [{id: 'rec-1'}]);
    await outboxQueue.enqueueAttendancePunch(scope1, {
      eventType: 'CHECK_IN',
      occurredAt: '2026-12-08T09:00:00.000Z',
      clientEventId: 'cli-1',
    });
    await outboxQueue.recordSyncedReceipt({
      idempotencyKey: 'idem-sync-1',
      clientEventId: 'cli-sync-1',
      eventType: 'CHECK_IN',
      occurredAt: '2026-12-08T09:00:00.000Z',
      syncedAt: '2026-12-08T09:05:00.000Z',
      outcome: 'SYNCED',
      accountId: scope1.accountId,
      workspaceId: scope1.workspaceId,
      organizationId: scope1.organizationId,
    });

    await clearAllOfflineStateOnSignOut();

    expect(await readScopedCache(scope1, 'attendance.today')).toBeNull();
    expect(mem.store.has('@atmp/offline_outbox/v1')).toBe(false);
    expect(mem.store.has('@atmp/offline_sync_receipts/v1')).toBe(false);
  });
});
