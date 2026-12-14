import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { kindOf, parseKeys } from '../../custom-fields/custom-field-types';
import { Calendar } from '../engine/business-time';
import { FactType, FieldInfo, Facts, TASK_FIELDS } from '../engine/conditions';

export type Db = PrismaService | Prisma.TransactionClient;

export interface TaskContext {
  workspaceId: string;
  taskId: string | null;
  taskKey: string | null;
  title: string;
  creatorId: string | null;
  assigneeIds: string[];
  primaryAssigneeId: string | null;
  departmentIds: string[];
  projectId: string | null;
  milestoneId: string | null;
  recurrenceSeriesId: string | null;
  statusId: string | null;
  statusCategory: string | null;
  facts: Facts;
  snapshot: Record<string, unknown>;
  hash: string;
  /** Hash of every material part, so the changed parts can be named */
  parts: Record<string, string>;
  task: any;
}

const FACT_OF: Record<string, FactType> = {
  text: 'text',
  number: 'number',
  computed: 'number',
  boolean: 'boolean',
  option: 'option',
  options: 'options',
  date: 'date',
  datetime: 'date',
  member: 'option',
  reference: 'option',
};
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32);
export const DEFAULT_MATERIAL = ['title', 'description', 'checklists', 'customValues', 'attachments', 'proof', 'assignees', 'project', 'department'];
export const MATERIAL_PARTS = [...DEFAULT_MATERIAL, 'priority', 'dueDate', 'timeLogs', 'tags'];

@Injectable()
export class ApprovalContextService {
  constructor(private readonly prisma: PrismaService) {}

  async settings(workspaceId: string, db: Db = this.prisma) {
    const there = await db.approvalSettings.findUnique({ where: { workspaceId } });
    if (there) return there;
    // Two first uses at once: the slower one finds the row instead of failing on it
    await db.approvalSettings.createMany({ data: [{ workspaceId }], skipDuplicates: true });
    return db.approvalSettings.findUniqueOrThrow({ where: { workspaceId } });
  }

