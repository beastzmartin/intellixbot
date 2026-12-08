import { Inject, Injectable, Optional, forwardRef } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { TasksService } from '../../tasks/services/tasks.service';
import { ChecklistsService } from '../../checklists/services/checklists.service';
import { IdeasService } from '../../ideas/services/ideas.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ActionDef } from '../domain/catalog';
import { RuleAction, TEMPLATE_VAR, Vars, renderTemplate } from '../domain/definition';
import { integrationExecutor } from '../domain/registry';
import { NetGuardError, guardedFetch } from '../../integrations-hub/core/net-guard';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { AutomationPolicyService, DEFAULT_POLICY } from './automation-policy.service';

/** Outgoing-webhook circuit breaker per host (process-local): 5 failures in a row → refuse for 15 minutes. */
const circuits = new Map<string, { failures: number; openUntil: number }>();
export function circuitOpen(host: string, now = Date.now()): boolean {
  const c = circuits.get(host);
  return Boolean(c && c.openUntil > now);
}
export function recordCircuit(host: string, ok: boolean, now = Date.now()): void {
  if (ok) return void circuits.delete(host);
  const c = circuits.get(host) || { failures: 0, openUntil: 0 };
  c.failures += 1;
  if (c.failures >= 5) c.openUntil = now + 15 * 60_000;
  circuits.set(host, c);
}
export const resetCircuits = () => circuits.clear();

/** Fills {{variables}} inside a JSON body as JSON values (strings are quoted and escaped). */
export function renderJsonBody(text: string, vars: Vars): string {
  return text.replace(TEMPLATE_VAR, (_m, key: string) => JSON.stringify(vars[key] ?? null));
}

/** Value at a dotted path of a JSON response (`data.items.0.id`), as text. */
export function pickPath(obj: unknown, path: string): string | null {
  let cur: unknown = obj;
  for (const part of path.split('.').filter(Boolean)) {
    if (cur === null || typeof cur !== 'object') return null;
    cur = (cur as Record<string, unknown>)[part];
  }
  if (cur === undefined || cur === null) return null;
  return typeof cur === 'object' ? JSON.stringify(cur).slice(0, 2000) : String(cur).slice(0, 2000);
}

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
type Created = { id?: string; taskKey?: string } | null | undefined;

export class PermanentActionError extends Error {
  constructor(
    message: string,
    readonly code = 'ACTION_FAILED',
  ) {
    super(message);
  }
}

/** Plain message without stack traces or internal details. */
export function actionErrorMessage(err: unknown): string {
  const e = err as { response?: { message?: unknown }; message?: unknown };
  const m = e?.response?.message ?? e?.message ?? 'The action failed.';
  return (Array.isArray(m) ? m.join('; ') : String(m)).slice(0, 500);
}

/** The action may or may not have happened (for example a webhook timeout): it is never repeated automatically. */
export class OutcomeUnknownError extends Error {}

