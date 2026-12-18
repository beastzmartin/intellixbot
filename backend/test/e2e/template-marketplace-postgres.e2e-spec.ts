import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { TemplateMarketplaceService } from '../../src/modules/resources/templates/template-marketplace.service';
import { templateItemCode } from '../../src/modules/resources/templates/template-manifest';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

/** Master Prompt 04 — industry template installation on real PostgreSQL (section 44). */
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

describe('Industry template marketplace — PostgreSQL installation, idempotency, conflicts and quotas', () => {
  let fx: HierarchyRbacFixture;
  let wsA: string;
  let owner: string;

  const tpl = (p: string, ws = wsA) => `/workspaces/${ws}/resources/templates${p}`;
  const errCode = (res: any) => res.body?.error?.code;
  const limits = { seats: 50, inventory_items_max: 2000, inventory_locations_max: 200, records_max: 500, records_types_max: 50, records_custom_fields_max: 200 };
  const grantPlan = async (workspaceId: string, lim: Record<string, number> = limits) => {
    const keys = Array.from(new Set([...GRANTABLE_KEYS, ...ENTITLEMENT_CATALOG.filter((e) => e.kind !== 'LIMIT' && e.available).map((e) => e.key)]));
    await fx.app.get(EntitlementsService).forWorkspace(workspaceId);
    const overrides = JSON.stringify({ grant: keys, revoke: [], limits: lim });
    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: { workspaceId, billingMode: 'MODULAR', status: 'ACTIVE', billingCycle: 'MONTHLY', features: JSON.stringify(keys), overrides },
      update: { billingMode: 'MODULAR', status: 'ACTIVE', features: JSON.stringify(keys), overrides },
    });
    fx.app.get(EntitlementsService).invalidate(workspaceId);
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };
  const preview = (key: string, body: object = {}) => fx.ok(owner, 'post', tpl(`/${key}/preview`), body);
  const install = (key: string, body: object) => fx.call(owner, 'post', tpl(`/${key}/install`), body);
  const stockFingerprint = async () => ({
    movements: await fx.prisma.inventoryMovement.count({ where: { workspaceId: wsA } }),
    balances: JSON.stringify(await fx.prisma.inventoryBalance.findMany({ where: { workspaceId: wsA }, orderBy: { id: 'asc' }, select: { id: true, quantity: true, reservedQuantity: true } })),
    pools: JSON.stringify(await fx.prisma.inventoryValuationPool.findMany({ where: { workspaceId: wsA }, orderBy: { id: 'asc' }, select: { id: true, quantity: true, value: true } })),
  });

  beforeAll(async () => {
    process.env.TEST_DATABASE_URL = resolveDbUrl();
    fx = await createHierarchyRbacFixture();
    wsA = fx.wsA1Id;
    owner = fx.actors.orgAOwner.token;
    await grantPlan(wsA);
    await fx.ok(owner, 'post', `/workspaces/${wsA}/resources/modules/inventory/activate`, { includeDependencies: true, presetKey: 'ENTERPRISE' });
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('lists 30+ templates with counts derived from the manifests; employees without permission are refused', async () => {
    const list = await fx.ok(owner, 'get', tpl(''));
    expect(list.items.length).toBeGreaterThanOrEqual(30);
    const salon = list.items.find((t: any) => t.key === 'salon-spa');
    const detail = await fx.ok(owner, 'get', tpl('/salon-spa'));
    expect(salon.componentTotal).toBe(detail.components.length);
    expect(detail.guidance.installable).toBe(false);
    expect((await fx.call(fx.actors.level4Employee.token, 'get', tpl(''))).status).toBe(403);
  });

  it('a workspace without inventory shows every component as unavailable and cannot install', async () => {
    const p = await fx.ok(owner, 'post', tpl('/retail-kirana/preview', fx.wsA2Id), {});
    expect(p.entries.every((e: any) => ['UNAVAILABLE', 'BLOCKED'].includes(e.status))).toBe(true);
    expect(p.canInstall).toBe(false);
  });

  it('44.1 / 44.6 selective install creates only selected items plus dependencies, and never touches stock', async () => {
    // Existing stock history before installing
    const pcs = await fx.prisma.unitOfMeasure.findFirst({ where: { workspaceId: wsA, code: 'PCS' } });
    const wh = await fx.ok(owner, 'post', `/workspaces/${wsA}/inventory/locations`, { name: 'Existing WH', code: 'EXIST-WH', locationType: 'WAREHOUSE', isStockHolding: true });
    const prior = await fx.ok(owner, 'post', `/workspaces/${wsA}/inventory/items`, { name: 'Existing widget', classification: 'STOCKABLE', baseUomId: pcs!.id });
    await fx.ok(owner, 'post', `/workspaces/${wsA}/inventory/stock/receipts`, { idempotencyKey: k(), locationId: wh.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: prior.id, quantity: '10', unitCost: '5' }] });
    const before = await stockFingerprint();

    const p = await preview('restaurant-cafe', { components: ['item.wheat-flour', 'item.basmati-rice'] });
    const keys = p.entries.map((e: any) => e.key).sort();
    expect(keys).toEqual(['cat.ingredients', 'cat.ingredients-dry-goods', 'item.basmati-rice', 'item.wheat-flour']);
    expect(p.entries.find((e: any) => e.key === 'cat.ingredients').includedAsDependency).toBe(true);
    expect(p.canInstall).toBe(true);
    const res = await install('restaurant-cafe', { idempotencyKey: k(), components: ['item.wheat-flour', 'item.basmati-rice'], previewHash: p.planHash });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('COMPLETED');
    const flour = await fx.prisma.inventoryItem.findFirst({ where: { workspaceId: wsA, itemCode: templateItemCode('restaurant-cafe', 'item.wheat-flour') } });
    expect(flour).toMatchObject({ name: 'Wheat flour', classification: 'CONSUMABLE', trackingMode: 'NONE' });
    expect(flour!.reorderPoint?.toString()).toBe('25');
    expect(await fx.prisma.resourceLocation.count({ where: { workspaceId: wsA, code: { in: ['DRY-STORE', 'KITCHEN'] } } })).toBe(0);
    expect(await stockFingerprint()).toEqual(before);
    const mappings = await fx.prisma.templateComponentMapping.findMany({ where: { workspaceId: wsA, templateKey: 'restaurant-cafe' } });
    expect(mappings.map((m) => m.action)).toEqual(['CREATED', 'CREATED', 'CREATED', 'CREATED']);
  });

  it('44.2 reinstalling the same version duplicates nothing and keeps customisations', async () => {
    const flour = await fx.prisma.inventoryItem.findFirst({ where: { workspaceId: wsA, itemCode: templateItemCode('restaurant-cafe', 'item.wheat-flour') } });
    await fx.ok(owner, 'patch', `/workspaces/${wsA}/inventory/items/${flour!.id}`, { name: 'Wheat flour (chakki)' });
    const p = await preview('restaurant-cafe', {});
    expect(p.entries.find((e: any) => e.key === 'item.wheat-flour').status).toBe('ALREADY_INSTALLED');
    const res = await install('restaurant-cafe', { idempotencyKey: k(), previewHash: p.planHash });
    expect(res.body.data.status).toBe('COMPLETED');
    expect(await fx.prisma.inventoryItem.count({ where: { workspaceId: wsA, itemCode: templateItemCode('restaurant-cafe', 'item.wheat-flour') } })).toBe(1);
    expect((await fx.prisma.inventoryItem.findUnique({ where: { id: flour!.id } }))!.name).toBe('Wheat flour (chakki)');
    // Locations and packaging conversions were added this time
    expect(await fx.prisma.resourceLocation.count({ where: { workspaceId: wsA, code: 'DRY-STORE' } })).toBe(1);
    const again = await preview('restaurant-cafe', {});
    expect(again.entries.every((e: any) => e.status === 'ALREADY_INSTALLED')).toBe(true);
    expect(again.canInstall).toBe(false);
  });

  it('44.3 concurrent installations of one template never duplicate resources', async () => {
    const p = await preview('plumbing-services', {});
    fx.limiter?.memoryStore?.clear?.();
    const rs = await Promise.all([0, 1, 2].map(() => install('plumbing-services', { idempotencyKey: k(), previewHash: p.planHash })));
    const ok = rs.filter((r) => r.status === 201);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    for (const r of rs.filter((x) => x.status !== 201)) expect(['TEMPLATE_INSTALL_IN_PROGRESS', 'TEMPLATE_PREVIEW_STALE']).toContain(errCode(r));
    expect(await fx.prisma.inventoryItem.count({ where: { workspaceId: wsA, itemCode: templateItemCode('plumbing-services', 'item.cpvc-pipe-1-2-inch') } })).toBe(1);
    expect(await fx.prisma.resourceRecordType.count({ where: { workspaceId: wsA, key: 'service_locations' } })).toBe(1);
    expect(await fx.prisma.templateInstallation.count({ where: { workspaceId: wsA, status: 'RUNNING' } })).toBe(0);
  });

  it('idempotency: the same key replays the original installation; a different payload is refused', async () => {
    const p = await preview('laundry-dry-cleaning', { components: ['item.order-tag'] });
    const key = k();
    const first = await install('laundry-dry-cleaning', { idempotencyKey: key, components: ['item.order-tag'], previewHash: p.planHash });
    const replay = await install('laundry-dry-cleaning', { idempotencyKey: key, components: ['item.order-tag'], previewHash: p.planHash });
    expect(replay.body.data).toMatchObject({ id: first.body.data.id, idempotentReplay: true });
    const other = await install('laundry-dry-cleaning', { idempotencyKey: key, components: ['item.fabric-softener'], previewHash: p.planHash });
    expect(errCode(other)).toBe('DUPLICATE_IDEMPOTENCY_KEY');
  });

  it('44.4 quota: an installation that would exceed the item limit creates nothing', async () => {
    const used = await fx.prisma.inventoryItem.count({ where: { workspaceId: wsA } });
    await grantPlan(wsA, { ...limits, inventory_items_max: used + 2 });
    const p = await preview('warehouse-distribution', {});
    expect(p.quota.find((q: any) => q.limitKey === 'inventory_items_max')).toMatchObject({ exceeded: true });
    expect(p.canInstall).toBe(false);
    const res = await install('warehouse-distribution', { idempotencyKey: k(), previewHash: p.planHash });
    expect(res.status).toBe(403);
    expect(errCode(res)).toBe('TEMPLATE_QUOTA_EXCEEDED');
    expect(await fx.prisma.inventoryItem.count({ where: { workspaceId: wsA } })).toBe(used);
    expect(await fx.prisma.resourceLocation.count({ where: { workspaceId: wsA, code: 'DC-MAIN' } })).toBe(0);
    await grantPlan(wsA);
  });

  it('44.5 an existing item with the same name but a different unit is never merged', async () => {
    const pcs = await fx.prisma.unitOfMeasure.findFirst({ where: { workspaceId: wsA, code: 'PCS' } });
    const mine = await fx.ok(owner, 'post', `/workspaces/${wsA}/inventory/items`, { name: 'Caster sugar', classification: 'CONSUMABLE', baseUomId: pcs!.id });
    const p = await preview('bakery-confectionery', {});
    const e = p.entries.find((x: any) => x.key === 'item.caster-sugar');
    expect(e).toMatchObject({ status: 'NEEDS_DECISION', existingId: mine.id, options: ['CREATE', 'SKIP'] });
    expect(p.canInstall).toBe(false);
    expect(errCode(await install('bakery-confectionery', { idempotencyKey: k(), previewHash: p.planHash }))).toBe('TEMPLATE_CONFLICT');
    // REUSE is not offered for an incompatible item
    const tried = await preview('bakery-confectionery', { decisions: { 'item.caster-sugar': 'REUSE' } });
    expect(tried.entries.find((x: any) => x.key === 'item.caster-sugar').status).toBe('NEEDS_DECISION');
    const decided = await preview('bakery-confectionery', { decisions: { 'item.caster-sugar': 'CREATE' } });
    const res = await install('bakery-confectionery', { idempotencyKey: k(), decisions: { 'item.caster-sugar': 'CREATE' }, previewHash: decided.planHash });
    expect(res.body.data.status).toBe('COMPLETED');
    const sugars = await fx.prisma.inventoryItem.findMany({ where: { workspaceId: wsA, normalizedName: 'caster sugar' } });
    expect(sugars.length).toBe(2);
    expect((await fx.prisma.inventoryItem.findUnique({ where: { id: mine.id } }))!.baseUomId).toBe(pcs!.id);
  });

  it('44.7 a customised record field with a different type is kept; the template field needs an explicit skip', async () => {
    await fx.ok(owner, 'post', `/workspaces/${wsA}/records/types`, { singularName: 'Vehicle', pluralName: 'Vehicles', key: 'vehicles', codePrefix: 'VEH' });
    const rt = await fx.prisma.resourceRecordType.findFirst({ where: { workspaceId: wsA, key: 'vehicles' } });
    await fx.ok(owner, 'post', `/workspaces/${wsA}/resources/fields`, { scopeKind: 'RECORD_TYPE', recordTypeId: rt!.id, label: 'Odometer', key: 'odometer_km', fieldType: 'TEXT' });
    const p = await preview('automobile-workshop', {});
    expect(p.entries.find((e: any) => e.key === 'rec.vehicles')).toMatchObject({ status: 'REUSE', existingId: rt!.id });
    expect(p.entries.find((e: any) => e.key === 'field.vehicles.odometer_km')).toMatchObject({ status: 'CONFLICT', options: ['SKIP'] });
    const decided = await preview('automobile-workshop', { decisions: { 'field.vehicles.odometer_km': 'SKIP' } });
    const res = await install('automobile-workshop', { idempotencyKey: k(), decisions: { 'field.vehicles.odometer_km': 'SKIP' }, previewHash: decided.planHash });
    expect(res.body.data.status).toBe('COMPLETED');
    const field = await fx.prisma.resourceFieldDefinition.findFirst({ where: { workspaceId: wsA, recordTypeId: rt!.id, key: 'odometer_km' } });
    expect(field!.fieldType).toBe('TEXT');
    expect(await fx.prisma.resourceFieldDefinition.count({ where: { workspaceId: wsA, recordTypeId: rt!.id, key: 'fuel_type' } })).toBe(1);
  });

  it('44.8 a failure part-way leaves an accurate PARTIAL record and a retry completes without duplicates', async () => {
    const svc = fx.app.get(TemplateMarketplaceService);
    const p = await preview('security-agency', {});
    svc.testFailAfter = 3;
    const res = await install('security-agency', { idempotencyKey: k(), previewHash: p.planHash });
    svc.testFailAfter = null;
    expect(res.body.data.status).toBe('PARTIAL');
    expect(res.body.data.results.filter((r: any) => r.status === 'CREATED').length).toBe(3);
    const p2 = await preview('security-agency', {});
    expect(p2.entries.filter((e: any) => e.status === 'ALREADY_INSTALLED').length).toBe(3);
    const done = await install('security-agency', { idempotencyKey: k(), previewHash: p2.planHash });
    expect(done.body.data.status).toBe('COMPLETED');
    const all = await fx.prisma.templateComponentMapping.findMany({ where: { workspaceId: wsA, templateKey: 'security-agency' } });
    expect(all.length).toBe(p.entries.length);
    expect(await fx.prisma.inventoryItem.count({ where: { workspaceId: wsA, itemCode: templateItemCode('security-agency', 'item.walkie-talkie') } })).toBe(1);
  });

  it('a stale preview is refused; another workspace cannot see installations', async () => {
    const p = await preview('event-management', {});
    await fx.ok(owner, 'post', `/workspaces/${wsA}/inventory/locations`, { name: 'Someone else', code: 'EVT-GODOWN', locationType: 'SITE', isStockHolding: true });
    const res = await install('event-management', { idempotencyKey: k(), previewHash: p.planHash });
    expect(res.status).toBe(409);
    expect(errCode(res)).toBe('TEMPLATE_PREVIEW_STALE');
    const fresh = await preview('event-management', {});
    expect(fresh.entries.find((e: any) => e.key === 'loc.evt-godown').status).toBe('CONFLICT');
    expect([403, 404]).toContain((await fx.call(fx.actors.orgBOwner.token, 'get', tpl('/installations'))).status);
  });
});
