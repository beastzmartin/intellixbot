import { assertNotSimulated } from '../../../common/simulation/simulation-guard';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { AutomationRun, AutomationStepRun, Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import type { Calendar } from '../../approvals/engine/business-time';
import { addMinutes } from '../../approvals/engine/business-time';
import { DomainEvent } from '../../events/interfaces/domain-event.interface';
import { OutboxService } from '../../events/services/outbox.service';
import { runWithAutomationOrigin } from '../../events/automation-origin.context';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { CentralWalletService, Quote } from '../../saas/core/central-wallet.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { MeteringService } from '../../saas/core/metering.service';
import { assertActiveWorkspacePrincipal } from '../../tasks/services/task-write-policy.helper';
import {
  AutomationEventEnvelope,
  toAutomationEnvelope,
} from '../foundation/automation-event-envelope';
import {
  AutomationCapabilityRegistry,
  CapabilityDescriptor,
} from '../foundation/capability-registry';
import {
  executionKey as hashExecutionKey,
  JsonObject,
  JsonValue,
  parseDefinition,
  WorkflowDefinition,
  WorkflowNode,
} from '../foundation/workflow-definition';
import { DomainPackService } from '../domain/domain-pack.service';
import { evaluateExpression, evaluateTaskFieldGroup, EvaluationScope } from './condition-evaluator';
import { redact, redactError } from './redact';
import { buildEvaluationScope, resolveVariables } from './evaluation-scope';
import { AutomationGovernanceService } from '../governance/automation-governance.service';
import { backoffMs } from './retry';
import {
  EXPRESSION_CONDITION,
  FLOW_DELAY,
  FLOW_SUBWORKFLOW,
  FLOW_WAIT_APPROVAL,
  FLOW_WAIT_EVENT,
} from './runtime-capabilities';
import {
  AUTOMATION_CLOCK,
  AutomationExecutorRegistry,
  Clock,
  OutcomeUnknownError,
  RUNTIME_LIMITS,
  StepContext,
  StepExecutor,
  StepFailure,
  StepResult,
} from './runtime.types';
import { nextFireAt, ScheduleSpec } from './schedule';

type TriggerKind = 'EVENT' | 'MANUAL' | 'SCHEDULE' | 'WEBHOOK' | 'SUBWORKFLOW';

const TERMINAL_RUN = ['SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED'];
const OPEN_STEP = ['PENDING', 'READY', 'RUNNING', 'WAITING', 'HELD'];
const FUNDS_CODES = ['INSUFFICIENT_FUNDS', 'BUDGET_EXCEEDED', 'SPEND_PAUSED', 'CURRENCY_MISMATCH'];
const json = (v: unknown) => v as Prisma.InputJsonValue;
/**
 * A UTC timestamp for raw SQL. Columns are `timestamp without time zone` holding UTC (Prisma's convention); a JS Date
 * parameter would be shifted by the session time zone, so raw queries always pass ISO text cast to `timestamp`.
 */
const utc = (d: Date) => Prisma.sql`${d.toISOString()}::timestamp`;
const isObj = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export interface StartRunInput {
  workspaceId: string;
  ruleId: string;
  versionId: string;
  triggerKind: TriggerKind;
  /** Unique per logical run; a second start with the same key returns the first run. */
  executionKey: string;
  principalId: string;
  envelope: AutomationEventEnvelope;
  trigger: JsonObject;
  event?: { type: string; data: JsonObject } | null;
  parentRunId?: string | null;
  parentStepId?: string | null;
  subDepth?: number;
}

export interface TickReport {
  recovered: number;
  woken: number;
  timedOut: number;
  schedulesFired: number;
  expiredRuns: number;
  expiredHolds: number;
  executed: number;
}

/**
 * Automation Studio runtime (Part 2). Durable state lives in automation_runs / automation_step_runs; every transition
 * is a conditional update, so two workers, a retried outbox delivery or a restarted process cannot apply it twice.
 */
@Injectable()
export class AutomationRuntimeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutomationRuntimeService.name);
  private readonly versions = new Map<string, WorkflowDefinition>();
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  readonly workerId = `w-${process.pid}-${randomUUID().slice(0, 8)}`;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: AutomationCapabilityRegistry,
    private readonly executors: AutomationExecutorRegistry,
    private readonly authz: AuthorizationService,
    private readonly wallet: CentralWalletService,
    private readonly outbox: OutboxService,
    @Inject(AUTOMATION_CLOCK) private readonly clock: Clock,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly metering?: MeteringService,
    @Optional() private readonly domainPack?: DomainPackService,
    @Optional() private readonly governance?: AutomationGovernanceService,
  ) {}

  /** Last retention sweep (per process). */
  private lastRetentionSweep = 0;

  /** Last overdue sweep (per process; overlapping sweeps are harmless, their events have fixed ids). */
  private lastOverdueSweep = 0;

  onModuleInit() {
    this.outbox.subscribe('*', (event) => this.onDomainEvent(event));
    if (process.env.NODE_ENV !== 'test' && process.env.AUTOMATION_WORKER_ENABLED !== 'false') {
      this.timer = setInterval(() => {
        if (this.ticking) return;
        this.ticking = true;
        this.tick(this.workerId)
          .catch((err) => this.logger.error(`Automation worker tick failed: ${redactError(err)}`))
          .finally(() => (this.ticking = false));
      }, 1000);
      this.timer.unref?.();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------------------------------------------------------------- definitions

  async definitionOf(versionId: string): Promise<WorkflowDefinition> {
    const hit = this.versions.get(versionId);
    if (hit) return hit;
    const v = await this.prisma.automationRuleVersion.findUniqueOrThrow({
      where: { id: versionId },
    });
    const parsed = parseDefinition(v.definition);
    if (!parsed.definition) throw new Error(`Version ${versionId} has no readable definition`);
    // Published versions are immutable, so caching by id is safe
    if (this.versions.size > 2000) this.versions.clear();
    this.versions.set(versionId, parsed.definition);
    return parsed.definition;
  }

  private descriptor(node: WorkflowNode): CapabilityDescriptor | undefined {
    return this.registry.get(node.capability.key, node.capability.version);
  }

  // ---------------------------------------------------------------- run creation

  async startRun(input: StartRunInput): Promise<{ run: AutomationRun; created: boolean }> {
    assertNotSimulated('automation.startRun');
    const existing = await this.prisma.automationRun.findUnique({
      where: { executionKey: input.executionKey },
    });
    if (existing) return { run: existing, created: false };
    const def = await this.definitionOf(input.versionId);
    const now = this.clock.now();
    const active = await this.prisma.automationRun.count({
      where: {
        workspaceId: input.workspaceId,
        status: { in: ['QUEUED', 'RUNNING', 'WAITING', 'PAUSED'] },
      },
    });
    const activeForRule = await this.prisma.automationRun.count({
      where: { ruleId: input.ruleId, status: { in: ['QUEUED', 'RUNNING', 'WAITING', 'PAUSED'] } },
    });
    const overQueue =
      active >= RUNTIME_LIMITS.maxActiveRunsPerWorkspace ||
      activeForRule >= RUNTIME_LIMITS.maxActiveRunsPerRule;
    const trigger = def.nodes.find((n) => n.kind === 'TRIGGER') as WorkflowNode;
    const seconds = Math.min(RUNTIME_LIMITS.maxRunSeconds, RUNTIME_LIMITS.defaultRunSeconds);
    try {
      const run = await this.prisma.$transaction(async (tx) => {
        const run = await tx.automationRun.create({
          data: {
            workspaceId: input.workspaceId,
            ruleId: input.ruleId,
            versionId: input.versionId,
            executionKey: input.executionKey,
            triggerKind: input.triggerKind,
            triggerNodeId: trigger.id,
            sourceEventId: input.envelope.sourceEventId,
            sourceEventType: input.envelope.sourceEventType,
            resourceType:
              input.envelope.resource.type === 'none' ? null : input.envelope.resource.type,
            resourceId: input.envelope.resource.type === 'none' ? null : input.envelope.resource.id,
            principalId: input.principalId,
            status: overQueue ? 'FAILED' : 'RUNNING',
            failureCode: overQueue ? 'QUEUE_LIMIT' : null,
            finishedAt: overQueue ? now : null,
            correlationId: input.envelope.correlationId,
            causationId: input.envelope.causationId,
            chainDepth: input.envelope.chainDepth,
            parentRunId: input.parentRunId ?? null,
            parentStepId: input.parentStepId ?? null,
            envelope: json(input.envelope),
            context: json({
              trigger: redact(input.trigger),
              event: input.event ? redact(input.event) : null,
              subDepth: input.subDepth ?? 0,
            }),
            deadlineAt: new Date(now.getTime() + seconds * 1000),
            startedAt: now,
          },
        });
        if (overQueue) return run;
        await tx.automationStepRun.createMany({
          data: def.nodes.map((n) => ({
            runId: run.id,
            workspaceId: input.workspaceId,
            nodeId: n.id,
            capabilityKey: n.capability.key,
            capabilityVersion: n.capability.version,
            operationKey: `${run.id}:${n.id}:`,
            maxAttempts: n.runtime?.maxAttempts ?? RUNTIME_LIMITS.defaultMaxAttempts,
            ...(n.kind === 'TRIGGER'
              ? {
                  status: 'SUCCEEDED',
                  takenPort: 'next',
                  output: json(redact(input.trigger)),
                  finishedAt: now,
                }
              : { status: 'PENDING' }),
          })),
        });
        return run;
      });
      if (!overQueue) await this.advance(run.id);
      return {
        run: await this.prisma.automationRun.findUniqueOrThrow({ where: { id: run.id } }),
        created: true,
      };
    } catch (err) {
      if ((err as Prisma.PrismaClientKnownRequestError).code === 'P2002') {
        // Duplicate delivery: acknowledge with the run that already exists
        return {
          run: await this.prisma.automationRun.findUniqueOrThrow({
            where: { executionKey: input.executionKey },
          }),
          created: false,
        };
      }
      throw err;
    }
  }

  // ---------------------------------------------------------------- graph advancement

  /**
   * Moves PENDING steps to READY when all their inputs are resolved and at least one incoming edge was taken (join
   * ALL: every incoming edge), or to SKIPPED otherwise (dead path). Serialized per run by a row lock, so sibling branches finishing together
   * produce one join.
   */
  async advance(runId: string): Promise<void> {
    let parentToNotify: { stepId: string; run: AutomationRun } | null = null;
    await this.prisma
      .$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "automation_runs" WHERE id = ${runId} FOR UPDATE`;
        const run = await tx.automationRun.findUniqueOrThrow({ where: { id: runId } });
        if (TERMINAL_RUN.includes(run.status)) return;
        const def = await this.definitionOf(run.versionId);
        const now = this.clock.now();
        const steps = await tx.automationStepRun.findMany({ where: { runId } });
        const byNode = new Map(steps.map((s) => [s.nodeId, s]));
        const stopOnFailure = def.policy.onActionFailure === 'STOP_ON_FAILURE';

        for (let changed = true; changed;) {
          changed = false;
          for (const node of def.nodes) {
            const s = byNode.get(node.id);
            if (!s || s.status !== 'PENDING') continue;
            const incoming = def.edges.filter((e) => e.to === node.id);
            const sources = incoming.map((e) => ({ e, src: byNode.get(e.from) }));
            const resolved = sources.every(
              ({ src }) =>
                src &&
                ['SUCCEEDED', 'SKIPPED', 'FAILED', 'DEAD_LETTER', 'CANCELLED'].includes(src.status),
            );
            if (!resolved) continue;
            const took = ({ e, src }: (typeof sources)[number]) =>
              Boolean(
                src &&
                ['SUCCEEDED', 'SKIPPED'].includes(src.status) &&
                src.takenPort === (e.port ?? 'next'),
              );
            // Join policy: ANY (default) needs one taken input, ALL needs every input taken. Failed, cancelled and
            // dead-path inputs are never taken.
            const taken = node.runtime?.join === 'ALL' ? sources.every(took) : sources.some(took);
            const next = taken ? 'READY' : 'SKIPPED';
            const r = await tx.automationStepRun.updateMany({
              where: { id: s.id, status: 'PENDING' },
              data: taken
                ? { status: 'READY', dueAt: now }
                : { status: 'SKIPPED', takenPort: null, finishedAt: now },
            });
            if (r.count) {
              byNode.set(node.id, { ...s, status: next, takenPort: null });
              changed = true;
            }
          }
        }

        const all = [...byNode.values()];
        const failed = all.some((s) => ['FAILED', 'DEAD_LETTER'].includes(s.status));
        let childRunsToCancel: string[] = [];
        if (failed && stopOnFailure) {
          childRunsToCancel = all
            .filter(
              (s) =>
                s.status === 'WAITING' &&
                s.waitKind === 'SUBWORKFLOW' &&
                Boolean(s.waitKey?.startsWith('run:')),
            )
            .map((s) => String(s.waitKey).slice(4));
          await tx.automationStepRun.updateMany({
            where: { runId, status: { in: ['PENDING', 'READY', 'WAITING'] } },
            data: {
              status: 'CANCELLED',
              failureCode: 'RUN_FAILED',
              waitKind: null,
              waitKey: null,
              waitSince: null,
              waitDeadlineAt: null,
              finishedAt: now,
            },
          });
          for (const s of all)
            if (['PENDING', 'READY', 'WAITING'].includes(s.status))
              byNode.set(s.nodeId, { ...s, status: 'CANCELLED' });
        }
        const after = [...byNode.values()];
        const open = after.filter((s) => OPEN_STEP.includes(s.status));
        const billing = this.billingStatusOf(after);
        let status = run.status;
        let finishedAt: Date | null = null;
        let failureCode = run.failureCode;
        if (run.cancelRequestedAt && !after.some((s) => s.status === 'RUNNING')) {
          status = 'CANCELLED';
          finishedAt = now;
        } else if (open.length === 0) {
          status = failed ? 'FAILED' : 'SUCCEEDED';
          failureCode = failed
            ? failureCode ||
              after.find((s) => s.failureCode && ['FAILED', 'DEAD_LETTER'].includes(s.status))
                ?.failureCode ||
              'STEP_FAILED'
            : null;
          finishedAt = now;
        } else if (after.some((s) => s.status === 'HELD')) status = 'PAUSED';
        // PENDING steps behind a wait cannot move on their own: the run is WAITING when every step that can act is
        else if (
          open.some((s) => s.status === 'WAITING') &&
          open.every((s) => s.status === 'WAITING' || s.status === 'PENDING')
        )
          status = 'WAITING';
        else status = 'RUNNING';
        await tx.automationRun.update({
          where: { id: runId },
          data: {
            status,
            billingStatus: billing,
            finishedAt,
            failureCode,
            ...(status !== 'PAUSED'
              ? { pausedReason: null, pausedAt: null }
              : run.status !== 'PAUSED'
                ? { pausedAt: now }
                : {}),
          },
        });
        if (finishedAt && run.parentStepId)
          parentToNotify = { stepId: run.parentStepId, run: { ...run, status } };
        return childRunsToCancel;
      })
      .then(async (childRuns) => {
        for (const childId of childRuns || []) {
          await this.cancelChildRun(childId);
        }
      });
    if (parentToNotify) await this.finishSubworkflow(parentToNotify);
  }

  private billingStatusOf(steps: Array<Pick<AutomationStepRun, 'billingState'>>): string {
    if (steps.some((s) => s.billingState === 'REVIEW')) return 'REVIEW';
    if (steps.some((s) => s.billingState === 'HELD')) return 'OPEN';
    if (steps.some((s) => ['COMMITTED', 'INCLUDED', 'REFUNDED'].includes(s.billingState)))
      return 'SETTLED';
    return 'NONE';
  }

  private async finishSubworkflow(p: { stepId: string; run: AutomationRun }) {
    const parentStep = await this.prisma.automationStepRun.findUnique({
      where: { id: p.stepId },
    });
    if (!parentStep || parentStep.status !== 'WAITING') return;
    const parentRun = await this.prisma.automationRun.findUnique({
      where: { id: parentStep.runId },
    });
    const def = parentRun ? await this.definitionOf(parentRun.versionId) : null;
    const ok = p.run.status === 'SUCCEEDED';
    const hasFailedPath = Boolean(
      def?.edges.some((e) => e.from === parentStep.nodeId && e.port === 'failed'),
    );
    const now = this.clock.now();
    const r = await this.prisma.automationStepRun.updateMany({
      where: { id: p.stepId, status: 'WAITING', waitKey: `run:${p.run.id}` },
      data: ok
        ? {
            status: 'SUCCEEDED',
            takenPort: 'next',
            output: json({ childRunId: p.run.id, status: p.run.status }),
            finishedAt: now,
          }
        : hasFailedPath
          ? {
              status: 'SUCCEEDED',
              takenPort: 'failed',
              output: json({ childRunId: p.run.id, status: p.run.status }),
              finishedAt: now,
            }
          : {
              status: 'FAILED',
              failureCode: 'SUBWORKFLOW_FAILED',
              output: json({ childRunId: p.run.id, status: p.run.status }),
              finishedAt: now,
            },
    });
    if (r.count) {
      await this.advance(parentStep.runId);
    }
  }

  // ---------------------------------------------------------------- worker

  async tick(workerId: string, opts: { maxSteps?: number } = {}): Promise<TickReport> {
    const now = this.clock.now();
    const report: TickReport = {
      recovered: await this.recoverExpiredClaims(now),
      woken: await this.wakeDelays(now),
      timedOut: await this.timeoutWaits(now),
      schedulesFired: await this.fireSchedules(workerId, now),
      expiredRuns: await this.expireRuns(now),
      expiredHolds: await this.wallet.expireHolds(now),
      executed: 0,
    };
    if (this.domainPack && now.getTime() - this.lastOverdueSweep >= 60_000) {
      this.lastOverdueSweep = now.getTime();
      await this.domainPack
        .sweepOverdueTasks(now)
        .catch((err) => this.logger.warn(`Overdue sweep failed: ${redactError(err)}`));
    }
    if (this.governance && now.getTime() - this.lastRetentionSweep >= 3_600_000) {
      this.lastRetentionSweep = now.getTime();
      await this.governance
        .applyRetention(now)
        .catch((err) => this.logger.warn(`Retention sweep failed: ${redactError(err)}`));
    }
    const max = opts.maxSteps ?? RUNTIME_LIMITS.claimBatch;
    while (report.executed < max) {
      const ids = await this.claim(workerId, this.clock.now(), Math.min(5, max - report.executed));
      if (!ids.length) break;
      for (const id of ids) {
        await this.executeStep(id, workerId).catch((err) =>
          this.logger.error(`Step ${id} crashed the worker loop: ${redactError(err)}`),
        );
        report.executed++;
      }
    }
    return report;
  }

  /** Atomic claim: FOR UPDATE SKIP LOCKED, so two workers never take the same step. */
  async claim(workerId: string, now: Date, limit: number): Promise<string[]> {
    const lease = new Date(now.getTime() + RUNTIME_LIMITS.claimLeaseMs);
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE "automation_step_runs" SET "status" = 'RUNNING', "claimed_by" = ${workerId}, "claim_expires_at" = ${utc(lease)},
        "attempt_count" = "attempt_count" + 1, "updated_at" = ${utc(now)}
      WHERE "id" IN (
        SELECT s."id" FROM "automation_step_runs" s
        LEFT JOIN "automation_controls" g ON g."scope_key" = 'GLOBAL'
        LEFT JOIN "automation_controls" c ON c."scope_key" = s."workspace_id"
        WHERE s."status" = 'READY' AND s."due_at" <= ${utc(now)}
          -- Part 7 governance at the worker boundary: paused or disabled scopes keep their READY steps queued
          AND NOT COALESCE(g."execution_paused", false) AND NOT COALESCE(c."execution_paused", false)
          AND COALESCE(g."settings"->>'enabled', 'true') <> 'false'
          AND COALESCE(c."settings"->>'enabled', 'true') <> 'false'
          AND COALESCE(c."platform_settings"->>'enabled', 'true') <> 'false'
          AND (
            LEAST((g."settings"->>'maxConcurrentSteps')::int, (c."settings"->>'maxConcurrentSteps')::int,
                  (c."platform_settings"->>'maxConcurrentSteps')::int) IS NULL
            OR (SELECT count(*) FROM "automation_step_runs" r
                WHERE r."workspace_id" = s."workspace_id" AND r."status" = 'RUNNING')
               < LEAST((g."settings"->>'maxConcurrentSteps')::int, (c."settings"->>'maxConcurrentSteps')::int,
                       (c."platform_settings"->>'maxConcurrentSteps')::int))
        ORDER BY s."due_at", s."id" FOR UPDATE OF s SKIP LOCKED LIMIT ${limit})
      RETURNING "id"`;
    return rows.map((r) => r.id);
  }

  /**
   * A worker that stopped mid-step leaves RUNNING with an expired lease. The step goes back to READY; if the provider
   * may already have been called (`provider_dispatched_at`), the next claim reconciles instead of re-sending.
   */
  async recoverExpiredClaims(now: Date): Promise<number> {
    // One statement: the dead worker's attempts are closed in the same snapshot that makes the step READY again, so a
    // worker that claims the step right after can never have its new attempt marked abandoned.
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      WITH expired AS (
        SELECT "id" FROM "automation_step_runs"
        WHERE "status" = 'RUNNING' AND "claim_expires_at" <= ${utc(now)}
        FOR UPDATE SKIP LOCKED
      ), abandoned AS (
        UPDATE "automation_step_attempts" SET "outcome" = 'ABANDONED', "error_code" = 'WORKER_LEASE_EXPIRED',
          "finished_at" = ${utc(now)}
        WHERE "step_run_id" IN (SELECT "id" FROM expired) AND "outcome" = 'RUNNING'
      )
      UPDATE "automation_step_runs" SET "status" = 'READY', "claimed_by" = NULL, "claim_expires_at" = NULL, "due_at" = ${utc(now)},
        "updated_at" = ${utc(now)}
      WHERE "id" IN (SELECT "id" FROM expired)
      RETURNING "id"`;
    return rows.length;
  }

  private async wakeDelays(now: Date): Promise<number> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string; run_id: string }>>`
      UPDATE "automation_step_runs" SET "status" = 'SUCCEEDED', "taken_port" = 'next', "finished_at" = ${utc(now)}, "updated_at" = ${utc(now)},
        "output" = jsonb_build_object('wokeAt', ${now.toISOString()}::text)
      WHERE "status" = 'WAITING' AND "wait_kind" = 'DELAY' AND "due_at" <= ${utc(now)}
      RETURNING "id", "run_id"`;
    for (const r of rows) await this.advance(r.run_id);
    return rows.length;
  }

  private async timeoutWaits(now: Date): Promise<number> {
    const due = await this.prisma.automationStepRun.findMany({
      where: {
        status: 'WAITING',
        waitKind: { in: ['EVENT', 'APPROVAL', 'SUBWORKFLOW'] },
        waitDeadlineAt: { lte: now },
      },
      take: 100,
    });
    let n = 0;
    for (const s of due) {
      const run = await this.prisma.automationRun.findUniqueOrThrow({ where: { id: s.runId } });
      const def = await this.definitionOf(run.versionId);
      const hasTimeoutPath = def.edges.some((e) => e.from === s.nodeId && e.port === 'timeout');
      const r = await this.prisma.automationStepRun.updateMany({
        where: { id: s.id, status: 'WAITING' },
        data: hasTimeoutPath
          ? {
              status: 'SUCCEEDED',
              takenPort: 'timeout',
              output: json({ timedOutAt: now.toISOString() }),
              finishedAt: now,
            }
          : { status: 'FAILED', failureCode: 'WAIT_TIMEOUT', finishedAt: now },
      });
      if (r.count) {
        n++;
        await this.advance(s.runId);
      }
    }
    return n;
  }

  private async expireRuns(now: Date): Promise<number> {
    const stale = await this.prisma.automationRun.findMany({
      where: {
        OR: [
          { status: { in: ['QUEUED', 'RUNNING', 'WAITING', 'PAUSED'] }, deadlineAt: { lte: now } },
          {
            status: 'PAUSED',
            pausedAt: {
              lte: new Date(now.getTime() - RUNTIME_LIMITS.pausedRunExpirySeconds * 1000),
            },
          },
        ],
      },
      take: 50,
    });
    for (const run of stale) {
      const steps = await this.prisma.automationStepRun.findMany({
        where: { runId: run.id, status: { in: ['PENDING', 'READY', 'WAITING', 'HELD'] } },
      });
      for (const s of steps) await this.closeStep(s, 'CANCELLED', 'RUN_EXPIRED', now);
      await this.prisma.automationRun.updateMany({
        where: { id: run.id, status: { notIn: TERMINAL_RUN } },
        data: { status: 'EXPIRED', failureCode: 'RUN_EXPIRED', finishedAt: now },
      });
    }
    return stale.length;
  }

  /** Closes a not-running step and releases its hold unless the provider may have acted. */
  private async closeStep(s: AutomationStepRun, status: 'CANCELLED', code: string, now: Date) {
    const r = await this.prisma.automationStepRun.updateMany({
      where: { id: s.id, status: s.status },
      data: { status, failureCode: code, finishedAt: now },
    });
    if (!r.count || !s.holdReference || s.billingState !== 'HELD') return;
    if (s.providerDispatchedAt) {
      await this.prisma.automationStepRun.update({
        where: { id: s.id },
        data: { billingState: 'REVIEW' },
      });
      await this.wallet.extendHold(
        s.holdReference,
        new Date(now.getTime() + RUNTIME_LIMITS.reviewHoldSeconds * 1000),
      );
    } else {
      await this.wallet.release(s.holdReference, now);
      await this.prisma.automationStepRun.update({
        where: { id: s.id },
        data: { billingState: 'RELEASED' },
      });
    }
  }

  // ---------------------------------------------------------------- schedules

  async fireSchedules(workerId: string, now: Date): Promise<number> {
    const lease = new Date(now.getTime() + RUNTIME_LIMITS.claimLeaseMs);
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE "automation_schedules" SET "claimed_by" = ${workerId}, "claim_expires_at" = ${utc(lease)}
      WHERE "id" IN (
        SELECT "id" FROM "automation_schedules"
        WHERE "status" = 'ACTIVE' AND "next_fire_at" <= ${utc(now)} AND ("claim_expires_at" IS NULL OR "claim_expires_at" <= ${utc(now)})
        ORDER BY "next_fire_at" FOR UPDATE SKIP LOCKED LIMIT 20)
      RETURNING "id"`;
    let fired = 0;
    for (const { id } of rows) {
      const sc = await this.prisma.automationSchedule.findUniqueOrThrow({ where: { id } });
      const rule = await this.prisma.automationRule.findUnique({ where: { id: sc.ruleId } });
      const version = await this.prisma.automationRuleVersion.findUnique({
        where: { id: sc.versionId },
      });
      const scheduledFor = sc.nextFireAt as Date;
      if (rule?.status === 'ACTIVE' && rule.engine === 'STUDIO_V1' && version) {
        await this.startRun({
          workspaceId: sc.workspaceId,
          ruleId: sc.ruleId,
          versionId: sc.versionId,
          triggerKind: 'SCHEDULE',
          executionKey: hashExecutionKey(
            sc.versionId,
            `schedule:${sc.id}:${scheduledFor.toISOString()}`,
          ),
          principalId: version.createdById,
          envelope: this.syntheticEnvelope(
            sc.workspaceId,
            'automation.schedule',
            `schedule:${sc.id}:${scheduledFor.toISOString()}`,
            null,
            now,
          ),
          trigger: {
            'schedule.scheduledFor': scheduledFor.toISOString(),
            'schedule.firedAt': now.toISOString(),
          },
        });
        fired++;
      }
      const calendar = await this.calendar(sc.workspaceId);
      // Missed fires coalesce: the next fire is computed from now, not from the missed time
      const next = nextFireAt(
        sc.spec as unknown as ScheduleSpec,
        sc.timezone,
        new Date(Math.max(now.getTime(), scheduledFor.getTime())),
        calendar,
      );
      await this.prisma.automationSchedule.update({
        where: { id },
        data: {
          nextFireAt: next,
          lastFireAt: scheduledFor,
          status: next ? 'ACTIVE' : 'DONE',
          claimedBy: null,
          claimExpiresAt: null,
        },
      });
    }
    return fired;
  }

  syntheticEnvelope(
    workspaceId: string,
    type: string,
    sourceId: string,
    resource: { type: string; id: string } | null,
    now: Date,
  ): AutomationEventEnvelope {
    return {
      schemaVersion: 1,
      workspaceId,
      organizationId: null,
      sourceEventId: sourceId,
      sourceEventType: type,
      sourceEventVersion: 1,
      occurredAt: now.toISOString(),
      actorId: null,
      resource: resource ? { ...resource, version: 1 } : { type: 'none', id: sourceId, version: 1 },
      correlationId: createHash('sha256').update(sourceId).digest('hex').slice(0, 32),
      causationId: null,
      chainDepth: 0,
    };
  }

  // ---------------------------------------------------------------- events, inbox and waits

  async onDomainEvent(event: DomainEvent): Promise<void> {
    const { envelope } = toAutomationEnvelope(event);
    if (!envelope) return;
    const data = (isObj(event.data) ? event.data : {}) as JsonObject;
    const keys = this.matchKeys(envelope, data);
    const inserted = await this.prisma.automationEventInbox.createMany({
      data: [
        {
          eventId: envelope.sourceEventId,
          workspaceId: envelope.workspaceId,
          eventType: envelope.sourceEventType,
          resourceType: envelope.resource.type,
          resourceId: envelope.resource.id,
          envelope: json({
            ...envelope,
            matchKeys: keys,
            decision: this.decisionOf(envelope.sourceEventType),
            approvalRequestId: data.approvalRequestId ?? null,
          }),
          occurredAt: new Date(envelope.occurredAt),
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count === 0) return; // duplicate delivery: already handled once
    await this.satisfyWaits(keys, envelope);
    if (envelope.chainDepth >= RUNTIME_LIMITS.maxChainDepth) {
      this.logger.warn(
        `Automation chain depth ${envelope.chainDepth} reached for ${envelope.sourceEventId}; no new runs`,
      );
      return;
    }
    await this.startEventRuns(envelope, data);
  }

  private decisionOf(type: string) {
    return type === 'approval.approved'
      ? 'APPROVED'
      : type === 'approval.rejected'
        ? 'REJECTED'
        : null;
  }

  private matchKeys(env: AutomationEventEnvelope, data: JsonObject): string[] {
    const keys = [
      `${env.workspaceId}|${env.sourceEventType}|${env.resource.type}|${env.resource.id}`,
    ];
    if (this.decisionOf(env.sourceEventType) && typeof data.taskId === 'string') {
      keys.push(`${env.workspaceId}|approval|task|${data.taskId}`);
    }
    return keys;
  }

  private async satisfyWaits(keys: string[], env: AutomationEventEnvelope) {
    const waiting = await this.prisma.automationStepRun.findMany({
      where: {
        status: 'WAITING',
        waitKey: { in: keys },
        waitSince: { lte: new Date(env.occurredAt) },
      },
    });
    for (const s of waiting) await this.satisfy(s, env.sourceEventId);
  }

  /** CAS WAITING -> SUCCEEDED. Whichever path (event arrival or wait registration) gets here first wins; once. */
  private async satisfy(step: AutomationStepRun, eventId: string): Promise<boolean> {
    const ev = await this.prisma.automationEventInbox.findUnique({ where: { eventId } });
    if (!ev) return false;
    const meta = ev.envelope as JsonObject;
    const decision = meta.decision as string | null;
    const port =
      step.waitKind === 'APPROVAL' ? (decision === 'REJECTED' ? 'rejected' : 'next') : 'next';
    const output: JsonObject =
      step.waitKind === 'APPROVAL'
        ? {
            approvalRequestId: (meta.approvalRequestId as string) || ev.resourceId,
            decision: decision || 'APPROVED',
          }
        : { eventId: ev.eventId, eventType: ev.eventType };
    const r = await this.prisma.automationStepRun.updateMany({
      where: { id: step.id, status: 'WAITING', waitKey: step.waitKey },
      data: {
        status: 'SUCCEEDED',
        takenPort: port,
        satisfiedByEventId: ev.eventId,
        output: json(output),
        finishedAt: this.clock.now(),
      },
    });
    if (r.count) await this.advance(step.runId);
    return r.count === 1;
  }

  private async startEventRuns(env: AutomationEventEnvelope, rawData: JsonObject) {
    // Part 5: contracted domain events must name a record of this workspace and carry their required data; only
    // their declared fields reach a run (payload minimisation). Suspended workspaces start nothing.
    let data = rawData;
    let domainVariables: JsonObject = {};
    if (this.domainPack) {
      const accepted = await this.domainPack.accept(env, rawData);
      if (accepted.decision === 'REJECTED') {
        this.logger.warn(
          `Event ${env.sourceEventId} (${env.sourceEventType}) refused for automations: ${accepted.reason}`,
        );
        await this.prisma.automationEventInbox
          .update({
            where: { eventId: env.sourceEventId },
            data: { envelope: json({ ...env, refused: accepted.reason }) },
          })
          .catch(() => null);
        return;
      }
      if (accepted.decision === 'ACCEPTED') {
        data = accepted.data;
        domainVariables = accepted.variables;
      }
      if (!(await this.domainPack.workspaceActive(env.workspaceId))) return;
    }
    const rules = await this.prisma.automationRule.findMany({
      where: { workspaceId: env.workspaceId, status: 'ACTIVE', engine: 'STUDIO_V1' },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    for (const rule of rules) {
      const version = rule.versions[0];
      if (!version?.definition || version.version !== rule.activeVersion) continue;
      const def = await this.definitionOf(version.id);
      const trigger = def.nodes.find((n) => n.kind === 'TRIGGER');
      const d = trigger && this.descriptor(trigger);
      if (!d?.sourceEvents?.includes(env.sourceEventType)) continue;
      // Loop guard: an event a rule's own step caused never starts that rule again (chain depth covers longer loops)
      if (env.originRuleId && env.originRuleId === rule.id) continue;
      const task =
        env.resource.type === 'task'
          ? await this.prisma.task.findFirst({
              where: { id: env.resource.id, workspaceId: env.workspaceId, deletedAt: null },
            })
          : null;
      const targetDeptId =
        task?.departmentId ?? (typeof data.departmentId === 'string' ? data.departmentId : null);
      const targetProjectId =
        task?.projectId ?? (typeof data.projectId === 'string' ? data.projectId : null);
      if (def.scope.type === 'PROJECT' && targetProjectId !== def.scope.id) continue;
      if (def.scope.type === 'DEPARTMENT' && targetDeptId !== def.scope.id) continue;
      await this.startRun({
        workspaceId: env.workspaceId,
        ruleId: rule.id,
        versionId: version.id,
        triggerKind: 'EVENT',
        executionKey: hashExecutionKey(version.id, env.sourceEventId),
        principalId: version.createdById,
        envelope: env,
        trigger: {
          ...this.taskVariables(task),
          ...this.attendanceVariables(env, data),
          ...domainVariables,
          'actor.id': env.actorId,
          'event.type': env.sourceEventType,
          'event.occurredAt': env.occurredAt,
        },
        event: { type: env.sourceEventType, data },
      });
    }
  }

  private attendanceVariables(env: AutomationEventEnvelope, data: JsonObject): JsonObject {
    const isAtt = env.sourceEventType.startsWith('attendance.');
    const isHrms = env.sourceEventType.startsWith('hrms.');
    if (!isAtt && !isHrms) return {};
    const prefix = isHrms ? 'hrms.' : 'attendance.';
    const out: JsonObject = {};
    for (const [k, v] of Object.entries(data)) {
      if (v !== undefined && typeof v !== 'object') {
        out[`${prefix}${k}`] = v;
        out[k] = v;
      }
    }
    return out;
  }

  taskVariables(task: Record<string, unknown> | null): JsonObject {
    if (!task) return {};
    const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : ((v as JsonValue) ?? null));
    return {
      'task.id': task.id as string,
      'task.key': (task.taskKey as string) ?? null,
      'task.title': (task.title as string) ?? null,
      'task.priority': (task.priority as string) ?? null,
      'task.statusId': (task.statusId as string) ?? null,
      'task.projectId': (task.projectId as string) ?? null,
      'task.departmentId': (task.departmentId as string) ?? null,
      'task.dueDate': iso(task.dueDate),
    };
  }

  // ---------------------------------------------------------------- step execution

  async executeStep(stepId: string, workerId: string): Promise<void> {
    assertNotSimulated('automation.executeStep');
    const step = await this.prisma.automationStepRun.findUnique({ where: { id: stepId } });
    if (!step || step.status !== 'RUNNING' || step.claimedBy !== workerId) return;
    const now = this.clock.now();
    try {
      await this.prisma.automationStepAttempt.create({
        data: { stepRunId: step.id, attemptNo: step.attemptCount, workerId, startedAt: now },
      });
    } catch (err) {
      if ((err as Prisma.PrismaClientKnownRequestError).code === 'P2002') return; // another worker owns this attempt
      throw err;
    }
    const run = await this.prisma.automationRun.findUniqueOrThrow({ where: { id: step.runId } });
    if (run.cancelRequestedAt || TERMINAL_RUN.includes(run.status)) {
      await this.finishAttempt(step, 'ABANDONED', 'RUN_CANCELLED');
      await this.prisma.automationStepRun.updateMany({
        where: { id: step.id, status: 'RUNNING' },
        data: { status: 'CANCELLED', claimedBy: null, finishedAt: now },
      });
      if (step.holdReference && step.billingState === 'HELD' && !step.providerDispatchedAt) {
        await this.wallet.release(step.holdReference, now);
        await this.prisma.automationStepRun.update({
          where: { id: step.id },
          data: { billingState: 'RELEASED' },
        });
      }
      return this.advance(run.id);
    }
    const def = await this.definitionOf(run.versionId);
    const node = def.nodes.find((n) => n.id === step.nodeId) as WorkflowNode;
    const d = this.descriptor(node);
    if (!d)
      return this.fail(
        step,
        'CAPABILITY_VERSION_UNAVAILABLE',
        `${node.capability.key}@${node.capability.version} is not registered.`,
        false,
      );

    try {
      await this.assertAuthority(run, d);
      await this.domainPack?.assertRunConsent(run.workspaceId, (run.context || {}) as JsonObject);
      // Part 7: availability, module/capability policy, channel policy and daily quotas, re-read per step
      const refusal = await this.governance?.stepRefusal(run.workspaceId, node, now);
      if (refusal)
        throw new StepFailure(
          refusal,
          'The automation policy does not allow this step now.',
          false,
        );
    } catch (err) {
      const code = err instanceof StepFailure ? err.code : 'AUTHORITY_REVOKED';
      return this.fail(step, code, redactError(err), false);
    }

    try {
      if (node.kind === 'CONDITION') return await this.runCondition(run, step, node);
      if (node.capability.key === FLOW_DELAY) return await this.runDelay(run, step, node);
      if (node.capability.key === FLOW_WAIT_EVENT || node.capability.key === FLOW_WAIT_APPROVAL)
        return await this.runWait(run, step, node);
      if (node.capability.key === FLOW_SUBWORKFLOW)
        return await this.runSubworkflow(run, step, node);
      return await this.runAction(run, step, node, d);
    } catch (err) {
      if (err instanceof StepFailure) return this.fail(step, err.code, err.message, err.retryable);
      this.logger.error(`Step ${step.id} failed: ${redactError(err)}`);
      return this.fail(step, 'STEP_ERROR', redactError(err), true);
    }
  }

  /** Re-checked before every dispatch, wake and retry: rule, principal, permissions, plan, capability state. */
  private async assertAuthority(run: AutomationRun, d: CapabilityDescriptor) {
    const rule = await this.prisma.automationRule.findUnique({ where: { id: run.ruleId } });
    if (!rule || rule.status !== 'ACTIVE' || rule.engine !== 'STUDIO_V1') {
      throw new StepFailure('RULE_INACTIVE', 'The automation is no longer active.', false);
    }
    try {
      await assertActiveWorkspacePrincipal(
        { prisma: this.prisma },
        run.workspaceId,
        run.principalId,
      );
    } catch {
      throw new StepFailure(
        'PRINCIPAL_REVOKED',
        'The person this automation acts for is no longer an active member.',
        false,
      );
    }
    for (const p of new Set([
      PermissionKey.AUTOMATION_MANAGE as string,
      ...d.requires.permissions,
    ])) {
      if (!(await this.authz.can(run.principalId, p, { workspaceId: run.workspaceId }))) {
        throw new StepFailure('AUTHORITY_REVOKED', `The acting person no longer has ${p}.`, false);
      }
    }
    const e = (await this.entitlements?.forWorkspace(run.workspaceId)) ?? null;
    if (
      e &&
      (e.access !== 'FULL' ||
        (d.requires.module &&
          !e.modules.has(d.requires.module) &&
          !e.modules.has(d.requires.module.toLowerCase())))
    ) {
      throw new StepFailure(
        'ENTITLEMENT_REVOKED',
        'The workspace plan no longer includes this.',
        false,
      );
    }
    const reasons = this.registry.staticUnavailability(d);
    if (reasons.length) throw new StepFailure('CAPABILITY_UNAVAILABLE', reasons.join(','), false);
  }

  // ---- conditions

  private async runCondition(run: AutomationRun, step: AutomationStepRun, node: WorkflowNode) {
    const task =
      run.resourceType === 'task' && run.resourceId
        ? await this.prisma.task.findFirst({
            where: { id: run.resourceId, workspaceId: run.workspaceId },
            include: { status: true, customValues: true, assignments: true },
          })
        : null;
    let passed: boolean;
    if (node.capability.key === EXPRESSION_CONDITION) {
      passed = evaluateExpression(node.config.expression, await this.scopeFor(run, task));
    } else {
      passed = task
        ? evaluateTaskFieldGroup(node.config, task as unknown as Record<string, unknown>)
        : false;
    }
    await this.complete(step, { port: passed ? 'true' : 'false', output: { passed } });
  }

  private async scopeFor(
    run: AutomationRun,
    task: Record<string, unknown> | null,
  ): Promise<EvaluationScope> {
    return buildEvaluationScope({
      context: (run.context || {}) as JsonObject,
      task,
      outputs: await this.outputs(run.id),
      now: this.clock.now(),
      calendar: await this.calendar(run.workspaceId),
    });
  }

  private async outputs(runId: string): Promise<Map<string, JsonObject>> {
    const steps = await this.prisma.automationStepRun.findMany({
      where: { runId, status: { in: ['SUCCEEDED', 'SKIPPED'] } },
      select: { nodeId: true, output: true },
    });
    return new Map(steps.map((s) => [s.nodeId, (isObj(s.output) ? s.output : {}) as JsonObject]));
  }

  async calendar(workspaceId: string): Promise<Calendar | null> {
    const [ws, cal, st] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }),
      this.prisma.workingCalendar.findFirst({ where: { workspaceId, userId: null } }),
      this.prisma.approvalSettings.findUnique({ where: { workspaceId } }),
    ]);
    if (!ws) return null;
    const arr = (raw: string | null | undefined, fallback: unknown[]) => {
      try {
        const v = JSON.parse(raw || '');
        return Array.isArray(v) ? v : fallback;
      } catch {
        return fallback;
      }
    };
    return {
      timezone: ws.timezone || 'UTC',
      workingDays: arr(cal?.workingDays, [1, 2, 3, 4, 5]).map(Number),
      holidays: arr(cal?.holidays, []).map(String),
      start: st?.businessStart || '09:00',
      end: st?.businessEnd || '18:00',
    };
  }

  /** Replaces `{{trigger.x}}` and `{{nodes.id.out}}` (shared with Testing Studio: `resolveVariables`). */
  private async resolveConfig(run: AutomationRun, config: JsonObject): Promise<JsonObject> {
    return resolveVariables(config, (run.context || {}) as JsonObject, await this.outputs(run.id));
  }

  // ---- flow

  private async runDelay(run: AutomationRun, step: AutomationStepRun, node: WorkflowNode) {
    const cfg = await this.resolveConfig(run, node.config);
    const now = this.clock.now();
    let fireAt: Date;
    if (cfg.until) {
      const t = Date.parse(String(cfg.until));
      if (Number.isNaN(t))
        throw new StepFailure('DELAY_UNTIL_INVALID', 'The wait-until time is not a date.', false);
      fireAt = new Date(t);
    } else {
      const seconds = Number(cfg.seconds);
      fireAt = cfg.businessHours
        ? addMinutes(
            now,
            Math.max(1, Math.ceil(seconds / 60)),
            await this.calendar(run.workspaceId),
          )
        : new Date(now.getTime() + seconds * 1000);
    }
    if (fireAt.getTime() > run.deadlineAt.getTime())
      throw new StepFailure('DELAY_PAST_DEADLINE', 'The wait ends after the run deadline.', false);
    if (fireAt.getTime() <= now.getTime())
      return this.complete(step, { output: { wokeAt: now.toISOString() } });
    await this.finishAttempt(step, 'SUCCEEDED');
    await this.prisma.automationStepRun.updateMany({
      where: { id: step.id, status: 'RUNNING' },
      data: {
        status: 'WAITING',
        waitKind: 'DELAY',
        dueAt: fireAt,
        waitSince: now,
        claimedBy: null,
        claimExpiresAt: null,
      },
    });
    await this.advance(run.id);
  }

  private async runWait(run: AutomationRun, step: AutomationStepRun, node: WorkflowNode) {
    if (!run.resourceId || !run.resourceType)
      throw new StepFailure(
        'WAIT_NEEDS_RECORD',
        'This run is not about a record to wait on.',
        false,
      );
    const approval = node.capability.key === FLOW_WAIT_APPROVAL;
    const key = approval
      ? `${run.workspaceId}|approval|task|${run.resourceId}`
      : `${run.workspaceId}|${String(node.config.eventType)}|${run.resourceType}|${run.resourceId}`;
    const now = this.clock.now();
    const since = step.dueAt ?? now;
    const timeout = node.runtime?.timeoutSeconds ?? RUNTIME_LIMITS.defaultRunSeconds;
    const deadline = new Date(Math.min(now.getTime() + timeout * 1000, run.deadlineAt.getTime()));
    await this.finishAttempt(step, 'SUCCEEDED');
    await this.prisma.automationStepRun.updateMany({
      where: { id: step.id, status: 'RUNNING' },
      data: {
        status: 'WAITING',
        waitKind: approval ? 'APPROVAL' : 'EVENT',
        waitKey: key,
        waitSince: since,
        waitDeadlineAt: deadline,
        claimedBy: null,
        claimExpiresAt: null,
      },
    });
    // The event may have arrived between the step becoming ready and now: look in the inbox (CAS keeps it once)
    const early = await this.prisma.automationEventInbox.findFirst({
      where: {
        workspaceId: run.workspaceId,
        occurredAt: { gte: since },
        envelope: { path: ['matchKeys'], array_contains: [key] },
      },
      orderBy: { occurredAt: 'asc' },
    });
    const waiting = await this.prisma.automationStepRun.findUniqueOrThrow({
      where: { id: step.id },
    });
    if (early && (await this.satisfy(waiting, early.eventId))) return;
    await this.advance(run.id);
  }

  private async runSubworkflow(run: AutomationRun, step: AutomationStepRun, node: WorkflowNode) {
    const ctx = (run.context || {}) as JsonObject;
    const depth = Number(ctx.subDepth || 0) + 1;
    if (depth > RUNTIME_LIMITS.maxSubworkflowDepth)
      throw new StepFailure(
        'SUBWORKFLOW_TOO_DEEP',
        'Automations call each other too deeply.',
        false,
      );
    const version = await this.prisma.automationRuleVersion.findFirst({
      where: {
        ruleId: String(node.config.ruleId),
        version: Number(node.config.version),
        rule: { workspaceId: run.workspaceId, engine: 'STUDIO_V1' },
      },
    });
    if (!version?.definition)
      throw new StepFailure(
        'SUBWORKFLOW_VERSION_MISSING',
        'The pinned automation version does not exist here.',
        false,
      );
    const now = this.clock.now();
    const resource =
      run.resourceType && run.resourceId ? { type: run.resourceType, id: run.resourceId } : null;
    const env = {
      ...this.syntheticEnvelope(
        run.workspaceId,
        'automation.subworkflow',
        `sub:${step.operationKey}`,
        resource,
        now,
      ),
      correlationId: run.correlationId,
      chainDepth: run.chainDepth,
    };
    const task =
      resource?.type === 'task'
        ? await this.prisma.task.findFirst({
            where: { id: resource.id, workspaceId: run.workspaceId },
          })
        : null;
    const { run: child } = await this.startRun({
      workspaceId: run.workspaceId,
      ruleId: version.ruleId,
      versionId: version.id,
      triggerKind: 'SUBWORKFLOW',
      executionKey: hashExecutionKey(version.id, `sub:${step.operationKey}`),
      principalId: run.principalId,
      envelope: env,
      trigger: this.taskVariables(task),
      parentRunId: run.id,
      parentStepId: step.id,
      subDepth: depth,
    });
    const timeout = node.runtime?.timeoutSeconds ?? RUNTIME_LIMITS.defaultRunSeconds;
    await this.finishAttempt(step, 'SUCCEEDED');
    await this.prisma.automationStepRun.updateMany({
      where: { id: step.id, status: 'RUNNING' },
      data: {
        status: 'WAITING',
        waitKind: 'SUBWORKFLOW',
        waitKey: `run:${child.id}`,
        waitSince: now,
        waitDeadlineAt: new Date(
          Math.min(now.getTime() + timeout * 1000, run.deadlineAt.getTime()),
        ),
        claimedBy: null,
        claimExpiresAt: null,
      },
    });
    const fresh = await this.prisma.automationRun.findUniqueOrThrow({ where: { id: child.id } });
    if (TERMINAL_RUN.includes(fresh.status))
      await this.finishSubworkflow({ stepId: step.id, run: fresh });
    else await this.advance(run.id);
  }

  // ---- actions and money

  private async runAction(
    run: AutomationRun,
    step: AutomationStepRun,
    node: WorkflowNode,
    d: CapabilityDescriptor,
  ) {
    const executor = this.executors.get(d.key, d.version);
    if (!executor)
      throw new StepFailure('EXECUTOR_MISSING', `${d.title} has no runtime executor.`, false);
    const ctx: StepContext = {
      workspaceId: run.workspaceId,
      runId: run.id,
      stepId: step.id,
      nodeId: node.id,
      operationKey: step.operationKey,
      principalId: run.principalId,
      resource:
        run.resourceType && run.resourceId ? { type: run.resourceType, id: run.resourceId } : null,
      input: await this.resolveConfig(run, node.config),
      chainDepth: run.chainDepth + 1,
      attempt: step.attemptCount,
      now: this.clock.now(),
    };

    // The provider may already have been called by a worker that stopped: reconcile, never blind re-send
    if (step.providerDispatchedAt) return this.reconcile(run, step, d, executor, ctx);

    const paid = d.billing.mode === 'PER_USE';
    let quantity = 1;
    if (paid) {
      quantity = Math.max(1, Math.floor(executor.quantity?.(ctx) ?? 1));
      const decision = await this.prepareCharge(run, step, d, quantity);
      if (!decision.ok)
        return this.applyFundsPolicy(run, step, node, decision.code, decision.detail);
      step = decision.step;
    }
    await this.prisma.automationStepRun.update({
      where: { id: step.id },
      data: { providerDispatchedAt: this.clock.now() },
    });
    await this.prisma.automationStepAttempt.updateMany({
      where: { stepRunId: step.id, attemptNo: step.attemptCount },
      data: { financialReference: step.holdReference },
    });
    step = { ...step, providerDispatchedAt: this.clock.now() };
    await this.dispatch(run, step, d, executor, ctx, quantity);
  }

  private async dispatch(
    run: AutomationRun,
    step: AutomationStepRun,
    d: CapabilityDescriptor,
    executor: StepExecutor,
    ctx: StepContext,
    quantity: number,
  ) {
    let result: StepResult;
    try {
      result = await runWithAutomationOrigin(
        {
          ruleId: run.ruleId,
          runId: run.id,
          chainDepth: run.chainDepth + 1,
          causationEventId:
            ((run.envelope as JsonObject | null)?.sourceEventId as string | undefined) ?? null,
        },
        () => executor.execute(ctx),
      );
    } catch (err) {
      if (err instanceof StepFailure) return this.definiteFailure(step, d, err);
      if (err instanceof OutcomeUnknownError || !executor.idempotentRetry) {
        if (
          !(err instanceof OutcomeUnknownError) &&
          err instanceof HttpException &&
          err.getStatus() < 500
        ) {
          const body = err.getResponse() as { code?: string };
          return this.definiteFailure(
            step,
            d,
            new StepFailure(body?.code || 'ACTION_REJECTED', err.message, false),
          );
        }
        return this.unknownOutcome(run, step, d, executor, ctx);
      }
      if (err instanceof HttpException && err.getStatus() < 500) {
        const body = err.getResponse() as { code?: string };
        return this.definiteFailure(
          step,
          d,
          new StepFailure(body?.code || 'ACTION_REJECTED', err.message, false),
        );
      }
      return this.definiteFailure(
        step,
        d,
        new StepFailure('PROVIDER_ERROR', redactError(err), true),
      );
    }
    await this.succeed(step, d, result, quantity);
  }

  private async reconcile(
    run: AutomationRun,
    step: AutomationStepRun,
    d: CapabilityDescriptor,
    executor: StepExecutor,
    ctx: StepContext,
  ) {
    const hold = step.holdReference ? await this.wallet.getHold(step.holdReference) : null;
    const quantity = hold?.quantity ?? 1;
    if (executor.lookupOutcome) {
      const seen = await executor.lookupOutcome(ctx).catch(() => ({ state: 'UNKNOWN' as const }));
      if (seen.state === 'SUCCEEDED') return this.succeed(step, d, seen.result, quantity);
      if (seen.state === 'FAILED')
        return this.definiteFailure(
          step,
          d,
          new StepFailure(seen.code, 'The provider reports the operation failed.', true),
        );
    }
    if (executor.idempotentRetry) return this.dispatch(run, step, d, executor, ctx, quantity);
    return this.holdForReview(step, 'OUTCOME_UNKNOWN');
  }

  private async unknownOutcome(
    run: AutomationRun,
    step: AutomationStepRun,
    d: CapabilityDescriptor,
    executor: StepExecutor,
    ctx: StepContext,
  ) {
    if (executor.lookupOutcome) {
      const seen = await executor.lookupOutcome(ctx).catch(() => ({ state: 'UNKNOWN' as const }));
      const hold = step.holdReference ? await this.wallet.getHold(step.holdReference) : null;
      if (seen.state === 'SUCCEEDED')
        return this.succeed(step, d, seen.result, hold?.quantity ?? 1);
      if (seen.state === 'FAILED')
        return this.definiteFailure(
          step,
          d,
          new StepFailure(seen.code, 'The provider reports the operation failed.', true),
        );
    }
    if (executor.idempotentRetry && step.attemptCount < step.maxAttempts) {
      return this.retryLater(step, 'OUTCOME_UNKNOWN', true);
    }
    return this.holdForReview(step, 'OUTCOME_UNKNOWN');
  }

  /** Quote and, for chargeable work, reserve. Free and included work never touches the wallet balance. */
  private async prepareCharge(
    run: AutomationRun,
    step: AutomationStepRun,
    d: CapabilityDescriptor,
    quantity: number,
  ): Promise<{ ok: true; step: AutomationStepRun } | { ok: false; code: string; detail: string }> {
    if (d.billing.mode !== 'PER_USE') return { ok: true, step };
    const meter = d.billing.meterKey;
    const now = this.clock.now();
    // Part 7: platform-wide emergency spending pause (a workspace pause is enforced by the wallet itself)
    const globalPause = await this.governance?.spendPausedGlobally();
    if (globalPause && !step.holdReference)
      return { ok: false, code: 'SPEND_PAUSED', detail: globalPause };
    if (step.holdReference) {
      const existing = await this.wallet.getHold(step.holdReference);
      if (existing?.status === 'HELD') return { ok: true, step };
    }
    let quote: Quote = await this.wallet.quote(run.workspaceId, meter, quantity, now);
    if (quote.kind === 'INCLUDED') {
      if (
        await this.wallet.consumeIncluded(run.workspaceId, meter, quantity, step.operationKey, now)
      ) {
        const s = await this.prisma.automationStepRun.update({
          where: { id: step.id },
          data: {
            billingState: 'INCLUDED',
            receipt: json({
              kind: 'INCLUDED',
              meterKey: meter,
              quantity,
              usageReference: `incl:${step.operationKey}`,
            }),
          },
        });
        return { ok: true, step: s };
      }
      quote = await this.wallet
        .quote(run.workspaceId, meter, quantity, now)
        .then((q) => (q.kind === 'INCLUDED' ? { ...q, kind: 'FREE' as const } : q));
      // Allowance was taken by a concurrent operation: price it as normal usage
      const rate = await this.prisma.usageRate.findUnique({ where: { metric: meter } });
      if (rate?.isActive && rate.amountMinor > 0) {
        quote = {
          ...quote,
          kind: 'CHARGEABLE',
          unitPriceMinor: rate.amountMinor,
          unitSize: rate.unitSize,
          amountMinor: Math.ceil((quantity * rate.amountMinor) / rate.unitSize),
          currency: rate.currency,
        };
      }
    }
    if (quote.kind === 'FREE') {
      const s = await this.prisma.automationStepRun.update({
        where: { id: step.id },
        data: { billingState: 'FREE', receipt: json({ kind: 'FREE', meterKey: meter, quantity }) },
      });
      return { ok: true, step: s };
    }
    const n = step.holdReference ? Number(step.holdReference.split('#')[1] || 1) + 1 : 1;
    const reference = `${step.operationKey}#${n}`;
    const r = await this.wallet.reserve(
      run.workspaceId,
      {
        reference,
        quote,
        scope: 'AUTOMATION',
        expiresAt: run.deadlineAt,
        metadata: {
          runId: run.id,
          stepId: step.id,
          nodeId: step.nodeId,
          ruleId: run.ruleId,
          operationKey: step.operationKey,
        },
      },
      now,
    );
    if (r.status === 'HELD' || (r.status === 'DUPLICATE' && r.hold.status === 'HELD')) {
      const s = await this.prisma.automationStepRun.update({
        where: { id: step.id },
        data: {
          billingState: 'HELD',
          holdReference: reference,
          receipt: json({
            kind: 'CHARGEABLE',
            holdReference: reference,
            amountMinor: quote.amountMinor,
            currency: r.hold.currency,
            quantity,
            unitPriceMinor: quote.unitPriceMinor,
            unitSize: quote.unitSize,
            priceVersion: quote.priceVersion,
          }),
        },
      });
      await this.syncBilling(run.id);
      await this.governance?.checkCostAlerts(run.workspaceId, now);
      return { ok: true, step: s };
    }
    if (r.hold)
      return { ok: false, code: 'HOLD_NOT_ACTIVE', detail: `Hold ${reference} is not active.` };
    const refused = r as { status: string; detail: string };
    return { ok: false, code: refused.status, detail: refused.detail };
  }

  private async applyFundsPolicy(
    run: AutomationRun,
    step: AutomationStepRun,
    node: WorkflowNode,
    code: string,
    detail: string,
  ) {
    // Node policy first, then the workspace default (Part 7), then PAUSE
    const policy =
      node.runtime?.onInsufficientFunds ??
      (await this.governance?.lowBalanceBehavior(run.workspaceId)) ??
      'PAUSE';
    await this.finishAttempt(step, 'FAILED', code, detail);
    if (policy === 'SKIP' && node.runtime?.optional) {
      return this.complete(step, { output: { skipped: true, reason: code } }, 'SKIPPED');
    }
    if (policy === 'FALLBACK')
      return this.complete(step, { port: 'fallback', output: { fallback: true, reason: code } });
    if (policy === 'BLOCK') return this.fail(step, code, detail, false, true);
    await this.prisma.automationStepRun.updateMany({
      where: { id: step.id, status: 'RUNNING' },
      data: {
        status: 'HELD',
        heldReason: code,
        claimedBy: null,
        claimExpiresAt: null,
      },
    });
    await this.prisma.automationRun.update({ where: { id: run.id }, data: { pausedReason: code } });
    await this.notifyFunds(run, code);
    await this.advance(run.id);
  }

  /** Tells the workspace owner once per day and reason; repeated pauses dedupe on the occurrence key. */
  private async notifyFunds(run: AutomationRun, code: string) {
    const day = this.clock.now().toISOString().slice(0, 10);
    await this.metering?.notifyOwner(
      run.workspaceId,
      'LOW_BALANCE',
      'Automations paused: funds or budget needed',
      `Paid automation steps are paused (${code}). Add credits or change the automation budget, then resume the runs.`,
      `automation-funds:${run.workspaceId}:${day}:${code}`,
    );
  }

  private async succeed(
    step: AutomationStepRun,
    d: CapabilityDescriptor,
    result: StepResult,
    quantity: number,
  ) {
    const usage = Math.max(0, Math.floor(result.usageQuantity ?? quantity));
    let billingState = step.billingState;
    let receipt = (step.receipt || null) as JsonObject | null;
    if (d.billing.mode === 'PER_USE') {
      const meter = d.billing.meterKey;
      if (step.billingState === 'HELD' && step.holdReference) {
        const c = await this.wallet.commit(step.holdReference, usage, this.clock.now());
        if (c.status === 'COMMITTED' || c.status === 'DUPLICATE' || c.status === 'RELEASED') {
          billingState = c.hold?.status === 'RELEASED' ? 'RELEASED' : 'COMMITTED';
          receipt = {
            ...(receipt || {}),
            committedMinor: c.hold?.committedMinor ?? 0,
            settledAt: c.hold?.settledAt?.toISOString() ?? null,
            walletReferences: `hold:${step.holdReference}:*`,
          };
        } else {
          billingState = 'REVIEW';
          receipt = { ...(receipt || {}), settlementProblem: c.status };
        }
        await this.wallet.recordUsage(
          step.workspaceId,
          meter,
          Math.max(usage, 1),
          step.operationKey,
          this.clock.now(),
        );
      } else if (step.billingState === 'FREE') {
        await this.wallet.recordUsage(
          step.workspaceId,
          meter,
          Math.max(usage, 1),
          step.operationKey,
          this.clock.now(),
        );
      }
    }
    await this.prisma.automationStepRun.update({
      where: { id: step.id },
      data: {
        billingState,
        receipt: receipt ? json(receipt) : Prisma.DbNull,
        providerOperationId: result.providerOperationId ?? null,
      },
    });
    await this.prisma.automationStepAttempt.updateMany({
      where: { stepRunId: step.id, attemptNo: step.attemptCount },
      data: { providerOperationId: result.providerOperationId ?? null },
    });
    await this.complete(
      { ...step, billingState },
      { port: result.port, output: result.output ?? {} },
    );
  }

  private async definiteFailure(step: AutomationStepRun, d: CapabilityDescriptor, f: StepFailure) {
    if (d.billing.mode === 'PER_USE' && step.billingState === 'HELD' && step.holdReference) {
      const now = this.clock.now();
      const c =
        f.incurredQuantity > 0
          ? await this.wallet.commit(step.holdReference, f.incurredQuantity, now)
          : await this.wallet.release(step.holdReference, now);
      await this.prisma.automationStepRun.update({
        where: { id: step.id },
        data: { billingState: c.hold?.status === 'COMMITTED' ? 'COMMITTED' : 'RELEASED' },
      });
    }
    await this.prisma.automationStepRun.update({
      where: { id: step.id },
      data: { providerDispatchedAt: null },
    });
    return this.fail({ ...step, providerDispatchedAt: null }, f.code, f.message, f.retryable);
  }

  private async holdForReview(step: AutomationStepRun, reason: string) {
    if (step.holdReference) {
      await this.wallet.extendHold(
        step.holdReference,
        new Date(this.clock.now().getTime() + RUNTIME_LIMITS.reviewHoldSeconds * 1000),
      );
    }
    await this.finishAttempt(step, 'UNKNOWN', reason);
    await this.prisma.automationStepRun.updateMany({
      where: { id: step.id, status: 'RUNNING' },
      data: {
        status: 'HELD',
        heldReason: reason,
        claimedBy: null,
        claimExpiresAt: null,
        ...(step.holdReference ? { billingState: 'REVIEW' } : {}),
      },
    });
    await this.prisma.automationRun.update({
      where: { id: step.runId },
      data: { pausedReason: reason },
    });
    await this.advance(step.runId);
  }

  private async retryLater(step: AutomationStepRun, code: string, keepDispatch = false) {
    const dueAt = new Date(this.clock.now().getTime() + backoffMs(step.attemptCount));
    await this.finishAttempt(step, 'RETRY', code);
    await this.prisma.automationStepRun.updateMany({
      where: { id: step.id, status: 'RUNNING' },
      data: {
        status: 'READY',
        dueAt,
        claimedBy: null,
        claimExpiresAt: null,
        failureCode: code,
        ...(keepDispatch ? {} : { providerDispatchedAt: null }),
      },
    });
    await this.syncBilling(step.runId);
  }

  private async fail(
    step: AutomationStepRun,
    code: string,
    detail: string,
    retryable: boolean,
    finalOnly = false,
  ) {
    if (retryable && !finalOnly && step.attemptCount < step.maxAttempts)
      return this.retryLater(step, code);
    if (!finalOnly) await this.finishAttempt(step, 'FAILED', code, detail);
    await this.prisma.automationStepRun.updateMany({
      where: { id: step.id, status: { in: ['RUNNING', 'READY'] } },
      data: {
        status: retryable ? 'DEAD_LETTER' : 'FAILED',
        failureCode: code,
        claimedBy: null,
        claimExpiresAt: null,
        finishedAt: this.clock.now(),
      },
    });
    await this.prisma.automationRun.update({
      where: { id: step.runId },
      data: { failureCode: code },
    });
    await this.advance(step.runId);
  }

  private async complete(
    step: AutomationStepRun,
    r: { port?: string; output?: JsonObject },
    status: 'SUCCEEDED' | 'SKIPPED' = 'SUCCEEDED',
  ) {
    await this.finishAttempt(step, 'SUCCEEDED');
    await this.prisma.automationStepRun.updateMany({
      where: { id: step.id, status: 'RUNNING' },
      data: {
        status,
        takenPort: r.port ?? 'next',
        output: json(redact(r.output ?? {})),
        claimedBy: null,
        claimExpiresAt: null,
        finishedAt: this.clock.now(),
        failureCode: null,
      },
    });
    await this.advance(step.runId);
  }

  private async finishAttempt(
    step: AutomationStepRun,
    outcome: string,
    code?: string,
    detail?: string,
  ) {
    await this.prisma.automationStepAttempt.updateMany({
      where: { stepRunId: step.id, attemptNo: step.attemptCount, outcome: 'RUNNING' },
      data: {
        outcome,
        errorCode: code ?? null,
        errorDetail: detail ? redact(detail) : null,
        finishedAt: this.clock.now(),
      },
    });
  }

  private async syncBilling(runId: string) {
    const steps = await this.prisma.automationStepRun.findMany({
      where: { runId },
      select: { billingState: true },
    });
    await this.prisma.automationRun.update({
      where: { id: runId },
      data: { billingStatus: this.billingStatusOf(steps) },
    });
  }

  // ---------------------------------------------------------------- commands

  private async runFor(userId: string, runId: string, permission: PermissionKey) {
    const run = await this.prisma.automationRun.findUnique({ where: { id: runId } });
    if (!run)
      throw new NotFoundException({ code: 'AUTOMATION_RUN_NOT_FOUND', message: 'Run not found.' });
    await this.authz.assertPermission(userId, permission, { workspaceId: run.workspaceId });
    return run;
  }

  private async cancelChildRun(childRunId: string) {
    const child = await this.prisma.automationRun.findUnique({ where: { id: childRunId } });
    if (!child || TERMINAL_RUN.includes(child.status)) return;
    const now = this.clock.now();
    await this.prisma.automationRun.update({
      where: { id: child.id },
      data: { cancelRequestedAt: now },
    });
    const open = await this.prisma.automationStepRun.findMany({
      where: { runId: child.id, status: { in: ['PENDING', 'READY', 'WAITING', 'HELD'] } },
    });
    for (const s of open) {
      if (s.status === 'WAITING' && s.waitKind === 'SUBWORKFLOW' && s.waitKey?.startsWith('run:')) {
        await this.cancelChildRun(s.waitKey.slice(4));
      }
      await this.closeStep(s, 'CANCELLED', 'RUN_CANCELLED', now);
    }
    await this.advance(child.id);
  }

  async cancelRun(userId: string, runId: string) {
    const run = await this.runFor(userId, runId, PermissionKey.AUTOMATION_MANAGE);
    if (TERMINAL_RUN.includes(run.status))
      throw new ConflictException({
        code: 'AUTOMATION_RUN_FINISHED',
        message: 'The run has already finished.',
      });
    const now = this.clock.now();
    await this.prisma.automationRun.update({
      where: { id: run.id },
      data: { cancelRequestedAt: now, cancelledById: userId },
    });
    const open = await this.prisma.automationStepRun.findMany({
      where: { runId: run.id, status: { in: ['PENDING', 'READY', 'WAITING', 'HELD'] } },
    });
    for (const s of open) {
      if (s.status === 'WAITING' && s.waitKind === 'SUBWORKFLOW' && s.waitKey?.startsWith('run:')) {
        await this.cancelChildRun(s.waitKey.slice(4));
      }
      await this.closeStep(s, 'CANCELLED', 'RUN_CANCELLED', now);
    }
    await this.advance(run.id);
    return this.getRun(userId, run.id);
  }

  /** Resumes a run paused for funds after re-checking authority, spending pause, budget and funds. */
  async resumeRun(userId: string, runId: string) {
    const run = await this.runFor(userId, runId, PermissionKey.AUTOMATION_MANAGE);
    if (run.status !== 'PAUSED')
      throw new ConflictException({
        code: 'AUTOMATION_RUN_NOT_PAUSED',
        message: 'The run is not paused.',
      });
    const held = await this.prisma.automationStepRun.findMany({
      where: { runId: run.id, status: 'HELD' },
    });
    if (held.some((s) => !FUNDS_CODES.includes(s.heldReason || ''))) {
      throw new ConflictException({
        code: 'AUTOMATION_REVIEW_REQUIRED',
        message: 'A step needs its outcome confirmed before the run can continue.',
      });
    }
    const def = await this.definitionOf(run.versionId);
    for (const s of held) {
      const node = def.nodes.find((n) => n.id === s.nodeId) as WorkflowNode;
      const d = this.descriptor(node);
      if (!d) continue;
      try {
        await this.assertAuthority(run, d);
      } catch (err) {
        throw new ForbiddenException({
          code: err instanceof StepFailure ? err.code : 'AUTHORITY_REVOKED',
          message: (err as Error).message,
        });
      }
      if (d.billing.mode === 'PER_USE') {
        const control = await this.wallet.getControl(run.workspaceId, 'AUTOMATION');
        if (control.paused)
          throw new ConflictException({
            code: 'SPEND_PAUSED',
            message: 'Automation spending is paused.',
          });
        const q = await this.wallet.quote(run.workspaceId, d.billing.meterKey, 1, this.clock.now());
        if (
          q.kind === 'CHARGEABLE' &&
          (await this.wallet.available(run.workspaceId)) < q.amountMinor
        ) {
          throw new ConflictException({
            code: 'INSUFFICIENT_FUNDS',
            message: 'The wallet still does not hold enough.',
          });
        }
      }
    }
    const now = this.clock.now();
    // A pause for funds does not use up the step's attempts (capped at the schema maximum of 10)
    await this.prisma.automationStepRun.updateMany({
      where: { runId: run.id, status: 'HELD', maxAttempts: { lt: 10 } },
      data: { maxAttempts: { increment: 1 } },
    });
    await this.prisma.automationStepRun.updateMany({
      where: { runId: run.id, status: 'HELD' },
      data: { status: 'READY', dueAt: now, heldReason: null },
    });
    await this.prisma.automationRun.update({
      where: { id: run.id },
      data: { status: 'RUNNING', pausedReason: null },
    });
    return this.getRun(userId, run.id);
  }

  /** Dead-letter recovery: one more attempt for a failed step, and the run continues from there. */
  async retryStep(userId: string, runId: string, stepId: string) {
    const run = await this.runFor(userId, runId, PermissionKey.AUTOMATION_MANAGE);
    const step = await this.prisma.automationStepRun.findFirst({ where: { id: stepId, runId } });
    if (!step || !['DEAD_LETTER', 'FAILED'].includes(step.status)) {
      throw new ConflictException({
        code: 'AUTOMATION_STEP_NOT_RETRYABLE',
        message: 'Only a failed step can be retried.',
      });
    }
    if (step.attemptCount >= 10) {
      throw new ConflictException({
        code: 'AUTOMATION_STEP_ATTEMPTS_EXHAUSTED',
        message: 'This step has used all 10 attempts.',
      });
    }
    if (['CANCELLED', 'EXPIRED'].includes(run.status))
      throw new ConflictException({
        code: 'AUTOMATION_RUN_FINISHED',
        message: 'The run was stopped.',
      });
    const now = this.clock.now();
    await this.prisma.$transaction([
      this.prisma.automationStepRun.update({
        where: { id: step.id },
        data: {
          status: 'READY',
          dueAt: now,
          maxAttempts: Math.min(10, step.attemptCount + 1),
          providerDispatchedAt: null,
          failureCode: null,
          finishedAt: null,
        },
      }),
      this.prisma.automationStepRun.updateMany({
        where: { runId, status: 'CANCELLED', failureCode: 'RUN_FAILED' },
        data: { status: 'PENDING', failureCode: null, finishedAt: null },
      }),
      this.prisma.automationRun.update({
        where: { id: runId },
        data: { status: 'RUNNING', failureCode: null, finishedAt: null },
      }),
    ]);
    await this.advance(runId);
    return this.getRun(userId, runId);
  }

  /** Confirms what happened to an operation whose provider outcome was unknown; settles or releases the hold. */
  async resolveStep(
    userId: string,
    runId: string,
    stepId: string,
    outcome: 'SUCCEEDED' | 'FAILED',
  ) {
    const run = await this.runFor(userId, runId, PermissionKey.AUTOMATION_MANAGE);
    await this.authz.assertPermission(userId, PermissionKey.BILLING_MANAGE, {
      workspaceId: run.workspaceId,
    });
    const step = await this.prisma.automationStepRun.findFirst({
      where: { id: stepId, runId, status: 'HELD', heldReason: 'OUTCOME_UNKNOWN' },
    });
    if (!step)
      throw new ConflictException({
        code: 'AUTOMATION_STEP_NOT_IN_REVIEW',
        message: 'This step is not waiting for review.',
      });
    const now = this.clock.now();
    let billingState = step.billingState;
    if (step.holdReference) {
      const hold = await this.wallet.getHold(step.holdReference);
      const c =
        outcome === 'SUCCEEDED'
          ? await this.wallet.commit(step.holdReference, hold?.quantity ?? 1, now)
          : await this.wallet.release(step.holdReference, now);
      billingState =
        c.hold?.status === 'COMMITTED'
          ? 'COMMITTED'
          : c.hold?.status === 'RELEASED'
            ? 'RELEASED'
            : 'REVIEW';
    }
    if (outcome === 'SUCCEEDED') {
      await this.prisma.automationStepRun.update({
        where: { id: step.id },
        data: {
          status: 'SUCCEEDED',
          takenPort: 'next',
          heldReason: null,
          billingState,
          finishedAt: now,
          output: json({ confirmedBy: userId }),
        },
      });
    } else {
      const again = step.attemptCount < step.maxAttempts;
      await this.prisma.automationStepRun.update({
        where: { id: step.id },
        data: again
          ? {
              status: 'READY',
              dueAt: now,
              heldReason: null,
              providerDispatchedAt: null,
              billingState,
            }
          : {
              status: 'DEAD_LETTER',
              heldReason: null,
              providerDispatchedAt: null,
              billingState,
              failureCode: 'PROVIDER_FAILED',
              finishedAt: now,
            },
      });
    }
    await this.prisma.automationRun.update({
      where: { id: runId },
      data: { status: 'RUNNING', pausedReason: null },
    });
    await this.advance(runId);
    return this.getRun(userId, runId);
  }

  async getRun(userId: string, runId: string) {
    const run = await this.runFor(userId, runId, PermissionKey.AUTOMATION_READ);
    const steps = await this.prisma.automationStepRun.findMany({
      where: { runId },
      orderBy: { createdAt: 'asc' },
      include: { attempts: { orderBy: { attemptNo: 'asc' } } },
    });
    // Hold references, receipts and ledger references are financial detail: billing.view only (Part 6)
    const money = await this.authz.can(userId, PermissionKey.BILLING_VIEW, {
      workspaceId: run.workspaceId,
    });
    // Part 7: ledger rows of this run's holds, as links (billing.view only)
    const refs = steps.map((s) => s.holdReference).filter((r): r is string => Boolean(r));
    const ledger =
      money && refs.length
        ? await this.prisma.walletTransaction.findMany({
            where: {
              workspaceId: run.workspaceId,
              OR: refs.map((r) => ({ reference: { startsWith: `hold:${r}:` } })),
            },
            select: {
              id: true,
              reference: true,
              direction: true,
              amountMinor: true,
              createdAt: true,
            },
          })
        : [];
    const principal = await this.prisma.user.findUnique({
      where: { id: run.principalId },
      select: { displayName: true },
    });
    return {
      id: run.id,
      workspaceId: run.workspaceId,
      ruleId: run.ruleId,
      versionId: run.versionId,
      triggerKind: run.triggerKind,
      sourceEventId: run.sourceEventId,
      resource: run.resourceType ? { type: run.resourceType, id: run.resourceId } : null,
      principalId: run.principalId,
      ranAs: { userId: run.principalId, name: principal?.displayName ?? null },
      execution: {
        status: run.status,
        pausedReason: run.pausedReason,
        failureCode: run.failureCode,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        deadlineAt: run.deadlineAt,
        cancelRequestedAt: run.cancelRequestedAt,
      },
      billing: { status: run.billingStatus },
      correlationId: run.correlationId,
      steps: steps.map((s) => ({
        id: s.id,
        nodeId: s.nodeId,
        capability: `${s.capabilityKey}@${s.capabilityVersion}`,
        status: s.status,
        takenPort: s.takenPort,
        heldReason: s.heldReason,
        failureCode: s.failureCode,
        startedAt: s.attempts[0]?.startedAt ?? null,
        finishedAt: s.finishedAt,
        durationMs:
          s.attempts[0]?.startedAt && s.finishedAt
            ? s.finishedAt.getTime() - s.attempts[0].startedAt.getTime()
            : null,
        retries: Math.max(0, s.attempts.length - 1),
        transactions: money
          ? ledger
              .filter((t) => s.holdReference && t.reference.startsWith(`hold:${s.holdReference}:`))
              .map((t) => ({
                id: t.id,
                direction: t.direction,
                amountMinor: t.amountMinor,
                at: t.createdAt,
                link: `/billing?transaction=${t.id}`,
              }))
          : [],
        attempts: s.attempts.map((a) => ({
          startedAt: a.startedAt,
          finishedAt: a.finishedAt,
          no: a.attemptNo,
          outcome: a.outcome,
          errorCode: a.errorCode,
          financialReference: money ? a.financialReference : null,
          providerOperationId: a.providerOperationId,
        })),
        dueAt: s.dueAt,
        waitKind: s.waitKind,
        waitDeadlineAt: s.waitDeadlineAt,
        operationKey: s.operationKey,
        billing: money
          ? { state: s.billingState, holdReference: s.holdReference, receipt: s.receipt }
          : { state: s.billingState, holdReference: null, receipt: null },
        output: s.output,
      })),
    };
  }

  async listRuns(
    userId: string,
    workspaceId: string,
    q: { ruleId?: string; status?: string; limit?: number },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, { workspaceId });
    const runs = await this.prisma.automationRun.findMany({
      where: {
        workspaceId,
        ...(q.ruleId ? { ruleId: q.ruleId } : {}),
        ...(q.status ? { status: q.status } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(q.limit || 50, 1), 200),
    });
    return runs.map((r) => ({
      id: r.id,
      ruleId: r.ruleId,
      versionId: r.versionId,
      triggerKind: r.triggerKind,
      status: r.status,
      billingStatus: r.billingStatus,
      pausedReason: r.pausedReason,
      failureCode: r.failureCode,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
    }));
  }
}