/** HTTP 4xx from a domain service means the request itself is wrong: retrying will not help. */
export function isPermanent(err: unknown): boolean {
  if (err instanceof PermanentActionError) return true;
  const status =
    (err as { status?: number; getStatus?: () => number })?.getStatus?.() ??
    (err as { status?: number })?.status;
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
    @Optional() private readonly policy?: AutomationPolicyService,
    @Optional() private readonly secretBox?: SecretBoxService,
  ) {}

  /** Checks the owner still holds every permission the action needs, in this workspace. */
  async assertAllowed(
    def: ActionDef,
    ctx: Pick<ActionContext, 'ownerId' | 'workspaceId'>,
  ): Promise<void> {
    for (const p of def.requires) {
      const ok = await this.authz
        .can(ctx.ownerId, p, { workspaceId: ctx.workspaceId })
        .catch(() => false);
      if (!ok)
        throw new PermanentActionError(
          `The rule owner no longer has permission for "${def.label}".`,
          'OWNER_PERMISSION_MISSING',
        );
    }
  }

  async execute(def: ActionDef, action: RuleAction, ctx: ActionContext): Promise<ActionOutcome> {
    await this.assertAllowed(def, ctx);
    const c = action.config;
    const text = (k: string) => renderTemplate(String(c[k] ?? ''), ctx.vars).trim();
    const taskId = typeof ctx.vars['task.id'] === 'string' ? (ctx.vars['task.id'] as string) : null;
    const needTask = () => {
      if (!taskId)
        throw new PermanentActionError(
          'The task that started this rule no longer exists.',
          'TASK_MISSING',
        );
      return taskId;
    };
    const ids = (v: unknown) =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    const days = (n: unknown) => new Date(Date.now() + Number(n) * 86_400_000).toISOString();

    switch (def.key) {
      case 'task.create': {
        const title = text('title');
        if (!title)
          throw new PermanentActionError('The task title is empty after filling in the variables.');
        // Idempotent: a retry after an unknown outcome finds the task this operation already created
        const existing = await this.prisma.task.findFirst({
          where: { workspaceId: ctx.workspaceId, idempotencyKey: ctx.operationKey },
          select: { id: true, taskKey: true },
        });
        if (existing) return { output: { taskId: existing.id, taskKey: existing.taskKey } };
        const created = (await this.tasks.createTask(ctx.ownerId, String(c.taskListId), {
          title,
          description: text('description') || undefined,
          priority: typeof c.priority === 'string' ? c.priority : undefined,
          assigneeIds: ids(c.assigneeIds).length ? ids(c.assigneeIds) : undefined,
          dueDate: typeof c.dueInDays === 'number' ? days(c.dueInDays) : undefined,
          idempotencyKey: ctx.operationKey,
        } as never)) as Created;
        return { output: { taskId: created?.id, taskKey: created?.taskKey } };
      }
      case 'task.create_subtask': {
        const parent = needTask();
        const existing = await this.prisma.task.findFirst({
          where: { workspaceId: ctx.workspaceId, idempotencyKey: ctx.operationKey },
          select: { id: true },
        });
        if (existing) return { output: { taskId: existing.id } };
        const created = (await this.tasks.createSubtask(ctx.ownerId, parent, {
          title: text('title'),
          assigneeIds: ids(c.assigneeIds).length ? ids(c.assigneeIds) : undefined,
          idempotencyKey: ctx.operationKey,
        } as never)) as Created;
        return { output: { taskId: created?.id } };
      }
      case 'task.set_status':
        await this.tasks.updateTask(ctx.ownerId, needTask(), {
          statusId: String(c.statusId),
        } as never);
        return { output: { statusId: c.statusId } };
      case 'task.set_priority':
        await this.tasks.updateTask(ctx.ownerId, needTask(), {
          priority: String(c.priority),
        } as never);
        return { output: { priority: c.priority } };
      case 'task.set_due_date': {
        const due = days(c.daysFromNow);
        await this.tasks.updateTask(ctx.ownerId, needTask(), { dueDate: due } as never);
        return { output: { dueDate: due } };
      }
      case 'task.assign': {
        const id = needTask();
        const users = ids(c.userIds);
        if (!users.length) throw new PermanentActionError('Choose who to assign.');
        await this.tasks.assignUsers(ctx.ownerId, id, { userIds: users } as never);
        if (c.mode === 'REPLACE') {
          const current = await this.prisma.taskAssignment.findMany({
            where: { taskId: id },
            select: { userId: true },
          });
          for (const a of current)
            if (!users.includes(a.userId))
              await this.tasks.removeAssignee(ctx.ownerId, id, a.userId);
        }
        return { output: { userIds: users } };
      }
      case 'task.add_comment': {
        const id = needTask();
        const content = text('content');
        if (!content)
          throw new PermanentActionError('The comment is empty after filling in the variables.');
        const created = (await this.tasks.createTaskComment(ctx.ownerId, id, {
          content,
        } as never)) as Created;
        return { output: { commentId: created?.id } };
      }
      case 'task.add_checklist': {
        if (!this.checklists) throw new PermanentActionError('Checklists are not available.');
        const items = (Array.isArray(c.items) ? c.items : String(c.items ?? '').split('\n'))
          .map((x) => renderTemplate(String(x), ctx.vars).trim())
          .filter(Boolean)
          .slice(0, 50);
        const created = (await this.checklists.createChecklist(ctx.ownerId, needTask(), {
          title: text('title'),
          items: items.map((title) => ({ title })),
        } as never)) as Created;
        return { output: { checklistId: created?.id, items: items.length } };
      }
      case 'idea.create': {
        if (!this.ideas) throw new PermanentActionError('Ideas are not available.');
        const created = (await this.ideas.create(ctx.ownerId, ctx.workspaceId, {
          title: text('title'),
          description: text('description') || undefined,
        } as never)) as Created;
        return { output: { ideaId: created?.id } };
      }
      case 'notify.in_app':
      case 'notify.email':
      case 'notify.whatsapp':
        return this.notify(def, action, ctx, taskId);
      case 'webhook.send':
        return this.webhook(action, ctx);
      case 'flow.wait':
        return {
          output: { minutes: c.minutes },
          waitUntil: new Date(Date.now() + Number(c.minutes) * 60_000),
        };
      case 'flow.stop':
        return { output: {}, stop: true };
      default: {
        const ext = integrationExecutor(def.key);
        if (!ext)
          throw new PermanentActionError(`${def.label} cannot run here.`, 'ACTION_UNAVAILABLE');
        return ext.execute({
          workspaceId: ctx.workspaceId,
          ownerId: ctx.ownerId,
          config: c,
          vars: ctx.vars,
          operationKey: ctx.operationKey,
        });
      }
    }
  }

  /**
   * Recipients are resolved now, only among active members of this workspace. "Specific people" outside the
   * workspace are dropped; nobody is ever added as a fallback.
   */
  async recipients(
    kind: string,
    userIds: string[],
    ctx: Pick<ActionContext, 'workspaceId' | 'ownerId' | 'vars'>,
    teamId?: string | null,
  ): Promise<string[]> {
    const v = ctx.vars;
    const str = (k: string) => (typeof v[k] === 'string' && v[k] ? [v[k] as string] : []);
    let want: string[] = [];
    if (kind === 'TASK_ASSIGNEES')
      want = Array.isArray(v['task.assigneeIds']) ? (v['task.assigneeIds'] as string[]) : [];
    else if (kind === 'TASK_CREATOR') want = str('task.creatorId');
    else if (kind === 'DEPARTMENT_MANAGER') want = str('task.departmentManagerId');
    else if (kind === 'IDEA_AUTHOR') want = str('idea.authorId');
    else if (kind === 'APPROVAL_REQUESTER') want = str('approval.requesterId');
    else if (kind === 'RULE_OWNER') want = [ctx.ownerId];
    else if (kind === 'USERS') want = userIds;
    else if (kind === 'PROJECT_MANAGER') {
      const pid = typeof v['task.projectId'] === 'string' ? (v['task.projectId'] as string) : null;
      const proj = pid
        ? await this.prisma.project.findFirst({
            where: { id: pid, workspaceId: ctx.workspaceId },
            select: { ownerId: true },
          })
        : null;
      want = proj?.ownerId ? [proj.ownerId] : [];
    } else if (kind === 'APPROVERS') {
      const rid = typeof v['approval.id'] === 'string' ? (v['approval.id'] as string) : null;
      want = rid
        ? (
            await this.prisma.approvalStageApprover.findMany({
              where: {
                status: 'PENDING',
                stage: {
                  requestId: rid,
                  status: 'ACTIVE',
                  request: { workspaceId: ctx.workspaceId },
                },
              },
              select: { userId: true },
            })
          ).map((a) => a.userId)
        : [];
    } else if (kind === 'TEAM' && teamId) {
      want = (
        await this.prisma.teamMember.findMany({
          where: { teamId, team: { workspaceId: ctx.workspaceId } },
          select: { userId: true },
          take: 1000,
        })
      ).map((m) => m.userId);
    }
    if (!want.length) return [];
    const members = await this.prisma.workspaceMembership.findMany({
      where: { workspaceId: ctx.workspaceId, userId: { in: [...new Set(want)] }, status: 'ACTIVE' },
      select: { userId: true },
    });
    return members.map((m) => m.userId);
  }

  /** Recipients for a message action, after the bulk cap and the per-person hourly limit. */
  async plannedRecipients(
    config: Record<string, unknown>,
    ctx: Pick<ActionContext, 'workspaceId' | 'ownerId' | 'vars'>,
  ) {
    const policy = this.policy ? await this.policy.get() : DEFAULT_POLICY;
    const ids = (v: unknown) =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    const all = await this.recipients(
      String(config.recipient),
      ids(config.userIds),
      ctx,
      typeof config.teamId === 'string' ? config.teamId : null,
    );
    if (all.length > policy.maxRecipientsPerAction) {
      throw new PermanentActionError(
        `This would reach ${all.length} people; one action may reach at most ${policy.maxRecipientsPerAction}. Nothing was sent.`,
        'TOO_MANY_RECIPIENTS',
      );
    }
    const since = new Date(Date.now() - 3_600_000);
    const busy = all.length
      ? await this.prisma.notificationDelivery.groupBy({
          by: ['userId'],
          where: {
            workspaceId: ctx.workspaceId,
            eventKey: 'automation.message',
            userId: { in: all },
            createdAt: { gt: since },
          },
          _count: true,
        })
      : [];
    const over = new Set(
      busy.filter((b) => b._count >= policy.maxMessagesPerRecipientPerHour).map((b) => b.userId),
    );
    return { send: all.filter((u) => !over.has(u)), rateLimited: all.filter((u) => over.has(u)) };
  }

  /** The workspace's own channel must be ready: automations never use the platform's paid senders (DEC-215). */
  async assertOwnChannel(
    workspaceId: string,
    channel: 'EMAIL' | 'WHATSAPP',
    connectionId?: string | null,
  ) {
    const key = channel === 'EMAIL' ? 'SMTP' : 'WHATSAPP_CLOUD';
    const active = await this.prisma.integrationConnection.findFirst({
      where: {
        workspaceId,
        providerKey: key,
        scope: 'WORKSPACE',
        status: { in: ['CONNECTED', 'ERROR'] },
        isEnabled: true,
      },
      select: { id: true, name: true, status: true, consecutiveFailures: true },
    });
    const label = channel === 'EMAIL' ? 'email' : 'WhatsApp';
    if (!active)
      throw new PermanentActionError(
        `The workspace has no working ${label} connection. Connect one in Integrations.`,
        'CHANNEL_NOT_CONNECTED',
      );
    if (connectionId && active.id !== connectionId) {
      throw new PermanentActionError(
        `The chosen ${label} sender is no longer the workspace's active one. Choose the sender again; it is never switched for you.`,
        'SENDER_CHANGED',
      );
    }
    if (active.status === 'ERROR' || active.consecutiveFailures >= 5) {
      throw new PermanentActionError(
        `The workspace's ${label} connection is failing (${active.consecutiveFailures} errors in a row). Fix it in Integrations.`,
        'CHANNEL_UNHEALTHY',
      );
    }
    return active;
  }

  /** Resolves an approved template and the values for each {{n}}. Throws with the exact reason when it cannot. */
  async whatsappMessage(connectionId: string, config: Record<string, unknown>, vars: Vars) {
    const t = (config.template || {}) as { name?: string; language?: string };
    const tpl = await this.prisma.integrationWhatsAppTemplate.findFirst({
      where: { connectionId, name: String(t.name || ''), language: String(t.language || '') },
    });
    if (!tpl)
      throw new PermanentActionError(
        `Template "${t.name}" (${t.language}) is no longer synced for this sender.`,
        'TEMPLATE_MISSING',
      );
    if (tpl.status !== 'APPROVED')
      throw new PermanentActionError(
        `Template "${tpl.name}" is ${tpl.status.toLowerCase()} in Meta; only approved templates can be sent.`,
        'TEMPLATE_NOT_APPROVED',
      );
    if (String(tpl.category || '').toUpperCase() === 'AUTHENTICATION')
      throw new PermanentActionError(
        'Authentication templates are reserved for one-time codes.',
        'TEMPLATE_CATEGORY',
      );
    const mapping = Array.isArray(config.params)
      ? (config.params as Array<{ source?: string; value?: string; fallback?: string }>)
      : [];
    if (mapping.length !== tpl.bodyParamCount) {
      throw new PermanentActionError(
        `Template "${tpl.name}" needs ${tpl.bodyParamCount} values; the rule gives ${mapping.length}.`,
        'TEMPLATE_PARAM_COUNT',
      );
    }
    const bodyParams = mapping.map((m, i) => {
      const raw = m.source === 'var' ? vars[String(m.value)] : m.value;
      const text =
        (Array.isArray(raw)
          ? raw.join(', ')
          : raw === undefined || raw === null
            ? ''
            : String(raw)
        ).trim() || String(m.fallback || '').trim();
      if (!text)
        throw new PermanentActionError(
          `Template value ${i + 1} is empty for this record and has no fallback.`,
          'TEMPLATE_VALUE_EMPTY',
        );
      return text.slice(0, 1024);
    });
    return { name: tpl.name, language: tpl.language, bodyParams, components: tpl.componentsJson };
  }

  private async notify(
    def: ActionDef,
    action: RuleAction,
    ctx: ActionContext,
    taskId: string | null,
  ): Promise<ActionOutcome> {
    if (!this.notifications) throw new PermanentActionError('Notifications are not available.');
    const c = action.config;
    const text = (k: string) => renderTemplate(String(c[k] ?? ''), ctx.vars).trim();
    let channels: string[] = ['IN_APP'];
    let wa: Awaited<ReturnType<AutomationActionsService['whatsappMessage']>> | null = null;
    if (def.key === 'notify.in_app' && Array.isArray(c.channels) && c.channels.includes('PUSH'))
      channels = ['IN_APP', 'PUSH'];
    if (def.key === 'notify.email') {
      await this.assertOwnChannel(ctx.workspaceId, 'EMAIL');
      channels = ['EMAIL'];
    }
    if (def.key === 'notify.whatsapp') {
      const conn = await this.assertOwnChannel(
        ctx.workspaceId,
        'WHATSAPP',
        String(c.connectionId || ''),
      );
      wa = await this.whatsappMessage(conn.id, c, ctx.vars);
      channels = ['WHATSAPP'];
    }
    const { send, rateLimited } = await this.plannedRecipients(c, ctx);
    if (!send.length)
      return {
        output: {
          recipients: 0,
          rateLimited: rateLimited.length,
          note: rateLimited.length
            ? 'Everyone matched has reached the hourly limit; nothing was sent.'
            : 'Nobody matched; nothing was sent.',
        },
      };
    const fallbackUrl = (ctx.vars['task.url'] ||
      ctx.vars['idea.url'] ||
      ctx.vars['approval.url'] ||
      '/automations') as string;
    const link = text('link') || fallbackUrl;
    const title =
      def.key === 'notify.email'
        ? text('subject')
        : def.key === 'notify.whatsapp'
          ? `WhatsApp: ${wa?.name}`
          : text('title');
    const message =
      def.key === 'notify.whatsapp' ? (wa?.bodyParams || []).join(' · ') : text('message');
    const priority =
      typeof c.priority === 'string' && ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(c.priority)
        ? c.priority
        : undefined;
    const res = await this.notifications.dispatch({
      eventKey: 'automation.message',
      workspaceId: ctx.workspaceId,
      actorId: ctx.ownerId,
      correlationId: `automation:${ctx.runId}`,
      resourceType: taskId ? 'TASK' : 'AUTOMATION_RUN',
      resourceId: taskId ?? ctx.runId,
      // The engine's occurrence key makes a repeated attempt a no-op (one logical message per step)
      occurrenceKey: ctx.operationKey,
      suppressSelf: false,
      ...(priority ? { priority: priority as never } : {}),
      variables: {
        title: title.slice(0, 200),
        message: message.slice(0, 2000),
        action_url: link.slice(0, 500),
      },
      metadata: {
        overrideChannels: channels,
        overrideRecipientTypes: [],
        overrideSpecificUserIds: send,
        automationRuleId: ctx.ruleId,
        automationRunId: ctx.runId,
        // Email and WhatsApp go through the workspace's own connection only; nothing is charged to the platform wallet
        ...(channels.includes('EMAIL') || channels.includes('WHATSAPP')
          ? { platformChargeAllowed: false, overrideFallbackChannel: null }
          : {}),
        ...(wa
          ? {
              whatsappTemplate: { name: wa.name, language: wa.language, bodyParams: wa.bodyParams },
            }
          : {}),
      },
    });
    return {
      output: {
        recipients: send.length,
        rateLimited: rateLimited.length,
        channels,
        deliveryIds: res.deliveryIds.slice(0, 200),
        dispatched: res.dispatched,
        suppressed: res.suppressed,
      },
    };
  }

  private async webhook(action: RuleAction, ctx: ActionContext): Promise<ActionOutcome> {
    const c = action.config;
    const url = renderTemplate(String(c.url || ''), ctx.vars).trim();
    let host = '';
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:') throw new Error('x');
      host = u.host;
    } catch {
      throw new PermanentActionError(
        'The webhook address must be a full https:// URL.',
        'WEBHOOK_URL',
      );
    }
    if (circuitOpen(host))
      throw new Error(`Calls to ${host} are paused for 15 minutes after repeated failures.`);
    const method = ['POST', 'PUT', 'PATCH', 'GET'].includes(String(c.method))
      ? String(c.method)
      : 'POST';
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'user-agent': 'IntellixBot-Automations/1',
      'idempotency-key': ctx.operationKey,
      'x-intellix-rule': ctx.ruleId,
    };
    if (c.headers && typeof c.headers === 'object') {
      for (const [k, v] of Object.entries(c.headers as Record<string, unknown>)) {
        if (
          /^[A-Za-z0-9-]{1,64}$/.test(k) &&
          !['authorization', 'cookie', 'host', 'content-length'].includes(k.toLowerCase())
        )
          headers[k.toLowerCase()] = renderTemplate(String(v ?? ''), ctx.vars).slice(0, 500);
      }
    }
    if (typeof c.credentialId === 'string' && c.credentialId) {
      const cred = await this.prisma.automationCredential.findFirst({
        where: { id: c.credentialId, workspaceId: ctx.workspaceId },
      });
      if (!cred || !this.secretBox)
        throw new PermanentActionError(
          'The chosen credential no longer exists in this workspace.',
          'CREDENTIAL_MISSING',
        );
      const secret = this.secretBox.open(cred.valueSealed, `automation-credential:${cred.id}`);
      if (cred.kind === 'BEARER') headers.authorization = `Bearer ${secret}`;
      else if (cred.kind === 'BASIC')
        headers.authorization = `Basic ${Buffer.from(secret).toString('base64')}`;
      else if (cred.headerName) headers[cred.headerName.toLowerCase()] = secret;
      await this.prisma.automationCredential
        .update({ where: { id: cred.id }, data: { lastUsedAt: new Date() } })
        .catch(() => undefined);
    }
    let body: string | undefined;
    if (method !== 'GET' && typeof c.body === 'string' && c.body.trim()) {
      body = renderJsonBody(c.body, ctx.vars);
      try {
        JSON.parse(body);
      } catch {
        throw new PermanentActionError(
          'The webhook body is not valid JSON after filling in the values.',
          'WEBHOOK_BODY',
        );
      }
    }
    let res;
    try {
      res = await guardedFetch(url, {
        method,
        headers,
        body,
        timeoutMs: 10_000,
        maxBytes: 256 * 1024,
      });
    } catch (err) {
      recordCircuit(host, false);
      const code = err instanceof NetGuardError ? err.code : 'NETWORK_ERROR';
      if (
        [
          'BLOCKED_HOST',
          'CREDENTIALS_IN_URL',
          'HTTPS_REQUIRED',
          'INVALID_URL',
          'REDIRECT_REFUSED',
        ].includes(code)
      ) {
        throw new PermanentActionError(
          `The address was refused: ${(err as Error).message}`,
          'WEBHOOK_BLOCKED',
        );
      }
      // The request may have reached the other side: never repeat it without a person checking
      if (code === 'TIMEOUT' || code === 'NETWORK_ERROR' || code === 'RESPONSE_TOO_LARGE') {
        throw new OutcomeUnknownError(
          `The webhook call did not finish (${code.toLowerCase().replace('_', ' ')}); it may or may not have been received.`,
        );
      }
      throw new Error(`The webhook could not be reached: ${(err as Error).message}`);
    }
    const textBody = await res.text().catch(() => '');
    if (res.status >= 500 || res.status === 429) {
      recordCircuit(host, false);
      throw new Error(`The webhook answered ${res.status}.`);
    }
    recordCircuit(host, true);
    if (res.status >= 400)
      throw new PermanentActionError(
        `The webhook refused the call (HTTP ${res.status}).`,
        'WEBHOOK_REJECTED',
      );
    let value: string | null = null;
    if (typeof c.responsePath === 'string' && c.responsePath.trim()) {
      try {
        value = pickPath(JSON.parse(textBody), c.responsePath.trim());
      } catch {
        value = null;
      }
    }
    return { output: { status: res.status, value } };
  }

  /** Notifying people other than the owner needs the messaging permission. */
  async assertMessaging(ownerId: string, workspaceId: string, recipientKind: string) {
    if (recipientKind === 'RULE_OWNER') return;
    const ok = await this.authz
      .can(ownerId, PermissionKey.AUTOMATION_MESSAGING, { workspaceId })
      .catch(() => false);
    if (!ok)
      throw new PermanentActionError(
        'The rule owner may not send automation notifications to other people.',
        'MESSAGING_NOT_ALLOWED',
      );
  }
}
