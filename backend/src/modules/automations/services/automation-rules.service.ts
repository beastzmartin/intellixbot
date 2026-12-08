import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { runSimulated } from '../../../common/simulation/simulation-guard';
import { actionByKey, catalogView, triggerByKey } from '../domain/catalog';
import {
  Issue,
  RuleDefinition,
  effectiveTrigger,
  emptyDefinition,
  evaluateConditions,
  normalizeDefinition,
  renderTemplate,
  summarize,
  validateDefinition,
} from '../domain/definition';
import { nextFireAt } from '../domain/schedule';
import { EXAMPLES } from '../domain/examples';
import { AutomationContextService } from './automation-context.service';
import { AutomationActionsService, actionErrorMessage } from './automation-actions.service';
import { AutomationRuntimeService } from './automation-runtime.service';
import { AutomationPolicyService } from './automation-policy.service';
import { AutomationWebhooksService } from './automation-webhooks.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { Optional } from '@nestjs/common';

const MESSAGE_KEYS = ['notify.in_app', 'notify.email', 'notify.whatsapp'];
const PREMIUM_KEYS = new Set(['webhook.send', 'webhook.received']);

const P = PermissionKey;
const VISIBLE_STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED', 'ERROR'];

export interface RuleListQuery {
  search?: string;
  status?: string;
  module?: string;
  sort?: 'updated' | 'name' | 'lastRun' | 'runs';
}
export interface RunListQuery {
  ruleId?: string;
  status?: string;
  triggerKey?: string;
  from?: string;
  to?: string;
  runId?: string;
  actionKey?: string;
  mode?: string;
  page?: number;
}

