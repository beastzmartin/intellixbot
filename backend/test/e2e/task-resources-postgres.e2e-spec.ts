import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

/**
 * Master Prompt 03, Stage 03 — task ↔ record links, task material requirements and service kits on
 * real PostgreSQL. Races are parallel HTTP requests, each in its own pooled connection/transaction.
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

describe('Task resources — record links, requirements and service kits on PostgreSQL', () => {
  let fx: HierarchyRbacFixture;
  let wsA: string;
  let owner: string;
  let emp: { id: string; token: string };
  let pcs: any;
  let ml: any;
  let wh: any;
  let taskId: string;
  let privateTaskId: string;
  let siteType: any;

  const inv = (p: string, ws = wsA) => `/workspaces/${ws}/inventory/${p}`;
  const wsp = (p: string, ws = wsA) => `/workspaces/${ws}/${p}`;
  const errCode = (res: any) => res.body?.error?.code ?? res.body?.code;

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
  const setPerm = async (userId: string, permissionKey: string, granted = true, scope = 'ALL') => {
    const mem = await fx.prisma.workspaceMembership.findFirst({ where: { workspaceId: wsA, userId }, select: { roleId: true } });
    const perm = await fx.prisma.permission.upsert({ where: { key: permissionKey }, create: { key: permissionKey, name: permissionKey, category: 'INVENTORY' }, update: {} });
    if (granted) {
      await fx.prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: mem!.roleId!, permissionId: perm.id } },
        create: { roleId: mem!.roleId!, permissionId: perm.id, granted: true, scope },
        update: { granted: true, scope },
      });
    } else {
      await fx.prisma.rolePermission.deleteMany({ where: { roleId: mem!.roleId!, permissionId: perm.id } });
    }
    fx.app.get(AuthorizationService).invalidatePermissionCache(wsA);
  };
  const newItem = async (name: string) =>
    fx.ok(owner, 'post', inv('items'), { name: `${name} ${randomUUID().slice(0, 6)}`, classification: 'CONSUMABLE', baseUomId: pcs.id, currency: 'INR' });
  const newRecord = (title: string, extra: Record<string, unknown> = {}) => fx.ok(owner, 'post', wsp('records'), { recordTypeId: siteType.id, title, ...extra });
  const counts = async () => ({
    movements: await fx.prisma.inventoryMovement.count({ where: { workspaceId: wsA } }),
    reservations: await fx.prisma.inventoryReservation.count({ where: { workspaceId: wsA } }),
  });

  beforeAll(async () => {
    process.env.TEST_DATABASE_URL = resolveDbUrl();
    fx = await createHierarchyRbacFixture();
    wsA = fx.wsA1Id;
    owner = fx.actors.orgAOwner.token;
    emp = fx.actors.level4Employee;
    await grantPlan(wsA);
    await fx.ok(owner, 'post', wsp('resources/modules/inventory/activate'), { includeDependencies: true, presetKey: 'ENTERPRISE' });
    pcs = (await fx.ok(owner, 'get', inv('uoms'))).uoms.find((u: any) => u.code === 'PCS');
    ml = (await fx.ok(owner, 'get', inv('uoms'))).uoms.find((u: any) => u.code === 'ML');
    wh = await fx.ok(owner, 'post', inv('locations'), { name: 'Central Store', code: 'CS-T', locationType: 'WAREHOUSE', isStockHolding: true });
    siteType = await fx.ok(owner, 'post', wsp('records/types'), { singularName: 'Service Site', pluralName: 'Service Sites' });
    const task = await fx.ok(owner, 'post', `/projects/${fx.projPublicId}/tasks`, { title: 'Service generator at Green Valley', assigneeIds: [emp.id] });
    taskId = task.id;
    const priv = await fx.ok(owner, 'post', `/projects/${fx.projPrivateId}/tasks`, { title: 'Confidential site visit' });
    privateTaskId = priv.id;
    for (const p of [PermissionKey.INVENTORY_MATERIALS_READ, PermissionKey.INVENTORY_MATERIALS_REQUEST, PermissionKey.INVENTORY_MATERIALS_USE, PermissionKey.INVENTORY_REQUIREMENTS_READ, PermissionKey.INVENTORY_REQUIREMENTS_MANAGE, PermissionKey.TASK_UPDATE]) {
      await setPerm(emp.id, p);
    }
    await setPerm(emp.id, PermissionKey.INVENTORY_COSTS_READ, false);
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('enables the new features through the ENTERPRISE preset and keeps them off elsewhere', async () => {
    const mods = await fx.prisma.workspaceResourceModuleState.findMany({ where: { workspaceId: wsA } });
    const features = mods.flatMap((m) => JSON.parse(m.enabledFeatures));
    expect(features).toEqual(expect.arrayContaining(['inventory_task_requirements', 'records_task_links']));
    // A workspace without Records/Inventory: resource APIs refuse, ordinary tasks are untouched.
    const other = await fx.ok(owner, 'post', `/projects/${fx.projPublicId}/tasks`, { title: 'Ordinary task' });
    expect((await fx.call(owner, 'get', inv(`tasks/${other.id}/requirements`, fx.wsA2Id))).status).toBe(403);
    expect((await fx.call(owner, 'get', wsp(`tasks/${other.id}/records`, fx.wsA2Id))).status).toBe(403);
  });

  describe('records on tasks', () => {
    it('links a primary and a related record with a snapshot that survives record edits', async () => {
      const site = await newRecord('Green Valley Apartments', { primaryPhone: '+910000000001' });
      const building = await newRecord('Building B');
      let res = await fx.ok(owner, 'post', wsp(`tasks/${taskId}/records`), { recordId: site.id, isPrimary: true, relationshipRole: 'Service site' });
      expect(res.links).toHaveLength(1);
      expect(res.links[0]).toMatchObject({ isPrimary: true, relationshipRole: 'Service site', recordAccessible: true });
      expect(res.links[0].snapshot).toMatchObject({ title: 'Green Valley Apartments', primaryPhone: site.primaryPhone });
      expect(site.primaryPhone).toBeTruthy();
      res = await fx.ok(owner, 'post', wsp(`tasks/${taskId}/records`), { recordId: building.id });
      expect(res.links.map((l: any) => l.isPrimary)).toEqual([true, false]);

      // Duplicate link is refused; concurrent duplicates leave exactly one active link.
      expect(errCode(await fx.call(owner, 'post', wsp(`tasks/${taskId}/records`), { recordId: site.id }))).toBe('RECORD_ALREADY_LINKED');
      const contact = await newRecord('Site contact');
      const race = await Promise.all([0, 1, 2].map(() => fx.call(owner, 'post', wsp(`tasks/${taskId}/records`), { recordId: contact.id })));
      expect(race.filter((r) => r.status === 201).length).toBe(1);
      expect(await fx.prisma.taskRecordLink.count({ where: { taskId, recordId: contact.id, removedAt: null } })).toBe(1);

      // Making another record primary demotes the old primary (one primary per task, DB-enforced).
      res = await fx.ok(owner, 'post', wsp(`tasks/${taskId}/records`), { recordId: (await newRecord('Main gate')).id, isPrimary: true });
      expect(res.links.filter((l: any) => l.isPrimary)).toHaveLength(1);

      // The record changes later; the task keeps where the work happened.
      await fx.ok(owner, 'patch', wsp(`records/${site.id}`), { title: 'Green Valley Residency (renamed)', primaryPhone: '+910000000009' });
      res = await fx.ok(owner, 'get', wsp(`tasks/${taskId}/records`));
      const link = res.links.find((l: any) => l.recordId === site.id);
      expect(link.snapshot.title).toBe('Green Valley Apartments');
      expect(link.record.title).toBe('Green Valley Residency (renamed)');
    });

    it('refuses archived records and records of another workspace; keeps history on archive and blocks hard delete', async () => {
      const r = await newRecord('Old warehouse');
      await fx.ok(owner, 'post', wsp(`tasks/${taskId}/records`), { recordId: r.id });
      await fx.ok(owner, 'delete', wsp(`records/${r.id}`));
      const archived = await fx.prisma.resourceRecord.findUnique({ where: { id: r.id } });
      expect(archived?.status).toBe('ARCHIVED');
      const res = await fx.ok(owner, 'get', wsp(`tasks/${taskId}/records`));
      expect(res.links.some((l: any) => l.recordId === r.id)).toBe(true);
      const t2 = await fx.ok(owner, 'post', `/projects/${fx.projPublicId}/tasks`, { title: 'Another visit' });
      expect(errCode(await fx.call(owner, 'post', wsp(`tasks/${t2.id}/records`), { recordId: r.id }))).toBe('RECORD_NOT_LINKABLE');
      // Foreign record id: not found, nothing linked.
      const foreign = await fx.call(owner, 'post', wsp(`tasks/${t2.id}/records`), { recordId: randomUUID() });
      expect([403, 404]).toContain(foreign.status);
      await expect(fx.prisma.$executeRawUnsafe(`DELETE FROM "resource_records" WHERE "id" = '${r.id}'`)).rejects.toThrow();
    });

    it('hides contact details from task readers who cannot open the record and respects task access on the record timeline', async () => {
      const site = await newRecord('Hospital wing C', { primaryPhone: '+910000000002' });
      await fx.ok(owner, 'post', wsp(`tasks/${taskId}/records`), { recordId: site.id });
      await fx.ok(owner, 'post', wsp(`tasks/${privateTaskId}/records`), { recordId: site.id });

      // Employee sees the task but has no record access: title only, no phone, no live record.
      await setPerm(emp.id, PermissionKey.RECORDS_READ, false);
      let res = await fx.ok(emp.token, 'get', wsp(`tasks/${taskId}/records`));
      const seen = res.links.find((l: any) => l.recordId === site.id);
      expect(seen).toMatchObject({ recordAccessible: false, record: null });
      expect(seen.snapshot.title).toBe('Hospital wing C');
      expect(seen.snapshot.primaryPhone).toBeUndefined();
      // Cannot link without the permission and record access.
      expect((await fx.call(emp.token, 'post', wsp(`tasks/${taskId}/records`), { recordId: site.id })).status).toBe(403);

      // With record access, the timeline lists only tasks the employee may also open.
      await setPerm(emp.id, PermissionKey.RECORDS_READ, true);
      res = await fx.ok(emp.token, 'get', wsp(`records/${site.id}/tasks`));
      const ids = [...res.openTasks, ...res.completedTasks].map((t: any) => t.taskId);
      expect(ids).toContain(taskId);
      expect(ids).not.toContain(privateTaskId);
      const ownerView = await fx.ok(owner, 'get', wsp(`records/${site.id}/tasks`));
      expect([...ownerView.openTasks, ...ownerView.completedTasks].map((t: any) => t.taskId)).toEqual(expect.arrayContaining([taskId, privateTaskId]));
      // Private task links are not readable by the employee either.
      expect((await fx.call(emp.token, 'get', wsp(`tasks/${privateTaskId}/records`))).status).toBe(404);
    });

    it('unlinks softly (history kept)', async () => {
      const r = await newRecord('Temporary site');
      const res = await fx.ok(owner, 'post', wsp(`tasks/${taskId}/records`), { recordId: r.id });
      const link = res.links.find((l: any) => l.recordId === r.id);
      await fx.ok(owner, 'delete', wsp(`tasks/${taskId}/records/${link.id}`));
      const row = await fx.prisma.taskRecordLink.findUnique({ where: { id: link.id } });
      expect(row?.removedAt).not.toBeNull();
      const withRemoved = await fx.ok(owner, 'get', wsp(`tasks/${taskId}/records?includeRemoved=true`));
      expect(withRemoved.links.some((l: any) => l.id === link.id && l.removedAt)).toBe(true);
    });
  });

  describe('service kits and task material requirements', () => {
    let liquid: any;
    let tape: any;
    let gloves: any;
    let kit: any;

    beforeAll(async () => {
      liquid = await fx.ok(owner, 'post', inv('items'), { name: `Cleaning solution ${randomUUID().slice(0, 6)}`, classification: 'CONSUMABLE', baseUomId: ml.id, currency: 'INR' });
      tape = await newItem('Insulation tape');
      gloves = await newItem('Safety gloves');
    });

    it('creates a versioned kit; versions are immutable and old task copies are unaffected by new versions', async () => {
      kit = await fx.ok(owner, 'post', inv('service-kits'), {
        idempotencyKey: k(),
        name: 'AC general servicing',
        appliesTo: 'AC servicing',
        expectedDurationMinutes: 90,
        lines: [
          { itemId: liquid.id, quantity: '250', uomId: ml.id },
          { itemId: tape.id, quantity: '1' },
          { itemId: gloves.id, quantity: '1', isOptional: true },
        ],
      });
      expect(kit).toMatchObject({ currentVersion: 1, version: 1, status: 'ACTIVE' });
      expect(kit.code).toMatch(/^KIT-/);
      expect(kit.lines).toHaveLength(3);
      // The employee (no cost permission) never sees cost fields.
      const empKit = await fx.ok(emp.token, 'get', inv(`service-kits/${kit.id}`));
      expect(empKit.estimatedMaterialCost).toBeUndefined();
      expect(empKit.lines[0].currentAverageUnitCost).toBeUndefined();
      // The employee cannot manage kits.
      expect((await fx.call(emp.token, 'post', inv('service-kits'), { idempotencyKey: k(), name: 'x', lines: [{ itemId: tape.id, quantity: '1' }] })).status).toBe(403);
      // DB trigger: a published version cannot be edited.
      await expect(fx.prisma.$executeRawUnsafe(`UPDATE "service_recipe_lines" SET "quantity" = 999 WHERE "workspace_id" = '${wsA}'`)).rejects.toThrow(/immutable/);
    });

    it('applies a kit to a task as a planning revision — no stock is reserved or moved', async () => {
      const before = await counts();
      const res = await fx.ok(emp.token, 'post', inv(`tasks/${taskId}/requirements/apply-kit`), { idempotencyKey: k(), recipeId: kit.id, expectedRevision: 0 });
      expect(res.revision).toBe(1);
      expect(res.lines).toHaveLength(2); // optional gloves skipped
      const liq = res.lines.find((l: any) => l.item.id === liquid.id);
      expect(liq).toMatchObject({ recipe: { id: kit.id, version: 1 }, quantities: { planned: '250', requested: '0', issued: '0', outstandingToRequest: '250' } });
      expect(res.estimatedMaterialCost).toBeUndefined();
      expect(await counts()).toEqual(before);

      // Kit v2 doubles the liquid; the task keeps v1 quantities until someone applies again.
      await fx.ok(owner, 'post', inv(`service-kits/${kit.id}/versions`), {
        idempotencyKey: k(),
        expectedVersion: 1,
        changeNote: 'More solution',
        lines: [
          { itemId: liquid.id, quantity: '500', uomId: ml.id },
          { itemId: tape.id, quantity: '1' },
        ],
      });
      const after = await fx.ok(emp.token, 'get', inv(`tasks/${taskId}/requirements`));
      expect(after.lines.find((l: any) => l.item.id === liquid.id).quantities.planned).toBe('250');
      // Stale kit version is refused.
      expect(errCode(await fx.call(owner, 'post', inv(`service-kits/${kit.id}/versions`), { idempotencyKey: k(), expectedVersion: 1, lines: [{ itemId: tape.id, quantity: '2' }] }))).toBe('INVENTORY_CONCURRENCY_CONFLICT');

      // Applying v2 on top merges by item (250 + 500 = 750) and records provenance.
      const merged = await fx.ok(emp.token, 'post', inv(`tasks/${taskId}/requirements/apply-kit`), { idempotencyKey: k(), recipeId: kit.id, expectedRevision: 1 });
      expect(merged.revision).toBe(2);
      expect(merged.lines.find((l: any) => l.item.id === liquid.id).quantities.planned).toBe('750');
      expect(merged.lines.find((l: any) => l.item.id === tape.id).quantities.planned).toBe('2');
      expect(merged.revisions.map((r: any) => r.source)).toEqual(['RECIPE', 'RECIPE']);
      const v1 = await fx.ok(emp.token, 'get', inv(`tasks/${taskId}/requirements/revisions/1`));
      expect(v1.lines.find((l: any) => l.itemId === liquid.id).quantity).toBe('250');
    });

    it('serializes concurrent revisions (optimistic revision) and replays an idempotent retry once', async () => {
      const cur = await fx.ok(owner, 'get', inv(`tasks/${taskId}/requirements`));
      const body = (q: string) => ({ idempotencyKey: k(), expectedRevision: cur.revision, reason: 'race', lines: cur.lines.map((l: any) => ({ itemId: l.item.id, quantity: l.item.id === tape.id ? q : l.quantities.planned, uomId: undefined })) });
      const race = await Promise.all([fx.call(owner, 'post', inv(`tasks/${taskId}/requirements/revise`), body('3')), fx.call(owner, 'post', inv(`tasks/${taskId}/requirements/revise`), body('4'))]);
      expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
      const after = await fx.ok(owner, 'get', inv(`tasks/${taskId}/requirements`));
      expect(after.revision).toBe(cur.revision + 1);

      const same = { idempotencyKey: k(), recipeId: kit.id, version: 1, expectedRevision: after.revision };
      const dup = await Promise.all([0, 1, 2].map(() => fx.call(emp.token, 'post', inv(`tasks/${taskId}/requirements/apply-kit`), same)));
      expect(dup.every((r) => [200, 409].includes(r.status))).toBe(true);
      expect(dup.filter((r) => r.status === 200).length).toBeGreaterThanOrEqual(1);
      expect(await fx.prisma.taskMaterialRequirementRevision.count({ where: { taskId } })).toBe(after.revision + 1);
    });

    it('drafts a material request for the unrequested remainder and refuses to plan below what was issued', async () => {
      await fx.ok(owner, 'patch', wsp('resources/settings'), { moduleKey: 'inventory', settings: { materials: { approvalPolicy: 'NONE', reservationPolicy: 'AUTO_ON_APPROVAL', accountingModel: 'CUSTODY', completionPolicy: 'WARN' } } });
      await fx.ok(owner, 'post', inv('stock/receipts'), { idempotencyKey: k(), locationId: wh.id, reasonCode: 'MANUAL_RECEIPT', lines: [{ itemId: tape.id, quantity: '10', unitCost: '40' }, { itemId: liquid.id, quantity: '5000', unitCost: '0.5' }] });
      const plan = await fx.ok(owner, 'post', inv(`tasks/${taskId}/requirements/revise`), {
        idempotencyKey: k(),
        expectedRevision: (await fx.ok(owner, 'get', inv(`tasks/${taskId}/requirements`))).revision,
        lines: [{ itemId: tape.id, quantity: '4', preferredLocationId: wh.id, estimatedUnitCost: '45' }, { itemId: liquid.id, quantity: '750', uomId: ml.id }],
      });
      expect(plan.lines.find((l: any) => l.item.id === tape.id).availability).toMatchObject({ freeStock: '10', scope: 'PREFERRED_LOCATION', shortage: '0' });
      // Owner sees estimates (line estimate for tape, current average for liquid): 4×45 + 750×0.5 = 555.
      expect(plan.estimatedMaterialCost).toMatchObject({ amount: '555', complete: true });
      // An employee cannot set costs.
      expect(errCode(await fx.call(emp.token, 'post', inv(`tasks/${taskId}/requirements/revise`), { idempotencyKey: k(), expectedRevision: plan.revision, lines: [{ itemId: tape.id, quantity: '4', estimatedUnitCost: '1' }] }))).toBe('LOCATION_ACCESS_DENIED');

      const mr = await fx.ok(emp.token, 'post', inv(`tasks/${taskId}/requirements/request`), { idempotencyKey: k(), sourceLocationId: wh.id });
      expect(mr).toMatchObject({ status: 'DRAFT', taskId });
      expect(mr.lines.map((l: any) => l.requested).sort()).toEqual(['4', '750'].sort());
      // Nothing left to request -> refused, no second draft.
      expect(errCode(await fx.call(emp.token, 'post', inv(`tasks/${taskId}/requirements/request`), { idempotencyKey: k(), sourceLocationId: wh.id }))).toBe('INVALID_QUANTITY');

      // Submit (no approval policy) -> auto-reserved; issue tape.
      await fx.ok(emp.token, 'post', inv(`material-requests/${mr.id}/submit`), { idempotencyKey: k() });
      const tapeLine = (await fx.ok(owner, 'get', inv(`material-requests/${mr.id}`))).lines.find((l: any) => l.item.id === tape.id);
      await fx.ok(owner, 'post', inv(`material-requests/${mr.id}/issue`), { idempotencyKey: k(), lines: [{ lineId: tapeLine.id, quantity: '4' }] });

      const after = await fx.ok(emp.token, 'get', inv(`tasks/${taskId}/requirements`));
      const t = after.lines.find((l: any) => l.item.id === tape.id).quantities;
      expect(t).toMatchObject({ planned: '4', requested: '4', approved: '4', issued: '4', outstandingToRequest: '0', outstandingToIssue: '0' });
      const l = after.lines.find((x: any) => x.item.id === liquid.id).quantities;
      expect(l).toMatchObject({ planned: '750', reserved: '750', issued: '0' });
      expect(after.readiness).toBe('RESERVED');

      // Planning below the issued 4 (or dropping the item) is refused; raising it is fine.
      const below = await fx.call(emp.token, 'post', inv(`tasks/${taskId}/requirements/revise`), { idempotencyKey: k(), expectedRevision: after.revision, lines: [{ itemId: liquid.id, quantity: '750', uomId: ml.id }] });
      expect(errCode(below)).toBe('REQUIREMENT_BELOW_FULFILLED');
      const ok = await fx.ok(emp.token, 'post', inv(`tasks/${taskId}/requirements/revise`), { idempotencyKey: k(), expectedRevision: after.revision, lines: [{ itemId: tape.id, quantity: '6' }, { itemId: liquid.id, quantity: '750', uomId: ml.id }] });
      expect(ok.lines.find((x: any) => x.item.id === tape.id).quantities.outstandingToRequest).toBe('2');
    });

    it('enforces task access and workspace isolation', async () => {
      expect((await fx.call(emp.token, 'get', inv(`tasks/${privateTaskId}/requirements`))).status).toBe(404);
      expect((await fx.call(emp.token, 'post', inv(`tasks/${privateTaskId}/requirements/apply-kit`), { idempotencyKey: k(), recipeId: kit.id, expectedRevision: 0 })).status).toBe(404);
      // Kit of workspace A cannot be applied in workspace B (feature off there anyway) nor read.
      expect([403, 404]).toContain((await fx.call(owner, 'get', inv(`service-kits/${kit.id}`, fx.wsA2Id))).status);
      // Unknown kit id in the right workspace -> 404, no revision written.
      const before = await fx.prisma.taskMaterialRequirementRevision.count({ where: { taskId } });
      const cur = await fx.ok(owner, 'get', inv(`tasks/${taskId}/requirements`));
      expect((await fx.call(owner, 'post', inv(`tasks/${taskId}/requirements/apply-kit`), { idempotencyKey: k(), recipeId: randomUUID(), expectedRevision: cur.revision })).status).toBe(404);
      expect(await fx.prisma.taskMaterialRequirementRevision.count({ where: { taskId } })).toBe(before);
      // Without the read permission, nothing.
      await setPerm(emp.id, PermissionKey.INVENTORY_REQUIREMENTS_READ, false);
      expect((await fx.call(emp.token, 'get', inv(`tasks/${taskId}/requirements`))).status).toBe(403);
      await setPerm(emp.id, PermissionKey.INVENTORY_REQUIREMENTS_READ, true);
    });

    it('archived kits cannot be applied', async () => {
      await fx.ok(owner, 'post', inv(`service-kits/${kit.id}/status`), { idempotencyKey: k(), status: 'ARCHIVED' });
      const cur = await fx.ok(owner, 'get', inv(`tasks/${taskId}/requirements`));
      expect(errCode(await fx.call(owner, 'post', inv(`tasks/${taskId}/requirements/apply-kit`), { idempotencyKey: k(), recipeId: kit.id, expectedRevision: cur.revision }))).toBe('RECIPE_NOT_ACTIVE');
      const list = await fx.ok(owner, 'get', inv('service-kits?status=ARCHIVED'));
      expect(list.recipes.map((r: any) => r.id)).toContain(kit.id);
    });
  });
});
