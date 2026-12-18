import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

/** Master Prompt 04 — deterministic replenishment planning on real PostgreSQL (sections 11, 14, 15, 45). */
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

describe('Deterministic replenishment — PostgreSQL', () => {
  let fx: HierarchyRbacFixture;
  let ws: string;
  let owner: string;
  const api = (p: string) => `/workspaces/${ws}/inventory/${p}`;
  const ok = (method: 'get' | 'post' | 'patch' | 'put', p: string, body?: object) => fx.ok(owner, method, api(p), body);

  beforeAll(async () => {
    process.env.TEST_DATABASE_URL = resolveDbUrl();
    fx = await createHierarchyRbacFixture();
    ws = fx.wsA1Id;
    owner = fx.actors.orgAOwner.token;
    const keys = Array.from(new Set([...GRANTABLE_KEYS, ...ENTITLEMENT_CATALOG.filter((e) => e.kind !== 'LIMIT' && e.available).map((e) => e.key)]));
    await fx.app.get(EntitlementsService).forWorkspace(ws);
    const overrides = JSON.stringify({ grant: keys, revoke: [], limits: { seats: 50, inventory_items_max: 500, inventory_locations_max: 100 } });
    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId: ws },
      create: { workspaceId: ws, billingMode: 'MODULAR', status: 'ACTIVE', billingCycle: 'MONTHLY', features: JSON.stringify(keys), overrides },
      update: { billingMode: 'MODULAR', status: 'ACTIVE', features: JSON.stringify(keys), overrides },
    });
    fx.app.get(EntitlementsService).invalidate(ws);
    fx.app.get(AuthorizationService).invalidatePermissionCache(ws);
    await fx.ok(owner, 'post', `/workspaces/${ws}/resources/modules/inventory/activate`, { includeDependencies: true, presetKey: 'ENTERPRISE' });
    await fx.ok(owner, 'patch', `/workspaces/${ws}/resources/settings`, { moduleKey: 'inventory', settings: { materials: { approvalPolicy: 'NONE', reservationPolicy: 'MANUAL', accountingModel: 'CUSTODY', completionPolicy: 'WARN' } } });
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('explains shortage, counts reservations once, uses only genuine surplus for transfers and rounds purchases to boxes', async () => {
    const uoms = (await ok('get', 'uoms')).uoms;
    const pcs = uoms.find((u: any) => u.code === 'PCS');
    const box = uoms.find((u: any) => u.code === 'BOX');
    const whA = await ok('post', 'locations', { name: 'Store A', code: 'RP-A', locationType: 'WAREHOUSE', isStockHolding: true });
    const whB = await ok('post', 'locations', { name: 'Store B', code: 'RP-B', locationType: 'WAREHOUSE', isStockHolding: true, allowedRoleKeys: ['OWNER'] });
    const item = await ok('post', 'items', { name: 'Fuel filter', classification: 'CONSUMABLE', baseUomId: pcs.id, defaultPurchaseUomId: box.id, reorderPoint: '20' });
    await ok('post', 'uoms/conversions', { itemId: item.id, fromUomId: box.id, toUomId: pcs.id, factor: '12' });

    // Nothing in stock and no demand: no shortage is invented beyond the target
    let plan = await ok('get', `stock/replenishment?itemId=${item.id}`);
    expect(plan.lines).toEqual([]);

    await ok('post', 'stock/receipts', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: item.id, quantity: '50', unitCost: '30' }] });
    await ok('post', 'stock/receipts', { idempotencyKey: k(), locationId: whB.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: item.id, quantity: '30', unitCost: '30' }] });
    await ok('post', 'reservations', { idempotencyKey: k(), locationId: whA.id, itemId: item.id, quantity: '10' });
    const mr = await ok('post', 'material-requests', { idempotencyKey: k(), sourceLocationId: whA.id, lines: [{ itemId: item.id, quantity: '40' }] });
    await ok('post', `material-requests/${mr.id}/submit`, { idempotencyKey: k() });
    const t = await ok('post', 'transfers', { idempotencyKey: k(), sourceLocationId: whB.id, destinationLocationId: whA.id, lines: [{ itemId: item.id, quantity: '5' }] });
    await ok('post', `transfers/${t.id}/dispatch`, { idempotencyKey: k() });

    plan = await ok('get', `stock/replenishment?itemId=${item.id}`);
    const a = plan.lines.find((l: any) => l.location.id === whA.id);
    const b = plan.lines.find((l: any) => l.location.id === whB.id);
    // A: free 40 (50 - 10 reserved) - demand 40 + incoming 5 = 5; target 20 -> shortage 15
    expect(a).toMatchObject({ usable: '50', reserved: '10', free: '40', openDemand: '40', incomingInTransit: '5', projected: '5', target: '20', shortage: '15' });
    // B: 25 usable after dispatch, target 20 -> only 5 is genuine surplus
    expect(b).toMatchObject({ free: '25', shortage: '0' });
    expect(a.suggestedTransfers).toEqual([{ fromLocationId: whB.id, fromLocationName: 'Store B', quantity: '5' }]);
    // Remaining 10 rounds up to one box of 12 (2 over the need)
    expect(a.suggestedPurchase).toEqual({ baseQuantity: '12', purchaseUnits: '1', purchaseUnit: 'BOX', excessOverNeed: '2' });
    expect(a.estimatedPurchaseValueAtAverageCost).toBe('360');
    expect(a.explanation).toContain('shortage 15');

    // Reserving the approved request moves quantity from demand into reserved: projection unchanged (no double subtraction)
    await ok('post', `material-requests/${mr.id}/reserve`, { idempotencyKey: k() });
    plan = await ok('get', `stock/replenishment?itemId=${item.id}`);
    const a2 = plan.lines.find((l: any) => l.location.id === whA.id);
    expect(a2).toMatchObject({ reserved: '50', free: '0', openDemand: '0', projected: '5', shortage: '15' });

    // Read-only: planning changed nothing
    expect(await fx.prisma.inventoryTransfer.count({ where: { workspaceId: ws } })).toBe(1);

    // An employee who cannot see Store B gets no transfer suggestion from it and no costs
    const emp = fx.actors.level4Employee;
    const mem = await fx.prisma.workspaceMembership.findFirst({ where: { workspaceId: ws, userId: emp.id }, select: { roleId: true } });
    const perm = await fx.prisma.permission.upsert({ where: { key: PermissionKey.INVENTORY_STOCK_READ }, create: { key: PermissionKey.INVENTORY_STOCK_READ, name: 'x', category: 'INVENTORY' }, update: {} });
    await fx.prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: mem!.roleId!, permissionId: perm.id } },
      create: { roleId: mem!.roleId!, permissionId: perm.id, granted: true, scope: 'ALL' },
      update: { granted: true },
    });
    fx.app.get(AuthorizationService).invalidatePermissionCache(ws);
    const empPlan = await fx.ok(emp.token, 'get', api(`stock/replenishment?itemId=${item.id}`));
    expect(empPlan.lines.map((l: any) => l.location.id)).toEqual([whA.id]);
    expect(empPlan.lines[0].suggestedTransfers).toEqual([]);
    expect(empPlan.lines[0].suggestedPurchase).toMatchObject({ baseQuantity: '24', purchaseUnits: '2' });
    expect(empPlan.lines[0]).not.toHaveProperty('estimatedPurchaseValueAtAverageCost');
  });
});
