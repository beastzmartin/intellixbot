/**
 * Master Prompt 05 (mobile): encrypted offline store migration, the inventory command queue, replay
 * through the sync gateway, safe discard, scan debouncing, More hub gating and contract paths.
 * Native modules (SQLCipher, camera) are not exercised here; see the device notes in the report.
 */
/// <reference types="node" />

const mockState = {current: 1, c: new AbortController()};
jest.mock('../../src/features/workspaces', () => ({
  workspaceContext: {
    isCurrent: (e: number) => e === mockState.current,
    scopeSignal: () => mockState.c.signal,
    revalidate: jest.fn().mockResolvedValue(undefined),
    onScopeChange: jest.fn(() => () => undefined),
  },
}));
jest.mock('../../src/session', () => ({
  sessionManager: {performProtectedRequest: jest.fn(), subscribeToSessionChanges: jest.fn(() => () => undefined)},
  refreshCoordinator: {getAccessToken: jest.fn(() => 'tok')},
}));
jest.mock('../../src/infrastructure/haptics/hapticsAdapter', () => ({triggerHaptic: jest.fn()}));

import * as fs from 'fs';
import * as path from 'path';

import {evaluateCapability, type CapabilityId} from '../../src/access/capabilities';
import {apiPaths} from '../../src/config/api';
import {createScanDebouncer, formatQty, isPositive, isValidQuantity, outcomeFromSyncResult, queueStatusLabel} from '../../src/features/inventory/logic';
import {discardInventoryCommand, replayInventoryCommand} from '../../src/features/inventory/offlineService';
import type {SyncResult} from '../../src/features/inventory/schemas';
import {sameModuleAccess} from '../../src/features/workspaces/contextStore';
import {buildMoreHub} from '../../src/features/workspaces/moreHub';
import type {ConfirmedScope} from '../../src/features/workspaces/types';
import {
  createSqliteKvAdapter,
  isValidKey,
  migrateIntoEncryptedStore,
  removePlaintextCopies,
  SENSITIVE_PREFIXES,
  type KvDatabase,
  type LegacyStore,
} from '../../src/infrastructure/offline/encryptedStore';
import {outboxQueue} from '../../src/infrastructure/offline/outboxQueue';
import {resetPersistentStorageAdapter, setPersistentStorageAdapter} from '../../src/infrastructure/offline/storageAdapter';
import {sessionManager} from '../../src/session';

const req = sessionManager.performProtectedRequest as jest.Mock;

function scope(over: Partial<ConfirmedScope> = {}): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'acc_1',
    workspaceId: 'ws_1',
    workspaceName: 'Green Valley',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: false,
    organizationId: null,
    organizationName: null,
    memberType: 'MEMBER',
    roleName: 'Technician',
    grants: new Set<string>(),
    enabledModules: ['tasks', 'records', 'inventory'],
    memberModuleAccess: null,
    navigationAttendanceAvailable: true,
    navigationHrmsAvailable: true,
    activeModule: 'tasks',
    confirmedAt: 0,
    ...over,
  } as ConfirmedScope;
}

/** Fake of the few SQL statements the encrypted store issues, over a Map (no native SQLite in Jest). */
function fakeDb(): KvDatabase & {kv: Map<string, string>; meta: Map<string, string>} {
  const kv = new Map<string, string>();
  const meta = new Map<string, string>();
  return {
    kv,
    meta,
    execAsync: async () => undefined,
    runAsync: async (sql: string, ...p: Array<string | number | null>) => {
      if (sql.startsWith('INSERT OR REPLACE INTO kv')) kv.set(String(p[0]), String(p[1]));
      else if (sql.startsWith('INSERT OR REPLACE INTO meta')) meta.set(String(p[0]), String(p[1]));
      else if (sql.startsWith('DELETE FROM kv')) kv.delete(String(p[0]));
      else throw new Error(`unexpected SQL ${sql}`);
      return undefined;
    },
    getFirstAsync: async <T,>(sql: string, ...p: Array<string | number | null>) => {
      if (sql.startsWith('SELECT v FROM kv')) return (kv.has(String(p[0])) ? {v: kv.get(String(p[0]))} : null) as T | null;
      if (sql.startsWith('SELECT v FROM meta')) return (meta.has(String(p[0])) ? {v: meta.get(String(p[0]))} : null) as T | null;
      throw new Error(`unexpected SQL ${sql}`);
    },
    getAllAsync: async <T,>() => [...kv.keys()].map(k => ({k})) as unknown as T[],
    withTransactionAsync: async (task: () => Promise<void>) => task(),
    closeAsync: async () => undefined,
  };
}

