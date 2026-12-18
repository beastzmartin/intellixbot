import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { OutboxService } from '../../events/services/outbox.service';
import { DomainEvent } from '../../events/interfaces/domain-event.interface';
import { runWithAutomationOrigin } from '../../events/automation-origin.context';
import { isSimulated } from '../../../common/simulation/simulation-guard';
import { TRIGGERS, TriggerDef, actionByKey, triggerByKey } from '../domain/catalog';
import {
  LIMITS,
  RuleDefinition,
  evaluateConditions,
  normalizeDefinition,
} from '../domain/definition';
import { nextFireAt } from '../domain/schedule';
import { AutomationContextService } from './automation-context.service';
import {
  AutomationActionsService,
  OutcomeUnknownError,
  actionErrorMessage,
  isPermanent,
} from './automation-actions.service';
import { AutomationPolicyService } from './automation-policy.service';
import { EntitlementsService, WorkspaceEntitlements } from '../../saas/core/entitlements.service';
import { isIdempotentIntegrationAction } from '../domain/registry';
import {
  recordWorkerTelemetry,
  sanitizeWorkerError,
} from '../../../core/database/worker-lease.util';

/** Actions safe to repeat when a worker died mid-action: they look up their own earlier result or are no-ops. */
const IDEMPOTENT_ACTIONS = new Set([
  'task.create',
  'task.create_subtask',
  'task.set_status',
  'task.set_priority',
  'task.set_due_date',
  'task.assign',
  'notify.in_app',
  'notify.email',
  'notify.whatsapp',
  'flow.wait',
  'flow.stop',
]);
const safeToRepeat = (key: string) =>
  IDEMPOTENT_ACTIONS.has(key) || isIdempotentIntegrationAction(key);
const MONTH = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const ACTION_TIMEOUT_MS = 30_000;
const LEASE_MS = 120_000;
const SWEEP_MS = 15 * 60_000;
const TERMINAL = ['SUCCEEDED', 'SKIPPED', 'PARTIAL', 'FAILED', 'CANCELLED'];
/** UTC wall time for `timestamp without time zone` columns (same convention as the central wallet). */
const utc = (d: Date) => Prisma.sql`${d.toISOString()}::timestamp`;

/** Domain event → trigger keys. `task.updated` and `idea.changed` are narrowed by what changed. */
export function triggersForEvent(e: Pick<DomainEvent, 'eventType' | 'data'>): TriggerDef[] {
  const data = (e.data || {}) as Record<string, unknown>;
  const changed = Array.isArray(data.changedFields) ? data.changedFields.map(String) : [];
  const keys = new Set<string>([e.eventType]);
  if (e.eventType === 'task.updated') for (const f of changed) keys.add(`task.updated:${f}`);
  if (e.eventType === 'idea.changed' && typeof data.action === 'string')
    keys.add(`idea.changed:${data.action}`);
  return TRIGGERS.filter(
    (t) => t.availability.state === 'AVAILABLE' && t.events.some((ev) => keys.has(ev)),
  );
}

/** Field keys an event says changed, for the "has changed" operator. */
export function changedFieldsOf(e: Pick<DomainEvent, 'eventType' | 'data'>): Set<string> {
  const data = (e.data || {}) as Record<string, unknown>;
  const map: Record<string, string[]> = {
    title: ['task.title'],
    priority: ['task.priority'],
    statusId: ['task.status', 'task.statusCategory'],
    dueDate: ['task.dueDate'],
    departmentId: ['task.departmentId'],
    assignees: ['task.assigneeIds'],
  };
  const out = new Set<string>();
  for (const f of Array.isArray(data.changedFields) ? data.changedFields.map(String) : [])
    (map[f] || []).forEach((k) => out.add(k));
  if (e.eventType === 'task.status.changed' || e.eventType === 'task.completed')
    ['task.status', 'task.statusCategory'].forEach((k) => out.add(k));
  if (e.eventType === 'task.assignee.added' || e.eventType === 'task.assignee.removed')
    out.add('task.assigneeIds');
  return out;
}

export interface EnqueueInput {
  dedupeKey: string;
  resourceId: string | null;
  eventId?: string | null;
  changed?: Set<string>;
  chainDepth?: number;
  causationEventId?: string | null;
  correlationId?: string | null;
  /** Values carried by the trigger itself (incoming webhook fields) */
  extraVars?: Record<string, unknown>;
  /** Rules that caused the event, for cycle detection */
  ruleChain?: string[];
}

type RuleRow = {
  id: string;
  workspaceId: string;
  name: string;
  status: string;
  ownerId: string;
  publishedVersionId: string | null;
};

/**
 * Quick Rules runtime (DEC-301). Events and sweeps create runs; a polling worker executes them.
 *   event → rules with that trigger → conditions (on fresh data) → run row (unique per rule + occurrence) → worker
 * Every run is persisted before anything happens, so a restart resumes it. Leases (FOR UPDATE SKIP LOCKED) keep two
 * workers off the same run. Completed actions are never repeated; an action that may or may not have happened is
 * marked UNKNOWN and needs a person to check it, unless it is safe to repeat.
 */
