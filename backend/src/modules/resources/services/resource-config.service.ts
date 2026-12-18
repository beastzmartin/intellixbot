import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { EntitlementsService, WorkspaceEntitlements } from '../../saas/core/entitlements.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import {
  ALL_WORKSPACE_MODULES,
  DEFAULT_ACTIVE_WORKSPACE_MODULES,
  PermissionKey,
  resolveDefaultWorkspaceModules,
} from '../../rbac/constants/permissions.constant';
import {
  EffectiveAvailabilityState,
  INDUSTRY_STARTER_TEMPLATES,
  IndustryTemplateKey,
  RESOURCE_MODULE_REGISTRY,
  RESOURCE_PRESETS,
  ResourceModuleKey,
  ResourcePresetKey,
  slugifyResourceKey,
} from '../resources.constants';
import {
  ActivateResourceModuleDto,
  ApplyResourcePresetDto,
  CompleteResourceOnboardingDto,
  DeactivateResourceModuleDto,
  SaveResourceOnboardingStepDto,
  UpdateResourceSettingsDto,
} from '../dto/resources-config.dto';

type Tx = Prisma.TransactionClient;

const parseJson = <T>(raw: string | null | undefined, fallback: T): T => {
  if (!raw) return fallback;
  try {
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
};

export interface ModuleStateSnapshot {
  key: ResourceModuleKey;
  name: string;
  description: string;
  activatable: boolean;
  plannedPhase?: string;
  dependsOn: ResourceModuleKey[];
  workspaceStatus: string;
  availabilityState: EffectiveAvailabilityState;
  presetKey: string | null;
  version: number;
  enabledFeatures: string[];
  terminology: Record<string, { singular: string; plural: string }>;
  settings: Record<string, unknown>;
  features: Array<{
    key: string;
    name: string;
    description: string;
    activatable: boolean;
    dependsOn: string[];
    workspaceEnabled: boolean;
    availabilityState: EffectiveAvailabilityState;
    plannedPhase?: string;
  }>;
}

@Injectable()
export class ResourceConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  /**
   * Concurrency-safe monotonic number generator inside an optional transaction.
   * Uses atomic INSERT ... ON CONFLICT DO UPDATE ... RETURNING to prevent duplicate sequences.
   */
  async nextSequenceNumber(
    workspaceId: string,
    scopeKey: string,
    prefix: string,
    padding = 4,
    tx?: Tx,
  ): Promise<string> {
    const client = tx || this.prisma;
    const cleanPrefix = String(prefix || 'REC')
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 12) || 'REC';
    const rows = await client.$queryRaw<Array<{ next_value: number; prefix: string; padding: number }>>`
      INSERT INTO "resource_number_sequences" ("id", "workspace_id", "scope_key", "prefix", "next_value", "padding", "updated_at")
      VALUES (gen_random_uuid()::text, ${workspaceId}, ${scopeKey}, ${cleanPrefix}, 1, ${Math.min(Math.max(padding, 1), 12)}, NOW())
      ON CONFLICT ("workspace_id", "scope_key")
      DO UPDATE SET
        "next_value" = "resource_number_sequences"."next_value" + 1,
        "updated_at" = NOW()
      RETURNING "next_value", "prefix", "padding"
    `;
    const row = rows[0];
    const seq = row?.next_value ?? 1;
    const effPrefix = row?.prefix || cleanPrefix;
    const effPad = row?.padding || padding;
    return `${effPrefix}-${String(seq).padStart(effPad, '0')}`;
  }

  private resolveModuleAvailability(
    modDef: (typeof RESOURCE_MODULE_REGISTRY)[number],
    workspaceStatus: string,
    isPersonal: boolean,
    ent: WorkspaceEntitlements | null,
    activeStateKeys: Set<string>,
    actorHasSettingsOrModulePerm: boolean,
  ): EffectiveAvailabilityState {
    if (!modDef.activatable || modDef.availabilityState === 'NOT_YET_AVAILABLE') {
      return 'NOT_YET_AVAILABLE';
    }
    if (workspaceStatus === 'ARCHIVED') {
      return 'WORKSPACE_ARCHIVED';
    }
    if (isPersonal && modDef.key === 'inventory') {
      return 'BLOCKED_BY_PLAN';
    }
    if (ent) {
      if (ent.access === 'BLOCKED') return 'BLOCKED_BY_PLAN';
      if (!ent.modules.has(modDef.entitlementKey)) return 'BLOCKED_BY_PLAN';
    }
    const wsActive = activeStateKeys.has(modDef.key);
    if (!wsActive) {
      return 'DISABLED_BY_WORKSPACE';
    }
    for (const dep of modDef.dependsOn) {
      if (!activeStateKeys.has(dep)) return 'DISABLED_BY_DEPENDENCY';
    }
    if (!actorHasSettingsOrModulePerm) {
      return 'BLOCKED_BY_PERMISSION';
    }
    return 'AVAILABLE';
  }

  /** Computes authoritative server-side module, feature, preset, quota, and terminology snapshot. */
  async getModulesOverview(actorId: string, workspaceId: string) {
    await this.authz.assertAnyPermission(
      actorId,
      [
        PermissionKey.RESOURCES_SETTINGS_READ,
        PermissionKey.RESOURCES_SETTINGS_MANAGE,
        PermissionKey.SETTINGS_READ,
        PermissionKey.RECORDS_READ,
        PermissionKey.INVENTORY_READ,
      ],
      { workspaceId },
    );

    const [workspace, rows, ent, secCtx, onboarding] = await Promise.all([
      this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: {
          id: true,
          name: true,
          type: true,
          status: true,
          currency: true,
          enabledModules: true,
          workspaceSettings: { select: { enabledModules: true } },
        },
      }),
      this.prisma.workspaceResourceModuleState.findMany({ where: { workspaceId } }),
      this.entitlements.forWorkspace(workspaceId).catch(() => null),
      this.authz.getSecurityContext(actorId, workspaceId),
      this.prisma.workspaceResourceOnboarding.findUnique({ where: { workspaceId } }),
    ]);

    if (!workspace) {
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    }

    const rowMap = new Map(rows.map((r) => [r.moduleKey, r]));
    const parsedLegacyEnabled = new Set(
      this.authz.resolveWorkspaceEnabledModules(workspace).map((m) => m.toLowerCase()),
    );
    const activeKeys = new Set<string>();
    for (const def of RESOURCE_MODULE_REGISTRY) {
      if (!def.activatable) continue;
      const row = rowMap.get(def.key);
      if (row ? row.status === 'ACTIVE' : parsedLegacyEnabled.has(def.key)) {
        activeKeys.add(def.key);
      }
    }

    const isPersonal = (workspace.type || '').toUpperCase() === 'PERSONAL';
    const permSet = new Set(secCtx.effectivePermissions || []);
    const canViewConfig =
      secCtx.isOwner ||
      permSet.has(PermissionKey.RESOURCES_SETTINGS_READ) ||
      permSet.has(PermissionKey.RESOURCES_SETTINGS_MANAGE) ||
      permSet.has(PermissionKey.SETTINGS_READ);

    const mergedTerminology: Record<string, { singular: string; plural: string }> = {
      ...INDUSTRY_STARTER_TEMPLATES.GENERAL.terminology,
    };

    const modules: ModuleStateSnapshot[] = RESOURCE_MODULE_REGISTRY.map((def) => {
      const row = rowMap.get(def.key);
      const enabledFeaturesList = parseJson<string[]>(row?.enabledFeatures, []);
      const enabledFeatureSet = new Set(enabledFeaturesList);
      const termOverrides = parseJson<Record<string, { singular: string; plural: string }>>(
        row?.terminologyOverrides,
        {},
      );
      Object.assign(mergedTerminology, termOverrides);

      const canModPerm =
        canViewConfig ||
        (def.key === 'records' && permSet.has(PermissionKey.RECORDS_READ)) ||
        (def.key === 'inventory' && permSet.has(PermissionKey.INVENTORY_READ));

      const modAvail = this.resolveModuleAvailability(
        def,
        workspace.status,
        isPersonal,
        ent,
        activeKeys,
        canModPerm,
      );

      const features = def.features.map((f) => {
        const wsFeatureEnabled = row ? enabledFeatureSet.has(f.key) : f.defaultEnabled;
        let fAvail: EffectiveAvailabilityState = 'AVAILABLE';
        if (!f.activatable || modAvail === 'NOT_YET_AVAILABLE') {
          fAvail = 'NOT_YET_AVAILABLE';
        } else if (modAvail === 'WORKSPACE_ARCHIVED') {
          fAvail = 'WORKSPACE_ARCHIVED';
        } else if (modAvail === 'BLOCKED_BY_PLAN' || (f.entitlementKey && ent && !ent.modules.has(f.entitlementKey))) {
          fAvail = 'BLOCKED_BY_PLAN';
        } else if (modAvail !== 'AVAILABLE') {
          fAvail = modAvail;
        } else if (!wsFeatureEnabled) {
          fAvail = 'DISABLED_BY_WORKSPACE';
        } else if (f.dependsOn.some((dep) => dep !== def.key && !enabledFeatureSet.has(dep) && !activeKeys.has(dep))) {
          fAvail = 'DISABLED_BY_DEPENDENCY';
        }
        if ((fAvail as string) === 'DISABLED_BY_PERMISSION') fAvail = 'BLOCKED_BY_PERMISSION';

        return {
          key: f.key,
          name: f.name,
          description: f.description,
          activatable: f.activatable,
          dependsOn: f.dependsOn,
          workspaceEnabled: wsFeatureEnabled,
          availabilityState: fAvail,
          ...(f.plannedPhase ? { plannedPhase: f.plannedPhase } : {}),
        };
      });

      return {
        key: def.key,
        name: def.name,
        description: def.description,
        activatable: def.activatable,
        ...(def.plannedPhase ? { plannedPhase: def.plannedPhase } : {}),
        dependsOn: def.dependsOn,
        workspaceStatus: row?.status || (activeKeys.has(def.key) ? 'ACTIVE' : 'DISABLED'),
        availabilityState: modAvail,
        presetKey: row?.presetKey || null,
        version: row?.version || 1,
        enabledFeatures: enabledFeaturesList,
        terminology: termOverrides,
        settings: parseJson<Record<string, unknown>>(row?.settingsJson, {}),
        features,
      };
    });

    const limitKeys = [
      'records_types_max',
      'records_max',
      'records_custom_fields_max',
      'inventory_items_max',
      'inventory_variants_max',
      'inventory_locations_max',
      'resource_import_rows_max',
    ];
    const quotas = await Promise.all(
      limitKeys.map(async (k) => {
        const rem = await this.entitlements.remaining(workspaceId, k);
        return [k, rem] as const;
      }),
    );

    return {
      workspaceId,
      planCode: ent?.planCode || 'LEGACY',
      subscriptionAccess: ent?.access || 'FULL',
      terminology: mergedTerminology,
      modules,
      presets: Object.values(RESOURCE_PRESETS),
      industries: Object.values(INDUSTRY_STARTER_TEMPLATES),
      quotas: Object.fromEntries(quotas),
      onboarding: onboarding
        ? {
            status: onboarding.status,
            currentStep: onboarding.currentStep,
            completedSteps: parseJson<number[]>(onboarding.completedSteps, []),
            selectedModules: parseJson<string[]>(onboarding.selectedModules, []),
            industryTemplate: onboarding.industryTemplate,
            presetKey: onboarding.presetKey,
            draftPayload: parseJson<Record<string, unknown>>(onboarding.draftPayload, {}),
            version: onboarding.version,
            completedAt: onboarding.completedAt,
          }
        : {
            status: 'NOT_STARTED',
            currentStep: 1,
            completedSteps: [],
            selectedModules: [],
            industryTemplate: 'GENERAL',
            presetKey: 'SIMPLE',
            draftPayload: {},
            version: 1,
            completedAt: null,
          },
    };
  }

  /** Resolves effective terminology for dynamic navigation, UI labels, and exports. */
  async getTerminology(workspaceId: string): Promise<Record<string, { singular: string; plural: string }>> {
    const rows = await this.prisma.workspaceResourceModuleState.findMany({
      where: { workspaceId },
      select: { moduleKey: true, terminologyOverrides: true },
    });
    const out: Record<string, { singular: string; plural: string }> = {
      ...INDUSTRY_STARTER_TEMPLATES.GENERAL.terminology,
    };
    for (const r of rows) {
      const parsed = parseJson<Record<string, { singular: string; plural: string }>>(r.terminologyOverrides, {});
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v.singular === 'string' && typeof v.plural === 'string') {
          out[k] = { singular: v.singular.trim().slice(0, 60), plural: v.plural.trim().slice(0, 60) };
        }
      }
    }
    return out;
  }

  /**
   * Verifies that both the parent resource module and optional sub-feature are active
   * and entitled for the workspace. Fails closed if disabled or blocked by plan.
   */
  async assertFeatureActive(
    workspaceId: string,
    moduleKey: 'records' | 'inventory',
    featureKey?: string,
  ): Promise<void> {
    const [row, ent] = await Promise.all([
      this.prisma.workspaceResourceModuleState.findUnique({
        where: { workspaceId_moduleKey: { workspaceId, moduleKey } },
      }),
      this.entitlements.forWorkspace(workspaceId).catch(() => null),
    ]);
    if (!row) {
      const ws = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { enabledModules: true },
      });
      const explicitMods = parseJson<string[] | null>(ws?.enabledModules, null);
      if (!explicitMods || !explicitMods.includes(moduleKey)) {
        throw new ForbiddenException({
          code: 'MODULE_DISABLED',
          message: `The "${moduleKey}" module is not enabled in this workspace.`,
          moduleKey,
        });
      }
    } else if (row.status !== 'ACTIVE') {
      throw new ForbiddenException({
        code: 'MODULE_DISABLED',
        message: `The "${moduleKey}" module is not enabled in this workspace.`,
        moduleKey,
      });
    }
    if (ent) {
      if (ent.access === 'BLOCKED') {
        throw new ForbiddenException({ code: 'WORKSPACE_SUSPENDED', message: 'Workspace subscription is suspended.' });
      }
      if (!ent.modules.has(moduleKey)) {
        throw new ForbiddenException({
          code: 'NOT_IN_PLAN',
          message: `The "${moduleKey}" module is not included in the ${ent.planName} plan.`,
          upgradeRequired: true,
        });
      }
      if (featureKey && !ent.modules.has(featureKey)) {
        throw new ForbiddenException({
          code: 'FEATURE_NOT_AVAILABLE',
          message: `Feature "${featureKey}" is not included in the ${ent.planName} plan.`,
          upgradeRequired: true,
        });
      }
    }
    if (featureKey) {
      if (row) {
        const enabled = parseJson<string[]>(row.enabledFeatures, []);
        if (!enabled.includes(featureKey)) {
          throw new ForbiddenException({
            code: 'FEATURE_DISABLED',
            message: `Feature "${featureKey}" is disabled in workspace settings for "${moduleKey}".`,
            featureKey,
            moduleKey,
          });
        }
      } else {
        const def = RESOURCE_MODULE_REGISTRY.find((m) => m.key === moduleKey)?.features.find(
          (f) => f.key === featureKey,
        );
        if (!def || !def.activatable || !def.defaultEnabled) {
          throw new ForbiddenException({
            code: 'FEATURE_DISABLED',
            message: `Feature "${featureKey}" is disabled in workspace settings for "${moduleKey}".`,
            featureKey,
            moduleKey,
          });
        }
      }
    }
  }

  /** Guarded activation supporting dependency validation, plan entitlement checks, presets, and idempotency. */
  async activateModule(
    actorId: string,
    workspaceId: string,
    moduleKeyRaw: string,
    dto: ActivateResourceModuleDto,
  ) {
    await this.authz.assertAnyPermission(
      actorId,
      [PermissionKey.RESOURCES_SETTINGS_MANAGE, PermissionKey.SETTINGS_SECURITY],
      { workspaceId },
    );

    const moduleKey = String(moduleKeyRaw || '').toLowerCase() as ResourceModuleKey;
    const def = RESOURCE_MODULE_REGISTRY.find((m) => m.key === moduleKey);
    if (!def) {
      throw new NotFoundException({ code: 'RESOURCE_MODULE_NOT_FOUND', message: `Unknown resource module "${moduleKeyRaw}".` });
    }
    if (!def.activatable || def.availabilityState === 'NOT_YET_AVAILABLE') {
      throw new ConflictException({
        code: 'FEATURE_NOT_YET_AVAILABLE',
        message: `${def.name} (${def.plannedPhase || 'future release'}) cannot be activated yet.`,
      });
    }

    const [ws, ent] = await Promise.all([
      this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { id: true, type: true, status: true, enabledModules: true },
      }),
      this.entitlements.forWorkspace(workspaceId),
    ]);
    if (!ws) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    if (ws.status === 'ARCHIVED') {
      throw new ForbiddenException({ code: 'ARCHIVED_WORKSPACE', message: 'Cannot activate modules in an archived workspace.' });
    }
    if ((ws.type || '').toUpperCase() === 'PERSONAL' && moduleKey === 'inventory') {
      throw new ForbiddenException({
        code: 'PERSONAL_EXCLUDED',
        message: 'Inventory Master Data requires a Team or Organization workspace.',
      });
    }
    if (ent) {
      if (ent.access === 'BLOCKED') {
        throw new ForbiddenException({ code: 'WORKSPACE_SUSPENDED', message: 'Workspace subscription is suspended.' });
      }
      if (ent.access === 'READ_ONLY') {
        throw new ForbiddenException({ code: 'WORKSPACE_READ_ONLY', message: 'Subscription renewal is required before activating modules.' });
      }
      if (!ent.modules.has(def.entitlementKey)) {
        throw new ForbiddenException({
          code: 'NOT_IN_PLAN',
          message: `${def.name} is not included in the ${ent.planName} plan.`,
          upgradeRequired: true,
        });
      }
    }

    const preset = dto.presetKey ? RESOURCE_PRESETS[dto.presetKey] : RESOURCE_PRESETS.SIMPLE;
    const industry =
      dto.industryTemplate && INDUSTRY_STARTER_TEMPLATES[dto.industryTemplate as IndustryTemplateKey]
        ? INDUSTRY_STARTER_TEMPLATES[dto.industryTemplate as IndustryTemplateKey]
        : INDUSTRY_STARTER_TEMPLATES.GENERAL;

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`resmod:${workspaceId}`}))`;

      const existingRows = await tx.workspaceResourceModuleState.findMany({ where: { workspaceId } });
      const existingByKey = new Map(existingRows.map((r) => [r.moduleKey, r]));
      const targetExisting = existingByKey.get(moduleKey);

      if (dto.expectedVersion !== undefined && targetExisting && targetExisting.version !== dto.expectedVersion) {
        throw new ConflictException({
          code: 'MODULE_VERSION_CONFLICT',
          message: 'Module settings changed concurrently. Reload and retry.',
        });
      }

      const toActivate: ResourceModuleKey[] = [moduleKey];
      for (const dep of def.dependsOn) {
        const depRow = existingByKey.get(dep);
        if (!depRow || depRow.status !== 'ACTIVE') {
          if (!dto.includeDependencies) {
            throw new ConflictException({
              code: 'MODULE_DEPENDENCY_REQUIRED',
              message: `Activating "${def.key}" requires "${dep}" to be active first (or set includeDependencies: true).`,
              missingDependencies: def.dependsOn,
            });
          }
          if (!toActivate.includes(dep)) toActivate.unshift(dep);
        }
      }

      // Check plan entitlement for dependencies too
      if (ent) {
        for (const key of toActivate) {
          if (!ent.modules.has(key)) {
            throw new ForbiddenException({
              code: 'NOT_IN_PLAN',
              message: `Required dependency "${key}" is not included in your plan.`,
              upgradeRequired: true,
            });
          }
        }
      }

      const now = new Date();
      for (const key of toActivate) {
        const prev = existingByKey.get(key);
        const modDef = RESOURCE_MODULE_REGISTRY.find((m) => m.key === key)!;
        const allowedFeatureKeys = new Set(modDef.features.filter((f) => f.activatable).map((f) => f.key));
        const requestedFeatures =
          dto.enabledFeatures && (key === moduleKey || dto.includeDependencies)
            ? dto.enabledFeatures.filter((f) => allowedFeatureKeys.has(f))
            : dto.presetKey || !prev || prev.status !== 'ACTIVE'
              ? preset.enabledFeatures.filter((f) => allowedFeatureKeys.has(f))
              : parseJson<string[]>(prev.enabledFeatures, []);
        const mergedTerm = {
          ...industry.terminology,
          ...parseJson<Record<string, { singular: string; plural: string }>>(prev?.terminologyOverrides, {}),
        };
        const mergedSettings = dto.presetKey
          ? {
              ...parseJson<Record<string, unknown>>(prev?.settingsJson, {}),
              ...preset.settings,
            }
          : {
              ...preset.settings,
              ...parseJson<Record<string, unknown>>(prev?.settingsJson, {}),
            };

        if (prev) {
          await tx.workspaceResourceModuleState.update({
            where: { id: prev.id },
            data: {
              status: 'ACTIVE',
              presetKey: dto.presetKey || prev.presetKey || preset.key,
              enabledFeatures: JSON.stringify(Array.from(new Set(requestedFeatures))),
              terminologyOverrides: JSON.stringify(mergedTerm),
              settingsJson: JSON.stringify(mergedSettings),
              activatedAt: prev.activatedAt || now,
              activatedBy: prev.activatedBy || actorId,
              disabledAt: null,
              disabledBy: null,
              version: { increment: 1 },
            },
          });
        } else {
          await tx.workspaceResourceModuleState.create({
            data: {
              workspaceId,
              moduleKey: key,
              status: 'ACTIVE',
              presetKey: dto.presetKey || preset.key,
              enabledFeatures: JSON.stringify(Array.from(new Set(requestedFeatures))),
              terminologyOverrides: JSON.stringify(mergedTerm),
              settingsJson: JSON.stringify(mergedSettings),
              activatedAt: now,
              activatedBy: actorId,
            },
          });
        }
      }

      // Synchronize Workspace.enabledModules and WorkspaceSettings.enabledModules cleanly
      await this.syncWorkspaceEnabledModulesTx(tx, workspaceId, ws.type, ws.enabledModules);

      // Seed default UOM pack once when Inventory is activated for the first time
      if (toActivate.includes('inventory')) {
        await this.ensureDefaultUomsTx(tx, workspaceId, actorId);
      }

      return { activated: toActivate };
    });

    await this.authz.invalidateAndNotify(workspaceId);
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.module.activated',
      resourceType: 'workspace_resource_module',
      resourceId: moduleKey,
      newValues: { activated: result.activated, presetKey: preset.key, industry: industry.key },
    });
    if (this.outbox) {
      await this.outbox.recordEvent({
        eventType: 'resources.module.activated',
        workspaceId,
        actorId,
        resourceType: 'workspace_resource_module',
        resourceId: moduleKey,
        data: result,
      });
    }

    return this.getModulesOverview(actorId, workspaceId);
  }

  /**
   * Safely disables a resource module WITHOUT deleting historical data, fields, items, variants, or locations.
   */
  async deactivateModule(
    actorId: string,
    workspaceId: string,
    moduleKeyRaw: string,
    dto: DeactivateResourceModuleDto,
  ) {
    await this.authz.assertAnyPermission(
      actorId,
      [PermissionKey.RESOURCES_SETTINGS_MANAGE, PermissionKey.SETTINGS_SECURITY],
      { workspaceId },
    );

    const moduleKey = String(moduleKeyRaw || '').toLowerCase() as ResourceModuleKey;
    const def = RESOURCE_MODULE_REGISTRY.find((m) => m.key === moduleKey);
    if (!def || !def.activatable) {
      throw new NotFoundException({ code: 'RESOURCE_MODULE_NOT_FOUND', message: `Unknown activatable module "${moduleKeyRaw}".` });
    }

    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, type: true, enabledModules: true },
    });
    if (!ws) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });

    const disabledKeys = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`resmod:${workspaceId}`}))`;
      const rows = await tx.workspaceResourceModuleState.findMany({ where: { workspaceId } });
      const byKey = new Map(rows.map((r) => [r.moduleKey, r]));
      const targetRow = byKey.get(moduleKey);

      if (dto.expectedVersion !== undefined && targetRow && targetRow.version !== dto.expectedVersion) {
        throw new ConflictException({
          code: 'MODULE_VERSION_CONFLICT',
          message: 'Module settings changed concurrently. Reload and retry.',
        });
      }

      // Check dependent active modules (e.g., disabling 'records' while 'inventory' is ACTIVE)
      const activeDependents = RESOURCE_MODULE_REGISTRY.filter(
        (m) => m.dependsOn.includes(moduleKey) && byKey.get(m.key)?.status === 'ACTIVE',
      ).map((m) => m.key);

      if (activeDependents.length > 0 && !dto.acknowledgeDependentDisable) {
        throw new BadRequestException({
          code: 'MODULE_DEPENDENCY_WARNING',
          message: `Disabling "${moduleKey}" also requires disabling dependent modules: ${activeDependents.join(', ')}. Existing records and items remain preserved.`,
          dependentModules: activeDependents,
        });
      }

      const toDisable = [moduleKey, ...activeDependents];
      const now = new Date();
      for (const k of toDisable) {
        const existing = byKey.get(k);
        if (existing) {
          await tx.workspaceResourceModuleState.update({
            where: { id: existing.id },
            data: {
              status: 'DISABLED',
              disabledAt: now,
              disabledBy: actorId,
              version: { increment: 1 },
            },
          });
        } else {
          await tx.workspaceResourceModuleState.create({
            data: {
              workspaceId,
              moduleKey: k,
              status: 'DISABLED',
              disabledAt: now,
              disabledBy: actorId,
            },
          });
        }
      }

      await this.syncWorkspaceEnabledModulesTx(tx, workspaceId, ws.type, ws.enabledModules);
      return toDisable;
    });

    await this.authz.invalidateAndNotify(workspaceId);
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.module.deactivated',
      resourceType: 'workspace_resource_module',
      resourceId: moduleKey,
      newValues: { disabled: disabledKeys, dataPreserved: true },
    });

    return this.getModulesOverview(actorId, workspaceId);
  }

  async applyPreset(actorId: string, workspaceId: string, dto: ApplyResourcePresetDto) {
    await this.authz.assertAnyPermission(
      actorId,
      [PermissionKey.RESOURCES_SETTINGS_MANAGE, PermissionKey.SETTINGS_SECURITY],
      { workspaceId },
    );

    const preset = RESOURCE_PRESETS[dto.presetKey];
    if (!preset) throw new BadRequestException({ code: 'INVALID_PRESET', message: 'Unknown preset key.' });

    const existingRows = await this.prisma.workspaceResourceModuleState.findMany({ where: { workspaceId } });
    const ent = await this.entitlements.forWorkspace(workspaceId).catch(() => null);

    const planBlocked: string[] = [];
    const previewChanges = existingRows
      .filter((r) => r.status === 'ACTIVE')
      .map((r) => {
        const def = RESOURCE_MODULE_REGISTRY.find((m) => m.key === r.moduleKey);
        const modAllowed = new Set((def?.features || []).filter((f) => f.activatable).map((f) => f.key));
        const nextFeatures = preset.enabledFeatures.filter((f) => {
          if (!modAllowed.has(f)) return false;
          if (ent && !ent.modules.has(f)) {
            planBlocked.push(f);
            return false;
          }
          return true;
        });
        return {
          moduleKey: r.moduleKey,
          previousPreset: r.presetKey,
          nextPreset: preset.key,
          previousFeatures: parseJson<string[]>(r.enabledFeatures, []),
          nextFeatures,
          planBlockedFeatures: planBlocked,
        };
      });

    if (dto.dryRun) {
      return { dryRun: true, preset, impact: previewChanges, dataPreserved: true };
    }

    await this.prisma.$transaction(async (tx) => {
      for (const ch of previewChanges) {
        const row = existingRows.find((r) => r.moduleKey === ch.moduleKey)!;
        if (dto.expectedVersion !== undefined && row.version !== dto.expectedVersion) {
          throw new ConflictException({ code: 'MODULE_VERSION_CONFLICT', message: 'Settings changed concurrently.' });
        }
        const mergedSettings = {
          ...parseJson<Record<string, unknown>>(row.settingsJson, {}),
          ...preset.settings,
        };
        await tx.workspaceResourceModuleState.update({
          where: { id: row.id },
          data: {
            presetKey: preset.key,
            enabledFeatures: JSON.stringify(ch.nextFeatures),
            settingsJson: JSON.stringify(mergedSettings),
            version: { increment: 1 },
          },
        });
      }
    });

    await this.authz.invalidateAndNotify(workspaceId);
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.preset.applied',
      resourceType: 'workspace_resource_module',
      resourceId: workspaceId,
      newValues: { presetKey: preset.key, changes: previewChanges },
    });

    return this.getModulesOverview(actorId, workspaceId);
  }

  /**
   * Safe-deactivation rules for inventory stock features (Master Prompt 02, section 6.6).
   * Runs under the exclusive `resmod:<workspace>` policy lock, which stock postings hold in
   * shared mode, so no posting can create new blockers while the check runs.
   */
  async inventoryFeatureDisableBlockersTx(
    tx: Tx,
    workspaceId: string,
    removedFeatures: string[],
  ): Promise<Array<{ featureKey: string; code: string; count: number; message: string }>> {
    const out: Array<{ featureKey: string; code: string; count: number; message: string }> = [];
    if (removedFeatures.includes('inventory_reservations')) {
      const [r] = await tx.$queryRaw<Array<{ n: bigint }>>`
        SELECT COUNT(*)::bigint AS n FROM "inventory_reservations"
        WHERE "workspace_id" = ${workspaceId} AND "status" IN ('ACTIVE', 'PARTIALLY_FULFILLED')`;
      const n = Number(r?.n ?? 0);
      if (n > 0) {
        out.push({
          featureKey: 'inventory_reservations',
          code: 'OPEN_RESERVATIONS',
          count: n,
          message: `${n} open reservation(s) still hold stock. Release or fulfil them before turning reservations off.`,
        });
      }
    }
    if (removedFeatures.includes('inventory_transfers')) {
      const [r] = await tx.$queryRaw<Array<{ n: bigint }>>`
        SELECT COUNT(DISTINCT l."transfer_id")::bigint AS n FROM "inventory_transfer_lines" l
        WHERE l."workspace_id" = ${workspaceId}
          AND l."dispatched_quantity" - l."received_quantity" - l."returned_quantity" > 0`;
      const n = Number(r?.n ?? 0);
      if (n > 0) {
        out.push({
          featureKey: 'inventory_transfers',
          code: 'STOCK_IN_TRANSIT',
          count: n,
          message: `${n} transfer(s) still have stock in transit. Receive or return it before turning transfers off.`,
        });
      }
    }
    if (removedFeatures.includes('inventory_task_materials')) {
      const [r] = await tx.$queryRaw<Array<{ n: bigint }>>`
        SELECT COUNT(DISTINCT r."id")::bigint AS n FROM "material_requests" r
        LEFT JOIN "material_request_lines" l ON l."request_id" = r."id"
        WHERE r."workspace_id" = ${workspaceId}
          AND (r."status" = 'PENDING_APPROVAL'
               OR (r."status" = 'APPROVED' AND (l."issued_quantity" + l."cancelled_quantity" < COALESCE(l."approved_quantity", 0)
                   OR l."issued_quantity" - l."handover_rejected_quantity" - l."consumed_quantity" - l."wasted_quantity" - l."returned_quantity" > 0)))`;
      const n = Number(r?.n ?? 0);
      if (n > 0) {
        out.push({
          featureKey: 'inventory_task_materials',
          code: 'OPEN_MATERIAL_REQUESTS',
          count: n,
          message: `${n} material request(s) are pending, unfulfilled or still have materials in employee custody. Close or reconcile them first.`,
        });
      }
    }
    return out;
  }

  /** Read-only impact preview for turning an inventory feature off. */
  async previewInventoryFeatureDisable(actorId: string, workspaceId: string, featureKey: string) {
    await this.authz.assertAnyPermission(
      actorId,
      [PermissionKey.RESOURCES_SETTINGS_MANAGE, PermissionKey.SETTINGS_SECURITY],
      { workspaceId },
    );
    const def = RESOURCE_MODULE_REGISTRY.find((m) => m.key === 'inventory');
    const feature = def?.features.find((f) => f.key === featureKey);
    if (!feature) throw new NotFoundException({ code: 'UNKNOWN_FEATURE', message: `Unknown feature "${featureKey}".` });
    const blockers = await this.inventoryFeatureDisableBlockersTx(this.prisma as unknown as Tx, workspaceId, [featureKey]);
    const dependents = (def?.features || []).filter((f) => f.dependsOn.includes(featureKey)).map((f) => f.key);
    return { featureKey, safeToDisable: blockers.length === 0, blockers, dependentFeatures: dependents, dataPreserved: true };
  }

  async updateSettings(actorId: string, workspaceId: string, dto: UpdateResourceSettingsDto) {
    await this.authz.assertAnyPermission(
      actorId,
      [PermissionKey.RESOURCES_SETTINGS_MANAGE, PermissionKey.SETTINGS_SECURITY],
      { workspaceId },
    );

    const moduleKey = dto.moduleKey || 'records';
    const def = RESOURCE_MODULE_REGISTRY.find((m) => m.key === moduleKey && m.activatable);
    if (!def) throw new NotFoundException({ code: 'RESOURCE_MODULE_NOT_FOUND', message: 'Unknown module key.' });

    const ent = await this.entitlements.forWorkspace(workspaceId).catch(() => null);

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`resmod:${workspaceId}`}))`;
      let row = await tx.workspaceResourceModuleState.findUnique({
        where: { workspaceId_moduleKey: { workspaceId, moduleKey } },
      });
      if (dto.expectedVersion !== undefined && row && row.version !== dto.expectedVersion) {
        throw new ConflictException({ code: 'MODULE_VERSION_CONFLICT', message: 'Settings changed concurrently.' });
      }
      if (!row) {
        row = await tx.workspaceResourceModuleState.create({
          data: { workspaceId, moduleKey, status: 'DISABLED', enabledFeatures: '[]' },
        });
      }

      let nextFeatures = parseJson<string[]>(row.enabledFeatures, []);
      if (dto.enabledFeatures !== undefined) {
        const validMap = new Map(def.features.map((f) => [f.key, f]));
        const cleaned: string[] = [];
        for (const fk of dto.enabledFeatures) {
          const f = validMap.get(fk);
          if (!f) {
            throw new BadRequestException({ code: 'UNKNOWN_FEATURE', message: `Unknown feature "${fk}" for module "${moduleKey}".` });
          }
          if (!f.activatable) {
            throw new ConflictException({
              code: 'FEATURE_NOT_YET_AVAILABLE',
              message: `Feature "${f.name}" is planned for ${f.plannedPhase || 'a future release'} and cannot be enabled yet.`,
            });
          }
          if (ent && f.entitlementKey && !ent.modules.has(f.entitlementKey)) {
            throw new ForbiddenException({
              code: 'NOT_IN_PLAN',
              message: `Feature "${f.name}" is not included in your subscription plan.`,
              upgradeRequired: true,
            });
          }
          cleaned.push(fk);
        }
        nextFeatures = Array.from(new Set(cleaned));
        if (moduleKey === 'inventory') {
          const nextSet = new Set(nextFeatures);
          for (const fk of nextFeatures) {
            const missing = (validMap.get(fk)?.dependsOn || []).filter(
              (dep) => dep !== moduleKey && validMap.has(dep) && !nextSet.has(dep),
            );
            if (missing.length > 0) {
              throw new BadRequestException({
                code: 'FEATURE_DEPENDENCY_MISSING',
                message: `Feature "${validMap.get(fk)?.name}" needs ${missing.join(', ')} enabled too.`,
                featureKey: fk,
                missingDependencies: missing,
              });
            }
          }
          const removed = parseJson<string[]>(row.enabledFeatures, []).filter((k) => !nextSet.has(k));
          const blockers = await this.inventoryFeatureDisableBlockersTx(tx, workspaceId, removed);
          if (blockers.length > 0) {
            throw new ConflictException({
              code: 'FEATURE_DISABLE_UNSAFE',
              message: blockers.map((b) => b.message).join(' '),
              blockers,
            });
          }
        }
      }

      let nextTerm = parseJson<Record<string, { singular: string; plural: string }>>(row.terminologyOverrides, {});
      if (dto.terminologyOverrides !== undefined) {
        nextTerm = { ...nextTerm };
        for (const [k, v] of Object.entries(dto.terminologyOverrides)) {
          if (!v || typeof v.singular !== 'string' || typeof v.plural !== 'string') continue;
          const cleanKey = slugifyResourceKey(k);
          nextTerm[cleanKey] = {
            singular: v.singular.trim().slice(0, 60),
            plural: v.plural.trim().slice(0, 60),
          };
        }
      }

      let nextSettings = parseJson<Record<string, unknown>>(row.settingsJson, {});
      if (dto.settings !== undefined) {
        nextSettings = { ...nextSettings, ...dto.settings };
      }

      await tx.workspaceResourceModuleState.update({
        where: { id: row.id },
        data: {
          enabledFeatures: JSON.stringify(nextFeatures),
          terminologyOverrides: JSON.stringify(nextTerm),
          settingsJson: JSON.stringify(nextSettings),
          version: { increment: 1 },
        },
      });
    });

    await this.authz.invalidateAndNotify(workspaceId);
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.settings.updated',
      resourceType: 'workspace_resource_module',
      resourceId: moduleKey,
      newValues: dto as any,
    });

    return this.getModulesOverview(actorId, workspaceId);
  }

  // ---------------------------------------------------------------------------
  // 8-Step Resumable Workspace Onboarding Wizard
  // ---------------------------------------------------------------------------

  async getOnboardingState(actorId: string, workspaceId: string) {
    await this.authz.assertAnyPermission(
      actorId,
      [PermissionKey.RESOURCES_SETTINGS_READ, PermissionKey.RESOURCES_SETTINGS_MANAGE, PermissionKey.SETTINGS_READ],
      { workspaceId },
    );
    const overview = await this.getModulesOverview(actorId, workspaceId);
    return overview.onboarding;
  }

  async saveOnboardingStep(actorId: string, workspaceId: string, dto: SaveResourceOnboardingStepDto) {
    await this.authz.assertAnyPermission(
      actorId,
      [PermissionKey.RESOURCES_SETTINGS_MANAGE, PermissionKey.SETTINGS_SECURITY],
      { workspaceId },
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.workspaceResourceOnboarding.findUnique({ where: { workspaceId } });
      if (dto.expectedVersion !== undefined && existing && existing.version !== dto.expectedVersion) {
        throw new ConflictException({ code: 'ONBOARDING_VERSION_CONFLICT', message: 'Onboarding draft changed concurrently.' });
      }
      const prevCompleted = new Set(parseJson<number[]>(existing?.completedSteps, []));
      if (dto.markStepCompleted !== false) prevCompleted.add(dto.step);

      const prevDraft = parseJson<Record<string, unknown>>(existing?.draftPayload, {});
      const nextDraft = dto.draftPayload ? { ...prevDraft, ...dto.draftPayload } : prevDraft;
      const selectedModules = dto.selectedModules
        ? dto.selectedModules.filter((m) => m === 'records' || m === 'inventory')
        : parseJson<string[]>(existing?.selectedModules, []);

      if (existing) {
        return tx.workspaceResourceOnboarding.update({
          where: { workspaceId },
          data: {
            status: existing.status === 'COMPLETED' ? 'COMPLETED' : 'IN_PROGRESS',
            currentStep: Math.min(8, Math.max(1, dto.step)),
            completedSteps: JSON.stringify(Array.from(prevCompleted).sort((a, b) => a - b)),
            selectedModules: JSON.stringify(selectedModules),
            ...(dto.industryTemplate !== undefined ? { industryTemplate: dto.industryTemplate } : {}),
            ...(dto.presetKey !== undefined ? { presetKey: dto.presetKey } : {}),
            draftPayload: JSON.stringify(nextDraft),
            updatedBy: actorId,
            version: { increment: 1 },
          },
        });
      }

      return tx.workspaceResourceOnboarding.create({
        data: {
          workspaceId,
          status: 'IN_PROGRESS',
          currentStep: dto.step,
          completedSteps: JSON.stringify(Array.from(prevCompleted).sort((a, b) => a - b)),
          selectedModules: JSON.stringify(selectedModules),
          industryTemplate: dto.industryTemplate || 'GENERAL',
          presetKey: dto.presetKey || 'SIMPLE',
          draftPayload: JSON.stringify(nextDraft),
          updatedBy: actorId,
        },
      });
    });

    return {
      status: updated.status,
      currentStep: updated.currentStep,
      completedSteps: parseJson<number[]>(updated.completedSteps, []),
      selectedModules: parseJson<string[]>(updated.selectedModules, []),
      industryTemplate: updated.industryTemplate,
      presetKey: updated.presetKey,
      draftPayload: parseJson<Record<string, unknown>>(updated.draftPayload, {}),
      version: updated.version,
      completedAt: updated.completedAt,
    };
  }

  async completeOnboarding(actorId: string, workspaceId: string, dto: CompleteResourceOnboardingDto) {
    await this.authz.assertAnyPermission(
      actorId,
      [PermissionKey.RESOURCES_SETTINGS_MANAGE, PermissionKey.SETTINGS_SECURITY],
      { workspaceId },
    );

    const selected = Array.from(new Set((dto.selectedModules || []).map((m) => String(m).toLowerCase())));
    for (const m of selected) {
      if (m !== 'records' && m !== 'inventory') {
        throw new ConflictException({
          code: 'FEATURE_NOT_YET_AVAILABLE',
          message: `Module "${m}" cannot be activated during Prompt 01 onboarding.`,
        });
      }
    }
    if (selected.includes('inventory') && !selected.includes('records')) {
      selected.unshift('records');
    }

    const industry =
      dto.industryTemplate && INDUSTRY_STARTER_TEMPLATES[dto.industryTemplate as IndustryTemplateKey]
        ? INDUSTRY_STARTER_TEMPLATES[dto.industryTemplate as IndustryTemplateKey]
        : INDUSTRY_STARTER_TEMPLATES.GENERAL;
    const preset = dto.presetKey ? RESOURCE_PRESETS[dto.presetKey] : RESOURCE_PRESETS.SIMPLE;

    // Activate selected modules cleanly through authoritative activateModule paths
    for (const modKey of selected) {
      await this.activateModule(actorId, workspaceId, modKey, {
        presetKey: preset.key,
        industryTemplate: industry.key,
        includeDependencies: true,
        enabledFeatures: dto.enabledFeatures,
      });
    }

    // Apply custom terminology & starter structures idempotently
    await this.prisma.$transaction(async (tx) => {
      if (dto.terminologyOverrides && Object.keys(dto.terminologyOverrides).length > 0) {
        const mods = await tx.workspaceResourceModuleState.findMany({ where: { workspaceId } });
        for (const r of mods) {
          const merged = {
            ...parseJson<Record<string, { singular: string; plural: string }>>(r.terminologyOverrides, {}),
            ...dto.terminologyOverrides,
          };
          await tx.workspaceResourceModuleState.update({
            where: { id: r.id },
            data: { terminologyOverrides: JSON.stringify(merged), version: { increment: 1 } },
          });
        }
      }

      const opts = dto.setupOptions || {};
      if (selected.includes('records') && opts.createStarterRecordTypes !== false) {
        for (const rt of industry.starterRecordTypes) {
          const existing = await tx.resourceRecordType.findUnique({
            where: { workspaceId_key: { workspaceId, key: rt.key } },
          });
          if (!existing) {
            await tx.resourceRecordType.create({
              data: {
                workspaceId,
                key: rt.key,
                singularName: rt.singularName,
                pluralName: rt.pluralName,
                codePrefix: rt.codePrefix,
                icon: rt.icon,
                color: rt.color,
                enableHierarchy: Boolean(rt.enableHierarchy),
                isSystemTemplate: true,
                createdBy: actorId,
              },
            });
          }
        }
      }

      if (selected.includes('inventory')) {
        await this.ensureDefaultUomsTx(tx, workspaceId, actorId);
        if (opts.createStarterCategories !== false) {
          for (const cat of industry.starterCategories) {
            const existingCat = await tx.inventoryCategory.findFirst({
              where: { workspaceId, parentId: null, slug: cat.slug },
            });
            if (!existingCat) {
              await tx.inventoryCategory.create({
                data: {
                  workspaceId,
                  name: cat.name,
                  slug: cat.slug,
                  code: cat.code,
                  path: `/${cat.slug}`,
                  depth: 0,
                  createdBy: actorId,
                },
              });
            }
          }
        }
        if (opts.createPrimaryLocation !== false) {
          const anyLoc = await tx.resourceLocation.findFirst({ where: { workspaceId, status: { not: 'ARCHIVED' } } });
          if (!anyLoc) {
            const locName =
              typeof opts.primaryLocationName === 'string' && opts.primaryLocationName.trim()
                ? opts.primaryLocationName.trim().slice(0, 80)
                : industry.defaultLocationName;
            await tx.resourceLocation.create({
              data: {
                workspaceId,
                code: 'LOC-MAIN',
                name: locName,
                locationType: industry.defaultLocationType,
                path: '/loc-main',
                depth: 0,
                isStockHolding: true,
                isDefault: true,
                createdBy: actorId,
              },
            });
          }
        }
      }

      const existingOb = await tx.workspaceResourceOnboarding.findUnique({ where: { workspaceId } });
      const now = new Date();
      if (existingOb) {
        await tx.workspaceResourceOnboarding.update({
          where: { workspaceId },
          data: {
            status: 'COMPLETED',
            currentStep: 8,
            completedSteps: JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8]),
            selectedModules: JSON.stringify(selected),
            industryTemplate: industry.key,
            presetKey: preset.key,
            completedAt: existingOb.completedAt || now,
            completedBy: existingOb.completedBy || actorId,
            updatedBy: actorId,
            version: { increment: 1 },
          },
        });
      } else {
        await tx.workspaceResourceOnboarding.create({
          data: {
            workspaceId,
            status: 'COMPLETED',
            currentStep: 8,
            completedSteps: JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8]),
            selectedModules: JSON.stringify(selected),
            industryTemplate: industry.key,
            presetKey: preset.key,
            completedAt: now,
            completedBy: actorId,
            updatedBy: actorId,
          },
        });
      }
    });

    await this.authz.invalidateAndNotify(workspaceId);
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.onboarding.completed',
      resourceType: 'workspace_resource_onboarding',
      resourceId: workspaceId,
      newValues: { selectedModules: selected, presetKey: preset.key, industry: industry.key },
    });

    return this.getModulesOverview(actorId, workspaceId);
  }

  private async syncWorkspaceEnabledModulesTx(
    tx: Tx,
    workspaceId: string,
    wsType: string | null | undefined,
    rawEnabledModules: string | null | undefined,
  ): Promise<void> {
    const resourceRows = await tx.workspaceResourceModuleState.findMany({ where: { workspaceId } });
    const baseModules = parseJson<string[] | null>(rawEnabledModules, null) ||
      ((wsType || '').toUpperCase() === 'PERSONAL'
        ? resolveDefaultWorkspaceModules('PERSONAL')
        : [...DEFAULT_ACTIVE_WORKSPACE_MODULES]);

    const nextSet = new Set(baseModules.map((m) => m.toLowerCase()).filter((m) => m !== 'records' && m !== 'inventory'));
    for (const r of resourceRows) {
      if (r.status === 'ACTIVE' && (r.moduleKey === 'records' || r.moduleKey === 'inventory')) {
        nextSet.add(r.moduleKey);
      }
    }
    // Preserve canonical ordering from ALL_WORKSPACE_MODULES
    const ordered = ALL_WORKSPACE_MODULES.filter((m) => nextSet.has(m));
    const json = JSON.stringify(ordered);

    await tx.workspace.update({
      where: { id: workspaceId },
      data: { enabledModules: json },
    });
    const settingsExists = await tx.workspaceSettings.findUnique({ where: { workspaceId }, select: { workspaceId: true } });
    if (settingsExists) {
      await tx.workspaceSettings.update({
        where: { workspaceId },
        data: { enabledModules: json },
      });
    }
  }

  async ensureDefaultUomsTx(tx: Tx, workspaceId: string, actorId: string): Promise<void> {
    const existingCount = await tx.unitOfMeasure.count({ where: { workspaceId } });
    if (existingCount > 0) return;
    const defaults = [
      { code: 'PCS', name: 'Pieces', symbol: 'pcs', dimension: 'COUNT', isBaseUnit: true, decimalPrecision: 0 },
      { code: 'KG', name: 'Kilograms', symbol: 'kg', dimension: 'WEIGHT', isBaseUnit: true, decimalPrecision: 3 },
      { code: 'G', name: 'Grams', symbol: 'g', dimension: 'WEIGHT', isBaseUnit: false, decimalPrecision: 2 },
      { code: 'L', name: 'Liters', symbol: 'L', dimension: 'VOLUME', isBaseUnit: true, decimalPrecision: 3 },
      { code: 'ML', name: 'Milliliters', symbol: 'mL', dimension: 'VOLUME', isBaseUnit: false, decimalPrecision: 2 },
      { code: 'M', name: 'Meters', symbol: 'm', dimension: 'LENGTH', isBaseUnit: true, decimalPrecision: 3 },
      { code: 'CM', name: 'Centimeters', symbol: 'cm', dimension: 'LENGTH', isBaseUnit: false, decimalPrecision: 2 },
      { code: 'BOX', name: 'Box', symbol: 'box', dimension: 'PACKAGING', isBaseUnit: false, decimalPrecision: 0 },
      { code: 'PACK', name: 'Pack', symbol: 'pack', dimension: 'PACKAGING', isBaseUnit: false, decimalPrecision: 0 },
      { code: 'HR', name: 'Hour', symbol: 'hr', dimension: 'TIME', isBaseUnit: true, decimalPrecision: 2 },
    ];
    for (const u of defaults) {
      await tx.unitOfMeasure.create({
        data: { workspaceId, ...u, isSystemPreset: true, createdBy: actorId },
      });
    }
    // Seed exact standard metric conversions (1 KG = 1000 G, 1 L = 1000 ML, 1 M = 100 CM)
    const uoms = await tx.unitOfMeasure.findMany({ where: { workspaceId } });
    const byCode = new Map(uoms.map((u) => [u.code, u.id]));
    const metricPairs: Array<[string, string, string]> = [
      ['KG', 'G', '1000'],
      ['L', 'ML', '1000'],
      ['M', 'CM', '100'],
    ];
    for (const [fromCode, toCode, factor] of metricPairs) {
      const fromUomId = byCode.get(fromCode);
      const toUomId = byCode.get(toCode);
      if (fromUomId && toUomId) {
        await tx.unitConversion.create({
          data: { workspaceId, fromUomId, toUomId, factor: new Prisma.Decimal(factor), createdBy: actorId },
        });
      }
    }
  }
}
