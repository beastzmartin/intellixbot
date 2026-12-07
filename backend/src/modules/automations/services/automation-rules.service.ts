import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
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
  ) {}

  private need(userId: string, workspaceId: string, p: PermissionKey) {
    return this.authz.assertPermission(userId, p, { workspaceId });
  }

  private async rule(workspaceId: string, ruleId: string) {
    const r = await this.prisma.automationRule.findFirst({ where: { id: ruleId, workspaceId } });
    if (!r) throw new NotFoundException({ code: 'AUTOMATION_NOT_FOUND', message: 'This automation rule does not exist in this workspace.' });
    return r;
  }

  private view(r: Awaited<ReturnType<AutomationRulesService['rule']>>, extra: Record<string, unknown> = {}) {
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

  examples() {
    return EXAMPLES.map((e) => ({ ...e, summary: summarize(e.definition), issues: validateDefinition(e.definition).filter((i) => i.severity === 'ERROR').length }));
  }

  /** Names and choices the editor needs, limited to this workspace. */
  async options(userId: string, workspaceId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_READ);
    const [members, statuses, lists, departments, ws] = await Promise.all([
      this.prisma.workspaceMembership.findMany({ where: { workspaceId, status: 'ACTIVE' }, select: { userId: true, user: { select: { displayName: true } } }, take: 500 }),
      this.prisma.taskStatus.findMany({ where: { workspaceId }, select: { id: true, name: true, category: true, projectId: true }, orderBy: { sortOrder: 'asc' }, take: 300 }),
      this.prisma.taskList.findMany({ where: { workspaceId, deletedAt: null, archivedAt: null }, select: { id: true, name: true, project: { select: { name: true } } }, take: 300 }),
      this.prisma.department.findMany({ where: { workspaceId, deletedAt: null, status: 'ACTIVE' }, select: { id: true, name: true }, take: 300 }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }),
    ]);
    return {
      timezone: ws?.timezone || 'UTC',
      members: members.map((m) => ({ id: m.userId, name: m.user?.displayName || 'Member' })),
      statuses,
      taskLists: lists.map((l) => ({ id: l.id, name: l.project?.name ? `${l.project.name} / ${l.name}` : l.name })),
      departments,
    };
  }

  async list(userId: string, workspaceId: string, q: RuleListQuery) {
    await this.need(userId, workspaceId, P.AUTOMATION_READ);
    const where: Prisma.AutomationRuleWhereInput = {
      workspaceId,
      status: q.status ? q.status : { in: VISIBLE_STATUSES },
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { description: { contains: q.search, mode: 'insensitive' } }] } : {}),
    };
    const orderBy: Prisma.AutomationRuleOrderByWithRelationInput =
      q.sort === 'name' ? { name: 'asc' } : q.sort === 'lastRun' ? { lastRunAt: { sort: 'desc', nulls: 'last' } } : q.sort === 'runs' ? { totalRuns: 'desc' } : { updatedAt: 'desc' };
    const rows = await this.prisma.automationRule.findMany({ where, orderBy, take: 500 });
    let rules = rows.map((r) => this.view(r));
    if (q.module) rules = rules.filter((r) => r.module === q.module);
    const people = await this.names(workspaceId, rules.map((r) => r.createdById));
    const [byStatus, runStats] = await Promise.all([
      this.prisma.automationRule.groupBy({ by: ['status'], where: { workspaceId }, _count: true }),
      this.prisma.automationRun.groupBy({ by: ['status'], where: { workspaceId, mode: 'LIVE' }, _count: true }),
    ]);
    const count = (rows: Array<{ status: string; _count: number }>, s: string[]) => rows.filter((x) => s.includes(x.status)).reduce((n, x) => n + x._count, 0);
    return {
      rules: rules.map((r) => ({ ...r, createdByName: people.get(r.createdById) || 'Former member' })),
      stats: {
        total: count(byStatus, VISIBLE_STATUSES),
        active: count(byStatus, ['ACTIVE']),
        paused: count(byStatus, ['PAUSED']),
        draft: count(byStatus, ['DRAFT']),
        error: count(byStatus, ['ERROR']),
        runs: count(runStats, ['SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED', 'QUEUED', 'RUNNING', 'WAITING']),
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
    const live = r.publishedVersionId ? await this.prisma.automationRuleVersion.findUnique({ where: { id: r.publishedVersionId } }) : null;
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
    const rows = await this.prisma.automationRuleVersion.findMany({ where: { ruleId }, orderBy: { version: 'desc' }, take: 50 });
    const people = await this.names(workspaceId, rows.map((v) => v.publishedById));
    return rows.map((v) => ({ id: v.id, version: v.version, summary: summarize(normalizeDefinition(v.definition)), publishedById: v.publishedById, publishedByName: people.get(v.publishedById) || 'Former member', createdAt: v.createdAt }));
  }

  // ------------------------------------------------------------------------------------------ writes

  async create(userId: string, workspaceId: string, body: { name: string; description?: string | null; definition?: unknown; exampleId?: string }) {
    await this.need(userId, workspaceId, P.AUTOMATION_CREATE);
    const example = body.exampleId ? EXAMPLES.find((e) => e.id === body.exampleId) : null;
    if (body.exampleId && !example) throw new BadRequestException({ code: 'EXAMPLE_NOT_FOUND', message: 'This example does not exist.' });
    let def: RuleDefinition = example ? structuredClone(example.definition) : body.definition ? normalizeDefinition(body.definition) : emptyDefinition();
    if (def.trigger.config?.schedule) {
      const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } });
      def = { ...def, trigger: { ...def.trigger, config: { ...def.trigger.config, schedule: { ...def.trigger.config.schedule, timezone: ws?.timezone || 'UTC' } } } };
    }
    const name = (body.name || example?.name || '').trim();
    if (!name) throw new BadRequestException({ code: 'NAME_REQUIRED', message: 'Give the rule a name.' });
    const r = await this.prisma.automationRule.create({
      data: { workspaceId, name: name.slice(0, 120), description: (body.description ?? example?.description ?? null)?.slice(0, 500) || null, status: 'DRAFT', draft: def as unknown as Prisma.InputJsonValue, ownerId: userId, createdById: userId, updatedById: userId },
    });
    await this.audit.logEvent({ userId, workspaceId, action: 'automation.created', resourceType: 'automation_rule', resourceId: r.id, newValues: { name: r.name, exampleId: body.exampleId || null } });
    return this.get(userId, workspaceId, r.id);
  }

  /** Saves the draft. A rule that is on keeps running its published version until the draft is published. */
  async update(userId: string, workspaceId: string, ruleId: string, body: { name?: string; description?: string | null; definition?: unknown; expectedRevision?: number }) {
    await this.need(userId, workspaceId, P.AUTOMATION_EDIT);
    const r = await this.rule(workspaceId, ruleId);
    if (r.status === 'ARCHIVED') throw new BadRequestException({ code: 'AUTOMATION_ARCHIVED', message: 'Restore the rule before editing it.' });
    if (body.expectedRevision !== undefined && body.expectedRevision !== r.draftRevision) {
      throw new ConflictException({ code: 'AUTOMATION_EDIT_CONFLICT', message: 'Someone else saved this rule. Reload to see their changes.', currentRevision: r.draftRevision });
    }
    const name = body.name !== undefined ? body.name.trim() : undefined;
    if (name === '') throw new BadRequestException({ code: 'NAME_REQUIRED', message: 'Give the rule a name.' });
    const updated = await this.prisma.automationRule.updateMany({
      where: { id: ruleId, workspaceId, draftRevision: r.draftRevision },
      data: {
        ...(name !== undefined ? { name: name.slice(0, 120) } : {}),
        ...(body.description !== undefined ? { description: body.description?.slice(0, 500) || null } : {}),
        ...(body.definition !== undefined ? { draft: normalizeDefinition(body.definition) as unknown as Prisma.InputJsonValue } : {}),
        draftRevision: { increment: 1 },
        updatedById: userId,
      },
    });
    if (!updated.count) throw new ConflictException({ code: 'AUTOMATION_EDIT_CONFLICT', message: 'Someone else saved this rule. Reload to see their changes.' });
    await this.audit.logEvent({ userId, workspaceId, action: 'automation.updated', resourceType: 'automation_rule', resourceId: ruleId, previousValues: { name: r.name }, newValues: { name: name ?? r.name } });
    return this.get(userId, workspaceId, ruleId);
  }

  /** Publishes the draft as a new version. Errors block; the owner's permissions for every action are checked now. */
  async publish(userId: string, workspaceId: string, ruleId: string, activate = false) {
    await this.need(userId, workspaceId, P.AUTOMATION_ACTIVATE);
    const r = await this.rule(workspaceId, ruleId);
    if (r.status === 'ARCHIVED') throw new BadRequestException({ code: 'AUTOMATION_ARCHIVED', message: 'Restore the rule before publishing it.' });
    const def = normalizeDefinition(r.draft);
    const issues = await this.publishIssues(def, userId, workspaceId);
    if (issues.some((i) => i.severity === 'ERROR')) {
      throw new BadRequestException({ code: 'AUTOMATION_INVALID', message: 'Fix the problems before publishing.', fieldIssues: issues });
    }
    const last = await this.prisma.automationRuleVersion.findFirst({ where: { ruleId }, orderBy: { version: 'desc' }, select: { version: true } });
    const version = (last?.version || 0) + 1;
    const status = activate || r.status === 'ACTIVE' ? 'ACTIVE' : 'PAUSED';
    const now = new Date();
    const sched = def.trigger.key === 'schedule' ? def.trigger.config?.schedule : undefined;
    await this.prisma.$transaction(async (tx) => {
      const v = await tx.automationRuleVersion.create({ data: { ruleId, version, definition: def as unknown as Prisma.InputJsonValue, publishedById: userId } });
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
    await this.audit.logEvent({ userId, workspaceId, action: 'automation.published', resourceType: 'automation_rule', resourceId: ruleId, newValues: { version, status } });
    return this.get(userId, workspaceId, ruleId);
  }

  private async publishIssues(def: RuleDefinition, ownerId: string, workspaceId: string): Promise<Issue[]> {
    const issues = validateDefinition(def);
    for (const [i, a] of def.actions.entries()) {
      const ad = actionByKey.get(a.key);
      if (!ad || ad.availability.state !== 'AVAILABLE') continue;
      try {
        await this.actions.assertAllowed(ad, { ownerId, workspaceId });
        if (a.key === 'notify.in_app') await this.actions.assertMessaging(ownerId, workspaceId, String(a.config.recipient));
      } catch (err) {
        issues.push({ path: `actions.${i}`, severity: 'ERROR', message: actionErrorMessage(err).replace('The rule owner', 'You') });
      }
      const refs: Array<[string, string, (id: string) => Promise<unknown>]> = [];
      if (typeof a.config.taskListId === 'string' && a.config.taskListId) refs.push(['taskListId', 'task list', (id) => this.prisma.taskList.findFirst({ where: { id, workspaceId, deletedAt: null } })]);
      if (typeof a.config.statusId === 'string' && a.config.statusId) refs.push(['statusId', 'status', (id) => this.prisma.taskStatus.findFirst({ where: { id, workspaceId } })]);
      for (const [key, label, find] of refs) {
        if (!(await find(String(a.config[key])))) issues.push({ path: `actions.${i}.${key}`, severity: 'ERROR', message: `The chosen ${label} is not in this workspace.` });
      }
      const people = [...(Array.isArray(a.config.userIds) ? a.config.userIds : []), ...(Array.isArray(a.config.assigneeIds) ? a.config.assigneeIds : [])].filter((x): x is string => typeof x === 'string');
      if (people.length) {
        const ok = await this.prisma.workspaceMembership.count({ where: { workspaceId, userId: { in: people }, status: 'ACTIVE' } });
        if (ok !== new Set(people).size) issues.push({ path: `actions.${i}`, severity: 'ERROR', message: 'Someone chosen here is not an active member of this workspace.' });
      }
    }
    return issues;
  }

  async activate(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_ACTIVATE);
    const r = await this.rule(workspaceId, ruleId);
    if (!r.publishedVersionId) return this.publish(userId, workspaceId, ruleId, true);
    if (r.status === 'ARCHIVED') throw new BadRequestException({ code: 'AUTOMATION_ARCHIVED', message: 'Restore the rule before turning it on.' });
    const live = await this.prisma.automationRuleVersion.findUnique({ where: { id: r.publishedVersionId } });
    const def = normalizeDefinition(live!.definition);
    // The catalog or the owner's permissions may have changed since publishing
    const issues = await this.publishIssues(def, userId, workspaceId);
    if (issues.some((i) => i.severity === 'ERROR')) throw new BadRequestException({ code: 'AUTOMATION_INVALID', message: 'The published version can no longer run. Fix and publish it again.', fieldIssues: issues });
    const sched = def.trigger.key === 'schedule' ? def.trigger.config?.schedule : undefined;
    await this.prisma.automationRule.update({ where: { id: ruleId }, data: { status: 'ACTIVE', ownerId: userId, errorReason: null, nextFireAt: sched ? nextFireAt(sched, new Date()) : null, updatedById: userId } });
    await this.audit.logEvent({ userId, workspaceId, action: 'automation.activated', resourceType: 'automation_rule', resourceId: ruleId });
    return this.get(userId, workspaceId, ruleId);
  }

  async pause(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_ACTIVATE);
    const r = await this.rule(workspaceId, ruleId);
    if (r.status !== 'ACTIVE' && r.status !== 'ERROR') return this.get(userId, workspaceId, ruleId);
    await this.prisma.automationRule.update({ where: { id: ruleId }, data: { status: 'PAUSED', nextFireAt: null, updatedById: userId } });
    const cancelled = await this.runtime.cancelPending(ruleId, 'The rule was paused before these actions ran.');
    await this.audit.logEvent({ userId, workspaceId, action: 'automation.paused', resourceType: 'automation_rule', resourceId: ruleId, metadata: { cancelledRuns: cancelled } });
    return this.get(userId, workspaceId, ruleId);
  }

  async duplicate(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_CREATE);
    const r = await this.rule(workspaceId, ruleId);
    const copy = await this.prisma.automationRule.create({
      data: { workspaceId, name: `Copy of ${r.name}`.slice(0, 120), description: r.description, status: 'DRAFT', draft: r.draft as Prisma.InputJsonValue, ownerId: userId, createdById: userId, updatedById: userId },
    });
    await this.audit.logEvent({ userId, workspaceId, action: 'automation.duplicated', resourceType: 'automation_rule', resourceId: copy.id, metadata: { from: ruleId } });
    return this.get(userId, workspaceId, copy.id);
  }

  async archive(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_DELETE);
    await this.rule(workspaceId, ruleId);
    await this.prisma.automationRule.update({ where: { id: ruleId }, data: { status: 'ARCHIVED', archivedAt: new Date(), nextFireAt: null, updatedById: userId } });
    await this.runtime.cancelPending(ruleId, 'The rule was archived before these actions ran.');
    await this.audit.logEvent({ userId, workspaceId, action: 'automation.archived', resourceType: 'automation_rule', resourceId: ruleId });
    return { id: ruleId, status: 'ARCHIVED' };
  }

  async restore(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_DELETE);
    const r = await this.rule(workspaceId, ruleId);
    if (r.status !== 'ARCHIVED') return this.get(userId, workspaceId, ruleId);
    await this.prisma.automationRule.update({ where: { id: ruleId }, data: { status: r.publishedVersionId ? 'PAUSED' : 'DRAFT', archivedAt: null, updatedById: userId } });
    await this.audit.logEvent({ userId, workspaceId, action: 'automation.restored', resourceType: 'automation_rule', resourceId: ruleId });
    return this.get(userId, workspaceId, ruleId);
  }

  /** Deletes a rule that never ran. Rules with history are archived instead, so their runs stay readable. */
  async remove(userId: string, workspaceId: string, ruleId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_DELETE);
    const r = await this.rule(workspaceId, ruleId);
    const runs = await this.prisma.automationRun.count({ where: { ruleId } });
    if (runs > 0) throw new BadRequestException({ code: 'AUTOMATION_HAS_HISTORY', message: 'This rule has run history. Archive it instead so the history stays.' });
    await this.prisma.automationRule.delete({ where: { id: ruleId } });
    await this.audit.logEvent({ userId, workspaceId, action: 'automation.deleted', resourceType: 'automation_rule', resourceId: ruleId, previousValues: { name: r.name } });
    return { id: ruleId, deleted: true };
  }

  // ------------------------------------------------------------------------------------------ testing

  /**
   * Dry run: the same conditions, permission checks and variable filling as a live run, against either a real record
   * (read only) or sample values. Runs inside `runSimulated`, so any write, event or notification throws instead of
   * happening. Nothing is stored.
   */
  async test(userId: string, workspaceId: string, ruleId: string, body: { resourceId?: string; sample?: Record<string, unknown>; changed?: string[]; definition?: unknown }) {
    await this.need(userId, workspaceId, P.AUTOMATION_TEST);
    const r = await this.rule(workspaceId, ruleId);
    const def = body.definition !== undefined ? normalizeDefinition(body.definition) : normalizeDefinition(r.draft);
    const trig = triggerByKey.get(def.trigger.key);
    if (!trig) throw new BadRequestException({ code: 'AUTOMATION_INVALID', message: 'Choose what starts the rule first.' });
    return runSimulated(async () => {
      let vars: Record<string, unknown> | null = null;
      let source: 'RECORD' | 'SAMPLE' = 'SAMPLE';
      if (body.resourceId && trig.resourceType !== 'none') {
        if (trig.resourceType === 'task') {
          const canRead = await this.authz.can(userId, P.TASK_READ, { workspaceId });
          if (!canRead) throw new BadRequestException({ code: 'TEST_RECORD_FORBIDDEN', message: 'You cannot read tasks in this workspace.' });
        }
        vars = await this.context.load(trig, workspaceId, body.resourceId);
        if (!vars) throw new NotFoundException({ code: 'TEST_RECORD_NOT_FOUND', message: 'That record is not in this workspace (or is private).' });
        source = 'RECORD';
      } else {
        vars = { ...(await this.context.load(trig, workspaceId, null).catch(() => null)), ...sanitizeSample(body.sample || {}, trig.fields.map((f) => f.key)) };
      }
      vars['rule.name'] = r.name;
      vars['time.now'] = new Date().toISOString();
      const evaluation = evaluateConditions(def, vars, new Set(body.changed || []));
      const issues = validateDefinition(def);
      const planned = [];
      for (const [i, a] of def.actions.entries()) {
        const ad = actionByKey.get(a.key);
        const problems: string[] = issues.filter((x) => x.path === `actions.${i}` || x.path.startsWith(`actions.${i}.`)).map((x) => x.message);
        if (ad) {
          try {
            await this.actions.assertAllowed(ad, { ownerId: userId, workspaceId });
            if (a.key === 'notify.in_app') await this.actions.assertMessaging(userId, workspaceId, String(a.config.recipient));
          } catch (err) {
            problems.push(actionErrorMessage(err).replace('The rule owner', 'You'));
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
        if (a.key === 'notify.in_app') recipients = (await this.actions.recipients(String(a.config.recipient), Array.isArray(a.config.userIds) ? (a.config.userIds as string[]) : [], { workspaceId, ownerId: userId, vars })).length;
        planned.push({
          id: a.id,
          key: a.key,
          label: ad?.label ?? a.key,
          wouldRun: evaluation.passed && !problems.length,
          filled,
          missingVariables: [...new Set(missing)],
          recipients,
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
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.automationRun.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
        select: { id: true, ruleId: true, status: true, mode: true, triggerKey: true, resourceType: true, resourceId: true, error: true, createdAt: true, startedAt: true, finishedAt: true, rule: { select: { name: true } }, version: { select: { version: true } } },
      }),
      this.prisma.automationRun.count({ where }),
    ]);
    return {
      total,
      page,
      runs: rows.map(({ rule, version, ...r }) => ({
        ...r,
        ruleName: rule.name,
        version: version.version,
        triggerLabel: triggerByKey.get(r.triggerKey)?.label ?? r.triggerKey,
        durationMs: r.startedAt && r.finishedAt ? r.finishedAt.getTime() - r.startedAt.getTime() : null,
      })),
    };
  }

  async run(userId: string, workspaceId: string, runId: string) {
    await this.need(userId, workspaceId, P.AUTOMATION_HISTORY);
    const r = await this.prisma.automationRun.findFirst({
      where: { id: runId, workspaceId },
      include: { rule: { select: { name: true } }, version: { select: { version: true, definition: true } }, steps: { orderBy: { index: 'asc' } } },
    });
    if (!r) throw new NotFoundException({ code: 'RUN_NOT_FOUND', message: 'This run does not exist in this workspace.' });
    const def = normalizeDefinition(r.version.definition);
    return {
      id: r.id,
      ruleId: r.ruleId,
      ruleName: r.rule.name,
      version: r.version.version,
      versionSummary: summarize(def),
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
      })),
    };
  }

  private async names(workspaceId: string, ids: string[]) {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, displayName: true } });
    return new Map(users.map((u) => [u.id, u.displayName || 'Member']));
  }
}

/** Sample values may only set the trigger's own fields. */
function sanitizeSample(sample: Record<string, unknown>, allowed: string[]): Record<string, unknown> {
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
