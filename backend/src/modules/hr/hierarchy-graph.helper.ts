import { BadRequestException } from '@nestjs/common';
import { DevFallbackStore } from '../../core/database/dev-fallback.store';

export const MAX_HIERARCHY_DEPTH = 64;

export interface HierarchyFieldInventoryRow {
  field: string;
  authoritativeSource: string;
  legacyMirror: string;
  syncRule: string;
  conflictHandling: string;
}

/**
 * Canonical inventory of hierarchy and department fields across Workforce, HR, HRMS, and Approvals.
 */
export const HIERARCHY_FIELD_INVENTORY: readonly HierarchyFieldInventoryRow[] = [
  {
    field: 'WorkspaceMembership.reportingManagerId',
    authoritativeSource: 'Primary reporting manager User ID for login-backed workspace members',
    legacyMirror: 'Employee.reportingManagerId (+ Employee.primaryManagerEmployeeId when manager has Employee row)',
    syncRule: 'Every mutation locks org:<workspaceId> and updates membership, employee, and primaryManagerEmployeeId atomically.',
    conflictHandling: 'Runtime readers prefer active Employee.reportingManagerId over WorkspaceMembership.reportingManagerId; drift flagged by consistency report.',
  },
  {
    field: 'Employee.reportingManagerId',
    authoritativeSource: 'Legacy/HR user-ID mirror of primary reporting manager',
    legacyMirror: 'WorkspaceMembership.reportingManagerId',
    syncRule: 'Kept identical to WorkspaceMembership.reportingManagerId on HierarchyService, EmployeesService, HrmsEmployeesService, AccountProvisioningService, and InvitationsService writes.',
    conflictHandling: 'Consistency report flags mismatched pairs under contradictoryManagers without silent overwrite.',
  },
  {
    field: 'Employee.primaryManagerEmployeeId / secondaryManagerEmployeeId',
    authoritativeSource: 'Employee-record manager pointers supporting HRMS staff with or without login accounts',
    legacyMirror: 'Employee.reportingManagerId / WorkspaceMembership.reportingManagerId / EmployeeReportingRelationship (SECONDARY_MANAGER)',
    syncRule: 'Resolved inside workspace; when manager Employee has userId, user-ID fields stay synced bidirectionally.',
    conflictHandling: 'Contradictions with reportingManagerId or self/cycle/foreign links fail validation on write and surface in consistency report.',
  },
  {
    field: 'EmployeeReportingRelationship (SECONDARY_MANAGER | TEAM_LEAD)',
    authoritativeSource: 'Explicit non-primary managerial/team-lead relationships per (workspaceId, userId, type)',
    legacyMirror: 'Employee.secondaryManagerEmployeeId (for SECONDARY_MANAGER)',
    syncRule: 'Validated against active internal same-workspace members and full multi-edge cycle checks on every write.',
    conflictHandling: 'Secondary/team-lead edges do NOT grant transitive descendant access; approval & HRMS document rules map them explicitly.',
  },
  {
    field: 'WorkspaceMembership.departmentId & Employee.departmentId',
    authoritativeSource: 'Explicit primary department ID for a member/employee',
    legacyMirror: 'Synced into DepartmentMember row creation/update',
    syncRule: 'Primary department must belong to workspace, be active/non-deleted, and exist in DepartmentMember.',
    conflictHandling: 'No oldest-joinedAt fallback when a user belongs to multiple departments without primaryDepartmentId (returns single Dept only when count === 1, else null).',
  },
  {
    field: 'DepartmentMember',
    authoritativeSource: 'Authoritative membership & departmentRole (HEAD, MANAGER, MEMBER) across primary and additional departments',
    legacyMirror: 'None (many-to-many department membership)',
    syncRule: 'removeMember cleans primary departmentId pointers on WorkspaceMembership & Employee if matching and updates Department.managerId.',
    conflictHandling: 'Multi-department members without primaryDepartmentId are flagged as ambiguous in consistency report.',
  },
  {
    field: 'Department.managerId & DepartmentRoleAssignment',
    authoritativeSource: 'DepartmentRoleAssignment (HEAD, MANAGER, ASSISTANT_MANAGER, TEAM_LEAD, QUALITY_REVIEWER, BACKUP_APPROVER)',
    legacyMirror: 'Department.managerId (legacy single-head column synced from HEAD/MANAGER)',
    syncRule: 'saveDepartment & DepartmentsService keep Department.managerId and DepartmentMember roles aligned with HEAD/MANAGER roleAssignments.',
    conflictHandling: 'ApproverResolverService uses Department.managerId only when no explicit HEAD/MANAGER roleAssignments exist.',
  },
];

export interface HierarchyConsistencyReport {
  workspaceId: string;
  generatedAt: string;
  healthy: boolean;
  summary: {
    contradictoryManagers: number;
    selfLinks: number;
    inactiveOrForeignManagerRefs: number;
    invalidDepartmentRefs: number;
    duplicateOrAmbiguousEdges: number;
    reportingCycles: number;
    departmentCycles: number;
  };
  contradictoryManagers: Array<{
    userId: string | null;
    employeeId: string | null;
    membershipReportingManagerId: string | null;
    employeeReportingManagerId: string | null;
    primaryManagerEmployeeUserId: string | null;
  }>;
  selfLinks: Array<{ entityType: string; entityId: string; field: string }>;
  inactiveOrForeignManagerRefs: Array<{
    entityType: string;
    entityId: string;
    userId: string | null;
    field: string;
    targetId: string;
    reason: string;
  }>;
  invalidDepartmentRefs: Array<{
    entityType: string;
    entityId: string;
    departmentId: string | null;
    reason: string;
  }>;
  duplicateOrAmbiguousEdges: Array<{
    kind: string;
    userId: string | null;
    employeeId: string | null;
    details: string;
  }>;
  reportingCycles: Array<{ cyclePath: string[]; edgeKinds: string[] }>;
  departmentCycles: Array<{ cyclePath: string[] }>;
}

export interface ProposedReportingEdge {
  userId?: string | null;
  employeeId?: string | null;
  reportingManagerId?: string | null;
  secondaryManagerId?: string | null;
  teamLeadId?: string | null;
  primaryManagerEmployeeId?: string | null;
  secondaryManagerEmployeeId?: string | null;
}

