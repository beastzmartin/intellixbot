import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../../audit/audit.service';
import { AiEngineService, AiResultMeta } from '../../ai/services/ai-engine.service';
import { AiPromptsService } from '../../ai/services/ai-prompts.service';
import { AiSettingsService } from '../../ai/services/ai-settings.service';
import { AiTextService } from '../../ai/services/ai-text.service';
import { AiException } from '../../ai/core/ai-errors';
import { detectLanguage, languageInstruction } from '../../ai/core/language';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { TaskSettingsService } from '../../task-settings/services/task-settings.service';
import { CreateUnifiedTaskDto } from '../dto/task.dto';
import { TaskUnifiedService } from '../services/task-unified.service';
import {
  ASSIST_LIST_SCHEMA,
  ASSIST_LIST_TEMPLATE,
  CatalogField,
  DRAFT_TEMPLATE,
  ambiguousDateWarnings,
  cleanProof,
  proofToTaskFields,
  formatInstruction,
  type DraftFormat,
  DraftCatalog,
  DraftSection,
  DraftWarning,
  MAX_TASKS,
  ModelOutput,
  PRIORITIES,
  RECURRENCE_TYPES,
  ResolvedDraft,
  TASK_TYPES,
  WEEKDAYS,
  checkFieldValue,
  completenessWarnings,
  composeDescription,
  creationOrder,
  draftSchema,
  fillableField,
  mergeSections,
  pruneDependencies,
  recurrenceDto,
  renderCatalog,
  resolveModelOutput,
  TASK_AI_FEATURES,
} from './ai-task-drafting';

export type AssistAction =
  'improve' | 'expand' | 'shorten' | 'fix_grammar' | 'translate' | 'checklist' | 'subtasks';

interface Actor {
  userId: string;
  workspaceId: string;
}

/** The parts of the Add Task create context this service reads. */
interface RawMember {
  userId?: string;
  status?: string;
  displayName?: string;
  email?: string;
  designation?: string;
  activeTaskCount?: number;
  department?: { name?: string } | null;
  employee?: { designation?: string } | null;
  user?: {
    displayName?: string;
    email?: string;
    departmentMemberships?: Array<{ department?: { name?: string } }>;
  } | null;
}
interface RawNamed {
  id?: string;
  name?: string;
}
interface RawField extends RawNamed {
  fieldType?: string;
  isRequired?: boolean;
  isArchived?: boolean;
  status?: string;
  config?: unknown;
  options?: Array<{ key: string; label: string; isActive?: boolean }>;
}

interface RawContext {
  workspace?: { timezone?: string };
  workspaceTimezone?: string;
  effectiveSettings?: { defaultDueTime?: string };
  allWorkspaceMembers?: RawMember[];
  eligibleMembers?: RawMember[];
  projects?: RawNamed[];
  allWorkspaceDepartments?: RawNamed[];
  labels?: RawNamed[];
  customFields?: RawField[];
  capabilities?: { canCreateTask?: boolean; canAssignTasks?: boolean; canCreateLabels?: boolean };
}

const MAX_CATALOG_MEMBERS = 150;
const MAX_CATALOG_ITEMS = 100;

function todayIn(timezone: string): { today: string; weekday: string } {
  const now = new Date();
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'long' }).format(
    now,
  );
  return { today, weekday };
}

const memberName = (m: RawMember): string =>
  String(m.user?.displayName || m.displayName || m.user?.email || m.email || 'Member').trim();

/**
 * AI Task Creator. Builds a catalogue of the workspace entities the actor may use (through the same create
 * context the Add Task modal uses), asks the AI Engine for structured drafts restricted to that catalogue,
 * resolves and validates them, and creates confirmed drafts through the unified task creation path so
 * approvals, notifications, reminders, workload checks and audit logs behave exactly as for manual tasks.
 */
@Injectable()
export class AiTaskCreatorService {
  private readonly logger = new Logger(AiTaskCreatorService.name);

  constructor(
    private readonly unified: TaskUnifiedService,
    private readonly ai: AiEngineService,
    private readonly text: AiTextService,
    private readonly aiSettings: AiSettingsService,
    private readonly authz: AuthorizationService,
    private readonly taskSettings: TaskSettingsService,
    private readonly audit: AuditService,
    prompts: AiPromptsService,
  ) {
    for (const t of [DRAFT_TEMPLATE, ASSIST_LIST_TEMPLATE])
      if (!prompts.has(t.key)) prompts.register(t);
  }

