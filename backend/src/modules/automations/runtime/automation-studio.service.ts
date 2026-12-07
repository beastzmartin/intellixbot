import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { CentralWalletService } from '../../saas/core/central-wallet.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import {
  AutomationFoundationService,
  definitionInvalid,
} from '../foundation/automation-foundation.service';
import { AutomationCapabilityRegistry } from '../foundation/capability-registry';
import { validateAgainstRegistry } from '../foundation/definition-validator';
import {
  fromLegacyConfig,
  legacyColumnsForStudioVersion,
  readLegacyColumns,
} from '../foundation/legacy-adapter';
import {
  DefinitionIssue,
  definitionHash,
  executionKey,
  JsonObject,
  JsonValue,
  parseDefinition,
  WorkflowDefinition,
} from '../foundation/workflow-definition';
import { diffDefinitions } from '../foundation/definition-diff';
import { AutomationCatalogService } from './automation-catalog.service';
import { AutomationGovernanceService } from '../governance/automation-governance.service';
import { AutomationRuntimeService } from './automation-runtime.service';
import {
  FLOW_SUBWORKFLOW,
  MANUAL_TRIGGER,
  SCHEDULE_TRIGGER,
  WEBHOOK_TRIGGER,
} from './runtime-capabilities';
import { AUTOMATION_CLOCK, Clock, RUNTIME_LIMITS } from './runtime.types';
import { nextFireAt, ScheduleSpec } from './schedule';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const isObj = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const err = (code: string, path: string, message: string): DefinitionIssue => ({
  severity: 'ERROR',
  code,
  path,
  message,
});
export const WEBHOOK_TOLERANCE_SECONDS = 300;
export const WEBHOOK_MAX_BYTES = 64 * 1024;

