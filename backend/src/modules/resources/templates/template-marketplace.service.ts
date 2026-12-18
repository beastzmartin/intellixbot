import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { InventoryCatalogService } from '../../inventory/services/inventory-catalog.service';
import { InventoryCategoriesService } from '../../inventory/services/inventory-categories.service';
import { InventoryUomsService } from '../../inventory/services/inventory-uoms.service';
import { ResourceLocationsService } from '../../inventory/services/resource-locations.service';
import { ResourceConfigService } from '../services/resource-config.service';
import { slugifyResourceKey } from '../resources.constants';
import { ResourceTypesService } from '../services/resource-types.service';
import { INDUSTRY_TEMPLATES } from './industry-templates';
import {
  ComponentType,
  LoadedTemplate,
  TemplateComponent,
  TemplateManifest,
  dependenciesOf,
  manifestHash,
  slug,
  templateItemCode,
  topologicalOrder,
  validateManifest,
} from './template-manifest';

export type Decision = 'REUSE' | 'CREATE' | 'SKIP';
export type PlanStatus =
  | 'CREATE'
  | 'REUSE'
  | 'ALREADY_INSTALLED'
  | 'NEEDS_DECISION'
  | 'CONFLICT'
  | 'UNAVAILABLE'
  | 'BLOCKED'
  | 'SKIPPED';

export interface PlanEntry {
  key: string;
  type: ComponentType;
  group: string;
  name: string;
  status: PlanStatus;
  existingId?: string;
  reason?: string;
  options?: Decision[];
  includedAsDependency?: boolean;
  featureKey?: string;
}

const FEATURE_FOR: Record<ComponentType, ['inventory' | 'records', string]> = {
  UOM: ['inventory', 'inventory_uoms'],
  CONVERSION: ['inventory', 'inventory_uoms'],
  CATEGORY: ['inventory', 'inventory_categories'],
  LOCATION: ['inventory', 'inventory_locations'],
  ITEM: ['inventory', 'inventory_catalog'],
  RECORD_TYPE: ['records', 'records_types'],
  RECORD_FIELD: ['records', 'records_custom_fields'],
};
const LIMIT_FOR: Partial<Record<ComponentType, string>> = {
  ITEM: 'inventory_items_max',
  LOCATION: 'inventory_locations_max',
  RECORD_TYPE: 'records_types_max',
  RECORD_FIELD: 'records_custom_fields_max',
};
const NEW = '__new__';
const normName = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Industry template marketplace (Master Prompt 04, Part A).
 * Installation only ever calls the Prompt 01 resource services, so permissions, feature switches,
 * quotas and validation stay theirs. Nothing here creates stock, prices, people or schedules, and no
 * feature is switched on. One installation runs per workspace at a time (partial unique index).
 */
