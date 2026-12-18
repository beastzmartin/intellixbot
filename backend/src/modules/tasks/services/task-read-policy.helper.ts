import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  resolveLedWorkspaceTeamMemberIds,
  resolveManagedAndMemberDepartmentIds,
  resolvePrimaryReportSubtreeUserIds,
} from '../../hr/hierarchy-graph.helper';

export interface TaskReadPolicyDeps {
  prisma?: any;
  authz?: {
    assertPermission?: (userId: string, perm: PermissionKey | string, ctx: { workspaceId?: string }) => Promise<any>;
    getEffectiveScope?: (userId: string, perm: PermissionKey | string, ctx: { workspaceId?: string }) => Promise<PermissionScope>;
    can?: (userId: string, perm: PermissionKey | string, ctx: { workspaceId?: string }) => Promise<boolean>;
    resolveEffectivePermissionMatrix?: (userId: string, workspaceId: string) => Promise<any>;
  };
  projectAccess?: {
    assertProjectAction?: (userId: string, projectId: string, action: any) => Promise<any>;
    evaluateProjectAccess?: (userId: string, projectId: string) => Promise<any>;
    getAccessibleProjectIds?: (userId: string, workspaceId: string, options?: { includeArchived?: boolean }) => Promise<string[]>;
  };
  devStore?: DevFallbackStore;
}

export interface TaskReadContext {
  readScope: PermissionScope;
  myDeptIds: string[];
  myDeptSet: Set<string>;
  teamReportUserIds: string[];
  teamReportUserSet: Set<string>;
  accessibleProjectIds: string[] | null;
  accessibleProjectSet: Set<string> | null;
  /** Tasks whose own columns look open, but which sit below a task of a project the reader cannot open. */
  inheritedHiddenTaskIds: string[];
  inheritedHiddenTaskSet: Set<string>;
}

/**
 * PHX-002: subtasks inherit the privacy of every task above them, and nesting goes several levels deep. A row only
 * shows its own project and at most its parent's, so the rows that look open but sit below a closed project are
 * found here, with one query for the whole workspace. The set is normally empty. UNION also stops on a cycle.
 */
export async function resolveInheritedHiddenTaskIds(
  deps: Pick<TaskReadPolicyDeps, 'prisma' | 'devStore'>,
  workspaceId: string,
  accessibleProjectIds: string[] | null,
): Promise<string[]> {
  if (!accessibleProjectIds || deps.devStore?.isDevModeActive?.()) return [];
  if (typeof deps.prisma?.$queryRaw !== 'function') return []; // unit-test doubles without a database
  const rows: Array<{ id: string }> | undefined = await deps.prisma.$queryRaw(Prisma.sql`
    WITH RECURSIVE closed AS (
      SELECT t.id FROM tasks t
      WHERE t.workspace_id = ${workspaceId} AND t.project_id IS NOT NULL
        AND NOT (t.project_id = ANY(${accessibleProjectIds}::text[]))
      UNION
      SELECT c.id FROM tasks c JOIN closed p ON c.parent_task_id = p.id
    )
    SELECT t.id FROM closed JOIN tasks t ON t.id = closed.id
    WHERE t.project_id IS NULL OR t.project_id = ANY(${accessibleProjectIds}::text[])`);
  return (rows || []).map((r) => r.id);
}

/** The project boundary as a query filter: accessible or projectless, and not below a closed project. */
export function taskProjectBoundaryWhere(
  accessibleProjectIds: string[] | null,
  inheritedHiddenTaskIds: string[],
): Prisma.TaskWhereInput {
  if (!accessibleProjectIds) return {};
  return {
    OR: [{ projectId: null }, { projectId: { in: accessibleProjectIds } }],
    ...(inheritedHiddenTaskIds.length ? { id: { notIn: inheritedHiddenTaskIds } } : {}),
  };
}

/**
 * Project privacy for dashboards and totals that keep their own rule about whose work they show. Without project
 * access nothing can be judged open, so nothing is (unit-test doubles excepted).
 */