@Injectable()
export class AutomationRuntimeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutomationRuntimeService.name);
  private readonly workerId = `${process.pid}:${randomUUID().slice(0, 8)}`;
  private timers: NodeJS.Timeout[] = [];
  private working = false;
  private sweeping = false;
  /** Overridable in tests */
  now = () => new Date();

  constructor(
    private readonly prisma: PrismaService,
    private readonly context: AutomationContextService,
    private readonly actions: AutomationActionsService,
    private readonly policy: AutomationPolicyService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly entitlements?: EntitlementsService,
  ) {}

  onModuleInit() {
    this.outbox?.subscribe('*', (e) => this.onEvent(e));
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return;
    const work = setInterval(
      () => void this.workOnce().catch((e) => this.logger.warn(`Automation worker: ${e?.message}`)),
      5_000,
    );
    const sweep = setInterval(
      () => void this.sweepOnce().catch((e) => this.logger.warn(`Automation sweep: ${e?.message}`)),
      60_000,
    );
    work.unref?.();
    sweep.unref?.();
    this.timers.push(work, sweep);
  }

  onModuleDestroy() {
    this.timers.forEach(clearInterval);
    this.timers = [];
  }

  // ------------------------------------------------------------------------------------------ entitlement helpers

  private requiredEntitlementsForRule(
    trig?: Pick<TriggerDef, 'key' | 'module'> | null,
    def?: RuleDefinition | null,
  ): { modules: string[]; requiresPremium: boolean } {
    const mods = new Set<string>(['automation']);
    let requiresPremium = false;

    const mapModule = (m?: string | null) => {
      if (m === 'Tasks') mods.add('tasks');
      else if (m === 'Ideas') mods.add('ideas');
      else if (m === 'Approvals') mods.add('approvals');
      else if (m === 'Integrations') {
        mods.add('integrations');
        requiresPremium = true;
      }
    };

    if (trig) {
      mapModule(trig.module);
      if (trig.key === 'webhook.received') {
        mods.add('integrations');
        requiresPremium = true;
      }
    }

    for (const action of def?.actions || []) {
      const ad = actionByKey.get(action.key);
      mapModule(ad?.module);
      if (action.key === 'webhook.send') {
        mods.add('integrations');
        requiresPremium = true;
      }
      if (action.key === 'notify.email' || action.key === 'notify.whatsapp') {
        mods.add('integrations');
      }
      if (action.key === 'task.complete_checklist') {
        mods.add('checklists');
      }
    }

    return { modules: Array.from(mods), requiresPremium };
  }

  /**
   * Validates workspace active state, subscription access, and required module entitlements.
   * Returns a human-readable refusal reason when disabled, or null when allowed.
   */
  private async checkWorkspaceAutomationEligibility(
    workspaceId: string,
    trig?: Pick<TriggerDef, 'key' | 'module'> | null,
    def?: RuleDefinition | null,
  ): Promise<string | null> {
    if (typeof (this.prisma as any).workspace?.findUnique === 'function') {
      const ws = await (this.prisma as any).workspace
        .findUnique({ where: { id: workspaceId }, select: { status: true, deletedAt: true } })
        .catch(() => null);
      if (ws && (ws.deletedAt || ws.status !== 'ACTIVE')) {
        return `Workspace is ${ws.deletedAt ? 'deleted' : String(ws.status).toLowerCase()} and cannot execute automations.`;
      }
    }

    if (!this.entitlements) return null;
    const ent: WorkspaceEntitlements | null = await this.entitlements
      .forWorkspace(workspaceId)
      .catch(() => null);
    if (!ent) return null;

    if (ent.access && ent.access !== 'FULL') {
      return ent.access === 'BLOCKED'
        ? 'Workspace is suspended; automations cannot execute.'
        : 'Workspace subscription is read-only; automations cannot execute.';
    }

    const req = this.requiredEntitlementsForRule(trig, def);
    if (ent.modules instanceof Set) {
      for (const mod of req.modules) {
        if (!ent.modules.has(mod)) {
          return `Required module "${mod}" is not enabled for this workspace.`;
        }
      }
    }
    if (req.requiresPremium && ent.limits?.automation_premium === 0) {
      return 'Webhooks and integrations are not included in this workspace plan.';
    }

    return null;
  }

  // ------------------------------------------------------------------------------------------ intake

  async onEvent(e: DomainEvent): Promise<void> {
    if (isSimulated() || !e?.workspaceId) return;
    const triggers = triggersForEvent(e);
    if (!triggers.length) return;
    const baseBlocked = await this.checkWorkspaceAutomationEligibility(e.workspaceId);
    if (baseBlocked) return;
    const data = (e.data || {}) as Record<string, unknown>;
    const depth = Number.isInteger(data._chainDepth) ? (data._chainDepth as number) : 0;
    if (depth >= LIMITS.maxChainDepth) {
      this.logger.warn(
        `Automation chain depth ${depth} reached for ${e.eventType} ${e.resourceId}; no rules run.`,
      );
      return;
    }
    const rules = await this.prisma.automationRule.findMany({
      where: {
        workspaceId: e.workspaceId,
        status: 'ACTIVE',
        triggerKey: { in: triggers.map((t) => t.key) },
        publishedVersionId: { not: null },
      },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        status: true,
        ownerId: true,
        publishedVersionId: true,
        triggerKey: true,
      },
    });
    for (const rule of rules) {
      // A rule never reacts to what its own run did, nor to anything further down a chain it started (A → B → A)
      const chain = Array.isArray(data._ruleChain) ? (data._ruleChain as string[]) : [];
      if (data._originRuleId === rule.id || chain.includes(rule.id)) continue;
      const trig = triggerByKey.get(rule.triggerKey as string)!;
      await this.enqueue(rule, trig, {
        dedupeKey: `event:${e.eventId}`,
        resourceId: e.resourceId,
        eventId: e.eventId,
        changed: changedFieldsOf(e),
        chainDepth: depth,
        causationEventId: e.eventId,
        correlationId: (data._correlationId as string) || e.correlationId || e.eventId,
        ruleChain: chain,
      }).catch((err) =>
        this.logger.warn(`Rule ${rule.id} could not start for ${e.eventType}: ${err?.message}`),
      );
    }
  }

  /** Creates the run (or does nothing for a duplicate occurrence). Returns the run id when one was created. */
  async enqueue(rule: RuleRow, trig: TriggerDef, input: EnqueueInput): Promise<string | null> {
    if (!rule.publishedVersionId) return null;
    const version = await this.prisma.automationRuleVersion.findUnique({
      where: { id: rule.publishedVersionId },
    });
    if (!version) return null;
    const def = normalizeDefinition(version.definition);
    const now = this.now();
    const base = {
      workspaceId: rule.workspaceId,
      ruleId: rule.id,
      versionId: version.id,
      dedupeKey: input.dedupeKey,
      triggerKey: trig.key,
      triggerEventId: input.eventId ?? null,
      resourceType: trig.resourceType === 'none' ? null : trig.resourceType,
      resourceId: input.resourceId,
      correlationId: input.correlationId || randomUUID(),
      causationEventId: input.causationEventId ?? null,
      chainDepth: input.chainDepth ?? 0,
    };
    const skip = (reason: string, extra: Partial<Prisma.AutomationRunUncheckedCreateInput> = {}) =>
      this.createRun(
        { ...base, status: 'SKIPPED', error: reason, finishedAt: now, ...extra },
        def,
        false,
      );

    // Avoid consuming quota or evaluating when this exact occurrence was already recorded
    if (typeof (this.prisma.automationRun as any).findFirst === 'function') {
      const existingDup = await this.prisma.automationRun
        .findFirst({ where: { ruleId: rule.id, dedupeKey: input.dedupeKey }, select: { id: true } })
        .catch(() => null);
      if (existingDup) return null;
    }

    const entitlementError = await this.checkWorkspaceAutomationEligibility(rule.workspaceId, trig, def);
    if (entitlementError) {
      return skip(entitlementError);
    }

    const policy = await this.policy.get();
    if (!policy.enabled)
      return skip('Automations are switched off for the whole platform right now.');
    if (policy.disabledTriggers.includes(trig.key))
      return skip(`"${trig.label}" is switched off by the platform administrator.`);
    if (def.settings.expiresAt && Date.parse(def.settings.expiresAt) <= now.getTime()) {
      await this.prisma.automationRule.update({
        where: { id: rule.id },
        data: { status: 'PAUSED', errorReason: 'The rule reached its end date.' },
      });
      return null;
    }
    const loaded = await this.context.load(trig, rule.workspaceId, input.resourceId, now);
    if (!loaded) return skip('The record that started the rule is gone or private.');
    const vars: Record<string, unknown> = {
      ...loaded,
      ...(input.extraVars || {}),
      ...(input.ruleChain?.length ? { _ruleChain: input.ruleChain } : {}),
    };

    if (def.settings.cooldownMinutes > 0 && input.resourceId) {
      const recent = await this.prisma.automationRun.findFirst({
        where: {
          ruleId: rule.id,
          resourceId: input.resourceId,
          mode: 'LIVE',
          status: { notIn: ['SKIPPED', 'CANCELLED'] },
          createdAt: { gt: new Date(now.getTime() - def.settings.cooldownMinutes * 60_000) },
        },
        select: { id: true },
      });
      if (recent)
        return skip(
          `Cooldown: this rule already ran for this record in the last ${def.settings.cooldownMinutes} minutes.`,
          { context: vars as Prisma.InputJsonValue },
        );
    }
    for (const [limit, ms, label] of [
      [def.settings.maxRunsPerHour, 3_600_000, 'hour'],
      [def.settings.maxRunsPerDay, 86_400_000, 'day'],
    ] as const) {
      if (!limit) continue;
      const n = await this.prisma.automationRun.count({
        where: {
          ruleId: rule.id,
          mode: 'LIVE',
          status: { notIn: ['SKIPPED', 'CANCELLED'] },
          createdAt: { gt: new Date(now.getTime() - ms) },
        },
      });
      if (n >= limit)
        return skip(`Limit reached: at most ${limit} runs per ${label}.`, {
          context: vars as Prisma.InputJsonValue,
        });
    }

    const hourly = await this.prisma.automationRun.count({
      where: {
        workspaceId: rule.workspaceId,
        mode: 'LIVE',
        status: { notIn: ['SKIPPED', 'CANCELLED'] },
        createdAt: { gt: new Date(now.getTime() - 3_600_000) },
      },
    });
    if (hourly >= policy.maxRunsPerWorkspacePerHour)
      return skip(
        `Workspace limit reached: at most ${policy.maxRunsPerWorkspacePerHour} runs per hour.`,
        { context: vars as Prisma.InputJsonValue },
      );

    const evaluation = evaluateConditions(def, vars, input.changed || new Set(), now.getTime());
    if (!evaluation.passed) {
      return skip('Conditions did not match.', {
        context: vars as Prisma.InputJsonValue,
        conditionResults: evaluation.results as unknown as Prisma.InputJsonValue,
      });
    }
    // Monthly plan allowance, reserved atomically so concurrent events cannot overshoot it.
    // Reversed immediately if createRun hits a duplicate (P2002) race.
    if (!(await this.reserveMonthlyRun(rule.workspaceId, now))) {
      return skip("The plan's monthly automation runs are used up.", {
        context: vars as Prisma.InputJsonValue,
        conditionResults: evaluation.results as unknown as Prisma.InputJsonValue,
      });
    }
    const createdId = await this.createRun(
      {
        ...base,
        status: 'QUEUED',
        context: vars as Prisma.InputJsonValue,
        conditionResults: evaluation.results as unknown as Prisma.InputJsonValue,
        wakeAt:
          def.settings.delayMinutes > 0
            ? new Date(now.getTime() + def.settings.delayMinutes * 60_000)
            : null,
      },
      def,
      true,
    );
    if (!createdId) {
      await this.releaseMonthlyRun(rule.workspaceId, now).catch(() => undefined);
    }
    return createdId;
  }

  private async createRun(
    data: Prisma.AutomationRunUncheckedCreateInput,
    def: RuleDefinition,
    withSteps: boolean,
  ): Promise<string | null> {
    try {
      const run = await this.prisma.automationRun.create({
        data: {
          ...data,
          ...(withSteps
            ? {
                steps: {
                  create: def.actions.map((a, index) => ({
                    index,
                    actionId: a.id,
                    actionKey: a.key,
                  })),
                },
              }
            : {}),
        } as Prisma.AutomationRunUncheckedCreateInput,
        select: { id: true },
      });
      if (data.status !== 'SKIPPED') {
        await this.prisma.automationRule.update({
          where: { id: data.ruleId },
          data: {
            totalRuns: { increment: 1 },
            lastRunAt: this.now(),
            lastRunStatus: data.status as string,
          },
        });
      }
      return run.id;
    } catch (err) {
      // Same rule, same occurrence: the run already exists (duplicate event, replay, second worker)
      if ((err as { code?: string })?.code === 'P2002') return null;
      throw err;
    }
  }

  // ------------------------------------------------------------------------------------------ worker

  /** Claims due runs and executes them. Safe to call from several processes at once. */
  async workOnce(limit = 10): Promise<number> {
    if (this.working) return 0;
    this.working = true;
    const tickStart = Date.now();
    const executionId = randomUUID();
    let totalClaimed = 0;
    let totalFailed = 0;
    let totalRecovered = 0;
    let lastError: string | null = null;
    try {
      // Timestamps come from the app (UTC), never from NOW(): these columns are timestamp without time zone
      const now = this.now();
      const leaseUntil = new Date(now.getTime() + LEASE_MS);
      const seenRunIds = new Set<string>();
      for (let pass = 0; pass < 4; pass++) {
        const excludeSql =
          seenRunIds.size > 0
            ? Prisma.sql`AND id NOT IN (${Prisma.join(Array.from(seenRunIds))})`
            : Prisma.empty;
        const claimed = await this.prisma.$queryRaw<Array<{ id: string; prev: string }>>`
          WITH c AS (
            SELECT id, status AS prev FROM "automation_runs"
            WHERE "mode" = 'LIVE' AND (
              ("status" IN ('QUEUED', 'WAITING') AND ("wake_at" IS NULL OR "wake_at" <= ${utc(now)}))
              OR ("status" = 'RUNNING' AND "lease_until" < ${utc(now)})
            )
            ${excludeSql}
            ORDER BY "created_at" LIMIT ${limit}
            FOR UPDATE SKIP LOCKED
          )
          UPDATE "automation_runs" r SET "status" = 'RUNNING', "lease_owner" = ${this.workerId},
            "lease_until" = ${utc(leaseUntil)}, "started_at" = COALESCE(r."started_at", ${utc(now)}), "updated_at" = ${utc(now)}
          FROM c WHERE r.id = c.id
          RETURNING r.id, c.prev`;
        if (!claimed.length) break;
        totalClaimed += claimed.length;
        for (const c of claimed) {
          seenRunIds.add(c.id);
          if (c.prev === 'RUNNING') totalRecovered++;
          await this.process(c.id, c.prev === 'RUNNING').catch((err) => {
            totalFailed++;
            lastError = sanitizeWorkerError(err);
            this.logger.warn(`Run ${c.id}: ${sanitizeWorkerError(err)}`);
          });
        }
        if (claimed.length < limit) break;
      }
      return totalClaimed;
    } finally {
      await recordWorkerTelemetry(this.prisma, {
        workerKey: 'automations',
        instanceId: this.workerId,
        executionId,
        lastRunAt: new Date().toISOString(),
        lastDurationMs: Date.now() - tickStart,
        lastSuccessAt: lastError ? null : new Date().toISOString(),
        lastError,
        claimedCount: totalClaimed,
        processedCount: Math.max(0, totalClaimed - totalFailed),
        failedCount: totalFailed,
        recoveredStaleCount: totalRecovered,
      });
      this.working = false;
    }
  }

  async process(runId: string, recovered = false): Promise<void> {
    const run = await this.prisma.automationRun.findUnique({
      where: { id: runId },
      include: {
        rule: { select: { id: true, name: true, status: true, ownerId: true, workspaceId: true } },
        version: true,
        steps: { orderBy: { index: 'asc' } },
      },
    });
    if (!run || run.leaseOwner !== this.workerId) return;
    const finish = async (status: string, error: string | null = null) => {
      await this.prisma.automationRun.update({
        where: { id: run.id },
        data: {
          status,
          error,
          finishedAt: this.now(),
          leaseOwner: null,
          leaseUntil: null,
          wakeAt: null,
        },
      });
      await this.prisma.automationRule
        .update({ where: { id: run.ruleId }, data: { lastRunStatus: status } })
        .catch(() => undefined);
    };
    // Paused, archived or errored rules never act, even for runs queued while they were on
    if (run.rule.status !== 'ACTIVE') {
      await this.prisma.automationRunStep.updateMany({
        where: { runId: run.id, status: { in: ['PENDING', 'WAITING'] } },
        data: { status: 'SKIPPED' },
      });
      return finish('CANCELLED', 'The rule was turned off before these actions ran.');
    }
    if (!run.version) return finish('FAILED', 'This run has no published version.');
    const def = normalizeDefinition(run.version.definition);
    const trig = triggerByKey.get(run.triggerKey);
    // Re-validate workspace status and required module entitlements at execution time (module may have been disabled
    // or workspace suspended between enqueue and execution / wait wakeup)
    const runtimeEntitlementError = await this.checkWorkspaceAutomationEligibility(
      run.workspaceId,
      trig,
      def,
    );
    if (runtimeEntitlementError) {
      await this.prisma.automationRunStep.updateMany({
        where: { runId: run.id, status: { in: ['PENDING', 'WAITING'] } },
        data: { status: 'SKIPPED' },
      });
      return finish('CANCELLED', runtimeEntitlementError);
    }
    // Delayed and resumed runs see the record as it is now
    const fresh = trig
      ? await this.context.load(trig, run.workspaceId, run.resourceId, this.now())
      : null;
    if (!fresh) return finish('CANCELLED', 'The record that started the rule is gone or private.');
    const stored = (run.context || {}) as Record<string, unknown>;
    const vars: Record<string, unknown> = { ...fresh, 'rule.name': run.rule.name };
    // Values the trigger carried (webhook fields) are not in the database: keep the ones stored on the run
    for (const [k, v] of Object.entries(stored)) if (k.startsWith('webhook.')) vars[k] = v;
    const ruleChain = Array.isArray(stored._ruleChain) ? (stored._ruleChain as string[]) : [];
    const policy = await this.policy.get();
    if (!policy.enabled) {
      await this.prisma.automationRunStep.updateMany({
        where: { runId: run.id, status: { in: ['PENDING', 'WAITING'] } },
        data: { status: 'SKIPPED' },
      });
      return finish(
        'CANCELLED',
        'Automations were switched off for the whole platform before these actions ran.',
      );
    }
    for (const s of run.steps)
      if (s.status === 'SUCCEEDED' && s.output && typeof s.output === 'object') {
        for (const [k, v] of Object.entries(s.output as Record<string, unknown>))
          vars[`steps.${s.actionId}.${k}`] = v;
      }

    let failures = 0;
    let successes = 0;
    for (const step of run.steps) {
      if (step.status === 'SUCCEEDED') {
        successes++;
        continue;
      }
      if (['SKIPPED', 'FAILED'].includes(step.status)) {
        if (step.status === 'FAILED') failures++;
        continue;
      }
      const action = def.actions.find((a) => a.id === step.actionId);
      const ad = actionByKey.get(step.actionKey);
      if (!action || !ad) {
        await this.prisma.automationRunStep.update({
          where: { id: step.id },
          data: {
            status: 'FAILED',
            error: 'This action no longer exists.',
            finishedAt: this.now(),
          },
        });
        failures++;
        if (def.settings.onFailure === 'STOP') return this.stopAfterFailure(run.id, finish);
        continue;
      }
      // A step left RUNNING by a dead worker may already have acted
      if (
        step.status === 'RUNNING' &&
        (recovered || step.startedAt) &&
        !safeToRepeat(step.actionKey)
      ) {
        await this.prisma.automationRunStep.update({
          where: { id: step.id },
          data: {
            status: 'UNKNOWN',
            error:
              'The worker stopped during this action, so it may or may not have happened. Check it before retrying.',
            finishedAt: this.now(),
          },
        });
        await this.prisma.automationRunStep.updateMany({
          where: { runId: run.id, status: 'PENDING' },
          data: { status: 'SKIPPED' },
        });
        return finish('FAILED', 'An action has an unknown outcome.');
      }
      if (step.status === 'WAITING') {
        // The wait finished: the worker only claims the run once wakeAt passed
        await this.prisma.automationRunStep.update({
          where: { id: step.id },
          data: { status: 'SUCCEEDED', finishedAt: this.now() },
        });
        successes++;
        continue;
      }
      const attempts = step.attempts + 1;
      await this.prisma.automationRunStep.update({
        where: { id: step.id },
        data: { status: 'RUNNING', attempts, startedAt: this.now(), error: null },
      });
      try {
        if (policy.disabledActions.includes(action.key))
          throw new PermanentRuntimeError(
            `"${ad.label}" is switched off by the platform administrator.`,
          );
        if (['notify.in_app', 'notify.email', 'notify.whatsapp'].includes(action.key))
          await this.actions.assertMessaging(
            run.rule.ownerId,
            run.workspaceId,
            String(action.config.recipient),
          );
        const outcome = await runWithAutomationOrigin(
          {
            ruleId: run.ruleId,
            runId: run.id,
            chainDepth: run.chainDepth + 1,
            causationEventId: run.triggerEventId,
            ruleChain,
          },
          () =>
            withTimeout(
              this.actions.execute(ad, action, {
                workspaceId: run.workspaceId,
                ruleId: run.ruleId,
                ruleName: run.rule.name,
                runId: run.id,
                ownerId: run.rule.ownerId,
                vars,
                operationKey: `automation:${run.id}:${step.index}`,
              }),
              ACTION_TIMEOUT_MS,
            ),
        );
        for (const [k, v] of Object.entries(outcome.output || {}))
          vars[`steps.${action.id}.${k}`] = v;
        if (outcome.waitUntil) {
          await this.prisma.automationRunStep.update({
            where: { id: step.id },
            data: { status: 'WAITING', output: outcome.output as Prisma.InputJsonValue },
          });
          await this.prisma.automationRun.update({
            where: { id: run.id },
            data: {
              status: 'WAITING',
              wakeAt: outcome.waitUntil,
              cursor: step.index,
              leaseOwner: null,
              leaseUntil: null,
            },
          });
          return;
        }
        await this.prisma.automationRunStep.update({
          where: { id: step.id },
          data: {
            status: 'SUCCEEDED',
            output: (outcome.output || {}) as Prisma.InputJsonValue,
            finishedAt: this.now(),
          },
        });
        successes++;
        if (outcome.stop) {
          await this.prisma.automationRunStep.updateMany({
            where: { runId: run.id, status: 'PENDING' },
            data: { status: 'SKIPPED' },
          });
          break;
        }
      } catch (err) {
        const message = actionErrorMessage(err);
        const timedOut = err instanceof ActionTimeout || err instanceof OutcomeUnknownError;
        if (timedOut && !safeToRepeat(step.actionKey)) {
          await this.prisma.automationRunStep.update({
            where: { id: step.id },
            data: {
              status: 'UNKNOWN',
              error:
                'The action took too long; it may or may not have happened. Check it before retrying.',
              finishedAt: this.now(),
            },
          });
          await this.prisma.automationRunStep.updateMany({
            where: { runId: run.id, status: 'PENDING' },
            data: { status: 'SKIPPED' },
          });
          return finish('FAILED', 'An action has an unknown outcome.');
        }
        if (
          !isPermanent(err) &&
          !(err instanceof PermanentRuntimeError) &&
          attempts <= Math.min(def.settings.maxRetries, policy.maxRetries)
        ) {
          // Temporary problem: retry this step later; earlier steps stay done
          await this.prisma.automationRunStep.update({
            where: { id: step.id },
            data: { status: 'PENDING', error: message },
          });
          await this.prisma.automationRun.update({
            where: { id: run.id },
            data: {
              status: 'WAITING',
              wakeAt: new Date(this.now().getTime() + backoffMs(attempts)),
              cursor: step.index,
              leaseOwner: null,
              leaseUntil: null,
            },
          });
          return;
        }
        await this.prisma.automationRunStep.update({
          where: { id: step.id },
          data: { status: 'FAILED', error: message, finishedAt: this.now() },
        });
        failures++;
        if (def.settings.onFailure === 'STOP')
          return this.stopAfterFailure(run.id, finish, message);
      }
    }
    if (!failures) return finish('SUCCEEDED');
    return finish(successes ? 'PARTIAL' : 'FAILED', 'One or more actions failed.');
  }

  private async stopAfterFailure(
    runId: string,
    finish: (s: string, e?: string | null) => Promise<void>,
    message = 'An action failed.',
  ) {
    await this.prisma.automationRunStep.updateMany({
      where: { runId, status: 'PENDING' },
      data: { status: 'SKIPPED' },
    });
    return finish('FAILED', message);
  }

  // ------------------------------------------------------------------------------------------ sweeps

  /** Schedules and due-date triggers. One process at a time (database lease); each occurrence runs once. */
  async sweepOnce(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      if (!(await this.lease('automation.sweep.lease', 55_000))) return;
      await this.fireSchedules();
      const lastRetention = await this.prisma.systemSetting
        .findUnique({ where: { key: 'automation.retention.lastAt' } })
        .catch(() => null);
      if (
        !lastRetention ||
        this.now().getTime() - new Date(lastRetention.value).getTime() >= 86_400_000
      ) {
        const removed = await this.applyRetention();
        if (removed) this.logger.log(`Automation retention removed ${removed} old runs.`);
        await this.prisma.systemSetting.upsert({
          where: { key: 'automation.retention.lastAt' },
          create: {
            id: randomUUID(),
            key: 'automation.retention.lastAt',
            value: this.now().toISOString(),
            description: 'Last Automation Studio retention pass',
          },
          update: { value: this.now().toISOString() },
        });
      }
      const last = await this.prisma.systemSetting
        .findUnique({ where: { key: 'automation.due.lastSweepAt' } })
        .catch(() => null);
      if (!last || this.now().getTime() - new Date(last.value).getTime() >= SWEEP_MS - 5_000) {
        await this.sweepDueDates();
        await this.prisma.systemSetting.upsert({
          where: { key: 'automation.due.lastSweepAt' },
          create: {
            id: randomUUID(),
            key: 'automation.due.lastSweepAt',
            value: this.now().toISOString(),
            description: 'Last due-date sweep of Automation Studio',
          },
          update: { value: this.now().toISOString() },
        });
      }
    } finally {
      this.sweeping = false;
    }
  }

  async fireSchedules(): Promise<number> {
    const now = this.now();
    const due = await this.prisma.automationRule.findMany({
      where: { status: 'ACTIVE', triggerKey: 'schedule', nextFireAt: { lte: now } },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        status: true,
        ownerId: true,
        publishedVersionId: true,
        nextFireAt: true,
      },
      take: 200,
    });
    const trig = triggerByKey.get('schedule')!;
    const versionIds = Array.from(
      new Set(due.map((r) => r.publishedVersionId).filter((id): id is string => Boolean(id))),
    );
    const versions = versionIds.length
      ? await this.prisma.automationRuleVersion.findMany({ where: { id: { in: versionIds } } })
      : [];
    const versionById = new Map(versions.map((v) => [v.id, v]));
    for (const rule of due) {
      const slot = rule.nextFireAt!.toISOString();
      await this.enqueue(rule, trig, { dedupeKey: `schedule:${slot}`, resourceId: null }).catch(
        (e) => this.logger.warn(`Schedule ${rule.id}: ${e?.message}`),
      );
      const version = rule.publishedVersionId ? versionById.get(rule.publishedVersionId) || null : null;
      const sched = version
        ? normalizeDefinition(version.definition).trigger.config?.schedule
        : undefined;
      // Missed slots are not replayed: the next fire is the next future one
      const next = sched ? nextFireAt(sched, now) : null;
      await this.prisma.automationRule.update({
        where: { id: rule.id },
        data: { nextFireAt: next },
      });
    }
    return due.length;
  }

  async sweepDueDates(): Promise<number> {
    const now = this.now();
    const rules = await this.prisma.automationRule.findMany({
      where: {
        status: 'ACTIVE',
        triggerKey: { in: ['task.overdue', 'task.due_soon'] },
        publishedVersionId: { not: null },
      },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        status: true,
        ownerId: true,
        publishedVersionId: true,
        triggerKey: true,
      },
      orderBy: { updatedAt: 'asc' },
      take: 200,
    });
    const versionIds = Array.from(
      new Set(rules.map((r) => r.publishedVersionId).filter((id): id is string => Boolean(id))),
    );
    const versions = versionIds.length
      ? await this.prisma.automationRuleVersion.findMany({ where: { id: { in: versionIds } } })
      : [];
    const versionById = new Map(versions.map((v) => [v.id, v]));
    let created = 0;
    for (const rule of rules) {
      const version = rule.publishedVersionId ? versionById.get(rule.publishedVersionId) : null;
      if (!version) continue;
      const def = normalizeDefinition(version.definition);
      const overdue = rule.triggerKey === 'task.overdue';
      const hours = def.trigger.config?.dueSoonHours || 24;
      const tasks = await this.prisma.task.findMany({
        where: {
          workspaceId: rule.workspaceId,
          deletedAt: null,
          isArchived: false,
          status: { category: { notIn: ['DONE', 'CANCELLED'] } },
          dueDate: overdue
            ? { lt: now }
            : { gte: now, lte: new Date(now.getTime() + hours * 3_600_000) },
        },
        select: { id: true, dueDate: true },
        orderBy: { dueDate: 'asc' },
        take: 200,
      });
      const trig = triggerByKey.get(rule.triggerKey as string)!;
      for (const t of tasks) {
        const key = overdue
          ? `overdue:${t.id}:${now.toISOString().slice(0, 10)}`
          : `due_soon:${t.id}:${t.dueDate!.toISOString()}`;
        const id = await this.enqueue(rule, trig, { dedupeKey: key, resourceId: t.id }).catch(
          () => null,
        );
        if (id) created++;
      }
    }
    return created;
  }

  private async lease(key: string, ttlMs: number): Promise<boolean> {
    const holder = this.workerId;
    const stale = new Date(this.now().getTime() - ttlMs);
    try {
      const rows = await this.prisma.$queryRaw<Array<{ value: string }>>`
        INSERT INTO "system_settings" ("id", "key", "value", "description", "created_at", "updated_at")
        VALUES (${randomUUID()}, ${key}, ${holder}, 'Automation Studio sweep lease', ${utc(this.now())}, ${utc(this.now())})
        ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updated_at" = ${utc(this.now())}
          WHERE "system_settings"."updated_at" < ${utc(stale)} OR "system_settings"."value" = ${holder}
        RETURNING "value"`;
      return rows[0]?.value === holder;
    } catch {
      return false;
    }
  }

  /**
   * Reserves one run of the plan's monthly allowance (`automation_runs`). Atomic: the counter only moves when it is
   * below the limit, so two workers cannot both take the last run. No limit on the plan means unlimited.
   */
  async reserveMonthlyRun(workspaceId: string, now = this.now()): Promise<boolean> {
    const limit = this.entitlements
      ? ((await this.entitlements.forWorkspace(workspaceId).catch(() => null))?.limits
          ?.automation_runs ?? null)
      : null;
    const period = MONTH(now);
    if (limit === null || limit === undefined) {
      await this.prisma.usageCounter
        .upsert({
          where: { workspaceId_metric_period: { workspaceId, metric: 'automation_runs', period } },
          create: { workspaceId, metric: 'automation_runs', period, value: 1 },
          update: { value: { increment: 1 } },
        })
        .catch(() => undefined);
      return true;
    }
    if (limit <= 0) return false;
    await this.prisma.usageCounter
      .upsert({
        where: { workspaceId_metric_period: { workspaceId, metric: 'automation_runs', period } },
        create: { workspaceId, metric: 'automation_runs', period, value: 0 },
        update: {},
      })
      .catch(() => undefined);
    const moved = await this.prisma.usageCounter.updateMany({
      where: { workspaceId, metric: 'automation_runs', period, value: { lt: limit } },
      data: { value: { increment: 1 } },
    });
    return moved.count === 1;
  }

  /** Refunds a monthly run slot reserved just before a P2002 duplicate collision. */
  async releaseMonthlyRun(workspaceId: string, now = this.now()): Promise<void> {
    const period = MONTH(now);
    await this.prisma.usageCounter
      .updateMany({
        where: { workspaceId, metric: 'automation_runs', period, value: { gt: 0 } },
        data: { value: { decrement: 1 } },
      })
      .catch(() => undefined);
  }

  /** Deletes finished runs past the platform retention (skipped runs sooner). Waiting and queued runs are kept. */
  async applyRetention(): Promise<number> {
    const policy = await this.policy.get();
    const now = this.now().getTime();
    const a = await this.prisma.automationRun.deleteMany({
      where: {
        status: 'SKIPPED',
        createdAt: { lt: new Date(now - policy.skippedRetentionDays * 86_400_000) },
      },
    });
    const b = await this.prisma.automationRun.deleteMany({
      where: {
        status: { in: ['SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'] },
        finishedAt: { lt: new Date(now - policy.retentionDays * 86_400_000) },
      },
    });
    return a.count + b.count;
  }

  /**
   * A person retries a failed step, or settles one whose outcome is unknown. Finished steps are never repeated.
   *   RETRY  FAILED, or UNKNOWN after the person confirmed it did not happen → the step runs again
   *   DONE   UNKNOWN that the person confirmed did happen → recorded as succeeded, the run continues
   */
  async resolveStep(runId: string, index: number, decision: 'RETRY' | 'DONE'): Promise<void> {
    const run = await this.prisma.automationRun.findUnique({
      where: { id: runId },
      include: { steps: true },
    });
    const step = run?.steps.find((s) => s.index === index);
    if (!run || !step) throw new Error('STEP_NOT_FOUND');
    if (!['FAILED', 'PARTIAL'].includes(run.status)) throw new Error('RUN_NOT_FAILED');
    if (!['FAILED', 'UNKNOWN'].includes(step.status)) throw new Error('STEP_NOT_RETRYABLE');
    if (decision === 'DONE' && step.status !== 'UNKNOWN')
      throw new Error('ONLY_UNKNOWN_CAN_BE_DONE');
    await this.prisma.automationRunStep.update({
      where: { id: step.id },
      data:
        decision === 'DONE'
          ? {
              status: 'SUCCEEDED',
              error: 'Marked as done by a person after checking.',
              finishedAt: this.now(),
            }
          : { status: 'PENDING', error: null, attempts: 0 },
    });
    // Steps skipped only because this one failed may run now
    await this.prisma.automationRunStep.updateMany({
      where: { runId, index: { gt: index }, status: 'SKIPPED' },
      data: { status: 'PENDING' },
    });
    await this.prisma.automationRun.update({
      where: { id: runId },
      data: {
        status: 'QUEUED',
        wakeAt: null,
        error: null,
        finishedAt: null,
        leaseOwner: null,
        leaseUntil: null,
      },
    });
  }

  /** Cancels queued and waiting runs of a rule (pause, archive). Completed actions are not undone. */
  async cancelPending(ruleId: string, reason: string): Promise<number> {
    const runs = await this.prisma.automationRun.findMany({
      where: { ruleId, mode: 'LIVE', status: { in: ['QUEUED', 'WAITING'] } },
      select: { id: true },
    });
    if (!runs.length) return 0;
    const ids = runs.map((r) => r.id);
    await this.prisma.automationRunStep.updateMany({
      where: { runId: { in: ids }, status: { in: ['PENDING', 'WAITING'] } },
      data: { status: 'SKIPPED' },
    });
    await this.prisma.automationRun.updateMany({
      where: { id: { in: ids }, status: { in: ['QUEUED', 'WAITING'] } },
      data: { status: 'CANCELLED', error: reason, finishedAt: this.now(), wakeAt: null },
    });
    return ids.length;
  }
}

export const isTerminal = (s: string) => TERMINAL.includes(s);

export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(30 * 60_000, 30_000 * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.8 + random() * 0.4));
}

class ActionTimeout extends Error {}
/** Refusals that are never retried (platform switch, configuration). */
export class PermanentRuntimeError extends Error {}
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout;
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise<T>((_, reject) => {
      t = setTimeout(() => reject(new ActionTimeout('The action took too long.')), ms);
    }),
  ]);
}
