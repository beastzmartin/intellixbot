import { Injectable, OnModuleInit, Optional, Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  AutomationCapabilityRegistry,
  CapabilityDescriptor,
} from '../../automations/foundation/capability-registry';
import { JsonObject } from '../../automations/foundation/workflow-definition';
import {
  AutomationExecutorRegistry,
  StepContext,
  StepFailure,
  StepResult,
} from '../../automations/runtime/runtime.types';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { assertTaskReadable } from '../../tasks/services/task-read-policy.helper';
import { AiException } from '../core/ai-errors';
import { JsonSchema } from '../core/json-schema';
import { AiResultMeta } from '../services/ai-engine.service';
import { AiSettingsService } from '../services/ai-settings.service';
import { AiTextService } from '../services/ai-text.service';

/**
 * Automation Studio Part 6: AI steps through the Intellix AI Engine. Every call runs as the rule's acting person
 * (their `ai.use`, plan and workspace AI switch), is budgeted, charged and recorded by the AI credit ledger
 * (`SERVICE_METERED`: the AI module owns AI billing), and returns validated structured output only. Steps never
 * change data themselves: a later step (assign, update, comment...) applies a suggestion with its normal checks.
 */
export const AI_METER = {
  mode: 'SERVICE_METERED',
  meterKey: 'ai_credits',
  owner: 'AiLedgerService',
} as const;
const STUDIO = { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' } as const;
const REQUIRES = {
  permissions: [PermissionKey.AUTOMATION_MANAGE, PermissionKey.AI_USE],
  module: 'automation',
  integration: 'ai_engine',
} as const;
const TASK_REQUIRES = {
  ...REQUIRES,
  permissions: [PermissionKey.AUTOMATION_MANAGE, PermissionKey.AI_USE, PermissionKey.TASK_READ],
} as const;
const PRIORITIES = ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELD_NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const MAX_CANDIDATES = 25;

const textInput = {
  name: 'text',
  type: 'text',
  label: 'Text',
  required: true,
  allowVariables: true,
  maxLength: 8000,
} as const;
const RECEIPT = [{ name: 'aiRequestId', type: 'uuid', label: 'AI request' }] as const;

export const AI_ACTION_KEYS = {
  classify: 'ai.action.classify',
  summarize: 'ai.action.summarize',
  extract: 'ai.action.extract',
  enhance: 'ai.action.enhance_task',
  suggestAssignee: 'ai.action.suggest_assignee',
} as const;

export const AI_ACTION_CAPABILITIES: readonly CapabilityDescriptor[] = [
  {
    kind: 'ACTION',
    key: AI_ACTION_KEYS.classify,
    version: 1,
    title: 'Classify with AI',
    description: 'Puts the text into one of your categories. The answer is always one of them.',
    ownerModule: 'ai',
    inputs: [
      textInput,
      { name: 'categories', type: 'string[]', label: 'Categories', required: true },
    ],
    outputs: [{ name: 'category', type: 'string', label: 'Category' }, ...RECEIPT],
    requires: REQUIRES,
    billing: AI_METER,
    implementation: STUDIO,
    validateConfig: (c) => {
      const cats = Array.isArray(c.categories) ? c.categories.map(String).filter(Boolean) : [];
      if (cats.length < 2 || cats.length > 20)
        return [
          { path: 'categories', code: 'CATEGORIES_INVALID', message: 'Give 2 to 20 categories.' },
        ];
      if (new Set(cats).size !== cats.length)
        return [
          { path: 'categories', code: 'CATEGORIES_DUPLICATE', message: 'Categories must differ.' },
        ];
      return [];
    },
  },
  {
    kind: 'ACTION',
    key: AI_ACTION_KEYS.summarize,
    version: 1,
    title: 'Summarize with AI',
    description: 'A short summary and key points for later steps (for example a message).',
    ownerModule: 'ai',
    inputs: [textInput],
    outputs: [
      { name: 'summary', type: 'text', label: 'Summary' },
      { name: 'keyPoints', type: 'string[]', label: 'Key points' },
      ...RECEIPT,
    ],
    requires: REQUIRES,
    billing: AI_METER,
    implementation: STUDIO,
  },
  {
    kind: 'ACTION',
    key: AI_ACTION_KEYS.extract,
    version: 1,
    title: 'Extract fields with AI',
    description:
      'Pulls named values out of the text; missing values stay empty instead of being guessed.',
    ownerModule: 'ai',
    inputs: [textInput, { name: 'fields', type: 'string[]', label: 'Field names', required: true }],
    outputs: [...RECEIPT],
    dynamicOutputPrefixes: ['fields.'],
    requires: REQUIRES,
    billing: AI_METER,
    implementation: STUDIO,
    validateConfig: (c) => {
      const f = Array.isArray(c.fields) ? c.fields.map(String) : [];
      if (!f.length || f.length > 20)
        return [{ path: 'fields', code: 'FIELDS_INVALID', message: 'Name 1 to 20 fields.' }];
      if (f.some((x) => !FIELD_NAME.test(x)))
        return [
          {
            path: 'fields',
            code: 'FIELDS_INVALID',
            message: 'Field names use letters, digits and _.',
          },
        ];
      return [];
    },
  },
  {
    kind: 'ACTION',
    key: AI_ACTION_KEYS.enhance,
    version: 1,
    title: 'Improve the task with AI',
    description:
      'Suggests a clearer title, description and priority. Apply them with an update step.',
    ownerModule: 'ai',
    inputs: [],
    outputs: [
      { name: 'title', type: 'string', label: 'Suggested title' },
      { name: 'description', type: 'text', label: 'Suggested description' },
      { name: 'priority', type: 'enum', label: 'Suggested priority', enum: PRIORITIES },
      ...RECEIPT,
    ],
    requires: TASK_REQUIRES,
    billing: AI_METER,
    implementation: STUDIO,
  },
  {
    kind: 'ACTION',
    key: AI_ACTION_KEYS.suggestAssignee,
    version: 1,
    title: 'Suggest an assignee with AI',
    description:
      'Picks one person from the eligible members of a department for the task. Use it in an "Assign to member" step, which re-checks eligibility.',
    ownerModule: 'ai',
    inputs: [
      {
        name: 'departmentId',
        type: 'uuid',
        label: 'Department',
        required: true,
        entity: 'department',
      },
    ],
    outputs: [
      { name: 'userId', type: 'uuid', label: 'Suggested member' },
      { name: 'reason', type: 'text', label: 'Why' },
      ...RECEIPT,
    ],
    requires: {
      ...TASK_REQUIRES,
      permissions: [...TASK_REQUIRES.permissions, PermissionKey.TASK_ASSIGN],
    },
    billing: AI_METER,
    implementation: STUDIO,
  },
];

const str = (v: unknown, max: number) =>
  (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);

@Injectable()
export class AiAutomationActionsRegistrar implements OnModuleInit {
  constructor(
    private readonly text: AiTextService,
    private readonly settings: AiSettingsService,
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly moduleRef: ModuleRef,
    @Optional() private readonly registry?: AutomationCapabilityRegistry,
    @Optional() private readonly executors?: AutomationExecutorRegistry,
  ) {}

  private lazy<T>(token: Type<T>): T | null {
    try {
      return this.moduleRef.get(token, { strict: false });
    } catch {
      return null;
    }
  }

  onModuleInit() {
    if (!this.registry || !this.executors) return;
    this.registry.registerMany(AI_ACTION_CAPABILITIES);
    this.registry.registerIntegrationResolver('ai_engine', async (ws) => {
      // Platform and workspace AI switches; plan, ai.use, budgets and limits are checked per call by the engine
      const [platform, workspace] = await Promise.all([
        this.settings.platformConfig(),
        this.settings.workspaceConfig(ws),
      ]);
      return platform.enabled && workspace.enabled;
    });
    // AI calls are not idempotent at the provider and are charged: an interrupted call is held, never re-run
    const reg = (key: string, fn: (c: StepContext) => Promise<StepResult>) =>
      this.executors!.register(key, 1, {
        idempotentRetry: false,
        execute: (c) => this.guard(fn, c),
      });
    reg(AI_ACTION_KEYS.classify, (c) => this.classify(c));
    reg(AI_ACTION_KEYS.summarize, (c) => this.summarize(c));
    reg(AI_ACTION_KEYS.extract, (c) => this.extract(c));
    reg(AI_ACTION_KEYS.enhance, (c) => this.enhance(c));
    reg(AI_ACTION_KEYS.suggestAssignee, (c) => this.suggestAssignee(c));
  }

  /** Engine refusals are definite failures (nothing was charged unless the ledger says so). */
  private async guard(
    fn: (c: StepContext) => Promise<StepResult>,
    c: StepContext,
  ): Promise<StepResult> {
    try {
      return await fn(c);
    } catch (err) {
      if (err instanceof AiException) {
        // Only refusals before anything was sent are retried; timeouts may already have cost credits
        const retryable = ['AI_RATE_LIMITED', 'AI_PROVIDER_RATE_LIMITED'].includes(err.code);
        throw new StepFailure(err.code, err.message, retryable);
      }
      throw err;
    }
  }

  private actor(c: StepContext) {
    return { userId: c.principalId, workspaceId: c.workspaceId };
  }

  private receipt(meta: AiResultMeta, output: JsonObject): StepResult {
    return {
      output: { ...output, aiRequestId: meta.requestId },
      providerOperationId: meta.requestId,
    };
  }

  /** The acting person must be able to read the task; private task text never reaches the model otherwise. */
  private async readableTask(c: StepContext) {
    if (c.resource?.type !== 'task')
      throw new StepFailure('ACTION_NEEDS_TASK', 'This step needs a task.', false);
    const task = await this.prisma.task.findFirst({
      where: { id: c.resource.id, workspaceId: c.workspaceId, deletedAt: null },
    });
    if (!task) throw new StepFailure('TASK_NOT_FOUND', 'The task is gone.', false);
    try {
      await assertTaskReadable(
        {
          prisma: this.prisma,
          authz: this.authz,
          projectAccess: this.lazy(ProjectAccessService) ?? undefined,
        },
        c.principalId,
        task,
      );
    } catch {
      throw new StepFailure('TASK_NOT_READABLE', 'The acting person cannot read this task.', false);
    }
    return task;
  }

  private async classify(c: StepContext): Promise<StepResult> {
    const categories = (Array.isArray(c.input.categories) ? c.input.categories : [])
      .map((x) => str(x, 80))
      .filter(Boolean);
    const schema: JsonSchema = {
      type: 'object',
      properties: { category: { type: 'string', enum: categories } },
      required: ['category'],
      additionalProperties: false,
    } as JsonSchema;
    const r = await this.text.extract<{ category: string }>(
      this.actor(c),
      {
        text: str(c.input.text, 8000),
        schema,
        schemaName: 'classification',
        instructions: `Choose the single best category for the text. Categories: ${categories.join(' | ')}.`,
      },
      { feature: 'automation.classify' },
    );
    if (!categories.includes(r.data.category))
      throw new StepFailure(
        'AI_OUTPUT_INVALID',
        'The AI answer was not one of the categories.',
        false,
      );
    return this.receipt(r.meta, { category: r.data.category });
  }

  private async summarize(c: StepContext): Promise<StepResult> {
    const r = await this.text.summarize(
      this.actor(c),
      { text: str(c.input.text, 8000), length: 'short' },
      { feature: 'automation.summarize' },
    );
    return this.receipt(r.meta, {
      summary: r.summary.slice(0, 4000),
      keyPoints: r.keyPoints.slice(0, 10).map((k) => k.slice(0, 300)),
    });
  }

  private async extract(c: StepContext): Promise<StepResult> {
    const fields = (Array.isArray(c.input.fields) ? c.input.fields : [])
      .map(String)
      .filter((f) => FIELD_NAME.test(f))
      .slice(0, 20);
    const schema: JsonSchema = {
      type: 'object',
      properties: Object.fromEntries(fields.map((f) => [f, { type: ['string', 'null'] }])),
      required: fields,
      additionalProperties: false,
    } as JsonSchema;
    const r = await this.text.extract<Record<string, string | null>>(
      this.actor(c),
      {
        text: str(c.input.text, 8000),
        schema,
        schemaName: 'fields',
        instructions: 'Extract each named field. Use null when the text does not state it.',
      },
      { feature: 'automation.extract' },
    );
    const out: JsonObject = {};
    for (const f of fields) {
      const v = r.data[f];
      out[`fields.${f}`] = typeof v === 'string' ? v.slice(0, 1000) : null;
    }
    return this.receipt(r.meta, out);
  }

  private async enhance(c: StepContext): Promise<StepResult> {
    const task = await this.readableTask(c);
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        priority: { type: 'string', enum: [...PRIORITIES] },
      },
      required: ['title', 'description', 'priority'],
      additionalProperties: false,
    } as JsonSchema;
    const r = await this.text.extract<{ title: string; description: string; priority: string }>(
      this.actor(c),
      {
        text: `Title: ${task.title}\nPriority: ${task.priority}\nDescription:\n${str(task.description, 6000)}`,
        schema,
        schemaName: 'task_enhancement',
        instructions:
          'Suggest a clear, specific title, a well-structured description that keeps every fact, and a fitting priority.',
      },
      { feature: 'automation.enhance_task' },
    );
    if (
      !PRIORITIES.includes(r.data.priority as (typeof PRIORITIES)[number]) ||
      !r.data.title.trim()
    ) {
      throw new StepFailure('AI_OUTPUT_INVALID', 'The AI suggestion was incomplete.', false);
    }
    return this.receipt(r.meta, {
      title: r.data.title.trim().slice(0, 500),
      description: r.data.description.slice(0, 8000),
      priority: r.data.priority,
    });
  }

  /** Eligible = active internal members of the department, inside the project's assignee policy. */
  async eligibleCandidates(
    workspaceId: string,
    departmentId: string,
    projectId: string | null,
  ): Promise<Array<{ userId: string; name: string; openTasks: number }>> {
    const dept = await this.prisma.department.findFirst({
      where: { id: departmentId, workspaceId, deletedAt: null },
      select: { id: true },
    });
    if (!dept)
      throw new StepFailure(
        'REFERENCE_NOT_IN_WORKSPACE',
        'The department is not in this workspace.',
        false,
      );
    const members = await this.prisma.departmentMember.findMany({
      where: { departmentId },
      select: { userId: true },
    });
    const now = new Date();
    const memberships = await this.prisma.workspaceMembership.findMany({
      where: { workspaceId, userId: { in: members.map((m) => m.userId) }, status: 'ACTIVE' },
      select: {
        userId: true,
        expiresAt: true,
        user: { select: { displayName: true, status: true, deletedAt: true, accountType: true } },
      },
    });
    let ids = memberships
      .filter(
        (m) =>
          (!m.expiresAt || m.expiresAt > now) &&
          !m.user?.deletedAt &&
          (!m.user?.status || m.user.status === 'ACTIVE') &&
          !['CLIENT_EXTERNAL', 'EXTERNAL_CLIENT'].includes(String(m.user?.accountType)),
      )
      .map((m) => m.userId);
    const pa = this.lazy(ProjectAccessService);
    if (projectId && pa) {
      const info = await pa.getEligibleAssignees(projectId);
      if (info.policy !== 'ANY_WORKSPACE_MEMBER') {
        const allowed = new Set((info.members || []).map((m: { userId: string }) => m.userId));
        ids = ids.filter((id) => allowed.has(id));
      }
    }
    ids = ids.sort().slice(0, MAX_CANDIDATES);
    const load = await this.prisma.taskAssignment.groupBy({
      by: ['userId'],
      where: {
        workspaceId,
        userId: { in: ids },
        task: {
          workspaceId,
          deletedAt: null,
          isArchived: false,
          status: { category: { notIn: ['DONE', 'CANCELLED'] } },
        },
      },
      _count: { id: true },
    });
    const counts = new Map(load.map((g) => [g.userId, g._count.id]));
    const names = new Map(memberships.map((m) => [m.userId, m.user?.displayName || 'Member']));
    return ids.map((userId) => ({
      userId,
      name: names.get(userId) || 'Member',
      openTasks: counts.get(userId) ?? 0,
    }));
  }

  private async suggestAssignee(c: StepContext): Promise<StepResult> {
    const task = await this.readableTask(c);
    const deptId = str(c.input.departmentId, 64);
    if (!UUID.test(deptId))
      throw new StepFailure('REFERENCE_INVALID', 'Choose a department.', false);
    const candidates = await this.eligibleCandidates(c.workspaceId, deptId, task.projectId ?? null);
    if (!candidates.length)
      throw new StepFailure(
        'AUTOMATION_NO_ELIGIBLE_ASSIGNEE',
        'No eligible member in this department.',
        false,
      );
    // The model sees aliases, never ids; the answer must be one of them
    const alias = candidates.map((x, i) => ({ ...x, ref: `c${i + 1}` }));
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        candidate: { type: 'string', enum: alias.map((a) => a.ref) },
        reason: { type: 'string' },
      },
      required: ['candidate', 'reason'],
      additionalProperties: false,
    } as JsonSchema;
    const r = await this.text.extract<{ candidate: string; reason: string }>(
      this.actor(c),
      {
        text: `Task: ${task.title}\nPriority: ${task.priority}\n${str(task.description, 3000)}\n\nCandidates:\n${alias.map((a) => `${a.ref}: ${a.name} (${a.openTasks} open tasks)`).join('\n')}`,
        schema,
        schemaName: 'assignee_suggestion',
        instructions:
          'Choose the one candidate best suited to the task, preferring lighter workload when skills are unclear. Give a one-sentence reason.',
      },
      { feature: 'automation.suggest_assignee' },
    );
    const pick = alias.find((a) => a.ref === r.data.candidate);
    if (!pick)
      throw new StepFailure(
        'AI_OUTPUT_INVALID',
        'The AI did not choose an eligible member.',
        false,
      );
    return this.receipt(r.meta, { userId: pick.userId, reason: str(r.data.reason, 500) });
  }
}
