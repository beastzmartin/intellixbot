import { HttpException, Injectable, Logger, OnModuleInit, Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../../../core/database/prisma.service';
import { deterministicUuid } from '../../events/deterministic-id';
import { OutboxService } from '../../events/services/outbox.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { ReportsService } from '../../reports/services/reports.service';
import { TasksService } from '../../tasks/services/tasks.service';
import { AutomationEventEnvelope } from '../foundation/automation-event-envelope';
import { AutomationCapabilityRegistry, capabilityId } from '../foundation/capability-registry';
import { AutomationFoundationService } from '../foundation/automation-foundation.service';
import { JsonObject } from '../foundation/workflow-definition';
import {
  AutomationExecutorRegistry,
  StepContext,
  StepFailure,
  StepResult,
} from '../runtime/runtime.types';
import {
  CONTRACT_BY_EVENT,
  checkContract,
  DELIVER_REPORT_ACTION,
  DOMAIN_PACK_VERSION,
  DomainEventContract,
  domainActionDescriptors,
  domainTriggerDescriptors,
  MODULE_MATRIX,
  NOTIFY_MANAGERS_ACTION,
  OwnershipKind,
  TASK_CREATE_ACTION,
} from './domain-pack';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const OVERDUE_TRIGGER = 'tasks.trigger.task_overdue';
/** Overdue events are raised for tasks that fell due within this window (no flood when a rule is first published). */
export const OVERDUE_LOOKBACK_MS = 7 * 86400_000;

export type Acceptance =
  | { decision: 'NO_CONTRACT' }
  | { decision: 'ACCEPTED'; contract: DomainEventContract; variables: JsonObject; data: JsonObject }
  | { decision: 'REJECTED'; reason: string };

/** Deterministic UUID for repeatable facts (re-exported for tests). */
export const deterministicEventId = deterministicUuid;

/**
 * Connects Automation Studio to the domain modules (Part 5): registers the domain triggers and actions, accepts or
 * rejects domain events against their contracts (tenant identity, required data, producer, location consent),
 * raises the overdue event, executes the domain actions through the owning services, and builds the module matrix.
 *
 * Domain services are looked up through ModuleRef (no module import, no dependency cycle); an action whose service is
 * not deployed registers as NOT_IMPLEMENTED, so both clients show the truthful state.
 */
@Injectable()
export class DomainPackService implements OnModuleInit {
  private readonly logger = new Logger(DomainPackService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: AutomationCapabilityRegistry,
    private readonly executors: AutomationExecutorRegistry,
    private readonly outbox: OutboxService,
    private readonly foundation: AutomationFoundationService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private lazy<T>(token: Type<T>): T | null {
    try {
      return this.moduleRef.get(token, { strict: false });
    } catch {
      return null;
    }
  }

  onModuleInit() {
    const has = {
      tasks: !!this.lazy(TasksService),
      notifications: !!this.lazy(NotificationsService),
      reports: !!this.lazy(ReportsService) && !!this.lazy(NotificationsService),
    };
    this.registry.registerMany(domainTriggerDescriptors());
    this.registry.registerMany(domainActionDescriptors(has));
    this.registry.registerIntegrationResolver('location_intelligence', (ws) =>
      this.locationActive(ws),
    );
    if (has.tasks) {
      this.executors.register(TASK_CREATE_ACTION, 1, {
        idempotentRetry: false,
        execute: (c) => this.createTask(c),
      });
    }
    if (has.notifications) {
      // Notifications are keyed by operation + recipient: a re-send returns the stored notice, never a second one
      this.executors.register(NOTIFY_MANAGERS_ACTION, 1, {
        idempotentRetry: true,
        execute: (c) => this.notifyManagers(c),
      });
    }
    if (has.reports) {
      this.executors.register(DELIVER_REPORT_ACTION, 1, {
        idempotentRetry: true,
        execute: (c) => this.deliverReport(c),
      });
    }
  }

  // ---------------------------------------------------------------- event acceptance

  contractFor(eventType: string): DomainEventContract | undefined {
    return CONTRACT_BY_EVENT.get(eventType);
  }

  /** Whether the workspace may start or continue automation work at all (suspended/archived/deleted: no). */
  async workspaceActive(workspaceId: string): Promise<boolean> {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { status: true, deletedAt: true },
    });
    return !!ws && !ws.deletedAt && ws.status === 'ACTIVE';
  }

  /** Contract, tenant identity and consent for one event, before any run starts from it. */
  async accept(env: AutomationEventEnvelope, data: JsonObject): Promise<Acceptance> {
    const contract = this.contractFor(env.sourceEventType);
    if (!contract) return { decision: 'NO_CONTRACT' };
    const shape = checkContract(contract, {
      eventType: env.sourceEventType,
      resourceType: env.resource.type,
      resourceId: env.resource.id,
      data,
      originRuleId: env.originRuleId ?? null,
    });
    if (!shape.ok) return { decision: 'REJECTED', reason: `${shape.problem}:${shape.detail}` };
    const ownedId =
      contract.ownership.idFrom === '$resourceId'
        ? env.resource.id
        : String(data[contract.ownership.idFrom]);
    if (!(await this.owned(contract.ownership.kind, ownedId, env.workspaceId))) {
      return { decision: 'REJECTED', reason: `TENANT_MISMATCH:${contract.ownership.kind}` };
    }
    if (contract.consentSubject) {
      const subject = data[contract.consentSubject];
      if (typeof subject !== 'string' || !(await this.consentCurrent(env.workspaceId, subject))) {
        return { decision: 'REJECTED', reason: 'CONSENT_NOT_CURRENT' };
      }
    }
    return { decision: 'ACCEPTED', contract, variables: shape.variables, data: shape.data };
  }

  private async owned(kind: OwnershipKind, id: string, workspaceId: string): Promise<boolean> {
    if (!UUID.test(id) && kind !== 'workspace') return false;
    const p = this.prisma;
    const where = { id, workspaceId };
    switch (kind) {
      case 'task':
        return (await p.task.count({ where: { ...where, deletedAt: null } })) === 1;
      case 'project':
        return (await p.project.count({ where: { ...where, deletedAt: null } })) === 1;
      case 'milestone':
        return (await p.milestone.count({ where })) === 1;
      case 'department':
        return (await p.department.count({ where: { ...where, deletedAt: null } })) === 1;
      case 'approval':
        return (await p.approvalRequest.count({ where })) === 1;
      case 'membership':
        return (await p.workspaceMembership.count({ where })) === 1;
      case 'employee':
        return (await p.employee.count({ where })) === 1;
      case 'place':
        return (await p.workspaceLocation.count({ where })) === 1;
      case 'report':
        return (await p.reportDefinition.count({ where })) === 1;
      case 'workspace':
        return id === workspaceId;
      case 'wallet':
        return (await p.wallet.count({ where })) === 1;
    }
  }

  /** Location module on for the workspace (platform access + workspace switch). */
  async locationActive(workspaceId: string): Promise<boolean> {
    const cfg = await this.prisma.locationWorkspaceConfig.findUnique({
      where: { workspaceId },
      select: { enabled: true },
    });
    return !!cfg?.enabled;
  }

  /** The person's answer to the current location disclosure is GRANTED. Checked at start and before every step. */
  async consentCurrent(workspaceId: string, userId: string): Promise<boolean> {
    const [cfg, consent] = await Promise.all([
      this.prisma.locationWorkspaceConfig.findUnique({
        where: { workspaceId },
        select: { enabled: true, disclosureVersion: true },
      }),
      this.prisma.locationConsent.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
      }),
    ]);
    return (
      !!cfg?.enabled &&
      consent?.status === 'GRANTED' &&
      consent.disclosureVersion === (cfg.disclosureVersion ?? 1)
    );
  }

  /** Re-checked before every step of a run that a consent-bound event started (a withdrawn consent stops it). */
  async assertRunConsent(workspaceId: string, context: JsonObject): Promise<void> {
    const event = context.event as JsonObject | undefined;
    const contract =
      event && typeof event.type === 'string' ? this.contractFor(event.type) : undefined;
    if (!contract?.consentSubject) return;
    const subject = (event?.data as JsonObject | undefined)?.[contract.consentSubject];
    if (typeof subject !== 'string' || !(await this.consentCurrent(workspaceId, subject))) {
      throw new StepFailure(
        'CONSENT_WITHDRAWN',
        'Location consent is no longer current for this person.',
        false,
      );
    }
  }

  // ---------------------------------------------------------------- overdue sweep (producer of task.overdue)

  /**
   * Raises `task.overdue` once per task and due date, only in workspaces where an active Studio rule listens for it.
   * The event id is derived from the task and its due date, so overlapping sweeps (several workers) and restarts
   * produce the same event, which the event inbox accepts once. Moving the due date gives a new event.
   */
  async sweepOverdueTasks(now: Date, limit = 200): Promise<number> {
    const rows = await this.prisma.$queryRaw<Array<{ workspace_id: string }>>`
      SELECT DISTINCT r.workspace_id
      FROM automation_rules r
      JOIN automation_rule_versions v ON v.rule_id = r.id AND v.version = r.active_version
      JOIN workspaces w ON w.id = r.workspace_id
      WHERE r.status = 'ACTIVE' AND r.engine = 'STUDIO_V1' AND w.status = 'ACTIVE' AND w.deleted_at IS NULL
        AND v.definition::text LIKE ${`%"${OVERDUE_TRIGGER}"%`}`;
    if (!rows.length) return 0;
    const tasks = await this.prisma.task.findMany({
      where: {
        workspaceId: { in: rows.map((r) => r.workspace_id) },
        deletedAt: null,
        isArchived: false,
        dueDate: { lt: now, gte: new Date(now.getTime() - OVERDUE_LOOKBACK_MS) },
        status: { category: { notIn: ['DONE', 'CANCELLED'] } },
      },
      select: { id: true, workspaceId: true, dueDate: true, taskKey: true },
      orderBy: { dueDate: 'asc' },
      take: limit,
    });
    const ids = tasks.map((t) => ({
      t,
      eventId: deterministicEventId(`task.overdue:${t.id}:${t.dueDate!.toISOString()}`),
    }));
    const seen = new Set(
      (
        await this.prisma.automationEventInbox.findMany({
          where: { eventId: { in: ids.map((x) => x.eventId) } },
          select: { eventId: true },
        })
      ).map((r) => r.eventId),
    );
    let raised = 0;
    for (const { t, eventId } of ids) {
      if (seen.has(eventId)) continue;
      await this.outbox.recordEvent({
        eventId,
        eventType: 'task.overdue',
        workspaceId: t.workspaceId,
        actorId: null,
        resourceType: 'task',
        resourceId: t.id,
        occurredAt: now.toISOString(),
        data: { taskId: t.id, taskKey: t.taskKey, dueDate: t.dueDate!.toISOString() },
      });
      raised++;
    }
    return raised;
  }

  // ---------------------------------------------------------------- executors

  /** Maps a domain service refusal to a definite, visible step failure (4xx) instead of a retry. */
  private async domain<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof StepFailure) throw err;
      if (err instanceof HttpException && err.getStatus() < 500) {
        const body = err.getResponse() as { code?: string; message?: string } | string;
        const code = typeof body === 'object' && body?.code ? body.code : `HTTP_${err.getStatus()}`;
        const msg = typeof body === 'object' && body?.message ? String(body.message) : err.message;
        throw new StepFailure(code, msg, false);
      }
      throw err;
    }
  }

  private async createTask(ctx: StepContext): Promise<StepResult> {
    const tasks = this.lazy(TasksService);
    if (!tasks)
      throw new StepFailure('SERVICE_UNAVAILABLE', 'The task service is not deployed.', false);
    const listId = String(ctx.input.taskListId || '');
    const list = UUID.test(listId)
      ? await this.prisma.taskList.findFirst({
          where: { id: listId, workspaceId: ctx.workspaceId, deletedAt: null },
        })
      : null;
    if (!list)
      throw new StepFailure(
        'REFERENCE_NOT_IN_WORKSPACE',
        'The list is not in this workspace.',
        false,
      );
    const assignee = typeof ctx.input.assigneeId === 'string' ? ctx.input.assigneeId.trim() : '';
    if (assignee && !UUID.test(assignee))
      throw new StepFailure('ASSIGNEE_INVALID', 'The assignee is not a person id.', false);
    const hours = Number(ctx.input.dueInHours);
    const title = String(ctx.input.title || '')
      .trim()
      .slice(0, 500);
    if (!title) throw new StepFailure('TITLE_REQUIRED', 'The task needs a title.', false);
    const task = await this.domain(() =>
      tasks.createTask(ctx.principalId, listId, {
        title,
        ...(ctx.input.description ? { description: String(ctx.input.description) } : {}),
        ...(ctx.input.priority ? { priority: String(ctx.input.priority) } : {}),
        ...(Number.isFinite(hours) && hours > 0
          ? { dueDate: new Date(ctx.now.getTime() + hours * 3600_000).toISOString() }
          : {}),
        ...(assignee ? { assigneeIds: [assignee] } : {}),
      } as never),
    );
    const t = task as { id: string; taskKey?: string | null };
    return { output: { taskId: t.id, taskKey: t.taskKey ?? null }, providerOperationId: t.id };
  }

  /** Active members only: suspended, expired, removed and external accounts never receive automation notices. */
  private async activeMembers(workspaceId: string, ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const now = new Date();
    const rows = await this.prisma.workspaceMembership.findMany({
      where: { workspaceId, userId: { in: ids }, status: 'ACTIVE' },
      select: {
        userId: true,
        expiresAt: true,
        user: { select: { status: true, deletedAt: true, accountType: true } },
      },
    });
    return rows
      .filter(
        (m) =>
          (!m.expiresAt || m.expiresAt > now) &&
          !m.user?.deletedAt &&
          (!m.user?.status || m.user.status === 'ACTIVE') &&
          !['CLIENT_EXTERNAL', 'EXTERNAL_CLIENT'].includes(String(m.user?.accountType)),
      )
      .map((m) => m.userId)
      .sort();
  }

  /** Managers resolved from the organisation's current hierarchy at execution time. */
  async resolveManagers(
    workspaceId: string,
    p: { departmentId?: string | null; subjectUserId?: string | null; roles: string[] },
  ): Promise<string[]> {
    const out = new Set<string>();
    if (p.departmentId) {
      const dept = await this.prisma.department.findFirst({
        where: { id: p.departmentId, workspaceId, deletedAt: null },
        select: { managerId: true, status: true },
      });
      if (!dept)
        throw new StepFailure(
          'REFERENCE_NOT_IN_WORKSPACE',
          'The department is not in this workspace.',
          false,
        );
      if (p.roles.includes('DEPARTMENT_MANAGER') && dept.managerId) out.add(dept.managerId);
      const memberRoles = p.roles.filter((r) => r === 'HEAD' || r === 'MANAGER');
      if (memberRoles.length) {
        (
          await this.prisma.departmentMember.findMany({
            where: { departmentId: p.departmentId, departmentRole: { in: memberRoles } },
            select: { userId: true },
          })
        ).forEach((m) => out.add(m.userId));
      }
    }
    if (p.subjectUserId && p.roles.includes('REPORTING_MANAGER')) {
      const emp = await this.prisma.employee.findFirst({
        where: { workspaceId, userId: p.subjectUserId, deletedAt: null },
        select: { reportingManagerId: true },
      });
      if (emp?.reportingManagerId) out.add(emp.reportingManagerId);
    }
    if (p.subjectUserId) out.delete(p.subjectUserId);
    return this.activeMembers(workspaceId, [...out]);
  }

  private uuidInput(ctx: StepContext, name: string): string | null {
    const raw = ctx.input[name];
    if (raw === undefined || raw === null || raw === '') return null;
    if (typeof raw !== 'string' || !UUID.test(raw.trim())) {
      throw new StepFailure('REFERENCE_INVALID', `${name} did not resolve to an id.`, false);
    }
    return raw.trim();
  }

  private async notifyManagers(ctx: StepContext): Promise<StepResult> {
    const notifications = this.lazy(NotificationsService);
    if (!notifications)
      throw new StepFailure('SERVICE_UNAVAILABLE', 'Notifications are not deployed.', false);
    const roles = (Array.isArray(ctx.input.roles) ? ctx.input.roles : []).map(String);
    const recipients = await this.resolveManagers(ctx.workspaceId, {
      departmentId: this.uuidInput(ctx, 'departmentId'),
      subjectUserId: this.uuidInput(ctx, 'subjectUserId'),
      roles,
    });
    const delivered: string[] = [];
    for (const uid of recipients) {
      const n = await notifications.createNotification({
        recipientUserId: uid,
        workspaceId: ctx.workspaceId,
        actorId: null,
        type: 'AUTOMATION_ESCALATION',
        category: 'AUTOMATION',
        sourceModule: 'AUTOMATIONS',
        resourceType: ctx.resource?.type ?? 'automation_run',
        resourceId: ctx.resource?.id ?? ctx.runId,
        title: String(ctx.input.title || 'Automation escalation').slice(0, 200),
        body: String(ctx.input.message || '').slice(0, 2000),
        metadata: { runId: ctx.runId, nodeId: ctx.nodeId },
        deduplicationKey: `auto:${ctx.operationKey}:${uid}`,
      });
      // null = the person cannot see the record or turned these notices off: not delivered
      if (n) delivered.push(uid);
    }
    return { output: { recipientCount: delivered.length, recipientIds: delivered } };
  }

  private async deliverReport(ctx: StepContext): Promise<StepResult> {
    const reports = this.lazy(ReportsService);
    const notifications = this.lazy(NotificationsService);
    if (!reports || !notifications)
      throw new StepFailure('SERVICE_UNAVAILABLE', 'Reports are not deployed.', false);
    const reportId = this.uuidInput(ctx, 'reportId');
    const report = reportId
      ? await this.prisma.reportDefinition.findFirst({
          where: { id: reportId, workspaceId: ctx.workspaceId },
          select: { id: true, name: true },
        })
      : null;
    if (!report)
      throw new StepFailure(
        'REFERENCE_NOT_IN_WORKSPACE',
        'The report is not in this workspace.',
        false,
      );
    // The acting person must still be able to run it
    await this.domain(() =>
      reports.runReport(ctx.workspaceId, report.id, ctx.principalId, { pageSize: 1 } as never),
    );
    const listed = (
      Array.isArray(ctx.input.recipientUserIds) ? ctx.input.recipientUserIds : []
    ).filter((x): x is string => typeof x === 'string' && UUID.test(x));
    const extra = this.uuidInput(ctx, 'recipientFromTrigger');
    const wanted = [...new Set([...listed, ...(extra ? [extra] : [])])].sort();
    const active = new Set(await this.activeMembers(ctx.workspaceId, wanted));
    const deliveredIds: string[] = [];
    const refusedIds: string[] = [];
    for (const uid of wanted) {
      if (!active.has(uid)) {
        refusedIds.push(uid);
        continue;
      }
      try {
        // Access is re-checked now, within the recipient's own report scope, before a link is sent
        await reports.runReport(ctx.workspaceId, report.id, uid, { pageSize: 1 } as never);
      } catch {
        refusedIds.push(uid);
        continue;
      }
      const n = await notifications.createNotification({
        recipientUserId: uid,
        workspaceId: ctx.workspaceId,
        actorId: null,
        type: 'REPORT_AUTOMATION_DELIVERED',
        category: 'REPORT',
        sourceModule: 'AUTOMATIONS',
        resourceType: 'report',
        resourceId: report.id,
        title: `Report ready: ${report.name}`,
        body: 'An automation shared this report with you.',
        deepLink: `/reports?reportId=${report.id}`,
        metadata: { reportId: report.id, runId: ctx.runId },
        deduplicationKey: `auto:${ctx.operationKey}:${uid}`,
      });
      (n ? deliveredIds : refusedIds).push(uid);
    }
    return { output: { delivered: deliveredIds.length, deliveredIds, refusedIds } };
  }

  // ---------------------------------------------------------------- module matrix (both clients)

  async moduleMatrix(userId: string, workspaceId: string) {
    const views = await this.foundation.describeCapabilities(userId, workspaceId);
    const byKey = new Map(views.capabilities.map((v) => [v.key, v]));
    return {
      packVersion: DOMAIN_PACK_VERSION,
      registryRevision: views.registryRevision,
      workspaceId,
      rows: MODULE_MATRIX.map((m) => {
        const view = m.capabilityKey ? byKey.get(m.capabilityKey) : undefined;
        const registered = m.capabilityKey ? this.registry.latest(m.capabilityKey) : undefined;
        const state = m.deferred
          ? 'DEFERRED'
          : !registered
            ? 'NOT_REGISTERED'
            : !view
              ? 'NOT_PERMITTED'
              : view.availability.state;
        return {
          module: m.module,
          item: m.item,
          kind: m.kind,
          capabilityId: registered ? capabilityId(registered.key, registered.version) : null,
          service: m.service,
          classification: m.classification,
          billingOwner: m.billingOwner,
          state,
          reasons: view?.availability.reasons ?? [],
          dependency: m.deferred ?? null,
        };
      }),
    };
  }
}
