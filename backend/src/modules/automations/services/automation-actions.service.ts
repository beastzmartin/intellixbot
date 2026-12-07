import { Inject, Injectable, Optional, forwardRef } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { TasksService } from '../../tasks/services/tasks.service';
import { ChecklistsService } from '../../checklists/services/checklists.service';
import { IdeasService } from '../../ideas/services/ideas.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ActionDef } from '../domain/catalog';
import { RuleAction, Vars, renderTemplate } from '../domain/definition';

export interface ActionContext {
  workspaceId: string;
  ruleId: string;
  ruleName: string;
  runId: string;
  /** The rule acts as this person; every action re-checks their permissions now */
  ownerId: string;
  vars: Vars;
  /** Stable key of this action in this run, so a repeated attempt never acts twice */
  operationKey: string;
}

export interface ActionOutcome {
  output: Record<string, unknown>;
  /** Wait actions: resume the run at this time */
  waitUntil?: Date;
  /** Stop action: end the run here */
  stop?: boolean;
}

/** An error that will not change on a retry (missing permission, deleted record, bad configuration). */
export class PermanentActionError extends Error {
  constructor(message: string, readonly code = 'ACTION_FAILED') {
    super(message);
  }
}

/** Plain message without stack traces or internal details. */
export function actionErrorMessage(err: unknown): string {
  const e = err as { response?: { message?: unknown }; message?: unknown };
  const m = e?.response?.message ?? e?.message ?? 'The action failed.';
  return (Array.isArray(m) ? m.join('; ') : String(m)).slice(0, 500);
}

/** HTTP 4xx from a domain service means the request itself is wrong: retrying will not help. */
export function isPermanent(err: unknown): boolean {
  if (err instanceof PermanentActionError) return true;
  const status = (err as { status?: number; getStatus?: () => number })?.getStatus?.() ?? (err as { status?: number })?.status;
  return typeof status === 'number' && status >= 400 && status < 500;
}

/**
 * Runs Quick Rule actions through the existing domain services, as the rule owner. The services do their own
 * permission, workspace and approval checks, so a rule can never do what its owner could not do by hand.
 */