/** Rule lifecycle, versions, dry runs and history for Automation Studio (DEC-301). */
@Injectable()
export class AutomationRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly context: AutomationContextService,
    private readonly actions: AutomationActionsService,
    private readonly runtime: AutomationRuntimeService,
    private readonly policy: AutomationPolicyService,
    private readonly webhooks: AutomationWebhooksService,
    private readonly secretBox: SecretBoxService,
    @Optional() private readonly entitlements?: EntitlementsService,
  ) {}

  /** Plan limit, or null for unlimited (no limit set on the plan). */
  private async planLimit(workspaceId: string, key: string): Promise<number | null> {
    if (!this.entitlements) return null;
    const e = await this.entitlements.forWorkspace(workspaceId).catch(() => null);
    const v = e?.limits?.[key];
    return v === undefined ? null : v;
  }

  private need(userId: string, workspaceId: string, p: PermissionKey) {
    return this.authz.assertPermission(userId, p, { workspaceId });
  }

  private async rule(workspaceId: string, ruleId: string) {
    const r = await this.prisma.automationRule.findFirst({ where: { id: ruleId, workspaceId } });
    if (!r)
      throw new NotFoundException({
        code: 'AUTOMATION_NOT_FOUND',
        message: 'This automation rule does not exist in this workspace.',
      });
    return r;
  }

  private view(
    r: Awaited<ReturnType<AutomationRulesService['rule']>>,
    extra: Record<string, unknown> = {},
  ) {
    const draft = normalizeDefinition(r.draft);
    const trig = triggerByKey.get(draft.trigger.key);
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      status: r.status,
      draft,
      draftRevision: r.draftRevision,
      summary: summarize(draft),
      triggerKey: draft.trigger.key || null,
      triggerLabel: trig?.label ?? null,
      module: trig?.module ?? null,
      actionLabels: draft.actions.map((a) => actionByKey.get(a.key)?.label ?? a.key),
      publishedVersion: r.publishedVersion,
      liveTriggerKey: r.triggerKey,
      errorReason: r.errorReason,
      nextFireAt: r.nextFireAt,
      totalRuns: r.totalRuns,
      lastRunAt: r.lastRunAt,
      lastRunStatus: r.lastRunStatus,
      ownerId: r.ownerId,
      createdById: r.createdById,
      updatedById: r.updatedById,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      archivedAt: r.archivedAt,
      ...extra,
    };
  }

  // ------------------------------------------------------------------------------------------ reads

  catalog() {
    return catalogView();
  }

  /** An example is usable when its trigger and every action exist and are available here. */
  private exampleUsable(e: (typeof EXAMPLES)[number]): boolean {
    const t = triggerByKey.get(e.definition.trigger.key);
    return Boolean(
      t &&
      t.availability.state === 'AVAILABLE' &&
      e.definition.actions.every((a) => actionByKey.get(a.key)?.availability.state === 'AVAILABLE'),
    );
  }

  examples() {
    return EXAMPLES.map((e) => {
      const usable = this.exampleUsable(e);
      const t = triggerByKey.get(e.definition.trigger.key);
      const reason = !usable
        ? t?.availability.state === 'UNAVAILABLE'
          ? t.availability.reason
          : e.definition.actions
              .map((a) => actionByKey.get(a.key))
              .find((a) => a?.availability.state === 'UNAVAILABLE')?.availability
        : null;
      return {
        ...e,
        summary: summarize(e.definition),
        triggerLabel: t?.label ?? e.definition.trigger.key,
        actionLabels: e.definition.actions.map((a) => actionByKey.get(a.key)?.label ?? a.key),
        conditionCount: e.definition.conditions.items.length,
        usable,
        unavailableReason:
          typeof reason === 'string' ? reason : reason && 'reason' in reason ? reason.reason : null,
      };
    });
  }

  /** Names and choices the editor needs, limited to this workspace. */
  async options(userId: string, workspaceId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_READ);
    const [members, statuses, lists, departments, ws] = await Promise.all([
      this.prisma.workspaceMembership.findMany({
        where: { workspaceId, status: 'ACTIVE' },
        select: { userId: true, user: { select: { displayName: true } } },
        take: 500,
      }),
      this.prisma.taskStatus.findMany({
        where: { workspaceId },
        select: { id: true, name: true, category: true, projectId: true },
        orderBy: { sortOrder: 'asc' },
        take: 300,
      }),
      this.prisma.taskList.findMany({
        where: { workspaceId, deletedAt: null, archivedAt: null },
        select: { id: true, name: true, project: { select: { name: true } } },
        take: 300,
      }),
      this.prisma.department.findMany({
        where: { workspaceId, deletedAt: null, status: 'ACTIVE' },
        select: { id: true, name: true },
        take: 300,
      }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }),
    ]);
    const [teams, senders, smtp, credentials] = await Promise.all([
      this.prisma.team
        .findMany({
          where: { workspaceId, status: 'ACTIVE' },
          select: { id: true, name: true },
          take: 300,
        })
        .catch(() => []),
      this.prisma.integrationConnection.findMany({
        where: {
          workspaceId,
          providerKey: 'WHATSAPP_CLOUD',
          scope: 'WORKSPACE',
          isEnabled: true,
          status: { in: ['CONNECTED', 'ERROR'] },
        },
        select: {
          id: true,
          name: true,
          externalAccount: true,
          status: true,
          consecutiveFailures: true,
          whatsappTemplates: {
            where: { status: 'APPROVED' },
            select: {
              name: true,
              language: true,
              category: true,
              bodyParamCount: true,
              componentsJson: true,
            },
          },
        },
      }),
      this.prisma.integrationConnection.findFirst({
        where: {
          workspaceId,
          providerKey: 'SMTP',
          scope: 'WORKSPACE',
          isEnabled: true,
          status: { in: ['CONNECTED', 'ERROR'] },
        },
        select: { id: true, name: true, status: true },
      }),
      this.prisma.automationCredential.findMany({
        where: { workspaceId },
        select: { id: true, name: true, kind: true, hint: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return {
      timezone: ws?.timezone || 'UTC',
      members: members.map((m) => ({ id: m.userId, name: m.user?.displayName || 'Member' })),
      statuses,
      taskLists: lists.map((l) => ({
        id: l.id,
        name: l.project?.name ? `${l.project.name} / ${l.name}` : l.name,
      })),
      departments,
      teams,
      whatsappSenders: senders.map((c) => ({
        id: c.id,
        name: c.name,
        number: c.externalAccount,
        healthy: c.status === 'CONNECTED' && c.consecutiveFailures < 5,
        templates: c.whatsappTemplates
          .filter((t) => String(t.category || '').toUpperCase() !== 'AUTHENTICATION')
          .map((t) => ({
            name: t.name,
            language: t.language,
            category: t.category,
            paramCount: t.bodyParamCount,
            body: whatsappPreview(t.componentsJson, []),
          })),
      })),
      email: smtp
        ? { connected: true, name: smtp.name, healthy: smtp.status === 'CONNECTED' }
        : { connected: false },
      credentials,
    };
  }

  async list(userId: string, workspaceId: string, q: RuleListQuery) {
    await this.need(userId, workspaceId, P.AUTOMATION_READ);
    const where: Prisma.AutomationRuleWhereInput = {
      workspaceId,
      status: q.status ? q.status : { in: VISIBLE_STATUSES },
      ...(q.search
        ? {
            OR: [
              { name: { contains: q.search, mode: 'insensitive' } },
              { description: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const orderBy: Prisma.AutomationRuleOrderByWithRelationInput =
      q.sort === 'name'
        ? { name: 'asc' }
        : q.sort === 'lastRun'
          ? { lastRunAt: { sort: 'desc', nulls: 'last' } }
          : q.sort === 'runs'
            ? { totalRuns: 'desc' }
            : { updatedAt: 'desc' };
    const rows = await this.prisma.automationRule.findMany({ where, orderBy, take: 500 });
    let rules = rows.map((r) => this.view(r));
    if (q.module) rules = rules.filter((r) => r.module === q.module);
    const people = await this.names(
      workspaceId,
      rules.map((r) => r.createdById),
    );
    const [byStatus, runStats] = await Promise.all([
      this.prisma.automationRule.groupBy({ by: ['status'], where: { workspaceId }, _count: true }),
      this.prisma.automationRun.groupBy({
        by: ['status'],
        where: { workspaceId, mode: 'LIVE' },
        _count: true,
      }),
    ]);
    const count = (rows: Array<{ status: string; _count: number }>, s: string[]) =>
      rows.filter((x) => s.includes(x.status)).reduce((n, x) => n + x._count, 0);
    return {
      rules: rules.map((r) => ({
        ...r,
        createdByName: people.get(r.createdById) || 'Former member',
      })),
      stats: {
        total: count(byStatus, VISIBLE_STATUSES),
        active: count(byStatus, ['ACTIVE']),
        paused: count(byStatus, ['PAUSED']),
        draft: count(byStatus, ['DRAFT']),
        error: count(byStatus, ['ERROR']),
        runs: count(runStats, [
          'SUCCEEDED',
          'PARTIAL',
          'FAILED',
          'CANCELLED',
          'QUEUED',
          'RUNNING',
          'WAITING',
        ]),
        succeeded: count(runStats, ['SUCCEEDED']),
        failed: count(runStats, ['FAILED', 'PARTIAL']),
        skipped: count(runStats, ['SKIPPED']),
        inProgress: count(runStats, ['QUEUED', 'RUNNING', 'WAITING']),
      },
    };
  }

  async get(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_READ);
    const r = await this.rule(workspaceId, ruleId);
    const draft = normalizeDefinition(r.draft);
    const live = r.publishedVersionId
      ? await this.prisma.automationRuleVersion.findUnique({ where: { id: r.publishedVersionId } })
      : null;
    const liveDef = live ? normalizeDefinition(live.definition) : null;
    return this.view(r, {
      issues: validateDefinition(draft),
      liveSummary: liveDef ? summarize(liveDef) : null,
      draftDiffersFromLive: liveDef ? JSON.stringify(liveDef) !== JSON.stringify(draft) : null,
    });
  }

  async versions(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_READ);
    await this.rule(workspaceId, ruleId);
    const rows = await this.prisma.automationRuleVersion.findMany({
      where: { ruleId },
      orderBy: { version: 'desc' },
      take: 50,
    });
    const people = await this.names(
      workspaceId,
      rows.map((v) => v.publishedById),
    );
    return rows.map((v) => ({
      id: v.id,
      version: v.version,
      summary: summarize(normalizeDefinition(v.definition)),
      publishedById: v.publishedById,
      publishedByName: people.get(v.publishedById) || 'Former member',
      createdAt: v.createdAt,
    }));
  }

  // ------------------------------------------------------------------------------------------ writes

  async create(
    userId: string,
    workspaceId: string,
    body: { name: string; description?: string | null; definition?: unknown; exampleId?: string },
  ) {
    await this.need(userId, workspaceId, P.AUTOMATION_CREATE);
    const example = body.exampleId ? EXAMPLES.find((e) => e.id === body.exampleId) : null;
    if (body.exampleId && !example)
      throw new BadRequestException({
        code: 'EXAMPLE_NOT_FOUND',
        message: 'This example does not exist.',
      });
    let def: RuleDefinition = example
      ? structuredClone(example.definition)
      : body.definition
        ? normalizeDefinition(body.definition)
        : emptyDefinition();
    if (def.trigger.config?.schedule) {
      const ws = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { timezone: true },
      });
      def = {
        ...def,
        trigger: {
          ...def.trigger,
          config: {
            ...def.trigger.config,
            schedule: { ...def.trigger.config.schedule, timezone: ws?.timezone || 'UTC' },
          },
        },
      };
    }
    const name = (body.name || example?.name || '').trim();
    if (!name)
      throw new BadRequestException({ code: 'NAME_REQUIRED', message: 'Give the rule a name.' });
    if (example && !this.exampleUsable(example))
      throw new BadRequestException({
        code: 'EXAMPLE_UNAVAILABLE',
        message: 'This example needs an integration this workspace does not have.',
      });
    await this.entitlements?.assertCapacity(workspaceId, 'automations_max');
    const r = await this.prisma.automationRule.create({
      data: {
        workspaceId,
        name: name.slice(0, 120),
        description: (body.description ?? example?.description ?? null)?.slice(0, 500) || null,
        status: 'DRAFT',
        draft: def as unknown as Prisma.InputJsonValue,
        ownerId: userId,
        createdById: userId,
        updatedById: userId,
      },
    });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.created',
      resourceType: 'automation_rule',
      resourceId: r.id,
      newValues: { name: r.name, exampleId: body.exampleId || null },
    });
    return this.get(userId, workspaceId, r.id);
  }

  /** Saves the draft. A rule that is on keeps running its published version until the draft is published. */
  async update(
    userId: string,
    workspaceId: string,
    ruleId: string,
    body: {
      name?: string;
      description?: string | null;
      definition?: unknown;
      expectedRevision?: number;
    },
  ) {
    await this.need(userId, workspaceId, P.AUTOMATION_EDIT);
    const r = await this.rule(workspaceId, ruleId);
    if (r.status === 'ARCHIVED')
      throw new BadRequestException({
        code: 'AUTOMATION_ARCHIVED',
        message: 'Restore the rule before editing it.',
      });
    if (body.expectedRevision !== undefined && body.expectedRevision !== r.draftRevision) {
      throw new ConflictException({
        code: 'AUTOMATION_EDIT_CONFLICT',
        message: 'Someone else saved this rule. Reload to see their changes.',
        currentRevision: r.draftRevision,
      });
    }
    const name = body.name !== undefined ? body.name.trim() : undefined;
    if (name === '')
      throw new BadRequestException({ code: 'NAME_REQUIRED', message: 'Give the rule a name.' });
    const updated = await this.prisma.automationRule.updateMany({
      where: { id: ruleId, workspaceId, draftRevision: r.draftRevision },
      data: {
        ...(name !== undefined ? { name: name.slice(0, 120) } : {}),
        ...(body.description !== undefined
          ? { description: body.description?.slice(0, 500) || null }
          : {}),
        ...(body.definition !== undefined
          ? { draft: normalizeDefinition(body.definition) as unknown as Prisma.InputJsonValue }
          : {}),
        draftRevision: { increment: 1 },
        updatedById: userId,
      },
    });
    if (!updated.count)
      throw new ConflictException({
        code: 'AUTOMATION_EDIT_CONFLICT',
        message: 'Someone else saved this rule. Reload to see their changes.',
      });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.updated',
      resourceType: 'automation_rule',
      resourceId: ruleId,
      previousValues: { name: r.name },
      newValues: { name: name ?? r.name },
    });
    return this.get(userId, workspaceId, ruleId);
  }

  /** Publishes the draft as a new version. Errors block; the owner's permissions for every action are checked now. */
  async publish(userId: string, workspaceId: string, ruleId: string, activate = false) {
    await this.need(userId, workspaceId, P.AUTOMATION_ACTIVATE);
    const r = await this.rule(workspaceId, ruleId);
    if (r.status === 'ARCHIVED')
      throw new BadRequestException({
        code: 'AUTOMATION_ARCHIVED',
        message: 'Restore the rule before publishing it.',
      });
    const def = normalizeDefinition(r.draft);
    const issues = await this.publishIssues(def, userId, workspaceId);
    if (issues.some((i) => i.severity === 'ERROR')) {
      throw new BadRequestException({
        code: 'AUTOMATION_INVALID',
        message: 'Fix the problems before publishing.',
        fieldIssues: issues,
      });
    }
    const last = await this.prisma.automationRuleVersion.findFirst({
      where: { ruleId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const version = (last?.version || 0) + 1;
    const status = activate || r.status === 'ACTIVE' ? 'ACTIVE' : 'PAUSED';
    if (status === 'ACTIVE' && r.status !== 'ACTIVE')
      await this.entitlements?.assertCapacity(workspaceId, 'automations_active_max');
    const now = new Date();
    const sched = def.trigger.key === 'schedule' ? def.trigger.config?.schedule : undefined;
    await this.prisma.$transaction(async (tx) => {
      const v = await tx.automationRuleVersion.create({
        data: {
          ruleId,
          version,
          definition: def as unknown as Prisma.InputJsonValue,
          publishedById: userId,
        },
      });
      await tx.automationRule.update({
        where: { id: ruleId },
        data: {
          publishedVersionId: v.id,
          publishedVersion: version,
          triggerKey: def.trigger.key,
          status,
          // The person who publishes takes responsibility: the rule acts with their permissions
          ownerId: userId,
          errorReason: null,
          nextFireAt: sched && status === 'ACTIVE' ? nextFireAt(sched, now) : null,
          updatedById: userId,
        },
      });
    });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.published',
      resourceType: 'automation_rule',
      resourceId: ruleId,
      newValues: { version, status },
    });
    // An incoming-webhook rule always has an endpoint; its secret is shown when issued (POST …/webhook)
    if (def.trigger.key === 'webhook.received' && !(await this.webhooks.view(workspaceId, ruleId)))
      await this.webhooks.issue(workspaceId, ruleId, userId);
    return this.get(userId, workspaceId, ruleId);
  }

  private async publishIssues(
    def: RuleDefinition,
    ownerId: string,
    workspaceId: string,
  ): Promise<Issue[]> {
    const issues = validateDefinition(def);
    const policy = await this.policy.get();
    if (!policy.enabled)
      issues.push({
        path: 'trigger',
        severity: 'ERROR',
        message: 'Automations are switched off for the whole platform right now.',
      });
    if (policy.disabledTriggers.includes(def.trigger.key))
      issues.push({
        path: 'trigger',
        severity: 'ERROR',
        message: 'This trigger is switched off by the platform administrator.',
      });
    const actionsLimit = Math.min(
      policy.maxActionsPerRule,
      (await this.planLimit(workspaceId, 'automation_actions_max')) ?? Infinity,
    );
    if (def.actions.length > actionsLimit)
      issues.push({
        path: 'actions',
        severity: 'ERROR',
        message: `Your plan allows at most ${actionsLimit} actions per rule.`,
      });
    if (
      def.conditions.items.some((c) => Array.isArray((c as { items?: unknown }).items)) &&
      (await this.planLimit(workspaceId, 'automation_condition_groups')) === 0
    ) {
      issues.push({
        path: 'conditions',
        severity: 'ERROR',
        message: 'Condition groups are not part of your plan.',
      });
    }
    const premiumUsed =
      PREMIUM_KEYS.has(def.trigger.key) ||
      def.actions.some(
        (a) =>
          PREMIUM_KEYS.has(a.key) || Boolean(actionByKey.get(a.key)?.module === 'Integrations'),
      );
    if (premiumUsed && (await this.planLimit(workspaceId, 'automation_premium')) === 0) {
      issues.push({
        path: 'actions',
        severity: 'ERROR',
        message: 'Webhooks and integrations are not part of your plan.',
      });
    }
    for (const [i, a] of def.actions.entries()) {
      const ad = actionByKey.get(a.key);
      if (!ad || ad.availability.state !== 'AVAILABLE') continue;
      if (policy.disabledActions.includes(a.key))
        issues.push({
          path: `actions.${i}`,
          severity: 'ERROR',
          message: `"${ad.label}" is switched off by the platform administrator.`,
        });
      try {
        await this.actions.assertAllowed(ad, { ownerId, workspaceId });
        if (MESSAGE_KEYS.includes(a.key))
          await this.actions.assertMessaging(ownerId, workspaceId, String(a.config.recipient));
        if (a.key === 'notify.email') await this.actions.assertOwnChannel(workspaceId, 'EMAIL');
        if (a.key === 'notify.whatsapp') {
          const conn = await this.actions.assertOwnChannel(
            workspaceId,
            'WHATSAPP',
            String(a.config.connectionId || ''),
          );
          await this.templateIssue(conn.id, a.config);
        }
        if (
          a.key === 'webhook.send' &&
          typeof a.config.credentialId === 'string' &&
          a.config.credentialId
        ) {
          const cred = await this.prisma.automationCredential.findFirst({
            where: { id: a.config.credentialId, workspaceId },
            select: { id: true },
          });
          if (!cred) throw new Error('The chosen credential is not in this workspace.');
        }
        if (MESSAGE_KEYS.includes(a.key) && a.config.recipient === 'TEAM') {
          const team = await this.prisma.team.findFirst({
            where: { id: String(a.config.teamId || ''), workspaceId },
            select: { id: true },
          });
          if (!team) throw new Error('The chosen team is not in this workspace.');
        }
      } catch (err) {
        issues.push({
          path: `actions.${i}`,
          severity: 'ERROR',
          message: actionErrorMessage(err).replace('The rule owner', 'You'),
        });
      }
      const refs: Array<[string, string, (id: string) => Promise<unknown>]> = [];
      if (typeof a.config.taskListId === 'string' && a.config.taskListId)
        refs.push([
          'taskListId',
          'task list',
          (id) => this.prisma.taskList.findFirst({ where: { id, workspaceId, deletedAt: null } }),
        ]);
      if (typeof a.config.statusId === 'string' && a.config.statusId)
        refs.push([
          'statusId',
          'status',
          (id) => this.prisma.taskStatus.findFirst({ where: { id, workspaceId } }),
        ]);
      for (const [key, label, find] of refs) {
        if (!(await find(String(a.config[key]))))
          issues.push({
            path: `actions.${i}.${key}`,
            severity: 'ERROR',
            message: `The chosen ${label} is not in this workspace.`,
          });
      }
      const people = [
        ...(Array.isArray(a.config.userIds) ? a.config.userIds : []),
        ...(Array.isArray(a.config.assigneeIds) ? a.config.assigneeIds : []),
      ].filter((x): x is string => typeof x === 'string');
      if (people.length) {
        const ok = await this.prisma.workspaceMembership.count({
          where: { workspaceId, userId: { in: people }, status: 'ACTIVE' },
        });
        if (ok !== new Set(people).size)
          issues.push({
            path: `actions.${i}`,
            severity: 'ERROR',
            message: 'Someone chosen here is not an active member of this workspace.',
          });
      }
    }
    return issues;
  }

  /** Template still approved and the number of values matches (values themselves are checked when sending). */
  private async templateIssue(connectionId: string, config: Record<string, unknown>) {
    const t = (config.template || {}) as { name?: string; language?: string };
    const tpl = await this.prisma.integrationWhatsAppTemplate.findFirst({
      where: { connectionId, name: String(t.name || ''), language: String(t.language || '') },
    });
    if (!tpl) throw new Error(`Template "${t.name || ''}" is not synced for this sender.`);
    if (tpl.status !== 'APPROVED')
      throw new Error(
        `Template "${tpl.name}" is ${tpl.status.toLowerCase()} in Meta; only approved templates can be sent.`,
      );
    if (String(tpl.category || '').toUpperCase() === 'AUTHENTICATION')
      throw new Error('Authentication templates are reserved for one-time codes.');
    const n = Array.isArray(config.params) ? config.params.length : 0;
    if (n !== tpl.bodyParamCount)
      throw new Error(
        `Template "${tpl.name}" needs ${tpl.bodyParamCount} values; the rule gives ${n}.`,
      );
  }

  async activate(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_ACTIVATE);
    const r = await this.rule(workspaceId, ruleId);
    if (!r.publishedVersionId) return this.publish(userId, workspaceId, ruleId, true);
    if (r.status === 'ARCHIVED')
      throw new BadRequestException({
        code: 'AUTOMATION_ARCHIVED',
        message: 'Restore the rule before turning it on.',
      });
    const live = await this.prisma.automationRuleVersion.findUnique({
      where: { id: r.publishedVersionId },
    });
    const def = normalizeDefinition(live!.definition);
    // The catalog or the owner's permissions may have changed since publishing
    const issues = await this.publishIssues(def, userId, workspaceId);
    if (issues.some((i) => i.severity === 'ERROR'))
      throw new BadRequestException({
        code: 'AUTOMATION_INVALID',
        message: 'The published version can no longer run. Fix and publish it again.',
        fieldIssues: issues,
      });
    const sched = def.trigger.key === 'schedule' ? def.trigger.config?.schedule : undefined;
    if (r.status !== 'ACTIVE')
      await this.entitlements?.assertCapacity(workspaceId, 'automations_active_max');
    await this.prisma.automationRule.update({
      where: { id: ruleId },
      data: {
        status: 'ACTIVE',
        ownerId: userId,
        errorReason: null,
        nextFireAt: sched ? nextFireAt(sched, new Date()) : null,
        updatedById: userId,
      },
    });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.activated',
      resourceType: 'automation_rule',
      resourceId: ruleId,
    });
    return this.get(userId, workspaceId, ruleId);
  }

  async pause(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_ACTIVATE);
    const r = await this.rule(workspaceId, ruleId);
    if (r.status !== 'ACTIVE' && r.status !== 'ERROR') return this.get(userId, workspaceId, ruleId);
    await this.prisma.automationRule.update({
      where: { id: ruleId },
      data: { status: 'PAUSED', nextFireAt: null, updatedById: userId },
    });
    const cancelled = await this.runtime.cancelPending(
      ruleId,
      'The rule was paused before these actions ran.',
    );
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.paused',
      resourceType: 'automation_rule',
      resourceId: ruleId,
      metadata: { cancelledRuns: cancelled },
    });
    return this.get(userId, workspaceId, ruleId);
  }

  async duplicate(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_CREATE);
    const r = await this.rule(workspaceId, ruleId);
    const copy = await this.prisma.automationRule.create({
      data: {
        workspaceId,
        name: `Copy of ${r.name}`.slice(0, 120),
        description: r.description,
        status: 'DRAFT',
        draft: r.draft as Prisma.InputJsonValue,
        ownerId: userId,
        createdById: userId,
        updatedById: userId,
      },
    });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.duplicated',
      resourceType: 'automation_rule',
      resourceId: copy.id,
      metadata: { from: ruleId },
    });
    return this.get(userId, workspaceId, copy.id);
  }

  async archive(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_DELETE);
    await this.rule(workspaceId, ruleId);
    await this.prisma.automationRule.update({
      where: { id: ruleId },
      data: { status: 'ARCHIVED', archivedAt: new Date(), nextFireAt: null, updatedById: userId },
    });
    await this.runtime.cancelPending(ruleId, 'The rule was archived before these actions ran.');
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.archived',
      resourceType: 'automation_rule',
      resourceId: ruleId,
    });
    return { id: ruleId, status: 'ARCHIVED' };
  }

  async restore(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_DELETE);
    const r = await this.rule(workspaceId, ruleId);
    if (r.status !== 'ARCHIVED') return this.get(userId, workspaceId, ruleId);
    await this.prisma.automationRule.update({
      where: { id: ruleId },
      data: {
        status: r.publishedVersionId ? 'PAUSED' : 'DRAFT',
        archivedAt: null,
        updatedById: userId,
      },
    });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.restored',
      resourceType: 'automation_rule',
      resourceId: ruleId,
    });
    return this.get(userId, workspaceId, ruleId);
  }

  /** Deletes a rule that never ran. Rules with history are archived instead, so their runs stay readable. */
  async remove(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_DELETE);
    const r = await this.rule(workspaceId, ruleId);
    const runs = await this.prisma.automationRun.count({ where: { ruleId } });
    if (runs > 0)
      throw new BadRequestException({
        code: 'AUTOMATION_HAS_HISTORY',
        message: 'This rule has run history. Archive it instead so the history stays.',
      });
    await this.prisma.automationRule.delete({ where: { id: ruleId } });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.deleted',
      resourceType: 'automation_rule',
      resourceId: ruleId,
      previousValues: { name: r.name },
    });
    return { id: ruleId, deleted: true };
  }

  // ------------------------------------------------------------------------------------------ testing

  /**
   * Dry run: the same conditions, permission checks and variable filling as a live run, against either a real record
   * (read only) or sample values. Runs inside `runSimulated`, so any write, event or notification throws instead of
   * happening. Nothing is stored.
   */
  async test(
    userId: string,
    workspaceId: string,
    ruleId: string,
    body: {
      resourceId?: string;
      sample?: Record<string, unknown>;
      changed?: string[];
      definition?: unknown;
    },
  ) {
    await this.need(userId, workspaceId, P.AUTOMATION_TEST);
    const r = await this.rule(workspaceId, ruleId);
    const def =
      body.definition !== undefined
        ? normalizeDefinition(body.definition)
        : normalizeDefinition(r.draft);
    const trig = effectiveTrigger(def);
    if (!trig)
      throw new BadRequestException({
        code: 'AUTOMATION_INVALID',
        message: 'Choose what starts the rule first.',
      });
    const result = await runSimulated(async () => {
      let vars: Record<string, unknown> | null = null;
      let source: 'RECORD' | 'SAMPLE' = 'SAMPLE';
      if (body.resourceId && trig.resourceType !== 'none') {
        if (trig.resourceType === 'task') {
          const canRead = await this.authz.can(userId, P.TASK_READ, { workspaceId });
          if (!canRead)
            throw new BadRequestException({
              code: 'TEST_RECORD_FORBIDDEN',
              message: 'You cannot read tasks in this workspace.',
            });
        }
        vars = await this.context.load(trig, workspaceId, body.resourceId);
        if (!vars)
          throw new NotFoundException({
            code: 'TEST_RECORD_NOT_FOUND',
            message: 'That record is not in this workspace (or is private).',
          });
        source = 'RECORD';
      } else {
        vars = {
          ...(await this.context.load(trig, workspaceId, null).catch(() => null)),
          ...sanitizeSample(
            body.sample || {},
            trig.fields.map((f) => f.key),
          ),
        };
      }
      vars['rule.name'] = r.name;
      vars['time.now'] = new Date().toISOString();
      const evaluation = evaluateConditions(def, vars, new Set(body.changed || []));
      const issues = validateDefinition(def);
      const planned = [];
      for (const [i, a] of def.actions.entries()) {
        const ad = actionByKey.get(a.key);
        const problems: string[] = issues
          .filter((x) => x.path === `actions.${i}` || x.path.startsWith(`actions.${i}.`))
          .map((x) => x.message);
        if (ad) {
          try {
            await this.actions.assertAllowed(ad, { ownerId: userId, workspaceId });
            if (MESSAGE_KEYS.includes(a.key))
              await this.actions.assertMessaging(userId, workspaceId, String(a.config.recipient));
            if (a.key === 'notify.email') await this.actions.assertOwnChannel(workspaceId, 'EMAIL');
          } catch (err) {
            problems.push(actionErrorMessage(err).replace('The rule owner', 'You'));
          }
        }
        let preview: string | null = null;
        if (a.key === 'notify.whatsapp') {
          try {
            const conn = await this.actions.assertOwnChannel(
              workspaceId,
              'WHATSAPP',
              String(a.config.connectionId || ''),
            );
            const msg = await this.actions.whatsappMessage(conn.id, a.config, vars);
            preview = whatsappPreview(msg.components, msg.bodyParams);
          } catch (err) {
            problems.push(actionErrorMessage(err));
          }
        }
        const filled: Record<string, unknown> = {};
        const missing: string[] = [];
        for (const p of ad?.params || []) {
          const v = a.config[p.key];
          if (typeof v === 'string' && p.templated) {
            filled[p.key] = renderTemplate(v, vars);
            for (const m of v.matchAll(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g)) {
              const val = vars[m[1]];
              if (val === undefined || val === null || val === '') missing.push(m[1]);
            }
          } else if (v !== undefined) filled[p.key] = v;
        }
        let recipients: number | null = null;
        let usage: {
          channel: string;
          messages: number;
          withPhone?: number;
          platformCharge: string;
        } | null = null;
        if (MESSAGE_KEYS.includes(a.key)) {
          try {
            const plan = await this.actions.plannedRecipients(a.config, {
              workspaceId,
              ownerId: userId,
              vars,
            });
            recipients = plan.send.length;
            if (plan.rateLimited.length)
              problems.push(
                `${plan.rateLimited.length} would be skipped: they reached the hourly automation message limit.`,
              );
            const channel =
              a.key === 'notify.email'
                ? 'Email'
                : a.key === 'notify.whatsapp'
                  ? 'WhatsApp'
                  : 'In-app';
            const withPhone =
              a.key === 'notify.whatsapp' && plan.send.length
                ? await this.prisma.user.count({
                    where: { id: { in: plan.send }, phoneNumber: { not: null } },
                  })
                : undefined;
            usage = {
              channel,
              messages: a.key === 'notify.whatsapp' ? (withPhone ?? 0) : plan.send.length,
              ...(withPhone !== undefined ? { withPhone } : {}),
              platformCharge:
                a.key === 'notify.in_app' ? 'None' : "None (workspace's own connection)",
            };
          } catch (err) {
            problems.push(actionErrorMessage(err));
          }
        }
        planned.push({
          id: a.id,
          key: a.key,
          label: ad?.label ?? a.key,
          wouldRun: evaluation.passed && !problems.length,
          filled,
          missingVariables: [...new Set(missing)],
          recipients,
          usage,
          preview,
          problems,
        });
      }
      return {
        simulated: true,
        source,
        matched: evaluation.passed,
        summary: evaluation.passed
          ? `The rule would run ${planned.filter((p) => p.wouldRun).length} of ${planned.length} actions.`
          : 'The rule would not run: the conditions did not match.',
        conditions: evaluation.results,
        variables: vars,
        actions: planned,
        issues,
      };
    });
    // Stored as a TEST run so it shows in Run history (filter: test). Nothing ran; steps say SIMULATED.
    const stored = await this.prisma.automationRun.create({
      data: {
        workspaceId,
        ruleId,
        versionId:
          r.publishedVersionId && body.definition === undefined && r.status !== 'DRAFT'
            ? r.publishedVersionId
            : null,
        mode: 'TEST',
        status: result.matched ? 'SUCCEEDED' : 'SKIPPED',
        dedupeKey: `test:${randomUUID()}`,
        triggerKey: def.trigger.key,
        resourceType: trig.resourceType === 'none' ? null : trig.resourceType,
        resourceId: result.source === 'RECORD' ? (body.resourceId ?? null) : null,
        correlationId: randomUUID(),
        context: redactVars(result.variables as Record<string, unknown>) as Prisma.InputJsonValue,
        conditionResults: result.conditions as unknown as Prisma.InputJsonValue,
        error: result.matched ? null : 'Test: the conditions did not match.',
        startedAt: new Date(),
        finishedAt: new Date(),
        steps: {
          create: result.actions.map((a, index) => ({
            index,
            actionId: a.id,
            actionKey: a.key,
            status: a.wouldRun ? 'SIMULATED' : 'SKIPPED',
            output: {
              simulated: true,
              recipients: a.recipients,
              problems: a.problems,
            } as Prisma.InputJsonValue,
          })),
        },
      },
      select: { id: true },
    });
    return { ...result, runId: stored.id };
  }

  // ------------------------------------------------------------------------------------------ history

  async runs(userId: string, workspaceId: string, q: RunListQuery) {
    await this.need(userId, workspaceId, P.AUTOMATION_HISTORY);
    const page = Math.max(1, Number(q.page) || 1);
    const where: Prisma.AutomationRunWhereInput = {
      workspaceId,
      ...(q.ruleId ? { ruleId: q.ruleId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.triggerKey ? { triggerKey: q.triggerKey } : {}),
      ...(q.runId ? { id: q.runId } : {}),
      ...(q.mode ? { mode: q.mode } : {}),
      ...(q.actionKey ? { steps: { some: { actionKey: q.actionKey } } } : {}),
      ...(q.from || q.to
        ? {
            createdAt: {
              ...(q.from ? { gte: new Date(q.from) } : {}),
              ...(q.to ? { lte: new Date(q.to) } : {}),
            },
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.automationRun.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
        select: {
          id: true,
          ruleId: true,
          status: true,
          mode: true,
          triggerKey: true,
          resourceType: true,
          resourceId: true,
          error: true,
          createdAt: true,
          startedAt: true,
          finishedAt: true,
          rule: { select: { name: true } },
          version: { select: { version: true } },
        },
      }),
      this.prisma.automationRun.count({ where }),
    ]);
    return {
      total,
      page,
      runs: rows.map(({ rule, version, ...r }) => ({
        ...r,
        ruleName: rule.name,
        version: version?.version ?? null,
        triggerLabel: triggerByKey.get(r.triggerKey)?.label ?? r.triggerKey,
        durationMs:
          r.startedAt && r.finishedAt ? r.finishedAt.getTime() - r.startedAt.getTime() : null,
      })),
    };
  }

  async run(userId: string, workspaceId: string, runId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_HISTORY);
    const r = await this.prisma.automationRun.findFirst({
      where: { id: runId, workspaceId },
      include: {
        rule: { select: { name: true } },
        version: { select: { version: true, definition: true } },
        steps: { orderBy: { index: 'asc' } },
      },
    });
    if (!r)
      throw new NotFoundException({
        code: 'RUN_NOT_FOUND',
        message: 'This run does not exist in this workspace.',
      });
    const def = r.version ? normalizeDefinition(r.version.definition) : null;
    // External delivery status of message steps, separate from whether the automation step succeeded
    const deliveryIds = r.steps.flatMap((s) =>
      s.output &&
      typeof s.output === 'object' &&
      Array.isArray((s.output as { deliveryIds?: unknown }).deliveryIds)
        ? (s.output as { deliveryIds: string[] }).deliveryIds
        : [],
    );
    const deliveries = deliveryIds.length
      ? await this.prisma.notificationDelivery.findMany({
          where: { id: { in: deliveryIds.slice(0, 500) }, workspaceId },
          select: {
            id: true,
            channel: true,
            status: true,
            errorCode: true,
            billingMode: true,
            billingAmountMinor: true,
            billingCurrency: true,
            walletTransactionRef: true,
            isWorkspaceOwnedChannel: true,
          },
        })
      : [];
    const byId = new Map(deliveries.map((d) => [d.id, d]));
    return {
      id: r.id,
      ruleId: r.ruleId,
      ruleName: r.rule.name,
      version: r.version?.version ?? null,
      versionSummary: def ? summarize(def) : 'Unpublished draft (test)',
      status: r.status,
      mode: r.mode,
      triggerKey: r.triggerKey,
      triggerLabel: triggerByKey.get(r.triggerKey)?.label ?? r.triggerKey,
      triggerEventId: r.triggerEventId,
      resourceType: r.resourceType,
      resourceId: r.resourceId,
      correlationId: r.correlationId,
      chainDepth: r.chainDepth,
      error: r.error,
      wakeAt: r.wakeAt,
      createdAt: r.createdAt,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      conditions: r.conditionResults,
      variables: redactVars(r.context as Record<string, unknown>),
      steps: r.steps.map((s) => ({
        index: s.index,
        actionId: s.actionId,
        actionKey: s.actionKey,
        label: actionByKey.get(s.actionKey)?.label ?? s.actionKey,
        status: s.status,
        attempts: s.attempts,
        output: s.output,
        error: s.error,
        startedAt: s.startedAt,
        finishedAt: s.finishedAt,
        retryable:
          (r.status === 'FAILED' || r.status === 'PARTIAL') &&
          (s.status === 'FAILED' || s.status === 'UNKNOWN') &&
          r.mode === 'LIVE',
        deliveries: (s.output &&
        typeof s.output === 'object' &&
        Array.isArray((s.output as { deliveryIds?: unknown }).deliveryIds)
          ? (s.output as { deliveryIds: string[] }).deliveryIds
          : []
        )
          .map((id) => byId.get(id))
          .filter(Boolean)
          .map((d) => ({
            channel: d!.channel,
            status: d!.status,
            errorCode: d!.errorCode,
            billing: d!.isWorkspaceOwnedChannel
              ? 'Workspace channel: no platform charge'
              : d!.billingMode,
            amountMinor: d!.billingAmountMinor,
            currency: d!.billingCurrency,
            ledgerRef: d!.walletTransactionRef,
          })),
      })),
    };
  }

  /** A person retries a failed step or settles one with an unknown outcome (see runtime.resolveStep). */
  async resolveStep(
    userId: string,
    workspaceId: string,
    runId: string,
    index: number,
    decision: 'RETRY' | 'DONE',
    confirmed: boolean,
  ) {
    await this.need(userId, workspaceId, P.AUTOMATION_ACTIVATE);
    const run = await this.prisma.automationRun.findFirst({
      where: { id: runId, workspaceId, mode: 'LIVE' },
      include: { steps: true, rule: { select: { status: true } } },
    });
    if (!run)
      throw new NotFoundException({
        code: 'RUN_NOT_FOUND',
        message: 'This run does not exist in this workspace.',
      });
    const step = run.steps.find((x) => x.index === index);
    if (step?.status === 'UNKNOWN' && !confirmed) {
      throw new BadRequestException({
        code: 'RECONCILE_FIRST',
        message:
          'This action may already have happened. Check it, then confirm whether it did before retrying or marking it done.',
      });
    }
    if (decision === 'RETRY' && run.rule.status !== 'ACTIVE')
      throw new BadRequestException({
        code: 'AUTOMATION_NOT_ACTIVE',
        message: 'Turn the rule on before retrying; it only acts while on.',
      });
    try {
      await this.runtime.resolveStep(runId, index, decision);
    } catch (err) {
      const code = (err as Error).message;
      const msg: Record<string, string> = {
        STEP_NOT_FOUND: 'This step does not exist.',
        RUN_NOT_FAILED: 'Only failed runs can be retried.',
        STEP_NOT_RETRYABLE:
          'Only a failed step or one with an unknown outcome can be retried. Finished steps are never repeated.',
        ONLY_UNKNOWN_CAN_BE_DONE: 'Only a step with an unknown outcome can be marked as done.',
      };
      throw new BadRequestException({ code, message: msg[code] || 'This step cannot be changed.' });
    }
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: decision === 'RETRY' ? 'automation.step.retried' : 'automation.step.marked_done',
      resourceType: 'automation_run',
      resourceId: runId,
      metadata: { index },
    });
    return this.run(userId, workspaceId, runId);
  }

  // ------------------------------------------------------------------------------------------ analytics

  /** Real execution data only. Automation success and message delivery success are reported separately. */
  async analytics(userId: string, workspaceId: string, q: { from?: string; to?: string }) {
    await this.need(userId, workspaceId, P.AUTOMATION_HISTORY);
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 30 * 86_400_000);
    const where: Prisma.AutomationRunWhereInput = {
      workspaceId,
      mode: 'LIVE',
      createdAt: { gte: from, lte: to },
    };
    const [byStatus, durations, topRules, failures, steps, deliveries] = await Promise.all([
      this.prisma.automationRun.groupBy({ by: ['status'], where, _count: true }),
      this.prisma.$queryRaw<Array<{ avg: number | null }>>`
        SELECT AVG(EXTRACT(EPOCH FROM ("finished_at" - "started_at")) * 1000)::float AS avg FROM "automation_runs"
        WHERE "workspace_id" = ${workspaceId} AND "mode" = 'LIVE' AND "status" IN ('SUCCEEDED','PARTIAL','FAILED')
          AND "started_at" IS NOT NULL AND "finished_at" IS NOT NULL AND "finished_at" >= "started_at" AND "created_at" >= ${from.toISOString()}::timestamp AND "created_at" <= ${to.toISOString()}::timestamp`,
      this.prisma.automationRun.groupBy({
        by: ['ruleId'],
        where: { ...where, status: { not: 'SKIPPED' } },
        _count: true,
        orderBy: { _count: { ruleId: 'desc' } },
        take: 5,
      }),
      this.prisma.automationRunStep.groupBy({
        by: ['error'],
        where: { status: { in: ['FAILED', 'UNKNOWN'] }, run: where },
        _count: true,
        orderBy: { _count: { error: 'desc' } },
        take: 5,
      }),
      this.prisma.automationRunStep.groupBy({
        by: ['actionKey', 'status'],
        where: { run: where },
        _count: true,
      }),
      this.prisma.notificationDelivery.groupBy({
        by: ['channel', 'status'],
        where: { workspaceId, eventKey: 'automation.message', createdAt: { gte: from, lte: to } },
        _count: true,
        _sum: { billingAmountMinor: true },
      }),
    ]);
    const count = (st: string[]) =>
      byStatus.filter((x) => st.includes(x.status)).reduce((n, x) => n + x._count, 0);
    const finished = count(['SUCCEEDED', 'PARTIAL', 'FAILED']);
    const names = new Map(
      (
        await this.prisma.automationRule.findMany({
          where: { id: { in: topRules.map((t) => t.ruleId) } },
          select: { id: true, name: true },
        })
      ).map((r) => [r.id, r.name]),
    );
    const actions: Record<string, { total: number; succeeded: number; failed: number }> = {};
    for (const s of steps) {
      // Only actions that actually ran count; skipped and simulated steps do not
      if (!['SUCCEEDED', 'FAILED', 'UNKNOWN'].includes(s.status)) continue;
      const a = (actions[s.actionKey] ||= { total: 0, succeeded: 0, failed: 0 });
      a.total += s._count;
      if (s.status === 'SUCCEEDED') a.succeeded += s._count;
      else a.failed += s._count;
    }
    const channels: Record<
      string,
      { initiated: number; delivered: number; failed: number; chargedMinor: number }
    > = {};
    for (const d of deliveries) {
      const c = (channels[d.channel] ||= {
        initiated: 0,
        delivered: 0,
        failed: 0,
        chargedMinor: 0,
      });
      c.initiated += d._count;
      if (['DELIVERED', 'READ', 'SENT', 'ACCEPTED'].includes(d.status)) c.delivered += d._count;
      if (['FAILED', 'BOUNCED', 'DEAD_LETTER'].includes(d.status)) c.failed += d._count;
      c.chargedMinor += d._sum.billingAmountMinor || 0;
    }
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      runs: {
        total: count([
          'SUCCEEDED',
          'PARTIAL',
          'FAILED',
          'SKIPPED',
          'CANCELLED',
          'QUEUED',
          'RUNNING',
          'WAITING',
        ]),
        succeeded: count(['SUCCEEDED']),
        partial: count(['PARTIAL']),
        failed: count(['FAILED']),
        skipped: count(['SKIPPED']),
        cancelled: count(['CANCELLED']),
        inProgress: count(['QUEUED', 'RUNNING', 'WAITING']),
      },
      successRate: finished ? Math.round((count(['SUCCEEDED']) / finished) * 1000) / 10 : null,
      averageDurationMs:
        durations[0]?.avg !== null && durations[0]?.avg !== undefined
          ? Math.round(durations[0].avg)
          : null,
      topRules: topRules.map((t) => ({
        ruleId: t.ruleId,
        name: names.get(t.ruleId) || 'Deleted rule',
        runs: t._count,
      })),
      topFailures: failures.map((f) => ({
        reason: f.error || 'No reason recorded',
        count: f._count,
      })),
      actions: Object.entries(actions)
        .map(([key, v]) => ({ key, label: actionByKey.get(key)?.label ?? key, ...v }))
        .sort((a, b) => b.total - a.total),
      messages: Object.entries(channels).map(([channel, v]) => ({ channel, ...v })),
    };
  }

  // ------------------------------------------------------------------------------------------ webhooks and credentials

  async webhookView(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_READ);
    await this.rule(workspaceId, ruleId);
    return this.webhooks.view(workspaceId, ruleId);
  }

  /** Creates the endpoint or rotates its secret; the secret is in this response only. */
  async webhookIssue(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_EDIT);
    const r = await this.rule(workspaceId, ruleId);
    if (normalizeDefinition(r.draft).trigger.key !== 'webhook.received')
      throw new BadRequestException({
        code: 'NOT_A_WEBHOOK_RULE',
        message: 'Choose "Incoming webhook" as the trigger first.',
      });
    const out = await this.webhooks.issue(workspaceId, ruleId, userId);
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.webhook.secret_issued',
      resourceType: 'automation_rule',
      resourceId: ruleId,
    });
    return out;
  }

  async credentials(userId: string, workspaceId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_READ);
    return this.prisma.automationCredential.findMany({
      where: { workspaceId },
      select: {
        id: true,
        name: true,
        kind: true,
        headerName: true,
        hint: true,
        lastUsedAt: true,
        createdAt: true,
      },
      orderBy: { name: 'asc' },
    });
  }

  async createCredential(
    userId: string,
    workspaceId: string,
    body: { name: string; kind: string; headerName?: string; value: string },
  ) {
    await this.need(userId, workspaceId, P.AUTOMATION_MESSAGING);
    const name = String(body.name || '')
      .trim()
      .slice(0, 80);
    const kind = ['BEARER', 'HEADER', 'BASIC'].includes(body.kind) ? body.kind : null;
    const value = String(body.value || '');
    if (!name || !kind || value.length < 4 || value.length > 4000)
      throw new BadRequestException({
        code: 'CREDENTIAL_INVALID',
        message: 'Give a name, a type and a value.',
      });
    if (kind === 'HEADER' && !/^[A-Za-z0-9-]{1,64}$/.test(String(body.headerName || '')))
      throw new BadRequestException({
        code: 'CREDENTIAL_HEADER',
        message: 'Give the header name, for example X-Api-Key.',
      });
    const exists = await this.prisma.automationCredential.findFirst({
      where: { workspaceId, name },
      select: { id: true },
    });
    if (exists)
      throw new ConflictException({
        code: 'CREDENTIAL_EXISTS',
        message: 'A credential with this name exists.',
      });
    const created = await this.prisma.automationCredential.create({
      data: {
        workspaceId,
        name,
        kind,
        headerName: kind === 'HEADER' ? body.headerName : null,
        valueSealed: 'pending',
        hint: `…${value.slice(-4)}`,
        createdById: userId,
      },
    });
    await this.prisma.automationCredential.update({
      where: { id: created.id },
      data: { valueSealed: this.secretBox.seal(value, `automation-credential:${created.id}`) },
    });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.credential.created',
      resourceType: 'automation_credential',
      resourceId: created.id,
      newValues: { name, kind },
    });
    return { id: created.id, name, kind, headerName: created.headerName, hint: created.hint };
  }

  async deleteCredential(userId: string, workspaceId: string, id: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_MESSAGING);
    const cred = await this.prisma.automationCredential.findFirst({ where: { id, workspaceId } });
    if (!cred)
      throw new NotFoundException({
        code: 'CREDENTIAL_NOT_FOUND',
        message: 'This credential does not exist in this workspace.',
      });
    await this.prisma.automationCredential.delete({ where: { id } });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.credential.deleted',
      resourceType: 'automation_credential',
      resourceId: id,
      previousValues: { name: cred.name },
    });
    return { id, deleted: true };
  }

  /** Who a team-wide message would reach, before anyone publishes it. */
  async audiencePreview(userId: string, workspaceId: string, teamId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_MESSAGING);
    const team = await this.prisma.team.findFirst({
      where: { id: teamId, workspaceId },
      select: { id: true, name: true },
    });
    if (!team)
      throw new NotFoundException({
        code: 'TEAM_NOT_FOUND',
        message: 'This team is not in this workspace.',
      });
    const ids = await this.actions.recipients(
      'TEAM',
      [],
      { workspaceId, ownerId: userId, vars: {} },
      teamId,
    );
    const people = await this.prisma.user.findMany({
      where: { id: { in: ids.slice(0, 200) } },
      select: { id: true, displayName: true },
    });
    const policy = await this.policy.get();
    return {
      team: team.name,
      count: ids.length,
      limit: policy.maxRecipientsPerAction,
      people: people.map((p) => ({ id: p.id, name: p.displayName || 'Member' })),
    };
  }

  /** Plan usage for the studio header: rules, active rules and this month's runs against their limits. */
  async usage(userId: string, workspaceId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_READ);
    const period = `${new Date().getUTCFullYear()}-${String(new Date().getUTCMonth() + 1).padStart(2, '0')}`;
    const [rules, active, runs] = await Promise.all([
      this.prisma.automationRule.count({ where: { workspaceId, status: { not: 'ARCHIVED' } } }),
      this.prisma.automationRule.count({ where: { workspaceId, status: 'ACTIVE' } }),
      this.prisma.usageCounter.findUnique({
        where: { workspaceId_metric_period: { workspaceId, metric: 'automation_runs', period } },
      }),
    ]);
    const lim = async (k: string) => this.planLimit(workspaceId, k);
    return {
      rules: { used: rules, limit: await lim('automations_max') },
      activeRules: { used: active, limit: await lim('automations_active_max') },
      monthlyRuns: { used: runs?.value || 0, limit: await lim('automation_runs') },
      actionsPerRule: {
        limit: Math.min(
          (await this.policy.get()).maxActionsPerRule,
          (await lim('automation_actions_max')) ?? Infinity,
        ),
      },
    };
  }

  private async names(workspaceId: string, ids: string[]) {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, displayName: true },
    });
    return new Map(users.map((u) => [u.id, u.displayName || 'Member']));
  }
}

/** Sample values may only set the trigger's own fields. */
function sanitizeSample(
  sample: Record<string, unknown>,
  allowed: string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of allowed) if (k in sample) out[k] = sample[k];
  return out;
}

/** Run variables never show contact details or secrets. */
export function redactVars(vars: Record<string, unknown> | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(vars || {})) {
    out[k] = /(phone|email|token|secret|password)/i.test(k) ? '[hidden]' : v;
  }
  return out;
}

/** WhatsApp-style preview: the template body with {{n}} filled in. */
export function whatsappPreview(componentsJson: string, values: string[]): string {
  let components: Array<{ type?: string; text?: string }> = [];
  try {
    components = JSON.parse(componentsJson || '[]');
  } catch {
    components = [];
  }
  const body = components.find((c) => String(c.type || '').toUpperCase() === 'BODY')?.text || '';
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, n) => values[Number(n) - 1] ?? `{{${n}}}`);
}
