import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { InventoryStockReadService } from '../../src/modules/inventory/stock/inventory-stock-read.service';
import { MaterialRequestsService } from '../../src/modules/inventory/materials/material-requests.service';
import { TaskCompletionEngineService } from '../../src/modules/tasks/services/task-completion-engine.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

/**
 * Master Prompt 03 — task-connected materials on real PostgreSQL. Races are parallel HTTP requests,
 * each in its own pooled connection and database transaction.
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
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

describe('Task materials — PostgreSQL workflow, approvals, races and security', () => {
  let fx: HierarchyRbacFixture;
  let wsA: string;
  let owner: string;
  let emp: { id: string; token: string };
  let lead: { id: string; token: string };
  let pcs: any;
  let wh: any;
  let taskId: string;

  const api = (p: string, ws = wsA) => `/workspaces/${ws}/inventory/${p}`;
  const call = (token: string, method: 'get' | 'post' | 'patch', p: string, body?: object) => fx.call(token, method, api(p), body);
  const ok = (token: string, method: 'get' | 'post' | 'patch', p: string, body?: object) => fx.ok(token, method, api(p), body);
  const errCode = (res: any) => res.body?.error?.code;
  const clear = () => fx.limiter?.memoryStore?.clear?.();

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
  const setPolicy = async (materials: Record<string, string>) => {
    await fx.ok(owner, 'patch', `/workspaces/${wsA}/resources/settings`, { moduleKey: 'inventory', settings: { materials } });
  };
  const newItem = async (name: string) =>
    ok(owner, 'post', 'items', { name: `${name} ${randomUUID().slice(0, 6)}`, classification: 'CONSUMABLE', baseUomId: pcs.id, currency: 'INR' });
  const receive = (itemId: string, quantity: string, unitCost = '120') =>
    ok(owner, 'post', 'stock/receipts', { idempotencyKey: k(), locationId: wh.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId, quantity, unitCost }] });
  const balance = async (itemId: string, locationId: string, state = 'AVAILABLE') => {
    const b = await fx.prisma.inventoryBalance.findFirst({ where: { itemId, locationId, stockState: state } });
    return { qty: b ? D(b.quantity).toFixed() : '0', reserved: b ? D(b.reservedQuantity).toFixed() : '0' };
  };
  const custodyOf = async (userId: string) => (await fx.prisma.inventoryCustodyLocation.findFirst({ where: { workspaceId: wsA, userId } }))?.locationId;
  const reconcile = async () => {
    const r = await fx.app.get(InventoryStockReadService).runReconciliation(wsA);
    if (!r.healthy) throw new Error(`Reconciliation failed: ${JSON.stringify(r.findings, null, 2)}`);
  };
  /** Creates and submits a request as the employee; with approvalPolicy NONE it is approved at once. */
  const approvedRequest = async (itemId: string, quantity: string) => {
    const mr = await ok(emp.token, 'post', 'material-requests', { idempotencyKey: k(), sourceLocationId: wh.id, taskId, lines: [{ itemId, quantity }] });
    return ok(emp.token, 'post', `material-requests/${mr.id}/submit`, { idempotencyKey: k() });
  };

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
    wh = await ok(owner, 'post', 'locations', { name: 'Central Store', code: 'CS-1', locationType: 'WAREHOUSE', isStockHolding: true });
    for (const p of [PermissionKey.INVENTORY_MATERIALS_READ, PermissionKey.INVENTORY_MATERIALS_REQUEST, PermissionKey.INVENTORY_MATERIALS_USE, PermissionKey.APPROVAL_SUBMIT]) await setPerm(emp.id, p);
    for (const p of [PermissionKey.INVENTORY_MATERIALS_APPROVE, PermissionKey.APPROVAL_DECIDE, PermissionKey.APPROVAL_READ]) await setPerm(lead.id, p);
    const task = await fx.ok(owner, 'post', `/projects/${fx.projPublicId}/tasks`, { title: 'Service generator at Green Valley', assigneeIds: [emp.id] });
    taskId = task.id;
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('is opt-in: a workspace without the task materials feature rejects material APIs', async () => {
    const res = await fx.call(owner, 'post', `/workspaces/${fx.wsA2Id}/inventory/material-requests`, { idempotencyKey: k(), sourceLocationId: wh.id, lines: [{ itemId: randomUUID(), quantity: '1' }] });
    expect(res.status).toBe(403);
  });

  it('runs the full custody workflow: approval via the engine with partial quantity, auto-reserve, issue, handover, use, waste, return, reconciliation, completion gate', async () => {
    await setPolicy({ approvalPolicy: 'ALWAYS', reservationPolicy: 'AUTO_ON_APPROVAL', accountingModel: 'CUSTODY', completionPolicy: 'REQUIRE_RECONCILED' });
    const wire = await newItem('Copper wire');
    await receive(wire.id, '10');
    const draft = await ok(emp.token, 'post', 'material-requests', { idempotencyKey: k(), sourceLocationId: wh.id, taskId, reason: 'Rewire panel', lines: [{ itemId: wire.id, quantity: '20' }] });
    expect(draft).toMatchObject({ status: 'DRAFT', approvalState: 'NOT_SUBMITTED' });
    expect((await balance(wire.id, wh.id)).reserved).toBe('0');

    const submitted = await ok(emp.token, 'post', `material-requests/${draft.id}/submit`, { idempotencyKey: k() });
    expect(submitted).toMatchObject({ status: 'PENDING_APPROVAL', approvalState: 'PENDING' });
    const approval = await fx.prisma.approvalRequest.findUnique({ where: { id: submitted.approvalRequestId } });
    expect(approval).toMatchObject({ entityType: 'MATERIAL_REQUEST', entityId: draft.id, checkpoint: 'STATUS' });
    // Pending approval holds no stock and allows no issue
    expect((await balance(wire.id, wh.id)).reserved).toBe('0');
    expect(errCode(await call(owner, 'post', `material-requests/${draft.id}/issue`, { idempotencyKey: k() }))).toBe('INVALID_TRANSFER_STATE');
    // The requester cannot approve their own request
    expect((await call(emp.token, 'post', `material-requests/${draft.id}/decide`, { decision: 'APPROVE' })).status).toBe(403);

    // Manager approves 15 of 20; only 10 are in stock -> reserved 10, 5 awaiting stock
    const decided = await ok(lead.token, 'post', `material-requests/${draft.id}/decide`, { decision: 'APPROVE', lines: [{ lineId: draft.lines[0].id, approvedQuantity: '15' }] });
    expect(decided.outcome).toBe('APPROVED');
    let mr = decided.request;
    expect(mr).toMatchObject({ status: 'APPROVED', approvalState: 'APPROVED' });
    expect(mr.lines[0]).toMatchObject({ requested: '20', approved: '15', reserved: '10', outstandingToIssue: '15' });
    expect(await balance(wire.id, wh.id)).toEqual({ qty: '10', reserved: '10' });

    // Partial issue of 10: warehouse drops once, stock is pending handover in custody (not usable anywhere)
    mr = await ok(owner, 'post', `material-requests/${draft.id}/issue`, { idempotencyKey: k(), lines: [{ lineId: mr.lines[0].id, quantity: '10' }] });
    expect(mr.lines[0]).toMatchObject({ issued: '10', pendingHandover: '10', outstandingToIssue: '5', reserved: '0' });
    const custody = (await custodyOf(emp.id))!;
    expect(await balance(wire.id, wh.id)).toEqual({ qty: '0', reserved: '0' });
    expect((await balance(wire.id, custody, 'IN_TRANSIT')).qty).toBe('10');
    expect((await balance(wire.id, custody)).qty).toBe('0');
    // Ordinary stock commands cannot touch the custody location
    expect(errCode(await call(owner, 'post', 'stock/issues', { idempotencyKey: k(), locationId: custody, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: wire.id, quantity: '1' }] }))).toBe('INVALID_STOCK_LOCATION');

    // 58.7: double acknowledgement moves stock once
    clear();
    const acks = await Promise.all([0, 1].map(() => call(emp.token, 'post', `material-requests/${draft.id}/acknowledge`, { idempotencyKey: k() })));
    expect(acks.map((a) => a.status).sort()).toEqual([200, 409]);
    expect((await balance(wire.id, custody)).qty).toBe('10');
    expect((await balance(wire.id, custody, 'IN_TRANSIT')).qty).toBe('0');
    expect((await balance(wire.id, wh.id)).qty).toBe('0');

    // Over-consumption is refused; use 6, waste 1, return 2 damaged
    expect(errCode(await call(emp.token, 'post', `material-requests/${draft.id}/consume`, { idempotencyKey: k(), lineId: mr.lines[0].id, quantity: '11', kind: 'USED' }))).toBe('INSUFFICIENT_AVAILABLE_STOCK');
    await ok(emp.token, 'post', `material-requests/${draft.id}/consume`, { idempotencyKey: k(), lineId: mr.lines[0].id, quantity: '6', kind: 'USED' });
    await ok(emp.token, 'post', `material-requests/${draft.id}/consume`, { idempotencyKey: k(), lineId: mr.lines[0].id, quantity: '1', kind: 'WASTED', notes: 'Cut wrong length' });
    mr = await ok(owner, 'post', `material-requests/${draft.id}/returns`, { idempotencyKey: k(), condition: 'DAMAGED', lines: [{ lineId: mr.lines[0].id, quantity: '2' }] });
    expect(mr.lines[0]).toMatchObject({ issued: '10', consumed: '6', wasted: '1', returned: '2', inCustody: '1', unreconciled: '1' });
    expect((await balance(wire.id, wh.id, 'DAMAGED')).qty).toBe('2');
    expect((await balance(wire.id, wh.id)).qty).toBe('0');

    // Completion is blocked while 1 unit is unaccounted for (only because the policy asks for it)
    const engine = fx.app.get(TaskCompletionEngineService);
    let readiness = await engine.evaluateCompletionReadiness(fx.actors.orgAOwner.id, taskId, { skipPermissionCheck: true });
    expect(readiness.blockers.map((b: any) => b.code)).toContain('MATERIALS_NOT_RECONCILED');
    await ok(emp.token, 'post', `material-requests/${draft.id}/consume`, { idempotencyKey: k(), lineId: mr.lines[0].id, quantity: '1', kind: 'USED' });
    readiness = await engine.evaluateCompletionReadiness(fx.actors.orgAOwner.id, taskId, { skipPermissionCheck: true });
    expect(readiness.blockers.map((b: any) => b.code)).not.toContain('MATERIALS_NOT_RECONCILED');

    // Costs come from the ledger: 7 used x 120 = 840, 1 wasted = 120; employees do not see them
    const asOwner = await ok(owner, 'get', `material-requests/${draft.id}`);
    expect(asOwner.lines[0]).toMatchObject({ consumedCost: '840', wastedCost: '120' });
    const asEmp = await ok(emp.token, 'get', `material-requests/${draft.id}`);
    expect(asEmp.lines[0]).not.toHaveProperty('consumedCost');
    const summary = await ok(emp.token, 'get', `tasks/${taskId}/materials`);
    expect(summary.reconciliation).toBe('RECONCILED');

    // Cancel the 5 never issued: request closes because everything is reconciled
    mr = await ok(emp.token, 'post', `material-requests/${draft.id}/cancel`, { idempotencyKey: k() });
    expect(mr.status).toBe('CLOSED');
    expect(mr.lines[0]).toMatchObject({ cancelled: '5', outstandingToIssue: '0' });
    await reconcile();
    await setPolicy({ approvalPolicy: 'NONE', reservationPolicy: 'AUTO_ON_APPROVAL', accountingModel: 'CUSTODY', completionPolicy: 'WARN' });
  });

  it('58.1 two storekeepers issuing 8 each against an approved 10 -> one succeeds', async () => {
    await setPolicy({ approvalPolicy: 'NONE', reservationPolicy: 'MANUAL', accountingModel: 'CUSTODY', completionPolicy: 'WARN' });
    const item = await newItem('Tape');
    await receive(item.id, '50');
    const mr = await approvedRequest(item.id, '10');
    expect(mr.status).toBe('APPROVED');
    clear();
    const rs = await Promise.all([0, 1].map(() => call(owner, 'post', `material-requests/${mr.id}/issue`, { idempotencyKey: k(), lines: [{ lineId: mr.lines[0].id, quantity: '8' }] })));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await balance(item.id, wh.id)).qty).toBe('42');
    const after = await ok(owner, 'get', `material-requests/${mr.id}`);
    expect(after.lines[0]).toMatchObject({ issued: '8', outstandingToIssue: '2' });
    await reconcile();
  });

  it('58.2 / 58.3 duplicate submission and duplicate approval execution create one request and one reservation', async () => {
    await setPolicy({ approvalPolicy: 'ALWAYS', reservationPolicy: 'AUTO_ON_APPROVAL', accountingModel: 'CUSTODY', completionPolicy: 'WARN' });
    const item = await newItem('Filter');
    await receive(item.id, '20');
    const key = k();
    const body = { idempotencyKey: key, sourceLocationId: wh.id, taskId, lines: [{ itemId: item.id, quantity: '4' }] };
    clear();
    const created = await Promise.all([0, 1, 2].map(() => call(emp.token, 'post', 'material-requests', body)));
    const ids = new Set(created.filter((c) => c.status === 201).map((c) => c.body.data.id));
    expect(ids.size).toBe(1);
    const id = [...ids][0] as string;
    expect(await fx.prisma.materialRequest.count({ where: { workspaceId: wsA, lines: { some: { itemId: item.id } } } })).toBe(1);

    const subKey = k();
    const subs = await Promise.all([0, 1].map(() => call(emp.token, 'post', `material-requests/${id}/submit`, { idempotencyKey: subKey })));
    expect(subs.every((s) => [200, 409].includes(s.status))).toBe(true);
    expect(await fx.prisma.approvalRequest.count({ where: { entityType: 'MATERIAL_REQUEST', entityId: id } })).toBe(1);

    await ok(lead.token, 'post', `material-requests/${id}/decide`, { decision: 'APPROVE' });
    const svc = fx.app.get(MaterialRequestsService);
    await Promise.all([svc.applyApproval(wsA, id), svc.applyApproval(wsA, id), svc.applyApproval(wsA, id)]);
    expect(await fx.prisma.inventoryReservation.count({ where: { workspaceId: wsA, sourceId: { in: (await fx.prisma.materialRequestLine.findMany({ where: { requestId: id } })).map((l) => l.id) } } })).toBe(1);
    expect((await balance(item.id, wh.id)).reserved).toBe('4');
    await reconcile();
  });

  it('58.4 changing quantities after approval needs a new approval; the old one cannot authorise the change', async () => {
    await setPolicy({ approvalPolicy: 'ALWAYS', reservationPolicy: 'AUTO_ON_APPROVAL', accountingModel: 'CUSTODY', completionPolicy: 'WARN' });
    const item = await newItem('Bolt');
    await receive(item.id, '100');
    const mr = await ok(emp.token, 'post', 'material-requests', { idempotencyKey: k(), sourceLocationId: wh.id, taskId, lines: [{ itemId: item.id, quantity: '10' }] });
    await ok(emp.token, 'post', `material-requests/${mr.id}/submit`, { idempotencyKey: k() });
    const approved = (await ok(lead.token, 'post', `material-requests/${mr.id}/decide`, { decision: 'APPROVE' })).request;
    expect(approved.lines[0]).toMatchObject({ approved: '10', reserved: '10' });
    const revised = await ok(emp.token, 'post', `material-requests/${mr.id}/revise`, { idempotencyKey: k(), expectedRevision: 1, lines: [{ itemId: item.id, quantity: '50' }] });
    expect(revised).toMatchObject({ status: 'DRAFT', approvalState: 'NOT_SUBMITTED', revision: 2 });
    expect(revised.lines[0]).toMatchObject({ requested: '50', approved: null, reserved: '0' });
    expect((await balance(item.id, wh.id)).reserved).toBe('0');
    expect(errCode(await call(owner, 'post', `material-requests/${mr.id}/issue`, { idempotencyKey: k() }))).toBe('INVALID_TRANSFER_STATE');
    // Re-applying the old approval does nothing: it is bound to revision 1
    await fx.app.get(MaterialRequestsService).applyApproval(wsA, mr.id);
    expect((await ok(owner, 'get', `material-requests/${mr.id}`)).status).toBe('DRAFT');
    expect((await balance(item.id, wh.id)).qty).toBe('100');
  });

  it('58.5 approval succeeds even when stock vanished first: request waits for stock, nothing is fabricated', async () => {
    await setPolicy({ approvalPolicy: 'ALWAYS', reservationPolicy: 'AUTO_ON_APPROVAL', accountingModel: 'CUSTODY', completionPolicy: 'WARN' });
    const item = await newItem('Gasket');
    await receive(item.id, '10');
    const mr = await ok(emp.token, 'post', 'material-requests', { idempotencyKey: k(), sourceLocationId: wh.id, taskId, lines: [{ itemId: item.id, quantity: '10' }] });
    await ok(emp.token, 'post', `material-requests/${mr.id}/submit`, { idempotencyKey: k() });
    await ok(owner, 'post', 'stock/issues', { idempotencyKey: k(), locationId: wh.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item.id, quantity: '10' }] });
    const out = await ok(lead.token, 'post', `material-requests/${mr.id}/decide`, { decision: 'APPROVE' });
    expect(out.request).toMatchObject({ status: 'APPROVED', approvalState: 'APPROVED', reconciliation: 'AWAITING_MATERIALS' });
    expect(out.request.lines[0]).toMatchObject({ approved: '10', reserved: '0', outstandingToIssue: '10' });
    expect(out.request.events.map((e: any) => e.kind)).toContain('AWAITING_STOCK');
    expect(errCode(await call(owner, 'post', `material-requests/${mr.id}/issue`, { idempotencyKey: k() }))).toBe('INSUFFICIENT_AVAILABLE_STOCK');
    await receive(item.id, '10');
    const reserved = await ok(owner, 'post', `material-requests/${mr.id}/reserve`, { idempotencyKey: k() });
    expect(reserved.lines[0].reserved).toBe('10');
  });

  it('58.8 / 58.9 custody races: concurrent consumption and consume-vs-return never over-dispose', async () => {
    await setPolicy({ approvalPolicy: 'NONE', reservationPolicy: 'AUTO_ON_APPROVAL', accountingModel: 'CUSTODY', completionPolicy: 'WARN' });
    const item = await newItem('Cable tie');
    await receive(item.id, '30', '2');
    const mr = await approvedRequest(item.id, '15');
    await ok(owner, 'post', `material-requests/${mr.id}/issue`, { idempotencyKey: k() });
    await ok(emp.token, 'post', `material-requests/${mr.id}/acknowledge`, { idempotencyKey: k() });
    const lineId = mr.lines[0].id;
    clear();
    const uses = await Promise.all([0, 1].map(() => call(emp.token, 'post', `material-requests/${mr.id}/consume`, { idempotencyKey: k(), lineId, quantity: '8', kind: 'USED' })));
    expect(uses.map((u) => u.status).sort()).toEqual([200, 409]);
    const custody = (await custodyOf(emp.id))!;
    expect((await balance(item.id, custody)).qty).toBe('7');
    // 7 left: consume 4 and return 4 at once -> one of them fails
    clear();
    const [c, r] = await Promise.all([
      call(emp.token, 'post', `material-requests/${mr.id}/consume`, { idempotencyKey: k(), lineId, quantity: '4', kind: 'USED' }),
      call(owner, 'post', `material-requests/${mr.id}/returns`, { idempotencyKey: k(), lines: [{ lineId, quantity: '4' }] }),
    ]);
    expect([c.status, r.status].filter((s) => s === 200).length).toBe(1);
    expect((await balance(item.id, custody)).qty).toBe('3');
    const after = await ok(owner, 'get', `material-requests/${mr.id}`);
    expect(after.lines[0].inCustody).toBe('3');
    await reconcile();
  });

  it('direct consumption model: the issue is the consumption and uses the reservation once', async () => {
    await setPolicy({ approvalPolicy: 'NONE', reservationPolicy: 'AUTO_ON_APPROVAL', accountingModel: 'DIRECT', completionPolicy: 'WARN' });
    const item = await newItem('Soap');
    await receive(item.id, '100', '5');
    const mr = await approvedRequest(item.id, '10');
    expect(mr.accountingModel).toBe('DIRECT');
    expect(await balance(item.id, wh.id)).toEqual({ qty: '100', reserved: '10' });
    const issued = await ok(owner, 'post', `material-requests/${mr.id}/issue`, { idempotencyKey: k(), lines: [{ lineId: mr.lines[0].id, quantity: '8' }] });
    expect(issued.lines[0]).toMatchObject({ issued: '8', consumed: '8', inCustody: '0', reserved: '2' });
    expect(await balance(item.id, wh.id)).toEqual({ qty: '92', reserved: '2' });
    await reconcile();
    await setPolicy({ approvalPolicy: 'NONE', reservationPolicy: 'AUTO_ON_APPROVAL', accountingModel: 'CUSTODY', completionPolicy: 'WARN' });
  });

  it('refused handover returns stock to the warehouse without erasing the issue', async () => {
    const item = await newItem('Valve');
    await receive(item.id, '5');
    const mr = await approvedRequest(item.id, '5');
    await ok(owner, 'post', `material-requests/${mr.id}/issue`, { idempotencyKey: k() });
    expect(errCode(await call(emp.token, 'post', `material-requests/${mr.id}/reject-handover`, { idempotencyKey: k() }))).toBe('INVALID_QUANTITY');
    const out = await ok(emp.token, 'post', `material-requests/${mr.id}/reject-handover`, { idempotencyKey: k(), notes: 'Two valves cracked' });
    expect(out.lines[0]).toMatchObject({ issued: '5', handoverRejected: '5', pendingHandover: '0', unreconciled: '0' });
    expect((await balance(item.id, wh.id)).qty).toBe('5');
    await reconcile();
  });

  it('security: other workspaces, non-requesters and unsafe feature disable are refused', async () => {
    const item = await newItem('Secret part');
    await receive(item.id, '3');
    const mr = await approvedRequest(item.id, '3');
    await ok(owner, 'post', `material-requests/${mr.id}/issue`, { idempotencyKey: k() });
    // 58.38: another workspace's owner cannot read or act on it
    const otherWs = fx.wsB1Id;
    const ownerB = fx.actors.orgBOwner.token;
    expect([403, 404]).toContain((await fx.call(ownerB, 'get', api(`material-requests/${mr.id}`, otherWs))).status);
    expect([403, 404]).toContain((await fx.call(ownerB, 'post', api(`material-requests/${mr.id}/issue`), { idempotencyKey: k() })).status);
    // Only the custodian acknowledges
    expect((await call(owner, 'post', `material-requests/${mr.id}/acknowledge`, { idempotencyKey: k() })).status).toBe(403);
    // A non-member user id can never get custody: feature disable is blocked while custody is open
    const state = await fx.prisma.workspaceResourceModuleState.findFirst({ where: { workspaceId: wsA, moduleKey: 'inventory' } });
    const features: string[] = JSON.parse(state!.enabledFeatures);
    const res = await fx.call(owner, 'patch', `/workspaces/${wsA}/resources/settings`, { moduleKey: 'inventory', enabledFeatures: features.filter((f) => f !== 'inventory_task_materials') });
    expect(res.status).toBe(409);
    expect(errCode(res)).toBe('FEATURE_DISABLE_UNSAFE');
    // Employees only see their own requests in the directory
    const list = await ok(emp.token, 'get', 'material-requests');
    expect(list.items.every((x: any) => x.requesterId === emp.id)).toBe(true);
    // An ordinary task without material requests is never blocked
    const plain = await fx.ok(owner, 'post', `/projects/${fx.projPublicId}/tasks`, { title: 'Plain task', assigneeIds: [emp.id] });
    const readiness = await fx.app.get(TaskCompletionEngineService).evaluateCompletionReadiness(fx.actors.orgAOwner.id, plain.id, { skipPermissionCheck: true });
    expect(readiness.blockers.map((b: any) => b.category)).not.toContain('MATERIALS');
    await reconcile();
  });
});