@Injectable()
export class AutomationActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Inject(forwardRef(() => TasksService)) private readonly tasks: TasksService,
    @Optional() private readonly checklists?: ChecklistsService,
    @Optional() private readonly ideas?: IdeasService,
    @Optional() private readonly notifications?: NotificationEngineService,
  ) {}

  /** Checks the owner still holds every permission the action needs, in this workspace. */
  async assertAllowed(def: ActionDef, ctx: Pick<ActionContext, 'ownerId' | 'workspaceId'>): Promise<void> {
    for (const p of def.requires) {
      const ok = await this.authz.can(ctx.ownerId, p, { workspaceId: ctx.workspaceId }).catch(() => false);
      if (!ok) throw new PermanentActionError(`The rule owner no longer has permission for "${def.label}".`, 'OWNER_PERMISSION_MISSING');
    }
  }

  async execute(def: ActionDef, action: RuleAction, ctx: ActionContext): Promise<ActionOutcome> {
    await this.assertAllowed(def, ctx);
    const c = action.config;
    const text = (k: string) => renderTemplate(String(c[k] ?? ''), ctx.vars).trim();
    const taskId = typeof ctx.vars['task.id'] === 'string' ? (ctx.vars['task.id'] as string) : null;
    const needTask = () => {
      if (!taskId) throw new PermanentActionError('The task that started this rule no longer exists.', 'TASK_MISSING');
      return taskId;
    };
    const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    const days = (n: unknown) => new Date(Date.now() + Number(n) * 86_400_000).toISOString();

    switch (def.key) {
      case 'task.create': {
        const title = text('title');
        if (!title) throw new PermanentActionError('The task title is empty after filling in the variables.');
        // Idempotent: a retry after an unknown outcome finds the task this operation already created
        const existing = await this.prisma.task.findFirst({ where: { workspaceId: ctx.workspaceId, idempotencyKey: ctx.operationKey }, select: { id: true, taskKey: true } });
        if (existing) return { output: { taskId: existing.id, taskKey: existing.taskKey } };
        const created: any = await this.tasks.createTask(ctx.ownerId, String(c.taskListId), {
          title,
          description: text('description') || undefined,
          priority: typeof c.priority === 'string' ? c.priority : undefined,
          assigneeIds: ids(c.assigneeIds).length ? ids(c.assigneeIds) : undefined,
          dueDate: typeof c.dueInDays === 'number' ? days(c.dueInDays) : undefined,
          idempotencyKey: ctx.operationKey,
        } as any);
        return { output: { taskId: created?.id, taskKey: created?.taskKey } };
      }
      case 'task.create_subtask': {
        const parent = needTask();
        const existing = await this.prisma.task.findFirst({ where: { workspaceId: ctx.workspaceId, idempotencyKey: ctx.operationKey }, select: { id: true } });
        if (existing) return { output: { taskId: existing.id } };
        const created: any = await this.tasks.createSubtask(ctx.ownerId, parent, {
          title: text('title'),
          assigneeIds: ids(c.assigneeIds).length ? ids(c.assigneeIds) : undefined,
          idempotencyKey: ctx.operationKey,
        } as any);
        return { output: { taskId: created?.id } };
      }
      case 'task.set_status':
        await this.tasks.updateTask(ctx.ownerId, needTask(), { statusId: String(c.statusId) } as any);
        return { output: { statusId: c.statusId } };
      case 'task.set_priority':
        await this.tasks.updateTask(ctx.ownerId, needTask(), { priority: String(c.priority) } as any);
        return { output: { priority: c.priority } };
      case 'task.set_due_date': {
        const due = days(c.daysFromNow);
        await this.tasks.updateTask(ctx.ownerId, needTask(), { dueDate: due } as any);
        return { output: { dueDate: due } };
      }
      case 'task.assign': {
        const id = needTask();
        const users = ids(c.userIds);
        if (!users.length) throw new PermanentActionError('Choose who to assign.');
        await this.tasks.assignUsers(ctx.ownerId, id, { userIds: users } as any);
        if (c.mode === 'REPLACE') {
          const current = await this.prisma.taskAssignment.findMany({ where: { taskId: id }, select: { userId: true } });
          for (const a of current) if (!users.includes(a.userId)) await this.tasks.removeAssignee(ctx.ownerId, id, a.userId);
        }
        return { output: { userIds: users } };
      }
      case 'task.add_comment': {
        const id = needTask();
        const content = text('content');
        if (!content) throw new PermanentActionError('The comment is empty after filling in the variables.');
        const created: any = await this.tasks.createTaskComment(ctx.ownerId, id, { content } as any);
        return { output: { commentId: created?.id } };
      }
      case 'task.add_checklist': {
        if (!this.checklists) throw new PermanentActionError('Checklists are not available.');
        const items = (Array.isArray(c.items) ? c.items : String(c.items ?? '').split('\n'))
          .map((x) => renderTemplate(String(x), ctx.vars).trim())
          .filter(Boolean)
          .slice(0, 50);
        const created: any = await this.checklists.createChecklist(ctx.ownerId, needTask(), { title: text('title'), items: items.map((title) => ({ title })) } as any);
        return { output: { checklistId: created?.id, items: items.length } };
      }
      case 'idea.create': {
        if (!this.ideas) throw new PermanentActionError('Ideas are not available.');
        const created: any = await this.ideas.create(ctx.ownerId, ctx.workspaceId, { title: text('title'), description: text('description') || undefined } as any);
        return { output: { ideaId: created?.id } };
      }
      case 'notify.in_app': {
        if (!this.notifications) throw new PermanentActionError('Notifications are not available.');
        const recipients = await this.recipients(String(c.recipient), ids(c.userIds), ctx);
        if (!recipients.length) return { output: { recipients: 0, note: 'Nobody matched; nothing was sent.' } };
        const url = (ctx.vars['task.url'] || ctx.vars['idea.url'] || ctx.vars['approval.url'] || '/automations') as string;
        const res = await this.notifications.dispatch({
          eventKey: 'automation.message',
          workspaceId: ctx.workspaceId,
          actorId: ctx.ownerId,
          resourceType: taskId ? 'TASK' : 'AUTOMATION_RUN',
          resourceId: taskId ?? ctx.runId,
          // The engine's occurrence key makes a repeated attempt a no-op
          occurrenceKey: `automation:${ctx.operationKey}`,
          suppressSelf: false,
          variables: { title: text('title').slice(0, 200), message: text('message').slice(0, 2000), action_url: url },
          metadata: { overrideChannels: ['IN_APP'], overrideRecipientTypes: [], overrideSpecificUserIds: recipients, automationRuleId: ctx.ruleId, automationRunId: ctx.runId },
        });
        return { output: { recipients: recipients.length, dispatched: res.dispatched, suppressed: res.suppressed } };
      }
      case 'flow.wait':
        return { output: { minutes: c.minutes }, waitUntil: new Date(Date.now() + Number(c.minutes) * 60_000) };
      case 'flow.stop':
        return { output: {}, stop: true };
      default:
        throw new PermanentActionError(`${def.label} cannot run here.`, 'ACTION_UNAVAILABLE');
    }
  }

  /**
   * Recipients are resolved now, only among active members of this workspace. "Specific people" outside the
   * workspace are dropped; nobody is ever added as a fallback.
   */
  async recipients(kind: string, userIds: string[], ctx: Pick<ActionContext, 'workspaceId' | 'ownerId' | 'vars'>): Promise<string[]> {
    const v = ctx.vars;
    const str = (k: string) => (typeof v[k] === 'string' && v[k] ? [v[k] as string] : []);
    let want: string[] = [];
    if (kind === 'TASK_ASSIGNEES') want = Array.isArray(v['task.assigneeIds']) ? (v['task.assigneeIds'] as string[]) : [];
    else if (kind === 'TASK_CREATOR') want = str('task.creatorId');
    else if (kind === 'DEPARTMENT_MANAGER') want = str('task.departmentManagerId');
    else if (kind === 'IDEA_AUTHOR') want = str('idea.authorId');
    else if (kind === 'APPROVAL_REQUESTER') want = str('approval.requesterId');
    else if (kind === 'RULE_OWNER') want = [ctx.ownerId];
    else if (kind === 'USERS') want = userIds;
    if (!want.length) return [];
    const members = await this.prisma.workspaceMembership.findMany({
      where: { workspaceId: ctx.workspaceId, userId: { in: [...new Set(want)] }, status: 'ACTIVE' },
      select: { userId: true },
    });
    return members.map((m) => m.userId).slice(0, 200);
  }

  /** Notifying people other than the owner needs the messaging permission. */
  async assertMessaging(ownerId: string, workspaceId: string, recipientKind: string) {
    if (recipientKind === 'RULE_OWNER') return;
    const ok = await this.authz.can(ownerId, PermissionKey.AUTOMATION_MESSAGING, { workspaceId }).catch(() => false);
    if (!ok) throw new PermanentActionError('The rule owner may not send automation notifications to other people.', 'MESSAGING_NOT_ALLOWED');
  }
}
