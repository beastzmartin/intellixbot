import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { InventoryStockReadService } from '../../src/modules/inventory/stock/inventory-stock-read.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

/**
 * Master Prompt 05 — universal scanner resolution and the offline sync gateway on real PostgreSQL.
 * Concurrency cases are parallel HTTP requests, each in its own pooled connection and transaction.
 */
jest.setTimeout(600000);

function resolveDbUrl(): string {
  if (process.env.TEST_DATABASE_URL && /_test(\?|$)/.test(process.env.TEST_DATABASE_URL)) return process.env.TEST_DATABASE_URL;
  const envPath = path.join(__dirname, '../../.env');
  const raw = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8').match(/^DATABASE_URL="?([^"\n]+)/m)?.[1] || '' : '';
  const url = raw.replace(/\/[^/?]+(\?|$)/, '/task_management_resources_test$1');
  if (!url || !/_test(\?|$)/.test(url)) throw new Error('Refusing to run PG integration suite against non-test database.');
  return url;
}

const k = () => `test-${randomUUID()}`;

describe('Scanner resolution and offline sync gateway — PostgreSQL', () => {
  let fx: HierarchyRbacFixture;
  let wsA: string;
  let owner: string;
  let emp: { id: string; token: string };
  let lead: { id: string; token: string };
  let pcs: any;
  let wh: any;

  const api = (p: string, ws = wsA) => `/workspaces/${ws}/inventory/${p}`;
  const call = (token: string, method: 'get' | 'post' | 'patch', p: string, body?: object) => fx.call(token, method, api(p), body);
  const ok = (token: string, method: 'get' | 'post' | 'patch', p: string, body?: object) => fx.ok(token, method, api(p), body);
  const scan = (token: string, code: string, context = 'IDENTIFY') => ok(token, 'get', `scan/resolve?code=${encodeURIComponent(code)}&context=${context}`);
  const sync = (token: string, commands: object[]) => ok(token, 'post', 'sync/commands', { commands });

  const grantPlan = async (workspaceId: string) => {
    const keys = Array.from(new Set([...GRANTABLE_KEYS, ...ENTITLEMENT_CATALOG.filter((e) => e.kind !== 'LIMIT' && e.available).map((e) => e.key)]));
    await fx.app.get(EntitlementsService).forWorkspace(workspaceId);
    const overrides = JSON.stringify({ grant: keys, revoke: [], limits: { seats: 50, inventory_items_max: 2000, inventory_locations_max: 200, records_max: 500, records_types_max: 25 } });
    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: { workspaceId, billingMode: 'MODULAR', status: 'ACTIVE', billingCycle: 'MONTHLY', features: JSON.stringify(keys), overrides },
      update: { billingMode: 'MODULAR', status: 'ACTIVE', features: JSON.stringify(keys), overrides },
    });
    fx.app.get(EntitlementsService).invalidate(workspaceId);
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };
  const setPerm = async (userId: string, permissionKey: string, granted = true) => {
    const mem = await fx.prisma.workspaceMembership.findFirst({ where: { workspaceId: wsA, userId }, select: { roleId: true } });
    const perm = await fx.prisma.permission.upsert({ where: { key: permissionKey }, create: { key: permissionKey, name: permissionKey, category: 'INVENTORY' }, update: {} });
    if (granted) {
      await fx.prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: mem!.roleId!, permissionId: perm.id } },
        create: { roleId: mem!.roleId!, permissionId: perm.id, granted: true, scope: 'ALL' },
        update: { granted: true, scope: 'ALL' },
      });
    } else {
      await fx.prisma.rolePermission.deleteMany({ where: { roleId: mem!.roleId!, permissionId: perm.id } });
    }
    fx.app.get(AuthorizationService).invalidatePermissionCache(wsA);
  };
  const newItem = async (name: string, extra: object = {}) =>
    ok(owner, 'post', 'items', { name: `${name} ${randomUUID().slice(0, 6)}`, classification: 'CONSUMABLE', baseUomId: pcs.id, currency: 'INR', ...extra });
  const receive = (itemId: string, quantity: string) =>
    ok(owner, 'post', 'stock/receipts', { idempotencyKey: k(), locationId: wh.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId, quantity, unitCost: '50' }] });
  const mrCount = (where: object = {}) => fx.prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT COUNT(*)::int AS n FROM "material_requests" WHERE "workspace_id" = $1 ${Object.keys(where).length ? 'AND "reason" = $2' : ''}`, wsA, ...Object.values(where)).then((r) => r[0].n);
  const createCmd = (itemId: string, quantity: string, opts: { id?: string; submit?: boolean; reason?: string; capturedAt?: string; dependsOn?: string[] } = {}) => ({
    clientCommandId: opts.id || randomUUID(),
    commandType: 'MATERIAL_REQUEST_CREATE',
    schemaVersion: 1,
    capturedAt: opts.capturedAt,
    dependsOn: opts.dependsOn,
    payload: { sourceLocationId: wh.id, reason: opts.reason || 'offline', lines: [{ itemId, quantity }], submit: opts.submit ?? true },
  });

  beforeAll(async () => {
    process.env.TEST_DATABASE_URL = resolveDbUrl();
    fx = await createHierarchyRbacFixture();
    wsA = fx.wsA1Id;
    owner = fx.actors.orgAOwner.token;
    emp = fx.actors.level4Employee;
    lead = fx.actors.level3Lead;
    await grantPlan(wsA);
    await fx.ok(owner, 'post', `/workspaces/${wsA}/resources/modules/inventory/activate`, { includeDependencies: true, presetKey: 'ENTERPRISE' });
    pcs = (await ok(owner, 'get', 'uoms')).uoms.find((u: any) => u.code === 'PCS');
    wh = await ok(owner, 'post', 'locations', { name: 'Scan Store', code: 'SCAN-WH', locationType: 'WAREHOUSE', isStockHolding: true });
    for (const p of [PermissionKey.INVENTORY_READ, PermissionKey.INVENTORY_MATERIALS_READ, PermissionKey.INVENTORY_MATERIALS_REQUEST, PermissionKey.INVENTORY_MATERIALS_USE, PermissionKey.APPROVAL_SUBMIT]) await setPerm(emp.id, p);
    await setPerm(lead.id, PermissionKey.INVENTORY_READ);
    await fx.ok(owner, 'patch', `/workspaces/${wsA}/resources/settings`, {
      moduleKey: 'inventory',
      settings: { materials: { approvalPolicy: 'NONE', reservationPolicy: 'AUTO_ON_APPROVAL', accountingModel: 'CUSTODY', completionPolicy: 'WARN' } },
    });
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  // ------------------------------------------------------------------ scanner
  describe('scanner', () => {
    it('resolves a barcode with live availability, but hides quantities in counting context', async () => {
      const item = await newItem('Fuel filter', { barcode: `890${Date.now()}`.slice(0, 13) });
      await receive(item.id, '42');
      const code = (await fx.prisma.itemIdentifier.findFirst({ where: { itemId: item.id, identifierType: 'BARCODE' } }))!.rawValue;
      const r = await scan(owner, `${code}\r\n`);
      expect(r.status).toBe('RESOLVED');
      expect(r.candidates[0]).toMatchObject({ kind: 'ITEM', id: item.id, matchedBy: 'BARCODE' });
      expect(r.candidates[0].availability.available).toBe('42');
      expect(r.candidates[0].actions).toEqual(expect.arrayContaining(['OPEN_ITEM', 'VIEW_STOCK', 'ADD_TO_RECEIPT', 'ADD_TO_ISSUE']));
      const counting = await scan(owner, code, 'COUNT');
      expect(counting.candidates[0].availability).toBeNull();
      expect(counting.candidates[0].actions).not.toContain('ADD_TO_ISSUE');
    });

    it('returns every match for an ambiguous code instead of choosing one (and the old lookup refuses it)', async () => {
      const code = `AMB-${randomUUID().slice(0, 8).toUpperCase()}`;
      const a = await newItem('Bolt A', { sku: code });
      const b = await newItem('Bolt B', { barcode: code });
      const r = await scan(owner, code);
      expect(r.status).toBe('AMBIGUOUS');
      expect(r.candidates.map((c: any) => c.id).sort()).toEqual([a.id, b.id].sort());
      expect(r.candidates.every((c: any) => c.availability === undefined)).toBe(true);
      const legacy = await call(owner, 'get', `identifiers/lookup?code=${code}`);
      expect(legacy.status).toBe(409);
      expect(legacy.body.error.code).toBe('AMBIGUOUS_IDENTIFIER');
    });

    it('treats foreign labels, unknown codes and links as unknown, without lookups', async () => {
      const item = await newItem('Label item');
      const own = JSON.stringify({ v: 1, t: 'INV_ITEM', ws: wsA, itemId: item.id, variantId: null, code: item.itemCode });
      expect((await scan(owner, own)).status).toBe('RESOLVED');
      const foreignWs = JSON.stringify({ v: 1, t: 'INV_ITEM', ws: randomUUID(), itemId: item.id, variantId: null, code: item.itemCode });
      expect(await scan(owner, foreignWs)).toMatchObject({ status: 'UNKNOWN', candidates: [] });
      const foreignItem = JSON.stringify({ v: 1, t: 'INV_ITEM', ws: wsA, itemId: randomUUID(), variantId: null });
      expect((await scan(owner, foreignItem)).status).toBe('UNKNOWN');
      expect(await scan(owner, 'https://evil.example/steal')).toMatchObject({ status: 'EXTERNAL_URL', host: 'evil.example', candidates: [] });
      expect((await scan(owner, 'X'.repeat(300))).status).toBe('INVALID');
      expect((await scan(owner, 'NO-SUCH-CODE-123')).status).toBe('UNKNOWN');
    });

    it('marks archived items and resolves location codes and documents only for people allowed to see them', async () => {
      const item = await newItem('Old part');
      expect((await fx.call(owner, 'delete', api(`items/${item.id}`))).status).toBeLessThan(300);
      const archived = await scan(owner, item.itemCode);
      expect(archived.candidates[0].restrictions).toContain('ARCHIVED');
      expect(archived.candidates[0].actions).toEqual(['OPEN_ITEM']);

      const loc = await scan(owner, 'scan-wh', 'RECEIVE');
      expect(loc.candidates[0]).toMatchObject({ kind: 'LOCATION', id: wh.id });
      expect(loc.candidates[0].actions).toContain('SELECT_LOCATION');

      const part = await newItem('Doc part');
      await receive(part.id, '5');
      const mr = await ok(emp.token, 'post', 'material-requests', { idempotencyKey: k(), sourceLocationId: wh.id, lines: [{ itemId: part.id, quantity: '1' }] });
      expect((await scan(emp.token, mr.reference)).candidates[0]).toMatchObject({ kind: 'MATERIAL_REQUEST', id: mr.id });
      // The lead may read their own requests but is neither the requester nor an issuer/approver
      await setPerm(lead.id, PermissionKey.INVENTORY_MATERIALS_READ, true);
      for (const p of [PermissionKey.INVENTORY_MATERIALS_ISSUE, PermissionKey.INVENTORY_MATERIALS_APPROVE, PermissionKey.INVENTORY_MATERIALS_RECONCILE, PermissionKey.INVENTORY_MATERIALS_RETURN_ACCEPT]) await setPerm(lead.id, p, false);
      expect((await call(lead.token, 'get', `material-requests/${mr.id}`)).status).toBe(404);
      expect((await scan(lead.token, mr.reference)).status).toBe('UNKNOWN');
      // With approval rights the request becomes visible in both places
      await setPerm(lead.id, PermissionKey.INVENTORY_MATERIALS_APPROVE, true);
      expect((await scan(lead.token, mr.reference)).status).toBe('RESOLVED');
    });
  });

  // ------------------------------------------------------------------ sync gateway
  describe('offline sync gateway', () => {
    it('publishes a capability registry that reflects permissions and unbuilt areas', async () => {
      const caps = await ok(emp.token, 'get', 'sync/capabilities');
      const op = (key: string) => caps.operations.find((o: any) => o.key === key);
      expect(caps).toMatchObject({ policyVersion: 1, maxBatchSize: 25, offlineAccessMaxHours: 72 });
      expect(op('material_request.create')).toMatchObject({ category: 'QUEUED_COMMAND', allowed: true });
      expect(op('stock.adjust')).toMatchObject({ category: 'ONLINE_ONLY', allowed: false });
      expect(op('stock.count')).toMatchObject({ implemented: false, allowed: false });
    });

    it('runs a queued request once: lost response, resend and a second device all get the same result', async () => {
      const item = await newItem('Sync cable');
      await receive(item.id, '20');
      const reason = `once-${randomUUID()}`;
      const cmd = createCmd(item.id, '3', { reason });
      const [first] = (await sync(emp.token, [cmd])).results;
      expect(first).toMatchObject({ state: 'ACCEPTED', replay: false, result: { type: 'MATERIAL_REQUEST', status: 'APPROVED' } });
      // Resend (lost response) and two devices at once
      const again = await Promise.all([0, 1, 2].map(() => sync(emp.token, [cmd])));
      for (const r of again) expect(r.results[0]).toMatchObject({ state: 'ACCEPTED', replay: true, result: { id: first.result.id } });
      expect(await mrCount({ reason })).toBe(1);
      // Status lookup after a lost response; nobody else can read it
      expect(await ok(emp.token, 'get', `sync/commands/${cmd.clientCommandId}`)).toMatchObject({ state: 'ACCEPTED', result: { id: first.result.id } });
      expect((await call(lead.token, 'get', `sync/commands/${cmd.clientCommandId}`)).status).toBe(404);
      expect((await call(emp.token, 'get', `sync/commands/${randomUUID()}`)).body.error.code).toBe('SYNC_OPERATION_NOT_FOUND');
    });

    it('races the same new command from two devices into exactly one request', async () => {
      const item = await newItem('Race cable');
      await receive(item.id, '20');
      const reason = `race-${randomUUID()}`;
      const cmd = createCmd(item.id, '2', { reason });
      const rs = await Promise.all([0, 1, 2, 3].map(() => call(emp.token, 'post', 'sync/commands', { commands: [cmd] })));
      const states = rs.map((r) => r.body?.data?.results?.[0]?.state ?? r.body?.results?.[0]?.state);
      expect(states.filter((s) => s === 'ACCEPTED').length + states.filter((s) => s === 'RETRY_LATER').length).toBe(4);
      expect(await mrCount({ reason })).toBe(1);
    });

    it('refuses a changed payload under an old id and never runs it', async () => {
      const item = await newItem('Mismatch');
      await receive(item.id, '20');
      const reason = `mm-${randomUUID()}`;
      const cmd = createCmd(item.id, '2', { reason });
      await sync(emp.token, [cmd]);
      const changed = { ...cmd, payload: { ...cmd.payload, lines: [{ itemId: item.id, quantity: '9' }] } };
      expect((await sync(emp.token, [changed])).results[0]).toMatchObject({ state: 'REJECTED', outcomeCode: 'PAYLOAD_MISMATCH' });
      expect(await mrCount({ reason })).toBe(1);
    });

    it('reports a mixed batch per command: five accepted, two conflicting, none double-posted', async () => {
      const item = await newItem('Mixed wire');
      await receive(item.id, '10');
      const mr = await ok(emp.token, 'post', 'material-requests', { idempotencyKey: k(), sourceLocationId: wh.id, lines: [{ itemId: item.id, quantity: '10' }] });
      const submitted = await ok(emp.token, 'post', `material-requests/${mr.id}/submit`, { idempotencyKey: k() });
      expect(submitted.status).toBe('APPROVED');
      await ok(owner, 'post', `material-requests/${mr.id}/issue`, { idempotencyKey: k() });
      const line = submitted.lines[0].id;
      const ack = { clientCommandId: randomUUID(), commandType: 'MATERIAL_HANDOVER_ACKNOWLEDGE', schemaVersion: 1, payload: { requestId: mr.id } };
      const consume = (q: string) => ({ clientCommandId: randomUUID(), commandType: 'MATERIAL_CONSUME', schemaVersion: 1, dependsOn: [ack.clientCommandId], payload: { requestId: mr.id, lineId: line, quantity: q, kind: 'USED' } });
      const other = await newItem('Mixed other');
      await receive(other.id, '5');
      const batch = [ack, consume('2'), consume('3'), consume('999'), createCmd(other.id, '1'), createCmd(other.id, '1'), consume('500')];
      const out = await sync(emp.token, batch);
      expect(out.results.map((r: any) => r.state)).toEqual(['ACCEPTED', 'ACCEPTED', 'ACCEPTED', 'CONFLICT', 'ACCEPTED', 'ACCEPTED', 'CONFLICT']);
      expect(out.summary).toEqual({ ACCEPTED: 5, CONFLICT: 2 });
      expect(out.results[3]).toMatchObject({ outcomeCode: 'STOCK_AVAILABILITY_CHANGED', retryable: true });
      const after = await ok(emp.token, 'get', `material-requests/${mr.id}`);
      expect(after.lines[0].consumed).toBe('5');
      // Resending the whole batch changes nothing
      const again = await sync(emp.token, batch);
      expect(again.results.filter((r: any) => r.state === 'ACCEPTED').every((r: any) => r.replay)).toBe(true);
      expect((await ok(emp.token, 'get', `material-requests/${mr.id}`)).lines[0].consumed).toBe('5');
      const r = await fx.app.get(InventoryStockReadService).runReconciliation(wsA);
      expect(r.healthy).toBe(true);
    });

    it('blocks dependents of a refused command and maps local references to server ids', async () => {
      const item = await newItem('Dep part');
      await receive(item.id, '5');
      const bad = { clientCommandId: randomUUID(), commandType: 'MATERIAL_REQUEST_CREATE', schemaVersion: 1, payload: { sourceLocationId: wh.id, lines: [], hack: 'x' } };
      const dependent = { clientCommandId: randomUUID(), commandType: 'MATERIAL_HANDOVER_ACKNOWLEDGE', schemaVersion: 1, dependsOn: [bad.clientCommandId], payload: { requestId: `local:${bad.clientCommandId}` } };
      const out = await sync(emp.token, [bad, dependent]);
      expect(out.results[0]).toMatchObject({ state: 'REJECTED', outcomeCode: 'INVALID_PAYLOAD' });
      expect(out.results[1]).toMatchObject({ state: 'BLOCKED', outcomeCode: 'DEPENDENCY_NOT_ACCEPTED' });

      const create = createCmd(item.id, '1', { submit: false });
      const ackLocal = { clientCommandId: randomUUID(), commandType: 'MATERIAL_HANDOVER_ACKNOWLEDGE', schemaVersion: 1, dependsOn: [create.clientCommandId], payload: { requestId: `local:${create.clientCommandId}` } };
      const out2 = await sync(emp.token, [create, ackLocal]);
      expect(out2.results[0].state).toBe('ACCEPTED');
      // Mapped to the new request, which has nothing issued: a real business conflict, not a bad reference
      expect(out2.results[1]).toMatchObject({ state: 'CONFLICT' });
    });

    it('re-checks permissions, device clocks, schema versions and the module at sync time', async () => {
      const item = await newItem('Rules part');
      await receive(item.id, '5');
      await setPerm(emp.id, PermissionKey.INVENTORY_MATERIALS_REQUEST, false);
      try {
        expect((await sync(emp.token, [createCmd(item.id, '1')])).results[0]).toMatchObject({ state: 'REJECTED', outcomeCode: 'PERMISSION_REVOKED' });
      } finally {
        await setPerm(emp.id, PermissionKey.INVENTORY_MATERIALS_REQUEST, true);
      }
      const future = new Date(Date.now() + 86_400_000).toISOString();
      const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
      const res = await sync(emp.token, [createCmd(item.id, '1', { capturedAt: future }), createCmd(item.id, '1', { capturedAt: old }), { ...createCmd(item.id, '1'), schemaVersion: 2 }]);
      expect(res.results.map((r: any) => r.outcomeCode)).toEqual(['CLOCK_INVALID', 'OBSERVATION_TOO_OLD', 'UNSUPPORTED_SCHEMA_VERSION']);
      // A workspace without inventory refuses the whole gateway
      expect((await fx.call(emp.token, 'post', `/workspaces/${fx.wsA2Id}/inventory/sync/commands`, { commands: [createCmd(item.id, '1')] })).status).toBe(403);
      // Unknown command types never reach a handler
      expect((await call(emp.token, 'post', 'sync/commands', { commands: [{ clientCommandId: randomUUID(), commandType: 'STOCK_ADJUST', schemaVersion: 1, payload: {} }] })).status).toBe(400);
    });
  });
});
