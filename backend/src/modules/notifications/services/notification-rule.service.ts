import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { getZonedParts, normalizeTimeZone } from '../../../common/utils/timezone-date.util';
import {
  DeliveryRoutingMode,
  NotificationChannelType,
  NotificationPriority,
  NotificationRecipientType,
} from '../constants/notification.types';
import { NotificationAuditService } from './notification-audit.service';
import { NotificationRecipientService } from './notification-recipient.service';
import {
  getEquivalentNotificationEventKeys,
  normalizeNotificationEventKey,
} from '../constants/notification-event-registry';
import { AudienceSpec, normalizeAudienceSpec } from '../constants/notification-audience';

export interface RuleActor {
  userId?: string | null;
  label?: string | null;
  ipAddress?: string | null;
}

export interface RuleConditionInput {
  field: string;
  operator: string;
  value?: any;
  sortOrder?: number;
}

export interface RuleActionInput {
  recipientTypes: NotificationRecipientType[];
  specificUserIds?: string[];
  specificRoleKeys?: string[];
  audience?: AudienceSpec | Record<string, any> | null;
  channels: NotificationChannelType[];
  deliveryTiming?: string;
  delayMinutes?: number;
  targetLocalTime?: string | null;
  templateId?: string | null;
  priorityOverride?: NotificationPriority | null;
  routingMode?: DeliveryRoutingMode;
  fallbackChannel?: NotificationChannelType | null;
  sortOrder?: number;
}

export interface UpsertNotificationRuleInput {
  name: string;
  description?: string | null;
  eventKey: string;
  logicalOperator?: 'AND' | 'OR';
  priorityOrder?: number;
  status?: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  scopeType?: 'WORKSPACE' | 'DEPARTMENT' | 'PROJECT';
  scopeId?: string | null;
  suppressSelf?: boolean;
  stopOnMatch?: boolean;
  conditions?: RuleConditionInput[];
  actions: RuleActionInput[];
}