export async function resolveProjectBoundary(
  deps: Pick<TaskReadPolicyDeps, 'prisma' | 'projectAccess' | 'devStore'>,
  userId: string,
  workspaceId: string,
): Promise<{
  projectIds: string[] | null;
  /** For rows with a `project_id` of their own that may be empty */
  byProjectId: { OR?: Array<{ projectId: null | { in: string[] } }> };
  project: Prisma.ProjectWhereInput;
  task: Prisma.TaskWhereInput;
}> {
  const projectIds = deps.projectAccess?.getAccessibleProjectIds
    ? await deps.projectAccess.getAccessibleProjectIds(userId, workspaceId, { includeArchived: true })
    : process.env.NODE_ENV === 'test'
      ? null
      : [];
  const hidden = await resolveInheritedHiddenTaskIds(deps, workspaceId, projectIds);
  return {
    projectIds,
    byProjectId: projectIds ? { OR: [{ projectId: null }, { projectId: { in: projectIds } }] } : {},
    project: projectIds ? { id: { in: projectIds } } : {},
    task: taskProjectBoundaryWhere(projectIds, hidden),
  };
}

/**
 * Every task the reader may see, as one query filter: use it under `AND` before counting, grouping, sorting or
 * taking a page, so that hidden work never reaches a total. Same rule as `isTaskEligibleForReadScope`.
 */
export function readableTaskWhere(ctx: TaskReadContext, userId: string): Prisma.TaskWhereInput {
  return {
    AND: [
      taskProjectBoundaryWhere(ctx.accessibleProjectIds, ctx.inheritedHiddenTaskIds),
      taskReadScopeWhere(ctx, userId) as Prisma.TaskWhereInput,
    ],
  };
}

/** Collects direct and secondary department IDs associated with a task record. */
export function extractTaskDepartmentIds(task: any): string[] {
  const ids = new Set<string>();
  if (!task) return [];
  if (task.departmentId) ids.add(task.departmentId);
  for (const d of task.departments || []) {
    if (d?.departmentId) ids.add(d.departmentId);
    else if (d?.department?.id) ids.add(d.department.id);
  }
  return Array.from(ids);
}

/** Returns true when user is task creator, owner, assignee, or watcher. */
export function isTaskPersonalParticipant(task: any, userId: string): boolean {
  if (!task) return false;
  if (task.createdBy === userId || task.ownerId === userId) return true;
  if ((task.assignments || []).some((a: any) => a?.userId === userId)) return true;
  if ((task.watchers || []).some((w: any) => w?.userId === userId)) return true;
  return false;
}

/** Returns true when a task belongs to a primary reporting descendant (creator, owner, or assignee). */
export function isTaskReportSubtreeParticipant(task: any, reportUserSet?: Set<string>): boolean {
  if (!task || !reportUserSet || reportUserSet.size === 0) return false;
  if (task.createdBy && reportUserSet.has(task.createdBy)) return true;
  if (task.ownerId && reportUserSet.has(task.ownerId)) return true;
  if ((task.assignments || []).some((a: any) => a?.userId && reportUserSet.has(a.userId))) return true;
  return false;
}

/**
 * Canonical task visibility predicate shared across task lists, archive/trash,
 * detail views, sub-resources, checklist review queues, activity feeds, and analytics.
 */
export function isTaskEligibleForReadScope(params: {
  task: any;
  userId: string;
  readScope: PermissionScope;
  myDeptSet: Set<string>;
  teamReportUserSet?: Set<string>;
  accessibleProjectSet: Set<string> | null;
  /** From the read context. Required wherever a project boundary is given, so that no list can forget it. */
  inheritedHiddenTaskSet: Set<string> | null;
  allowDeleted?: boolean;
}): boolean {
  const {
    task,
    userId,
    readScope,
    myDeptSet,
    teamReportUserSet,
    accessibleProjectSet,
    inheritedHiddenTaskSet,
    allowDeleted = false,
  } = params;
  if (!task) return false;
  if (!allowDeleted && task.deletedAt) return false;

  // Enforce the project boundary on the task and on everything above it (subtask inheritance).
  if (inheritedHiddenTaskSet?.has(task.id)) return false;
  if (task.projectId && accessibleProjectSet && !accessibleProjectSet.has(task.projectId)) {
    return false;
  }
  if (task.parentTask?.projectId && accessibleProjectSet && !accessibleProjectSet.has(task.parentTask.projectId)) {
    return false;
  }

  const effectiveProjectId = task.projectId ?? task.parentTask?.projectId ?? null;

  if (readScope === PermissionScope.NO_ACCESS) return false;

  if (readScope === PermissionScope.OWN) {
    return task.createdBy === userId || task.ownerId === userId;
  }

  if (readScope === PermissionScope.ASSIGNED) {
    return isTaskPersonalParticipant(task, userId);
  }

  if (readScope === PermissionScope.SELECTED_PROJECTS) {
    return (
      Boolean(effectiveProjectId) ||
      task.createdBy === userId ||
      task.ownerId === userId ||
      (task.assignments || []).some((a: any) => a?.userId === userId)
    );
  }

  if (readScope === PermissionScope.DEPARTMENT || readScope === PermissionScope.TEAM) {
    if (isTaskPersonalParticipant(task, userId)) return true;
    const deptIds = extractTaskDepartmentIds(task);
    if (deptIds.some((d) => myDeptSet.has(d))) return true;
    if (readScope === PermissionScope.TEAM && isTaskReportSubtreeParticipant(task, teamReportUserSet)) {
      return true;
    }
    if (task.parentTask) {
      if (isTaskPersonalParticipant(task.parentTask, userId)) return true;
      if (extractTaskDepartmentIds(task.parentTask).some((d) => myDeptSet.has(d))) return true;
      if (readScope === PermissionScope.TEAM && isTaskReportSubtreeParticipant(task.parentTask, teamReportUserSet)) {
        return true;
      }
    }
    return false;
  }

  return true;
}

