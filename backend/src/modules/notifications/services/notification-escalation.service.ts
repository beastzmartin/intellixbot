import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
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

@Injectable()
export class NotificationEscalationService {
  private readonly logger = new Logger(NotificationEscalationService.name);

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
        status: 'ACTIVE',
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

  async processDueEscalations(
    onTriggerStep: (params: {
      state: any;
      policy: ReturnType<NotificationEscalationService['hydratePolicy']>;
      step: EscalationLevelStep;
      levelIndex: number;
      attempt: number;
    }) => Promise<void>,
  ): Promise<number> {
    const now = new Date();
    const dueStates = await this.prisma.notificationEscalationState.findMany({
      where: {
        status: 'ACTIVE',
        nextTriggerAt: { lte: now },
      },
      include: { policy: true },
      take: 50,
    });

    let processed = 0;
    for (const state of dueStates) {
      if (!state.policy?.isEnabled) {
        await this.prisma.notificationEscalationState.update({
          where: { id: state.id },
          data: { status: 'CANCELLED', resolvedReason: 'POLICY_DISABLED', nextTriggerAt: null },
        });
        continue;
      }

      const policy = this.hydratePolicy(state.policy);
      const stopReason = await this.isStopConditionMet(state, policy.stopConditions);
      if (stopReason) {
        await this.prisma.notificationEscalationState.update({
          where: { id: state.id },
          data: { status: 'RESOLVED', resolvedReason: stopReason, nextTriggerAt: null },
        });
        continue;
      }

      const levelIdx = state.currentLevel;
      const step = policy.levels[levelIdx];
      if (!step) {
        await this.prisma.notificationEscalationState.update({
          where: { id: state.id },
          data: { status: 'COMPLETED', resolvedReason: 'ALL_LEVELS_EXHAUSTED', nextTriggerAt: null },
        });
        continue;
      }

      const attempt = state.attemptsAtLevel + 1;
      try {
        await onTriggerStep({ state, policy, step, levelIndex: levelIdx, attempt });
        processed++;
      } catch (err: any) {
        this.logger.warn(`Escalation step failed for ${state.id}: ${err?.message}`);
      }

      const maxAttempts = Math.max(1, Number(step.maxAttempts || 1));
      if (attempt < maxAttempts) {
        const repeatMin = Math.max(5, Number(step.repeatIntervalMinutes || step.delayMinutes || 60));
        await this.prisma.notificationEscalationState.update({
          where: { id: state.id },
          data: {
            attemptsAtLevel: attempt,
            nextTriggerAt: new Date(now.getTime() + repeatMin * 60_000),
          },
        });
      } else {
        const nextLevelIdx = levelIdx + 1;
        const nextStep = policy.levels[nextLevelIdx];
        if (!nextStep) {
          await this.prisma.notificationEscalationState.update({
            where: { id: state.id },
            data: {
              attemptsAtLevel: attempt,
              status: 'COMPLETED',
              resolvedReason: 'ALL_LEVELS_COMPLETED',
              nextTriggerAt: null,
            },
          });
        } else {
          const delayMin = Math.max(1, Number(nextStep.delayMinutes || 60));
          await this.prisma.notificationEscalationState.update({
            where: { id: state.id },
            data: {
              currentLevel: nextLevelIdx,
              attemptsAtLevel: 0,
              nextTriggerAt: new Date(now.getTime() + delayMin * 60_000),
            },
          });
        }
      }
    }

    return processed;
  }
}
