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

/**
 * Enforces canonical read access on a single task (or subtask / sub-resource):
 * checks permission, project access on both task & parentTask, and effective scope.
 */
export async function assertTaskReadable(
  deps: TaskReadPolicyDeps,
  userId: string,
  task: any,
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

  await deps.authz.assertPermission(userId, permission, { workspaceId: task.workspaceId });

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
