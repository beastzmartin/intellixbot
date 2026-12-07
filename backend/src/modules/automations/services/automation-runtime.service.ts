import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { OutboxService } from '../../events/services/outbox.service';
import { DomainEvent } from '../../events/interfaces/domain-event.interface';
import { runWithAutomationOrigin } from '../../events/automation-origin.context';
import { isSimulated } from '../../../common/simulation/simulation-guard';
import { TRIGGERS, TriggerDef, actionByKey, triggerByKey } from '../domain/catalog';
import { LIMITS, RuleDefinition, evaluateConditions, normalizeDefinition } from '../domain/definition';
import { nextFireAt } from '../domain/schedule';
import { AutomationContextService } from './automation-context.service';
import { AutomationActionsService, actionErrorMessage, isPermanent } from './automation-actions.service';

/** Actions safe to repeat when a worker died mid-action: they look up their own earlier result or are no-ops. */
const IDEMPOTENT_ACTIONS = new Set(['task.create', 'task.create_subtask', 'task.set_status', 'task.set_priority', 'task.set_due_date', 'task.assign', 'notify.in_app', 'flow.wait', 'flow.stop']);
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
  if (e.eventType === 'idea.changed' && typeof data.action === 'string') keys.add(`idea.changed:${data.action}`);
  return TRIGGERS.filter((t) => t.availability.state === 'AVAILABLE' && t.events.some((ev) => keys.has(ev)));
}

/** Field keys an event says changed, for the "has changed" operator. */
export function changedFieldsOf(e: Pick<DomainEvent, 'eventType' | 'data'>): Set<string> {
  const data = (e.data || {}) as Record<string, unknown>;
  const map: Record<string, string[]> = {
    title: ['task.title'], priority: ['task.priority'], statusId: ['task.status', 'task.statusCategory'], dueDate: ['task.dueDate'],
    departmentId: ['task.departmentId'], assignees: ['task.assigneeIds'],
  };
  const out = new Set<string>();
  for (const f of Array.isArray(data.changedFields) ? data.changedFields.map(String) : []) (map[f] || []).forEach((k) => out.add(k));
  if (e.eventType === 'task.status.changed' || e.eventType === 'task.completed') ['task.status', 'task.statusCategory'].forEach((k) => out.add(k));
  if (e.eventType === 'task.assignee.added' || e.eventType === 'task.assignee.removed') out.add('task.assigneeIds');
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
}

