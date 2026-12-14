import { ForbiddenException } from '@nestjs/common';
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
  allowDeleted?: boolean;
}): boolean {
  const {
    task,
    userId,
    readScope,
    myDeptSet,
    teamReportUserSet,
    accessibleProjectSet,
    allowDeleted = false,
  } = params;
  if (!task) return false;
  if (!allowDeleted && task.deletedAt) return false;

  // Enforce project boundary on both task and its parent task (subtask inheritance).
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

  return {
    readScope,
    myDeptIds,
    myDeptSet: new Set(myDeptIds),
    teamReportUserIds,
    teamReportUserSet: new Set(teamReportUserIds),
    accessibleProjectIds,
    accessibleProjectSet: accessibleProjectIds ? new Set(accessibleProjectIds) : null,
  };
}

export const TASK_READ_PARENT_SELECT = {
  id: true,
  workspaceId: true,
  projectId: true,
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
    allowDeleted: options?.allowDeleted ?? false,
  });

  if (!eligible) {
    throw new ForbiddenException({
      code: options?.errorCode || 'TASK_ACCESS_DENIED',
      message: options?.errorMessage || 'You do not have permission to access this task.',
    });
  }
}
