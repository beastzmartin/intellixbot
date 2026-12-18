import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  createWorkerInstanceId,
  recordWorkerTelemetry,
  sanitizeWorkerError,
} from '../../../core/database/worker-lease.util';
import { NotificationChannelType, NotificationPriority } from '../constants/notification.types';
import { NotificationAuditService } from './notification-audit.service';
import {
  getEquivalentNotificationEventKeys,
  normalizeNotificationEventKey,
} from '../constants/notification-event-registry';

export interface EscalationLevelStep {
  level: number;
  delayMinutes: number;
  repeatIntervalMinutes?: number;
  maxAttempts?: number;
  recipientTypes: string[];
  specificUserIds?: string[];
  specificRoleKeys?: string[];
  channels: NotificationChannelType[];
  priorityOverride?: NotificationPriority;
  templateId?: string;
}

export interface EscalationActor {
  userId?: string | null;
  label?: string | null;
  ipAddress?: string | null;
}

const ESCALATION_LEASE_MS = 120_000;
const ESCALATION_BATCH_SIZE = 50;
const ESCALATION_MAX_DELIVERY_FAILURES = 5;

@Injectable()
export class NotificationEscalationService {
  private readonly logger = new Logger(NotificationEscalationService.name);
  private readonly instanceId = createWorkerInstanceId('escalation');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: NotificationAuditService,
  ) {}

  private safeJson<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private hydratePolicy(row: any) {
    return {
      ...row,
      conditions: this.safeJson<Record<string, any>>(row.conditionsJson, {}),
      levels: this.safeJson<EscalationLevelStep[]>(row.levelsJson, []),
      stopConditions: this.safeJson<string[]>(
        row.stopConditionsJson,
        ['COMPLETED', 'CANCELLED', 'ARCHIVED', 'APPROVED', 'REJECTED'],
      ),
    };
  }

  async listPolicies(workspaceId: string) {
    const rows = await this.prisma.notificationEscalationPolicy.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => this.hydratePolicy(r));
  }

  async createPolicy(
    workspaceId: string,
    dto: {
      name: string;
      description?: string | null;
      eventKey: string;
      isEnabled?: boolean;
      conditions?: Record<string, any>;
      levels: EscalationLevelStep[];
      stopConditions?: string[];
    },
    actor: EscalationActor,
  ) {
    const created = await this.prisma.notificationEscalationPolicy.create({
      data: {
        workspaceId,
        name: dto.name.trim(),
        description: dto.description || null,
        eventKey: normalizeNotificationEventKey(dto.eventKey.trim()),
        isEnabled: dto.isEnabled ?? true,
        conditionsJson: JSON.stringify(dto.conditions || {}),
        levelsJson: JSON.stringify(
          (dto.levels || []).map((l, idx) => ({
            ...l,
            level: idx + 1,
            delayMinutes: Math.max(0, Number(l.delayMinutes || 0)),
            maxAttempts: Math.max(1, Number(l.maxAttempts || 1)),
          })),
        ),
        stopConditionsJson: JSON.stringify(
          dto.stopConditions || ['COMPLETED', 'CANCELLED', 'ARCHIVED', 'APPROVED', 'REJECTED'],
        ),
        createdBy: actor.userId || null,
        updatedBy: actor.userId || null,
      },
    });
    const hydrated = this.hydratePolicy(created);
    await this.audit.record({
      scope: 'WORKSPACE',
      workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'ESCALATION_POLICY_CREATED',
      targetType: 'notification_escalation',
      targetId: hydrated.id,
      after: hydrated,
      ipAddress: actor.ipAddress,
    });
    return hydrated;
  }

  async updatePolicy(
    workspaceId: string,
    id: string,
    dto: {
      name?: string;
      description?: string | null;
      eventKey?: string;
      isEnabled?: boolean;
      conditions?: Record<string, any>;
      levels?: EscalationLevelStep[];
      stopConditions?: string[];
    },
    actor: EscalationActor,
  ) {
    const before = await this.prisma.notificationEscalationPolicy.findFirst({ where: { id, workspaceId } });
    if (!before) throw new NotFoundException({ code: 'ESCALATION_NOT_FOUND', message: 'Escalation policy not found.' });

    const updated = await this.prisma.notificationEscalationPolicy.update({
      where: { id },
      data: {
        name: dto.name !== undefined ? dto.name.trim() : before.name,
        description: dto.description !== undefined ? dto.description : before.description,
        eventKey: dto.eventKey !== undefined ? normalizeNotificationEventKey(dto.eventKey.trim()) : before.eventKey,
        isEnabled: dto.isEnabled ?? before.isEnabled,
        conditionsJson: dto.conditions ? JSON.stringify(dto.conditions) : before.conditionsJson,
        levelsJson: dto.levels
          ? JSON.stringify(
              dto.levels.map((l, idx) => ({
                ...l,
                level: idx + 1,
                delayMinutes: Math.max(0, Number(l.delayMinutes || 0)),
                maxAttempts: Math.max(1, Number(l.maxAttempts || 1)),
              })),
            )
          : before.levelsJson,
        stopConditionsJson: dto.stopConditions ? JSON.stringify(dto.stopConditions) : before.stopConditionsJson,
        updatedBy: actor.userId || null,
      },
    });

    const hydrated = this.hydratePolicy(updated);
    await this.audit.record({
      scope: 'WORKSPACE',
      workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'ESCALATION_POLICY_UPDATED',
      targetType: 'notification_escalation',
      targetId: id,
      before: this.hydratePolicy(before),
      after: hydrated,
      ipAddress: actor.ipAddress,
    });
    return hydrated;
  }

  async deletePolicy(workspaceId: string, id: string, actor: EscalationActor) {
    const existing = await this.prisma.notificationEscalationPolicy.findFirst({ where: { id, workspaceId } });
    if (!existing) throw new NotFoundException({ code: 'ESCALATION_NOT_FOUND', message: 'Escalation policy not found.' });
    await this.prisma.notificationEscalationPolicy.delete({ where: { id } });
    await this.audit.record({
      scope: 'WORKSPACE',
      workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'ESCALATION_POLICY_DELETED',
      targetType: 'notification_escalation',
      targetId: id,
      before: existing,
      ipAddress: actor.ipAddress,
    });
    return { deleted: true };
  }

  async listStates(workspaceId: string, status?: string) {
    return this.prisma.notificationEscalationState.findMany({
      where: { workspaceId, ...(status ? { status } : {}) },
      include: { policy: { select: { name: true, eventKey: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
  }

  async triggerForResource(params: {
    workspaceId: string;
    eventKey: string;
    resourceType: string;
    resourceId: string;
    facts?: Record<string, any>;
  }): Promise<number> {
    const equivalentKeys = getEquivalentNotificationEventKeys(params.eventKey);
    const policies = await this.prisma.notificationEscalationPolicy.findMany({
      where: { workspaceId: params.workspaceId, eventKey: { in: equivalentKeys }, isEnabled: true },
    });
    if (policies.length === 0) return 0;

    let enrolled = 0;
    const now = new Date();
    for (const p of policies) {
      const h = this.hydratePolicy(p);
      if (!h.levels.length) continue;

      if (h.conditions?.priority && params.facts?.priority && h.conditions.priority !== params.facts.priority) {
        continue;
      }
      if (h.conditions?.departmentId && params.facts?.departmentId && h.conditions.departmentId !== params.facts.departmentId) {
        continue;
      }
      if (h.conditions?.projectId && params.facts?.projectId && h.conditions.projectId !== params.facts.projectId) {
        continue;
      }

      const firstLevel = h.levels[0];
      const delayMs = Math.max(0, Number(firstLevel.delayMinutes || 0)) * 60_000;
      const key = `${p.id}:${params.resourceType}:${params.resourceId}`;

      await this.prisma.notificationEscalationState.upsert({
        where: { idempotencyKey: key },
        update: {},
        create: {
          policyId: p.id,
          workspaceId: params.workspaceId,
          resourceType: params.resourceType,
          resourceId: params.resourceId,
          currentLevel: 0,
          attemptsAtLevel: 0,
          status: 'ACTIVE',
          nextTriggerAt: new Date(now.getTime() + delayMs),
          idempotencyKey: key,
        },
      });
      enrolled++;
    }
    return enrolled;
  }

  async resolveEscalationsForResource(
    workspaceId: string,
    resourceType: string,
    resourceId: string,
    reason: string,
  ): Promise<number> {
    const res = await this.prisma.notificationEscalationState.updateMany({
      where: {
        workspaceId,
        resourceType,
        resourceId,
        status: { in: ['ACTIVE', 'PROCESSING'] },
      },
      data: {
        status: 'RESOLVED',
        resolvedReason: reason,
        nextTriggerAt: null,
      },
    });
    return res.count;
  }

  private async isStopConditionMet(state: any, stopConditions: string[]): Promise<string | null> {
    if (state.resourceType === 'TASK') {
      const task = await this.prisma.task.findUnique({
        where: { id: state.resourceId },
        include: { status: { select: { category: true } } },
      });
      if (!task || task.deletedAt) return 'TASK_DELETED';
      if (task.isArchived && stopConditions.includes('ARCHIVED')) return 'TASK_ARCHIVED';
      if ((task.completedAt || task.status?.category === 'DONE') && stopConditions.includes('COMPLETED')) {
        return 'TASK_COMPLETED';
      }
      if (task.status?.category === 'CANCELLED' && stopConditions.includes('CANCELLED')) {
        return 'TASK_CANCELLED';
      }
    } else if (state.resourceType === 'APPROVAL') {
      const req = await this.prisma.approvalRequest.findUnique({ where: { id: state.resourceId } });
      if (!req) return 'APPROVAL_DELETED';
      if (stopConditions.includes(req.status)) return `APPROVAL_${req.status}`;
    }
    return null;
  }

  private parseDeliveryFailureCount(prevReason: string | null | undefined): number {
    if (!prevReason) return 0;
    const match = /^DELIVERY_ERR:(\d+):/.exec(prevReason);
    return match ? Number(match[1]) || 0 : 0;
  }

  async processDueEscalations(
    onTriggerStep: (params: {
      state: any;
      policy: ReturnType<NotificationEscalationService['hydratePolicy']>;
      step: EscalationLevelStep;
      levelIndex: number;
      attempt: number;
    }) => Promise<void>,
  ): Promise<number> {
    const startedMs = Date.now();
    const executionId = randomUUID();
    const hasSqlSupport =
      typeof this.prisma.$queryRaw === 'function' &&
      typeof this.prisma.notificationEscalationState?.updateMany === 'function';

    let processed = 0;
    let claimedCount = 0;
    let failedCount = 0;
    let recoveredStale = 0;
    let lastError: string | null = null;

    try {
      const now = new Date();
      if (hasSqlSupport) {
        const nowIso = now.toISOString();
        const recRows = await this.prisma.$queryRaw<Array<{ recovered: number }>>`
          WITH expired AS (
            SELECT "id"
            FROM "notification_escalation_states"
            WHERE "status" = 'PROCESSING'
              AND ("next_trigger_at" IS NULL OR "next_trigger_at" <= (${nowIso})::timestamp)
            FOR UPDATE SKIP LOCKED
          ),
          upd AS (
            UPDATE "notification_escalation_states" s
            SET "status" = 'ACTIVE',
                "next_trigger_at" = (${nowIso})::timestamp,
                "resolved_reason" = 'STALE_WORKER_LOCK',
                "updated_at" = (${nowIso})::timestamp
            FROM expired e
            WHERE s."id" = e."id"
            RETURNING s."id"
          )
          SELECT count(*)::int AS "recovered" FROM upd
        `;
        recoveredStale = Number(recRows?.[0]?.recovered || 0);
      }

      const maxPasses = 4;
      for (let pass = 0; pass < maxPasses; pass++) {
        const batchNow = new Date();
        const leaseUntil = new Date(batchNow.getTime() + ESCALATION_LEASE_MS);
        const batchNowIso = batchNow.toISOString();
        const leaseUntilIso = leaseUntil.toISOString();
        const claimTag = `CLAIM:${this.instanceId}:${executionId}:${pass}`;
        let dueStates: any[] = [];
        const prevReasonById = new Map<string, string | null>();

        if (hasSqlSupport) {
          const claimed = await this.prisma.$queryRaw<Array<{ id: string; prevReason: string | null }>>`
            WITH picked AS (
              SELECT s."id", s."resolved_reason" AS "prevReason"
              FROM "notification_escalation_states" s
              WHERE s."status" = 'ACTIVE'
                AND s."next_trigger_at" <= (${batchNowIso})::timestamp
              ORDER BY s."next_trigger_at" ASC, s."created_at" ASC, s."id" ASC
              LIMIT ${ESCALATION_BATCH_SIZE}
              FOR UPDATE SKIP LOCKED
            )
            UPDATE "notification_escalation_states" tgt
            SET "status" = 'PROCESSING',
                "next_trigger_at" = (${leaseUntilIso})::timestamp,
                "resolved_reason" = ${claimTag},
                "updated_at" = (${batchNowIso})::timestamp
            FROM picked p
            WHERE tgt."id" = p."id"
            RETURNING tgt."id" AS "id", p."prevReason" AS "prevReason"
          `;
          if (!claimed || claimed.length === 0) break;
          for (const c of claimed) prevReasonById.set(c.id, c.prevReason);
          dueStates = await this.prisma.notificationEscalationState.findMany({
            where: {
              id: { in: claimed.map((c) => c.id) },
              status: 'PROCESSING',
              resolvedReason: claimTag,
            },
            include: { policy: true },
            orderBy: { createdAt: 'asc' },
          });
        } else {
          dueStates = await this.prisma.notificationEscalationState.findMany({
            where: {
              status: 'ACTIVE',
              nextTriggerAt: { lte: batchNow },
            },
            include: { policy: true },
            orderBy: { nextTriggerAt: 'asc' },
            take: ESCALATION_BATCH_SIZE,
          });
          if (dueStates.length === 0) break;
        }

        claimedCount += dueStates.length;

        const commitClaimedUpdate = async (
          stateId: string,
          data: Prisma.NotificationEscalationStateUpdateManyMutationInput,
        ): Promise<boolean> => {
          if (hasSqlSupport) {
            const res = await this.prisma.notificationEscalationState.updateMany({
              where: {
                id: stateId,
                status: 'PROCESSING',
                resolvedReason: claimTag,
                nextTriggerAt: leaseUntil,
              },
              data,
            });
            return Boolean(res && res.count > 0);
          }
          await this.prisma.notificationEscalationState.update({ where: { id: stateId }, data: data as any });
          return true;
        };

        for (const state of dueStates) {
          if (!state.policy?.isEnabled) {
            await commitClaimedUpdate(state.id, {
              status: 'CANCELLED',
              resolvedReason: 'POLICY_DISABLED',
              nextTriggerAt: null,
            });
            continue;
          }

          const policy = this.hydratePolicy(state.policy);
          const stopReason = await this.isStopConditionMet(state, policy.stopConditions);
          if (stopReason) {
            await commitClaimedUpdate(state.id, {
              status: 'RESOLVED',
              resolvedReason: stopReason,
              nextTriggerAt: null,
            });
            continue;
          }

          const levelIdx = state.currentLevel;
          const step = policy.levels[levelIdx];
          if (!step) {
            await commitClaimedUpdate(state.id, {
              status: 'COMPLETED',
              resolvedReason: 'ALL_LEVELS_EXHAUSTED',
              nextTriggerAt: null,
            });
            continue;
          }

          const attempt = state.attemptsAtLevel + 1;
          try {
            await onTriggerStep({ state, policy, step, levelIndex: levelIdx, attempt });
          } catch (err: any) {
            failedCount++;
            const errMsg = sanitizeWorkerError(err) || 'ESCALATION_STEP_ERROR';
            const prevFailureCount = this.parseDeliveryFailureCount(
              prevReasonById.get(state.id) ?? (hasSqlSupport ? null : state.resolvedReason),
            );
            const nextErrCount = prevFailureCount + 1;
            this.logger.warn(`Escalation step failed for ${state.id} (failure #${nextErrCount}): ${errMsg}`);

            if (nextErrCount >= ESCALATION_MAX_DELIVERY_FAILURES) {
              await commitClaimedUpdate(state.id, {
                status: 'FAILED',
                nextTriggerAt: null,
                resolvedReason: `STEP_DELIVERY_FAILED:${nextErrCount}:${errMsg}`.slice(0, 240),
              });
            } else {
              const backoffMs = Math.min(300_000, Math.pow(2, nextErrCount) * 15_000);
              await commitClaimedUpdate(state.id, {
                status: 'ACTIVE',
                nextTriggerAt: new Date(Date.now() + backoffMs),
                resolvedReason: `DELIVERY_ERR:${nextErrCount}:${errMsg}`.slice(0, 240),
              });
            }
            continue;
          }

          const maxAttempts = Math.max(1, Number(step.maxAttempts || 1));
          const committed = await (async () => {
            if (attempt < maxAttempts) {
              const repeatMin = Math.max(5, Number(step.repeatIntervalMinutes || step.delayMinutes || 60));
              return commitClaimedUpdate(state.id, {
                status: 'ACTIVE',
                attemptsAtLevel: attempt,
                nextTriggerAt: new Date(Date.now() + repeatMin * 60_000),
                resolvedReason: null,
              });
            }
            const nextLevelIdx = levelIdx + 1;
            const nextStep = policy.levels[nextLevelIdx];
            if (!nextStep) {
              return commitClaimedUpdate(state.id, {
                attemptsAtLevel: attempt,
                status: 'COMPLETED',
                resolvedReason: 'ALL_LEVELS_COMPLETED',
                nextTriggerAt: null,
              });
            }
            const delayMin = Math.max(1, Number(nextStep.delayMinutes || 60));
            return commitClaimedUpdate(state.id, {
              status: 'ACTIVE',
              currentLevel: nextLevelIdx,
              attemptsAtLevel: 0,
              nextTriggerAt: new Date(Date.now() + delayMin * 60_000),
              resolvedReason: null,
            });
          })();

          if (committed) processed++;
        }

        if (!hasSqlSupport || dueStates.length < ESCALATION_BATCH_SIZE) break;
      }

      return processed;
    } catch (err: any) {
      lastError = sanitizeWorkerError(err);
      throw err;
    } finally {
      if (claimedCount > 0 || recoveredStale > 0 || lastError) {
        await recordWorkerTelemetry(this.prisma, {
          workerKey: 'notification_escalations',
          instanceId: this.instanceId,
          executionId,
          lastRunAt: new Date().toISOString(),
          lastDurationMs: Date.now() - startedMs,
          lastSuccessAt: lastError ? undefined : new Date().toISOString(),
          lastError,
          claimedCount,
          processedCount: processed,
          failedCount,
          recoveredStaleCount: recoveredStale,
        });
      }
    }
  }
}