type RuleRow = { id: string; workspaceId: string; name: string; status: string; ownerId: string; publishedVersionId: string | null };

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
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  onModuleInit() {
    this.outbox?.subscribe('*', (e) => this.onEvent(e));
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return;
    const work = setInterval(() => void this.workOnce().catch((e) => this.logger.warn(`Automation worker: ${e?.message}`)), 5_000);
    const sweep = setInterval(() => void this.sweepOnce().catch((e) => this.logger.warn(`Automation sweep: ${e?.message}`)), 60_000);
    work.unref?.();
    sweep.unref?.();
    this.timers.push(work, sweep);
  }

  onModuleDestroy() {
    this.timers.forEach(clearInterval);
    this.timers = [];
  }

  // ------------------------------------------------------------------------------------------ intake

  async onEvent(e: DomainEvent): Promise<void> {
    if (isSimulated() || !e?.workspaceId) return;
    const triggers = triggersForEvent(e);
    if (!triggers.length) return;
    const data = (e.data || {}) as Record<string, unknown>;
    const depth = Number.isInteger(data._chainDepth) ? (data._chainDepth as number) : 0;
    if (depth >= LIMITS.maxChainDepth) {
      this.logger.warn(`Automation chain depth ${depth} reached for ${e.eventType} ${e.resourceId}; no rules run.`);
      return;
    }
    const rules = await this.prisma.automationRule.findMany({
      where: { workspaceId: e.workspaceId, status: 'ACTIVE', triggerKey: { in: triggers.map((t) => t.key) }, publishedVersionId: { not: null } },
      select: { id: true, workspaceId: true, name: true, status: true, ownerId: true, publishedVersionId: true, triggerKey: true },
    });
    for (const rule of rules) {
      // A rule never reacts to what its own run did
      if (data._originRuleId === rule.id) continue;
      const trig = triggerByKey.get(rule.triggerKey as string)!;
      await this.enqueue(rule, trig, {
        dedupeKey: `event:${e.eventId}`,
        resourceId: e.resourceId,
        eventId: e.eventId,
        changed: changedFieldsOf(e),
        chainDepth: depth,
        causationEventId: e.eventId,
        correlationId: (data._correlationId as string) || e.correlationId || e.eventId,
      }).catch((err) => this.logger.warn(`Rule ${rule.id} could not start for ${e.eventType}: ${err?.message}`));
    }
  }

  /** Creates the run (or does nothing for a duplicate occurrence). Returns the run id when one was created. */
  async enqueue(rule: RuleRow, trig: TriggerDef, input: EnqueueInput): Promise<string | null> {
    if (!rule.publishedVersionId) return null;
    const version = await this.prisma.automationRuleVersion.findUnique({ where: { id: rule.publishedVersionId } });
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
      this.createRun({ ...base, status: 'SKIPPED', error: reason, finishedAt: now, ...extra }, def, false);

    if (def.settings.expiresAt && Date.parse(def.settings.expiresAt) <= now.getTime()) {
      await this.prisma.automationRule.update({ where: { id: rule.id }, data: { status: 'PAUSED', errorReason: 'The rule reached its end date.' } });
      return null;
    }
    const vars = await this.context.load(trig, rule.workspaceId, input.resourceId, now);
    if (!vars) return skip('The record that started the rule is gone or private.');

    if (def.settings.cooldownMinutes > 0 && input.resourceId) {
      const recent = await this.prisma.automationRun.findFirst({
        where: { ruleId: rule.id, resourceId: input.resourceId, mode: 'LIVE', status: { notIn: ['SKIPPED', 'CANCELLED'] }, createdAt: { gt: new Date(now.getTime() - def.settings.cooldownMinutes * 60_000) } },
        select: { id: true },
      });
      if (recent) return skip(`Cooldown: this rule already ran for this record in the last ${def.settings.cooldownMinutes} minutes.`, { context: vars as Prisma.InputJsonValue });
    }
    for (const [limit, ms, label] of [[def.settings.maxRunsPerHour, 3_600_000, 'hour'], [def.settings.maxRunsPerDay, 86_400_000, 'day']] as const) {
      if (!limit) continue;
      const n = await this.prisma.automationRun.count({ where: { ruleId: rule.id, mode: 'LIVE', status: { notIn: ['SKIPPED', 'CANCELLED'] }, createdAt: { gt: new Date(now.getTime() - ms) } } });
      if (n >= limit) return skip(`Limit reached: at most ${limit} runs per ${label}.`, { context: vars as Prisma.InputJsonValue });
    }

    const evaluation = evaluateConditions(def, vars, input.changed || new Set(), now.getTime());
    if (!evaluation.passed) {
      return skip('Conditions did not match.', { context: vars as Prisma.InputJsonValue, conditionResults: evaluation.results as unknown as Prisma.InputJsonValue });
    }
    return this.createRun(
      {
        ...base,
        status: 'QUEUED',
        context: vars as Prisma.InputJsonValue,
        conditionResults: evaluation.results as unknown as Prisma.InputJsonValue,
        wakeAt: def.settings.delayMinutes > 0 ? new Date(now.getTime() + def.settings.delayMinutes * 60_000) : null,
      },
      def,
      true,
    );
  }

  private async createRun(data: Prisma.AutomationRunUncheckedCreateInput, def: RuleDefinition, withSteps: boolean): Promise<string | null> {
    try {
      const run = await this.prisma.automationRun.create({
        data: {
          ...data,
          ...(withSteps ? { steps: { create: def.actions.map((a, index) => ({ index, actionId: a.id, actionKey: a.key })) } } : {}),
        } as Prisma.AutomationRunUncheckedCreateInput,
        select: { id: true },
      });
      if (data.status !== 'SKIPPED') {
        await this.prisma.automationRule.update({ where: { id: data.ruleId }, data: { totalRuns: { increment: 1 }, lastRunAt: this.now(), lastRunStatus: data.status as string } });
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
    try {
      // Timestamps come from the app (UTC), never from NOW(): these columns are timestamp without time zone
      const now = this.now();
      const leaseUntil = new Date(now.getTime() + LEASE_MS);
      const claimed = await this.prisma.$queryRaw<Array<{ id: string; prev: string }>>`
        WITH c AS (
          SELECT id, status AS prev FROM "automation_runs"
          WHERE "mode" = 'LIVE' AND (
            ("status" IN ('QUEUED', 'WAITING') AND ("wake_at" IS NULL OR "wake_at" <= ${utc(now)}))
            OR ("status" = 'RUNNING' AND "lease_until" < ${utc(now)})
          )
          ORDER BY "created_at" LIMIT ${limit}
          FOR UPDATE SKIP LOCKED
        )
        UPDATE "automation_runs" r SET "status" = 'RUNNING', "lease_owner" = ${this.workerId},
          "lease_until" = ${utc(leaseUntil)}, "started_at" = COALESCE(r."started_at", ${utc(now)}), "updated_at" = ${utc(now)}
        FROM c WHERE r.id = c.id
        RETURNING r.id, c.prev`;
      for (const c of claimed) {
        await this.process(c.id, c.prev === 'RUNNING').catch((err) => this.logger.warn(`Run ${c.id}: ${err?.message}`));
      }
      return claimed.length;
    } finally {
      this.working = false;
    }
  }

  async process(runId: string, recovered = false): Promise<void> {
    const run = await this.prisma.automationRun.findUnique({
      where: { id: runId },
      include: { rule: { select: { id: true, name: true, status: true, ownerId: true, workspaceId: true } }, version: true, steps: { orderBy: { index: 'asc' } } },
    });
    if (!run || run.leaseOwner !== this.workerId) return;
    const finish = async (status: string, error: string | null = null) => {
      await this.prisma.automationRun.update({ where: { id: run.id }, data: { status, error, finishedAt: this.now(), leaseOwner: null, leaseUntil: null, wakeAt: null } });
      await this.prisma.automationRule.update({ where: { id: run.ruleId }, data: { lastRunStatus: status } }).catch(() => undefined);
    };
    // Paused, archived or errored rules never act, even for runs queued while they were on
    if (run.rule.status !== 'ACTIVE') {
      await this.prisma.automationRunStep.updateMany({ where: { runId: run.id, status: { in: ['PENDING', 'WAITING'] } }, data: { status: 'SKIPPED' } });
      return finish('CANCELLED', 'The rule was turned off before these actions ran.');
    }
    const def = normalizeDefinition(run.version.definition);
    // Delayed and resumed runs see the record as it is now
    const trig = triggerByKey.get(run.triggerKey);
    const fresh = trig ? await this.context.load(trig, run.workspaceId, run.resourceId, this.now()) : null;
    if (!fresh) return finish('CANCELLED', 'The record that started the rule is gone or private.');
    const vars: Record<string, unknown> = { ...fresh, 'rule.name': run.rule.name };
    for (const s of run.steps) if (s.status === 'SUCCEEDED' && s.output && typeof s.output === 'object') {
      for (const [k, v] of Object.entries(s.output as Record<string, unknown>)) vars[`steps.${s.actionId}.${k}`] = v;
    }

    let failures = 0;
    let successes = 0;
    for (const step of run.steps) {
      if (step.status === 'SUCCEEDED') { successes++; continue; }
      if (['SKIPPED', 'FAILED'].includes(step.status)) { if (step.status === 'FAILED') failures++; continue; }
      const action = def.actions.find((a) => a.id === step.actionId);
      const ad = actionByKey.get(step.actionKey);
      if (!action || !ad) {
        await this.prisma.automationRunStep.update({ where: { id: step.id }, data: { status: 'FAILED', error: 'This action no longer exists.', finishedAt: this.now() } });
        failures++;
        if (def.settings.onFailure === 'STOP') return this.stopAfterFailure(run.id, finish);
        continue;
      }
      // A step left RUNNING by a dead worker may already have acted
      if (step.status === 'RUNNING' && (recovered || step.startedAt) && !IDEMPOTENT_ACTIONS.has(step.actionKey)) {
        await this.prisma.automationRunStep.update({ where: { id: step.id }, data: { status: 'UNKNOWN', error: 'The worker stopped during this action, so it may or may not have happened. Check it before retrying.', finishedAt: this.now() } });
        await this.prisma.automationRunStep.updateMany({ where: { runId: run.id, status: 'PENDING' }, data: { status: 'SKIPPED' } });
        return finish('FAILED', 'An action has an unknown outcome.');
      }
      if (step.status === 'WAITING') {
        // The wait finished: the worker only claims the run once wakeAt passed
        await this.prisma.automationRunStep.update({ where: { id: step.id }, data: { status: 'SUCCEEDED', finishedAt: this.now() } });
        successes++;
        continue;
      }
      const attempts = step.attempts + 1;
      await this.prisma.automationRunStep.update({ where: { id: step.id }, data: { status: 'RUNNING', attempts, startedAt: this.now(), error: null } });
      try {
        if (action.key === 'notify.in_app') await this.actions.assertMessaging(run.rule.ownerId, run.workspaceId, String(action.config.recipient));
        const outcome = await runWithAutomationOrigin(
          { ruleId: run.ruleId, runId: run.id, chainDepth: run.chainDepth + 1, causationEventId: run.triggerEventId },
          () => withTimeout(this.actions.execute(ad, action, {
            workspaceId: run.workspaceId, ruleId: run.ruleId, ruleName: run.rule.name, runId: run.id, ownerId: run.rule.ownerId, vars,
            operationKey: `automation:${run.id}:${step.index}`,
          }), ACTION_TIMEOUT_MS),
        );
        for (const [k, v] of Object.entries(outcome.output || {})) vars[`steps.${action.id}.${k}`] = v;
        if (outcome.waitUntil) {
          await this.prisma.automationRunStep.update({ where: { id: step.id }, data: { status: 'WAITING', output: outcome.output as Prisma.InputJsonValue } });
          await this.prisma.automationRun.update({ where: { id: run.id }, data: { status: 'WAITING', wakeAt: outcome.waitUntil, cursor: step.index, leaseOwner: null, leaseUntil: null } });
          return;
        }
        await this.prisma.automationRunStep.update({ where: { id: step.id }, data: { status: 'SUCCEEDED', output: (outcome.output || {}) as Prisma.InputJsonValue, finishedAt: this.now() } });
        successes++;
        if (outcome.stop) {
          await this.prisma.automationRunStep.updateMany({ where: { runId: run.id, status: 'PENDING' }, data: { status: 'SKIPPED' } });
          break;
        }
      } catch (err) {
        const message = actionErrorMessage(err);
        const timedOut = err instanceof ActionTimeout;
        if (timedOut && !IDEMPOTENT_ACTIONS.has(step.actionKey)) {
          await this.prisma.automationRunStep.update({ where: { id: step.id }, data: { status: 'UNKNOWN', error: 'The action took too long; it may or may not have happened. Check it before retrying.', finishedAt: this.now() } });
          await this.prisma.automationRunStep.updateMany({ where: { runId: run.id, status: 'PENDING' }, data: { status: 'SKIPPED' } });
          return finish('FAILED', 'An action has an unknown outcome.');
        }
        if (!isPermanent(err) && attempts <= def.settings.maxRetries) {
          // Temporary problem: retry this step later; earlier steps stay done
          await this.prisma.automationRunStep.update({ where: { id: step.id }, data: { status: 'PENDING', error: message } });
          await this.prisma.automationRun.update({ where: { id: run.id }, data: { status: 'WAITING', wakeAt: new Date(this.now().getTime() + backoffMs(attempts)), cursor: step.index, leaseOwner: null, leaseUntil: null } });
          return;
        }
        await this.prisma.automationRunStep.update({ where: { id: step.id }, data: { status: 'FAILED', error: message, finishedAt: this.now() } });
        failures++;
        if (def.settings.onFailure === 'STOP') return this.stopAfterFailure(run.id, finish, message);
      }
    }
    if (!failures) return finish('SUCCEEDED');
    return finish(successes ? 'PARTIAL' : 'FAILED', 'One or more actions failed.');
  }

  private async stopAfterFailure(runId: string, finish: (s: string, e?: string | null) => Promise<void>, message = 'An action failed.') {
    await this.prisma.automationRunStep.updateMany({ where: { runId, status: 'PENDING' }, data: { status: 'SKIPPED' } });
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
      const last = await this.prisma.systemSetting.findUnique({ where: { key: 'automation.due.lastSweepAt' } }).catch(() => null);
      if (!last || this.now().getTime() - new Date(last.value).getTime() >= SWEEP_MS - 5_000) {
        await this.sweepDueDates();
        await this.prisma.systemSetting.upsert({
          where: { key: 'automation.due.lastSweepAt' },
          create: { id: randomUUID(), key: 'automation.due.lastSweepAt', value: this.now().toISOString(), description: 'Last due-date sweep of Automation Studio' },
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
      select: { id: true, workspaceId: true, name: true, status: true, ownerId: true, publishedVersionId: true, nextFireAt: true },
      take: 200,
    });
    const trig = triggerByKey.get('schedule')!;
    for (const rule of due) {
      const slot = rule.nextFireAt!.toISOString();
      await this.enqueue(rule, trig, { dedupeKey: `schedule:${slot}`, resourceId: null }).catch((e) => this.logger.warn(`Schedule ${rule.id}: ${e?.message}`));
      const version = rule.publishedVersionId ? await this.prisma.automationRuleVersion.findUnique({ where: { id: rule.publishedVersionId } }) : null;
      const sched = version ? normalizeDefinition(version.definition).trigger.config?.schedule : undefined;
      // Missed slots are not replayed: the next fire is the next future one
      const next = sched ? nextFireAt(sched, now) : null;
      await this.prisma.automationRule.update({ where: { id: rule.id }, data: { nextFireAt: next } });
    }
    return due.length;
  }

  async sweepDueDates(): Promise<number> {
    const now = this.now();
    const rules = await this.prisma.automationRule.findMany({
      where: { status: 'ACTIVE', triggerKey: { in: ['task.overdue', 'task.due_soon'] }, publishedVersionId: { not: null } },
      select: { id: true, workspaceId: true, name: true, status: true, ownerId: true, publishedVersionId: true, triggerKey: true },
    });
    let created = 0;
    for (const rule of rules) {
      const version = await this.prisma.automationRuleVersion.findUnique({ where: { id: rule.publishedVersionId! } });
      if (!version) continue;
      const def = normalizeDefinition(version.definition);
      const overdue = rule.triggerKey === 'task.overdue';
      const hours = def.trigger.config?.dueSoonHours || 24;
      const tasks = await this.prisma.task.findMany({
        where: {
          workspaceId: rule.workspaceId,
          deletedAt: null,
          archivedAt: null,
          status: { category: { notIn: ['DONE', 'CANCELLED'] } },
          dueDate: overdue ? { lt: now } : { gte: now, lte: new Date(now.getTime() + hours * 3_600_000) },
        },
        select: { id: true, dueDate: true },
        orderBy: { dueDate: 'asc' },
        take: 200,
      });
      const trig = triggerByKey.get(rule.triggerKey as string)!;
      for (const t of tasks) {
        const key = overdue ? `overdue:${t.id}:${now.toISOString().slice(0, 10)}` : `due_soon:${t.id}:${t.dueDate!.toISOString()}`;
        const id = await this.enqueue(rule, trig, { dedupeKey: key, resourceId: t.id }).catch(() => null);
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

  /** Cancels queued and waiting runs of a rule (pause, archive). Completed actions are not undone. */
  async cancelPending(ruleId: string, reason: string): Promise<number> {
    const runs = await this.prisma.automationRun.findMany({ where: { ruleId, mode: 'LIVE', status: { in: ['QUEUED', 'WAITING'] } }, select: { id: true } });
    if (!runs.length) return 0;
    const ids = runs.map((r) => r.id);
    await this.prisma.automationRunStep.updateMany({ where: { runId: { in: ids }, status: { in: ['PENDING', 'WAITING'] } }, data: { status: 'SKIPPED' } });
    await this.prisma.automationRun.updateMany({ where: { id: { in: ids }, status: { in: ['QUEUED', 'WAITING'] } }, data: { status: 'CANCELLED', error: reason, finishedAt: this.now(), wakeAt: null } });
    return ids.length;
  }
}

export const isTerminal = (s: string) => TERMINAL.includes(s);

export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(30 * 60_000, 30_000 * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.8 + random() * 0.4));
}

class ActionTimeout extends Error {}
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout;
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise<T>((_, reject) => { t = setTimeout(() => reject(new ActionTimeout('The action took too long.')), ms); }),
  ]);
}