/**
 * The same rule as `isTaskEligibleForReadScope` as a query filter, for lists that only load their first rows: without
 * it, rows outside the scope use the page up and the reader's own ones never arrive. The predicate still decides.
 */
export function taskReadScopeWhere(ctx: TaskReadContext, userId: string): Record<string, unknown> {
  const mine = [{ createdBy: userId }, { ownerId: userId }, { assignments: { some: { userId } } }];
  const personal = [...mine, { watchers: { some: { userId } } }];
  switch (ctx.readScope) {
    case PermissionScope.NO_ACCESS:
      return { id: { in: [] } };
    case PermissionScope.OWN:
      return { OR: [{ createdBy: userId }, { ownerId: userId }] };
    case PermissionScope.ASSIGNED:
      return { OR: personal };
    case PermissionScope.SELECTED_PROJECTS:
      return { OR: [{ projectId: { not: null } }, { parentTask: { projectId: { not: null } } }, ...mine] };
    case PermissionScope.DEPARTMENT:
    case PermissionScope.TEAM: {
      const reports = ctx.readScope === PermissionScope.TEAM ? ctx.teamReportUserIds : [];
      const reach = [
        ...personal,
        { departmentId: { in: ctx.myDeptIds } },
        { departments: { some: { departmentId: { in: ctx.myDeptIds } } } },
        ...(reports.length
          ? [{ createdBy: { in: reports } }, { ownerId: { in: reports } }, { assignments: { some: { userId: { in: reports } } } }]
          : []),
      ];
      return { OR: [...reach, { parentTask: { OR: reach } }] };
    }
    default:
      return {};
  }
}

/** Resolves all visible department IDs (member depts + child sub-departments of managed depts). */
export async function resolveActorDepartmentIds(
  deps: Pick<TaskReadPolicyDeps, 'prisma' | 'devStore'>,
  userId: string,
  workspaceId: string,
): Promise<string[]> {
  const resolved = await resolveManagedAndMemberDepartmentIds(deps.prisma, workspaceId, userId, deps.devStore);
  return resolved.visibleDepartmentIds;
}

/** Resolves effective permission scope cleanly, failing closed if scope resolver is unavailable. */
export async function resolveEffectivePermissionScope(
  authz: TaskReadPolicyDeps['authz'],
  userId: string,
  permission: PermissionKey | string,
  workspaceId: string,
): Promise<PermissionScope> {
  if (!authz) return PermissionScope.NO_ACCESS;
  if (typeof authz.getEffectiveScope === 'function') {
    return authz.getEffectiveScope(userId, permission, { workspaceId });
  }
  if (typeof authz.resolveEffectivePermissionMatrix === 'function') {
    const matrix = await authz.resolveEffectivePermissionMatrix(userId, workspaceId);
    if (matrix?.isOwner) return PermissionScope.ALL;
    const entry = matrix?.permissions?.[permission];
    return entry?.granted ? entry.scope : PermissionScope.NO_ACCESS;
  }
  // Minimal unit-test mocks that only stub assertPermission run strictly in NODE_ENV=test.
  // In deployed environments (including production), missing scope resolver fails closed.
  if (process.env.NODE_ENV === 'test' && typeof authz.assertPermission === 'function') {
    return PermissionScope.ALL;
  }
  return PermissionScope.NO_ACCESS;
}