function legacyStore(initial: Record<string, string>): LegacyStore & {m: Map<string, string>} {
  const m = new Map(Object.entries(initial));
  return {
    m,
    getAllKeys: async () => [...m.keys()],
    multiGet: async ks => ks.map(k => [k, m.get(k) ?? null] as const),
    multiRemove: async ks => void ks.forEach(k => m.delete(k)),
  };
}

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => Promise.resolve(m.get(k) ?? null),
    setItem: (k: string, v: string) => Promise.resolve(void m.set(k, v)),
    removeItem: (k: string) => Promise.resolve(void m.delete(k)),
    getAllKeys: () => Promise.resolve([...m.keys()]),
    multiRemove: (ks: readonly string[]) => Promise.resolve(void ks.forEach(k => m.delete(k))),
  };
}

const ok = (data: unknown) => ({ok: true, status: 200, data});
const syncAnswer = (r: Partial<SyncResult>) =>
  ok({results: [{clientCommandId: 'x', commandType: 'MATERIAL_CONSUME', state: 'ACCEPTED', outcomeCode: null, message: null, replay: false, retryable: false, result: {type: 'MATERIAL_REQUEST', id: 'mr1'}, ...r}], summary: {}});

describe('encrypted offline store', () => {
  it('copies everything once, then only newer sensitive keys, and removes plain-text copies after the switch', async () => {
    const legacy = legacyStore({
      '@atmp/offline_outbox/v1': '[{"a":1}]',
      '@atmp/offline_cache/v1/acc:ws:p:x': '{"c":1}',
      '@atmp/theme': 'dark',
    });
    const db = fakeDb();
    const first = await migrateIntoEncryptedStore(legacy, db);
    expect(first.copied).toBe(3);
    expect([...first.sensitiveKeys].sort()).toEqual(['@atmp/offline_cache/v1/acc:ws:p:x', '@atmp/offline_outbox/v1']);
    expect(db.meta.size).toBe(1);
    // Nothing removed until the caller has switched stores
    expect(legacy.m.size).toBe(3);
    expect(await removePlaintextCopies(legacy, first.sensitiveKeys)).toBe(2);
    expect([...legacy.m.keys()]).toEqual(['@atmp/theme']);

    // A later run that had to stay on the old store wrote a newer outbox there: it wins on the next start.
    legacy.m.set('@atmp/offline_outbox/v1', '[{"a":2}]');
    legacy.m.set('@atmp/theme', 'light');
    const second = await migrateIntoEncryptedStore(legacy, db);
    expect(second.copied).toBe(1);
    expect(db.kv.get('@atmp/offline_outbox/v1')).toBe('[{"a":2}]');
    expect(db.kv.get('@atmp/theme')).toBe('dark'); // non-sensitive keys are not re-copied
  });

  it('marks every queue, cache, draft and location key as sensitive', () => {
    for (const k of ['@atmp/offline_outbox/v1', '@atmp/offline_sync_receipts/v1', '@atmp/location_buffer/v1/x', '@atmp/ai_drafts/v1/x']) {
      expect(SENSITIVE_PREFIXES.some(p => k.startsWith(p))).toBe(true);
    }
  });

  it('keeps the key-value contract of the old adapter', async () => {
    const db = fakeDb();
    const a = createSqliteKvAdapter(db);
    await a.setItem('k1', 'v1');
    await a.setItem('k2', 'v2');
    expect(await a.getItem('k1')).toBe('v1');
    expect(await a.getItem('missing')).toBeNull();
    await a.multiRemove(['k1']);
    expect(await a.getAllKeys()).toEqual(['k2']);
    await a.removeItem('k2');
    expect(await a.getAllKeys()).toEqual([]);
  });

  it('accepts only 256-bit hex keys', () => {
    expect(isValidKey('A'.repeat(64))).toBe(true);
    for (const bad of ['', 'a'.repeat(64), 'A'.repeat(63), 'G'.repeat(64), null, undefined]) {
      expect(isValidKey(bad as string)).toBe(false);
    }
  });
});

