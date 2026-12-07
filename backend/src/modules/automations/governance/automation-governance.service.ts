import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { CentralWalletService } from '../../saas/core/central-wallet.service';
import { MeteringService } from '../../saas/core/metering.service';
import { PlatformAuditService, PlatformActor } from '../../saas/core/platform-audit.service';
import { AutomationCapabilityRegistry } from '../foundation/capability-registry';
import {
  DefinitionIssue,
  JsonObject,
  WorkflowDefinition,
  WorkflowNode,
} from '../foundation/workflow-definition';
import { SCHEDULE_TRIGGER } from '../runtime/runtime-capabilities';
import { SEND_MESSAGE_ACTION } from '../channels/channel-pack';
import {
  capabilityRefusal,
  ControlLayer,
  ControlSettings,
  EffectiveControls,
  effectiveControls,
  onAccessList,
  parseControlSettings,
  scheduleIntervalMinutes,
} from './controls';

const GLOBAL = 'GLOBAL';
const json = (v: unknown) => v as Prisma.InputJsonValue;
const err = (code: string, path: string, message: string): DefinitionIssue => ({
  code,
  path,
  message,
  severity: 'ERROR',
});

/** Codes a step fails with when governance stops it. Analytics counts them as blocked. */
export const GOVERNANCE_BLOCK_CODES = [
  'AUTOMATIONS_DISABLED',
  'CAPABILITY_BLOCKED_BY_POLICY',
  'MODULE_BLOCKED_BY_POLICY',
  'CHANNEL_BLOCKED_BY_POLICY',
  'AI_QUOTA_EXCEEDED',
  'MESSAGE_QUOTA_EXCEEDED',
  'SPEND_PAUSED',
  'BUDGET_EXCEEDED',
  'DAILY_LIMIT_EXCEEDED',
  'RUN_LIMIT_EXCEEDED',
  'RULE_BUDGET_EXCEEDED',
  'INSUFFICIENT_FUNDS',
  'CURRENCY_MISMATCH',
  'QUEUE_LIMIT',
] as const;

/**
 * Automation Studio governance (Part 7): platform and workspace controls, enforced on the server for the UI, the API
 * and the worker. Every change is audited with actor, time, scope and redacted before/after values.
 */