/** Resolves full task read context (scope, actor departments, accessible projects) for batch queries. */
export async function resolveTaskReadContext(
  deps: TaskReadPolicyDeps,
  userId: string,
  workspaceId: string,
  options?: { permission?: PermissionKey | string; includeArchivedProjects?: boolean },
): Promise<TaskReadContext> {
  const permission = options?.permission || PermissionKey.TASK_READ;
  const includeArchived = options?.includeArchivedProjects ?? true;
  const [readScope, myDeptIds, accessibleProjectIds] = await Promise.all([
    resolveEffectivePermissionScope(deps.authz, userId, permission, workspaceId),
    resolveActorDepartmentIds(deps, userId, workspaceId),
    deps.projectAccess?.getAccessibleProjectIds
      ? deps.projectAccess.getAccessibleProjectIds(userId, workspaceId, { includeArchived })
      : Promise.resolve(null),
  ]);

  let teamReportUserIds: string[] = [];
  if (readScope === PermissionScope.TEAM) {
    const [subtree, ledTeam] = await Promise.all([
      resolvePrimaryReportSubtreeUserIds(deps.prisma, workspaceId, userId, deps.devStore),
      resolveLedWorkspaceTeamMemberIds(deps.prisma, workspaceId, userId, deps.devStore),
    ]);
    teamReportUserIds = Array.from(new Set([...subtree.allSubtreeUserIds, ...ledTeam.memberUserIds]));
  }

  const inheritedHiddenTaskIds = await resolveInheritedHiddenTaskIds(deps, workspaceId, accessibleProjectIds);

  return {
    readScope,
    myDeptIds,
    myDeptSet: new Set(myDeptIds),
    teamReportUserIds,
    teamReportUserSet: new Set(teamReportUserIds),
    accessibleProjectIds,
    accessibleProjectSet: accessibleProjectIds ? new Set(accessibleProjectIds) : null,
    inheritedHiddenTaskIds,
    inheritedHiddenTaskSet: new Set(inheritedHiddenTaskIds),
  };
}

export const TASK_READ_PARENT_SELECT = {
  id: true,
  workspaceId: true,
  projectId: true,
  parentTaskId: true,
  createdBy: true,
  ownerId: true,
  departmentId: true,
  assignments: { select: { userId: true } },
  watchers: { select: { userId: true } },
  departments: { select: { departmentId: true } },
} as const;

function taskReadDenied(): ForbiddenException {
  return new ForbiddenException({ code: 'TASK_ACCESS_DENIED', message: 'You do not have permission to access this task.' });
}

/**
 * PHX-002: resolves the parent task whose project boundary a subtask inherits.
 *
 * Works for any caller projection: a fully loaded `parentTask`, only `parentTaskId`,
 * or bare scalar columns. Parent rows are always read scoped to the task's workspace.
 * Returns `null` when the task has no parent. Throws a generic denial when the parent
 * link exists but its context cannot be loaded, so the read fails closed.
 */