@Injectable()
export class NotificationRuleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: NotificationAuditService,
    private readonly recipientService: NotificationRecipientService,
  ) {}

  private safeJson<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private hydrateRule(row: any) {
    return {
      ...row,
      conditions: (row.conditions || []).map((c: any) => ({
        id: c.id,
        field: c.field,
        operator: c.operator,
        value: c.valueJson ? this.safeJson(c.valueJson, c.valueJson) : null,
        sortOrder: c.sortOrder,
      })),
      actions: (row.actions || []).map((a: any) => ({
        id: a.id,
        recipientTypes: this.safeJson<NotificationRecipientType[]>(a.recipientTypesJson, []),
        specificUserIds: this.safeJson<string[]>(a.specificUserIdsJson, []),
        specificRoleKeys: this.safeJson<string[]>(a.specificRoleKeysJson, []),
        audience: normalizeAudienceSpec(a.audienceJson),
        channels: this.safeJson<NotificationChannelType[]>(a.channelsJson, ['IN_APP']),
        deliveryTiming: a.deliveryTiming,
        delayMinutes: a.delayMinutes,
        targetLocalTime: a.targetLocalTime,
        templateId: a.templateId,
        priorityOverride: a.priorityOverride,
        routingMode: (a.routingMode || 'ALL_SELECTED') as DeliveryRoutingMode,
        fallbackChannel: a.fallbackChannel,
        sortOrder: a.sortOrder,
      })),
    };
  }

  async listRules(workspaceId: string, filter?: { eventKey?: string; status?: string }) {
    const where: any = { workspaceId };
    if (filter?.eventKey) {
      const equiv = getEquivalentNotificationEventKeys(filter.eventKey);
      where.eventKey = equiv.length > 1 ? { in: equiv } : equiv[0] || filter.eventKey;
    }
    if (filter?.status) where.status = filter.status;
    else where.status = { not: 'ARCHIVED' };

    const rows = await this.prisma.notificationRule.findMany({
      where,
      orderBy: [{ priorityOrder: 'asc' }, { createdAt: 'asc' }],
      include: {
        conditions: { orderBy: { sortOrder: 'asc' } },
        actions: { orderBy: { sortOrder: 'asc' } },
      },
    });
    return rows.map((r) => this.hydrateRule(r));
  }

  async getRule(workspaceId: string, ruleId: string) {
    const row = await this.prisma.notificationRule.findFirst({
      where: { id: ruleId, workspaceId },
      include: {
        conditions: { orderBy: { sortOrder: 'asc' } },
        actions: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!row) throw new NotFoundException({ code: 'RULE_NOT_FOUND', message: 'Notification rule not found.' });
    return this.hydrateRule(row);
  }

  async createRule(workspaceId: string, input: UpsertNotificationRuleInput, actor: RuleActor) {
    if (!input.name?.trim() || !input.eventKey?.trim()) {
      throw new BadRequestException({ code: 'INVALID_RULE', message: 'Rule name and eventKey are required.' });
    }
    if (!input.actions || input.actions.length === 0) {
      throw new BadRequestException({ code: 'RULE_ACTIONS_REQUIRED', message: 'At least one notification action is required.' });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const rule = await tx.notificationRule.create({
        data: {
          workspaceId,
          name: input.name.trim(),
          description: input.description || null,
          eventKey: normalizeNotificationEventKey(input.eventKey.trim()),
          logicalOperator: input.logicalOperator === 'OR' ? 'OR' : 'AND',
          priorityOrder: input.priorityOrder ?? 100,
          status: input.status || 'ACTIVE',
          scopeType: input.scopeType || 'WORKSPACE',
          scopeId: input.scopeId || null,
          suppressSelf: input.suppressSelf ?? true,
          stopOnMatch: input.stopOnMatch ?? false,
          createdBy: actor.userId || null,
          updatedBy: actor.userId || null,
        },
      });

      if (input.conditions?.length) {
        await tx.notificationRuleCondition.createMany({
          data: input.conditions.map((c, idx) => ({
            ruleId: rule.id,
            field: c.field,
            operator: c.operator,
            valueJson: c.value !== undefined ? JSON.stringify(c.value) : null,
            sortOrder: c.sortOrder ?? idx,
          })),
        });
      }

      await tx.notificationRuleAction.createMany({
        data: input.actions.map((a, idx) => ({
          ruleId: rule.id,
          recipientTypesJson: JSON.stringify(a.recipientTypes || []),
          specificUserIdsJson: JSON.stringify(a.specificUserIds || []),
          specificRoleKeysJson: JSON.stringify(a.specificRoleKeys || []),
          audienceJson: JSON.stringify(normalizeAudienceSpec(a.audience)),
          channelsJson: JSON.stringify(a.channels?.length ? a.channels : ['IN_APP']),
          deliveryTiming: a.deliveryTiming || 'IMMEDIATE',
          delayMinutes: Number(a.delayMinutes || 0),
          targetLocalTime: a.targetLocalTime || null,
          templateId: a.templateId || null,
          priorityOverride: a.priorityOverride || null,
          routingMode: a.routingMode || 'ALL_SELECTED',
          fallbackChannel: a.fallbackChannel || null,
          sortOrder: a.sortOrder ?? idx,
        })),
      });

      return tx.notificationRule.findUnique({
        where: { id: rule.id },
        include: {
          conditions: { orderBy: { sortOrder: 'asc' } },
          actions: { orderBy: { sortOrder: 'asc' } },
        },
      });
    });

    const hydrated = this.hydrateRule(created);
    await this.audit.record({
      scope: 'WORKSPACE',
      workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'NOTIFICATION_RULE_CREATED',
      targetType: 'notification_rule',
      targetId: hydrated.id,
      after: hydrated,
      ipAddress: actor.ipAddress,
    });
    return hydrated;
  }

  async updateRule(workspaceId: string, ruleId: string, input: Partial<UpsertNotificationRuleInput>, actor: RuleActor) {
    const before = await this.getRule(workspaceId, ruleId);

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.notificationRule.update({
        where: { id: ruleId },
        data: {
          name: input.name !== undefined ? input.name.trim() : before.name,
          description: input.description !== undefined ? input.description : before.description,
          eventKey: input.eventKey !== undefined ? normalizeNotificationEventKey(input.eventKey.trim()) : before.eventKey,
          logicalOperator: input.logicalOperator !== undefined ? input.logicalOperator : before.logicalOperator,
          priorityOrder: input.priorityOrder !== undefined ? input.priorityOrder : before.priorityOrder,
          status: input.status !== undefined ? input.status : before.status,
          scopeType: input.scopeType !== undefined ? input.scopeType : before.scopeType,
          scopeId: input.scopeId !== undefined ? input.scopeId : before.scopeId,
          suppressSelf: input.suppressSelf !== undefined ? input.suppressSelf : before.suppressSelf,
          stopOnMatch: input.stopOnMatch !== undefined ? input.stopOnMatch : before.stopOnMatch,
          updatedBy: actor.userId || null,
        },
      });

      if (input.conditions) {
        await tx.notificationRuleCondition.deleteMany({ where: { ruleId } });
        if (input.conditions.length > 0) {
          await tx.notificationRuleCondition.createMany({
            data: input.conditions.map((c, idx) => ({
              ruleId,
              field: c.field,
              operator: c.operator,
              valueJson: c.value !== undefined ? JSON.stringify(c.value) : null,
              sortOrder: c.sortOrder ?? idx,
            })),
          });
        }
      }

      if (input.actions) {
        if (input.actions.length === 0) {
          throw new BadRequestException({ code: 'RULE_ACTIONS_REQUIRED', message: 'Rule must retain at least one action.' });
        }
        await tx.notificationRuleAction.deleteMany({ where: { ruleId } });
        await tx.notificationRuleAction.createMany({
          data: input.actions.map((a, idx) => ({
            ruleId,
            recipientTypesJson: JSON.stringify(a.recipientTypes || []),
            specificUserIdsJson: JSON.stringify(a.specificUserIds || []),
            specificRoleKeysJson: JSON.stringify(a.specificRoleKeys || []),
          audienceJson: JSON.stringify(normalizeAudienceSpec(a.audience)),
            channelsJson: JSON.stringify(a.channels?.length ? a.channels : ['IN_APP']),
            deliveryTiming: a.deliveryTiming || 'IMMEDIATE',
            delayMinutes: Number(a.delayMinutes || 0),
            targetLocalTime: a.targetLocalTime || null,
            templateId: a.templateId || null,
            priorityOverride: a.priorityOverride || null,
            routingMode: a.routingMode || 'ALL_SELECTED',
            fallbackChannel: a.fallbackChannel || null,
            sortOrder: a.sortOrder ?? idx,
          })),
        });
      }

      return tx.notificationRule.findUnique({
        where: { id: ruleId },
        include: {
          conditions: { orderBy: { sortOrder: 'asc' } },
          actions: { orderBy: { sortOrder: 'asc' } },
        },
      });
    });

    const hydrated = this.hydrateRule(updated);
    await this.audit.record({
      scope: 'WORKSPACE',
      workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'NOTIFICATION_RULE_UPDATED',
      targetType: 'notification_rule',
      targetId: ruleId,
      before,
      after: hydrated,
      ipAddress: actor.ipAddress,
    });
    return hydrated;
  }

  async duplicateRule(workspaceId: string, ruleId: string, actor: RuleActor) {
    const src = await this.getRule(workspaceId, ruleId);
    return this.createRule(
      workspaceId,
      {
        name: `${src.name} (Copy)`,
        description: src.description,
        eventKey: src.eventKey,
        logicalOperator: src.logicalOperator,
        priorityOrder: src.priorityOrder + 1,
        status: 'PAUSED',
        scopeType: src.scopeType,
        scopeId: src.scopeId,
        suppressSelf: src.suppressSelf,
        stopOnMatch: src.stopOnMatch,
        conditions: src.conditions,
        actions: src.actions,
      },
      actor,
    );
  }

  async toggleRule(workspaceId: string, ruleId: string, status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED', actor: RuleActor) {
    const before = await this.getRule(workspaceId, ruleId);
    await this.prisma.notificationRule.update({
      where: { id: ruleId },
      data: {
        status,
        archivedAt: status === 'ARCHIVED' ? new Date() : null,
        updatedBy: actor.userId || null,
      },
    });
    await this.audit.record({
      scope: 'WORKSPACE',
      workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'NOTIFICATION_RULE_TOGGLED',
      targetType: 'notification_rule',
      targetId: ruleId,
      before: { status: before.status },
      after: { status },
      ipAddress: actor.ipAddress,
    });
    return this.getRule(workspaceId, ruleId);
  }

  async reorderRules(workspaceId: string, orderedRuleIds: string[], actor: RuleActor) {
    await this.prisma.$transaction(
      orderedRuleIds.map((id, idx) =>
        this.prisma.notificationRule.updateMany({
          where: { id, workspaceId },
          data: { priorityOrder: (idx + 1) * 10, updatedBy: actor.userId || null },
        }),
      ),
    );
    await this.audit.record({
      scope: 'WORKSPACE',
      workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'NOTIFICATION_RULES_REORDERED',
      targetType: 'notification_rule',
      targetId: workspaceId,
      after: { orderedRuleIds },
      ipAddress: actor.ipAddress,
    });
    return this.listRules(workspaceId);
  }

  evaluateCondition(
    cond: { field: string; operator: string; value?: any },
    factMap: Record<string, any>,
    workspaceTimezone = 'UTC',
  ): boolean {
    const field = cond.field;
    const op = String(cond.operator || 'EQUALS').toUpperCase();

    if (field === 'workingHours' || op === 'WITHIN_HOURS') {
      const tz = normalizeTimeZone(String(cond.value?.timezone || workspaceTimezone), 'UTC');
      const parts = getZonedParts(new Date(), tz);
      const isoDay = parts.weekday === 0 ? 7 : parts.weekday;
      const days: number[] = Array.isArray(cond.value?.days) ? cond.value.days : [1, 2, 3, 4, 5];
      const [sH, sM] = String(cond.value?.start || '09:00').split(':').map(Number);
      const [eH, eM] = String(cond.value?.end || '18:00').split(':').map(Number);
      const cur = parts.hour * 60 + parts.minute;
      const start = (sH || 9) * 60 + (sM || 0);
      const end = (eH || 18) * 60 + (eM || 0);
      const within = days.includes(isoDay) && cur >= start && cur <= end;
      return op === 'NOT_IN' || op === 'NOT_EQUALS' ? !within : within;
    }

    let actual = factMap[field];
    if (actual === undefined && field.startsWith('customField:') && factMap.customFields) {
      actual = factMap.customFields[field.slice('customField:'.length)];
    }

    const expected = cond.value;
    if (op === 'IS_EMPTY') {
      return actual === null || actual === undefined || actual === '' || (Array.isArray(actual) && actual.length === 0);
    }
    if (op === 'IS_NOT_EMPTY') {
      return !(actual === null || actual === undefined || actual === '' || (Array.isArray(actual) && actual.length === 0));
    }
    if (op === 'EQUALS') {
      if (Array.isArray(actual)) return actual.includes(expected);
      return String(actual ?? '').toLowerCase() === String(expected ?? '').toLowerCase();
    }
    if (op === 'NOT_EQUALS') {
      if (Array.isArray(actual)) return !actual.includes(expected);
      return String(actual ?? '').toLowerCase() !== String(expected ?? '').toLowerCase();
    }
    if (op === 'IN') {
      const list = Array.isArray(expected) ? expected.map((v) => String(v).toLowerCase()) : [String(expected).toLowerCase()];
      if (Array.isArray(actual)) return actual.some((a) => list.includes(String(a).toLowerCase()));
      return list.includes(String(actual ?? '').toLowerCase());
    }
    if (op === 'NOT_IN') {
      const list = Array.isArray(expected) ? expected.map((v) => String(v).toLowerCase()) : [String(expected).toLowerCase()];
      if (Array.isArray(actual)) return !actual.some((a) => list.includes(String(a).toLowerCase()));
      return !list.includes(String(actual ?? '').toLowerCase());
    }
    if (op === 'CONTAINS') {
      if (Array.isArray(actual)) return actual.some((a) => String(a).toLowerCase().includes(String(expected ?? '').toLowerCase()));
      return String(actual ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    }
    if (op === 'BEFORE' || op === 'AFTER') {
      const aDate = actual ? new Date(actual).getTime() : NaN;
      const bDate = expected ? new Date(expected).getTime() : NaN;
      if (Number.isNaN(aDate) || Number.isNaN(bDate)) return false;
      return op === 'BEFORE' ? aDate < bDate : aDate > bDate;
    }
    return false;
  }

  async evaluateRulesForEvent(params: {
    workspaceId: string;
    eventKey: string;
    departmentId?: string | null;
    projectId?: string | null;
    facts: Record<string, any>;
    workspaceTimezone?: string;
  }): Promise<{
    matchedRules: Array<{
      rule: ReturnType<NotificationRuleService['hydrateRule']>;
      actions: any[];
    }>;
  }> {
    const equivalentKeys = Array.from(new Set([...getEquivalentNotificationEventKeys(params.eventKey), '*']));
    const activeRules = await this.prisma.notificationRule.findMany({
      where: {
        workspaceId: params.workspaceId,
        status: 'ACTIVE',
        eventKey: { in: equivalentKeys },
      },
      orderBy: [{ priorityOrder: 'asc' }, { createdAt: 'asc' }],
      include: {
        conditions: { orderBy: { sortOrder: 'asc' } },
        actions: { orderBy: { sortOrder: 'asc' } },
      },
    });

    const matchedRules: Array<{ rule: any; actions: any[] }> = [];

    for (const row of activeRules) {
      if (row.scopeType === 'DEPARTMENT' && row.scopeId && row.scopeId !== params.departmentId) {
        continue;
      }
      if (row.scopeType === 'PROJECT' && row.scopeId && row.scopeId !== params.projectId) {
        continue;
      }

      const rule = this.hydrateRule(row);
      const conditions = rule.conditions || [];
      let matched = true;
      if (conditions.length > 0) {
        if (rule.logicalOperator === 'OR') {
          matched = conditions.some((c: any) => this.evaluateCondition(c, params.facts, params.workspaceTimezone));
        } else {
          matched = conditions.every((c: any) => this.evaluateCondition(c, params.facts, params.workspaceTimezone));
        }
      }

      if (matched) {
        matchedRules.push({ rule, actions: rule.actions });
        if (rule.stopOnMatch) break;
      }
    }

    return { matchedRules };
  }

  async testRulePreview(
    workspaceId: string,
    dto: {
      ruleId?: string;
      logicalOperator?: 'AND' | 'OR';
      conditions?: RuleConditionInput[];
      actions?: RuleActionInput[];
      sampleFacts: Record<string, any>;
      resourceType?: string;
      resourceId?: string;
    },
  ) {
    let conditions = dto.conditions || [];
    let actions = dto.actions || [];
    let logicalOperator = dto.logicalOperator || 'AND';

    if (dto.ruleId) {
      const existing = await this.getRule(workspaceId, dto.ruleId);
      conditions = existing.conditions;
      actions = existing.actions;
      logicalOperator = existing.logicalOperator;
    }

    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { timezone: true },
    });

    const conditionResults = conditions.map((c) => ({
      field: c.field,
      operator: c.operator,
      value: c.value,
      matched: this.evaluateCondition(c, dto.sampleFacts || {}, ws?.timezone || 'UTC'),
    }));

    const overallMatched =
      conditionResults.length === 0
        ? true
        : logicalOperator === 'OR'
        ? conditionResults.some((r) => r.matched)
        : conditionResults.every((r) => r.matched);

    let previewRecipients: any[] = [];
    if (overallMatched && actions.length > 0) {
      const firstAction = actions[0];
      previewRecipients = await this.recipientService.resolveRecipients({
        workspaceId,
        recipientTypes: firstAction.recipientTypes || [],
        specificUserIds: firstAction.specificUserIds,
        specificRoleKeys: firstAction.specificRoleKeys,
        audience: normalizeAudienceSpec(firstAction.audience),
        resourceType: dto.resourceType || 'TASK',
        resourceId: dto.resourceId || String(dto.sampleFacts?.resourceId || ''),
        departmentId: dto.sampleFacts?.departmentId || null,
        projectId: dto.sampleFacts?.projectId || null,
        suppressSelf: false,
      });
    }

    return {
      overallMatched,
      logicalOperator,
      conditionResults,
      actionsTriggered: overallMatched ? actions : [],
      previewRecipientsCount: previewRecipients.length,
      previewRecipients,
    };
  }
}