  async calendar(workspaceId: string, db: Db = this.prisma): Promise<Calendar> {
    const [ws, cal, st] = await Promise.all([
      db.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }),
      db.workingCalendar.findFirst({ where: { workspaceId, userId: null } }),
      this.settings(workspaceId, db),
    ]);
    const arr = (raw: string | null | undefined, fallback: any[]) => {
      try {
        const v = JSON.parse(raw || '');
        return Array.isArray(v) ? v : fallback;
      } catch {
        return fallback;
      }
    };
    return {
      timezone: ws?.timezone || 'UTC',
      workingDays: arr(cal?.workingDays, [1, 2, 3, 4, 5]).map(Number),
      holidays: arr(cal?.holidays, []).map(String),
      start: st.businessStart,
      end: st.businessEnd,
    };
  }

  /** Every field a condition may use in this workspace. */
  async fields(workspaceId: string, withOptions = false, db: Db = this.prisma): Promise<Map<string, FieldInfo>> {
    const custom = await db.customField.findMany({
      where: { workspaceId, isArchived: false },
      include: { options: { where: { isActive: true, archivedAt: null }, orderBy: { sortOrder: 'asc' } } },
      orderBy: { sortOrder: 'asc' },
    });
    const out = new Map<string, FieldInfo>(TASK_FIELDS.map((f) => [f.key, { ...f }]));
    for (const c of custom) {
      const kind = kindOf(c.fieldType);
      out.set(`cf:${c.id}`, {
        key: `cf:${c.id}`,
        label: c.name,
        type: FACT_OF[kind] || 'text',
        ...(kind === 'member' ? { source: 'members' } : {}),
        ...(kind === 'reference' ? { source: { DEPARTMENT: 'departments', PROJECT: 'projects', CLIENT: 'clients' }[c.fieldType] } : {}),
        ...(kind === 'option' || kind === 'options' ? { options: c.options.map((o: any) => ({ value: o.key, label: o.label })) } : {}),
      });
    }
    if (withOptions) {
      const fill = async (source: string, load: () => Promise<Array<{ value: string; label: string }>>) => {
        const users = [...out.values()].filter((f) => f.source === source);
        if (!users.length) return;
        const options = await load();
        for (const f of users) f.options = options;
      };
      await Promise.all([
        fill('statuses', async () => (await this.prisma.taskStatus.findMany({ where: { workspaceId }, orderBy: { sortOrder: 'asc' } })).map((s) => ({ value: s.id, label: s.name }))),
        fill('departments', async () =>
          (await this.prisma.department.findMany({ where: { workspaceId, deletedAt: null }, orderBy: { name: 'asc' } })).map((d) => ({ value: d.id, label: d.name })),
        ),
        fill('projects', async () =>
          (await this.prisma.project.findMany({ where: { workspaceId, deletedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 500 })).map((p) => ({ value: p.id, label: p.name })),
        ),
        fill('members', async () => (await this.members(workspaceId)).map((m) => ({ value: m.id, label: m.name }))),
        fill('labels', async () =>
          (await this.prisma.label.findMany({ where: { workspaceId }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 500 })).map((l) => ({ value: l.id, label: l.name })),
        ),
        fill('clients', async () => (await this.prisma.client.findMany({ where: { workspaceId }, select: { id: true, name: true } as any, take: 500 })).map((c: any) => ({ value: c.id, label: c.name }))),
        fill('milestones', async () =>
          (await this.prisma.milestone.findMany({ where: { workspaceId }, select: { id: true, title: true }, take: 500 })).map((m) => ({ value: m.id, label: m.title })),
        ),
        fill('taskTypes', async () => ['TASK', 'BUG', 'FEATURE', 'STORY', 'MILESTONE', 'REQUEST'].map((v) => ({ value: v, label: v[0] + v.slice(1).toLowerCase() }))),
        fill('categories', async () =>
          (await this.prisma.task.findMany({ where: { workspaceId, category: { not: null } }, distinct: ['category'], select: { category: true }, take: 200 })).map((t) => ({ value: t.category!, label: t.category! })),
        ),
        fill('designations', async () =>
          (await this.prisma.workspaceMembership.findMany({ where: { workspaceId, designation: { not: null } }, distinct: ['designation'], select: { designation: true } })).map((m) => ({
            value: m.designation!,
            label: m.designation!,
          })),
        ),
      ]);
    }
    return out;
  }

  async members(workspaceId: string) {
    const rows = await this.prisma.workspaceMembership.findMany({
      where: { workspaceId, status: 'ACTIVE', user: { deletedAt: null } as any },
      include: { user: { select: { id: true, displayName: true, avatarUrl: true } }, role: { select: { key: true, name: true } } },
      orderBy: { user: { displayName: 'asc' } },
    });
    return rows.map((m) => ({
      id: m.userId,
      name: m.user.displayName || 'Member',
      avatarUrl: m.user.avatarUrl,
      designation: m.designation,
      roleKey: m.role?.key,
      roleName: m.role?.name,
      memberType: m.memberType,
      departmentId: m.departmentId,
    }));
  }

  async load(taskId: string, db: Db = this.prisma, material: string[] = DEFAULT_MATERIAL, attempt?: number): Promise<TaskContext | null> {
    const t: any = await db.task.findUnique({
      where: { id: taskId },
      include: {
        status: { select: { id: true, name: true, category: true } },
        assignments: { select: { userId: true } },
        departments: { select: { departmentId: true } },
        labels: { select: { labelId: true } },
        customValues: { select: { customFieldId: true, value: true, numberValue: true, dateValue: true, booleanValue: true, optionKeys: true, customField: { select: { fieldType: true, name: true } } } },
        checklists: { select: { id: true, title: true, items: { where: { isArchived: false }, select: { id: true, title: true, isCompleted: true, isRequired: true, approvalStatus: true } } } },
        attachments: { where: { deletedAt: null, status: { notIn: ['STAGED', 'REVIEW'] } }, select: { id: true, originalFileName: true, mimeType: true, sizeBytes: true } },
        proofSubmissions: { orderBy: { version: 'desc' }, take: 1, select: { id: true, version: true, notes: true, externalUrl: true, attachmentsJson: true, status: true, submittedAt: true, submittedById: true } },
        project: { select: { id: true, name: true } },
      },
    });
    if (!t || t.deletedAt) return null;
    const [time, requests] = await Promise.all([
      db.timeEntry.aggregate({ where: { taskId, deletedAt: null }, _sum: { durationSeconds: true }, _count: true }),
      attempt !== undefined ? attempt - 1 : db.approvalSubmission.count({ where: { request: { taskId, checkpoint: 'COMPLETION' } } }),
    ]);
    return this.build(t, { seconds: time._sum.durationSeconds || 0, logs: time._count }, requests + 1, material, db);
  }

  private async build(t: any, time: { seconds: number; logs: number }, attempt: number, material: string[], db: Db): Promise<TaskContext> {
    const items = t.checklists.flatMap((c: any) => c.items);
    const done = items.filter((i: any) => i.isCompleted).length;
    const departmentIds: string[] = [...new Set<string>([t.departmentId, ...t.departments.map((d: any) => d.departmentId)].filter(Boolean))];
    const assigneeIds: string[] = [...new Set<string>([t.primaryAssigneeId, ...t.assignments.map((a: any) => a.userId)].filter(Boolean))];
    const people = assigneeIds.length
      ? await db.workspaceMembership.findMany({ where: { workspaceId: t.workspaceId, userId: { in: assigneeIds }, designation: { not: null } }, select: { designation: true } })
      : [];
    const proof = t.proofSubmissions[0] || null;
    const facts: Facts = {
      priority: t.priority,
      status: t.statusId,
      statusCategory: t.status?.category,
      department: departmentIds,
      project: t.projectId,
      creator: t.createdBy,
      assignee: assigneeIds,
      tags: t.labels.map((l: any) => l.labelId),
      category: t.category,
      title: t.title,
      taskType: t.taskType,
      milestone: t.milestoneId,
      dueDate: t.dueDate,
      estimatedMinutes: t.estimatedMinutes,
      timeSpentMinutes: Math.round(time.seconds / 60),
      timeLogs: time.logs,
      isOverdue: Boolean(t.dueDate && new Date(t.dueDate).getTime() < (t.completedAt ? new Date(t.completedAt).getTime() : Date.now())),
      checklistComplete: items.length > 0 && done === items.length,
      checklistPercent: items.length ? Math.round((done / items.length) * 100) : null,
      hasAttachments: t.attachments.length > 0,
      hasProof: Boolean(proof),
      isRecurring: Boolean(t.isRecurrenceOccurrence || t.recurrenceSeriesId),
      attempt,
      designation: [...new Set(people.map((p) => p.designation))],
    };
    for (const v of t.customValues) {
      const kind = kindOf(v.customField.fieldType);
      facts[`cf:${v.customFieldId}`] =
        kind === 'number' || kind === 'computed'
          ? v.numberValue != null
            ? Number(v.numberValue)
            : v.value
          : kind === 'boolean'
            ? (v.booleanValue ?? v.value === 'true')
            : kind === 'date' || kind === 'datetime'
              ? (v.dateValue ?? v.value)
              : kind === 'options'
                ? v.optionKeys?.length
                  ? v.optionKeys
                  : parseKeys(v.value)
                : v.value;
    }
    const by = (a: any, b: any) => (a.id < b.id ? -1 : 1);
    const snapshot: Record<string, unknown> = {
      title: t.title,
      description: t.description,
      priority: t.priority,
      dueDate: t.dueDate,
      project: t.projectId,
      projectName: t.project?.name || null,
      department: [...departmentIds].sort(),
      assignees: [...assigneeIds].sort(),
      tags: t.labels.map((l: any) => l.labelId).sort(),
      checklists: items.map((i: any) => ({ id: i.id, title: i.title, isCompleted: i.isCompleted, isRequired: i.isRequired })).sort(by),
      customValues: t.customValues.map((v: any) => ({ id: v.customFieldId, name: v.customField.name, value: v.value })).sort(by),
      attachments: t.attachments.map((a: any) => ({ id: a.id, name: a.originalFileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes })).sort(by),
      proof: proof ? { id: proof.id, version: proof.version, notes: proof.notes, url: proof.externalUrl, attachments: proof.attachmentsJson } : null,
      timeLogs: facts.timeSpentMinutes,
    };
    const parts = Object.fromEntries(MATERIAL_PARTS.map((k) => [k, sha(snapshot[k] ?? null)]));
    return {
      workspaceId: t.workspaceId,
      taskId: t.id,
      taskKey: t.taskKey,
      title: t.title,
      creatorId: t.createdBy,
      assigneeIds,
      primaryAssigneeId: t.primaryAssigneeId || t.assignments[0]?.userId || null,
      departmentIds,
      projectId: t.projectId,
      milestoneId: t.milestoneId,
      recurrenceSeriesId: t.recurrenceSeriesId,
      statusId: t.statusId,
      statusCategory: t.status?.category || null,
      facts,
      snapshot,
      parts,
      hash: this.hashOf(parts, material),
      task: t,
    };
  }

  hashOf(parts: Record<string, string>, material: string[]) {
    return sha((material.length ? material : DEFAULT_MATERIAL).filter((k) => MATERIAL_PARTS.includes(k)).map((k) => [k, parts[k]]));
  }

  changedParts(before: Record<string, string> | null | undefined, after: Record<string, string>, material: string[]): string[] {
    if (!before) return [];
    return (material.length ? material : DEFAULT_MATERIAL).filter((k) => before[k] !== after[k]);
  }

  /** A context for things that are not tasks, or for hypothetical values in the simulator. */
  hypothetical(workspaceId: string, v: Partial<TaskContext> & { facts?: Facts }): TaskContext {
    const departmentIds = v.departmentIds || [];
    const assigneeIds = v.assigneeIds || [];
    return {
      workspaceId,
      taskId: null,
      taskKey: null,
      title: v.title || '',
      creatorId: v.creatorId || null,
      assigneeIds,
      primaryAssigneeId: assigneeIds[0] || null,
      departmentIds,
      projectId: v.projectId || null,
      milestoneId: v.milestoneId || null,
      recurrenceSeriesId: null,
      statusId: null,
      statusCategory: null,
      facts: {
        attempt: 1,
        title: v.title || '',
        department: departmentIds,
        project: v.projectId || null,
        creator: v.creatorId || null,
        assignee: assigneeIds,
        milestone: v.milestoneId || null,
        ...(v.facts || {}),
      },
      snapshot: v.snapshot || {},
      parts: {},
      hash: '',
      task: null,
    };
  }
}