export async function resolveParentTaskForReadPolicy(
  deps: Pick<TaskReadPolicyDeps, 'prisma' | 'devStore'>,
  task: any,
): Promise<any | null> {
  const loadedParent = task?.parentTask && typeof task.parentTask === 'object' ? task.parentTask : null;

  let parentId: string | null | undefined =
    task.parentTaskId !== undefined ? task.parentTaskId : loadedParent?.id;

  if (parentId === undefined) {
    // Caller did not project the parent link: read it from storage, scoped to the workspace.
    const devRow = deps.devStore?.isDevModeActive?.() ? deps.devStore.tasks?.get(task.id) : undefined;
    if (devRow) {
      if (devRow.workspaceId !== task.workspaceId) throw taskReadDenied();
      parentId = devRow.parentTaskId ?? null;
    } else {
      if (!deps.prisma?.task?.findFirst || !task.id) return loadedParent;
      let row: { parentTaskId: string | null } | null = null;
      try {
        row = await deps.prisma.task.findFirst({
          where: { id: task.id, workspaceId: task.workspaceId },
          select: { parentTaskId: true },
        });
      } catch {
        throw taskReadDenied(); // lookup failure: parent context is unknown, fail closed
      }
      if (!row) return loadedParent;
      parentId = row.parentTaskId ?? null;
    }
  }

  if (!parentId) return null;

  if (
    loadedParent &&
    loadedParent.id === parentId &&
    loadedParent.projectId !== undefined &&
    loadedParent.workspaceId === task.workspaceId
  ) {
    return loadedParent;
  }

  if (deps.devStore?.isDevModeActive?.()) {
    const devParent = deps.devStore.tasks?.get(parentId);
    if (devParent) {
      if (devParent.workspaceId !== task.workspaceId) throw taskReadDenied();
      return {
        ...devParent,
        watchers: deps.devStore.taskWatchers?.get(parentId) || devParent.watchers || [],
      };
    }
  }

  if (!deps.prisma?.task?.findFirst) throw taskReadDenied();
  let parent: any = null;
  try {
    parent = await deps.prisma.task.findFirst({
      where: { id: parentId, workspaceId: task.workspaceId },
      select: TASK_READ_PARENT_SELECT,
    });
  } catch {
    throw taskReadDenied();
  }
  if (!parent) throw taskReadDenied();
  return parent;
}

/** Deeper nesting than the product allows (5 levels) means a broken chain. */
const MAX_ANCESTORS = 10;

/**
 * PHX-002: the projects of every task above the parent. A chain that is broken, too deep or runs in a circle has no
 * known context, so the read is refused.
 */
async function resolveHigherAncestorProjectIds(
  deps: Pick<TaskReadPolicyDeps, 'prisma' | 'devStore'>,
  task: { id?: string; workspaceId: string },
  parent: { id?: string; parentTaskId?: string | null },
): Promise<string[]> {
  if (!parent.id) throw taskReadDenied();
  const load = async (
    id: string,
  ): Promise<{ workspaceId: string; projectId?: string | null; parentTaskId?: string | null } | null> => {
    if (deps.devStore?.isDevModeActive?.()) {
      const row = deps.devStore.tasks?.get(id);
      if (row) return row;
    }
    if (typeof deps.prisma?.task?.findFirst !== 'function') throw taskReadDenied();
    return deps.prisma.task
      .findFirst({
        where: { id, workspaceId: task.workspaceId },
        select: { id: true, workspaceId: true, projectId: true, parentTaskId: true },
      })
      .catch(() => {
        throw taskReadDenied();
      });
  };
  const above = async (row: { id?: string; parentTaskId?: string | null }) => {
    if (row.parentTaskId !== undefined) return row.parentTaskId;
    const stored = await load(row.id!);
    if (!stored) throw taskReadDenied();
    return stored.parentTaskId ?? null;
  };

  const projects = new Set<string>();
  const seen = new Set<string | undefined>([task.id, parent.id]);
  let next = await above(parent);
  while (next) {
    if (seen.has(next) || seen.size > MAX_ANCESTORS) throw taskReadDenied();
    seen.add(next);
    const row = await load(next);
    if (!row || row.workspaceId !== task.workspaceId) throw taskReadDenied();
    if (row.projectId) projects.add(row.projectId);
    next = row.parentTaskId ?? null;
  }
  return [...projects];
}

/**
 * Enforces canonical read access on a single task (or subtask / sub-resource):
 * checks permission, project access on both task & parentTask, and effective scope.
 */