@Injectable()
export class AutomationGovernanceService {
  private readonly logger = new Logger(AutomationGovernanceService.name);
  /** Short cache: the worker asks per step. Writes through this service clear it. */
  private readonly cache = new Map<string, { at: number; value: EffectiveControls }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: AutomationCapabilityRegistry,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly wallet: CentralWalletService,
    @Optional() private readonly platformAudit?: PlatformAuditService,
    @Optional() private readonly metering?: MeteringService,
  ) {}

  // ---------------------------------------------------------------- reading

  async rows(workspaceId: string | null) {
    const [g, w] = await Promise.all([
      this.prisma.automationControl.findUnique({ where: { scopeKey: GLOBAL } }),
      workspaceId
        ? this.prisma.automationControl.findUnique({ where: { scopeKey: workspaceId } })
        : Promise.resolve(null),
    ]);
    return { g, w };
  }

  async effective(workspaceId: string, opts: { fresh?: boolean } = {}): Promise<EffectiveControls> {
    const hit = this.cache.get(workspaceId);
    if (!opts.fresh && hit && Date.now() - hit.at < 5_000) return hit.value;
    const { g, w } = await this.rows(workspaceId);
    const value = effectiveControls({
      global: g
        ? {
            settings: parseControlSettings(g.settings, 'GLOBAL').settings,
            executionPaused: g.executionPaused,
            executionPausedReason: g.executionPausedReason,
            spendPaused: g.spendPaused,
            spendPausedReason: g.spendPausedReason,
          }
        : null,
      workspace: w
        ? {
            settings: parseControlSettings(w.settings, 'WORKSPACE').settings,
            platformSettings: parseControlSettings(w.platformSettings, 'WORKSPACE_PLATFORM')
              .settings,
            executionPaused: w.executionPaused,
            executionPausedBy: w.executionPausedBy,
            executionPausedReason: w.executionPausedReason,
          }
        : null,
    });
    this.cache.set(workspaceId, { at: Date.now(), value });
    if (this.cache.size > 5000) this.cache.clear();
    return value;
  }

  invalidate(workspaceId?: string) {
    if (workspaceId) this.cache.delete(workspaceId);
    else this.cache.clear();
  }

  /** Workspace view: what the workspace set, what the platform imposes, and what applies. Never pricing or margins. */
  async workspaceView(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, { workspaceId });
    const [{ g, w }, eff, canManage, money, calendar] = await Promise.all([
      this.rows(workspaceId),
      this.effective(workspaceId, { fresh: true }),
      this.authz.can(userId, PermissionKey.AUTOMATION_MANAGE, { workspaceId }),
      this.authz.can(userId, PermissionKey.BILLING_VIEW, { workspaceId }),
      this.businessCalendar(workspaceId),
    ]);
    const spend = money ? await this.wallet.getControl(workspaceId, 'AUTOMATION') : null;
    return {
      workspaceId,
      revision: w?.revision ?? 0,
      settings: w ? parseControlSettings(w.settings, 'WORKSPACE').settings : {},
      platform: w ? parseControlSettings(w.platformSettings, 'WORKSPACE_PLATFORM').settings : {},
      platformGlobal: g
        ? this.publicGlobal(parseControlSettings(g.settings, 'GLOBAL').settings)
        : {},
      effective: eff,
      executionPause: {
        paused: eff.executionPaused,
        by: eff.executionPausedBy,
        reason: eff.executionPausedReason,
        since:
          eff.executionPausedBy === 'PLATFORM'
            ? (g?.executionPausedAt ?? w?.executionPausedAt ?? null)
            : (w?.executionPausedAt ?? null),
        canLift: canManage && eff.executionPausedBy === 'WORKSPACE',
      },
      // Business hours and holidays are owned by Settings > Working hours; shown here, changed there
      businessCalendar: calendar,
      spending: spend
        ? {
            paused: spend.paused,
            pausedReason: spend.pausedReason,
            monthlyBudgetMinor: spend.monthlyBudgetMinor,
            dailyLimitMinor: (spend as { dailyLimitMinor?: number | null }).dailyLimitMinor ?? null,
            maxPerRunMinor: (spend as { maxPerRunMinor?: number | null }).maxPerRunMinor ?? null,
            ruleBudgets: ((spend as { ruleBudgets?: unknown }).ruleBudgets ?? {}) as Record<
              string,
              number
            >,
            warnAtPercents: (spend as { warnAtPercents?: number[] }).warnAtPercents ?? [],
            platformSpendPaused: eff.spendPaused,
          }
        : null,
      restricted: money ? [] : ['spending'],
      permissions: {
        canManage,
        canManageSpending: await this.authz.can(userId, PermissionKey.BILLING_MANAGE, {
          workspaceId,
        }),
      },
      links: {
        billing: '/billing',
        transactions: '/billing/transactions',
        workingHours: '/settings/working-hours',
      },
    };
  }

  /** The platform-wide values a workspace may see: limits and availability, not internal notes. */
  private publicGlobal(s: ControlSettings) {
    const { runRetentionDays, ...rest } = s;
    return { ...rest, runRetentionDays: runRetentionDays ?? null };
  }

  async businessCalendar(workspaceId: string) {
    const [ws, cal, st] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }),
      this.prisma.workingCalendar.findFirst({ where: { workspaceId, userId: null } }),
      this.prisma.approvalSettings.findUnique({ where: { workspaceId } }),
    ]);
    const arr = (raw: string | null | undefined) => {
      try {
        const v = JSON.parse(raw || '');
        return Array.isArray(v) ? v : null;
      } catch {
        return null;
      }
    };
    return {
      timezone: ws?.timezone || 'UTC',
      workingDays: (arr(cal?.workingDays) ?? [1, 2, 3, 4, 5]).map(Number),
      holidays: (arr(cal?.holidays) ?? []).map(String),
      start: st?.businessStart || '09:00',
      end: st?.businessEnd || '18:00',
    };
  }

  // ---------------------------------------------------------------- writing (workspace)

  async updateWorkspace(
    userId: string,
    workspaceId: string,
    dto: {
      expectedRevision: number;
      settings?: Record<string, unknown>;
      executionPaused?: boolean;
      executionPausedReason?: string | null;
      spending?: {
        paused?: boolean;
        pausedReason?: string | null;
        monthlyBudgetMinor?: number | null;
        dailyLimitMinor?: number | null;
        maxPerRunMinor?: number | null;
        ruleBudgets?: Record<string, number>;
        warnAtPercents?: number[];
      };
    },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_MANAGE, { workspaceId });
    if (dto.spending)
      await this.authz.assertPermission(userId, PermissionKey.BILLING_MANAGE, { workspaceId });
    const parsed = dto.settings ? parseControlSettings(dto.settings, 'WORKSPACE') : null;
    if (parsed?.issues.length)
      throw new BadRequestException({
        code: 'AUTOMATION_CONTROLS_INVALID',
        message: 'Some controls are not valid.',
        issues: parsed.issues,
      });
    if (parsed?.settings.builderAccess || parsed?.settings.publishAccess)
      await this.assertAccessReferences(workspaceId, parsed.settings);
    if (dto.spending?.ruleBudgets)
      await this.assertRuleIds(workspaceId, Object.keys(dto.spending.ruleBudgets));

    const before = await this.prisma.automationControl.findUnique({
      where: { scopeKey: workspaceId },
    });
    if (
      dto.executionPaused === false &&
      before?.executionPaused &&
      before.executionPausedBy === 'PLATFORM'
    ) {
      throw new ForbiddenException({
        code: 'AUTOMATION_PAUSED_BY_PLATFORM',
        message:
          'The platform paused automations for this workspace. Only a platform administrator can resume them.',
      });
    }
    const pauseData =
      dto.executionPaused === undefined
        ? {}
        : dto.executionPaused
          ? before?.executionPaused
            ? {}
            : {
                executionPaused: true,
                executionPausedBy: 'WORKSPACE',
                executionPausedReason: dto.executionPausedReason ?? null,
                executionPausedAt: new Date(),
              }
          : {
              executionPaused: false,
              executionPausedBy: null,
              executionPausedReason: null,
              executionPausedAt: null,
            };
    const after = await this.writeRow(workspaceId, dto.expectedRevision, before, {
      ...(parsed ? { settings: json(parsed.settings) } : {}),
      ...pauseData,
      updatedById: userId,
    });
    let spendBefore: unknown = null;
    let spendAfter: unknown = null;
    if (dto.spending) {
      spendBefore = await this.wallet.getControl(workspaceId, 'AUTOMATION');
      try {
        spendAfter = await this.wallet.setControl(workspaceId, 'AUTOMATION', dto.spending, userId);
      } catch (e) {
        throw new BadRequestException({
          code: 'AUTOMATION_SPEND_INVALID',
          message: (e as Error).message,
        });
      }
    }
    this.invalidate(workspaceId);
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.controls_updated',
      resourceType: 'automation_controls',
      resourceId: workspaceId,
      previousValues: {
        controls: this.snapshot(before),
        spending: spendBefore as Record<string, unknown> | null,
      },
      newValues: {
        controls: this.snapshot(after),
        spending: spendAfter as Record<string, unknown> | null,
      },
      metadata: { scope: 'WORKSPACE', revision: after.revision },
    });
    return this.workspaceView(userId, workspaceId);
  }

  private snapshot(
    row: {
      settings: unknown;
      platformSettings?: unknown;
      executionPaused: boolean;
      executionPausedBy?: string | null;
      executionPausedReason?: string | null;
      spendPaused?: boolean;
      revision: number;
    } | null,
  ) {
    return row
      ? {
          settings: row.settings,
          platformSettings: row.platformSettings ?? null,
          executionPaused: row.executionPaused,
          executionPausedBy: row.executionPausedBy ?? null,
          executionPausedReason: row.executionPausedReason ?? null,
          spendPaused: row.spendPaused ?? false,
          revision: row.revision,
        }
      : null;
  }

  /** Optimistic write: only if the revision is the one the editor saw. */
  private async writeRow(
    scopeKey: string,
    expectedRevision: number,
    before: { revision: number } | null,
    data: Prisma.AutomationControlUncheckedUpdateInput,
  ) {
    if ((before?.revision ?? 0) !== expectedRevision)
      throw new ConflictException({
        code: 'AUTOMATION_CONTROLS_CONFLICT',
        message: 'Someone else changed these controls. Reload them first.',
      });
    if (!before) {
      try {
        return await this.prisma.automationControl.create({
          data: {
            ...(data as Prisma.AutomationControlUncheckedCreateInput),
            scopeKey,
            workspaceId: scopeKey === GLOBAL ? null : scopeKey,
            revision: 1,
          },
        });
      } catch (e) {
        if ((e as Prisma.PrismaClientKnownRequestError).code === 'P2002')
          throw new ConflictException({
            code: 'AUTOMATION_CONTROLS_CONFLICT',
            message: 'Someone else changed these controls. Reload them first.',
          });
        throw e;
      }
    }
    const r = await this.prisma.automationControl.updateMany({
      where: { scopeKey, revision: expectedRevision },
      data: {
        ...(data as Prisma.AutomationControlUpdateManyMutationInput),
        revision: { increment: 1 },
      },
    });
    if (!r.count)
      throw new ConflictException({
        code: 'AUTOMATION_CONTROLS_CONFLICT',
        message: 'Someone else changed these controls. Reload them first.',
      });
    return this.prisma.automationControl.findUniqueOrThrow({ where: { scopeKey } });
  }

  private async assertAccessReferences(workspaceId: string, s: ControlSettings) {
    const users = [...(s.builderAccess?.userIds ?? []), ...(s.publishAccess?.userIds ?? [])];
    const depts = [
      ...(s.builderAccess?.departmentIds ?? []),
      ...(s.publishAccess?.departmentIds ?? []),
    ];
    const [members, departments] = await Promise.all([
      users.length
        ? this.prisma.workspaceMembership.count({ where: { workspaceId, userId: { in: users } } })
        : 0,
      depts.length
        ? this.prisma.department.count({ where: { workspaceId, id: { in: depts } } })
        : 0,
    ]);
    if (members !== new Set(users).size || departments !== new Set(depts).size)
      throw new BadRequestException({
        code: 'REFERENCE_NOT_IN_WORKSPACE',
        message: 'Access lists may only name members and departments of this workspace.',
      });
  }

  private async assertRuleIds(workspaceId: string, ids: string[]) {
    const n = ids.length
      ? await this.prisma.automationRule.count({ where: { workspaceId, id: { in: ids } } })
      : 0;
    if (n !== ids.length)
      throw new BadRequestException({
        code: 'REFERENCE_NOT_IN_WORKSPACE',
        message: 'Budgets may only name automations of this workspace.',
      });
  }

  // ---------------------------------------------------------------- writing (platform)

  async platformView(workspaceId: string | null) {
    const { g, w } = await this.rows(workspaceId);
    return {
      global: {
        revision: g?.revision ?? 0,
        settings: g ? parseControlSettings(g.settings, 'GLOBAL').settings : {},
        executionPaused: g?.executionPaused ?? false,
        executionPausedReason: g?.executionPausedReason ?? null,
        executionPausedAt: g?.executionPausedAt ?? null,
        spendPaused: g?.spendPaused ?? false,
        spendPausedReason: g?.spendPausedReason ?? null,
      },
      workspace: workspaceId
        ? {
            workspaceId,
            revision: w?.revision ?? 0,
            platformSettings: w
              ? parseControlSettings(w.platformSettings, 'WORKSPACE_PLATFORM').settings
              : {},
            settings: w ? parseControlSettings(w.settings, 'WORKSPACE').settings : {},
            executionPaused: w?.executionPaused ?? false,
            executionPausedBy: w?.executionPausedBy ?? null,
            executionPausedReason: w?.executionPausedReason ?? null,
            effective: await this.effective(workspaceId, { fresh: true }),
          }
        : null,
    };
  }

  async updatePlatform(
    actor: PlatformActor & { userId: string },
    workspaceId: string | null,
    dto: {
      expectedRevision: number;
      settings?: Record<string, unknown>;
      executionPaused?: boolean;
      executionPausedReason?: string | null;
      spendPaused?: boolean;
      spendPausedReason?: string | null;
    },
  ) {
    const layer: ControlLayer = workspaceId ? 'WORKSPACE_PLATFORM' : 'GLOBAL';
    const parsed = dto.settings ? parseControlSettings(dto.settings, layer) : null;
    if (parsed?.issues.length)
      throw new BadRequestException({
        code: 'AUTOMATION_CONTROLS_INVALID',
        message: 'Some controls are not valid.',
        issues: parsed.issues,
      });
    if (workspaceId && dto.spendPaused !== undefined)
      throw new BadRequestException({
        code: 'CONTROL_SCOPE',
        message:
          "A workspace's spending pause is its central spending control; pause execution instead, or spending platform-wide.",
      });
    if (
      workspaceId &&
      !(await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { id: true },
      }))
    )
      throw new BadRequestException({
        code: 'WORKSPACE_NOT_FOUND',
        message: 'Workspace not found.',
      });
    const key = workspaceId ?? GLOBAL;
    const before = await this.prisma.automationControl.findUnique({ where: { scopeKey: key } });
    const now = new Date();
    const data: Prisma.AutomationControlUncheckedUpdateInput = {
      ...(parsed
        ? workspaceId
          ? { platformSettings: json(parsed.settings) }
          : { settings: json(parsed.settings) }
        : {}),
      ...(dto.executionPaused === undefined
        ? {}
        : dto.executionPaused
          ? {
              executionPaused: true,
              executionPausedBy: 'PLATFORM',
              executionPausedReason: dto.executionPausedReason ?? null,
              executionPausedAt: before?.executionPaused ? before.executionPausedAt : now,
            }
          : {
              executionPaused: false,
              executionPausedBy: null,
              executionPausedReason: null,
              executionPausedAt: null,
            }),
      ...(dto.spendPaused === undefined
        ? {}
        : {
            spendPaused: dto.spendPaused,
            spendPausedReason: dto.spendPaused ? (dto.spendPausedReason ?? null) : null,
          }),
      updatedById: actor.userId,
    };
    const after = await this.writeRow(key, dto.expectedRevision, before, data);
    this.invalidate(workspaceId ?? undefined);
    await this.platformAudit?.log(actor, {
      action: 'automation.platform_controls_updated',
      targetType: workspaceId ? 'workspace' : 'platform',
      targetId: workspaceId ?? GLOBAL,
      workspaceId,
      previous: this.snapshot(before),
      updated: this.snapshot(after),
      reason: dto.executionPausedReason ?? dto.spendPausedReason ?? null,
    });
    await this.audit.logEvent({
      userId: actor.userId,
      workspaceId: workspaceId ?? undefined,
      action: 'automation.platform_controls_updated',
      resourceType: 'automation_controls',
      resourceId: key,
      previousValues: this.snapshot(before),
      newValues: this.snapshot(after),
      metadata: { scope: layer, revision: after.revision },
    });
    return this.platformView(workspaceId);
  }

  // ---------------------------------------------------------------- enforcement

  /** Who may create drafts. Absent list = anyone with automation.manage. */
  async assertCanBuild(userId: string, workspaceId: string) {
    const c = await this.effective(workspaceId);
    if (!c.enabled)
      throw new ForbiddenException({
        code: 'AUTOMATIONS_DISABLED',
        message: 'Automations are turned off for this workspace.',
      });
    if (c.builderAccess && !onAccessList(c.builderAccess, await this.who(userId, workspaceId)))
      throw new ForbiddenException({
        code: 'AUTOMATION_BUILD_NOT_ALLOWED',
        message: 'Your workspace allows only selected people to create automations.',
      });
  }

  async assertCanPublish(userId: string, workspaceId: string) {
    const c = await this.effective(workspaceId, { fresh: true });
    if (!c.enabled)
      throw new ForbiddenException({
        code: 'AUTOMATIONS_DISABLED',
        message: 'Automations are turned off for this workspace.',
      });
    if (c.publishAccess && !onAccessList(c.publishAccess, await this.who(userId, workspaceId)))
      throw new ForbiddenException({
        code: 'AUTOMATION_PUBLISH_NOT_ALLOWED',
        message: 'Your workspace allows only selected people to publish automations.',
      });
  }

  private async who(userId: string, workspaceId: string) {
    const [m, depts] = await Promise.all([
      this.prisma.workspaceMembership.findFirst({
        where: { workspaceId, userId, status: 'ACTIVE' },
        select: { departmentId: true, role: { select: { key: true } } },
      }),
      this.prisma.departmentMember.findMany({
        where: { userId, department: { workspaceId } },
        select: { departmentId: true },
      }),
    ]);
    return {
      userId,
      roleKeys: m?.role?.key ? [m.role.key] : [],
      departmentIds: [
        ...new Set([
          ...(m?.departmentId ? [m.departmentId] : []),
          ...depts.map((d) => d.departmentId),
        ]),
      ],
    };
  }

  /** Publish-time policy issues (module/capability policy, size, schedule interval, channels, active-rule cap). */
  async publishIssues(
    workspaceId: string,
    ruleId: string,
    def: WorkflowDefinition,
    ruleActive: boolean,
  ): Promise<DefinitionIssue[]> {
    const c = await this.effective(workspaceId, { fresh: true });
    const out: DefinitionIssue[] = [];
    if (!c.enabled)
      out.push(err('AUTOMATIONS_DISABLED', '', 'Automations are turned off for this workspace.'));
    def.nodes.forEach((n, i) => {
      const code = capabilityRefusal(c, { key: n.capability.key });
      if (code && code !== 'AUTOMATIONS_DISABLED')
        out.push(
          err(
            code,
            `nodes[${i}].capability`,
            `${n.capability.key} is not allowed by the automation policy.`,
          ),
        );
      const ch = this.channelRefusal(c, n);
      if (ch)
        out.push(
          err(
            'CHANNEL_BLOCKED_BY_POLICY',
            `nodes[${i}].config.channels`,
            `Channel ${ch} is not allowed by the automation policy.`,
          ),
        );
      if (n.capability.key === SCHEDULE_TRIGGER && c.minScheduleIntervalMinutes) {
        const every = scheduleIntervalMinutes(n.config.schedule);
        if (every !== null && every < c.minScheduleIntervalMinutes)
          out.push(
            err(
              'SCHEDULE_TOO_FREQUENT',
              `nodes[${i}].config.schedule`,
              `Schedules may run at most every ${c.minScheduleIntervalMinutes} minutes.`,
            ),
          );
      }
    });
    if (c.maxStepsPerWorkflow && def.nodes.length > c.maxStepsPerWorkflow)
      out.push(
        err(
          'WORKFLOW_TOO_LARGE',
          'nodes',
          `Workflows may have at most ${c.maxStepsPerWorkflow} steps.`,
        ),
      );
    if (!ruleActive && c.maxActiveRules !== null) {
      const active = await this.prisma.automationRule.count({
        where: { workspaceId, status: 'ACTIVE', id: { not: ruleId } },
      });
      if (active >= c.maxActiveRules)
        out.push(
          err(
            'ACTIVE_RULE_LIMIT',
            '',
            `This workspace may have at most ${c.maxActiveRules} active automations.`,
          ),
        );
    }
    return out;
  }

  private channelRefusal(c: EffectiveControls, n: WorkflowNode): string | null {
    if (n.capability.key !== SEND_MESSAGE_ACTION || !c.allowedChannels) return null;
    const chans = [
      ...(Array.isArray(n.config.channels) ? (n.config.channels as string[]) : []),
      ...(typeof n.config.fallbackChannel === 'string' ? [n.config.fallbackChannel] : []),
    ];
    return chans.find((x) => !c.allowedChannels!.includes(x)) ?? null;
  }

  /**
   * Checked by the worker before a step does anything. Returns a refusal code (the step fails, not retried) or null.
   * Quotas count steps of the workspace that already dispatched today (UTC day).
   */
  async stepRefusal(workspaceId: string, node: WorkflowNode, now: Date): Promise<string | null> {
    const c = await this.effective(workspaceId);
    const code = capabilityRefusal(c, { key: node.capability.key });
    if (code) return code;
    if (this.channelRefusal(c, node)) return 'CHANNEL_BLOCKED_BY_POLICY';
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const quota = async (
      limit: number | null,
      where: Prisma.AutomationStepRunWhereInput,
      refusal: string,
    ) => {
      if (limit === null) return null;
      const used = await this.prisma.automationStepRun.count({
        where: { workspaceId, providerDispatchedAt: { gte: day }, ...where },
      });
      return used >= limit ? refusal : null;
    };
    if (node.capability.key.startsWith('ai.action.'))
      return quota(
        c.aiStepsPerDay,
        { capabilityKey: { startsWith: 'ai.action.' } },
        'AI_QUOTA_EXCEEDED',
      );
    if (node.capability.key === SEND_MESSAGE_ACTION)
      return quota(
        c.messageStepsPerDay,
        { capabilityKey: SEND_MESSAGE_ACTION },
        'MESSAGE_QUOTA_EXCEEDED',
      );
    return null;
  }

  async isExecutionPaused(workspaceId: string): Promise<boolean> {
    const c = await this.effective(workspaceId, { fresh: true });
    return c.executionPaused || !c.enabled;
  }

  async spendPausedGlobally(): Promise<string | null> {
    const g = await this.prisma.automationControl.findUnique({
      where: { scopeKey: GLOBAL },
      select: { spendPaused: true, spendPausedReason: true },
    });
    return g?.spendPaused
      ? g.spendPausedReason || 'Automation spending is paused by the platform.'
      : null;
  }

  /** Default funds behaviour for paid steps that do not choose one. */
  async lowBalanceBehavior(workspaceId: string) {
    return (await this.effective(workspaceId)).lowBalanceBehavior;
  }

  // ---------------------------------------------------------------- ownership

  /**
   * Hands a workflow to another member. The new owner must be an active member allowed to manage automations. Runs
   * act as the person who published the running version, so the next publish by the new owner moves execution too;
   * until then existing versions keep acting as their publisher (shown in run history as "ran as").
   */
  async transferOwnership(userId: string, ruleId: string, newOwnerId: string) {
    const rule = await this.prisma.automationRule.findUnique({ where: { id: ruleId } });
    if (!rule || rule.status === 'ARCHIVED')
      throw new BadRequestException({
        code: 'AUTOMATION_NOT_FOUND',
        message: 'Automation rule not found.',
      });
    const ws = rule.workspaceId;
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_MANAGE, { workspaceId: ws });
    const member = await this.prisma.workspaceMembership.findFirst({
      where: { workspaceId: ws, userId: newOwnerId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (
      !member ||
      !(await this.authz.can(newOwnerId, PermissionKey.AUTOMATION_MANAGE, { workspaceId: ws }))
    )
      throw new BadRequestException({
        code: 'OWNER_NOT_ELIGIBLE',
        message: 'The new owner must be an active member who can manage automations.',
      });
    await this.prisma.automationRule.update({
      where: { id: ruleId },
      data: { createdById: newOwnerId },
    });
    await this.audit.logEvent({
      userId,
      workspaceId: ws,
      action: 'automation.owner_transferred',
      resourceType: 'automation_rule',
      resourceId: ruleId,
      previousValues: { ownerId: rule.createdById },
      newValues: { ownerId: newOwnerId },
    });
    return { ruleId, ownerId: newOwnerId };
  }

  // ---------------------------------------------------------------- platform operations

  /** Queue monitor: work by state across workspaces, oldest waiting work and the busiest workspaces. */
  async queue(now = new Date()) {
    const [byStatus, oldest, busiest, paused] = await Promise.all([
      this.prisma.automationStepRun.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.automationStepRun.findFirst({
        where: { status: 'READY' },
        orderBy: { dueAt: 'asc' },
        select: { dueAt: true, workspaceId: true },
      }),
      this.prisma.automationStepRun.groupBy({
        by: ['workspaceId'],
        where: { status: { in: ['READY', 'RUNNING', 'HELD'] } },
        _count: { _all: true },
        orderBy: { _count: { workspaceId: 'desc' } },
        take: 10,
      }),
      this.prisma.automationControl.findMany({
        where: { executionPaused: true },
        select: {
          scopeKey: true,
          executionPausedBy: true,
          executionPausedReason: true,
          executionPausedAt: true,
        },
      }),
    ]);
    const runs = await this.prisma.automationRun.groupBy({
      by: ['status'],
      _count: { _all: true },
    });
    return {
      at: now,
      steps: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])),
      runs: Object.fromEntries(runs.map((r) => [r.status, r._count._all])),
      oldestReady: oldest?.dueAt
        ? {
            dueAt: oldest.dueAt,
            workspaceId: oldest.workspaceId,
            ageSeconds: Math.max(0, Math.round((now.getTime() - oldest.dueAt.getTime()) / 1000)),
          }
        : null,
      busiestWorkspaces: busiest.map((b) => ({
        workspaceId: b.workspaceId,
        openSteps: b._count._all,
      })),
      paused,
    };
  }

  /**
   * Customer charges for automation work from central holds. Provider cost and margin exist only where a provider
   * cost is recorded; no automation step records one yet (paid platform channels are blocked, DEC-215), so they are
   * reported as not recorded rather than estimated.
   */
  async finance(from: Date, to: Date) {
    const rows = await this.prisma.$queryRaw<
      Array<{
        currency: string;
        charged: number;
        refunded: number;
        pending: number;
        holds: number;
        workspaces: number;
      }>
    >`
      SELECT h."currency",
        COALESCE(sum(CASE WHEN h."status" = 'COMMITTED' THEN h."committed_minor" - h."refunded_minor" ELSE 0 END), 0)::int AS charged,
        COALESCE(sum(h."refunded_minor"), 0)::int AS refunded,
        COALESCE(sum(CASE WHEN h."status" = 'HELD' THEN h."amount_minor" ELSE 0 END), 0)::int AS pending,
        count(*)::int AS holds, count(DISTINCT h."workspace_id")::int AS workspaces
      FROM "wallet_holds" h
      WHERE h."scope" = 'AUTOMATION' AND h."created_at" >= ${from.toISOString()}::timestamp AND h."created_at" < ${to.toISOString()}::timestamp
      GROUP BY 1 ORDER BY 1`;
    const issues = await this.wallet.reconcile();
    return {
      window: { from, to, timezone: 'UTC' },
      currencies: rows.map((r) => ({
        currency: r.currency,
        customerChargedMinor: r.charged,
        refundedMinor: r.refunded,
        pendingMinor: r.pending,
        holds: r.holds,
        workspaces: r.workspaces,
        providerCostMinor: null,
        marginMinor: null,
        providerCostRecorded: false,
      })),
      reconciliation: {
        issues: issues.filter((i) => i.kind !== 'BALANCE_LEDGER_MISMATCH').length,
        balanceMismatches: issues.filter((i) => i.kind === 'BALANCE_LEDGER_MISMATCH').length,
      },
      note: 'Provider cost is not recorded for automation steps; margin is shown only where it is.',
    };
  }

  // ---------------------------------------------------------------- cost alerts

  /**
   * After a reservation: tells the owner once per month and threshold when automation spend crosses a warning
   * percentage of the monthly budget, and once per day when today's spend is abnormal (over 3x the daily average of
   * the previous 7 days and at least 100 minor units). The occurrence keys make repeats no-ops.
   */
  async checkCostAlerts(workspaceId: string, now: Date) {
    if (!this.metering) return;
    try {
      const ctl = (await this.wallet.getControl(workspaceId, 'AUTOMATION')) as {
        monthlyBudgetMinor: number | null;
        warnAtPercents?: number[];
      };
      const summary = await this.wallet.getSpendSummary(workspaceId, 'AUTOMATION', now);
      const month = now.toISOString().slice(0, 7);
      if (ctl.monthlyBudgetMinor && ctl.warnAtPercents?.length) {
        const pct = Math.floor((summary.monthlyUsedMinor * 100) / ctl.monthlyBudgetMinor);
        const crossed = [...ctl.warnAtPercents].sort((a, b) => b - a).find((t) => pct >= t);
        if (crossed !== undefined)
          await this.metering.notifyOwner(
            workspaceId,
            'USAGE_ALERT',
            `Automation spend reached ${crossed}% of the monthly budget`,
            `Automations have used ${summary.monthlyUsedMinor} of ${ctl.monthlyBudgetMinor} (minor units) this month.`,
            `automation-cost:${workspaceId}:${month}:${crossed}`,
          );
      }
      const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const week = new Date(day.getTime() - 7 * 86_400_000);
      const [today, prior] = await Promise.all([
        this.spendBetween(workspaceId, day, now),
        this.spendBetween(workspaceId, week, day),
      ]);
      const avg = prior / 7;
      if (today >= 100 && today > avg * 3)
        await this.metering.notifyOwner(
          workspaceId,
          'USAGE_ALERT',
          'Unusual automation spending today',
          `Automations have used ${today} (minor units) today, more than three times the recent daily average.`,
          `automation-abnormal:${workspaceId}:${day.toISOString().slice(0, 10)}`,
        );
    } catch (e) {
      this.logger.warn(`Cost alert check failed for ${workspaceId}: ${(e as Error).message}`);
    }
  }

  /** Held + settled (net of refunds) automation spend created in a window, all currencies summed per wallet. */
  private async spendBetween(workspaceId: string, from: Date, to: Date) {
    const holds = await this.prisma.walletHold.findMany({
      where: {
        workspaceId,
        scope: 'AUTOMATION',
        createdAt: { gte: from, lt: to },
        status: { in: ['HELD', 'COMMITTED'] },
      },
      select: { status: true, amountMinor: true, committedMinor: true, refundedMinor: true },
    });
    return holds.reduce(
      (n, h) => n + (h.status === 'HELD' ? h.amountMinor : h.committedMinor - h.refundedMinor),
      0,
    );
  }

  // ---------------------------------------------------------------- retention

  /** Deletes finished runs older than the platform retention. Billing records (holds, ledger) are never touched. */
  async applyRetention(now: Date, batch = 500): Promise<number> {
    const g = await this.prisma.automationControl.findUnique({ where: { scopeKey: GLOBAL } });
    const days = g ? parseControlSettings(g.settings, 'GLOBAL').settings.runRetentionDays : null;
    if (!days) return 0;
    const cutoff = new Date(now.getTime() - days * 86_400_000);
    const old = await this.prisma.automationRun.findMany({
      where: {
        finishedAt: { lt: cutoff },
        status: { in: ['SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED'] },
        billingStatus: { in: ['NONE', 'SETTLED'] },
      },
      select: { id: true },
      take: batch,
    });
    if (!old.length) return 0;
    // Children first is not needed: parent_run_id is a plain column; steps cascade with their run
    const r = await this.prisma.automationRun.deleteMany({
      where: { id: { in: old.map((o) => o.id) } },
    });
    return r.count;
  }

  retentionCutoff = async (now: Date): Promise<Date | null> => {
    const g = await this.prisma.automationControl.findUnique({ where: { scopeKey: GLOBAL } });
    const days = g ? parseControlSettings(g.settings, 'GLOBAL').settings.runRetentionDays : null;
    return days ? new Date(now.getTime() - days * 86_400_000) : null;
  };

  /** For simulation: definition config copy without values that must never be echoed. */
  static redactConfig(config: JsonObject): JsonObject {
    return JSON.parse(
      JSON.stringify(config, (k, v) =>
        /(secret|token|password|apikey|credential)/i.test(k) ? '[REDACTED]' : v,
      ),
    ) as JsonObject;
  }
}