  // ---- catalogue ------------------------------------------------------------------------------------------

  private async raw(actor: Actor, projectId?: string | null): Promise<RawContext> {
    return (await this.unified.getCreateContext(
      actor.userId,
      actor.workspaceId,
      projectId ? { projectId } : undefined,
    )) as RawContext;
  }

  /** Workspace entities the actor may use, with short keys for the model. Relevant members are listed first. */
  private async catalog(
    actor: Actor,
    instruction = '',
  ): Promise<{ catalog: DraftCatalog; raw: RawContext }> {
    const raw = await this.raw(actor);
    if (!raw.capabilities?.canCreateTask) {
      throw new AiException(
        'AI_DISABLED',
        'You do not have permission to create tasks in this workspace.',
      );
    }
    const timezone = raw.workspaceTimezone || raw.workspace?.timezone || 'UTC';
    const { today, weekday } = todayIn(timezone);
    const words = new Set(
      instruction
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length >= 3),
    );
    const relevance = (name: string) =>
      name
        .toLowerCase()
        .split(/\s+/)
        .filter((t) => words.has(t)).length;
    const membersRaw = (raw.allWorkspaceMembers || []).filter(
      (m) => m.userId && (m.status || 'ACTIVE') === 'ACTIVE',
    );
    const ranked = [...membersRaw].sort(
      (a, b) =>
        Number(b.userId === actor.userId) - Number(a.userId === actor.userId) ||
        relevance(memberName(b)) - relevance(memberName(a)) ||
        memberName(a).localeCompare(memberName(b)),
    );
    const members = ranked.slice(0, MAX_CATALOG_MEMBERS).map((m, i) => {
      const dept =
        m.department?.name || m.user?.departmentMemberships?.[0]?.department?.name || null;
      const title = m.designation || m.employee?.designation || null;
      return {
        key: `M${i + 1}`,
        id: String(m.userId),
        name: memberName(m),
        detail: [title, dept].filter(Boolean).join(', ') || null,
        openTasks: typeof m.activeTaskCount === 'number' ? m.activeTaskCount : null,
      };
    });
    const items = (rows: RawNamed[] | undefined, prefix: string) =>
      (rows || [])
        .filter((r) => r.id && r.name)
        .slice(0, MAX_CATALOG_ITEMS)
        .map((r, i) => ({ key: `${prefix}${i + 1}`, id: String(r.id), name: String(r.name) }));
    const customFields: CatalogField[] = (raw.customFields || [])
      .filter(
        (f) =>
          f.id &&
          f.name &&
          fillableField(String(f.fieldType)) &&
          !f.isArchived &&
          f.status !== 'ARCHIVED',
      )
      .slice(0, 30)
      .map((f, i) => ({
        key: `F${i + 1}`,
        id: String(f.id),
        name: String(f.name),
        fieldType: String(f.fieldType),
        isRequired: Boolean(f.isRequired),
        config: (f.config || {}) as CatalogField['config'],
        options: (f.options || []).map((o) => ({
          key: String(o.key),
          label: String(o.label),
          isActive: o.isActive !== false,
        })),
      }));
    return {
      raw,
      catalog: {
        selfId: actor.userId,
        timezone,
        today,
        weekday,
        defaultDueTime: raw.effectiveSettings?.defaultDueTime || '19:00',
        members,
        projects: items(raw.projects, 'P'),
        departments: items(raw.allWorkspaceDepartments, 'D'),
        labels: items(raw.labels, 'L'),
        customFields,
        canAssign: Boolean(raw.capabilities?.canAssignTasks),
        canCreateLabels: Boolean(raw.capabilities?.canCreateLabels),
      },
    };
  }

  /** Lists for the review screen: names for every id a draft can hold. */
  async context(actor: Actor) {
    const { catalog } = await this.catalog(actor);
    const [platform, workspace, keys, canUse, availability] = await Promise.all([
      this.aiSettings.platformConfig(),
      this.aiSettings.workspaceConfig(actor.workspaceId),
      this.aiSettings.workspaceKeyStatus(actor.workspaceId),
      this.authz.can(actor.userId, 'ai.use', { workspaceId: actor.workspaceId }),
      this.ai.availability(
        { userId: actor.userId, workspaceId: actor.workspaceId },
        Object.values(TASK_AI_FEATURES),
      ),
    ]);
    // Each part of the Task Creator can be switched off on its own (platform, plan, workspace, role or person)
    const features = Object.fromEntries(
      Object.entries(TASK_AI_FEATURES).map(([name, key]) => [
        name,
        {
          available: availability[key]?.available ?? false,
          reason: availability[key]?.reason ?? null,
        },
      ]),
    ) as Record<keyof typeof TASK_AI_FEATURES, { available: boolean; reason: string | null }>;
    const reason = !platform.enabled
      ? 'AI features are switched off on this platform.'
      : !workspace.enabled
        ? 'AI features are switched off in this workspace.'
        : !canUse
          ? 'Your role does not include AI features.'
          : !(keys.workspace.configured || (keys.platform.configured && !workspace.requireOwnKey))
            ? 'AI is not set up for this workspace yet.'
            : !Object.values(features).some((f) => f.available)
              ? features.draft.reason || 'AI features are not available to you.'
              : null;
    return {
      available: reason === null,
      reason,
      features,
      timezone: catalog.timezone,
      today: catalog.today,
      defaultDueTime: catalog.defaultDueTime,
      capabilities: { canAssign: catalog.canAssign, canCreateLabels: catalog.canCreateLabels },
      limits: {
        maxTasks: MAX_TASKS,
        maxInputChars: platform.maxInputChars,
        maxAudioBytes: platform.maxAudioBytes,
        maxAudioSeconds: platform.maxAudioSeconds,
      },
      members: catalog.members.map((m) => ({
        id: m.id,
        name: m.name,
        detail: m.detail,
        isSelf: m.id === actor.userId,
      })),
      projects: catalog.projects.map(({ id, name }) => ({ id, name })),
      departments: catalog.departments.map(({ id, name }) => ({ id, name })),
      labels: catalog.labels.map(({ id, name }) => ({ id, name })),
      customFields: catalog.customFields.map(({ id, name, fieldType, isRequired, options }) => ({
        id,
        name,
        fieldType,
        isRequired,
        options: options.filter((o) => o.isActive !== false),
      })),
      priorities: PRIORITIES,
      taskTypes: TASK_TYPES,
      recurrenceTypes: RECURRENCE_TYPES,
      weekdays: WEEKDAYS,
    };
  }

  // ---- voice ------------------------------------------------------------------------------------------------

  async transcribe(actor: Actor, audio: Buffer, language?: string | null) {
    const { catalog } = await this.catalog(actor);
    // Names help Whisper spell people and projects correctly
    const vocabulary = [
      ...catalog.members.slice(0, 40).map((m) => m.name),
      ...catalog.projects.slice(0, 20).map((p) => p.name),
    ].join(', ');
    return this.ai.transcribe({
      actor,
      feature: TASK_AI_FEATURES.voice,
      audio,
      language: language || null,
      vocabulary,
    });
  }

  // ---- drafting ---------------------------------------------------------------------------------------------

  async draft(
    actor: Actor,
    input: {
      instruction: string;
      projectId?: string | null;
      departmentId?: string | null;
      maxTasks?: number;
      outputLanguage?: string | null;
      format?: DraftFormat | null;
    },
  ) {
    const { catalog } = await this.catalog(actor, input.instruction);
    const maxTasks = Math.min(MAX_TASKS, Math.max(1, input.maxTasks || MAX_TASKS));
    const context = this.contextNote(catalog, input.projectId, input.departmentId);
    const { data, meta } = await this.ask(
      actor,
      catalog,
      input.instruction,
      maxTasks,
      context,
      '',
      input.outputLanguage,
      0.2,
      input.format,
    );
    const resolved = resolveModelOutput(data, catalog, input.instruction);
    ambiguousDateWarnings(input.instruction, resolved.drafts).forEach((w, i) => resolved.drafts[i].warnings.push(...w));
    // A project or department chosen by the person applies where the model left it empty
    for (const d of resolved.drafts) {
      if (!d.projectId && context.projectId) d.projectId = context.projectId;
      if (!d.departmentId && context.departmentId) d.departmentId = context.departmentId;
    }
    await this.checkProjects(actor, resolved.drafts, catalog, 'drop');
    await this.attachApprovalHints(actor, resolved.drafts);
    return { drafts: resolved.drafts, warnings: resolved.warnings, meta: this.publicMeta(meta) };
  }

  /** Regenerates only the chosen sections of one draft; everything else stays as the person edited it. */
  async regenerate(
    actor: Actor,
    input: {
      instruction: string;
      draft: ResolvedDraft;
      sections: DraftSection[];
      outputLanguage?: string | null;
      feedback?: string | null;
    },
  ) {
    const { catalog } = await this.catalog(actor, input.instruction);
    const current = this.checkDraft(input.draft, catalog, [input.draft.ref]);
    const keyed = this.toModelView(current, catalog);
    const note =
      `Regenerate ONE task (ref ${current.ref}). Write a fresh, better version of these parts only: ${input.sections.join(', ')}. ` +
      `Keep everything else consistent with the current draft below.${input.feedback ? ` The person asked: ${input.feedback.slice(0, 500)}` : ''}\n` +
      `Current draft (catalogue keys):\n${JSON.stringify(keyed).slice(0, 6000)}`;
    const { data, meta } = await this.ask(
      actor,
      catalog,
      input.instruction,
      1,
      this.contextNote(catalog, current.projectId, current.departmentId),
      note,
      input.outputLanguage,
      0.8,
    );
    // Models sometimes return more than the one task asked for: keep the one with this ref, else the first
    const picked = data.tasks.find((t) => t.ref === current.ref) || data.tasks[0];
    const fresh = resolveModelOutput(
      { tasks: [{ ...picked, ref: current.ref, dependsOn: [] }], unmatched: data.unmatched },
      catalog,
    );
    const merged = mergeSections(current, fresh.drafts[0], input.sections);
    merged.dependsOn = current.dependsOn;
    merged.warnings.push(...completenessWarnings(merged, catalog));
    await this.checkProjects(actor, [merged], catalog, 'drop');
    await this.attachApprovalHints(actor, [merged]);
    return { draft: merged, warnings: fresh.warnings, meta: this.publicMeta(meta) };
  }

  private async ask(
    actor: Actor,
    catalog: DraftCatalog,
    instruction: string,
    maxTasks: number,
    context: { note: string },
    regenerate: string,
    outputLanguage: string | null | undefined,
    temperature: number,
    format?: DraftFormat | null,
  ) {
    return this.ai.structured<ModelOutput>({
      actor,
      feature: TASK_AI_FEATURES.draft,
      operation: 'EXTRACT',
      template: DRAFT_TEMPLATE.key,
      inputText: instruction,
      variables: {
        instruction,
        today: catalog.today,
        weekday: catalog.weekday,
        timezone: catalog.timezone,
        defaultDueTime: catalog.defaultDueTime,
        maxTasks,
        catalog: renderCatalog(catalog),
        context: context.note,
        regenerate,
        format: formatInstruction(format),
        languageInstruction: `Write titles, descriptions and list items: ${languageInstruction(detectLanguage(instruction), outputLanguage || null)}`,
      },
      // A regeneration asks for one task but tolerates a longer answer instead of failing on it
      schema: draftSchema(catalog, regenerate ? MAX_TASKS : maxTasks),
      schemaName: 'task_drafts',
      temperature,
      maxOutputTokens: 6000,
      // Drafting again must give a fresh attempt, never the previous answer
      cache: false,
    });
  }

  private contextNote(
    catalog: DraftCatalog,
    projectId?: string | null,
    departmentId?: string | null,
  ) {
    const project = projectId ? catalog.projects.find((p) => p.id === projectId) : undefined;
    const department = departmentId
      ? catalog.departments.find((d) => d.id === departmentId)
      : undefined;
    if (projectId && !project)
      throw new BadRequestException({
        code: 'PROJECT_NOT_AVAILABLE',
        message: 'You cannot create tasks in this project.',
      });
    if (departmentId && !department)
      throw new BadRequestException({
        code: 'DEPARTMENT_NOT_AVAILABLE',
        message: 'This department is not available.',
      });
    const parts = [
      project && `Project ${project.key} (${project.name}) unless the instruction names another`,
      department && `Department ${department.key} (${department.name})`,
    ].filter(Boolean);
    return {
      note: parts.join('; '),
      projectId: project?.id || null,
      departmentId: department?.id || null,
    };
  }

  /** A draft written back in catalogue keys, so the model can see what the person kept. */
  private toModelView(d: ResolvedDraft, c: DraftCatalog) {
    const key = <T extends { id: string; key: string }>(rows: T[], id: string | null) =>
      rows.find((r) => r.id === id)?.key;
    return {
      ref: d.ref,
      title: d.title,
      description: d.description,
      objectives: d.objectives,
      deliverables: d.deliverables,
      acceptanceCriteria: d.acceptanceCriteria,
      assignees: d.assigneeIds.map((id) => key(c.members, id)).filter(Boolean),
      project: key(c.projects, d.projectId),
      department: key(c.departments, d.departmentId),
      priority: d.priority,
      dueDate: d.dueDate,
      dueTime: d.dueTime,
      tags: d.labelIds.map((id) => key(c.labels, id)).filter(Boolean),
      checklist: d.checklist,
      subtasks: d.subtasks.map((s) => s.title),
      recurrence: d.recurrence,
    };
  }

  /**
   * Re-checks a draft that came back from the browser. Every id must still be in the actor's catalogue; anything
   * else becomes an error on that field instead of being trusted.
   */
  private checkDraft(d: ResolvedDraft, c: DraftCatalog, refs: string[]): ResolvedDraft {
    const warnings: DraftWarning[] = [];
    const ids = (rows: Array<{ id: string }>) => new Set(rows.map((r) => r.id));
    const memberIds = ids(c.members);
    const labelIds = ids(c.labels);
    const bad = (field: string, code: string, message: string) =>
      warnings.push({ field, code, message, severity: 'error' });
    for (const a of d.assigneeIds) {
      if (!memberIds.has(a))
        bad(
          'assigneeIds',
          'UNKNOWN_MEMBER',
          'An assignee is not an active member of this workspace.',
        );
      else if (!c.canAssign && a !== c.selfId)
        bad('assigneeIds', 'ASSIGN_NOT_ALLOWED', 'You can only assign tasks to yourself.');
    }
    if (d.projectId && !c.projects.some((p) => p.id === d.projectId))
      bad('projectId', 'UNKNOWN_PROJECT', 'You cannot create tasks in this project.');
    if (d.departmentId && !c.departments.some((x) => x.id === d.departmentId))
      bad('departmentId', 'UNKNOWN_DEPARTMENT', 'This department is not available.');
    for (const l of d.labelIds)
      if (!labelIds.has(l))
        bad('labelIds', 'UNKNOWN_TAG', 'A tag does not exist in this workspace.');
    if (d.newTags.length && !c.canCreateLabels)
      bad('newTags', 'TAG_NOT_ALLOWED', 'You cannot create new tags.');
    for (const s of d.subtasks) {
      if (s.assigneeId && !memberIds.has(s.assigneeId))
        bad(
          'subtasks',
          'UNKNOWN_MEMBER',
          `The assignee of "${s.title}" is not a member of this workspace.`,
        );
      else if (s.assigneeId && !c.canAssign && s.assigneeId !== c.selfId)
        bad('subtasks', 'ASSIGN_NOT_ALLOWED', 'You can only assign subtasks to yourself.');
    }
    const fields = new Map(c.customFields.map((f) => [f.id, f]));
    const values: ResolvedDraft['customFieldValues'] = [];
    for (const v of d.customFieldValues) {
      const f = fields.get(v.customFieldId);
      if (!f) {
        bad(
          `customField:${v.customFieldId}`,
          'UNKNOWN_CUSTOM_FIELD',
          'A custom field does not apply here.',
        );
        continue;
      }
      if (!String(v.value ?? '').trim()) continue;
      const r = checkFieldValue(f, v.value, c.timezone);
      if ('value' in r) values.push({ customFieldId: f.id, value: r.value });
      else bad(`customField:${f.id}`, 'CUSTOM_FIELD_INVALID', r.error);
    }
    const next: ResolvedDraft = {
      ...d,
      dependsOn: d.dependsOn.filter((r) => refs.includes(r) && r !== d.ref),
      customFieldValues: values,
      proof: cleanProof(d.proof),
      warnings,
    };
    next.warnings.push(...completenessWarnings(next, c));
    return next;
  }

  /** Assignees of a project task must be eligible in that project (its assignment policy). */
  private async checkProjects(
    actor: Actor,
    drafts: ResolvedDraft[],
    catalog: DraftCatalog,
    mode: 'drop' | 'error',
  ) {
    const cache = new Map<string, Set<string>>();
    for (const d of drafts) {
      if (!d.projectId) continue;
      if (!cache.has(d.projectId)) {
        const ctx = await this.raw(actor, d.projectId);
        cache.set(d.projectId, new Set((ctx.eligibleMembers || []).map((m) => String(m.userId))));
      }
      const eligible = cache.get(d.projectId)!;
      const name = (id: string) => catalog.members.find((m) => m.id === id)?.name || 'A member';
      const check = (id: string | null, field: string, onDrop: () => void) => {
        if (!id || eligible.has(id)) return;
        if (mode === 'drop') {
          onDrop();
          d.warnings.push({
            field,
            code: 'NOT_PROJECT_MEMBER',
            message: `${name(id)} cannot be assigned in this project, so they were left out.`,
            severity: 'warning',
          });
        } else {
          d.warnings.push({
            field,
            code: 'NOT_PROJECT_MEMBER',
            message: `${name(id)} cannot be assigned in this project.`,
            severity: 'error',
          });
        }
      };
      for (const id of [...d.assigneeIds])
        check(id, 'assigneeIds', () => (d.assigneeIds = d.assigneeIds.filter((x) => x !== id)));
      for (const s of d.subtasks) check(s.assigneeId, 'subtasks', () => (s.assigneeId = null));
      if (
        mode === 'drop' &&
        !d.assigneeIds.length &&
        !d.warnings.some((w) => w.code === 'MISSING_ASSIGNEE')
      ) {
        d.warnings.push({
          field: 'assigneeIds',
          code: 'MISSING_ASSIGNEE',
          message: 'Nobody is assigned yet.',
          severity: 'warning',
        });
      }
    }
  }

  /** Tells the person before creation when a task will go through an approval workflow. */
  private async attachApprovalHints(actor: Actor, drafts: ResolvedDraft[]) {
    for (const d of drafts) {
      const rule = (await this.taskSettings
        .findMatchingApprovalRuleForTask(actor.workspaceId, {
          projectId: d.projectId,
          departmentId: d.departmentId,
          assigneeIds: d.assigneeIds,
          priority: d.priority,
          taskType: d.taskType,
          labelIds: d.labelIds,
          isRecurring: Boolean(d.recurrence),
        })
        .catch(() => null)) as { name?: string } | null;
      if (rule) {
        d.warnings.push({
          field: 'approval',
          code: 'APPROVAL_REQUIRED',
          message: `This task will need approval${rule.name ? ` (${rule.name})` : ''} after it is created.`,
          severity: 'info',
        });
      }
    }
  }

  // ---- assist -----------------------------------------------------------------------------------------------

  async assist(
    actor: Actor,
    input: {
      action: AssistAction;
      text?: string;
      title?: string;
      description?: string;
      targetLanguage?: string;
      existing?: string[];
    },
  ) {
    await this.authz.assertPermission(actor.userId, PermissionKey.TASK_CREATE, {
      workspaceId: actor.workspaceId,
    });
    const opts = { feature: TASK_AI_FEATURES.improve };
    switch (input.action) {
      case 'improve':
      case 'expand':
      case 'shorten':
      case 'fix_grammar': {
        if (!input.text?.trim())
          throw new AiException('AI_INVALID_INPUT', 'There is no text to work on.');
        const r = await this.text.rewrite(actor, { text: input.text, mode: input.action }, opts);
        return { text: r.text, meta: this.publicMeta(r.meta) };
      }
      case 'translate': {
        if (!input.text?.trim())
          throw new AiException('AI_INVALID_INPUT', 'There is no text to translate.');
        if (!input.targetLanguage)
          throw new AiException('AI_INVALID_INPUT', 'Choose a language to translate into.');
        const r = await this.text.translate(
          actor,
          { text: input.text, targetLanguage: input.targetLanguage },
          opts,
        );
        return { text: r.translation, meta: this.publicMeta(r.meta) };
      }
      case 'checklist':
      case 'subtasks': {
        if (!input.title?.trim()) throw new AiException('AI_INVALID_INPUT', 'Add a title first.');
        const r = await this.ai.structured<{
          items: Array<string | { title: string; priority?: string }>;
        }>({
          actor,
          feature: TASK_AI_FEATURES.breakdown,
          operation: 'GENERATE',
          template: ASSIST_LIST_TEMPLATE.key,
          inputText: `${input.title}\n${input.description || ''}`,
          variables: {
            kind: input.action === 'checklist' ? 'up to 10 checklist steps' : 'up to 6 subtasks',
            title: input.title,
            description: input.description || '',
            existing: (input.existing || []).slice(0, 30).join('\n'),
            languageInstruction: languageInstruction(
              detectLanguage(`${input.title} ${input.description || ''}`),
            ),
          },
          schema: ASSIST_LIST_SCHEMA(input.action),
          schemaName: input.action,
          temperature: 0.6,
          cache: false,
        });
        const existing = new Set((input.existing || []).map((x) => x.trim().toLowerCase()));
        const items = r.data.items
          .map((i) => (typeof i === 'string' ? { title: i } : i))
          .map((i) => ({
            title: i.title.trim(),
            priority: (i as { priority?: string }).priority || 'MEDIUM',
          }))
          .filter((i) => i.title && !existing.has(i.title.toLowerCase()));
        return input.action === 'checklist'
          ? { items: items.map((i) => i.title), meta: this.publicMeta(r.meta) }
          : { subtasks: items, meta: this.publicMeta(r.meta) };
      }
      default:
        throw new AiException('AI_INVALID_INPUT', 'Unknown action.');
    }
  }

  // ---- creation ---------------------------------------------------------------------------------------------

  /** Server-side check of confirmed drafts without creating anything. */
  async validate(actor: Actor, drafts: ResolvedDraft[]) {
    const { catalog } = await this.catalog(actor);
    const refs = drafts.map((d) => d.ref);
    if (new Set(refs).size !== refs.length)
      throw new BadRequestException({
        code: 'DUPLICATE_DRAFT_REF',
        message: 'Two drafts share the same reference.',
      });
    const checked = drafts.map((d) => this.checkDraft(d, catalog, refs));
    pruneDependencies(checked);
    await this.checkProjects(actor, checked, catalog, 'error');
    if (typeof (this.unified as any).assertDraftAssignmentsAllowed === 'function') {
      for (const d of checked) {
        const inlineSubs = d.subtasks.map((s) => s.assigneeId).filter((id): id is string => Boolean(id));
        const targets = Array.from(new Set([...d.assigneeIds, ...inlineSubs]));
        if (targets.length === 0) continue;
        try {
          await (this.unified as any).assertDraftAssignmentsAllowed(
            actor.userId,
            actor.workspaceId,
            d.projectId || null,
            targets,
          );
        } catch (err: any) {
          const code = err?.response?.code || 'TASK_ASSIGN_SCOPE_DENIED';
          const message = err?.response?.message || err?.message || 'You cannot assign one or more selected members.';
          d.warnings.push({ field: 'assigneeIds', code, message, severity: 'error' });
        }
      }
    }
    return { catalog, drafts: checked };
  }

  async create(
    actor: Actor,
    input: { drafts: ResolvedDraft[]; idempotencyKey: string; aiRequestId?: string | null },
  ) {
    const { catalog, drafts } = await this.validate(actor, input.drafts);
    const blocking = drafts.filter((d) => d.warnings.some((w) => w.severity === 'error'));
    if (blocking.length) {
      throw new BadRequestException({
        code: 'AI_DRAFTS_INVALID',
        message: `${blocking.length} draft(s) need changes before they can be created.`,
        fieldIssues: blocking.flatMap((d) =>
          d.warnings
            .filter((w) => w.severity === 'error')
            .map((w) => ({ field: `${d.ref}.${w.field}`, message: w.message })),
        ),
      });
    }
    const ordered = creationOrder(drafts);
    const createdIds = new Map<string, string>();
    const created: Array<{
      ref: string;
      taskId: string;
      title: string;
      approvalStatus: string | null;
      deduplicated: boolean;
    }> = [];
    const failed: Array<{ ref: string; code: string; message: string }> = [];
    for (const d of ordered) {
      const blockedBy = d.dependsOn.filter((r) => !createdIds.has(r));
      if (blockedBy.length) {
        failed.push({
          ref: d.ref,
          code: 'DEPENDENCY_NOT_CREATED',
          message: `Not created because ${blockedBy.join(', ')} could not be created.`,
        });
        continue;
      }
      try {
        const result = (await this.unified.createUnifiedTasks(
          actor.userId,
          actor.workspaceId,
          this.toCreateDto(
            d,
            catalog,
            input.idempotencyKey,
            createdIds,
          ) as unknown as CreateUnifiedTaskDto,
        )) as {
          primaryTask?: { id: string; title: string; approvalStatus?: string | null } | null;
          deduplicated?: boolean;
        };
        const task = result.primaryTask;
        if (!task?.id) throw new Error('No task was returned');
        createdIds.set(d.ref, task.id);
        created.push({
          ref: d.ref,
          taskId: task.id,
          title: task.title,
          approvalStatus: task.approvalStatus ?? null,
          deduplicated: Boolean(result.deduplicated),
        });
        if (!result.deduplicated) {
          await this.audit.logEvent({
            userId: actor.userId,
            workspaceId: actor.workspaceId,
            action: 'TASK_CREATED_WITH_AI',
            resourceType: 'TASK',
            resourceId: task.id,
            metadata: {
              source: 'AI_TASK_CREATOR',
              ref: d.ref,
              aiRequestId: input.aiRequestId || null,
              batchSize: drafts.length,
            },
          });
        }
      } catch (err) {
        const body = (err as { getResponse?: () => unknown })?.getResponse?.() as
          { code?: string; message?: string | string[] } | undefined;
        const message = Array.isArray(body?.message)
          ? body!.message.join(' ')
          : body?.message || 'The task could not be created.';
        if (!body) this.logger.warn(`AI task ${d.ref} failed: ${(err as Error).message}`);
        failed.push({ ref: d.ref, code: body?.code || 'TASK_CREATE_FAILED', message });
      }
    }
    return { created, failed, createdCount: created.length };
  }

  private toCreateDto(
    d: ResolvedDraft,
    c: DraftCatalog,
    key: string,
    createdIds: Map<string, string>,
  ) {
    return {
      title: d.title,
      description: composeDescription(d) || undefined,
      descriptionFormat: 'MARKDOWN',
      projectId: d.projectId || undefined,
      departmentId: d.departmentId || undefined,
      assigneeIds: d.assigneeIds,
      assignmentMode: 'COLLABORATIVE',
      priority: d.priority,
      taskType: d.taskType,
      startDate: d.startDate || undefined,
      dueDate: d.dueDate ? (d.dueTime ? `${d.dueDate}T${d.dueTime}` : d.dueDate) : undefined,
      dueTimezone: d.dueDate ? c.timezone : undefined,
      applyDefaultDueTime: d.dueDate && !d.dueTime ? true : undefined,
      hasExplicitTime: d.dueTime ? true : undefined,
      estimatedMinutes: d.estimatedMinutes ?? undefined,
      labelIds: d.labelIds,
      inlineTags: d.newTags.map((name) => ({ name })),
      checklists: d.checklist.length
        ? [{ title: 'Checklist', items: d.checklist.map((title, i) => ({ title, sortOrder: i })) }]
        : undefined,
      subtasks: d.subtasks.map((s) => ({
        title: s.title,
        priority: s.priority,
        assigneeId: s.assigneeId,
        dueDate: s.dueDate,
      })),
      recurrenceRule: d.recurrence
        ? recurrenceDto(d.recurrence, d, c.timezone, c.today)
        : undefined,
      customFieldValues: d.customFieldValues,
      ...proofToTaskFields(cleanProof(d.proof)),
      dependencies: d.dependsOn.map((r) => ({
        taskId: createdIds.get(r)!,
        direction: 'BLOCKED_BY',
      })),
      idempotencyKey: `${key}:${d.ref}`.slice(0, 128),
      sourceModule: 'AI_TASK_CREATOR',
    };
  }

  private publicMeta(m: AiResultMeta) {
    return {
      requestId: m.requestId,
      model: m.model,
      cached: m.cached,
      fallbackUsed: m.fallbackUsed,
      latencyMs: m.latencyMs,
      inputLanguage: m.inputLanguage,
    };
  }
}
