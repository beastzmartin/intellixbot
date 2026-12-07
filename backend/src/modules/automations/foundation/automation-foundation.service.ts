import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import {
  AUTOMATION_REGISTRY_CONTRACT_VERSION,
  AutomationCapabilityRegistry,
  capabilityId,
  FieldEntity,
  SerializableCapability,
  serializeCapability,
  UnavailableReason,
} from './capability-registry';
import {
  AvailabilityLookup,
  TargetEngine,
  validateAgainstRegistry,
  ValidationMode,
} from './definition-validator';
import { fromLegacyConfig, readLegacyColumns, toLegacyConfig } from './legacy-adapter';
import {
  AUTOMATION_SCHEMA_VERSION,
  DefinitionIssue,
  definitionHash,
  JsonObject,
  parseDefinition,
  WorkflowDefinition,
} from './workflow-definition';

export interface CapabilityAvailability {
  state: 'AVAILABLE' | 'UNAVAILABLE';
  reasons: UnavailableReason[];
}

export type CapabilityView = SerializableCapability & {
  id: string;
  availability: CapabilityAvailability;
};

export interface CapabilityContract {
  contractVersion: typeof AUTOMATION_REGISTRY_CONTRACT_VERSION;
  schemaVersion: typeof AUTOMATION_SCHEMA_VERSION;
  registryRevision: string;
  workspaceId: string;
  capabilities: CapabilityView[];
}

export interface DefinitionValidationResponse {
  valid: boolean;
  mode: ValidationMode;
  engine: TargetEngine;
  schemaVersion: number | null;
  definitionHash: string | null;
  registryRevision: string;
  issues: DefinitionIssue[];
}

export interface BackfillReport {
  scanned: number;
  converted: number;
  alreadyStored: number;
  unreadable: Array<{ versionId: string; ruleId: string; error: string }>;
  withIssues: Array<{ versionId: string; ruleId: string; codes: string[] }>;
  dryRun: boolean;
}

/**
 * 400 for a definition that cannot be saved. Issues travel as `fieldIssues` (the error filter's allow-listed key):
 * `field` is the definition path, `code` the stable issue code.
 */
export function definitionInvalid(issues: DefinitionIssue[]): BadRequestException {
  return new BadRequestException({
    code: 'AUTOMATION_DEFINITION_INVALID',
    message: issues[0]?.message || 'The automation is not valid.',
    fieldIssues: issues.map((i) => ({ field: i.path, message: i.message, code: i.code })),
  });
}

type Db = Pick<
  PrismaService,
  'taskStatus' | 'department' | 'project' | 'workspaceMembership' | 'taskList' | 'reportDefinition'
>;

/**
 * Read side of the Automation Studio foundation: capability contract for builders, definition validation, the
 * definition of an existing rule, and the explicit backfill of pre-Studio versions. Nothing here charges, reserves
 * or reads a wallet.
 */
@Injectable()
export class AutomationFoundationService {
  private readonly logger = new Logger(AutomationFoundationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly registry: AutomationCapabilityRegistry,
    @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService,
  ) {}

