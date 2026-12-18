import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { StockPostingEngine } from '../../src/modules/inventory/stock/stock-posting.engine';
import { InventoryStockReadService } from '../../src/modules/inventory/stock/inventory-stock-read.service';
import { InventoryReservationsService } from '../../src/modules/inventory/stock/inventory-reservations.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

/**
 * Master Prompt 02 — Inventory Core Engine on a real PostgreSQL database.
 * Concurrency scenarios fire requests in parallel through the HTTP stack; each request runs in
 * its own pooled connection and its own database transaction, so races are genuine.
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

describe('Inventory Core Engine — PostgreSQL ledger, concurrency, valuation and security', () => {
  let fx: HierarchyRbacFixture;
  let wsA: string;
  let wsB: string;
  let owner: string;
  let ownerB: string;
  let pcs: any;
  let box: any;
  let kg: any;
  let g: any;
  let whA: any;
  let whB: any;
  let vault: any;
  let locB: any;

  const api = (ws: string, p: string) => `/workspaces/${ws}/inventory/${p}`;
  const post = (token: string, ws: string, p: string, body: object) => fx.call(token, 'post', api(ws, p), body);
  const get = (token: string, ws: string, p: string) => fx.call(token, 'get', api(ws, p));
  const okPost = (ws: string, p: string, body: object) => fx.ok(owner, 'post', api(ws, p), body);
  const errCode = (res: any) => res.body?.error?.code;

  const grantPlan = async (workspaceId: string) => {
    const keys = Array.from(new Set([...GRANTABLE_KEYS, ...ENTITLEMENT_CATALOG.filter((e) => e.kind !== 'LIMIT' && e.available).map((e) => e.key)]));
    await fx.app.get(EntitlementsService).forWorkspace(workspaceId);
    const overrides = JSON.stringify({
      grant: keys,
      revoke: [],
      limits: { seats: 50, records_types_max: 25, records_max: 500, records_custom_fields_max: 50, inventory_items_max: 2000, inventory_variants_max: 1000, inventory_locations_max: 100, resource_import_rows_max: 1000 },
    });
    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: { workspaceId, billingMode: 'MODULAR', status: 'ACTIVE', billingCycle: 'MONTHLY', features: JSON.stringify(keys), overrides },
      update: { billingMode: 'MODULAR', status: 'ACTIVE', features: JSON.stringify(keys), overrides },
    });
    fx.app.get(EntitlementsService).invalidate(workspaceId);
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };

  const setPerm = async (workspaceId: string, userId: string, permissionKey: string, granted: boolean) => {
    const mem = await fx.prisma.workspaceMembership.findFirst({ where: { workspaceId, userId }, select: { roleId: true } });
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
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };

  const newItem = async (ws: string, name: string, extra: Record<string, unknown> = {}, token = owner) =>
    fx.ok(token, 'post', api(ws, 'items'), { name: `${name} ${randomUUID().slice(0, 6)}`, classification: 'STOCKABLE', baseUomId: pcs.id, currency: 'INR', ...extra });

  const balance = async (itemId: string, locationId: string, state = 'AVAILABLE') => {
    const rows = await fx.prisma.inventoryBalance.findMany({ where: { itemId, locationId, stockState: state } });
    expect(rows.length).toBeLessThanOrEqual(1);
    return { qty: rows[0] ? D(rows[0].quantity).toFixed() : '0', reserved: rows[0] ? D(rows[0].reservedQuantity).toFixed() : '0', rows: rows.length };
  };
  const pool = async (itemId: string) => {
    const p = await fx.prisma.inventoryValuationPool.findFirst({ where: { itemId } });
    return { qty: p ? D(p.quantity).toFixed() : '0', value: p ? D(p.value).toFixed() : '0' };
  };
  const reconcile = async (ws: string) => {
    const r = await fx.app.get(InventoryStockReadService).runReconciliation(ws);
    if (!r.healthy) throw new Error(`Reconciliation failed: ${JSON.stringify(r.findings, null, 2)}`);
    return r;
  };
  const receive = (ws: string, itemId: string, locationId: string, quantity: string, unitCost = '10', extra: object = {}) =>
    okPost(ws, 'stock/receipts', { idempotencyKey: k(), locationId, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId, quantity, unitCost }], ...extra });
  const clearLimiter = () => fx.limiter?.memoryStore?.clear?.();

  beforeAll(async () => {
    process.env.TEST_DATABASE_URL = resolveDbUrl();
    fx = await createHierarchyRbacFixture();
    wsA = fx.wsA1Id;
    wsB = fx.wsB1Id;
    owner = fx.actors.orgAOwner.token;
    ownerB = fx.actors.orgBOwner.token;
    await grantPlan(wsA);
    await grantPlan(wsB);
    for (const [ws, tok] of [[wsA, owner], [wsB, ownerB]] as const) {
      await fx.ok(tok, 'post', `/workspaces/${ws}/resources/modules/inventory/activate`, { includeDependencies: true, presetKey: 'ENTERPRISE' });
    }
    const uoms = (await fx.ok(owner, 'get', api(wsA, 'uoms'))).uoms;
    pcs = uoms.find((u: any) => u.code === 'PCS');
    box = uoms.find((u: any) => u.code === 'BOX');
    kg = uoms.find((u: any) => u.code === 'KG');
    g = uoms.find((u: any) => u.code === 'G');
    whA = await fx.ok(owner, 'post', api(wsA, 'locations'), { name: 'Main Warehouse', code: 'WH-A', locationType: 'WAREHOUSE', isStockHolding: true });
    whB = await fx.ok(owner, 'post', api(wsA, 'locations'), { name: 'Branch Store', code: 'WH-B', locationType: 'WAREHOUSE', isStockHolding: true });
    vault = await fx.ok(owner, 'post', api(wsA, 'locations'), { name: 'Owner Vault', code: 'VAULT', locationType: 'WAREHOUSE', isStockHolding: true, allowedRoleKeys: ['OWNER'] });
    locB = await fx.ok(ownerB, 'post', api(wsB, 'locations'), { name: 'Other Tenant WH', code: 'OT-1', locationType: 'WAREHOUSE', isStockHolding: true });
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('keeps stock features opt-in: a workspace without the stock ledger feature cannot post', async () => {
    const off = fx.wsA2Id;
    const res = await post(owner, off, 'stock/receipts', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: randomUUID(), quantity: '1', unitCost: '1' }] });
    expect(res.status).toBe(403);
    const stock = await get(owner, off, 'stock');
    expect(stock.status).toBe(403);
  });

  it('posts opening stock and receipts with exact unit conversion snapshots and validation', async () => {
    const bolt = await newItem(wsA, 'Bolt');
    await okPost(wsA, 'uoms/conversions', { itemId: bolt.id, fromUomId: box.id, toUomId: pcs.id, factor: '24' });
    const opening = await okPost(wsA, 'stock/opening', { idempotencyKey: k(), locationId: whA.id, effectiveDate: '2026-01-01', lines: [{ itemId: bolt.id, quantity: '100', unitCost: '100' }] });
    expect(opening.reference).toMatch(/^OPN-/);
    expect(opening.effectiveDate).toBe('2026-01-01');

    const dupOpening = await post(owner, wsA, 'stock/opening', { idempotencyKey: k(), locationId: whA.id, lines: [{ itemId: bolt.id, quantity: '5', unitCost: '1' }] });
    expect(dupOpening.status).toBe(409);
    expect(errCode(dupOpening)).toBe('OPENING_BALANCE_EXISTS');

    // 3 boxes of 24 -> 72 pieces, conversion snapshot preserved
    const rcv = await okPost(wsA, 'stock/receipts', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'EXTERNAL_SUPPLY', lines: [{ itemId: bolt.id, quantity: '3', uomId: box.id, unitCost: '2400' }] });
    expect(rcv.movements[0].quantity).toBe('72');
    expect(rcv.movements[0].enteredQuantity).toBe('3');
    expect(rcv.movements[0].enteredUom).toBe('BOX');
    expect(rcv.movements[0].conversionFactor).toBe('24');
    expect(rcv.movements[0].extendedCost).toBe('7200');
    expect((await balance(bolt.id, whA.id)).qty).toBe('172');

    // Fractional pieces rejected (PCS precision 0); NaN-like and negative rejected; backdating rejected
    for (const quantity of ['1.5', '-3', 'NaN', '1e3', 'Infinity']) {
      const r = await post(owner, wsA, 'stock/receipts', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: bolt.id, quantity, unitCost: '1' }] });
      expect(r.status).toBe(400);
    }
    const back = await post(owner, wsA, 'stock/receipts', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: bolt.id, quantity: '1', unitCost: '1' }], effectiveDate: '2025-01-01' });
    expect(back.status).toBe(400);
    // Missing cost is never silently zero; zero needs confirmation
    const noCost = await post(owner, wsA, 'stock/receipts', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: bolt.id, quantity: '1' }] });
    expect(errCode(noCost)).toBe('VALUATION_POLICY_CONFLICT');
    const zero = await post(owner, wsA, 'stock/receipts', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: bolt.id, quantity: '1', unitCost: '0' }] });
    expect(errCode(zero)).toBe('ZERO_COST_NOT_CONFIRMED');

    // Grams into a kilogram item: 250 g -> 0.25 kg (exact inverse conversion)
    const flour = await newItem(wsA, 'Flour', { baseUomId: kg.id });
    const fr = await receive(wsA, flour.id, whA.id, '250', '0.05', {});
    expect(fr.movements[0].quantity).toBe('250');
    const fg = await okPost(wsA, 'stock/receipts', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: flour.id, quantity: '250', uomId: g.id, unitCost: '0.05' }] });
    expect(fg.movements[0].quantity).toBe('0.25');

    // Tracked items cannot post until batch/serial ships; base unit locks after history
    const tracked = await newItem(wsA, 'Batch Milk', { trackingMode: 'BATCH' });
    const tr = await post(owner, wsA, 'stock/receipts', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: tracked.id, quantity: '1', unitCost: '1' }] });
    expect(errCode(tr)).toBe('TRACKING_NOT_AVAILABLE');
    const lockUnit = await fx.call(owner, 'patch', api(wsA, `items/${bolt.id}`), { baseUomId: kg.id });
    expect(lockUnit.status).toBe(409);
    expect(errCode(lockUnit)).toBe('BASE_UNIT_LOCKED');
    const archiveWithStock = await fx.call(owner, 'delete', api(wsA, `items/${bolt.id}`));
    expect([404, 409]).toContain(archiveWithStock.status);

    // Grouping (non stock-holding) locations cannot hold stock
    const zone = await fx.ok(owner, 'post', api(wsA, 'locations'), { name: 'North Zone', locationType: 'ZONE', isStockHolding: false });
    const zr = await post(owner, wsA, 'stock/receipts', { idempotencyKey: k(), locationId: zone.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: bolt.id, quantity: '1', unitCost: '1' }] });
    expect(errCode(zr)).toBe('INVALID_STOCK_LOCATION');
    await reconcile(wsA);
  });

  it('values stock at weighted average exactly (100 @ 100 + 50 @ 130 -> 110; issue 20 = 2,200)', async () => {
    const item = await newItem(wsA, 'Cable');
    await receive(wsA, item.id, whA.id, '100', '100');
    await receive(wsA, item.id, whA.id, '50', '130');
    expect(await pool(item.id)).toEqual({ qty: '150', value: '16500' });
    const iss = await okPost(wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item.id, quantity: '20' }] });
    expect(iss.movements[0].extendedCost).toBe('-2200');
    expect(iss.movements[0].unitCost).toBe('110');
    expect(await pool(item.id)).toEqual({ qty: '130', value: '14300' });
    // Full depletion takes the whole remaining value: no residue
    await okPost(wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item.id, quantity: '130' }] });
    expect(await pool(item.id)).toEqual({ qty: '0', value: '0' });
  });

  it('51.1 concurrent issues: 8 + 8 against 10 -> exactly one succeeds, 2 remain, never negative', async () => {
    const item = await newItem(wsA, 'Race Issue');
    await receive(wsA, item.id, whA.id, '10');
    clearLimiter();
    const [a, b] = await Promise.all([0, 1].map(() =>
      post(owner, wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item.id, quantity: '8' }] })));
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 409]);
    expect(errCode([a, b].find((r) => r.status === 409))).toBe('INSUFFICIENT_AVAILABLE_STOCK');
    expect((await balance(item.id, whA.id)).qty).toBe('2');
    expect(await fx.prisma.inventoryMovement.count({ where: { itemId: item.id, movementType: 'ISSUE' } })).toBe(1);
    await reconcile(wsA);
  });

  it('51.2 / 51.3 concurrent reservations and reservation-vs-issue never overcommit', async () => {
    const item = await newItem(wsA, 'Race Reserve');
    await receive(wsA, item.id, whA.id, '10');
    clearLimiter();
    const res = await Promise.all([0, 1].map(() =>
      post(owner, wsA, 'reservations', { idempotencyKey: k(), locationId: whA.id, itemId: item.id, quantity: '7' })));
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await balance(item.id, whA.id)).toMatchObject({ qty: '10', reserved: '7' });

    const item2 = await newItem(wsA, 'Race Reserve Issue');
    await receive(wsA, item2.id, whA.id, '10');
    clearLimiter();
    const [r1, r2] = await Promise.all([
      post(owner, wsA, 'reservations', { idempotencyKey: k(), locationId: whA.id, itemId: item2.id, quantity: '8' }),
      post(owner, wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item2.id, quantity: '8' }] }),
    ]);
    expect([r1.status, r2.status].filter((s) => s === 201).length).toBe(1);
    const b = await balance(item2.id, whA.id);
    expect(D(b.qty).minus(D(b.reserved)).gte(0)).toBe(true);
    expect(['2', '10']).toContain(b.qty);
    await reconcile(wsA);
  });

  it('51.4 / 51.5 idempotency: concurrent duplicates post once; key reuse with a different payload is rejected', async () => {
    const item = await newItem(wsA, 'Idem');
    const key = k();
    const body = { idempotencyKey: key, locationId: whA.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: item.id, quantity: '50', unitCost: '3' }] };
    clearLimiter();
    const results = await Promise.all([0, 1, 2].map(() => post(owner, wsA, 'stock/receipts', body)));
    for (const r of results) expect([201, 409]).toContain(r.status);
    const ok = results.filter((r) => r.status === 201).map((r) => r.body.data);
    expect(new Set(ok.map((o: any) => o.id)).size).toBe(1);
    expect((await balance(item.id, whA.id)).qty).toBe('50');
    expect(await fx.prisma.inventoryTransaction.count({ where: { workspaceId: wsA, externalReference: null, transactionType: 'RECEIPT', commandId: { not: '' } , id: ok[0].id } })).toBe(1);

    // Lost response: client retries with the same key -> original transaction, no new stock
    const retry = await okPost(wsA, 'stock/receipts', body);
    expect(retry.id).toBe(ok[0].id);
    expect(retry.idempotentReplay).toBe(true);
    expect((await balance(item.id, whA.id)).qty).toBe('50');

    const mismatch = await post(owner, wsA, 'stock/receipts', { ...body, lines: [{ itemId: item.id, quantity: '500', unitCost: '3' }] });
    expect(mismatch.status).toBe(409);
    expect(errCode(mismatch)).toBe('DUPLICATE_IDEMPOTENCY_KEY');
    expect((await balance(item.id, whA.id)).qty).toBe('50');

    // Same key in another workspace is independent
    const itemB = await newItem(wsB, 'Idem B', { baseUomId: (await fx.ok(ownerB, 'get', api(wsB, 'uoms'))).uoms.find((u: any) => u.code === 'PCS').id }, ownerB);
    const inB = await fx.call(ownerB, 'post', api(wsB, 'stock/receipts'), { ...body, locationId: locB.id, lines: [{ itemId: itemB.id, quantity: '50', unitCost: '3' }] });
    expect(inB.status).toBe(201);
  });

  it('51.6 first balance row race: 10 + 20 received concurrently -> one row holding 30', async () => {
    const item = await newItem(wsA, 'First Row');
    clearLimiter();
    const rs = await Promise.all(['10', '20'].map((q) => post(owner, wsA, 'stock/receipts', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: item.id, quantity: q, unitCost: '1' }] })));
    expect(rs.map((r) => r.status)).toEqual([201, 201]);
    const b = await balance(item.id, whA.id);
    expect(b).toMatchObject({ qty: '30', rows: 1 });
    await reconcile(wsA);
  });

  it('51.18 / 51.7 / 51.8 transfers conserve stock, partial states are visible, duplicate dispatch/receipt cannot double-move', async () => {
    const item = await newItem(wsA, 'Transfer');
    await receive(wsA, item.id, whA.id, '100', '5');
    const tr = await okPost(wsA, 'transfers', { idempotencyKey: k(), sourceLocationId: whA.id, destinationLocationId: whB.id, lines: [{ itemId: item.id, quantity: '30' }] });
    expect(tr.status).toBe('READY');
    const lineId = tr.lines[0].id;

    clearLimiter();
    const dispatches = await Promise.all([0, 1].map(() => fx.call(owner, 'post', api(wsA, `transfers/${tr.id}/dispatch`), { idempotencyKey: k(), lines: [{ lineId, quantity: '30' }] })));
    expect(dispatches.map((d) => d.status).sort()).toEqual([200, 409]);
    expect((await balance(item.id, whA.id)).qty).toBe('70');
    expect((await balance(item.id, whB.id, 'IN_TRANSIT')).qty).toBe('30');
    expect((await balance(item.id, whB.id)).qty).toBe('0');
    expect(await pool(item.id)).toEqual({ qty: '100', value: '500' });

    // Partial receipt: 20 of 30
    const part = await fx.ok(owner, 'post', api(wsA, `transfers/${tr.id}/receive`), { idempotencyKey: k(), lines: [{ lineId, quantity: '20' }] });
    expect(part.transfer.status).toBe('PARTIALLY_RECEIVED');
    expect(part.transfer.lines[0]).toMatchObject({ requested: '30', dispatched: '30', received: '20', inTransit: '10' });

    clearLimiter();
    const receipts = await Promise.all([0, 1].map(() => fx.call(owner, 'post', api(wsA, `transfers/${tr.id}/receive`), { idempotencyKey: k(), lines: [{ lineId, quantity: '10' }] })));
    expect(receipts.map((d) => d.status).sort()).toEqual([200, 409]);
    expect((await balance(item.id, whA.id)).qty).toBe('70');
    expect((await balance(item.id, whB.id)).qty).toBe('30');
    expect((await balance(item.id, whB.id, 'IN_TRANSIT')).qty).toBe('0');
    const done = await fx.ok(owner, 'get', api(wsA, `transfers/${tr.id}`));
    expect(done.status).toBe('RECEIVED');
    expect(await pool(item.id)).toEqual({ qty: '100', value: '500' });

    // Return in transit to source; cancellation after dispatch never erases movements
    const tr2 = await okPost(wsA, 'transfers', { idempotencyKey: k(), sourceLocationId: whA.id, destinationLocationId: whB.id, lines: [{ itemId: item.id, quantity: '10' }] });
    await fx.ok(owner, 'post', api(wsA, `transfers/${tr2.id}/dispatch`), { idempotencyKey: k() });
    const blockedCancel = await fx.call(owner, 'post', api(wsA, `transfers/${tr2.id}/cancel`), { expectedVersion: 2 });
    expect(blockedCancel.status).toBe(409);
    const back = await fx.ok(owner, 'post', api(wsA, `transfers/${tr2.id}/return-to-source`), { idempotencyKey: k() });
    expect(back.transfer.status).toBe('CLOSED');
    expect((await balance(item.id, whA.id)).qty).toBe('70');
    await reconcile(wsA);
  });

  it('51.9 opposite-direction transfers run concurrently without deadlock and reconcile', async () => {
    const item = await newItem(wsA, 'Ping Pong');
    await receive(wsA, item.id, whA.id, '50', '2');
    await receive(wsA, item.id, whB.id, '50', '2');
    const make = async (from: string, to: string) =>
      okPost(wsA, 'transfers', { idempotencyKey: k(), sourceLocationId: from, destinationLocationId: to, lines: [{ itemId: item.id, quantity: '1' }] });
    const ab = await Promise.all(Array.from({ length: 5 }, () => make(whA.id, whB.id)));
    const ba = await Promise.all(Array.from({ length: 5 }, () => make(whB.id, whA.id)));
    clearLimiter();
    const all = await Promise.all([...ab, ...ba].map((t) => fx.call(owner, 'post', api(wsA, `transfers/${t.id}/dispatch`), { idempotencyKey: k() })));
    expect(all.every((r) => r.status === 200)).toBe(true);
    const all2 = await Promise.all([...ab, ...ba].map((t) => fx.call(owner, 'post', api(wsA, `transfers/${t.id}/receive`), { idempotencyKey: k() })));
    expect(all2.every((r) => r.status === 200)).toBe(true);
    expect((await balance(item.id, whA.id)).qty).toBe('50');
    expect((await balance(item.id, whB.id)).qty).toBe('50');
    await reconcile(wsA);
  });

  it('51.10 / 51.11 reservation fulfilment, expiry and release races resolve to one valid state', async () => {
    const item = await newItem(wsA, 'Reserve Flow');
    await receive(wsA, item.id, whA.id, '10');
    const r = await okPost(wsA, 'reservations', { idempotencyKey: k(), locationId: whA.id, itemId: item.id, quantity: '6', expiresAt: new Date(Date.now() + 60000).toISOString() });
    // Partial fulfilment through a reservation-linked issue
    await okPost(wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', reservationId: r.id, lines: [{ itemId: item.id, quantity: '2' }] });
    let cur = await fx.ok(owner, 'get', api(wsA, `reservations/${r.id}`));
    expect(cur).toMatchObject({ status: 'PARTIALLY_FULFILLED', outstandingQuantity: '4' });
    expect(await balance(item.id, whA.id)).toMatchObject({ qty: '8', reserved: '4' });

    // Concurrent releases: freed exactly once
    clearLimiter();
    const rels = await Promise.all([0, 1, 2].map(() => fx.call(owner, 'post', api(wsA, `reservations/${r.id}/release`), { idempotencyKey: k() })));
    expect(rels.filter((x) => x.status === 200).length).toBe(1);
    expect(await balance(item.id, whA.id)).toMatchObject({ qty: '8', reserved: '0' });

    // Expiry racing fulfilment: force the reservation past expiry, then race worker vs issue
    const r2 = await okPost(wsA, 'reservations', { idempotencyKey: k(), locationId: whA.id, itemId: item.id, quantity: '5', expiresAt: new Date(Date.now() + 60000).toISOString() });
    await fx.prisma.$executeRaw`UPDATE "inventory_reservations" SET "expires_at" = (now() AT TIME ZONE 'UTC') - interval '1 second' WHERE "id" = ${r2.id}`;
    const [exp, iss] = await Promise.all([
      fx.app.get(InventoryReservationsService).expireDue(wsA),
      post(owner, wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', reservationId: r2.id, lines: [{ itemId: item.id, quantity: '5' }] }),
    ]);
    expect(iss.status).toBe(409);
    expect(errCode(iss)).toBe('RESERVATION_EXPIRED');
    cur = await fx.ok(owner, 'get', api(wsA, `reservations/${r2.id}`));
    expect(cur.status).toBe('EXPIRED');
    expect(exp.expired).toBeLessThanOrEqual(1);
    expect(await balance(item.id, whA.id)).toMatchObject({ qty: '8', reserved: '0' });

    // An expired-but-unswept reservation never blocks a direct issue
    const r3 = await okPost(wsA, 'reservations', { idempotencyKey: k(), locationId: whA.id, itemId: item.id, quantity: '8', expiresAt: new Date(Date.now() + 60000).toISOString() });
    const blocked = await post(owner, wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item.id, quantity: '1' }] });
    expect(errCode(blocked)).toBe('INSUFFICIENT_AVAILABLE_STOCK');
    expect(blocked.body.error.stock).toMatchObject({ requested: '1', physical: '8', available: '0' });
    await fx.prisma.$executeRaw`UPDATE "inventory_reservations" SET "expires_at" = (now() AT TIME ZONE 'UTC') - interval '1 second' WHERE "id" = ${r3.id}`;
    await okPost(wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item.id, quantity: '8' }] });
    expect((await fx.ok(owner, 'get', api(wsA, `reservations/${r3.id}`))).status).toBe('EXPIRED');
    expect(await balance(item.id, whA.id)).toMatchObject({ qty: '0', reserved: '0' });
    await reconcile(wsA);
  });

  it('51.16 quality states: 100 pending inspection -> 95 accepted, 5 quarantined; restricted stock cannot be issued', async () => {
    const item = await newItem(wsA, 'Inspected');
    await receive(wsA, item.id, whA.id, '100', '1', { targetState: 'PENDING_INSPECTION' });
    let s = await fx.ok(owner, 'get', api(wsA, `stock?itemId=${item.id}`));
    expect(s.items[0]).toMatchObject({ physical: '100', available: '0', pendingInspection: '100' });
    const blocked = await post(owner, wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item.id, quantity: '1' }] });
    expect(errCode(blocked)).toBe('INSUFFICIENT_AVAILABLE_STOCK');
    await okPost(wsA, 'stock/condition-changes', { idempotencyKey: k(), locationId: whA.id, fromState: 'PENDING_INSPECTION', toState: 'AVAILABLE', reason: 'Inspection passed', lines: [{ itemId: item.id, quantity: '95' }] });
    await okPost(wsA, 'stock/condition-changes', { idempotencyKey: k(), locationId: whA.id, fromState: 'PENDING_INSPECTION', toState: 'QUARANTINED', reason: 'Seal broken', lines: [{ itemId: item.id, quantity: '5' }] });
    s = await fx.ok(owner, 'get', api(wsA, `stock?itemId=${item.id}`));
    expect(s.items[0]).toMatchObject({ physical: '100', available: '95', quarantined: '5', pendingInspection: '0' });
    expect(await pool(item.id)).toEqual({ qty: '100', value: '100' });
    // Disposal of quarantined stock is an explicit adjustment from that state
    await okPost(wsA, 'stock/adjustments', { idempotencyKey: k(), locationId: whA.id, direction: 'DECREASE', reasonCode: 'DISPOSAL', stockState: 'QUARANTINED', notes: 'Destroyed', lines: [{ itemId: item.id, quantity: '5' }] });
    expect(await pool(item.id)).toEqual({ qty: '95', value: '95' });
    const w = await fx.ok(owner, 'get', api(wsA, 'stock/wastage'));
    expect(w.items.find((x: any) => x.item.id === item.id)).toMatchObject({ reasonCode: 'DISPOSAL', quantity: '5', value: '5' });
    await reconcile(wsA);
  });

  it('51.19 / 51.20 / 51.21 returns are capped by the original issue and reversals post once', async () => {
    const item = await newItem(wsA, 'Returnable');
    await receive(wsA, item.id, whA.id, '20', '7');
    const iss = await okPost(wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item.id, quantity: '10' }] });
    const mv = iss.movements[0].id;
    await okPost(wsA, 'stock/returns', { idempotencyKey: k(), sourceTransactionId: iss.id, reason: 'Unused', lines: [{ sourceMovementId: mv, quantity: '6' }] });
    const over = await post(owner, wsA, 'stock/returns', { idempotencyKey: k(), sourceTransactionId: iss.id, reason: 'Too many', lines: [{ sourceMovementId: mv, quantity: '5' }] });
    expect(errCode(over)).toBe('RETURN_EXCEEDS_SOURCE');
    expect(over.body.error.stock).toMatchObject({ returnable: '4' });
    clearLimiter();
    const racing = await Promise.all([0, 1].map(() => post(owner, wsA, 'stock/returns', { idempotencyKey: k(), sourceTransactionId: iss.id, reason: 'Race', lines: [{ sourceMovementId: mv, quantity: '3' }] })));
    expect(racing.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await balance(item.id, whA.id)).qty).toBe('19');
    expect(await pool(item.id)).toEqual({ qty: '19', value: '133' });

    // Reversal race on a receipt: at most one posts; the original stays untouched
    const rcv = await receive(wsA, item.id, whA.id, '5', '7');
    clearLimiter();
    const revs = await Promise.all([0, 1].map(() => fx.call(owner, 'post', api(wsA, `stock/transactions/${rcv.id}/reverse`), { idempotencyKey: k(), reason: 'Wrong item' })));
    expect(revs.map((r) => r.status).sort()).toEqual([201, 409]);
    const original = await fx.ok(owner, 'get', api(wsA, `stock/transactions/${rcv.id}`));
    expect(original.reversedBy).toBeTruthy();
    expect(original.movements[0].quantity).toBe('5');
    expect((await balance(item.id, whA.id)).qty).toBe('19');
    await reconcile(wsA);
  });

  it('51.22 / 51.23 multi-line documents are atomic and injected failures roll back everything', async () => {
    const a = await newItem(wsA, 'Atomic A');
    const b = await newItem(wsA, 'Atomic B');
    await receive(wsA, a.id, whA.id, '10');
    await receive(wsA, b.id, whA.id, '1');
    const res = await post(owner, wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: a.id, quantity: '5' }, { itemId: b.id, quantity: '5' }] });
    expect(errCode(res)).toBe('INSUFFICIENT_AVAILABLE_STOCK');
    expect((await balance(a.id, whA.id)).qty).toBe('10');

    const engine = fx.app.get(StockPostingEngine);
    const before = await fx.prisma.inventoryMovement.count({ where: { workspaceId: wsA } });
    for (const point of ['after-movements', 'after-balances'] as const) {
      engine.testFailpoint = point;
      const key = k();
      const failed = await post(owner, wsA, 'stock/issues', { idempotencyKey: key, locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: a.id, quantity: '5' }] });
      engine.testFailpoint = null;
      expect(failed.status).toBe(500);
      expect(await fx.prisma.inventoryCommand.count({ where: { idempotencyKey: key } })).toBe(0);
    }
    expect(await fx.prisma.inventoryMovement.count({ where: { workspaceId: wsA } })).toBe(before);
    expect((await balance(a.id, whA.id)).qty).toBe('10');
    await reconcile(wsA);
  });

  it('51.24 / 51.25 / 51.26 concurrent receipts and issues keep weighted-average value exact; tiny decimals never drift', async () => {
    const item = await newItem(wsA, 'Valuation Race', { baseUomId: kg.id });
    await receive(wsA, item.id, whA.id, '100', '3.3333');
    clearLimiter();
    const ops = await Promise.all(Array.from({ length: 12 }, (_, i) =>
      i % 2 === 0
        ? post(owner, wsA, 'stock/receipts', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: item.id, quantity: '7.125', unitCost: '4.17' }] })
        : post(owner, wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item.id, quantity: '9.001' }] })));
    expect(ops.every((r) => r.status === 201)).toBe(true);
    // 100 + 6 * 7.125 - 6 * 9.001 = 88.744 exactly
    expect(await pool(item.id)).toMatchObject({ qty: '88.744' });
    for (let i = 0; i < 20; i++) {
      await okPost(wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'CONSUMPTION', lines: [{ itemId: item.id, quantity: '0.001' }] });
    }
    const p = await pool(item.id);
    expect(p.qty).toBe('88.724');
    await okPost(wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'CONSUMPTION', lines: [{ itemId: item.id, quantity: '88.724' }] });
    expect(await pool(item.id)).toEqual({ qty: '0', value: '0' });
    await reconcile(wsA);
  });

  it('51.28 / 6.7 module deactivation racing postings: nothing commits after the module is off', async () => {
    const item = await newItem(wsA, 'Deactivation Race');
    await receive(wsA, item.id, whA.id, '100');
    clearLimiter();
    const issuing = Array.from({ length: 6 }, () =>
      post(owner, wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item.id, quantity: '1' }] }));
    const deact = fx.call(owner, 'post', `/workspaces/${wsA}/resources/modules/inventory/deactivate`, {});
    const results = await Promise.all([...issuing, deact]);
    const deactRes = results[results.length - 1];
    expect(deactRes.status).toBeLessThan(300);
    const state = await fx.prisma.workspaceResourceModuleState.findFirst({ where: { workspaceId: wsA, moduleKey: 'inventory' } });
    const committed = await fx.prisma.inventoryTransaction.findMany({ where: { workspaceId: wsA, transactionType: 'ISSUE', postedAt: { gt: state!.disabledAt! } } });
    expect(committed.length).toBe(0);
    const ok = results.slice(0, 6).filter((r) => r.status === 201).length;
    expect((await balance(item.id, whA.id)).qty).toBe(String(100 - ok));
    const after = await post(owner, wsA, 'stock/issues', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item.id, quantity: '1' }] });
    expect(after.status).toBe(403);
    // Reactivation preserves every balance and ledger row
    await fx.ok(owner, 'post', `/workspaces/${wsA}/resources/modules/inventory/activate`, { includeDependencies: true, presetKey: 'ENTERPRISE' });
    expect((await balance(item.id, whA.id)).qty).toBe(String(100 - ok));
    await reconcile(wsA);
  });

  it('6.6 unsafe feature deactivation is blocked and previewed', async () => {
    const item = await newItem(wsA, 'Feature Guard');
    await receive(wsA, item.id, whA.id, '5');
    const r = await okPost(wsA, 'reservations', { idempotencyKey: k(), locationId: whA.id, itemId: item.id, quantity: '1' });
    const preview = await fx.ok(owner, 'get', api(wsA, 'stock/feature-impact/inventory_reservations'));
    expect(preview.safeToDisable).toBe(false);
    const state = await fx.prisma.workspaceResourceModuleState.findFirst({ where: { workspaceId: wsA, moduleKey: 'inventory' } });
    const features: string[] = JSON.parse(state!.enabledFeatures);
    const res = await fx.call(owner, 'patch', `/workspaces/${wsA}/resources/settings`, { moduleKey: 'inventory', enabledFeatures: features.filter((f) => f !== 'inventory_reservations' && f !== 'inventory_task_materials') });
    expect(res.status).toBe(409);
    expect(errCode(res)).toBe('FEATURE_DISABLE_UNSAFE');
    const dep = await fx.call(owner, 'patch', `/workspaces/${wsA}/resources/settings`, { moduleKey: 'inventory', enabledFeatures: features.filter((f) => f !== 'inventory_stock_ledger') });
    expect(dep.status).toBe(400);
    expect(errCode(dep)).toBe('FEATURE_DEPENDENCY_MISSING');
    // Release every open reservation (including ones earlier tests left open) through the API.
    const open = await fx.ok(owner, 'get', api(wsA, 'reservations?status=OPEN'));
    expect(open.items.some((x: any) => x.id === r.id)).toBe(true);
    for (const x of open.items) await fx.ok(owner, 'post', api(wsA, `reservations/${x.id}/release`), { idempotencyKey: k() });
    expect((await fx.ok(owner, 'get', api(wsA, 'stock/feature-impact/inventory_reservations'))).safeToDisable).toBe(true);
    await reconcile(wsA);
  });

  it('52 tenant isolation, location security, cost visibility and permission revocation', async () => {
    const item = await newItem(wsA, 'Secure');
    const rcv = await receive(wsA, item.id, whA.id, '10', '42');
    await receive(wsA, item.id, vault.id, '3', '42');

    // Another workspace cannot read or post against wsA objects
    expect([403, 404]).toContain((await fx.call(ownerB, 'get', api(wsA, 'stock'))).status);
    expect([403, 404]).toContain((await fx.call(ownerB, 'get', api(wsB, `stock/transactions/${rcv.id}`))).status);
    const foreign = await fx.call(ownerB, 'post', api(wsB, 'stock/receipts'), { idempotencyKey: k(), locationId: locB.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: item.id, quantity: '1', unitCost: '1' }] });
    expect(foreign.status).toBe(404);
    const foreignLoc = await post(owner, wsA, 'stock/receipts', { idempotencyKey: k(), locationId: locB.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: item.id, quantity: '1', unitCost: '1' }] });
    expect(foreignLoc.status).toBe(404);
    // The database itself refuses cross-workspace references
    await expect(fx.prisma.$executeRaw`INSERT INTO "inventory_balances" ("id","workspace_id","item_id","variant_key","location_id","stock_state")
      VALUES (${randomUUID()}, ${wsB}, ${item.id}, '', ${locB.id}, 'AVAILABLE')`).rejects.toThrow();

    // Employee with stock read but no cost permission, and no access to the owner-only vault
    const emp = fx.actors.level4Employee;
    for (const p of [PermissionKey.INVENTORY_STOCK_READ, PermissionKey.INVENTORY_LEDGER_READ, PermissionKey.INVENTORY_ISSUE, PermissionKey.INVENTORY_READ]) {
      await setPerm(wsA, emp.id, p, true);
    }
    const empStock = await fx.ok(emp.token, 'get', api(wsA, `stock?itemId=${item.id}`));
    expect(empStock.items.map((r: any) => r.location.id)).toEqual([whA.id]);
    expect(empStock.items[0]).not.toHaveProperty('averageUnitCost');
    const empTx = await fx.ok(emp.token, 'get', api(wsA, `stock/transactions/${rcv.id}`));
    expect(empTx.movements[0]).not.toHaveProperty('unitCost');
    expect(empTx).not.toHaveProperty('totalValue');
    expect((await fx.call(emp.token, 'get', api(wsA, 'stock/valuation'))).status).toBe(403);
    const vaultIssue = await post(emp.token, wsA, 'stock/issues', { idempotencyKey: k(), locationId: vault.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item.id, quantity: '1' }] });
    expect(vaultIssue.status).toBe(403);
    expect(errCode(vaultIssue)).toBe('LOCATION_ACCESS_DENIED');
    const empOverview = await fx.ok(emp.token, 'get', api(wsA, 'stock/overview'));
    expect(empOverview).not.toHaveProperty('ownedValueByCurrency');
    expect((await fx.call(emp.token, 'get', api(wsA, `stock/overview?locationId=${vault.id}`))).status).toBe(403);

    // Cannot reach commands without the permission; revocation applies to idempotent replays too
    expect((await post(emp.token, wsA, 'stock/receipts', { idempotencyKey: k(), locationId: whA.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: item.id, quantity: '1', unitCost: '1' }] })).status).toBe(403);
    const key = k();
    const issueBody = { idempotencyKey: key, locationId: whA.id, reasonCode: 'OPERATIONAL_USE', lines: [{ itemId: item.id, quantity: '1' }] };
    expect((await post(emp.token, wsA, 'stock/issues', issueBody)).status).toBe(201);
    await setPerm(wsA, emp.id, PermissionKey.INVENTORY_ISSUE, false);
    expect((await post(emp.token, wsA, 'stock/issues', issueBody)).status).toBe(403);
    expect((await balance(item.id, whA.id)).qty).toBe('9');
  });

  it('keeps the ledger immutable at the database level and reconciles a mixed operation sequence', async () => {
    const mv = await fx.prisma.inventoryMovement.findFirst({ where: { workspaceId: wsA } });
    await expect(fx.prisma.$executeRaw`UPDATE "inventory_movements" SET "quantity" = 999 WHERE "id" = ${mv!.id}`).rejects.toThrow(/INVENTORY_LEDGER_IMMUTABLE/);
    await expect(fx.prisma.$executeRaw`DELETE FROM "inventory_movements" WHERE "id" = ${mv!.id}`).rejects.toThrow(/INVENTORY_LEDGER_IMMUTABLE/);
    await expect(fx.prisma.$executeRaw`UPDATE "inventory_transactions" SET "reference" = 'X' WHERE "id" = ${mv!.transactionId}`).rejects.toThrow(/INVENTORY_LEDGER_IMMUTABLE/);
    const negative = fx.prisma.$executeRaw`UPDATE "inventory_balances" SET "quantity" = -1 WHERE "workspace_id" = ${wsA} AND "id" = (SELECT "id" FROM "inventory_balances" WHERE "workspace_id" = ${wsA} LIMIT 1)`;
    await expect(negative).rejects.toThrow();

    // 51.30: opening, receipt, reservation, issue, transfer, return, hold, adjustment -> ledger == projections
    const item = await newItem(wsA, 'Sequence');
    await okPost(wsA, 'stock/opening', { idempotencyKey: k(), locationId: whB.id, lines: [{ itemId: item.id, quantity: '40', unitCost: '12.5' }] });
    await receive(wsA, item.id, whB.id, '15', '13.1');
    const r = await okPost(wsA, 'reservations', { idempotencyKey: k(), locationId: whB.id, itemId: item.id, quantity: '5' });
    const iss = await okPost(wsA, 'stock/issues', { idempotencyKey: k(), locationId: whB.id, reasonCode: 'OPERATIONAL_USE', reservationId: r.id, lines: [{ itemId: item.id, quantity: '5' }] });
    const t = await okPost(wsA, 'transfers', { idempotencyKey: k(), sourceLocationId: whB.id, destinationLocationId: whA.id, lines: [{ itemId: item.id, quantity: '20' }] });
    await fx.ok(owner, 'post', api(wsA, `transfers/${t.id}/dispatch`), { idempotencyKey: k() });
    await fx.ok(owner, 'post', api(wsA, `transfers/${t.id}/receive`), { idempotencyKey: k(), lines: [{ lineId: t.lines[0].id, quantity: '12' }] });
    await okPost(wsA, 'stock/returns', { idempotencyKey: k(), sourceTransactionId: iss.id, reason: 'Back', targetState: 'DAMAGED', lines: [{ sourceMovementId: iss.movements[0].id, quantity: '2' }] });
    await okPost(wsA, 'stock/condition-changes', { idempotencyKey: k(), locationId: whB.id, fromState: 'AVAILABLE', toState: 'QUARANTINED', reason: 'Hold', lines: [{ itemId: item.id, quantity: '3' }] });
    await okPost(wsA, 'stock/adjustments', { idempotencyKey: k(), locationId: whB.id, direction: 'INCREASE', reasonCode: 'FOUND_STOCK', notes: 'Found on shelf', lines: [{ itemId: item.id, quantity: '1' }] });
    const report = await fx.ok(owner, 'get', api(wsA, 'stock/reconciliation'));
    expect(report.healthy).toBe(true);
    expect(report.findings.filter((f: any) => f.severity === 'CRITICAL')).toEqual([]);
    const hist = await fx.ok(owner, 'get', api(wsA, `stock/history?asOf=${new Date().toISOString().slice(0, 10)}&itemId=${item.id}`));
    const histTotal = hist.items.reduce((s: Prisma.Decimal, x: any) => s.plus(D(x.quantity)), D(0));
    expect(histTotal.toFixed()).toBe('53');
    const ledger = await fx.ok(owner, 'get', api(wsA, `stock/movements?itemId=${item.id}&limit=5`));
    expect(ledger.items.length).toBeGreaterThan(0);
    expect(ledger.nextCursor).toBeTruthy();
  });

  it('whole-workspace deletion still cascades through the immutable ledger', async () => {
    const itemB = await fx.prisma.inventoryItem.findFirst({ where: { workspaceId: wsB } });
    expect(await fx.prisma.inventoryMovement.count({ where: { workspaceId: wsB } })).toBeGreaterThan(0);
    const subB = await fx.prisma.workspaceSubscription.findMany({ where: { workspaceId: wsB }, select: { id: true } });
    if (subB.length) {
      const subIds = subB.map((s) => s.id);
      await fx.prisma.subscriptionEvent.deleteMany({ where: { subscriptionId: { in: subIds } } });
      await fx.prisma.subscriptionItem.deleteMany({ where: { subscriptionId: { in: subIds } } });
    }
    await fx.prisma.workspaceSubscription.deleteMany({ where: { workspaceId: wsB } });
    await fx.prisma.workspace.delete({ where: { id: wsB } });
    expect(await fx.prisma.inventoryMovement.count({ where: { workspaceId: wsB } })).toBe(0);
    expect(itemB).toBeTruthy();
  });
});