describe('inventory command queue and replay', () => {
  beforeEach(async () => {
    setPersistentStorageAdapter(memoryStorage() as unknown as Parameters<typeof setPersistentStorageAdapter>[0]);
    await outboxQueue.__resetForTests();
    req.mockReset();
  });
  afterAll(() => resetPersistentStorageAdapter());

  it('fixes the command id once and keeps it as the idempotency key', async () => {
    const s = scope();
    const e = await outboxQueue.enqueueInventoryCommand(s, {commandType: 'MATERIAL_CONSUME', body: {requestId: 'r', lineId: 'l', quantity: '2', kind: 'USED'}, summary: 'Used 2'});
    expect(e.payload.clientCommandId).toMatch(/^[0-9a-f-]{36}$/);
    expect(e.idempotencyKey).toBe(e.payload.clientCommandId);
    expect(e.payload.schemaVersion).toBe(1);
    // Another account or workspace never sees it
    expect(outboxQueue.getForScope(scope({workspaceId: 'ws_2'}))).toHaveLength(0);
    expect(outboxQueue.getForScope(scope({accountId: 'acc_2'}))).toHaveLength(0);
    expect(outboxQueue.getForScope(s)).toHaveLength(1);
  });

  it('sends the same command id on every attempt and maps the server answer', async () => {
    const s = scope();
    const e = await outboxQueue.enqueueInventoryCommand(s, {commandType: 'MATERIAL_CONSUME', body: {requestId: 'r', lineId: 'l', quantity: '9', kind: 'USED'}, requestId: 'r', summary: 'Used 9'});
    req.mockResolvedValueOnce({ok: false, status: 0, isNetworkError: true, isCancelled: false, problem: {type: 'about:blank', title: 'x', status: 0}});
    expect((await replayInventoryCommand(s, e)).outcome).toBe('retry_later');
    req.mockResolvedValueOnce(syncAnswer({clientCommandId: e.payload.clientCommandId, state: 'CONFLICT', outcomeCode: 'STOCK_AVAILABILITY_CHANGED', message: 'Only 6 in custody', retryable: true, result: null}));
    expect(await replayInventoryCommand(s, e)).toEqual({outcome: 'conflict', code: 'STOCK_AVAILABILITY_CHANGED', message: 'Only 6 in custody'});
    req.mockResolvedValueOnce(syncAnswer({clientCommandId: e.payload.clientCommandId, state: 'ACCEPTED', replay: true}));
    expect((await replayInventoryCommand(s, e)).outcome).toBe('succeeded');
    const ids = req.mock.calls.map(c => (c[1] as {body: {commands: Array<{clientCommandId: string}>}}).body.commands[0]?.clientCommandId);
    expect(new Set(ids)).toEqual(new Set([e.payload.clientCommandId]));
    expect(req.mock.calls[0]?.[0]).toBe('/workspaces/ws_1/inventory/sync/commands');
  });

  it('never sends an entry from another workspace', async () => {
    const e = await outboxQueue.enqueueInventoryCommand(scope(), {commandType: 'MATERIAL_HANDOVER_ACKNOWLEDGE', body: {requestId: 'r'}, summary: 'Received'});
    expect((await replayInventoryCommand(scope({workspaceId: 'ws_2'}), e)).outcome).toBe('retry_later');
    expect(req).not.toHaveBeenCalled();
  });

  it('discards safely: never-sent entries go, a possibly-sent one is checked with the server first', async () => {
    const s = scope();
    const fresh = await outboxQueue.enqueueInventoryCommand(s, {commandType: 'MATERIAL_HANDOVER_ACKNOWLEDGE', body: {requestId: 'r'}, summary: 'Received'});
    expect(await discardInventoryCommand(s, fresh)).toBe('removed');
    expect(req).not.toHaveBeenCalled();

    const tried = await outboxQueue.enqueueInventoryCommand(s, {commandType: 'MATERIAL_HANDOVER_ACKNOWLEDGE', body: {requestId: 'r'}, summary: 'Received'});
    await outboxQueue.updateStatus(tried.localMutationId, 'conflict', {lastAttemptAt: new Date().toISOString()});
    const attempted = outboxQueue.getForScope(s)[0] as typeof tried;
    req.mockResolvedValueOnce({ok: false, status: 0, isNetworkError: true, isCancelled: false, problem: {type: 'about:blank', title: 'x', status: 0}});
    expect(await discardInventoryCommand(s, attempted)).toBe('needs_connection');
    expect(outboxQueue.getForScope(s)).toHaveLength(1);
    req.mockResolvedValueOnce(ok({clientCommandId: tried.payload.clientCommandId, commandType: 'MATERIAL_HANDOVER_ACKNOWLEDGE', state: 'ACCEPTED', outcomeCode: null, message: null, replay: true, retryable: false, result: {type: 'MATERIAL_REQUEST', id: 'r'}}));
    expect(await discardInventoryCommand(s, attempted)).toBe('already_sent');
    expect(outboxQueue.getForScope(s)).toHaveLength(0);
  });
});