  /** Capabilities this person may configure in this workspace, each with whether it can run now and why not. */
  async describeCapabilities(userId: string, workspaceId: string): Promise<CapabilityContract> {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, { workspaceId });
    const views = await this.capabilityViews(userId, workspaceId);
    return {
      contractVersion: AUTOMATION_REGISTRY_CONTRACT_VERSION,
      schemaVersion: AUTOMATION_SCHEMA_VERSION,
      registryRevision: this.registry.revision(),
      workspaceId,
      capabilities: views,
    };
  }

  /**
   * Filters the registry for a principal. Capabilities whose permissions the principal lacks are left out
   * entirely; plan, integration, billing and implementation gaps keep the entry with UNAVAILABLE and reasons.
   */
  async capabilityViews(userId: string, workspaceId: string): Promise<CapabilityView[]> {
    const ent = (await this.entitlements?.forWorkspace(workspaceId)) ?? null;
    const permissionCache = new Map<string, boolean>();
    const can = async (perm: string) => {
      if (!permissionCache.has(perm))
        permissionCache.set(perm, await this.authz.can(userId, perm, { workspaceId }));
      return permissionCache.get(perm) as boolean;
    };
    const integrationCache = new Map<string, boolean | null>();

    const out: CapabilityView[] = [];
    for (const d of this.registry.list()) {
      let permitted = true;
      for (const p of d.requires.permissions) {
        if (!(await can(p))) {
          permitted = false;
          break;
        }
      }
      if (!permitted) continue;

      const reasons = new Set<UnavailableReason>(this.registry.staticUnavailability(d));
      if (ent) {
        if (ent.access !== 'FULL') reasons.add('WORKSPACE_READ_ONLY');
        if (
          d.requires.module &&
          !ent.modules.has(d.requires.module) &&
          !ent.modules.has(d.requires.module.toLowerCase())
        )
          reasons.add('MODULE_NOT_ENTITLED');
        for (const f of d.requires.features || [])
          if (!ent.modules.has(f) && !ent.modules.has(f.toLowerCase()))
            reasons.add('FEATURE_NOT_ENTITLED');
      }
      if (d.requires.integration && !reasons.has('INTEGRATION_RESOLVER_MISSING')) {
        const key = d.requires.integration;
        if (!integrationCache.has(key))
          integrationCache.set(key, await this.registry.integrationConnected(key, workspaceId));
        if (integrationCache.get(key) === false) reasons.add('INTEGRATION_NOT_CONNECTED');
      }
      out.push({
        ...serializeCapability(d),
        id: capabilityId(d.key, d.version),
        availability: { state: reasons.size ? 'UNAVAILABLE' : 'AVAILABLE', reasons: [...reasons] },
      });
    }
    return out;
  }

  async availabilityLookup(userId: string, workspaceId: string): Promise<AvailabilityLookup> {
    const views = new Map(
      (await this.capabilityViews(userId, workspaceId)).map((v) => [v.id, v.availability]),
    );
    return { get: (id) => views.get(id) };
  }

  async validateForWorkspace(
    userId: string,
    workspaceId: string,
    raw: unknown,
    mode: ValidationMode,
    engine: TargetEngine,
  ): Promise<DefinitionValidationResponse> {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_MANAGE, { workspaceId });
    const parsed = parseDefinition(raw);
    const base = { mode, engine, registryRevision: this.registry.revision() };
    if (!parsed.definition) {
      return {
        ...base,
        valid: false,
        schemaVersion: null,
        definitionHash: null,
        issues: parsed.issues,
      };
    }
    const def = parsed.definition;
    const availability = await this.availabilityLookup(userId, workspaceId);
    const result = validateAgainstRegistry(def, this.registry, { mode, engine, availability });
    const refIssues = await this.checkWorkspaceReferences(this.prisma, workspaceId, def);
    const issues = [...parsed.issues, ...result.issues, ...refIssues];
    return {
      ...base,
      valid: !issues.some((i) => i.severity === 'ERROR'),
      schemaVersion: def.schemaVersion,
      definitionHash: definitionHash(def),
      issues,
    };
  }

  /**
   * Ids in scope and node settings must belong to this workspace. A foreign or deleted id is an error: it would
   * otherwise only fail (or worse, act in another tenant) at execution time.
   */
  async checkWorkspaceReferences(
    db: Db,
    workspaceId: string,
    def: WorkflowDefinition,
  ): Promise<DefinitionIssue[]> {
    const wanted: Record<FieldEntity, Map<string, string[]>> = {
      user: new Map(),
      department: new Map(),
      project: new Map(),
      task_status: new Map(),
      notification_event: new Map(),
      task_list: new Map(),
      report: new Map(),
    };
    const add = (entity: FieldEntity, id: string, path: string) => {
      const list = wanted[entity].get(id) || [];
      list.push(path);
      wanted[entity].set(id, list);
    };
    if (def.scope.type === 'PROJECT' && def.scope.id) add('project', def.scope.id, 'scope.id');
    if (def.scope.type === 'DEPARTMENT' && def.scope.id)
      add('department', def.scope.id, 'scope.id');
    def.nodes.forEach((n, i) => {
      const d = this.registry.get(n.capability.key, n.capability.version);
      for (const f of d?.inputs || []) {
        if (!f.entity || f.entity === 'notification_event') continue;
        const v = n.config[f.name];
        const ids =
          typeof v === 'string'
            ? [v]
            : Array.isArray(v)
              ? v.filter((x): x is string => typeof x === 'string')
              : [];
        ids
          .filter((id) => !id.includes('{{'))
          .forEach((id) => add(f.entity as FieldEntity, id, `nodes[${i}].config.${f.name}`));
      }
    });

    const found = new Set<string>();
    const ids = (e: FieldEntity) => [...wanted[e].keys()];
    if (ids('task_status').length) {
      (
        await db.taskStatus.findMany({
          where: { workspaceId, id: { in: ids('task_status') } },
          select: { id: true },
        })
      ).forEach((r) => found.add(`task_status:${r.id}`));
    }
    if (ids('department').length) {
      (
        await db.department.findMany({
          where: { workspaceId, id: { in: ids('department') }, deletedAt: null },
          select: { id: true },
        })
      ).forEach((r) => found.add(`department:${r.id}`));
    }
    if (ids('project').length) {
      (
        await db.project.findMany({
          where: { workspaceId, id: { in: ids('project') }, deletedAt: null },
          select: { id: true },
        })
      ).forEach((r) => found.add(`project:${r.id}`));
    }
    if (ids('task_list').length) {
      (
        await db.taskList.findMany({
          where: { workspaceId, id: { in: ids('task_list') }, deletedAt: null },
          select: { id: true },
        })
      ).forEach((r) => found.add(`task_list:${r.id}`));
    }
    if (ids('report').length) {
      (
        await db.reportDefinition.findMany({
          where: { workspaceId, id: { in: ids('report') } },
          select: { id: true },
        })
      ).forEach((r) => found.add(`report:${r.id}`));
    }
    if (ids('user').length) {
      (
        await db.workspaceMembership.findMany({
          where: { workspaceId, userId: { in: ids('user') }, status: 'ACTIVE' },
          select: { userId: true },
        })
      ).forEach((r) => found.add(`user:${r.userId}`));
    }

    const issues: DefinitionIssue[] = [];
    for (const entity of Object.keys(wanted) as FieldEntity[]) {
      for (const [id, paths] of wanted[entity]) {
        if (found.has(`${entity}:${id}`)) continue;
        for (const path of paths) {
          issues.push({
            severity: 'ERROR',
            code: 'REFERENCE_NOT_IN_WORKSPACE',
            path,
            message: `This ${entity.replace('_', ' ')} does not exist in the workspace or is no longer active.`,
          });
        }
      }
    }
    return issues;
  }

  /** The definition of a rule's current version: stored when backfilled or written by Studio, else converted. */
  async getRuleDefinition(userId: string, ruleId: string) {
    const rule = await this.prisma.automationRule.findUnique({
      where: { id: ruleId },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!rule || rule.status === 'ARCHIVED') {
      throw new NotFoundException({
        code: 'AUTOMATION_NOT_FOUND',
        message: 'Automation rule not found.',
      });
    }
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, {
      workspaceId: rule.workspaceId,
    });
    const v = rule.versions[0];
    let published: {
      versionId: string;
      version: number;
      schemaVersion: number;
      definitionHash: string;
      source: 'STORED' | 'CONVERTED_FROM_LEGACY';
      definition: WorkflowDefinition;
    } | null = null;
    let conversionError: string | null = null;
    if (v?.definition) {
      const parsed = parseDefinition(v.definition);
      if (parsed.definition) {
        published = {
          versionId: v.id,
          version: v.version,
          schemaVersion: parsed.definition.schemaVersion,
          definitionHash: v.definitionHash || definitionHash(parsed.definition),
          source: 'STORED',
          definition: parsed.definition,
        };
      } else {
        conversionError = parsed.issues[0]?.code || 'STORED_DEFINITION_UNREADABLE';
      }
    } else if (v) {
      const legacy = readLegacyColumns(v);
      if (legacy.config) {
        const def = fromLegacyConfig(legacy.config, rule, this.registry);
        published = {
          versionId: v.id,
          version: v.version,
          schemaVersion: def.schemaVersion,
          definitionHash: definitionHash(def),
          source: 'CONVERTED_FROM_LEGACY',
          definition: def,
        };
      } else {
        conversionError = legacy.error;
      }
    }
    const draft = rule.draftDefinition ? parseDefinition(rule.draftDefinition) : null;
    return {
      ruleId: rule.id,
      name: rule.name,
      description: rule.description,
      activeVersion: rule.activeVersion,
      workspaceId: rule.workspaceId,
      engine: rule.engine,
      status: rule.status,
      published,
      conversionError,
      legacyCompatible: published
        ? toLegacyConfig(published.definition, this.registry) !== null
        : false,
      draft: draft
        ? {
            revision: rule.draftRevision,
            updatedAt: rule.draftUpdatedAt,
            definition: draft.definition,
            issues: draft.issues,
          }
        : null,
      registryRevision: this.registry.revision(),
    };
  }

  /**
   * Writes `definition` for pre-Studio versions that have none. Only those three columns change; legacy columns,
   * statuses and rule engines stay as they are. Safe to re-run.
   */
  async backfillDefinitions(
    opts: { workspaceId?: string; dryRun?: boolean; batchSize?: number } = {},
  ): Promise<BackfillReport> {
    const report: BackfillReport = {
      scanned: 0,
      converted: 0,
      alreadyStored: 0,
      unreadable: [],
      withIssues: [],
      dryRun: Boolean(opts.dryRun),
    };
    const take = Math.min(Math.max(opts.batchSize || 200, 1), 1000);
    let cursor: string | undefined;
    for (;;) {
      const versions = await this.prisma.automationRuleVersion.findMany({
        where: opts.workspaceId ? { rule: { workspaceId: opts.workspaceId } } : {},
        include: {
          rule: {
            select: {
              id: true,
              scopeType: true,
              scopeId: true,
              executionPolicy: true,
              engine: true,
            },
          },
        },
        orderBy: { id: 'asc' },
        take,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (!versions.length) break;
      cursor = versions[versions.length - 1].id;
      for (const v of versions) {
        report.scanned++;
        if (v.definition !== null) {
          report.alreadyStored++;
          continue;
        }
        const legacy = readLegacyColumns(v);
        if (!legacy.config) {
          report.unreadable.push({
            versionId: v.id,
            ruleId: v.ruleId,
            error: legacy.error || 'UNREADABLE',
          });
          continue;
        }
        const def = fromLegacyConfig(legacy.config, v.rule, this.registry);
        const check = validateAgainstRegistry(def, this.registry, {
          mode: 'CONFIGURE',
          engine: 'LEGACY',
        });
        const errors = check.issues.filter((i) => i.severity === 'ERROR').map((i) => i.code);
        if (errors.length)
          report.withIssues.push({
            versionId: v.id,
            ruleId: v.ruleId,
            codes: [...new Set(errors)],
          });
        if (!opts.dryRun) {
          // Conditional on definition IS NULL so a concurrent Studio write is never overwritten
          await this.prisma.automationRuleVersion.updateMany({
            where: { id: v.id, definition: { equals: Prisma.DbNull } },
            data: {
              definition: def as unknown as Prisma.InputJsonValue,
              schemaVersion: def.schemaVersion,
              definitionHash: definitionHash(def),
            },
          });
        }
        report.converted++;
      }
      if (versions.length < take) break;
    }
    if (report.unreadable.length || report.withIssues.length) {
      this.logger.warn(
        `Automation backfill: ${report.unreadable.length} unreadable, ${report.withIssues.length} with validation issues`,
      );
    }
    return report;
  }

  /**
   * Plan limit on active automations (`automations_max`), checked whenever a rule becomes ACTIVE. Entitlements are
   * re-read, so a plan change takes effect on the next activation.
   */
  async assertActiveLimit(workspaceId: string, ruleId: string): Promise<void> {
    this.entitlements?.invalidate(workspaceId);
    const e = await this.entitlements?.forWorkspace(workspaceId);
    const limit = e?.limits['automations_max'];
    if (limit === null || limit === undefined) return;
    const active = await this.prisma.automationRule.count({
      where: { workspaceId, status: 'ACTIVE', NOT: { id: ruleId } },
    });
    if (active + 1 > limit) {
      throw new ForbiddenException({
        code: 'AUTOMATION_ACTIVE_LIMIT_REACHED',
        message: `Your plan allows ${limit} active automations. Pause one or upgrade to activate this one.`,
        limit,
        used: active,
        metric: 'automations_max',
      });
    }
  }

  /**
   * A Studio rule may become ACTIVE only if its current version still passes publish validation for this person now
   * (permissions, plan, integrations, capability state) and the active-rule limit allows it.
   */
  async assertActivatable(userId: string, ruleId: string): Promise<void> {
    const rule = await this.prisma.automationRule.findUnique({ where: { id: ruleId } });
    if (!rule || rule.engine !== 'STUDIO_V1') return;
    if (rule.activeVersion < 1) {
      throw new ConflictException({
        code: 'AUTOMATION_NOT_PUBLISHED',
        message: 'Publish this automation before activating it.',
      });
    }
    const v = await this.prisma.automationRuleVersion.findFirst({
      where: { ruleId, version: rule.activeVersion },
    });
    this.entitlements?.invalidate(rule.workspaceId);
    const check = await this.validateForWorkspace(
      userId,
      rule.workspaceId,
      v?.definition,
      'PUBLISH',
      'STUDIO_V1',
    );
    if (!check.valid) throw definitionInvalid(check.issues.filter((i) => i.severity === 'ERROR'));
    if (rule.status !== 'ACTIVE') await this.assertActiveLimit(rule.workspaceId, ruleId);
  }

  /** Throws 400 with the issues when a classic rule's trigger/conditions/actions are not valid. */
  assertLegacyConfigValid(
    config: { trigger: unknown; conditions: unknown; actions: unknown },
    ctx: { scopeType?: string | null; scopeId?: string | null; executionPolicy?: string | null },
  ): WorkflowDefinition {
    const trigger = (
      config.trigger && typeof config.trigger === 'object' ? config.trigger : {}
    ) as JsonObject;
    const actions = Array.isArray(config.actions) ? (config.actions as JsonObject[]) : [];
    const def = fromLegacyConfig(
      {
        trigger: {
          triggerType: String(trigger.triggerType ?? ''),
          ...(trigger.options !== undefined ? { options: trigger.options } : {}),
        },
        conditions: (config.conditions ?? null) as JsonObject | null,
        actions: actions.map((a) => ({
          actionType: String(a?.actionType ?? ''),
          config: a?.config ?? {},
        })),
      },
      ctx,
      this.registry,
    );
    const parsed = parseDefinition(def);
    const result = parsed.definition
      ? validateAgainstRegistry(parsed.definition, this.registry, {
          mode: 'CONFIGURE',
          engine: 'LEGACY',
        })
      : { valid: false, issues: parsed.issues };
    const errors = [...parsed.issues, ...result.issues].filter((i) => i.severity === 'ERROR');
    if (errors.length) throw definitionInvalid(errors);
    return def;
  }
}