/** Authoring and starting Studio automations: drafts, publishing, cutover, webhooks and manual runs. */
@Injectable()
export class AutomationStudioService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly registry: AutomationCapabilityRegistry,
    private readonly foundation: AutomationFoundationService,
    private readonly runtime: AutomationRuntimeService,
    private readonly secrets: SecretBoxService,
    private readonly entitlements: EntitlementsService,
    @Inject(AUTOMATION_CLOCK) private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly wallet: CentralWalletService,
    private readonly catalog: AutomationCatalogService,
    @Optional() private readonly governance?: AutomationGovernanceService,
  ) {}

  private async ruleFor(
    userId: string,
    ruleId: string,
    permission = PermissionKey.AUTOMATION_MANAGE,
  ) {
    const rule = await this.prisma.automationRule.findUnique({ where: { id: ruleId } });
    if (!rule || rule.status === 'ARCHIVED')
      throw new NotFoundException({
        code: 'AUTOMATION_NOT_FOUND',
        message: 'Automation rule not found.',
      });
    await this.authz.assertPermission(userId, permission, { workspaceId: rule.workspaceId });
    return rule;
  }

  async createStudioRule(
    userId: string,
    workspaceId: string,
    dto: { name: string; description?: string; definition?: Record<string, unknown> },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_MANAGE, { workspaceId });
    await this.governance?.assertCanBuild(userId, workspaceId);
    await this.entitlements.assertCapacity(workspaceId, 'automations_max');
    let draft: WorkflowDefinition | null = null;
    if (dto.definition) {
      const v = await this.foundation.validateForWorkspace(
        userId,
        workspaceId,
        dto.definition,
        'CONFIGURE',
        'STUDIO_V1',
      );
      if (!v.valid) throw definitionInvalid(v.issues.filter((i) => i.severity === 'ERROR'));
      draft = parseDefinition(dto.definition).definition;
    }
    const rule = await this.prisma.automationRule.create({
      data: {
        workspaceId,
        name: dto.name.trim(),
        description: dto.description || null,
        status: 'DRAFT',
        engine: 'STUDIO_V1',
        activeVersion: 0,
        createdById: userId,
        scopeType: draft?.scope.type || 'WORKSPACE',
        scopeId: draft?.scope.id || null,
        draftDefinition: draft ? json(draft) : undefined,
        draftRevision: draft ? 1 : 0,
        draftUpdatedAt: draft ? this.clock.now() : null,
        draftUpdatedById: draft ? userId : null,
      },
    });
    return this.foundation.getRuleDefinition(userId, rule.id);
  }

  /** Saves a draft only if `expectedRevision` is the stored one, so two editors cannot overwrite each other. */
  async saveDraft(
    userId: string,
    ruleId: string,
    dto: {
      definition: Record<string, unknown>;
      expectedRevision: number;
      name?: string;
      description?: string;
    },
  ) {
    const rule = await this.ruleFor(userId, ruleId);
    if (rule.engine !== 'STUDIO_V1')
      throw new ConflictException({
        code: 'AUTOMATION_ENGINE_MISMATCH',
        message: 'Move this automation to Studio first.',
      });
    const v = await this.foundation.validateForWorkspace(
      userId,
      rule.workspaceId,
      dto.definition,
      'CONFIGURE',
      'STUDIO_V1',
    );
    const parsed = parseDefinition(dto.definition);
    if (!parsed.definition) throw definitionInvalid(v.issues.filter((i) => i.severity === 'ERROR'));
    const r = await this.prisma.automationRule.updateMany({
      where: { id: ruleId, draftRevision: dto.expectedRevision },
      data: {
        draftDefinition: json(parsed.definition),
        draftRevision: { increment: 1 },
        draftUpdatedAt: this.clock.now(),
        draftUpdatedById: userId,
        ...(dto.name?.trim() ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description || null } : {}),
      },
    });
    if (!r.count)
      throw new ConflictException({
        code: 'AUTOMATION_DRAFT_CONFLICT',
        message: 'Someone else saved this draft. Reload it first.',
      });
    return { ...(await this.foundation.getRuleDefinition(userId, ruleId)), issues: v.issues };
  }

  /** Checks the runtime cannot enforce later: fan-out, pinned sub-workflows. */
  private async runtimeIssues(
    workspaceId: string,
    ruleId: string,
    def: WorkflowDefinition,
  ): Promise<DefinitionIssue[]> {
    const out: DefinitionIssue[] = [];
    def.nodes.forEach((n, i) => {
      const fan = def.edges.filter((e) => e.from === n.id).length;
      if (fan > RUNTIME_LIMITS.maxFanOut)
        out.push(
          err(
            'FAN_OUT_TOO_WIDE',
            `nodes[${i}]`,
            `At most ${RUNTIME_LIMITS.maxFanOut} paths leave one step.`,
          ),
        );
    });
    const trigger = def.nodes.find((n) => n.kind === 'TRIGGER');
    const parentHasTask =
      Boolean(trigger?.capability.key.startsWith('tasks.trigger.')) ||
      (trigger?.capability.key === MANUAL_TRIGGER && trigger.config.resourceType === 'TASK');
    for (const [i, n] of def.nodes.entries()) {
      if (n.capability.key !== FLOW_SUBWORKFLOW) continue;
      const path = `nodes[${i}].config`;
      if (n.config.ruleId === ruleId) {
        out.push(err('SUBWORKFLOW_SELF', `${path}.ruleId`, 'An automation cannot run itself.'));
        continue;
      }
      const child = await this.pinnedChild(workspaceId, n.config);
      if (!child) {
        out.push(
          err(
            'SUBWORKFLOW_VERSION_MISSING',
            path,
            'Choose a published version of a Studio automation in this workspace.',
          ),
        );
        continue;
      }
      const childTrigger = child.def.nodes.find((x) => x.kind === 'TRIGGER');
      if (childTrigger?.capability.key !== MANUAL_TRIGGER) {
        out.push(
          err('SUBWORKFLOW_TRIGGER', path, 'Only automations that run on demand can be called.'),
        );
        continue;
      }
      // Inputs: the child receives the parent's task (if any). A child that needs a task cannot run without one.
      if (childTrigger.config.resourceType === 'TASK' && !parentHasTask) {
        out.push(
          err(
            'SUBWORKFLOW_INPUT_MISMATCH',
            path,
            'This automation runs for a task, but this workflow has no task to pass to it.',
          ),
        );
      }
      // Pinned versions never change, so the whole call chain can be checked now: no rule twice, depth bounded
      const problem = await this.walkSubworkflows(
        workspaceId,
        child.def,
        [ruleId, child.ruleId],
        1,
      );
      if (problem) out.push(err(problem.code, path, problem.message));
    }
    return out;
  }

  private async pinnedChild(workspaceId: string, config: JsonObject) {
    const v = await this.prisma.automationRuleVersion.findFirst({
      where: {
        ruleId: String(config.ruleId),
        version: Number(config.version),
        rule: { workspaceId, engine: 'STUDIO_V1' },
      },
    });
    const def = v?.definition ? parseDefinition(v.definition).definition : null;
    return v && def ? { ruleId: v.ruleId, version: v.version, def } : null;
  }

  /** Follows pinned sub-workflow calls. Depth counts calls below the rule being published. */
  private async walkSubworkflows(
    workspaceId: string,
    def: WorkflowDefinition,
    chain: string[],
    depth: number,
  ): Promise<{ code: string; message: string } | null> {
    if (depth > RUNTIME_LIMITS.maxSubworkflowDepth)
      return {
        code: 'SUBWORKFLOW_TOO_DEEP',
        message: `Automations may call each other at most ${RUNTIME_LIMITS.maxSubworkflowDepth} levels deep.`,
      };
    for (const n of def.nodes) {
      if (n.capability.key !== FLOW_SUBWORKFLOW) continue;
      const child = await this.pinnedChild(workspaceId, n.config);
      if (!child) continue; // reported when that rule itself was published; the runtime fails the step visibly
      if (chain.includes(child.ruleId))
        return {
          code: 'SUBWORKFLOW_RECURSION',
          message: 'The automations it calls end up calling an automation already in the chain.',
        };
      if (depth + 1 > RUNTIME_LIMITS.maxSubworkflowDepth)
        return {
          code: 'SUBWORKFLOW_TOO_DEEP',
          message: `Automations may call each other at most ${RUNTIME_LIMITS.maxSubworkflowDepth} levels deep.`,
        };
      const deeper = await this.walkSubworkflows(
        workspaceId,
        child.def,
        [...chain, child.ruleId],
        depth + 1,
      );
      if (deeper) return deeper;
    }
    return null;
  }

  /**
   * Every check a definition must pass to go live now, shared by publish, rollback and the publish check: schema,
   * registry and capability state for this person (fresh entitlements), workspace references, fan-out, pinned
   * sub-workflow chain, schedule and the spending policy against the worst-case run cost.
   */
  async publishChecks(userId: string, workspaceId: string, ruleId: string, raw: unknown) {
    this.entitlements.invalidate(workspaceId);
    const v = await this.foundation.validateForWorkspace(
      userId,
      workspaceId,
      raw,
      'PUBLISH',
      'STUDIO_V1',
    );
    const def = parseDefinition(raw).definition;
    const errors = [
      ...v.issues.filter((i) => i.severity === 'ERROR'),
      ...(v.valid && def ? await this.runtimeIssues(workspaceId, ruleId, def) : []),
      ...(v.valid && def ? await this.scheduleIssues(workspaceId, def) : []),
      ...(v.valid && def && this.governance
        ? await this.governance.publishIssues(workspaceId, ruleId, def, await this.isActive(ruleId))
        : []),
    ];
    const spend = v.valid && def ? await this.spendPolicy(workspaceId, def) : null;
    if (spend?.error) errors.push(spend.error);
    return {
      def,
      errors,
      warnings: [
        ...v.issues.filter((i) => i.severity === 'WARNING'),
        ...(spend?.warnings || []).map((w) => ({
          ...w,
          severity: 'WARNING' as const,
          path: 'policy',
        })),
      ],
      cost: spend?.bounds ?? null,
    };
  }

  /** Dry run of publish for the editor: nothing is written. */
  async checkPublish(userId: string, ruleId: string, raw?: Record<string, unknown>) {
    const rule = await this.ruleFor(userId, ruleId);
    const source = raw ?? rule.draftDefinition;
    if (!source)
      throw new ConflictException({
        code: 'AUTOMATION_DRAFT_CONFLICT',
        message: 'There is no draft to check.',
      });
    const c = await this.publishChecks(userId, rule.workspaceId, ruleId, source);
    const money = await this.authz.can(userId, PermissionKey.BILLING_VIEW, {
      workspaceId: rule.workspaceId,
    });
    return {
      valid: c.errors.length === 0,
      issues: [...c.errors, ...c.warnings],
      cost: money ? c.cost : null,
      definitionHash: c.def ? definitionHash(c.def) : null,
    };
  }

  /** Publishes the draft as a new immutable version. In-flight runs stay on the version they started with. */
  async publish(userId: string, ruleId: string, dto: { expectedRevision: number }) {
    const rule = await this.ruleFor(userId, ruleId);
    if (rule.engine !== 'STUDIO_V1')
      throw new ConflictException({
        code: 'AUTOMATION_ENGINE_MISMATCH',
        message: 'Move this automation to Studio first.',
      });
    if (rule.draftRevision !== dto.expectedRevision || !rule.draftDefinition) {
      throw new ConflictException({
        code: 'AUTOMATION_DRAFT_CONFLICT',
        message: 'The draft changed or is empty. Reload it first.',
      });
    }
    await this.governance?.assertCanPublish(userId, rule.workspaceId);
    // Plan and permission changes since the editor opened apply now: nothing cached is trusted here
    const checks = await this.publishChecks(userId, rule.workspaceId, ruleId, rule.draftDefinition);
    const def = checks.def as WorkflowDefinition;
    const issues = checks.errors;
    if (issues.length) {
      await this.audit.logEvent({
        userId,
        workspaceId: rule.workspaceId,
        action: 'automation.publish_rejected',
        resourceType: 'automation_rule',
        resourceId: ruleId,
        result: 'FAILURE',
        metadata: { codes: [...new Set(issues.map((i) => i.code))] },
      });
      throw definitionInvalid(issues);
    }
    if (rule.status !== 'ACTIVE')
      await this.foundation.assertActiveLimit(rule.workspaceId, rule.id);
    const warnings = checks.warnings
      .filter((w) => w.path === 'policy')
      .map((w) => ({ code: w.code, message: w.message }));
    const out = await this.writeVersion(userId, rule.id, rule.activeVersion, def, {
      status: 'ACTIVE',
      expectEngine: 'STUDIO_V1',
    });
    await this.audit.logEvent({
      userId,
      workspaceId: rule.workspaceId,
      action: 'automation.published',
      resourceType: 'automation_rule',
      resourceId: ruleId,
      newValues: { version: out.version, definitionHash: out.definitionHash },
      metadata: { warnings: warnings.map((w) => w.code) },
    });
    return { ...out, warnings };
  }

  private async isActive(ruleId: string) {
    const r = await this.prisma.automationRule.findUnique({
      where: { id: ruleId },
      select: { status: true },
    });
    return r?.status === 'ACTIVE';
  }

  /** A schedule must still have a future run when it goes live. */
  private async scheduleIssues(
    workspaceId: string,
    def: WorkflowDefinition,
  ): Promise<DefinitionIssue[]> {
    const t = def.nodes.find((n) => n.kind === 'TRIGGER');
    if (t?.capability.key !== SCHEDULE_TRIGGER) return [];
    const next = nextFireAt(
      t.config.schedule as unknown as ScheduleSpec,
      String(t.config.timezone),
      this.clock.now(),
      await this.runtime.calendar(workspaceId),
    );
    return next
      ? []
      : [
          err(
            'SCHEDULE_HAS_NO_FUTURE_RUN',
            'nodes[0].config.schedule',
            'This schedule has no run in the future.',
          ),
        ];
  }

  /**
   * Spending policy at publish time. Paused spending or a zero budget only warns (paid steps wait at run time). A
   * monthly budget smaller than the worst-case cost of one run (every paid step that can be reached, parallel and
   * alternative branches added together) is an error: the version could never complete within it. The live limits
   * are checked again when each step runs.
   */
  private async spendPolicy(workspaceId: string, def: WorkflowDefinition) {
    const directPaid = def.nodes.some(
      (n) => this.registry.get(n.capability.key, n.capability.version)?.billing.mode === 'PER_USE',
    );
    const hasSubworkflow = def.nodes.some((n) => n.capability.key === FLOW_SUBWORKFLOW);
    if (!directPaid && !hasSubworkflow) return { warnings: [], error: null, bounds: null };
    const [c, bounds] = await Promise.all([
      this.wallet.getControl(workspaceId, 'AUTOMATION'),
      this.catalog.costBounds(workspaceId, def),
    ]);
    if (!directPaid && bounds.maxMinor === 0 && bounds.unknownSteps.length === 0) {
      return { warnings: [], error: null, bounds };
    }
    const warnings: Array<{ code: string; message: string }> = [];
    let error: DefinitionIssue | null = null;
    if (c.paused)
      warnings.push({
        code: 'SPEND_PAUSED',
        message: 'Automation spending is paused, so paid steps will wait until it resumes.',
      });
    if (
      c.monthlyBudgetMinor !== null &&
      c.monthlyBudgetMinor !== undefined &&
      bounds.maxMinor > c.monthlyBudgetMinor
    ) {
      error = err(
        'ESTIMATE_EXCEEDS_BUDGET',
        'policy.budget',
        `One run can cost up to ${bounds.maxMinor} (minor units, ${bounds.currency ?? 'wallet currency'}) when every paid step it can reach runs, more than the monthly automation budget of ${c.monthlyBudgetMinor}. Raise the budget or remove paid steps.`,
      );
    } else if (c.monthlyBudgetMinor === 0)
      warnings.push({
        code: 'BUDGET_ZERO',
        message: 'The automation budget is zero, so paid steps will wait.',
      });
    if (bounds.unknownSteps.length)
      warnings.push({
        code: 'COST_UNKNOWN',
        message: `${bounds.unknownSteps.length} paid step(s) have no price yet; they are checked when they run.`,
      });
    return { warnings, error, bounds };
  }

  /**
   * Activate, pause or archive, only if the status is still the one the editor saw (no silent overwrite of another
   * person's change). Activation re-runs publish checks and the active-rule limit.
   */
  async setStatus(
    userId: string,
    ruleId: string,
    dto: { status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED'; expectedStatus?: string },
  ) {
    const rule = await this.ruleFor(userId, ruleId);
    if (dto.status === 'ACTIVE') {
      await this.foundation.assertActivatable(userId, ruleId);
      // P8-001: activation applies the same Part 7 policy and publish access as publishing
      if (rule.engine === 'STUDIO_V1' && this.governance) {
        await this.governance.assertCanPublish(userId, rule.workspaceId);
        const v = await this.prisma.automationRuleVersion.findFirst({
          where: { ruleId, version: rule.activeVersion },
        });
        const def = parseDefinition(v?.definition).definition;
        const issues = def
          ? await this.governance.publishIssues(
              rule.workspaceId,
              ruleId,
              def,
              rule.status === 'ACTIVE',
            )
          : [];
        if (issues.length) throw definitionInvalid(issues);
      }
    }
    const r = await this.prisma.automationRule.updateMany({
      where: { id: ruleId, ...(dto.expectedStatus ? { status: dto.expectedStatus } : {}) },
      data: { status: dto.status, archivedAt: dto.status === 'ARCHIVED' ? this.clock.now() : null },
    });
    if (!r.count)
      throw new ConflictException({
        code: 'AUTOMATION_STATUS_CONFLICT',
        message: 'Someone else changed this automation. Reload it first.',
      });
    await this.audit.logEvent({
      userId,
      workspaceId: rule.workspaceId,
      action: `automation.${dto.status.toLowerCase()}`,
      resourceType: 'automation_rule',
      resourceId: ruleId,
      previousValues: { status: rule.status },
      newValues: { status: dto.status },
    });
    if (dto.status === 'ARCHIVED')
      await this.prisma.automationSchedule.updateMany({
        where: { ruleId },
        data: { status: 'PAUSED' },
      });
    if (dto.status === 'ACTIVE')
      await this.prisma.automationSchedule.updateMany({
        where: { ruleId, status: 'PAUSED' },
        data: { status: 'ACTIVE' },
      });
    return { id: ruleId, status: dto.status };
  }

  /**
   * Moves a classic rule to Studio (DEC-214): one transaction inserts the Studio version and switches `engine` only if
   * the rule is still LEGACY at the expected version. From then on the classic worker no longer selects it.
   */
  async cutover(userId: string, ruleId: string, dto: { expectedActiveVersion: number }) {
    const rule = await this.ruleFor(userId, ruleId);
    if (rule.engine !== 'LEGACY')
      throw new ConflictException({
        code: 'AUTOMATION_ALREADY_STUDIO',
        message: 'This automation already runs in Studio.',
      });
    const latest = await this.prisma.automationRuleVersion.findFirst({
      where: { ruleId },
      orderBy: { version: 'desc' },
    });
    if (!latest)
      throw new ConflictException({
        code: 'AUTOMATION_NO_VERSION',
        message: 'Nothing has been published yet.',
      });
    const legacy = readLegacyColumns(latest);
    if (!legacy.config)
      throw new BadRequestException({
        code: legacy.error,
        message: 'The classic rule cannot be read.',
      });
    const def = fromLegacyConfig(legacy.config, rule, this.registry);
    const check = validateAgainstRegistry(def, this.registry, {
      mode: 'PUBLISH',
      engine: 'STUDIO_V1',
      availability: await this.foundation.availabilityLookup(userId, rule.workspaceId),
    });
    const refs = await this.foundation.checkWorkspaceReferences(this.prisma, rule.workspaceId, def);
    const issues = [...check.issues.filter((i) => i.severity === 'ERROR'), ...refs];
    if (issues.length) throw definitionInvalid(issues);
    if (rule.activeVersion !== dto.expectedActiveVersion) {
      throw new ConflictException({
        code: 'AUTOMATION_VERSION_CONFLICT',
        message: 'The rule changed. Reload it first.',
      });
    }
    return this.writeVersion(userId, rule.id, dto.expectedActiveVersion, def, {
      status: rule.status,
      expectEngine: 'LEGACY',
      switchEngine: true,
    });
  }

  private async writeVersion(
    userId: string,
    ruleId: string,
    expectedActive: number,
    def: WorkflowDefinition,
    opts: {
      status: string;
      expectEngine: 'LEGACY' | 'STUDIO_V1';
      switchEngine?: boolean;
      restoredFromVersion?: number;
      changeNote?: string | null;
      /** Rollback: the draft becomes the restored definition, only if it is still at this revision. */
      resetDraft?: { expectedRevision: number };
    },
  ) {
    const now = this.clock.now();
    const version = await this.prisma.$transaction(async (tx) => {
      const n = expectedActive + 1;
      if (opts.resetDraft) {
        const d = await tx.automationRule.updateMany({
          where: { id: ruleId, draftRevision: opts.resetDraft.expectedRevision },
          data: {
            draftDefinition: json(def),
            draftRevision: { increment: 1 },
            draftUpdatedAt: now,
            draftUpdatedById: userId,
          },
        });
        if (!d.count)
          throw new ConflictException({
            code: 'AUTOMATION_DRAFT_CONFLICT',
            message: 'Someone saved the draft meanwhile. Reload it first.',
          });
      }
      const switched = await tx.automationRule.updateMany({
        where: { id: ruleId, engine: opts.expectEngine, activeVersion: expectedActive },
        data: {
          activeVersion: n,
          status: opts.status,
          engine: 'STUDIO_V1',
          scopeType: def.scope.type,
          scopeId: def.scope.id,
        },
      });
      if (!switched.count)
        throw new ConflictException({
          code: 'AUTOMATION_VERSION_CONFLICT',
          message: 'The automation changed meanwhile. Reload it first.',
        });
      const v = await tx.automationRuleVersion.create({
        data: {
          ruleId,
          version: n,
          ...legacyColumnsForStudioVersion(),
          createdById: userId,
          definition: json(def),
          schemaVersion: def.schemaVersion,
          definitionHash: definitionHash(def),
          publishedAt: now,
          restoredFromVersion: opts.restoredFromVersion ?? null,
          changeNote: opts.changeNote ?? null,
        },
      });
      // Schedules follow the newest version; runs already started keep theirs
      const trigger = def.nodes.find((x) => x.kind === 'TRIGGER');
      await tx.automationSchedule.deleteMany({
        where: { ruleId, NOT: { triggerNodeId: trigger?.id ?? '' } },
      });
      if (trigger?.capability.key === SCHEDULE_TRIGGER) {
        const rule = await tx.automationRule.findUniqueOrThrow({ where: { id: ruleId } });
        const spec = trigger.config.schedule as unknown as ScheduleSpec;
        const tz = String(trigger.config.timezone);
        const next = nextFireAt(spec, tz, now, await this.runtime.calendar(rule.workspaceId));
        await tx.automationSchedule.upsert({
          where: { ruleId_triggerNodeId: { ruleId, triggerNodeId: trigger.id } },
          create: {
            workspaceId: rule.workspaceId,
            ruleId,
            versionId: v.id,
            triggerNodeId: trigger.id,
            spec: json(spec),
            timezone: tz,
            nextFireAt: next,
            status: next ? 'ACTIVE' : 'DONE',
          },
          update: {
            versionId: v.id,
            spec: json(spec),
            timezone: tz,
            nextFireAt: next,
            status: next ? 'ACTIVE' : 'DONE',
            claimedBy: null,
            claimExpiresAt: null,
          },
        });
      } else {
        await tx.automationSchedule.deleteMany({ where: { ruleId } });
      }
      return v;
    });
    return {
      ruleId,
      versionId: version.id,
      version: version.version,
      definitionHash: version.definitionHash,
      engine: 'STUDIO_V1',
    };
  }

  // ---------------------------------------------------------------- history, compare, rollback

  private async readableRule(userId: string, ruleId: string) {
    return this.ruleFor(userId, ruleId, PermissionKey.AUTOMATION_READ);
  }

  private async versionDefinition(ruleId: string, version: number) {
    const v = await this.prisma.automationRuleVersion.findUnique({
      where: { ruleId_version: { ruleId, version } },
    });
    const def = v?.definition ? parseDefinition(v.definition).definition : null;
    if (!v || !def)
      throw new NotFoundException({
        code: 'AUTOMATION_VERSION_NOT_FOUND',
        message: `Version ${version} has no Studio definition.`,
      });
    return { row: v, def };
  }

  /** Published versions, newest first. Immutable; runs reference the version they started on. */
  async listVersions(userId: string, ruleId: string) {
    const rule = await this.readableRule(userId, ruleId);
    const rows = await this.prisma.automationRuleVersion.findMany({
      where: { ruleId },
      orderBy: { version: 'desc' },
    });
    const [runs, open, users] = await Promise.all([
      this.prisma.automationRun.groupBy({ by: ['versionId'], where: { ruleId }, _count: true }),
      this.prisma.automationRun.groupBy({
        by: ['versionId'],
        where: { ruleId, status: { in: ['RUNNING', 'WAITING', 'PAUSED'] } },
        _count: true,
      }),
      this.prisma.user.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } },
        select: { id: true, displayName: true },
      }),
    ]);
    const count = (list: typeof runs, id: string) =>
      list.find((x) => x.versionId === id)?._count ?? 0;
    const draft = rule.draftDefinition ? parseDefinition(rule.draftDefinition).definition : null;
    const items = rows.map((r) => {
      const def = r.definition ? parseDefinition(r.definition).definition : null;
      return {
        versionId: r.id,
        version: r.version,
        publishedAt: r.publishedAt,
        publishedBy: users.find((u) => u.id === r.createdById) ?? {
          id: r.createdById,
          displayName: null,
        },
        isActive: r.version === rule.activeVersion,
        restoredFromVersion: r.restoredFromVersion,
        changeNote: r.changeNote,
        hasDefinition: Boolean(def),
        semanticHash: def ? definitionHash(def) : null,
        nodes: def?.nodes.length ?? 0,
        edges: def?.edges.length ?? 0,
        runs: { total: count(runs, r.id), open: count(open, r.id) },
      };
    });
    const active = items.find((i) => i.isActive);
    return {
      ruleId,
      activeVersion: rule.activeVersion,
      status: rule.status,
      draft: draft
        ? {
            revision: rule.draftRevision,
            semanticHash: definitionHash(draft),
            differsFromActive: active?.semanticHash !== definitionHash(draft),
          }
        : null,
      items,
    };
  }

  async getVersion(userId: string, ruleId: string, version: number) {
    await this.readableRule(userId, ruleId);
    const { row, def } = await this.versionDefinition(ruleId, version);
    return {
      versionId: row.id,
      version: row.version,
      publishedAt: row.publishedAt,
      restoredFromVersion: row.restoredFromVersion,
      changeNote: row.changeNote,
      semanticHash: definitionHash(def),
      definition: def,
    };
  }

  /** Differences between two versions, or a version and the draft (`"draft"`). */
  async compare(userId: string, ruleId: string, from: string, to: string) {
    const rule = await this.readableRule(userId, ruleId);
    const load = async (ref: string) => {
      if (ref === 'draft') {
        const d = rule.draftDefinition ? parseDefinition(rule.draftDefinition).definition : null;
        if (!d)
          throw new NotFoundException({ code: 'AUTOMATION_DRAFT_EMPTY', message: 'No draft.' });
        return d;
      }
      const n = Number(ref);
      if (!Number.isInteger(n) || n < 1)
        throw new BadRequestException({
          code: 'AUTOMATION_VERSION_INVALID',
          message: 'Compare a version number or "draft".',
        });
      return (await this.versionDefinition(ruleId, n)).def;
    };
    const [a, b] = await Promise.all([load(from), load(to)]);
    return { from, to, ...diffDefinitions(a, b) };
  }

  /**
   * Re-publishes an earlier version as a new version (history is never rewritten). The old definition is revalidated
   * under today's permissions, plan, capability state, references, sub-workflow pins, schedule and spending policy, as
   * if it were new. Runs already started keep the version they started on. An unpublished draft is only replaced when
   * the caller says so.
   */
  async rollback(
    userId: string,
    ruleId: string,
    dto: { version: number; expectedActiveVersion: number; discardDraft?: boolean; note?: string },
  ) {
    const rule = await this.ruleFor(userId, ruleId);
    if (rule.engine !== 'STUDIO_V1')
      throw new ConflictException({
        code: 'AUTOMATION_ENGINE_MISMATCH',
        message: 'Move this automation to Studio first.',
      });
    if (rule.activeVersion !== dto.expectedActiveVersion)
      throw new ConflictException({
        code: 'AUTOMATION_VERSION_CONFLICT',
        message: 'A newer version was published meanwhile. Reload the history first.',
      });
    if (dto.version === rule.activeVersion)
      throw new ConflictException({
        code: 'AUTOMATION_ROLLBACK_TO_ACTIVE',
        message: `v${dto.version} is already the live version.`,
      });
    const { def } = await this.versionDefinition(ruleId, dto.version);
    const active = rule.activeVersion
      ? await this.versionDefinition(ruleId, rule.activeVersion).catch(() => null)
      : null;
    const draft = rule.draftDefinition ? parseDefinition(rule.draftDefinition).definition : null;
    if (
      draft &&
      !dto.discardDraft &&
      (!active || definitionHash(draft) !== definitionHash(active.def))
    ) {
      throw new ConflictException({
        code: 'AUTOMATION_DRAFT_UNPUBLISHED',
        message:
          'The draft has unpublished changes. Publish them, or confirm that rolling back replaces them.',
      });
    }
    const checks = await this.publishChecks(userId, rule.workspaceId, ruleId, def);
    if (checks.errors.length) {
      await this.audit.logEvent({
        userId,
        workspaceId: rule.workspaceId,
        action: 'automation.rollback_rejected',
        resourceType: 'automation_rule',
        resourceId: ruleId,
        result: 'FAILURE',
        metadata: { toVersion: dto.version, codes: [...new Set(checks.errors.map((i) => i.code))] },
      });
      throw definitionInvalid(checks.errors);
    }
    if (rule.status !== 'ACTIVE')
      await this.foundation.assertActiveLimit(rule.workspaceId, rule.id);
    const out = await this.writeVersion(userId, rule.id, rule.activeVersion, def, {
      status: 'ACTIVE',
      expectEngine: 'STUDIO_V1',
      restoredFromVersion: dto.version,
      changeNote: dto.note?.trim() || null,
      resetDraft: { expectedRevision: rule.draftRevision },
    });
    const warnings = checks.warnings
      .filter((w) => w.path === 'policy')
      .map((w) => ({ code: w.code, message: w.message }));
    await this.audit.logEvent({
      userId,
      workspaceId: rule.workspaceId,
      action: 'automation.rolled_back',
      resourceType: 'automation_rule',
      resourceId: ruleId,
      previousValues: { version: rule.activeVersion },
      newValues: {
        version: out.version,
        restoredFromVersion: dto.version,
        definitionHash: out.definitionHash,
      },
      metadata: { warnings: warnings.map((w) => w.code), note: dto.note ?? null },
    });
    return { ...out, restoredFromVersion: dto.version, warnings };
  }

  // ---------------------------------------------------------------- manual runs

  async startManual(
    userId: string,
    ruleId: string,
    dto: { taskId?: string; idempotencyKey?: string; note?: string },
  ) {
    const rule = await this.ruleFor(userId, ruleId);
    if (rule.engine !== 'STUDIO_V1' || rule.status !== 'ACTIVE')
      throw new ConflictException({
        code: 'AUTOMATION_NOT_ACTIVE',
        message: 'Publish and activate this automation first.',
      });
    const version = await this.prisma.automationRuleVersion.findFirstOrThrow({
      where: { ruleId, version: rule.activeVersion },
    });
    const def = parseDefinition(version.definition).definition as WorkflowDefinition;
    if (await this.governance?.isExecutionPaused(rule.workspaceId))
      throw new ConflictException({
        code: 'AUTOMATION_EXECUTION_PAUSED',
        message:
          'Automations are paused for this workspace. Runs can start again when they resume.',
      });
    const trigger = def.nodes.find((n) => n.kind === 'TRIGGER');
    if (trigger?.capability.key !== MANUAL_TRIGGER)
      throw new BadRequestException({
        code: 'AUTOMATION_NOT_MANUAL',
        message: 'This automation does not run on demand.',
      });
    let task = null;
    if (dto.taskId) {
      task = await this.prisma.task.findFirst({
        where: { id: dto.taskId, workspaceId: rule.workspaceId, deletedAt: null },
      });
      if (!task)
        throw new NotFoundException({
          code: 'TASK_NOT_FOUND',
          message: 'Task not found in this workspace.',
        });
      await this.authz.assertPermission(userId, PermissionKey.TASK_READ, {
        workspaceId: rule.workspaceId,
      });
    }
    const key = dto.idempotencyKey || randomBytes(12).toString('hex');
    const now = this.clock.now();
    const source = `manual:${ruleId}:${userId}:${key}`;
    const { run, created } = await this.runtime.startRun({
      workspaceId: rule.workspaceId,
      ruleId,
      versionId: version.id,
      triggerKind: 'MANUAL',
      executionKey: executionKey(version.id, source),
      // The person who starts a manual run is its actor
      principalId: userId,
      envelope: {
        ...this.runtime.syntheticEnvelope(
          rule.workspaceId,
          'automation.manual',
          source,
          task ? { type: 'task', id: task.id } : null,
          now,
        ),
        actorId: userId,
      },
      trigger: {
        ...this.runtime.taskVariables(task),
        'actor.id': userId,
        'input.note': dto.note ?? null,
      },
    });
    return { runId: run.id, created, status: run.status };
  }

  // ---------------------------------------------------------------- webhooks

  /** Creates or rotates the endpoint secret. The secret is shown once; only its sealed form is stored. */
  async issueWebhookEndpoint(userId: string, ruleId: string) {
    const rule = await this.ruleFor(userId, ruleId);
    const secret = randomBytes(32).toString('base64url');
    const existing = await this.prisma.automationWebhookEndpoint.findUnique({ where: { ruleId } });
    const id =
      existing?.id ??
      (
        await this.prisma.automationWebhookEndpoint.create({
          data: {
            workspaceId: rule.workspaceId,
            ruleId,
            secretSealed: 'pending',
            createdById: userId,
          },
        })
      ).id;
    await this.prisma.automationWebhookEndpoint.update({
      where: { id },
      data: {
        secretSealed: this.secrets.seal(secret, `automation-webhook:${id}`),
        status: 'ACTIVE',
        rotatedAt: existing ? this.clock.now() : null,
      },
    });
    return {
      endpointId: id,
      path: `/api/v1/automations/webhooks/${id}`,
      secret,
      signing:
        'x-intellix-signature: v1=<hex HMAC-SHA256(secret, `${x-intellix-timestamp}.${raw body}`)>; x-intellix-delivery: unique id',
    };
  }

  static sign(secret: string, timestamp: string, rawBody: string): string {
    return `v1=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`;
  }

  /** Verifies authenticity, freshness and replay, validates the payload, then starts one run per delivery. */
  async receiveWebhook(
    endpointId: string,
    headers: Record<string, string | undefined>,
    rawBody: string | null,
  ) {
    const deny = () =>
      new UnauthorizedException({
        code: 'WEBHOOK_SIGNATURE_INVALID',
        message: 'Signature check failed.',
      });
    if (rawBody === null || rawBody === undefined) throw deny();
    if (Buffer.byteLength(rawBody) > WEBHOOK_MAX_BYTES)
      throw new BadRequestException({ code: 'WEBHOOK_TOO_LARGE', message: 'Payload too large.' });
    const endpoint = await this.prisma.automationWebhookEndpoint.findUnique({
      where: { id: endpointId },
    });
    if (!endpoint || endpoint.status !== 'ACTIVE') throw deny();
    const ts = headers['x-intellix-timestamp'] || '';
    const sig = headers['x-intellix-signature'] || '';
    const delivery = (headers['x-intellix-delivery'] || '').slice(0, 128);
    const skew = Math.abs(this.clock.now().getTime() / 1000 - Number(ts));
    if (!/^\d{9,11}$/.test(ts) || !(skew <= WEBHOOK_TOLERANCE_SECONDS) || !delivery) throw deny();
    const secret = this.secrets.open(endpoint.secretSealed, `automation-webhook:${endpoint.id}`);
    const expected = Buffer.from(AutomationStudioService.sign(secret, ts, rawBody));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw deny();

    const rule = await this.prisma.automationRule.findUnique({ where: { id: endpoint.ruleId } });
    if (!rule || rule.status !== 'ACTIVE' || rule.engine !== 'STUDIO_V1')
      throw new ConflictException({
        code: 'AUTOMATION_NOT_ACTIVE',
        message: 'The automation is not active.',
      });
    const version = await this.prisma.automationRuleVersion.findFirstOrThrow({
      where: { ruleId: rule.id, version: rule.activeVersion },
    });
    const def = parseDefinition(version.definition).definition as WorkflowDefinition;
    const trigger = def.nodes.find((n) => n.kind === 'TRIGGER');
    if (trigger?.capability.key !== WEBHOOK_TRIGGER)
      throw new ConflictException({
        code: 'AUTOMATION_NOT_WEBHOOK',
        message: 'This automation does not take webhooks.',
      });

    let body: JsonValue;
    try {
      body = JSON.parse(rawBody) as JsonValue;
    } catch {
      throw new BadRequestException({
        code: 'WEBHOOK_PAYLOAD_INVALID',
        message: 'The body must be JSON.',
      });
    }
    if (!isObj(body))
      throw new BadRequestException({
        code: 'WEBHOOK_PAYLOAD_INVALID',
        message: 'The body must be a JSON object.',
      });
    const payload = this.validatePayload(trigger.config.payloadSchema, body);

    const seen = await this.prisma.automationWebhookDelivery.createMany({
      data: [{ endpointId, deliveryId: delivery }],
      skipDuplicates: true,
    });
    const source = `webhook:${endpointId}:${delivery}`;
    const { run, created } = await this.runtime.startRun({
      workspaceId: rule.workspaceId,
      ruleId: rule.id,
      versionId: version.id,
      triggerKind: 'WEBHOOK',
      executionKey: executionKey(version.id, source),
      principalId: version.createdById,
      envelope: this.runtime.syntheticEnvelope(
        rule.workspaceId,
        'automation.webhook',
        source,
        null,
        this.clock.now(),
      ),
      trigger: {
        'webhook.deliveryId': delivery,
        ...Object.fromEntries(Object.entries(payload).map(([k, v]) => [`payload.${k}`, v])),
      },
    });
    if (seen.count)
      await this.prisma.automationWebhookDelivery.updateMany({
        where: { endpointId, deliveryId: delivery },
        data: { runId: run.id },
      });
    return { accepted: true, duplicate: !created, runId: run.id };
  }

  private validatePayload(schema: JsonValue | undefined, body: JsonObject): JsonObject {
    const fields = Array.isArray(schema) ? schema.filter(isObj) : [];
    const out: JsonObject = {};
    const problems: Array<{ field: string; message: string; code: string }> = [];
    for (const f of fields) {
      const name = String(f.name);
      const v = body[name];
      if (v === undefined || v === null) {
        if (f.required)
          problems.push({ field: name, message: 'Required.', code: 'WEBHOOK_FIELD_REQUIRED' });
        continue;
      }
      const ok =
        f.type === 'string'
          ? typeof v === 'string' && v.length <= 2000
          : f.type === 'number'
            ? typeof v === 'number' && Number.isFinite(v)
            : f.type === 'integer'
              ? typeof v === 'number' && Number.isInteger(v)
              : f.type === 'boolean'
                ? typeof v === 'boolean'
                : f.type === 'datetime'
                  ? typeof v === 'string' && !Number.isNaN(Date.parse(v))
                  : f.type === 'uuid'
                    ? typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)
                    : false;
      if (!ok)
        problems.push({
          field: name,
          message: `Must be ${String(f.type)}.`,
          code: 'WEBHOOK_FIELD_TYPE',
        });
      else out[name] = v;
    }
    if (problems.length)
      throw new BadRequestException({
        code: 'WEBHOOK_PAYLOAD_INVALID',
        message: problems[0].message,
        fieldIssues: problems,
      });
    return out;
  }
}