describe('inventory helpers', () => {
  it('maps every gateway state and never reports success for anything but ACCEPTED', () => {
    const base = {clientCommandId: 'c', commandType: 't', outcomeCode: null, message: null, replay: false, retryable: false, result: null};
    expect(outcomeFromSyncResult({...base, state: 'ACCEPTED'}).outcome).toBe('succeeded');
    expect(outcomeFromSyncResult({...base, state: 'CONFLICT'}).outcome).toBe('conflict');
    expect(outcomeFromSyncResult({...base, state: 'REJECTED'}).outcome).toBe('failed');
    expect(outcomeFromSyncResult({...base, state: 'BLOCKED', retryable: true}).outcome).toBe('retry_later');
    expect(outcomeFromSyncResult({...base, state: 'BLOCKED'}).outcome).toBe('failed');
    expect(outcomeFromSyncResult({...base, state: 'RETRY_LATER', outcomeCode: 'SESSION_EXPIRED'}).outcome).toBe('reauth_required');
    for (const st of ['queued', 'syncing', 'conflict', 'failed', 'auth_required', 'expired'] as const) {
      expect(queueStatusLabel(st).label).not.toMatch(/done|complete|posted|sent$/i);
    }
  });

  it('validates quantities as text and formats without float maths', () => {
    for (const good of ['1', '2.5', '0.0001', '123456789012']) expect(isValidQuantity(good)).toBe(true);
    for (const bad of ['', '0', '0.00', '-1', '1e3', '1,000', 'abc', '1.12345678901']) expect(isValidQuantity(bad)).toBe(false);
    expect(formatQty('1234567.125')).toBe('12,34,567.125');
    expect(formatQty('999')).toBe('999');
    expect(formatQty(null)).toBe('—');
    expect(isPositive('0.000')).toBe(false);
    expect(isPositive('0.5')).toBe(true);
  });

  it('treats a code held in front of the camera as one scan', () => {
    let t = 0;
    const d = createScanDebouncer(2500, () => t);
    expect(d('ABC')).toBe(true);
    t = 300;
    expect(d('ABC')).toBe(false);
    expect(d('XYZ')).toBe(true);
    t = 3000;
    expect(d('XYZ')).toBe(true);
  });
});

describe('More hub and contract', () => {
  const NO_ORG = new Map<string, 'allowed' | 'denied'>();
  const inventoryKeys = (s: ConfirmedScope): string[] =>
    buildMoreHub({can: (id: CapabilityId) => evaluateCapability(id, s, NO_ORG), activeModule: 'tasks', isPersonal: s.isPersonal, hasOrganization: false, receivedInvitations: 0})
      .find(g => g.id === 'inventory')
      ?.items.map(i => i.key) ?? [];

  it('shows inventory entries only with the inventory module and matching permissions', () => {
    expect(inventoryKeys(scope({grants: new Set(['inventory.read', 'inventory.materials.use'])}))).toEqual(['inventory-scan', 'inventory-materials', 'inventory-offline']);
    expect(inventoryKeys(scope({grants: new Set(['inventory.materials.use'])}))).toEqual(['inventory-materials', 'inventory-offline']);
    expect(inventoryKeys(scope({grants: new Set(['inventory.read', 'inventory.materials.use']), enabledModules: ['tasks']}))).toEqual([]);
    expect(inventoryKeys(scope({grants: new Set(['inventory.read']), memberType: 'GUEST'}))).toEqual([]);
  });

  it('binds only routes that exist in the OpenAPI contract', () => {
    const spec = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../contracts/api/openapi.json'), 'utf8')) as {paths: Record<string, Record<string, unknown>>};
    const has = (method: string, p: string) => Boolean(spec.paths[`/api/v1${decodeURIComponent(p)}`]?.[method]);
    const ws = '{workspaceId}';
    expect(has('get', apiPaths.inventory(ws, 'scan/resolve'))).toBe(true);
    expect(has('get', apiPaths.inventory(ws, 'sync/capabilities'))).toBe(true);
    expect(has('post', apiPaths.inventory(ws, 'sync/commands'))).toBe(true);
    expect(has('get', apiPaths.inventorySyncCommand(ws, '{clientCommandId}'))).toBe(true);
    expect(has('get', apiPaths.inventory(ws, 'material-requests'))).toBe(true);
    expect(has('get', apiPaths.inventoryMaterialRequest(ws, '{id}'))).toBe(true);
    expect(has('get', apiPaths.inventory(ws, 'locations'))).toBe(true);
    expect(has('get', apiPaths.inventory(ws, 'items'))).toBe(true);
  });
});

describe('workspace revalidation comparison (loop fix)', () => {
  it('treats identical feature maps as unchanged and real changes as changed', () => {
    const a = {profile: true, attendance: false, payslips: true};
    expect(sameModuleAccess(a, {payslips: true, profile: true, attendance: false})).toBe(true);
    expect(sameModuleAccess(a, {...a, attendance: true})).toBe(false);
    expect(sameModuleAccess(a, {profile: true})).toBe(false);
    expect(sameModuleAccess(null, {})).toBe(true);
  });
});
