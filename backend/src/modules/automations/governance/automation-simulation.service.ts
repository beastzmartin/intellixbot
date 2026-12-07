import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../../../core/database/prisma.service';
import { runSimulated } from '../../../common/simulation/simulation-guard';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { CentralWalletService } from '../../saas/core/central-wallet.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { assertTaskReadable } from '../../tasks/services/task-read-policy.helper';
import { AutomationCapabilityRegistry } from '../foundation/capability-registry';
import {
  definitionHash,
  JsonObject,
  JsonValue,
  parseDefinition,
  WorkflowDefinition,
  WorkflowNode,
} from '../foundation/workflow-definition';
import { AutomationRuntimeService } from '../runtime/automation-runtime.service';
import { redact } from '../runtime/redact';
import { SEND_MESSAGE_ACTION, recipientPlan } from '../channels/channel-pack';
import { AutomationGovernanceService } from './automation-governance.service';
import { simulateWorkflow, SimResult, StepPricing } from './simulator';

export interface SimulateDto {
  /** DRAFT (default), ACTIVE, a version number, or an unsaved editor definition. */
  source?: 'DRAFT' | 'ACTIVE' | 'VERSION' | 'DEFINITION';
  version?: number;
  definition?: Record<string, unknown>;
  input?: {
    kind: 'SAMPLE' | 'RECORD';
    /** SAMPLE: trigger variables (`task.title`, `billing.alertType`...). */
    trigger?: Record<string, JsonValue>;
    /** SAMPLE: task fields conditions read (`priority`, `statusCategory`, `dueDate`, `assigneeIds`). */
    task?: Record<string, JsonValue>;
    /** RECORD: a real task the caller may read; its values are redacted before they enter the result. */
    taskId?: string;
  };
  /** Evaluate as if it were this moment (ISO). Default: now. */
  scenarioTime?: string;
  waitOutcomes?: Record<string, string>;
}

const MAX_SAMPLE_BYTES = 16 * 1024;

/**
 * Testing Studio (Part 7, DEC-253). Same parser, condition evaluator, variable resolver and registry as the worker;
 * actions are simulated. Runs inside `runSimulated`, so any write that slips through to the outbox, wallet,
 * notifications or the worker throws. Pricing uses the read-only quote; funds use the read-only spend summary.
 */
