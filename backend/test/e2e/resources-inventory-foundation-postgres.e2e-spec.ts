import * as fs from 'fs';
import * as path from 'path';
import * as request from 'supertest';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { ResourceBulkService } from '../../src/modules/resources/services/resource-bulk.service';
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(240000);

function resolveResourcesTestDbUrl(): string {
  if (process.env.TEST_DATABASE_URL && /_test(\?|$)/.test(process.env.TEST_DATABASE_URL)) {
    return process.env.TEST_DATABASE_URL;
  }
  const envPath = path.join(__dirname, '../../.env');
  const raw = fs.existsSync(envPath)
    ? (fs.readFileSync(envPath, 'utf8').match(/^DATABASE_URL="?([^"\n]+)/m)?.[1] || '')
    : '';
  const url = raw.replace(/\/[^/?]+(\?|$)/, '/task_management_resources_test$1');
  if (!url || !/_test(\?|$)/.test(url)) {
    throw new Error('Refusing to run PG integration suite against non-test database.');
  }
  return url;
}

describe('Universal Resource & Inventory Foundation — PostgreSQL E2E, Security & Concurrency', () => {
  let fx: HierarchyRbacFixture;
  let wsA: string;
  let wsOff: string;
  let wsB: string;

  const grantEnterpriseResourcePlan = async (workspaceId: string, overrides?: Record<string, any>) => {
    const keys = Array.from(
      new Set([
        ...GRANTABLE_KEYS,
        ...ENTITLEMENT_CATALOG.filter((e) => e.kind !== 'LIMIT' && e.available).map((e) => e.key),
      ]),
    );
    await fx.app.get(EntitlementsService).forWorkspace(workspaceId);
    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(keys),
        overrides: JSON.stringify(
          overrides ?? {
            grant: keys,
            revoke: [],
            limits: {
              seats: 50,
              records_types_max: 25,
              records_max: 500,
              records_custom_fields_max: 50,
              inventory_items_max: 500,
              inventory_variants_max: 1000,
              inventory_locations_max: 100,
              resource_import_rows_max: 1000,
            },
          },
        ),
      },
      update: {
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        features: JSON.stringify(keys),
        overrides: JSON.stringify(
          overrides ?? {
            grant: keys,
            revoke: [],
            limits: {
              seats: 50,
              records_types_max: 25,
              records_max: 500,
              records_custom_fields_max: 50,
              inventory_items_max: 500,
              inventory_variants_max: 1000,
              inventory_locations_max: 100,
              resource_import_rows_max: 1000,
            },
          },
        ),
      },
    });
    fx.app.get(EntitlementsService).invalidate(workspaceId);
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };

  const setEmployeeRolePermission = async (
    workspaceId: string,
    userId: string,
    permissionKey: string,
    granted: boolean,
  ) => {
    const mem = await fx.prisma.workspaceMembership.findFirst({
      where: { workspaceId, userId },
      select: { roleId: true },
    });
    if (!mem?.roleId) throw new Error(`Missing membership role for user ${userId} in ${workspaceId}`);
    const perm = await fx.prisma.permission.upsert({
      where: { key: permissionKey },
      create: { key: permissionKey, name: permissionKey, category: 'RESOURCES' },
      update: {},
    });
    if (granted) {
      await fx.prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: mem.roleId, permissionId: perm.id } },
        create: { roleId: mem.roleId, permissionId: perm.id, granted: true, scope: 'ALL' },
        update: { granted: true, scope: 'ALL' },
      });
    } else {
      await fx.prisma.rolePermission.deleteMany({
        where: { roleId: mem.roleId, permissionId: perm.id },
      });
    }
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };

  beforeAll(async () => {
    process.env.TEST_DATABASE_URL = resolveResourcesTestDbUrl();
    fx = await createHierarchyRbacFixture();
    wsA = fx.wsA1Id;
    wsOff = fx.wsA2Id;
    wsB = fx.wsB1Id;
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('keeps existing workspaces cleanly opt-in OFF by default and hides resource navigation without affecting tasks', async () => {
    fx.limiter?.memoryStore?.clear?.();
    await fx.ok(fx.actors.orgAOwner.token, 'post', '/me/context/switch-workspace', {
      workspaceId: wsOff,
    });
    const ctx = await fx.ok(fx.actors.orgAOwner.token, 'get', '/me/context');
    const enabled = ctx.activeWorkspace?.enabledModules || [];
    expect(enabled).not.toContain('records');
    expect(enabled).not.toContain('inventory');

    const navHrefs = (ctx.navigation?.groups || []).flatMap((g: any) => (g.items || []).map((i: any) => i.href));
    expect(navHrefs).not.toContain('/records');
    expect(navHrefs).not.toContain('/inventory');
    expect(navHrefs).toContain('/dashboard');

    // Existing routes still fail-closed when opt-in modules are OFF
    const blockedRec = await fx.call(fx.actors.orgAOwner.token, 'get', `/workspaces/${wsOff}/records`);
    expect(blockedRec.status).toBe(403);

    const blockedInv = await fx.call(fx.actors.orgAOwner.token, 'get', `/workspaces/${wsOff}/inventory/items`);
    expect(blockedInv.status).toBe(403);

    // Core tasks continue working normally
    const tasksRes = await fx.call(fx.actors.orgAOwner.token, 'get', `/workspaces/${wsOff}/tasks/create-context`);
    expect(tasksRes.status).toBe(200);
  });

  it('reports module availability states, blocks future phases & missing prerequisites, and completes resumable 8-step onboarding', async () => {
    await grantEnterpriseResourcePlan(wsA);
    await grantEnterpriseResourcePlan(wsB);

    const overviewBefore = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${wsA}/resources/modules`,
    );
    const modByKey = new Map<string, any>(overviewBefore.modules.map((m: any) => [m.key, m]));
    expect(modByKey.get('records')?.availabilityState).toBe('DISABLED_BY_WORKSPACE');
    expect(modByKey.get('inventory')?.availabilityState).toBe('DISABLED_BY_WORKSPACE');
    expect(modByKey.get('assets')?.availabilityState).toBe('NOT_YET_AVAILABLE');
    expect(modByKey.get('procurement')?.availabilityState).toBe('NOT_YET_AVAILABLE');
    expect(
      modByKey
        .get('inventory')
        ?.features.find((f: any) => f.key === 'inventory_batches')?.availabilityState,
    ).toBe('NOT_YET_AVAILABLE');
    // Master Prompt 02 delivered the stock ledger; it is now activatable (off until enabled).
    expect(
      modByKey
        .get('inventory')
        ?.features.find((f: any) => f.key === 'inventory_stock_ledger')?.availabilityState,
    ).not.toBe('NOT_YET_AVAILABLE');

    // Cannot activate future phases or unimplemented stock ledger feature
    const futureRes = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${wsA}/resources/modules/assets/activate`,
      {},
    );
    expect([400, 403, 409]).toContain(futureRes.status);

    // Cannot activate inventory when records is disabled unless includeDependencies=true
    const missingDep = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${wsA}/resources/modules/inventory/activate`,
      { includeDependencies: false },
    );
    expect([400, 409]).toContain(missingDep.status);

    // Save draft onboarding step cleanly & verify resume persistence
    await fx.ok(fx.actors.orgAOwner.token, 'put', `/workspaces/${wsA}/resources/onboarding/step`, {
      step: 2,
      selectedModules: ['records', 'inventory'],
      industryTemplate: 'RETAIL',
      presetKey: 'PROFESSIONAL',
      markStepCompleted: true,
      draftPayload: { primaryLocationName: 'Flagship Store' },
    });
    const resumed = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${wsA}/resources/onboarding`,
    );
    expect(resumed.status).toBe('IN_PROGRESS');
    expect(resumed.currentStep).toBe(2);
    expect(resumed.completedSteps).toContain(2);

    // Complete 8-step wizard with custom dynamic terminology
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/resources/onboarding/complete`, {
      selectedModules: ['records', 'inventory'],
      industryTemplate: 'RETAIL',
      presetKey: 'PROFESSIONAL',
      terminologyOverrides: {
        records: { singular: 'Supplier', plural: 'Suppliers' },
        items: { singular: 'Retail SKU', plural: 'Retail SKUs' },
        locations: { singular: 'Outlet', plural: 'Outlets' },
      },
      setupOptions: {
        createStarterRecordTypes: true,
        createStarterCategories: true,
        createPrimaryLocation: true,
        primaryLocationName: 'Main Outlet',
      },
    });

    // Switch active context & verify dynamic server-driven navigation reflects terminology
    await fx.ok(fx.actors.orgAOwner.token, 'post', '/me/context/switch-workspace', { workspaceId: wsA });
    const ctxAfter = await fx.ok(fx.actors.orgAOwner.token, 'get', '/me/context');
    const navLabels = (ctxAfter.navigation?.groups || []).flatMap((g: any) =>
      (g.items || []).map((i: any) => ({ id: i.id, label: i.label })),
    );
    expect(navLabels.find((x: any) => x.id === 'resources-records')?.label).toBe('Suppliers');
    expect(navLabels.find((x: any) => x.id === 'inventory-items')?.label).toBe('Retail SKUs');
    expect(navLabels.find((x: any) => x.id === 'inventory-locations')?.label).toBe('Outlets');

    // Preset dry-run preview & safe deactivation with dependency acknowledgment
    const dryRunPreset = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/resources/presets/apply`, {
      presetKey: 'ENTERPRISE',
      dryRun: true,
    });
    expect(dryRunPreset.preset.settings.uiComplexity).toBe('ENTERPRISE');

    const unackDeactivate = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${wsA}/resources/modules/records/deactivate`,
      { acknowledgeDependentDisable: false },
    );
    expect(unackDeactivate.status).toBe(400);

    await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${wsA}/resources/modules/records/deactivate`,
      { acknowledgeDependentDisable: true },
    );
    const blockedWhileOff = await fx.call(fx.actors.orgAOwner.token, 'get', `/workspaces/${wsA}/records/types`);
    expect(blockedWhileOff.status).toBe(403);

    // Re-activate cleanly with existing data preserved
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/resources/modules/inventory/activate`, {
      includeDependencies: true,
      presetKey: 'ENTERPRISE',
    });
    const typesAfterReactivate = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${wsA}/records/types`);
    expect(typesAfterReactivate.length).toBeGreaterThan(0);
  });

  it('enforces custom fields, ReDoS protection, atomic numbering, role field visibility, relationship cycles and concurrent duplicate merges', async () => {
    const vendorType = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/records/types`, {
      singularName: 'Contract Vendor',
      pluralName: 'Contract Vendors',
      codePrefix: 'CVN',
      enableHierarchy: true,
    });

    // Reject ReDoS regex
    const badRegexRes = await fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/resources/fields`, {
      scopeKind: 'RECORD_TYPE',
      recordTypeId: vendorType.id,
      label: 'Unsafe Code',
      fieldType: 'TEXT',
      config: { pattern: '(a+)+$' },
    });
    expect(badRegexRes.status).toBe(400);

    // Create validated + role-restricted fields
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/resources/fields`, {
      scopeKind: 'RECORD_TYPE',
      recordTypeId: vendorType.id,
      label: 'Tax ID',
      fieldType: 'TEXT',
      config: { pattern: '^[A-Z0-9-]+$' },
    });
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/resources/fields`, {
      scopeKind: 'RECORD_TYPE',
      recordTypeId: vendorType.id,
      label: 'Internal Commission Rate',
      fieldType: 'NUMBER',
      viewRoleKeys: ['OWNER', 'ADMIN'],
      editRoleKeys: ['OWNER', 'ADMIN'],
    });

    // Concurrent record creation produces distinct atomic sequence numbers
    const [recRes1, recRes2] = await Promise.all([
      fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/records`, {
        recordTypeId: vendorType.id,
        title: 'Apex Fasteners',
        primaryEmail: 'billing@apex.example',
        fieldValues: { tax_id: 'TAX-1001', internal_commission_rate: '7' },
      }),
      fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/records`, {
        recordTypeId: vendorType.id,
        title: 'Apex Fasteners Duplicate',
        primaryEmail: 'billing@apex.example',
        fieldValues: { tax_id: 'TAX-1002', internal_commission_rate: '9' },
      }),
    ]);
    expect(recRes1.status).toBe(201);
    expect(recRes2.status).toBe(201);
    const rec1 = recRes1.body.data ?? recRes1.body;
    const rec2 = recRes2.body.data ?? recRes2.body;
    expect(rec1.recordNumber).not.toBe(rec2.recordNumber);
    expect(rec1.recordNumber).toMatch(/^CVN-\d{4}$/);

    // Grant records.read to EMPLOYEE role on wsA temporarily
    await setEmployeeRolePermission(wsA, fx.actors.level4Employee.id, PermissionKey.RECORDS_READ, true);

    const empView = await fx.ok(fx.actors.level4Employee.token, 'get', `/workspaces/${wsA}/records/${rec1.id}`);
    const visibleKeys = (empView.fieldValues || []).map((f: any) => f.fieldKey);
    expect(visibleKeys).toContain('tax_id');
    expect(visibleKeys).not.toContain('internal_commission_rate');

    // Cycle prevention in hierarchical relationship
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/records/${rec1.id}/relationships`, {
      relationshipType: 'PARENT_CHILD',
      targetRecordId: rec2.id,
      isHierarchical: true,
    });
    const cycleRes = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${wsA}/records/${rec2.id}/relationships`,
      {
        relationshipType: 'PARENT_CHILD',
        targetRecordId: rec1.id,
        isHierarchical: true,
      },
    );
    expect([400, 409]).toContain(cycleRes.status);

    // Create 2 standalone records for concurrent duplicate merge race
    const mA = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/records`, {
      recordTypeId: vendorType.id,
      title: 'Merge Target A',
      primaryEmail: 'merge-race@example.com',
    });
    const mB = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/records`, {
      recordTypeId: vendorType.id,
      title: 'Merge Dup B',
      primaryEmail: 'merge-race@example.com',
    });
    const dups = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${wsA}/records/duplicates?recordTypeId=${vendorType.id}`,
    );
    expect(dups.duplicateGroupCount).toBeGreaterThanOrEqual(1);

    const mergeRace = await Promise.all([
      fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/records/merge`, {
        primaryRecordId: mA.id,
        duplicateRecordId: mB.id,
      }),
      fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/records/merge`, {
        primaryRecordId: mA.id,
        duplicateRecordId: mB.id,
      }),
    ]);
    const okCount = mergeRace.filter((r) => r.status >= 200 && r.status < 300).length;
    expect(okCount).toBeGreaterThanOrEqual(1);
    expect(mergeRace.some((r) => r.status >= 500)).toBe(false);
    const mergedRow = await fx.prisma.resourceRecord.findUnique({ where: { id: mB.id } });
    expect(mergedRow?.status).toBe('MERGED');
  });

  it('validates inventory catalog, variant generation, SKU collision race, UOM decimals, category/location cycles and role location filters', async () => {
    // Nested categories + cycle guard
    const rootCat = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/inventory/categories`, {
      name: 'Industrial Steel',
      code: 'STL',
    });
    const childCat = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/inventory/categories`, {
      name: 'Bolts & Anchors',
      code: 'BLT',
      parentId: rootCat.id,
    });
    const catCycle = await fx.call(
      fx.actors.orgAOwner.token,
      'patch',
      `/workspaces/${wsA}/inventory/categories/${rootCat.id}`,
      { parentId: childCat.id },
    );
    expect([400, 409]).toContain(catCycle.status);

    // UOM exact Decimal conversions + cross-dimension block
    const uomData = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${wsA}/inventory/uoms`);
    const pcs = uomData.uoms.find((u: any) => u.code === 'PCS');
    const box = uomData.uoms.find((u: any) => u.code === 'BOX');
    const kg = uomData.uoms.find((u: any) => u.code === 'KG');
    const g = uomData.uoms.find((u: any) => u.code === 'G');
    const ltr = uomData.uoms.find((u: any) => u.code === 'L');
    expect(pcs && box && kg && g && ltr).toBeTruthy();

    // Global same-dimension conversion check (WEIGHT: 2.5 KG -> 2500 G)
    const convWeight = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/inventory/uoms/convert`, {
      fromUomId: kg.id,
      toUomId: g.id,
      quantity: '2.5',
    });
    expect(convWeight.convertedQuantity).toBe('2500');

    // Global cross-dimension conversion (WEIGHT KG -> VOLUME L) must fail closed unless scoped to itemId
    const crossDim = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${wsA}/inventory/uoms/conversions`,
      { fromUomId: kg.id, toUomId: ltr.id, factor: '1' },
    );
    expect([400, 409]).toContain(crossDim.status);

    // Catalog item (strictly NO stock balances) + variant matrix + non-sensitive QR + SKU race
    const item = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/inventory/items`, {
      name: 'Hex Bolt Stainless',
      classification: 'STOCKABLE',
      categoryId: childCat.id,
      baseUomId: pcs.id,
      defaultUnitCost: '4.25',
      sku: 'HEX-BOLT-BASE',
    });
    expect(item).not.toHaveProperty('stockBalance');
    expect(item).not.toHaveProperty('quantityOnHand');

    // Item-specific packaging conversion override (BOX packaging -> PCS count, factor 12)
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/inventory/uoms/conversions`, {
      itemId: item.id,
      fromUomId: box.id,
      toUomId: pcs.id,
      factor: '12',
    });
    const convPkg = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/inventory/uoms/convert`, {
      itemId: item.id,
      fromUomId: box.id,
      toUomId: pcs.id,
      quantity: '2.5',
    });
    expect(convPkg.convertedQuantity).toBe('30');

    const variantsRes = await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${wsA}/inventory/items/${item.id}/variants/generate`,
      {
        axes: [
          { name: 'Grade', values: ['SS304', 'SS316'] },
          { name: 'Length', values: ['20mm', '40mm'] },
        ],
        autoGenerateSkus: true,
      },
    );
    expect(variantsRes.createdCount).toBe(4);

    const qr = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${wsA}/inventory/items/${item.id}/qr-payload`);
    expect(qr.itemId).toBe(item.id);
    expect(JSON.stringify(qr)).not.toContain('4.25'); // No cost/pricing leakage in QR

    // Concurrent SKU uniqueness race -> 1 success, 1 deterministic 409 Conflict
    const skuRace = await Promise.all([
      fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/inventory/items/${item.id}/identifiers`, {
        identifierType: 'SKU',
        value: 'RACE-SKU-999',
        isPrimary: false,
      }),
      fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/inventory/items/${item.id}/identifiers`, {
        identifierType: 'SKU',
        value: 'race-sku-999',
        isPrimary: false,
      }),
    ]);
    expect(skuRace.filter((r) => r.status === 201)).toHaveLength(1);
    expect(skuRace.filter((r) => r.status === 409)).toHaveLength(1);

    // Location hierarchy + role-restricted visibility + item-location threshold config
    const ownerVaultLoc = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/inventory/locations`, {
      name: 'Restricted Vault',
      code: 'VAULT-01',
      locationType: 'WAREHOUSE',
      isStockHolding: true,
      allowedRoleKeys: ['OWNER'],
    });
    const zoneChild = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/inventory/locations`, {
      name: 'Rack A1',
      locationType: 'RACK',
      parentId: ownerVaultLoc.id,
      allowedRoleKeys: ['OWNER'],
    });
    const locCycle = await fx.call(
      fx.actors.orgAOwner.token,
      'patch',
      `/workspaces/${wsA}/inventory/locations/${ownerVaultLoc.id}`,
      { parentId: zoneChild.id },
    );
    expect([400, 409]).toContain(locCycle.status);

    // Grant inventory.locations.read to EMPLOYEE, verify Restricted Vault stays hidden
    await setEmployeeRolePermission(wsA, fx.actors.level4Employee.id, PermissionKey.INVENTORY_LOCATIONS_READ, true);
    const empLocations = await fx.ok(
      fx.actors.level4Employee.token,
      'get',
      `/workspaces/${wsA}/inventory/locations`,
    );
    expect(empLocations.some((l: any) => l.id === ownerVaultLoc.id)).toBe(false);

    await fx.ok(fx.actors.orgAOwner.token, 'put', `/workspaces/${wsA}/inventory/items/${item.id}/locations`, {
      locationId: ownerVaultLoc.id,
      minThreshold: '10',
      reorderPoint: '25',
      preferredBinCode: 'A1-02',
    });
  });

  it('handles bounded bulk import, rollback, mid-job revocation, formula-safe export, cross-tenant IDOR, and plan downgrade caps', async () => {
    const rts = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${wsA}/records/types`);
    const rtId = rts[0].id;

    // 1. Block macro workbook uploads
    const macroRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${wsA}/resources/bulk/upload?jobType=RECORDS_IMPORT&targetKey=${rtId}`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .attach('file', Buffer.from('not a real xlsm'), 'attack.xlsm');
    expect(macroRes.status).toBe(400);

    // 2. Upload valid CSV -> Validate -> Execute -> Rollback
    const csvPayload = [
      'title,primaryEmail,externalCode',
      '"Bulk Vendor Alpha",bulk1@example.com,EXT-B1',
      '"=SUM(A1:A2) Malicious Title",bulk2@example.com,EXT-B2',
    ].join('\n');

    fx.limiter?.memoryStore?.clear?.();
    const uploadRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${wsA}/resources/bulk/upload?jobType=RECORDS_IMPORT&targetKey=${rtId}`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .attach('file', Buffer.from(csvPayload, 'utf8'), 'vendors.csv');
    expect(uploadRes.status).toBe(201);
    const upData = uploadRes.body.data ?? uploadRes.body;
    const jobId = upData.job.id;

    await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/resources/bulk/${jobId}/validate`, {
      mapping: upData.suggestedMapping,
      duplicatePolicy: 'FAIL',
      rollbackOnFailure: false,
    });
    const execRes = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/resources/bulk/${jobId}/execute`, {
      executeImmediately: true,
    });
    expect(execRes.status).toBe('COMPLETED');
    expect(execRes.createdRows).toBe(2);

    // Also test JSON-created formula payload export neutralization
    const formulaRec = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/records`, {
      recordTypeId: rtId,
      title: '=HYPERLINK("https://evil.example")',
    });

    // Formula neutralization in CSV export BEFORE rollback
    fx.limiter?.memoryStore?.clear?.();
    const csvExport = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${wsA}/records/export/${rtId}?format=csv`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`);
    expect(csvExport.status).toBe(200);
    // CSV import stripped leading '=' on ingest, AND direct JSON formula record is neutralized with leading quote
    expect(csvExport.text).toContain('SUM(A1:A2) Malicious Title');
    expect(csvExport.text).toContain(`'=HYPERLINK(""https://evil.example"")`);
    expect(formulaRec.id).toBeTruthy();

    // Rollback cleans up both imported rows
    const rolledBack = await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${wsA}/resources/bulk/${jobId}/rollback`,
      {},
    );
    expect(rolledBack.status).toBe('ROLLED_BACK');
    const createdIds: string[] = JSON.parse(rolledBack.createdEntityIdsJson || '[]');
    for (const cid of createdIds) {
      const removed = await fx.prisma.resourceRecord.findUnique({ where: { id: cid } });
      expect(removed).toBeNull();
    }

    // 3. Mid-job authorization revocation test for background bulk worker
    await setEmployeeRolePermission(wsA, fx.actors.level4Employee.id, PermissionKey.RECORDS_IMPORT, true);
    await setEmployeeRolePermission(wsA, fx.actors.level4Employee.id, PermissionKey.RECORDS_CREATE, true);

    fx.limiter?.memoryStore?.clear?.();
    const empUpload = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${wsA}/resources/bulk/upload?jobType=RECORDS_IMPORT&targetKey=${rtId}`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .attach('file', Buffer.from('title\nRevoked Import Test\n', 'utf8'), 'revoked.csv');
    expect(empUpload.status).toBe(201);
    const empJobId = (empUpload.body.data ?? empUpload.body).job.id;

    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${wsA}/resources/bulk/${empJobId}/validate`, {
      mapping: { title: 'title' },
    });

    // Queue job while permitted, then REVOKE permission before background worker executes
    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${wsA}/resources/bulk/${empJobId}/execute`, {
      executeImmediately: false,
    });
    await setEmployeeRolePermission(wsA, fx.actors.level4Employee.id, PermissionKey.RECORDS_IMPORT, false);
    const bulkSvc = fx.app.get(ResourceBulkService);
    await bulkSvc.processNextQueuedJob();
    const postRevokeJob = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${wsA}/resources/bulk/jobs/${empJobId}`,
    );
    expect(['CANCELLED', 'FAILED']).toContain(postRevokeJob.status);
    expect(postRevokeJob.createdRows).toBe(0);

    // 4. Cross-tenant IDOR isolation
    await fx.ok(fx.actors.orgBOwner.token, 'post', `/workspaces/${wsB}/resources/modules/records/activate`, {});
    const crossTenant = await fx.call(
      fx.actors.orgBOwner.token,
      'get',
      `/workspaces/${wsB}/records/types`,
    );
    expect(crossTenant.status).toBe(200);
    const idorReadWsAFromB = await fx.call(fx.actors.orgBOwner.token, 'get', `/workspaces/${wsA}/records/types`);
    expect(idorReadWsAFromB.status).toBe(403);

    // 5. Downgrade safety: cap records_max = 1 while wsA already has multiple records -> READ succeeds, CREATE fails
    await grantEnterpriseResourcePlan(wsA, {
      grant: Array.from(new Set([...GRANTABLE_KEYS, 'records', 'inventory', 'records_types', 'records_custom_fields', 'records_relationships', 'records_deduplication', 'resource_bulk_import', 'resource_bulk_export', 'inventory_catalog', 'inventory_categories', 'inventory_variants', 'inventory_uoms', 'inventory_identifiers', 'inventory_locations'])),
      revoke: [],
      limits: { records_max: 1 },
    });
    const listAfterDowngrade = await fx.call(fx.actors.orgAOwner.token, 'get', `/workspaces/${wsA}/records`);
    expect(listAfterDowngrade.status).toBe(200);
    expect((listAfterDowngrade.body.data ?? listAfterDowngrade.body).items.length).toBeGreaterThanOrEqual(1);

    const createBlockedOverLimit = await fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${wsA}/records`, {
      recordTypeId: rtId,
      title: 'Over Cap Blocked Record',
    });
    expect(createBlockedOverLimit.status).toBe(403);
    expect(createBlockedOverLimit.body?.code || createBlockedOverLimit.body?.error?.code).toBe(
      'PLAN_LIMIT_REACHED',
    );
  });
});