@Injectable()
export class TemplateMarketplaceService implements OnModuleInit {
  private readonly logger = new Logger(TemplateMarketplaceService.name);
  private readonly templates = new Map<string, LoadedTemplate>();
  /** Test-only fault injection: fail after this many components were installed (NODE_ENV=test only). */
  testFailAfter: number | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly entitlements: EntitlementsService,
    private readonly config: ResourceConfigService,
    private readonly types: ResourceTypesService,
    private readonly categories: InventoryCategoriesService,
    private readonly uoms: InventoryUomsService,
    private readonly catalog: InventoryCatalogService,
    private readonly locations: ResourceLocationsService,
  ) {
    this.load(INDUSTRY_TEMPLATES);
  }

  onModuleInit() {
    this.logger.log(`${this.templates.size} industry templates loaded`);
  }

  /** Validates and hashes manifests; an invalid manifest stops the application from starting. */
  load(manifests: TemplateManifest[]) {
    for (const m of manifests) {
      validateManifest(m);
      if (this.templates.has(m.key)) throw new Error(`Duplicate template key ${m.key}`);
      this.templates.set(m.key, { manifest: m, hash: manifestHash(m) });
    }
  }

  private get(key: string): LoadedTemplate {
    const t = this.templates.get(key);
    if (!t) throw new NotFoundException({ code: 'TEMPLATE_NOT_AVAILABLE', message: 'Template not found.' });
    return t;
  }

  private summary(t: LoadedTemplate) {
    const counts: Record<string, number> = {};
    for (const c of t.manifest.components) counts[c.group] = (counts[c.group] || 0) + 1;
    const m = t.manifest;
    return {
      key: m.key,
      version: m.version,
      name: m.name,
      industry: m.industry,
      category: m.category,
      description: m.description,
      modules: m.modules,
      componentCounts: counts,
      componentTotal: m.components.length,
      manifestHash: t.hash,
    };
  }

  // ---------------------------------------------------------------------------
  // Discovery
  // ---------------------------------------------------------------------------

  async list(actorId: string, workspaceId: string, q: { search?: string; category?: string } = {}) {
    await this.authz.assertPermission(actorId, PermissionKey.RESOURCES_TEMPLATES_VIEW, { workspaceId });
    const installed = await this.prisma.templateComponentMapping.groupBy({ by: ['templateKey', 'sourceVersion'], where: { workspaceId }, _count: { _all: true } });
    const byKey = new Map(installed.map((r) => [r.templateKey, r]));
    const term = q.search?.trim().toLowerCase();
    const items = [...this.templates.values()]
      .filter((t) => !q.category || t.manifest.category === q.category)
      .filter((t) => !term || `${t.manifest.name} ${t.manifest.industry} ${t.manifest.description}`.toLowerCase().includes(term))
      .map((t) => {
        const inst = byKey.get(t.manifest.key);
        return {
          ...this.summary(t),
          installed: inst ? { componentCount: inst._count._all, version: inst.sourceVersion } : null,
          updateAvailable: Boolean(inst && inst.sourceVersion !== t.manifest.version),
        };
      });
    return { categories: [...new Set([...this.templates.values()].map((t) => t.manifest.category))].sort(), items };
  }

  async detail(actorId: string, workspaceId: string, key: string) {
    await this.authz.assertPermission(actorId, PermissionKey.RESOURCES_TEMPLATES_VIEW, { workspaceId });
    const t = this.get(key);
    return {
      ...this.summary(t),
      recommendedFeatures: t.manifest.recommendedFeatures,
      components: t.manifest.components.map((c) => ({ ...c, dependsOn: dependenciesOf(c) })),
      guidance: { ...t.manifest.guidance, installable: false, note: 'Routines, recipes and notes are guidance only: nothing is scheduled or consumed by installing.' },
    };
  }

  // ---------------------------------------------------------------------------
  // Planning (preview never writes)
  // ---------------------------------------------------------------------------

  private async featureState(workspaceId: string): Promise<Map<string, boolean>> {
    const out = new Map<string, boolean>();
    for (const [mod, feat] of Object.values(FEATURE_FOR)) {
      if (out.has(feat)) continue;
      out.set(feat, await this.config.assertFeatureActive(workspaceId, mod, feat).then(() => true).catch(() => false));
    }
    return out;
  }

  private async find(workspaceId: string, t: LoadedTemplate, c: TemplateComponent, resolved: Map<string, string>): Promise<{ id: string; compatible: boolean; selfCreated?: boolean; reason?: string } | null> {
    const ref = async (r: string | undefined): Promise<string | null | undefined> => {
      if (!r) return undefined;
      if (r.startsWith('std:')) {
        const u = await this.prisma.unitOfMeasure.findFirst({ where: { workspaceId, code: r.slice(4), status: 'ACTIVE' }, select: { id: true } });
        return u?.id ?? null;
      }
      const v = resolved.get(r);
      return v === NEW ? NEW : (v ?? null);
    };
    switch (c.type) {
      case 'UOM': {
        const u = await this.prisma.unitOfMeasure.findFirst({ where: { workspaceId, code: c.code } });
        if (!u) return null;
        return u.dimension === c.dimension && u.status === 'ACTIVE' ? { id: u.id, compatible: true } : { id: u.id, compatible: false, reason: `Unit ${c.code} already exists with dimension ${u.dimension}${u.status !== 'ACTIVE' ? ' (archived)' : ''}.` };
      }
      case 'CATEGORY': {
        const parentId = await ref(c.parent);
        if (parentId === NEW) return null;
        const cat = await this.prisma.inventoryCategory.findFirst({ where: { workspaceId, parentId: parentId ?? null, slug: slugifyResourceKey(c.name, 'category').replace(/_/g, '-'), status: 'ACTIVE' }, select: { id: true } });
        return cat ? { id: cat.id, compatible: true } : null;
      }
      case 'LOCATION': {
        const loc = await this.prisma.resourceLocation.findFirst({ where: { workspaceId, code: c.code }, select: { id: true, locationType: true, status: true } });
        if (!loc) return null;
        return loc.locationType === c.locationType && loc.status === 'ACTIVE' ? { id: loc.id, compatible: true } : { id: loc.id, compatible: false, reason: `Location code ${c.code} is already used by a ${loc.locationType.toLowerCase()} (${loc.status.toLowerCase()}).` };
      }
      case 'ITEM': {
        const code = templateItemCode(t.manifest.key, c.key);
        const own = await this.prisma.inventoryItem.findFirst({ where: { workspaceId, itemCode: code }, select: { id: true } });
        if (own) return { id: own.id, compatible: true, selfCreated: true };
        const same = await this.prisma.inventoryItem.findFirst({
          where: { workspaceId, normalizedName: normName(c.name), status: { not: 'ARCHIVED' } },
          select: { id: true, baseUomId: true, classification: true, itemCode: true },
        });
        if (!same) return null;
        const unit = await ref(c.baseUnit);
        const compatible = unit !== NEW && same.baseUomId === unit && same.classification === c.classification;
        return {
          id: same.id,
          compatible,
          reason: compatible
            ? `An item named "${c.name}" (${same.itemCode}) already exists with the same unit and classification.`
            : `An item named "${c.name}" (${same.itemCode}) already exists with a different unit or classification. It will not be merged.`,
        };
      }
      case 'CONVERSION': {
        const [itemId, fromId, toId] = await Promise.all([ref(c.item), ref(c.from), ref(c.to)]);
        if ([itemId, fromId, toId].includes(NEW) || !fromId || !toId) return null;
        const conv = await this.prisma.unitConversion.findFirst({ where: { workspaceId, itemId: itemId ?? null, fromUomId: fromId, toUomId: toId, isActive: true } });
        if (!conv) return null;
        return new Prisma.Decimal(conv.factor).eq(c.factor) ? { id: conv.id, compatible: true } : { id: conv.id, compatible: false, reason: `This packaging already converts with factor ${conv.factor.toString()}, not ${c.factor}.` };
      }
      case 'RECORD_TYPE': {
        const rt = await this.prisma.resourceRecordType.findUnique({ where: { workspaceId_key: { workspaceId, key: c.recordKey } }, select: { id: true, status: true } });
        if (!rt) return null;
        return rt.status === 'ACTIVE' ? { id: rt.id, compatible: true } : { id: rt.id, compatible: false, reason: `Record type ${c.recordKey} exists but is archived.` };
      }
      case 'RECORD_FIELD': {
        const rtId = await ref(c.recordType);
        if (!rtId || rtId === NEW) return null;
        const f = await this.prisma.resourceFieldDefinition.findFirst({ where: { workspaceId, scopeKind: 'RECORD_TYPE', recordTypeId: rtId, key: c.fieldKey }, select: { id: true, fieldType: true } });
        if (!f) return null;
        return f.fieldType === c.fieldType ? { id: f.id, compatible: true } : { id: f.id, compatible: false, reason: `Field ${c.fieldKey} already exists as ${f.fieldType}; the template expects ${c.fieldType}. Your field is kept.` };
      }
      default:
        return null;
    }
  }

  /** Whether a previously mapped resource still exists (deleted resources are planned again). */
  private async exists(workspaceId: string, type: ComponentType, id: string): Promise<boolean> {
    const where = { id, workspaceId };
    switch (type) {
      case 'UOM':
        return (await this.prisma.unitOfMeasure.count({ where })) > 0;
      case 'CONVERSION':
        return (await this.prisma.unitConversion.count({ where })) > 0;
      case 'CATEGORY':
        return (await this.prisma.inventoryCategory.count({ where })) > 0;
      case 'LOCATION':
        return (await this.prisma.resourceLocation.count({ where })) > 0;
      case 'ITEM':
        return (await this.prisma.inventoryItem.count({ where })) > 0;
      case 'RECORD_TYPE':
        return (await this.prisma.resourceRecordType.count({ where })) > 0;
      case 'RECORD_FIELD':
        return (await this.prisma.resourceFieldDefinition.count({ where })) > 0;
      default:
        return false;
    }
  }

  async computePlan(workspaceId: string, key: string, selectedKeys?: string[], decisions: Record<string, Decision> = {}) {
    const t = this.get(key);
    const byKey = new Map(t.manifest.components.map((c) => [c.key, c]));
    for (const k of selectedKeys || []) if (!byKey.has(k)) throw new BadRequestException({ code: 'TEMPLATE_DEPENDENCY_MISSING', message: `Unknown component ${k}.` });
    for (const [k, d] of Object.entries(decisions)) {
      if (!byKey.has(k) || !['REUSE', 'CREATE', 'SKIP'].includes(d)) throw new BadRequestException({ code: 'TEMPLATE_CONFLICT', message: `Invalid decision for ${k}.` });
    }
    // Selection closure: dependencies of selected components are included and reported.
    const requested = new Set(selectedKeys && selectedKeys.length ? selectedKeys : t.manifest.components.map((c) => c.key));
    const selected = new Set(requested);
    const addDeps = (k: string) => {
      for (const d of dependenciesOf(byKey.get(k)!)) {
        if (!selected.has(d)) {
          selected.add(d);
          addDeps(d);
        }
      }
    };
    for (const k of [...requested]) addDeps(k);

    const mappings = await this.prisma.templateComponentMapping.findMany({ where: { workspaceId, templateKey: key } });
    const mapped = new Map(mappings.map((m) => [m.componentKey, m.resourceId]));
    const features = await this.featureState(workspaceId);
    const resolved = new Map<string, string>();
    const status = new Map<string, PlanStatus>();
    const entries: PlanEntry[] = [];

    for (const c of topologicalOrder(t.manifest)) {
      if (!selected.has(c.key)) continue;
      const e: PlanEntry = { key: c.key, type: c.type, group: c.group, name: c.name, status: 'CREATE', ...(requested.has(c.key) ? {} : { includedAsDependency: true }) };
      const blockedDep = dependenciesOf(c).find((d) => ['SKIPPED', 'BLOCKED', 'UNAVAILABLE', 'CONFLICT', 'NEEDS_DECISION'].includes(status.get(d) || ''));
      const [, feat] = FEATURE_FOR[c.type];
      const mappedId = mapped.get(c.key);
      if (mappedId && (await this.exists(workspaceId, c.type, mappedId))) {
        e.status = 'ALREADY_INSTALLED';
        e.existingId = mappedId;
        resolved.set(c.key, mappedId);
      } else if (blockedDep) {
        e.status = 'BLOCKED';
        e.reason = `Depends on ${blockedDep}, which will not be installed.`;
      } else if (!features.get(feat)) {
        e.status = 'UNAVAILABLE';
        e.featureKey = feat;
        e.reason = `The "${feat}" feature is not active. Installing never switches features on.`;
      } else {
        const unitRefs = c.type === 'ITEM' ? [c.baseUnit] : c.type === 'CONVERSION' ? [c.from, c.to] : [];
        let missingUnit: string | null = null;
        for (const u of unitRefs) {
          if (!u.startsWith('std:')) continue;
          const exists = await this.prisma.unitOfMeasure.count({ where: { workspaceId, code: u.slice(4), status: 'ACTIVE' } });
          if (!exists) missingUnit = u.slice(4);
        }
        if (missingUnit) {
          e.status = 'BLOCKED';
          e.reason = `The workspace has no active "${missingUnit}" unit.`;
        } else {
          const found = await this.find(workspaceId, t, c, resolved);
          const decision = decisions[c.key];
          if (!found) {
            e.status = decision === 'SKIP' ? 'SKIPPED' : 'CREATE';
          } else if (c.type === 'ITEM' && !found.selfCreated) {
            e.existingId = found.id;
            e.reason = found.reason;
            e.options = found.compatible ? ['REUSE', 'CREATE', 'SKIP'] : ['CREATE', 'SKIP'];
            if (decision && e.options.includes(decision)) e.status = decision === 'REUSE' ? 'REUSE' : decision === 'CREATE' ? 'CREATE' : 'SKIPPED';
            else e.status = 'NEEDS_DECISION';
          } else if (found.compatible) {
            e.existingId = found.id;
            e.status = decision === 'SKIP' ? 'SKIPPED' : 'REUSE';
          } else {
            e.existingId = found.id;
            e.reason = found.reason;
            e.options = ['SKIP'];
            e.status = decision === 'SKIP' ? 'SKIPPED' : 'CONFLICT';
          }
        }
      }
      status.set(c.key, e.status);
      if (e.status === 'CREATE') resolved.set(c.key, NEW);
      else if ((e.status === 'REUSE' || e.status === 'ALREADY_INSTALLED') && e.existingId) resolved.set(c.key, e.existingId);
      entries.push(e);
    }

    const quota: Array<{ limitKey: string; adding: number; used: number; limit: number | null; exceeded: boolean }> = [];
    for (const [type, limitKey] of Object.entries(LIMIT_FOR) as Array<[ComponentType, string]>) {
      const adding = entries.filter((e) => e.type === type && e.status === 'CREATE').length;
      if (!adding) continue;
      const r = await this.entitlements.remaining(workspaceId, limitKey);
      quota.push({ limitKey, adding, used: r.used, limit: r.limit, exceeded: r.limit !== null && r.used + adding > r.limit });
    }
    const unresolved = entries.filter((e) => e.status === 'NEEDS_DECISION' || e.status === 'CONFLICT');
    const planHash = createHash('sha256')
      .update(JSON.stringify({ h: t.hash, e: entries.map((e) => [e.key, e.status, e.existingId || '']) }))
      .digest('hex');
    return {
      template: { key, version: t.manifest.version, manifestHash: t.hash },
      planHash,
      entries,
      totals: entries.reduce<Record<string, number>>((acc, e) => ({ ...acc, [e.status]: (acc[e.status] || 0) + 1 }), {}),
      quota,
      canInstall: unresolved.length === 0 && !quota.some((q) => q.exceeded) && entries.some((e) => e.status === 'CREATE' || e.status === 'REUSE'),
      unresolved: unresolved.map((e) => e.key),
      recommendedFeatures: t.manifest.recommendedFeatures,
      unchanged: 'Existing items, stock, balances, valuation, categories, locations, terminology, users, permissions and workflows are never modified. No stock is created.',
    };
  }

  async preview(actorId: string, workspaceId: string, key: string, body: { components?: string[]; decisions?: Record<string, Decision> }) {
    await this.authz.assertPermission(actorId, PermissionKey.RESOURCES_TEMPLATES_INSTALL, { workspaceId });
    return this.computePlan(workspaceId, key, body.components, body.decisions || {});
  }

  // ---------------------------------------------------------------------------
  // Installation
  // ---------------------------------------------------------------------------

  async install(
    actorId: string,
    workspaceId: string,
    key: string,
    body: { idempotencyKey: string; components?: string[]; decisions?: Record<string, Decision>; previewHash: string },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.RESOURCES_TEMPLATES_INSTALL, { workspaceId });
    if (!/^[A-Za-z0-9._:-]{8,120}$/.test(body.idempotencyKey || '')) {
      throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Send an idempotencyKey of 8-120 characters.' });
    }
    const t = this.get(key);
    const requestFingerprint = JSON.stringify({ key, components: [...(body.components || [])].sort(), decisions: body.decisions || {} });
    const prior = await this.prisma.templateInstallation.findUnique({ where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: body.idempotencyKey } } });
    if (prior) {
      if (JSON.stringify({ key: prior.templateKey, components: [...JSON.parse(prior.selectedComponents)].sort(), decisions: JSON.parse(prior.decisions) }) !== requestFingerprint) {
        throw new ConflictException({ code: 'DUPLICATE_IDEMPOTENCY_KEY', message: 'This idempotency key was used for a different installation.' });
      }
      if (prior.status === 'RUNNING') throw new ConflictException({ code: 'TEMPLATE_INSTALL_IN_PROGRESS', message: 'This installation is still running.' });
      return { ...this.installationView(prior), idempotentReplay: true };
    }

    // Claim the workspace's single installation slot before planning, so quota and reuse cannot interleave.
    let installation;
    try {
      installation = await this.prisma.templateInstallation.create({
        data: {
          id: randomUUID(),
          workspaceId,
          templateKey: key,
          templateVersion: t.manifest.version,
          manifestHash: t.hash,
          idempotencyKey: body.idempotencyKey,
          selectedComponents: JSON.stringify(body.components || []),
          decisions: JSON.stringify(body.decisions || {}),
          actorId,
        },
      });
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002') {
        const again = await this.prisma.templateInstallation.findUnique({ where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: body.idempotencyKey } } });
        if (again && again.status !== 'RUNNING') return { ...this.installationView(again), idempotentReplay: true };
        throw new ConflictException({ code: 'TEMPLATE_INSTALL_IN_PROGRESS', message: 'Another template installation is running in this workspace. Try again when it finishes.' });
      }
      throw err;
    }

    const finish = async (status: 'COMPLETED' | 'PARTIAL' | 'FAILED', results: unknown[], error?: string) => {
      const done = await this.prisma.templateInstallation.update({
        where: { id: installation.id },
        data: { status, results: JSON.stringify(results), error: error ?? null, finishedAt: new Date() },
      });
      return this.installationView(done);
    };

    const results: Array<{ key: string; status: string; resourceId?: string; error?: string }> = [];
    try {
      const plan = await this.computePlan(workspaceId, key, body.components, body.decisions || {});
      if (plan.planHash !== body.previewHash) {
        await finish('FAILED', [], 'TEMPLATE_PREVIEW_STALE');
        throw new ConflictException({ code: 'TEMPLATE_PREVIEW_STALE', message: 'The workspace changed since the preview. Preview again before installing.', plan });
      }
      if (plan.unresolved.length) {
        await finish('FAILED', [], 'TEMPLATE_CONFLICT');
        throw new ConflictException({ code: 'TEMPLATE_CONFLICT', message: 'Some components need a decision before installing.', blockers: plan.unresolved });
      }
      for (const q of plan.quota) {
        try {
          await this.entitlements.assertCapacity(workspaceId, q.limitKey, q.adding);
        } catch {
          await finish('FAILED', [], 'TEMPLATE_QUOTA_EXCEEDED');
          throw new ForbiddenException({ code: 'TEMPLATE_QUOTA_EXCEEDED', message: `Installing would exceed the ${q.limitKey} plan limit.`, limit: q.limit, used: q.used, feature: q.limitKey });
        }
      }

      const resolved = new Map<string, string>();
      for (const e of plan.entries) if (e.existingId && (e.status === 'ALREADY_INSTALLED' || e.status === 'REUSE')) resolved.set(e.key, e.existingId);
      const byKey = new Map(t.manifest.components.map((c) => [c.key, c]));
      let done = 0;
      for (const e of plan.entries) {
        if (e.status === 'REUSE' && e.existingId) {
          await this.map(workspaceId, t, e, e.existingId, 'REUSED', installation.id);
          results.push({ key: e.key, status: 'REUSED', resourceId: e.existingId });
          continue;
        }
        if (e.status !== 'CREATE') {
          results.push({ key: e.key, status: e.status });
          continue;
        }
        if (this.testFailAfter !== null && done >= this.testFailAfter && process.env.NODE_ENV === 'test') {
          throw new Error('TEST_FAILPOINT template install');
        }
        const c = byKey.get(e.key)!;
        const id = await this.createComponent(actorId, workspaceId, t, c, resolved);
        resolved.set(e.key, id);
        await this.map(workspaceId, t, e, id, 'CREATED', installation.id);
        results.push({ key: e.key, status: 'CREATED', resourceId: id });
        done++;
      }
      return { ...(await finish('COMPLETED', results)), idempotentReplay: false };
    } catch (err) {
      const created = results.filter((r) => r.status === 'CREATED' || r.status === 'REUSED').length;
      const current = await this.prisma.templateInstallation.findUnique({ where: { id: installation.id }, select: { status: true } });
      if (current?.status === 'RUNNING') {
        const message = String((err as { response?: { message?: string }; message?: string })?.response?.message || (err as Error)?.message || 'failed').slice(0, 500);
        const view = await finish(created ? 'PARTIAL' : 'FAILED', results, message);
        if (created) return { ...view, idempotentReplay: false };
      }
      throw err;
    }
  }

  private async map(workspaceId: string, t: LoadedTemplate, e: PlanEntry, resourceId: string, action: 'CREATED' | 'REUSED', installationId: string) {
    await this.prisma.$executeRaw`
      INSERT INTO "template_component_mappings" ("id", "workspace_id", "template_key", "component_key", "component_type", "resource_id", "action", "source_version", "installation_id")
      VALUES (${randomUUID()}, ${workspaceId}, ${t.manifest.key}, ${e.key}, ${e.type}, ${resourceId}, ${action}, ${t.manifest.version}, ${installationId})
      ON CONFLICT ("workspace_id", "template_key", "component_key") DO NOTHING`;
  }

  /** Creates one component through its canonical Prompt 01 service and returns the resource id. */
  private async createComponent(actorId: string, workspaceId: string, t: LoadedTemplate, c: TemplateComponent, resolved: Map<string, string>): Promise<string> {
    const unit = async (r: string) => {
      if (r.startsWith('std:')) {
        const u = await this.prisma.unitOfMeasure.findFirst({ where: { workspaceId, code: r.slice(4), status: 'ACTIVE' }, select: { id: true } });
        if (!u) throw new ConflictException({ code: 'TEMPLATE_DEPENDENCY_MISSING', message: `Unit ${r.slice(4)} is missing.` });
        return u.id;
      }
      return resolved.get(r)!;
    };
    switch (c.type) {
      case 'UOM':
        await this.uoms.createUom(actorId, workspaceId, { code: c.code, name: c.name, symbol: c.symbol, dimension: c.dimension, decimalPrecision: c.decimalPrecision });
        break;
      case 'CATEGORY':
        await this.categories.createCategory(actorId, workspaceId, { name: c.name, ...(c.parent ? { parentId: resolved.get(c.parent) } : {}) });
        break;
      case 'LOCATION':
        await this.locations.createLocation(actorId, workspaceId, {
          name: c.name,
          code: c.code,
          locationType: c.locationType,
          isStockHolding: c.isStockHolding,
          ...(c.parent ? { parentId: resolved.get(c.parent) } : {}),
        } as never);
        break;
      case 'ITEM':
        await this.catalog.createItem(actorId, workspaceId, {
          name: c.name,
          itemCode: templateItemCode(t.manifest.key, c.key),
          classification: c.classification,
          baseUomId: await unit(c.baseUnit),
          ...(c.category ? { categoryId: resolved.get(c.category) } : {}),
          ...(c.description ? { description: c.description } : {}),
          ...(c.reorderPoint ? { reorderPoint: c.reorderPoint } : {}),
        } as never);
        break;
      case 'CONVERSION':
        await this.uoms.upsertConversion(actorId, workspaceId, {
          ...(c.item ? { itemId: resolved.get(c.item) } : {}),
          fromUomId: await unit(c.from),
          toUomId: await unit(c.to),
          factor: c.factor,
        });
        break;
      case 'RECORD_TYPE':
        await this.types.createRecordType(actorId, workspaceId, { singularName: c.singular, pluralName: c.plural, key: c.recordKey, codePrefix: c.codePrefix } as never);
        break;
      case 'RECORD_FIELD':
        await this.types.createFieldDefinition(actorId, workspaceId, {
          scopeKind: 'RECORD_TYPE',
          recordTypeId: resolved.get(c.recordType),
          label: c.name,
          key: c.fieldKey,
          fieldType: c.fieldType,
          ...(c.options ? { options: c.options.map((o) => ({ key: slug(o).replace(/-/g, '_'), label: o })) } : {}),
        } as never);
        break;
    }
    const found = await this.find(workspaceId, t, c, resolved);
    if (!found) throw new Error(`Component ${c.key} was created but cannot be found.`);
    return found.id;
  }

  private installationView(i: { id: string; templateKey: string; templateVersion: string; manifestHash: string; status: string; results: string; error: string | null; startedAt: Date; finishedAt: Date | null }) {
    return {
      id: i.id,
      templateKey: i.templateKey,
      templateVersion: i.templateVersion,
      manifestHash: i.manifestHash,
      status: i.status,
      results: JSON.parse(i.results || '[]'),
      error: i.error,
      startedAt: i.startedAt,
      finishedAt: i.finishedAt,
    };
  }

  async history(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.RESOURCES_TEMPLATES_VIEW, { workspaceId });
    const rows = await this.prisma.templateInstallation.findMany({ where: { workspaceId }, orderBy: { startedAt: 'desc' }, take: 50 });
    return { items: rows.map((r) => this.installationView(r)) };
  }
}