export async function acquireHierarchyLock(db: any, workspaceId: string): Promise<void> {
  if (!db || typeof db.$executeRaw !== 'function' || !workspaceId) return;
  try {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`org:${workspaceId}`}))`;
  } catch {
    // Ignore cleanly on mocked unit tests without Postgres advisory lock support
  }
}

export function isActiveInternalMembershipRow(mem: any, now = new Date()): boolean {
  if (!mem) return false;
  if (mem.status !== 'ACTIVE') return false;
  if (mem.expiresAt && new Date(mem.expiresAt) <= now) return false;
  const mt = String(mem.memberType || '').toUpperCase();
  if (mt === 'GUEST' || mt === 'EXTERNAL_CLIENT') return false;
  if (mem.user) {
    if (mem.user.deletedAt) return false;
    if (mem.user.status && mem.user.status !== 'ACTIVE') return false;
    const at = String(mem.user.accountType || '').toUpperCase();
    if (at === 'EXTERNAL_CLIENT' || at === 'CLIENT_EXTERNAL') return false;
  }
  return true;
}

/**
 * Resolves the actor's canonical primary department consistently across HR, Tasks, and Approvals.
 * Never picks an arbitrary oldest department when multiple memberships exist without primaryDepartmentId.
 */
export async function resolvePrimaryDepartmentId(
  db: any,
  workspaceId: string,
  userId: string | null | undefined,
  devStore?: DevFallbackStore,
): Promise<string | null> {
  if (!userId || !workspaceId) return null;

  if (devStore?.isDevModeActive() && devStore.workspaces.has(workspaceId)) {
    const activeDeptIds = new Set<string>();
    for (const d of devStore.departments.values()) {
      if (d.workspaceId === workspaceId && !d.deletedAt && (!d.status || d.status === 'ACTIVE')) {
        activeDeptIds.add(d.id);
      }
    }
    const emp = Array.from(devStore.employees.values()).find(
      (e) => e.workspaceId === workspaceId && e.userId === userId && !e.deletedAt,
    );
    if (emp?.departmentId && activeDeptIds.has(emp.departmentId)) return emp.departmentId;
    const mem = devStore.getWorkspaceMembers(workspaceId).find((m) => m.userId === userId);
    if (mem?.departmentId && activeDeptIds.has(mem.departmentId)) return mem.departmentId;
    const memberDepts: string[] = [];
    for (const [deptId, rows] of devStore.departmentMembers.entries()) {
      if (activeDeptIds.has(deptId) && rows.some((r) => r.userId === userId)) {
        memberDepts.push(deptId);
      }
    }
    return memberDepts.length === 1 ? memberDepts[0] : null;
  }

  if (!db) return null;

  const [mem, emp, deptMembers] = await Promise.all([
    typeof db.workspaceMembership?.findUnique === 'function'
      ? db.workspaceMembership
          .findUnique({
            where: { workspaceId_userId: { workspaceId, userId } },
            select: { departmentId: true },
          })
          .catch(() => null)
      : Promise.resolve(null),
    typeof db.employee?.findFirst === 'function'
      ? db.employee
          .findFirst({
            where: { workspaceId, userId, deletedAt: null },
            select: { departmentId: true },
          })
          .catch(() => null)
      : Promise.resolve(null),
    typeof db.departmentMember?.findMany === 'function'
      ? db.departmentMember
          .findMany({
            where: { userId, department: { workspaceId, deletedAt: null } },
            select: { departmentId: true },
          })
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const candidates = [emp?.departmentId, mem?.departmentId].filter(Boolean) as string[];
  if (candidates.length > 0 && typeof db.department?.findFirst === 'function') {
    for (const deptId of candidates) {
      const active = await db.department
        .findFirst({
          where: { id: deptId, workspaceId, deletedAt: null },
          select: { id: true },
        })
        .catch(() => null);
      if (active) return active.id;
    }
  } else if (candidates.length > 0) {
    return candidates[0];
  }

  // Only return a fallback department when membership is unambiguous (exactly one department).
  const uniqueMemberDepts = Array.from(
    new Set((deptMembers || []).map((d: any) => d?.departmentId).filter(Boolean) as string[]),
  );
  return uniqueMemberDepts.length === 1 ? uniqueMemberDepts[0] : null;
}

/**
 * Expands root department IDs across child departments in the same workspace (cycle-safe, depth-bounded).
 */
export async function resolveDescendantDepartmentIds(
  db: any,
  workspaceId: string,
  rootDeptIds: string[],
  devStore?: DevFallbackStore,
): Promise<{ departmentIds: string[]; truncated: boolean }> {
  const roots = Array.from(new Set(rootDeptIds.filter(Boolean)));
  if (roots.length === 0) return { departmentIds: [], truncated: false };

  const childMap = new Map<string, string[]>();
  const validDepts = new Set<string>();

  if (devStore?.isDevModeActive() && devStore.workspaces.has(workspaceId)) {
    for (const d of devStore.departments.values()) {
      if (d.workspaceId !== workspaceId || d.deletedAt) continue;
      validDepts.add(d.id);
      if (d.parentDepartmentId) {
        const list = childMap.get(d.parentDepartmentId) || [];
        list.push(d.id);
        childMap.set(d.parentDepartmentId, list);
      }
    }
  } else if (typeof db?.department?.findMany === 'function') {
    const depts = await db.department
      .findMany({
        where: { workspaceId, deletedAt: null },
        select: { id: true, parentDepartmentId: true },
      })
      .catch(() => []);
    for (const d of depts || []) {
      validDepts.add(d.id);
      if (d.parentDepartmentId) {
        const list = childMap.get(d.parentDepartmentId) || [];
        list.push(d.id);
        childMap.set(d.parentDepartmentId, list);
      }
    }
  } else {
    return { departmentIds: roots, truncated: false };
  }

  const visited = new Set<string>();
  const queue: Array<{ id: string; depth: number }> = [];
  for (const r of roots) {
    if (!validDepts.size || validDepts.has(r)) {
      if (!visited.has(r)) {
        visited.add(r);
        queue.push({ id: r, depth: 1 });
      }
    }
  }

  let truncated = false;
  while (queue.length > 0) {
    const { id, depth } = queue.shift()!;
    if (depth >= MAX_HIERARCHY_DEPTH) {
      if ((childMap.get(id) || []).length > 0) truncated = true;
      continue;
    }
    for (const childId of childMap.get(id) || []) {
      if (!visited.has(childId)) {
        visited.add(childId);
        queue.push({ id: childId, depth: depth + 1 });
      }
    }
  }

  return { departmentIds: Array.from(visited), truncated };
}

/**
 * Resolves departments where the actor is a member vs manager/head/lead (expanded recursively into child sub-departments).
 */
export async function resolveManagedAndMemberDepartmentIds(
  db: any,
  workspaceId: string,
  actorId: string,
  devStore?: DevFallbackStore,
): Promise<{
  memberDepartmentIds: string[];
  managedDepartmentIds: string[];
  visibleDepartmentIds: string[];
  truncated: boolean;
}> {
  const memberSet = new Set<string>();
  const managedRootSet = new Set<string>();

  if (devStore?.isDevModeActive() && devStore.workspaces.has(workspaceId)) {
    for (const emp of devStore.employees.values()) {
      if (emp.workspaceId === workspaceId && emp.userId === actorId && !emp.deletedAt && emp.departmentId) {
        memberSet.add(emp.departmentId);
      }
    }
    const mem = devStore.getWorkspaceMembers(workspaceId).find((m) => m.userId === actorId);
    if (mem?.departmentId) memberSet.add(mem.departmentId);
    for (const [deptId, members] of devStore.departmentMembers.entries()) {
      const dept = devStore.departments.get(deptId);
      if (!dept || dept.workspaceId !== workspaceId || dept.deletedAt) continue;
      if (dept.managerId === actorId) managedRootSet.add(deptId);
      const hit = (members || []).find((m) => m.userId === actorId);
      if (hit) {
        memberSet.add(deptId);
        if (['HEAD', 'MANAGER', 'LEAD'].includes(String(hit.departmentRole || '').toUpperCase())) {
          managedRootSet.add(deptId);
        }
      }
    }
    for (const d of devStore.departments.values()) {
      if (d && d.workspaceId === workspaceId && !d.deletedAt && d.managerId === actorId) {
        managedRootSet.add(d.id);
      }
    }
  } else if (db) {
    const [dmRows, empRows, memRow, mgrDepts, roleAssigns] = await Promise.all([
      typeof db.departmentMember?.findMany === 'function'
        ? db.departmentMember
            .findMany({
              where: { userId: actorId, department: { workspaceId, deletedAt: null } },
              select: { departmentId: true, departmentRole: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof db.employee?.findMany === 'function'
        ? db.employee
            .findMany({
              where: { workspaceId, userId: actorId, deletedAt: null },
              select: { departmentId: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof db.workspaceMembership?.findUnique === 'function'
        ? db.workspaceMembership
            .findUnique({
              where: { workspaceId_userId: { workspaceId, userId: actorId } },
              select: { departmentId: true },
            })
            .catch(() => null)
        : Promise.resolve(null),
      typeof db.department?.findMany === 'function'
        ? db.department
            .findMany({
              where: { workspaceId, managerId: actorId, deletedAt: null },
              select: { id: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof db.departmentRoleAssignment?.findMany === 'function'
        ? db.departmentRoleAssignment
            .findMany({
              where: {
                workspaceId,
                userId: actorId,
                role: { in: ['HEAD', 'MANAGER', 'TEAM_LEAD'] },
                department: { deletedAt: null },
              },
              select: { departmentId: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    for (const e of empRows || []) if (e?.departmentId) memberSet.add(e.departmentId);
    if (memRow?.departmentId) memberSet.add(memRow.departmentId);
    for (const d of mgrDepts || []) if (d?.id) managedRootSet.add(d.id);
    for (const r of roleAssigns || []) {
      if (r?.departmentId) {
        memberSet.add(r.departmentId);
        managedRootSet.add(r.departmentId);
      }
    }
    for (const dm of dmRows || []) {
      if (!dm?.departmentId) continue;
      memberSet.add(dm.departmentId);
      if (['HEAD', 'MANAGER', 'LEAD'].includes(String(dm.departmentRole || '').toUpperCase())) {
        managedRootSet.add(dm.departmentId);
      }
    }
  }

  const expanded = await resolveDescendantDepartmentIds(db, workspaceId, Array.from(managedRootSet), devStore);
  const visibleSet = new Set<string>([...memberSet, ...expanded.departmentIds]);

  return {
    memberDepartmentIds: Array.from(memberSet),
    managedDepartmentIds: expanded.departmentIds,
    visibleDepartmentIds: Array.from(visibleSet),
    truncated: expanded.truncated,
  };
}

/**
 * Resolves canonical active primary reporting graph inside a workspace (`managerUserId -> Set<reportUserId>`).
 */
async function loadActivePrimaryReportAdjacency(
  db: any,
  workspaceId: string,
  devStore?: DevFallbackStore,
): Promise<{ childrenByManager: Map<string, Set<string>>; managerByUser: Map<string, string> }> {
  const childrenByManager = new Map<string, Set<string>>();
  const managerByUser = new Map<string, string>();
  const now = new Date();

  const addEdge = (reportUserId: string | null | undefined, managerUserId: string | null | undefined) => {
    if (!reportUserId || !managerUserId || reportUserId === managerUserId) return;
    managerByUser.set(reportUserId, managerUserId);
  };

  if (devStore?.isDevModeActive() && devStore.workspaces.has(workspaceId)) {
    const members = devStore.getWorkspaceMembers(workspaceId);
    const activeUsers = new Set<string>(
      members.filter((m) => isActiveInternalMembershipRow(m, now)).map((m) => m.userId),
    );
    for (const m of members) {
      if (activeUsers.has(m.userId) && m.reportingManagerId && activeUsers.has(m.reportingManagerId)) {
        addEdge(m.userId, m.reportingManagerId);
      }
    }
    for (const e of devStore.employees.values()) {
      if (e.workspaceId === workspaceId && !e.deletedAt && e.userId && activeUsers.has(e.userId)) {
        if (e.reportingManagerId && activeUsers.has(e.reportingManagerId)) {
          addEdge(e.userId, e.reportingManagerId);
        }
      }
    }
  } else if (db) {
    const [members, employees] = await Promise.all([
      typeof db.workspaceMembership?.findMany === 'function'
        ? db.workspaceMembership
            .findMany({
              where: { workspaceId },
              select: {
                userId: true,
                status: true,
                expiresAt: true,
                memberType: true,
                reportingManagerId: true,
              },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof db.employee?.findMany === 'function'
        ? db.employee
            .findMany({
              where: { workspaceId, deletedAt: null },
              select: {
                id: true,
                userId: true,
                reportingManagerId: true,
                primaryManagerEmployeeId: true,
              },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const hasMembershipList = Array.isArray(members) && members.length > 0;
    const activeUsers = new Set<string>(
      (members || []).filter((m: any) => isActiveInternalMembershipRow(m, now)).map((m: any) => m.userId),
    );
    const empById = new Map<string, any>((employees || []).map((e: any) => [e.id, e]));

    for (const m of members || []) {
      if (!activeUsers.has(m.userId)) continue;
      if (m.reportingManagerId && activeUsers.has(m.reportingManagerId)) {
        addEdge(m.userId, m.reportingManagerId);
      }
    }
    for (const e of employees || []) {
      if (!e.userId) continue;
      if (hasMembershipList && !activeUsers.has(e.userId)) continue;
      let mgrUserId = e.reportingManagerId || null;
      if (!mgrUserId && e.primaryManagerEmployeeId) {
        mgrUserId = empById.get(e.primaryManagerEmployeeId)?.userId || null;
      }
      if (mgrUserId && (!hasMembershipList || activeUsers.has(mgrUserId))) {
        addEdge(e.userId, mgrUserId);
      }
    }
  }

  for (const [reportId, mgrId] of managerByUser.entries()) {
    if (!childrenByManager.has(mgrId)) childrenByManager.set(mgrId, new Set());
    childrenByManager.get(mgrId)!.add(reportId);
  }

  return { childrenByManager, managerByUser };
}

/**
 * Traverses the approved primary reporting subtree (`A -> B -> C -> D`) downward from `actorId`.
 * Strictly follows active PRIMARY reporting edges; NEVER traverses SECONDARY_MANAGER or TEAM_LEAD.
 */
export async function resolvePrimaryReportSubtreeUserIds(
  db: any,
  workspaceId: string,
  actorId: string,
  devStore?: DevFallbackStore,
): Promise<{
  directReportIds: string[];
  indirectReportIds: string[];
  allSubtreeUserIds: string[];
  truncated: boolean;
}> {
  const { childrenByManager } = await loadActivePrimaryReportAdjacency(db, workspaceId, devStore);
  const direct = Array.from(childrenByManager.get(actorId) || []).filter((id) => id !== actorId);
  const visited = new Set<string>([actorId]);
  const indirect: string[] = [];
  const queue: Array<{ userId: string; depth: number }> = [];

  for (const id of direct) {
    if (!visited.has(id)) {
      visited.add(id);
      queue.push({ userId: id, depth: 1 });
    }
  }

  let truncated = false;
  while (queue.length > 0) {
    const { userId, depth } = queue.shift()!;
    const kids = childrenByManager.get(userId);
    if (!kids || kids.size === 0) continue;
    if (depth >= MAX_HIERARCHY_DEPTH) {
      truncated = true;
      continue;
    }
    for (const kid of kids) {
      if (!visited.has(kid)) {
        visited.add(kid);
        indirect.push(kid);
        queue.push({ userId: kid, depth: depth + 1 });
      }
    }
  }

  return {
    directReportIds: direct,
    indirectReportIds: indirect,
    allSubtreeUserIds: [...direct, ...indirect],
    truncated,
  };
}

/**
 * Traverses transitive Employee primary reporting subtree by `Employee.id` (including non-login employees).
 */
export async function resolvePrimaryEmployeeSubtreeIds(
  db: any,
  workspaceId: string,
  actorEmployeeId: string,
): Promise<string[]> {
  if (!db || !actorEmployeeId || typeof db.employee?.findMany !== 'function') return [];
  const rows = await db.employee
    .findMany({
      where: { workspaceId, deletedAt: null },
      select: { id: true, userId: true, primaryManagerEmployeeId: true, reportingManagerId: true },
    })
    .catch(() => []);
  const byUserId = new Map<string, string>();
  for (const r of rows || []) {
    if (r.userId) byUserId.set(r.userId, r.id);
  }
  const kidsByEmpId = new Map<string, Set<string>>();
  for (const r of rows || []) {
    const mgrEmpId =
      r.primaryManagerEmployeeId || (r.reportingManagerId ? byUserId.get(r.reportingManagerId) : undefined);
    if (!mgrEmpId || mgrEmpId === r.id) continue;
    if (!kidsByEmpId.has(mgrEmpId)) kidsByEmpId.set(mgrEmpId, new Set());
    kidsByEmpId.get(mgrEmpId)!.add(r.id);
  }

  const visited = new Set<string>([actorEmployeeId]);
  const out: string[] = [];
  const queue: Array<{ id: string; depth: number }> = [{ id: actorEmployeeId, depth: 0 }];
  while (queue.length > 0) {
    const { id, depth } = queue.shift()!;
    if (depth >= MAX_HIERARCHY_DEPTH) continue;
    for (const kid of kidsByEmpId.get(id) || []) {
      if (!visited.has(kid)) {
        visited.add(kid);
        out.push(kid);
        queue.push({ id: kid, depth: depth + 1 });
      }
    }
  }
  return out;
}

/**
 * Resolves all upstream ancestors (primary, secondary, and team-lead) of seed users for multi-hop cache invalidation.
 */
export async function resolveAncestorChainUserIds(
  db: any,
  workspaceId: string,
  seedUserIds: string[],
  devStore?: DevFallbackStore,
): Promise<string[]> {
  const seeds = Array.from(new Set(seedUserIds.filter(Boolean)));
  if (seeds.length === 0) return [];

  const managersByUser = new Map<string, Set<string>>();
  const addParent = (childId: string | null | undefined, parentId: string | null | undefined) => {
    if (!childId || !parentId || childId === parentId) return;
    if (!managersByUser.has(childId)) managersByUser.set(childId, new Set());
    managersByUser.get(childId)!.add(parentId);
  };

  if (devStore?.isDevModeActive() && devStore.workspaces.has(workspaceId)) {
    for (const m of devStore.getWorkspaceMembers(workspaceId)) {
      addParent(m.userId, m.reportingManagerId);
    }
    for (const e of devStore.employees.values()) {
      if (e.workspaceId === workspaceId && !e.deletedAt && e.userId) {
        addParent(e.userId, e.reportingManagerId);
      }
    }
  } else if (db) {
    const [members, employees, rels] = await Promise.all([
      typeof db.workspaceMembership?.findMany === 'function'
        ? db.workspaceMembership
            .findMany({
              where: { workspaceId, reportingManagerId: { not: null } },
              select: { userId: true, reportingManagerId: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof db.employee?.findMany === 'function'
        ? db.employee
            .findMany({
              where: { workspaceId, deletedAt: null },
              select: { id: true, userId: true, reportingManagerId: true, primaryManagerEmployeeId: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof db.employeeReportingRelationship?.findMany === 'function'
        ? db.employeeReportingRelationship
            .findMany({
              where: { workspaceId },
              select: { userId: true, managerUserId: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);
    const empById = new Map<string, any>((employees || []).map((e: any) => [e.id, e]));
    for (const m of members || []) addParent(m.userId, m.reportingManagerId);
    for (const e of employees || []) {
      if (e.userId) {
        addParent(e.userId, e.reportingManagerId);
        if (e.primaryManagerEmployeeId) {
          addParent(e.userId, empById.get(e.primaryManagerEmployeeId)?.userId);
        }
      }
    }
    for (const r of rels || []) addParent(r.userId, r.managerUserId);
  }

  const visited = new Set<string>(seeds);
  const queue: Array<{ userId: string; depth: number }> = seeds.map((userId) => ({ userId, depth: 0 }));
  while (queue.length > 0) {
    const { userId, depth } = queue.shift()!;
    if (depth >= MAX_HIERARCHY_DEPTH) continue;
    for (const parentId of managersByUser.get(userId) || []) {
      if (!visited.has(parentId)) {
        visited.add(parentId);
        queue.push({ userId: parentId, depth: depth + 1 });
      }
    }
  }
  return Array.from(visited);
}

/**
 * Validates all proposed reporting changes transactionally:
 * 1) Active same-workspace internal endpoints (no suspended/removed/external/foreign users or deleted employees)
 * 2) Rejects self-links & duplicate primary=secondary manager
 * 3) Prevents cycles across PRIMARY, SECONDARY_MANAGER, TEAM_LEAD, and Employee primary/secondary manager edges
 */
export async function assertValidReportingMutations(
  db: any,
  workspaceId: string,
  proposals: ProposedReportingEdge[],
  options?: { allowUnlinkedEmployeeManager?: boolean },
): Promise<void> {
  if (!proposals.length) return;
  const now = new Date();

  const candidateUserIds = new Set<string>();
  const candidateEmpIds = new Set<string>();
  for (const p of proposals) {
    if (p.userId) candidateUserIds.add(p.userId);
    if (p.reportingManagerId) candidateUserIds.add(p.reportingManagerId);
    if (p.secondaryManagerId) candidateUserIds.add(p.secondaryManagerId);
    if (p.teamLeadId) candidateUserIds.add(p.teamLeadId);
    if (p.employeeId) candidateEmpIds.add(p.employeeId);
    if (p.primaryManagerEmployeeId) candidateEmpIds.add(p.primaryManagerEmployeeId);
    if (p.secondaryManagerEmployeeId) candidateEmpIds.add(p.secondaryManagerEmployeeId);
  }

  const [memberships, employees, relRows] = await Promise.all([
    typeof db?.workspaceMembership?.findMany === 'function'
      ? db.workspaceMembership.findMany({
          where: { workspaceId },
          select: {
            userId: true,
            status: true,
            expiresAt: true,
            memberType: true,
            reportingManagerId: true,
            user: { select: { deletedAt: true, status: true, accountType: true } },
          },
        })
      : Promise.resolve([]),
    typeof db?.employee?.findMany === 'function'
      ? db.employee.findMany({
          where: { workspaceId, deletedAt: null },
          select: {
            id: true,
            userId: true,
            status: true,
            reportingManagerId: true,
            primaryManagerEmployeeId: true,
            secondaryManagerEmployeeId: true,
          },
        })
      : Promise.resolve([]),
    typeof db?.employeeReportingRelationship?.findMany === 'function'
      ? db.employeeReportingRelationship.findMany({
          where: { workspaceId },
          select: { userId: true, managerUserId: true, type: true },
        })
      : Promise.resolve([]),
  ]);

  const memByUser = new Map<string, any>((memberships || []).map((m: any) => [m.userId, m]));
  const empById = new Map<string, any>((employees || []).map((e: any) => [e.id, e]));
  const empByUserId = new Map<string, any>();
  for (const e of employees || []) if (e.userId) empByUserId.set(e.userId, e);

  // Build mutable edge overlays keyed by node (`U:${userId}` and `E:${employeeId}`)
  const userPrimary = new Map<string, string>();
  const userSecondary = new Map<string, string>();
  const userTeamLead = new Map<string, string>();
  const empPrimary = new Map<string, string>();
  const empSecondary = new Map<string, string>();

  for (const m of memberships || []) {
    if (m.reportingManagerId) userPrimary.set(m.userId, m.reportingManagerId);
  }
  for (const e of employees || []) {
    if (e.userId && e.reportingManagerId) userPrimary.set(e.userId, e.reportingManagerId);
    if (e.primaryManagerEmployeeId) empPrimary.set(e.id, e.primaryManagerEmployeeId);
    if (e.secondaryManagerEmployeeId) empSecondary.set(e.id, e.secondaryManagerEmployeeId);
  }
  for (const r of relRows || []) {
    if (r.type === 'SECONDARY_MANAGER') userSecondary.set(r.userId, r.managerUserId);
    if (r.type === 'TEAM_LEAD') userTeamLead.set(r.userId, r.managerUserId);
  }

  const assertActiveWorkspaceMember = (uid: string) => {
    const m = memByUser.get(uid);
    if (!m || !isActiveInternalMembershipRow(m, now)) {
      throw new BadRequestException({
        code: 'MEMBER_NOT_ACTIVE',
        message: 'Reporting managers and targets must be active internal members of this workspace.',
      });
    }
  };

  const assertActiveWorkspaceEmployee = (eid: string) => {
    const e = empById.get(eid);
    if (!e || ['RESIGNED', 'TERMINATED', 'DEACTIVATED'].includes(String(e.status || '').toUpperCase())) {
      throw new BadRequestException({
        code: 'MANAGER_NOT_ACTIVE',
        message: 'Manager employee record does not exist or is inactive in this workspace.',
      });
    }
    if (e.userId && memByUser.has(e.userId)) {
      const m = memByUser.get(e.userId);
      if (!isActiveInternalMembershipRow(m, now)) {
        throw new BadRequestException({
          code: 'MEMBER_NOT_ACTIVE',
          message: 'Reporting managers must have an active workspace membership.',
        });
      }
    }
    return e;
  };

  for (const p of proposals) {
    const subjectUserId = p.userId || (p.employeeId ? empById.get(p.employeeId)?.userId : null) || null;
    const subjectEmpId = p.employeeId || (p.userId ? empByUserId.get(p.userId)?.id : null) || null;

    // Validate employee-level primary/secondary IDs
    let resolvedPrimaryUser = p.reportingManagerId;
    if (p.primaryManagerEmployeeId !== undefined) {
      if (p.primaryManagerEmployeeId === null) {
        if (subjectEmpId) empPrimary.delete(subjectEmpId);
        if (resolvedPrimaryUser === undefined) resolvedPrimaryUser = null;
      } else {
        if (subjectEmpId && p.primaryManagerEmployeeId === subjectEmpId) {
          throw new BadRequestException({ code: 'SELF_REPORTING', message: 'An employee cannot report to themselves.' });
        }
        const mgrEmp = assertActiveWorkspaceEmployee(p.primaryManagerEmployeeId);
        if (subjectEmpId) empPrimary.set(subjectEmpId, p.primaryManagerEmployeeId);
        if (resolvedPrimaryUser === undefined && mgrEmp.userId) {
          resolvedPrimaryUser = mgrEmp.userId;
        } else if (!mgrEmp.userId && !options?.allowUnlinkedEmployeeManager) {
          throw new BadRequestException({
            code: 'MANAGER_NOT_ACTIVE',
            message: 'Primary reporting manager does not have an active workspace login.',
          });
        }
      }
    }

    let resolvedSecondaryUser = p.secondaryManagerId;
    if (p.secondaryManagerEmployeeId !== undefined) {
      if (p.secondaryManagerEmployeeId === null) {
        if (subjectEmpId) empSecondary.delete(subjectEmpId);
        if (resolvedSecondaryUser === undefined) resolvedSecondaryUser = null;
      } else {
        if (subjectEmpId && p.secondaryManagerEmployeeId === subjectEmpId) {
          throw new BadRequestException({ code: 'SELF_REPORTING', message: 'An employee cannot be their own secondary manager.' });
        }
        const secEmp = assertActiveWorkspaceEmployee(p.secondaryManagerEmployeeId);
        if (subjectEmpId) empSecondary.set(subjectEmpId, p.secondaryManagerEmployeeId);
        if (resolvedSecondaryUser === undefined && secEmp.userId) {
          resolvedSecondaryUser = secEmp.userId;
        }
      }
    }

    // Validate user-level primary, secondary, team lead
    if (resolvedPrimaryUser !== undefined) {
      if (resolvedPrimaryUser === null) {
        if (subjectUserId) userPrimary.delete(subjectUserId);
      } else {
        if (subjectUserId && resolvedPrimaryUser === subjectUserId) {
          throw new BadRequestException({ code: 'SELF_REPORTING', message: 'A person cannot report to themselves.' });
        }
        assertActiveWorkspaceMember(resolvedPrimaryUser);
        if (subjectUserId) userPrimary.set(subjectUserId, resolvedPrimaryUser);
      }
    }

    if (resolvedSecondaryUser !== undefined) {
      if (resolvedSecondaryUser === null) {
        if (subjectUserId) userSecondary.delete(subjectUserId);
      } else {
        if (subjectUserId && resolvedSecondaryUser === subjectUserId) {
          throw new BadRequestException({ code: 'SELF_REPORTING', message: 'A person cannot report to themselves.' });
        }
        assertActiveWorkspaceMember(resolvedSecondaryUser);
        if (subjectUserId) userSecondary.set(subjectUserId, resolvedSecondaryUser);
      }
    }

    if (p.teamLeadId !== undefined) {
      if (p.teamLeadId === null) {
        if (subjectUserId) userTeamLead.delete(subjectUserId);
      } else {
        if (subjectUserId && p.teamLeadId === subjectUserId) {
          throw new BadRequestException({ code: 'SELF_REPORTING', message: 'A person cannot be their own team lead.' });
        }
        assertActiveWorkspaceMember(p.teamLeadId);
        if (subjectUserId) userTeamLead.set(subjectUserId, p.teamLeadId);
      }
    }

    const effUserPrimary = subjectUserId ? userPrimary.get(subjectUserId) : resolvedPrimaryUser;
    const effUserSecondary = subjectUserId ? userSecondary.get(subjectUserId) : resolvedSecondaryUser;
    if (effUserPrimary && effUserSecondary && effUserPrimary === effUserSecondary) {
      throw new BadRequestException({
        code: 'SAME_MANAGER',
        message: 'The secondary reporting manager must differ from the primary reporting manager.',
      });
    }
    const effEmpPrimary = subjectEmpId ? empPrimary.get(subjectEmpId) : p.primaryManagerEmployeeId;
    const effEmpSecondary = subjectEmpId ? empSecondary.get(subjectEmpId) : p.secondaryManagerEmployeeId;
    if (effEmpPrimary && effEmpSecondary && effEmpPrimary === effEmpSecondary) {
      throw new BadRequestException({
        code: 'SAME_MANAGER',
        message: 'Secondary manager must be different from primary manager.',
      });
    }
  }

  // Construct unified directed adjacency map across BOTH user nodes and employee nodes
  // bridging userId <-> employeeId cleanly so mixed user/employee/secondary/team-lead cycles cannot exist!
  const adj = new Map<string, Set<string>>();
  const addAdj = (from: string, to: string | null | undefined) => {
    if (!to) return;
    if (!adj.has(from)) adj.set(from, new Set());
    adj.get(from)!.add(to);
  };

  const canonicalUserNode = (uid: string) => `U:${uid}`;
  const canonicalEmpNode = (eid: string) => {
    const e = empById.get(eid);
    return e?.userId ? canonicalUserNode(e.userId) : `E:${eid}`;
  };

  for (const [uid, mgr] of userPrimary.entries()) addAdj(canonicalUserNode(uid), canonicalUserNode(mgr));
  for (const [uid, mgr] of userSecondary.entries()) addAdj(canonicalUserNode(uid), canonicalUserNode(mgr));
  for (const [uid, mgr] of userTeamLead.entries()) addAdj(canonicalUserNode(uid), canonicalUserNode(mgr));
  for (const [eid, mgrEid] of empPrimary.entries()) addAdj(canonicalEmpNode(eid), canonicalEmpNode(mgrEid));
  for (const [eid, mgrEid] of empSecondary.entries()) addAdj(canonicalEmpNode(eid), canonicalEmpNode(mgrEid));

  // Verify no cycle reachable from any modified node
  const checkCycleFrom = (startNode: string) => {
    const stack: Array<{ node: string; path: Set<string> }> = [{ node: startNode, path: new Set([startNode]) }];
    const visitedSafe = new Set<string>();
    while (stack.length > 0) {
      const { node, path } = stack.pop()!;
      for (const next of adj.get(node) || []) {
        if (next === startNode || path.has(next)) {
          throw new BadRequestException({
            code: 'CIRCULAR_REPORTING',
            message: 'This reporting assignment creates a direct or multi-edge circular reporting chain.',
          });
        }
        if (!visitedSafe.has(next)) {
          const nextPath = new Set(path);
          nextPath.add(next);
          stack.push({ node: next, path: nextPath });
        }
      }
      visitedSafe.add(node);
    }
  };

  for (const p of proposals) {
    const startNodes = new Set<string>();
    if (p.userId) startNodes.add(canonicalUserNode(p.userId));
    if (p.employeeId) startNodes.add(canonicalEmpNode(p.employeeId));
    for (const s of startNodes) {
      checkCycleFrom(s);
    }
  }
}

/**
 * Generates a read-only hierarchy & department consistency report inside a workspace.
 * Never mutates records and explicitly flags ambiguous cases for manual reconciliation.
 */
export async function generateHierarchyConsistencyReport(
  db: any,
  workspaceId: string,
): Promise<HierarchyConsistencyReport> {
  const [memberships, employees, relRows, departments, deptMembers] = await Promise.all([
    db.workspaceMembership.findMany({
      where: { workspaceId },
      select: {
        id: true,
        userId: true,
        status: true,
        expiresAt: true,
        memberType: true,
        departmentId: true,
        reportingManagerId: true,
        user: { select: { deletedAt: true, status: true, accountType: true } },
      },
    }),
    db.employee.findMany({
      where: { workspaceId, deletedAt: null },
      select: {
        id: true,
        userId: true,
        status: true,
        departmentId: true,
        reportingManagerId: true,
        primaryManagerEmployeeId: true,
        secondaryManagerEmployeeId: true,
      },
    }),
    db.employeeReportingRelationship.findMany({
      where: { workspaceId },
      select: { id: true, userId: true, managerUserId: true, type: true },
    }),
    db.department.findMany({
      where: { workspaceId },
      select: {
        id: true,
        workspaceId: true,
        parentDepartmentId: true,
        managerId: true,
        status: true,
        deletedAt: true,
      },
    }),
    db.departmentMember.findMany({
      where: { department: { workspaceId } },
      select: { departmentId: true, userId: true },
    }),
  ]);

  const now = new Date();
  const memByUser = new Map<string, any>(memberships.map((m: any) => [m.userId, m]));
  const empById = new Map<string, any>(employees.map((e: any) => [e.id, e]));
  const empByUser = new Map<string, any>();
  for (const e of employees) if (e.userId) empByUser.set(e.userId, e);
  const deptById = new Map<string, any>(departments.map((d: any) => [d.id, d]));

  const deptMemberPairs = new Set<string>(deptMembers.map((dm: any) => `${dm.userId}:${dm.departmentId}`));
  const deptsPerUser = new Map<string, string[]>();
  for (const dm of deptMembers) {
    const d = deptById.get(dm.departmentId);
    if (!d || d.deletedAt) continue;
    const list = deptsPerUser.get(dm.userId) || [];
    list.push(dm.departmentId);
    deptsPerUser.set(dm.userId, list);
  }

  const contradictoryManagers: HierarchyConsistencyReport['contradictoryManagers'] = [];
  const selfLinks: HierarchyConsistencyReport['selfLinks'] = [];
  const inactiveOrForeignManagerRefs: HierarchyConsistencyReport['inactiveOrForeignManagerRefs'] = [];
  const invalidDepartmentRefs: HierarchyConsistencyReport['invalidDepartmentRefs'] = [];
  const duplicateOrAmbiguousEdges: HierarchyConsistencyReport['duplicateOrAmbiguousEdges'] = [];
  const reportingCycles: HierarchyConsistencyReport['reportingCycles'] = [];
  const departmentCycles: HierarchyConsistencyReport['departmentCycles'] = [];

  for (const m of memberships) {
    const emp = empByUser.get(m.userId);
    const mgrEmpUser = emp?.primaryManagerEmployeeId ? empById.get(emp.primaryManagerEmployeeId)?.userId || null : null;

    if (m.reportingManagerId && m.reportingManagerId === m.userId) {
      selfLinks.push({ entityType: 'WorkspaceMembership', entityId: m.id, field: 'reportingManagerId' });
    }
    if (m.reportingManagerId) {
      const mgrMem = memByUser.get(m.reportingManagerId);
      if (!mgrMem) {
        inactiveOrForeignManagerRefs.push({
          entityType: 'WorkspaceMembership',
          entityId: m.id,
          userId: m.userId,
          field: 'reportingManagerId',
          targetId: m.reportingManagerId,
          reason: 'Manager has no membership in this workspace',
        });
      } else if (!isActiveInternalMembershipRow(mgrMem, now)) {
        inactiveOrForeignManagerRefs.push({
          entityType: 'WorkspaceMembership',
          entityId: m.id,
          userId: m.userId,
          field: 'reportingManagerId',
          targetId: m.reportingManagerId,
          reason: `Manager membership is non-active or restricted (${mgrMem.status}/${mgrMem.memberType})`,
        });
      }
    }

    if (
      emp &&
      ((m.reportingManagerId && emp.reportingManagerId && m.reportingManagerId !== emp.reportingManagerId) ||
        Boolean(m.reportingManagerId) !== Boolean(emp.reportingManagerId) ||
        (mgrEmpUser && (m.reportingManagerId || emp.reportingManagerId) && mgrEmpUser !== (m.reportingManagerId || emp.reportingManagerId)))
    ) {
      contradictoryManagers.push({
        userId: m.userId,
        employeeId: emp.id,
        membershipReportingManagerId: m.reportingManagerId || null,
        employeeReportingManagerId: emp.reportingManagerId || null,
        primaryManagerEmployeeUserId: mgrEmpUser,
      });
    }

    if (m.departmentId) {
      const dept = deptById.get(m.departmentId);
      if (!dept || dept.deletedAt || dept.status !== 'ACTIVE') {
        invalidDepartmentRefs.push({
          entityType: 'WorkspaceMembership',
          entityId: m.id,
          departmentId: m.departmentId,
          reason: 'Primary department does not exist, is deleted, or is not ACTIVE in this workspace',
        });
      } else if (!deptMemberPairs.has(`${m.userId}:${m.departmentId}`)) {
        invalidDepartmentRefs.push({
          entityType: 'WorkspaceMembership',
          entityId: m.id,
          departmentId: m.departmentId,
          reason: 'Primary department lacks corresponding DepartmentMember row',
        });
      }
    } else if ((deptsPerUser.get(m.userId) || []).length > 1) {
      duplicateOrAmbiguousEdges.push({
        kind: 'AMBIGUOUS_PRIMARY_DEPARTMENT',
        userId: m.userId,
        employeeId: emp?.id || null,
        details: `Member belongs to ${(deptsPerUser.get(m.userId) || []).length} departments without primaryDepartmentId set.`,
      });
    }

    if (emp && (m.departmentId || null) !== (emp.departmentId || null)) {
      invalidDepartmentRefs.push({
        entityType: 'Employee',
        entityId: emp.id,
        departmentId: emp.departmentId || null,
        reason: `Employee.departmentId (${emp.departmentId || 'null'}) differs from WorkspaceMembership.departmentId (${m.departmentId || 'null'})`,
      });
    }
  }

  for (const emp of employees) {
    if (emp.userId && emp.reportingManagerId === emp.userId) {
      selfLinks.push({ entityType: 'Employee', entityId: emp.id, field: 'reportingManagerId' });
    }
    if (emp.primaryManagerEmployeeId === emp.id) {
      selfLinks.push({ entityType: 'Employee', entityId: emp.id, field: 'primaryManagerEmployeeId' });
    }
    if (emp.secondaryManagerEmployeeId === emp.id) {
      selfLinks.push({ entityType: 'Employee', entityId: emp.id, field: 'secondaryManagerEmployeeId' });
    }
    if (emp.primaryManagerEmployeeId && !empById.has(emp.primaryManagerEmployeeId)) {
      inactiveOrForeignManagerRefs.push({
        entityType: 'Employee',
        entityId: emp.id,
        userId: emp.userId,
        field: 'primaryManagerEmployeeId',
        targetId: emp.primaryManagerEmployeeId,
        reason: 'Referenced primaryManagerEmployeeId missing or in another workspace',
      });
    }
    if (emp.secondaryManagerEmployeeId && !empById.has(emp.secondaryManagerEmployeeId)) {
      inactiveOrForeignManagerRefs.push({
        entityType: 'Employee',
        entityId: emp.id,
        userId: emp.userId,
        field: 'secondaryManagerEmployeeId',
        targetId: emp.secondaryManagerEmployeeId,
        reason: 'Referenced secondaryManagerEmployeeId missing or in another workspace',
      });
    }
    if (emp.primaryManagerEmployeeId && emp.secondaryManagerEmployeeId && emp.primaryManagerEmployeeId === emp.secondaryManagerEmployeeId) {
      duplicateOrAmbiguousEdges.push({
        kind: 'DUPLICATE_PRIMARY_SECONDARY_EMPLOYEE_MANAGER',
        userId: emp.userId,
        employeeId: emp.id,
        details: 'primaryManagerEmployeeId equals secondaryManagerEmployeeId',
      });
    }
  }

  for (const r of relRows) {
    if (r.userId === r.managerUserId) {
      selfLinks.push({ entityType: 'EmployeeReportingRelationship', entityId: r.id, field: r.type });
    }
    const mgrMem = memByUser.get(r.managerUserId);
    if (!mgrMem || !isActiveInternalMembershipRow(mgrMem, now)) {
      inactiveOrForeignManagerRefs.push({
        entityType: 'EmployeeReportingRelationship',
        entityId: r.id,
        userId: r.userId,
        field: r.type,
        targetId: r.managerUserId,
        reason: 'Relationship manager is missing, inactive, or restricted in this workspace',
      });
    }
    const mem = memByUser.get(r.userId);
    const emp = empByUser.get(r.userId);
    const primaryUid = emp?.reportingManagerId || mem?.reportingManagerId;
    if (r.type === 'SECONDARY_MANAGER' && primaryUid && primaryUid === r.managerUserId) {
      duplicateOrAmbiguousEdges.push({
        kind: 'DUPLICATE_PRIMARY_SECONDARY_MANAGER',
        userId: r.userId,
        employeeId: emp?.id || null,
        details: 'SECONDARY_MANAGER duplicates primary reportingManagerId',
      });
    }
  }

  // Department parent & cycle checks
  const activeDepts = departments.filter((d: any) => !d.deletedAt);
  const activeDeptSet = new Set(activeDepts.map((d: any) => d.id));
  for (const d of activeDepts) {
    if (d.parentDepartmentId === d.id) {
      selfLinks.push({ entityType: 'Department', entityId: d.id, field: 'parentDepartmentId' });
    } else if (d.parentDepartmentId && !activeDeptSet.has(d.parentDepartmentId)) {
      invalidDepartmentRefs.push({
        entityType: 'Department',
        entityId: d.id,
        departmentId: d.parentDepartmentId,
        reason: 'parentDepartmentId missing, deleted, or in a foreign workspace',
      });
    } else if (d.parentDepartmentId) {
      const parentDept = deptById.get(d.parentDepartmentId);
      if (parentDept && d.status === 'ACTIVE' && parentDept.status !== 'ACTIVE') {
        invalidDepartmentRefs.push({
          entityType: 'Department',
          entityId: d.id,
          departmentId: d.parentDepartmentId,
          reason: `ACTIVE department references ${parentDept.status} parent department`,
        });
      }
    }
    if (d.managerId) {
      const mgrMem = memByUser.get(d.managerId);
      if (!mgrMem || !isActiveInternalMembershipRow(mgrMem, now)) {
        inactiveOrForeignManagerRefs.push({
          entityType: 'Department',
          entityId: d.id,
          userId: null,
          field: 'managerId',
          targetId: d.managerId,
          reason: 'Department manager is not an active internal workspace member',
        });
      }
    }
  }

  const deptSeenCycles = new Set<string>();
  for (const d of activeDepts) {
    const visited = new Set<string>();
    const path: string[] = [];
    for (let cur: string | null = d.id; cur; ) {
      if (visited.has(cur)) {
        const idx = path.indexOf(cur);
        const cyc = path.slice(idx);
        const key = [...cyc].sort().join('|');
        if (!deptSeenCycles.has(key)) {
          deptSeenCycles.add(key);
          departmentCycles.push({ cyclePath: [...cyc, cur] });
        }
        break;
      }
      visited.add(cur);
      path.push(cur);
      cur = deptById.get(cur)?.parentDepartmentId || null;
    }
  }

  // Multi-edge reporting cycle scan across primary, secondary, and team-lead edges
  const graph = new Map<string, Array<{ to: string; kind: string }>>();
  const pushGraph = (from: string, to: string, kind: string) => {
    if (!from || !to) return;
    const list = graph.get(from) || [];
    list.push({ to, kind });
    graph.set(from, list);
  };
  for (const m of memberships) if (m.reportingManagerId) pushGraph(m.userId, m.reportingManagerId, 'PRIMARY_MEM');
  for (const e of employees) if (e.userId && e.reportingManagerId) pushGraph(e.userId, e.reportingManagerId, 'PRIMARY_EMP');
  for (const r of relRows) pushGraph(r.userId, r.managerUserId, r.type);

  const seenRepCycles = new Set<string>();
  for (const start of graph.keys()) {
    const dfs = (cur: string, path: string[], edgeKinds: string[], onStack: Set<string>) => {
      for (const edge of graph.get(cur) || []) {
        if (onStack.has(edge.to)) {
          const idx = path.indexOf(edge.to);
          const cyc = [...path.slice(idx), edge.to];
          const kinds = [...edgeKinds.slice(idx), edge.kind];
          const key = [...cyc].sort().join('|');
          if (!seenRepCycles.has(key)) {
            seenRepCycles.add(key);
            reportingCycles.push({ cyclePath: cyc, edgeKinds: kinds });
          }
          continue;
        }
        if (path.length < MAX_HIERARCHY_DEPTH) {
          onStack.add(edge.to);
          dfs(edge.to, [...path, edge.to], [...edgeKinds, edge.kind], onStack);
          onStack.delete(edge.to);
        }
      }
    };
    dfs(start, [start], [], new Set([start]));
  }

  const summary = {
    contradictoryManagers: contradictoryManagers.length,
    selfLinks: selfLinks.length,
    inactiveOrForeignManagerRefs: inactiveOrForeignManagerRefs.length,
    invalidDepartmentRefs: invalidDepartmentRefs.length,
    duplicateOrAmbiguousEdges: duplicateOrAmbiguousEdges.length,
    reportingCycles: reportingCycles.length,
    departmentCycles: departmentCycles.length,
  };

  return {
    workspaceId,
    generatedAt: new Date().toISOString(),
    healthy: Object.values(summary).every((v) => v === 0),
    summary,
    contradictoryManagers,
    selfLinks,
    inactiveOrForeignManagerRefs,
    invalidDepartmentRefs,
    duplicateOrAmbiguousEdges,
    reportingCycles,
    departmentCycles,
  };
}

/**
 * Canonical matrix documenting how TEAM, DEPARTMENT, led Workspace Team, and reporting edges
 * resolve across every backend module (Prompt 6 — HIER-009).
 */
export interface ScopePolicyMatrixRow {
  domain: string;
  teamScopeIncludes: string;
  departmentScopeIncludes: string;
  excludesByDesign: string;
}

export const TEAM_AND_DEPARTMENT_SCOPE_MATRIX: readonly ScopePolicyMatrixRow[] = [
  {
    domain: 'Tasks (Read / Query / List / Activity)',
    teamScopeIncludes:
      'Self + transitive active PRIMARY reporting descendants + active internal members of workspace-linked Team(s) led by actor + active members of led department subtrees',
    departmentScopeIncludes:
      'Self + member & led department subtrees + transitive active PRIMARY reporting descendants',
    excludesByDesign:
      'Unmapped org-only teams (workspaceId = null), foreign workspaces, peer non-led teams in same dept, SECONDARY_MANAGER/TEAM_LEAD non-primary subtrees, PRIVATE/RESTRICTED projects without access',
  },
  {
    domain: 'HR & HRMS Directory / Documents / Attendance',
    teamScopeIncludes:
      'Self + transitive active PRIMARY reporting descendants + active internal members of workspace-linked Team(s) led by actor + led department subtrees',
    departmentScopeIncludes:
      'Self + transitive PRIMARY reporting descendants + led department subtrees',
    excludesByDesign:
      'Unmapped org-only teams (workspaceId = null), non-led sibling teams in the same department, foreign workspace employees',
  },
  {
    domain: 'Workload & Capacity',
    teamScopeIncludes:
      'Self + managedTeamScope (transitive PRIMARY reports + led workspace Team members) + led department members',
    departmentScopeIncludes:
      'Self + managedTeamScope + led department subtrees',
    excludesByDesign:
      'Unmapped org-only teams and inactive/GUEST/EXTERNAL_CLIENT accounts',
  },
  {
    domain: 'Dashboards & Reports (Scope & QueryEngine)',
    teamScopeIncludes:
      'Self + transitive PRIMARY reports + led workspace Team members + led department subtrees',
    departmentScopeIncludes:
      'Self + transitive PRIMARY reports + member & led department subtrees',
    excludesByDesign:
      'Unmapped org-only teams, EXTERNAL_CLIENT accounts, and inaccessible projects',
  },
  {
    domain: 'Notifications & Approvals (Deterministic Actors)',
    teamScopeIncludes:
      'SELECTED_TEAMS / TEAM_LEADERS resolve ONLY active teams linked to params.workspaceId; APPROVAL REPORTING_MANAGER is strictly 1-hop immediate manager',
    departmentScopeIncludes:
      'DEPARTMENT_HEAD / MANAGER resolve explicit DepartmentRoleAssignment or managerId; optional sub-department expansion only when includeSubDepartments=true',
    excludesByDesign:
      'Unmapped org-only teams in workspace notifications, upward chain flooding on REPORTING_MANAGER, non-member PRIVATE project leaks',
  },
] as const;

export interface RoleTemplateEvaluationRow {
  level: 'ORGANIZATION' | 'WORKSPACE' | 'DEPARTMENT';
  roleKey: string;
  status: 'SEEDED' | 'COVERED_WITHOUT_DUPLICATION';
  rationale: string;
}

/**
 * Prompt 6 (HIER-025) evaluation of system role templates & delegation boundaries.
 */
export const ROLE_TEMPLATE_EVALUATION: readonly RoleTemplateEvaluationRow[] = [
  {
    level: 'ORGANIZATION',
    roleKey: 'OWNER, ADMIN, MANAGER, MEMBER, VIEWER, PROJECT_COLLABORATOR, GUEST',
    status: 'SEEDED',
    rationale: '7 system org templates seeded idempotently by RbacSeedService with update:{} to preserve custom tweaks across reseeds; assign/create gated by validateDelegationCeiling.',
  },
  {
    level: 'WORKSPACE',
    roleKey: 'OWNER, ADMIN, MANAGER, DEPARTMENT_HEAD, PROJECT_MANAGER, HR_ADMIN, HR_MANAGER, HR_EXECUTIVE, PAYROLL_MANAGER, REPORTING_MANAGER, MEMBER, PROJECT_COLLABORATOR, VIEWER, GUEST',
    status: 'SEEDED',
    rationale: '14 workspace templates cover supervision (MANAGER / REPORTING_MANAGER), department leads (DEPARTMENT_HEAD), project leads (PROJECT_MANAGER), and HR.',
  },
  {
    level: 'WORKSPACE',
    roleKey: 'TEAM_LEADER',
    status: 'COVERED_WITHOUT_DUPLICATION',
    rationale:
      'Intentionally NOT added as a 15th redundant system role: TeamMember(role="LEADER") grants workspace-linked team leadership scope, DepartmentRoleAssignment("TEAM_LEAD") grants checkpoint/dept lead authority, and MANAGER / REPORTING_MANAGER / Custom Roles cover permission bundles without overlapping grants.',
  },
  {
    level: 'DEPARTMENT',
    roleKey: 'HEAD, MANAGER, ASSISTANT_MANAGER, TEAM_LEAD, QUALITY_REVIEWER, BACKUP_APPROVER',
    status: 'SEEDED',
    rationale: 'Department-level functional roles assigned via DepartmentRoleAssignment and consumed directly by ApproverResolverService.',
  },
] as const;

/**
 * Resolves active internal members of active workspace-linked teams led by `actorId`.
 * Explicitly excludes legacy org-only teams (`workspaceId = null`) and foreign workspaces.
 */
export async function resolveLedWorkspaceTeamMemberIds(
  db: any,
  workspaceId: string,
  actorId: string,
  devStore?: DevFallbackStore,
): Promise<{ ledTeamIds: string[]; memberUserIds: string[] }> {
  if (!workspaceId || !actorId) {
    return { ledTeamIds: [], memberUserIds: [] };
  }

  if (devStore?.isDevModeActive() && devStore.workspaces.has(workspaceId)) {
    const devTeams = (devStore as any).teams as Map<string, any> | undefined;
    const devTeamMembers = (devStore as any).teamMembers as Map<string, any[]> | undefined;
    if (!devTeams || !devTeamMembers) {
      return { ledTeamIds: [], memberUserIds: [] };
    }
    const activeInternal = new Set(
      devStore
        .getWorkspaceMembers(workspaceId)
        .filter((m) => isActiveInternalMembershipRow(m))
        .map((m) => m.userId),
    );
    if (!activeInternal.has(actorId)) {
      return { ledTeamIds: [], memberUserIds: [] };
    }
    const ledTeamIds: string[] = [];
    const memberSet = new Set<string>();
    for (const t of devTeams.values()) {
      if (t.workspaceId !== workspaceId || (t.status && t.status !== 'ACTIVE')) continue;
      const rows = devTeamMembers.get(t.id) || [];
      if (!rows.some((r) => r.userId === actorId && String(r.role).toUpperCase() === 'LEADER')) continue;
      ledTeamIds.push(t.id);
      for (const r of rows) {
        if (r?.userId && activeInternal.has(r.userId)) memberSet.add(r.userId);
      }
    }
    return { ledTeamIds, memberUserIds: Array.from(memberSet) };
  }

  if (!db || typeof db.team?.findMany !== 'function') {
    return { ledTeamIds: [], memberUserIds: [] };
  }

  const [actorMem, ledTeams] = await Promise.all([
    typeof db.workspaceMembership?.findUnique === 'function'
      ? db.workspaceMembership
          .findUnique({
            where: { workspaceId_userId: { workspaceId, userId: actorId } },
            select: {
              userId: true,
              status: true,
              expiresAt: true,
              memberType: true,
              user: { select: { deletedAt: true, status: true, accountType: true } },
            },
          })
          .catch(() => null)
      : Promise.resolve(null),
    db.team
      .findMany({
        where: {
          workspaceId,
          status: 'ACTIVE',
          members: { some: { userId: actorId, role: 'LEADER' } },
        },
        select: {
          id: true,
          members: { select: { userId: true } },
        },
      })
      .catch(() => []),
  ]);

  if (actorMem && !isActiveInternalMembershipRow(actorMem)) {
    return { ledTeamIds: [], memberUserIds: [] };
  }

  if (!Array.isArray(ledTeams) || ledTeams.length === 0) {
    return { ledTeamIds: [], memberUserIds: [] };
  }

  const candidateUserIds = Array.from(
    new Set(
      ledTeams.flatMap((t: any) => (t.members || []).map((m: any) => m?.userId).filter(Boolean)),
    ),
  ) as string[];

  if (candidateUserIds.length === 0 || typeof db.workspaceMembership?.findMany !== 'function') {
    return {
      ledTeamIds: ledTeams.map((t: any) => t.id),
      memberUserIds: candidateUserIds,
    };
  }

  const activeMems = await db.workspaceMembership
    .findMany({
      where: { workspaceId, userId: { in: candidateUserIds } },
      select: {
        userId: true,
        status: true,
        expiresAt: true,
        memberType: true,
        user: { select: { deletedAt: true, status: true, accountType: true } },
      },
    })
    .catch(() => []);

  const activeSet = new Set<string>(
    (activeMems || []).filter((m: any) => isActiveInternalMembershipRow(m)).map((m: any) => m.userId),
  );

  return {
    ledTeamIds: ledTeams.map((t: any) => t.id),
    memberUserIds: candidateUserIds.filter((uid) => activeSet.has(uid)),
  };
}
