import { ForbiddenException } from '@nestjs/common';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  resolveLedWorkspaceTeamMemberIds,
  resolveManagedAndMemberDepartmentIds,
  resolvePrimaryReportSubtreeUserIds,
} from '../hierarchy-graph.helper';

/**
 * Resolves the list of workspace user IDs an actor may inspect/manage for HR/directory scopes.
 * Returns `null` when scope is unrestricted within the workspace (`ALL`).
 */
export async function resolveVisibleEmployeeUserIds(
  prisma: any,
  actorId: string,
  workspaceId: string,
  scope: PermissionScope,
  devStore?: DevFallbackStore,
): Promise<string[] | null> {
  if (scope === PermissionScope.ALL || scope === PermissionScope.SELECTED_PROJECTS) {
    return null;
  }
  if (scope === PermissionScope.NO_ACCESS) {
    return [];
  }
  if (scope === PermissionScope.OWN || scope === PermissionScope.ASSIGNED) {
    return [actorId];
  }

  const [reportSubtree, deptScope, ledTeam] = await Promise.all([
    resolvePrimaryReportSubtreeUserIds(prisma, workspaceId, actorId, devStore),
    resolveManagedAndMemberDepartmentIds(prisma, workspaceId, actorId, devStore),
    resolveLedWorkspaceTeamMemberIds(prisma, workspaceId, actorId, devStore),
  ]);

  const ids = new Set<string>([
    actorId,
    ...reportSubtree.allSubtreeUserIds,
    ...ledTeam.memberUserIds,
  ]);
  const managedDeptIds = deptScope.managedDepartmentIds;

  if (managedDeptIds.length > 0) {
    if (devStore?.isDevModeActive() && devStore.workspaces.has(workspaceId)) {
      for (const deptId of managedDeptIds) {
        for (const m of devStore.departmentMembers.get(deptId) || []) {
          if (m?.userId) ids.add(m.userId);
        }
      }
      for (const emp of devStore.employees.values()) {
        if (
          emp.workspaceId === workspaceId &&
          !emp.deletedAt &&
          emp.departmentId &&
          managedDeptIds.includes(emp.departmentId) &&
          emp.userId
        ) {
          ids.add(emp.userId);
        }
      }
    } else if (prisma) {
      const [dmRows, empRows, memRows] = await Promise.all([
        typeof prisma.departmentMember?.findMany === 'function'
          ? prisma.departmentMember
              .findMany({
                where: { departmentId: { in: managedDeptIds }, department: { workspaceId, deletedAt: null } },
                select: { userId: true },
              })
              .catch(() => [])
          : Promise.resolve([]),
        typeof prisma.employee?.findMany === 'function'
          ? prisma.employee
              .findMany({
                where: { workspaceId, deletedAt: null, departmentId: { in: managedDeptIds }, userId: { not: null } },
                select: { userId: true },
              })
              .catch(() => [])
          : Promise.resolve([]),
        typeof prisma.workspaceMembership?.findMany === 'function'
          ? prisma.workspaceMembership
              .findMany({
                where: { workspaceId, status: 'ACTIVE', departmentId: { in: managedDeptIds } },
                select: { userId: true },
              })
              .catch(() => [])
          : Promise.resolve([]),
      ]);
      for (const r of [...(dmRows || []), ...(empRows || []), ...(memRows || [])]) {
        if (r?.userId) ids.add(r.userId);
      }
    }
  }

  return Array.from(ids);
}

/** Intersects two nullable visible-user sets (`null` = unrestricted). */
export function intersectVisibleUserIds(a: string[] | null, b: string[] | null): string[] | null {
  if (a === null) return b;
  if (b === null) return a;
  const setB = new Set(b);
  return a.filter((id) => setB.has(id));
}

/**
 * Resolves Employee IDs visible to the actor (including account-less employees in managed departments/teams/subtrees).
 * Returns `null` when scope is unrestricted within the workspace (`ALL`).
 */
export async function resolveVisibleEmployeeIds(
  prisma: any,
  actorId: string,
  workspaceId: string,
  scope: PermissionScope,
  devStore?: DevFallbackStore,
): Promise<string[] | null> {
  if (scope === PermissionScope.ALL) {
    return null;
  }
  if (scope === PermissionScope.NO_ACCESS) {
    return [];
  }
  // A project scope names no employees, so it reaches only the person's own record
  if (scope === PermissionScope.OWN || scope === PermissionScope.ASSIGNED || scope === PermissionScope.SELECTED_PROJECTS) {
    if (!prisma?.employee?.findMany) return [];
    const own = await prisma.employee
      .findMany({
        where: { workspaceId, deletedAt: null, userId: actorId },
        select: { id: true },
      })
      .catch(() => []);
    return (own || []).map((e: any) => e.id);
  }

  const [visibleUserIds, deptScope] = await Promise.all([
    resolveVisibleEmployeeUserIds(prisma, actorId, workspaceId, scope, devStore),
    resolveManagedAndMemberDepartmentIds(prisma, workspaceId, actorId, devStore),
  ]);
  if (visibleUserIds === null) return null;

  const actorEmps = prisma?.employee?.findMany
    ? await prisma.employee
        .findMany({
          where: { workspaceId, deletedAt: null, userId: actorId },
          select: { id: true },
        })
        .catch(() => [])
    : [];
  const actorEmpIds = (actorEmps || []).map((e: any) => e.id);
  const managedDeptIds = deptScope.managedDepartmentIds;

  if (!prisma?.employee?.findMany) return [];
  const orConditions: any[] = [];
  if (visibleUserIds.length > 0) {
    orConditions.push({ userId: { in: visibleUserIds } });
  }
  if (managedDeptIds.length > 0) {
    orConditions.push({ departmentId: { in: managedDeptIds } });
  }
  if (actorEmpIds.length > 0) {
    orConditions.push({ primaryManagerEmployeeId: { in: actorEmpIds } });
    orConditions.push({ secondaryManagerEmployeeId: { in: actorEmpIds } });
  }
  if (orConditions.length === 0) return [];

  const matched = await prisma.employee
    .findMany({
      where: { workspaceId, deletedAt: null, OR: orConditions },
      select: { id: true },
    })
    .catch(() => []);
  return (matched || []).map((e: any) => e.id);
}

/** Throws ForbiddenException if `targetUserId` falls outside the actor's allowed employee scope. */
export function assertUserInVisibleScope(
  visibleUserIds: string[] | null,
  targetUserId: string | null | undefined,
  message = 'You cannot access records outside your authorized reporting or department scope.',
): void {
  if (visibleUserIds !== null && (!targetUserId || !visibleUserIds.includes(targetUserId))) {
    throw new ForbiddenException({
      code: 'EMPLOYEE_SCOPE_FORBIDDEN',
      message,
    });
  }
}