export async function assertTaskReadable(
  deps: TaskReadPolicyDeps,
  userId: string,
  taskInput: any,
  options?: {
    permission?: PermissionKey | string;
    allowDeleted?: boolean;
    errorCode?: string;
    errorMessage?: string;
  },
): Promise<void> {
  const permission = options?.permission || PermissionKey.TASK_READ;
  if (!deps.authz?.assertPermission) {
    throw new ForbiddenException({ code: 'TASK_ACCESS_DENIED', message: 'Authorization state unavailable.' });
  }

  await deps.authz.assertPermission(userId, permission, { workspaceId: taskInput.workspaceId });

  // PHX-002: inherit the parent project boundary regardless of caller projection or read scope.
  const parentTask = await resolveParentTaskForReadPolicy(deps, taskInput);
  const task = parentTask === null ? { ...taskInput, parentTask: null } : { ...taskInput, parentTask };

  const parentProjectId = task.parentTask?.projectId || null;
  if (task.projectId && deps.projectAccess?.assertProjectAction) {
    await deps.projectAccess.assertProjectAction(userId, task.projectId, 'view');
  }
  if (parentProjectId && parentProjectId !== task.projectId && deps.projectAccess?.assertProjectAction) {
    await deps.projectAccess.assertProjectAction(userId, parentProjectId, 'view');
  }
  if (parentTask && deps.projectAccess?.assertProjectAction) {
    for (const projectId of await resolveHigherAncestorProjectIds(deps, taskInput, parentTask)) {
      if (projectId === task.projectId || projectId === parentProjectId) continue;
      await deps.projectAccess.assertProjectAction(userId, projectId, 'view');
    }
  }

  const readScope = await resolveEffectivePermissionScope(deps.authz, userId, permission, task.workspaceId);
  if (readScope === PermissionScope.NO_ACCESS) {
    throw new ForbiddenException({
      code: options?.errorCode || 'TASK_ACCESS_DENIED',
      message: options?.errorMessage || 'You do not have permission to access this task.',
    });
  }

  let myDeptSet = new Set<string>();
  let teamReportUserSet = new Set<string>();
  if (readScope === PermissionScope.DEPARTMENT || readScope === PermissionScope.TEAM) {
    myDeptSet = new Set(await resolveActorDepartmentIds(deps, userId, task.workspaceId));
  }
  if (readScope === PermissionScope.TEAM) {
    const [subtree, ledTeam] = await Promise.all([
      resolvePrimaryReportSubtreeUserIds(deps.prisma, task.workspaceId, userId, deps.devStore),
      resolveLedWorkspaceTeamMemberIds(deps.prisma, task.workspaceId, userId, deps.devStore),
    ]);
    teamReportUserSet = new Set([...subtree.allSubtreeUserIds, ...ledTeam.memberUserIds]);
  }

  // Hydrate minimal relation fields if a caller loaded only scalar task columns
  let enrichedTask = task;
  const needsHydration =
    (readScope === PermissionScope.ASSIGNED ||
      readScope === PermissionScope.SELECTED_PROJECTS ||
      readScope === PermissionScope.DEPARTMENT ||
      readScope === PermissionScope.TEAM) &&
    task.assignments === undefined &&
    deps.prisma?.task?.findUnique;

  if (needsHydration && (!deps.devStore?.isDevModeActive() || !deps.devStore?.tasks.has(task.id))) {
    const fetched = await deps.prisma.task
      .findUnique({
        where: { id: task.id },
        select: {
          id: true,
          workspaceId: true,
          projectId: true,
          parentTaskId: true,
          createdBy: true,
          ownerId: true,
          departmentId: true,
          deletedAt: true,
          assignments: { select: { userId: true } },
          watchers: { select: { userId: true } },
          departments: { select: { departmentId: true } },
          parentTask: {
            select: {
              id: true,
              projectId: true,
              createdBy: true,
              ownerId: true,
              departmentId: true,
              assignments: { select: { userId: true } },
              watchers: { select: { userId: true } },
              departments: { select: { departmentId: true } },
            },
          },
        },
      })
      .catch(() => null);
    if (fetched) enrichedTask = { ...task, ...fetched };
  } else if (deps.devStore?.isDevModeActive() && deps.devStore.tasks.has(task.id) && enrichedTask.assignments === undefined) {
    const devRow = deps.devStore.tasks.get(task.id);
    if (devRow) {
      enrichedTask = {
        ...devRow,
        ...enrichedTask,
        watchers:
          enrichedTask.watchers ||
          deps.devStore.taskWatchers.get(task.id) ||
          [],
      };
    }
  }

  const eligible = isTaskEligibleForReadScope({
    task: enrichedTask,
    userId,
    readScope,
    myDeptSet,
    teamReportUserSet,
    accessibleProjectSet: null, // Checked above via assertProjectAction
    inheritedHiddenTaskSet: null,
    allowDeleted: options?.allowDeleted ?? false,
  });

  if (!eligible) {
    throw new ForbiddenException({
      code: options?.errorCode || 'TASK_ACCESS_DENIED',
      message: options?.errorMessage || 'You do not have permission to access this task.',
    });
  }
}