@Injectable()
export class AutomationSimulationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly registry: AutomationCapabilityRegistry,
    private readonly runtime: AutomationRuntimeService,
    private readonly wallet: CentralWalletService,
    private readonly governance: AutomationGovernanceService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  async simulate(userId: string, ruleId: string, dto: SimulateDto) {
    const rule = await this.prisma.automationRule.findUnique({ where: { id: ruleId } });
    if (!rule || rule.status === 'ARCHIVED')
      throw new NotFoundException({
        code: 'AUTOMATION_NOT_FOUND',
        message: 'Automation rule not found.',
      });
    const ws = rule.workspaceId;
    const source = dto.source ?? 'DRAFT';
    // Drafts and unsaved definitions are authoring material: managers only. Published versions: readers.
    await this.authz.assertPermission(
      userId,
      source === 'DRAFT' || source === 'DEFINITION'
        ? PermissionKey.AUTOMATION_MANAGE
        : PermissionKey.AUTOMATION_READ,
      { workspaceId: ws },
    );
    let raw: unknown;
    let versionLabel: string;
    if (source === 'DEFINITION') {
      raw = dto.definition;
      versionLabel = 'unsaved';
    } else if (source === 'DRAFT') {
      raw = rule.draftDefinition;
      versionLabel = `draft r${rule.draftRevision}`;
    } else {
      const n = source === 'ACTIVE' ? rule.activeVersion : Number(dto.version);
      const v = await this.prisma.automationRuleVersion.findFirst({
        where: { ruleId, version: n },
      });
      raw = v?.definition;
      versionLabel = `v${n}`;
    }
    const parsed = parseDefinition(raw);
    if (!parsed.definition)
      throw new ConflictException({
        code: 'AUTOMATION_DEFINITION_UNREADABLE',
        message: 'There is no readable workflow to test.',
        issues: parsed.issues,
      });
    const def = parsed.definition;
    const now = dto.scenarioTime ? new Date(dto.scenarioTime) : new Date();
    if (Number.isNaN(now.getTime()))
      throw new BadRequestException({
        code: 'SCENARIO_TIME_INVALID',
        message: 'Give the scenario time as an ISO date.',
      });

    const { context, task, inputSummary } = await this.buildInput(userId, ws, def, dto.input, now);
    const money = await this.authz.can(userId, PermissionKey.BILLING_VIEW, { workspaceId: ws });
    const lowBalanceBehavior = await this.governance.lowBalanceBehavior(ws);
    const calendar = await this.runtime.calendar(ws);

    const result = await runSimulated(() =>
      simulateWorkflow(
        {
          def,
          definitionHash: definitionHash(def),
          context,
          task,
          now,
          calendar,
          waitOutcomes: dto.waitOutcomes,
        },
        {
          descriptorOf: (n) => this.registry.get(n.capability.key, n.capability.version),
          policyRefusal: (n) => this.policyRefusal(ws, n, now),
          price: (n, d, input) => this.price(ws, n, d, input, now),
          recipients: (n, input) => this.recipients(ws, n, input, task),
          lowBalanceBehavior,
        },
      ),
    );
    return {
      ...this.visible(result, money),
      ruleId,
      workspaceId: ws,
      version: versionLabel,
      input: inputSummary,
      billingVisible: money,
      label: 'Simulated: nothing was sent, saved, queued, reserved or charged.',
      replay: {
        source,
        version: dto.version ?? null,
        input: dto.input ?? null,
        scenarioTime: now.toISOString(),
        waitOutcomes: dto.waitOutcomes ?? {},
      },
    };
  }

  /** Amounts and currencies only for billing.view; the kind of charge is always shown. */
  private visible(r: SimResult, money: boolean) {
    if (money) return r;
    return {
      ...r,
      steps: r.steps.map((s) =>
        s.pricing
          ? {
              ...s,
              pricing: { kind: s.pricing.kind, fundsRefusal: s.pricing.fundsRefusal ?? null },
            }
          : s,
      ),
      cost: { ...r.cost, chargeable: [], restricted: true },
    };
  }

  private async buildInput(
    userId: string,
    ws: string,
    def: WorkflowDefinition,
    input: SimulateDto['input'],
    now: Date,
  ): Promise<{
    context: JsonObject;
    task: Record<string, unknown> | null;
    inputSummary: JsonObject;
  }> {
    const trigger = def.nodes.find((n) => n.kind === 'TRIGGER');
    const eventType =
      (this.registry.get(trigger?.capability.key ?? '', 1)?.sourceEvents ?? [])[0] ??
      'automation.manual';
    if (!input || input.kind === 'SAMPLE') {
      const sample = { trigger: input?.trigger ?? {}, task: input?.task ?? null };
      if (Buffer.byteLength(JSON.stringify(sample)) > MAX_SAMPLE_BYTES)
        throw new BadRequestException({
          code: 'SAMPLE_TOO_LARGE',
          message: 'Keep sample input under 16 KB.',
        });
      for (const v of Object.values(sample.trigger))
        if (v !== null && typeof v === 'object' && !Array.isArray(v))
          throw new BadRequestException({
            code: 'SAMPLE_INVALID',
            message: 'Trigger variables are flat values.',
          });
      return {
        context: {
          trigger: redact(sample.trigger as JsonObject) as JsonObject,
          event: { type: eventType, data: {}, occurredAt: now.toISOString() },
        },
        task: sample.task ? this.sampleTask(sample.task) : null,
        inputSummary: { kind: 'SAMPLE' },
      };
    }
    if (input.kind !== 'RECORD' || typeof input.taskId !== 'string')
      throw new BadRequestException({
        code: 'SAMPLE_INVALID',
        message: 'Choose sample values or a task.',
      });
    const task = await this.prisma.task.findFirst({
      where: { id: input.taskId, workspaceId: ws, deletedAt: null },
      include: { status: true, customValues: true, assignments: true },
    });
    if (!task)
      throw new NotFoundException({
        code: 'TASK_NOT_FOUND',
        message: 'Task not found in this workspace.',
      });
    // Real records only when the tester may read them (project privacy included)
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess() },
      userId,
      task,
    );
    const vars = this.runtime.taskVariables(task as unknown as Record<string, unknown>);
    return {
      context: {
        trigger: redact({ ...vars, ...(input.trigger ?? {}), 'actor.id': userId }) as JsonObject,
        event: { type: eventType, data: {}, occurredAt: now.toISOString() },
      },
      task: JSON.parse(JSON.stringify(task)) as Record<string, unknown>,
      inputSummary: { kind: 'RECORD', resourceType: 'task', resourceId: task.id },
    };
  }

  private sampleTask(t: Record<string, JsonValue>): Record<string, unknown> {
    const { statusCategory, assigneeIds, ...rest } = t;
    return {
      ...rest,
      status: statusCategory ? { category: statusCategory } : null,
      assignments: Array.isArray(assigneeIds) ? assigneeIds.map((userId) => ({ userId })) : [],
      customValues: [],
    };
  }

  private projectAccess(): ProjectAccessService | undefined {
    try {
      return this.moduleRef?.get(ProjectAccessService, { strict: false }) ?? undefined;
    } catch {
      return undefined;
    }
  }

  private async policyRefusal(ws: string, n: WorkflowNode, now: Date) {
    const d = this.registry.get(n.capability.key, n.capability.version);
    if (d && n.kind === 'ACTION') {
      const reasons = this.registry.staticUnavailability(d);
      if (reasons.length) return `CAPABILITY_UNAVAILABLE:${reasons.join(',')}`;
    }
    return this.governance.stepRefusal(ws, n, now);
  }

  /** Read-only: quote and spend summary. Never reserves, consumes an allowance or records usage. */
  private async price(
    ws: string,
    _n: WorkflowNode,
    d: NonNullable<ReturnType<AutomationCapabilityRegistry['get']>>,
    _input: JsonObject,
    now: Date,
  ): Promise<StepPricing> {
    const b = d.billing;
    if (b.mode === 'NONE') return { kind: 'NONE' };
    if (b.mode === 'RUN_METER') return { kind: 'RUN_METER', meterKey: b.meterKey };
    if (b.mode === 'SERVICE_METERED')
      return { kind: 'SERVICE_METERED', meterKey: b.meterKey, owner: b.owner };
    const q = await this.wallet.quote(ws, b.meterKey, 1, now);
    if (q.kind === 'FREE' || q.kind === 'INCLUDED') return { kind: q.kind, meterKey: b.meterKey };
    if (!q.amountMinor) return { kind: 'UNKNOWN', meterKey: b.meterKey };
    const s = await this.wallet.getSpendSummary(ws, 'AUTOMATION', now);
    const globalPause = await this.governance.spendPausedGlobally();
    const fundsRefusal =
      globalPause || s.paused
        ? 'SPEND_PAUSED'
        : s.monthlyRemainingMinor !== null && s.monthlyRemainingMinor < q.amountMinor
          ? 'BUDGET_EXCEEDED'
          : s.walletAvailableMinor < q.amountMinor
            ? 'INSUFFICIENT_FUNDS'
            : null;
    return {
      kind: 'CHARGEABLE',
      amountMinor: q.amountMinor,
      currency: q.currency,
      meterKey: b.meterKey,
      fundsRefusal,
    };
  }

  /** Who a message step would address now. Preview only: the engine resolves again, with access checks, at send. */
  private async recipients(
    ws: string,
    n: WorkflowNode,
    input: JsonObject,
    task: Record<string, unknown> | null,
  ) {
    if (n.capability.key !== SEND_MESSAGE_ACTION) return null;
    const plan = recipientPlan(input);
    const named = plan.specificUserIds.length
      ? await this.prisma.workspaceMembership.findMany({
          where: { workspaceId: ws, userId: { in: plan.specificUserIds }, status: 'ACTIVE' },
          select: { userId: true },
        })
      : [];
    const assignees =
      plan.recipientTypes.includes('TASK_ASSIGNEE') && task
        ? ((task.assignments as Array<{ userId: string }>) || []).map((a) => a.userId)
        : [];
    const roleMembers = plan.specificRoleKeys.length
      ? await this.prisma.workspaceMembership.count({
          where: {
            workspaceId: ws,
            status: 'ACTIVE',
            role: { key: { in: plan.specificRoleKeys } },
          },
        })
      : 0;
    return {
      previewOnly: true,
      groups: plan.recipientTypes,
      namedMembers: named.map((m) => m.userId),
      notActiveMembers: plan.specificUserIds.filter((u) => !named.some((m) => m.userId === u)),
      taskAssignees: assignees,
      roleMemberCount: roleMembers,
      teamIds: plan.audience?.teamIds ?? [],
      channels: (input.channels as string[]) ?? [],
    } as JsonObject;
  }
}
