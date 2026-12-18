import { BadRequestException } from '@nestjs/common';
import {
  DEV_WORKSPACE_ID,
  DevFallbackStore,
} from '../../src/core/database/dev-fallback.store';
import {
  HIERARCHY_FIELD_INVENTORY,
  MAX_HIERARCHY_DEPTH,
  assertValidReportingMutations,
  generateHierarchyConsistencyReport,
  resolveAncestorChainUserIds,
  resolveDescendantDepartmentIds,
  resolvePrimaryDepartmentId,
  resolvePrimaryReportSubtreeUserIds,
} from '../../src/modules/hr/hierarchy-graph.helper';
import { resolveVisibleEmployeeUserIds } from '../../src/modules/hr/services/employee-scope.helper';
import {
  isTaskEligibleForReadScope,
  isTaskReportSubtreeParticipant,
} from '../../src/modules/tasks/services/task-read-policy.helper';
import { DepartmentsService } from '../../src/modules/departments/services/departments.service';
import { PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';

describe('Prompt 5 Unit Tests: Hierarchy Graph, Repair Report, Cycle Safety & Transitive Scope', () => {
  it('HIER-018: documents all 7 hierarchy/department storage locations and bounded depth constant', () => {
    expect(MAX_HIERARCHY_DEPTH).toBe(64);
    expect(HIERARCHY_FIELD_INVENTORY.length).toBe(7);
    const fields = HIERARCHY_FIELD_INVENTORY.map((row) => row.field);
    expect(fields).toEqual(
      expect.arrayContaining([
        'WorkspaceMembership.reportingManagerId',
        'Employee.reportingManagerId',
        'Employee.primaryManagerEmployeeId / secondaryManagerEmployeeId',
        'EmployeeReportingRelationship (SECONDARY_MANAGER | TEAM_LEAD)',
        'WorkspaceMembership.departmentId & Employee.departmentId',
        'DepartmentMember',
        'Department.managerId & DepartmentRoleAssignment',
      ]),
    );
  });

  describe('HIER-026: resolvePrimaryDepartmentId unambiguous resolution', () => {
    it('prefers active Employee.departmentId -> WorkspaceMembership.departmentId -> single active DepartmentMember, returning null when ambiguous', async () => {
      const dbWithExplicit: any = {
        workspaceMembership: {
          findUnique: jest.fn().mockResolvedValue({ departmentId: 'dept_mem' }),
        },
        employee: {
          findFirst: jest.fn().mockResolvedValue({ departmentId: 'dept_emp' }),
        },
        departmentMember: {
          findMany: jest.fn().mockResolvedValue([{ departmentId: 'dept_a' }, { departmentId: 'dept_b' }]),
        },
        department: {
          findFirst: jest.fn(async ({ where }: any) => ({ id: where.id })),
        },
      };
      expect(await resolvePrimaryDepartmentId(dbWithExplicit, 'ws_1', 'u_1')).toBe('dept_emp');

      // When employee & membership have no primary, and user has 1 active departmentMember -> returns it
      const dbSingle: any = {
        workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ departmentId: null }) },
        employee: { findFirst: jest.fn().mockResolvedValue({ departmentId: null }) },
        departmentMember: { findMany: jest.fn().mockResolvedValue([{ departmentId: 'dept_only' }]) },
        department: { findFirst: jest.fn().mockResolvedValue({ id: 'dept_only' }) },
      };
      expect(await resolvePrimaryDepartmentId(dbSingle, 'ws_1', 'u_1')).toBe('dept_only');

      // Ambiguous multi-department membership with no primary NEVER picks oldest joinedAt -> returns null
      const dbAmbiguous: any = {
        workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ departmentId: null }) },
        employee: { findFirst: jest.fn().mockResolvedValue({ departmentId: null }) },
        departmentMember: {
          findMany: jest.fn().mockResolvedValue([{ departmentId: 'dept_old' }, { departmentId: 'dept_new' }]),
        },
        department: { findFirst: jest.fn().mockResolvedValue(null) },
      };
      expect(await resolvePrimaryDepartmentId(dbAmbiguous, 'ws_1', 'u_1')).toBeNull();
    });

    it('mirrors unambiguous primary resolution in DevFallbackStore without picking oldest member arbitrarily', async () => {
      const devStore = new DevFallbackStore();
      (devStore as any).devModeActive = true;
      devStore.workspaces.set(DEV_WORKSPACE_ID, {
        id: DEV_WORKSPACE_ID,
        organizationId: 'org_dev',
        name: 'Dev WS',
        slug: 'dev-ws',
        ownerId: 'u_owner',
        type: 'TEAM',
        status: 'ACTIVE',
        deletedAt: null,
      } as any);
      devStore.departments.set('d_1', { id: 'd_1', workspaceId: DEV_WORKSPACE_ID, name: 'D1', deletedAt: null } as any);
      devStore.departments.set('d_2', { id: 'd_2', workspaceId: DEV_WORKSPACE_ID, name: 'D2', deletedAt: null } as any);
      devStore.departmentMembers.set('d_1', [{ userId: 'u_ambig' }] as any);
      devStore.departmentMembers.set('d_2', [{ userId: 'u_ambig' }] as any);
      devStore.departmentMembers.set('d_1', [{ userId: 'u_ambig' }, { userId: 'u_single' }] as any);

      expect(await resolvePrimaryDepartmentId(null, DEV_WORKSPACE_ID, 'u_ambig', devStore)).toBeNull();
      expect(await resolvePrimaryDepartmentId(null, DEV_WORKSPACE_ID, 'u_single', devStore)).toBe('d_1');
    });
  });

  describe('HIER-003 / HIER-012: Transitive primary subtree, secondary exclusion, depth guard & upstream ancestors', () => {
    it('traverses A -> B -> C -> D via primary edges only and excludes SECONDARY_MANAGER / TEAM_LEAD branches', async () => {
      const db: any = {
        workspaceMembership: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 'A', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: null },
            { userId: 'B', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: 'A' },
            { userId: 'C', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: 'B' },
            { userId: 'D', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: 'C' },
            { userId: 'E', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: 'X_OTHER' },
          ]),
        },
        employee: { findMany: jest.fn().mockResolvedValue([]) },
        employeeReportingRelationship: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 'B', managerUserId: 'A', type: 'PRIMARY' },
            { userId: 'C', managerUserId: 'B', type: 'PRIMARY' },
            { userId: 'D', managerUserId: 'C', type: 'PRIMARY' },
            // E has B only as SECONDARY_MANAGER — must NOT leak into A's primary report subtree
            { userId: 'E', managerUserId: 'B', type: 'SECONDARY_MANAGER' },
          ]),
        },
      };

      const subtree = await resolvePrimaryReportSubtreeUserIds(db, 'ws_1', 'A');
      expect(subtree.directReportIds).toEqual(['B']);
      expect(subtree.indirectReportIds.sort()).toEqual(['C', 'D']);
      expect(subtree.allSubtreeUserIds.sort()).toEqual(['B', 'C', 'D']);
      expect(subtree.allSubtreeUserIds).not.toContain('E');
      expect(subtree.truncated).toBe(false);

      // Upstream ancestor resolution for D finds B, C, A (and works across multi-hop edges)
      const ancestorsD = await resolveAncestorChainUserIds(db, 'ws_1', ['D']);
      expect(ancestorsD.sort()).toEqual(['A', 'B', 'C', 'D']);
    });

    it('flags truncated=true above MAX_HIERARCHY_DEPTH (64) without infinite recursion', async () => {
      const memberships: any[] = [{ userId: 'u_0', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: null }];
      for (let i = 1; i <= MAX_HIERARCHY_DEPTH + 3; i++) {
        memberships.push({
          userId: `u_${i}`,
          status: 'ACTIVE',
          memberType: 'EMPLOYEE',
          reportingManagerId: `u_${i - 1}`,
        });
      }
      const db: any = {
        workspaceMembership: { findMany: jest.fn().mockResolvedValue(memberships) },
        employee: { findMany: jest.fn().mockResolvedValue([]) },
        employeeReportingRelationship: { findMany: jest.fn().mockResolvedValue([]) },
      };

      const subtree = await resolvePrimaryReportSubtreeUserIds(db, 'ws_1', 'u_0');
      expect(subtree.directReportIds).toEqual(['u_1']);
      expect(subtree.allSubtreeUserIds).toContain(`u_${MAX_HIERARCHY_DEPTH}`);
      expect(subtree.allSubtreeUserIds).not.toContain(`u_${MAX_HIERARCHY_DEPTH + 1}`);
      expect(subtree.truncated).toBe(true);
    });

    it('marks indirect descendant task visible via teamReportUserSet without widening to secondary/peer branches', () => {
      const reportSet = new Set(['B', 'C', 'D']);
      const deepTask = {
        id: 't_1',
        createdBy: 'D',
        ownerId: 'D',
        departmentId: null,
        assignments: [{ userId: 'D' }],
      };
      const peerTask = {
        id: 't_peer',
        createdBy: 'P',
        ownerId: 'P',
        departmentId: null,
        assignments: [{ userId: 'P' }],
      };
      expect(isTaskReportSubtreeParticipant(deepTask, reportSet)).toBe(true);
      expect(
        isTaskEligibleForReadScope({
          task: deepTask,
          userId: 'A',
          readScope: PermissionScope.TEAM,
          myDeptSet: new Set<string>(),
          teamReportUserSet: reportSet,
          accessibleProjectSet: null,
          inheritedHiddenTaskSet: null,
        }),
      ).toBe(true);
      expect(
        isTaskEligibleForReadScope({
          task: peerTask,
          userId: 'A',
          readScope: PermissionScope.TEAM,
          myDeptSet: new Set<string>(),
          teamReportUserSet: reportSet,
          accessibleProjectSet: null,
          inheritedHiddenTaskSet: null,
        }),
      ).toBe(false);
    });
  });

  describe('HIER-011 / HIER-018: Mixed-edge cycle prevention & read-only consistency report', () => {
    it('rejects self-links, foreign/inactive targets, and mixed PRIMARY + SECONDARY_MANAGER/TEAM_LEAD cycles', async () => {
      const baseDb: any = {
        workspaceMembership: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 'A', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: null },
            { userId: 'B', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: 'A' },
            { userId: 'C', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: 'B' },
            { userId: 'INACTIVE', status: 'SUSPENDED', memberType: 'EMPLOYEE', reportingManagerId: null },
          ]),
        },
        employee: { findMany: jest.fn().mockResolvedValue([]) },
        employeeReportingRelationship: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 'B', managerUserId: 'A', type: 'PRIMARY' },
            { userId: 'C', managerUserId: 'B', type: 'SECONDARY_MANAGER' },
          ]),
        },
      };

      // Self link
      await expect(
        assertValidReportingMutations(baseDb, 'ws_1', [{ userId: 'A', reportingManagerId: 'A' }]),
      ).rejects.toThrow(BadRequestException);

      // Inactive target manager
      await expect(
        assertValidReportingMutations(baseDb, 'ws_1', [{ userId: 'A', reportingManagerId: 'INACTIVE' }]),
      ).rejects.toThrow(BadRequestException);

      // Mixed-edge cycle: C reports to B via SECONDARY_MANAGER, B -> A via PRIMARY, proposing A -> C closes cycle!
      await expect(
        assertValidReportingMutations(baseDb, 'ws_1', [{ userId: 'A', reportingManagerId: 'C' }]),
      ).rejects.toThrow(/cycle|Circular/i);

      // Same primary & secondary manager rejected
      await expect(
        assertValidReportingMutations(baseDb, 'ws_1', [
          { userId: 'C', reportingManagerId: 'B', secondaryManagerId: 'B' },
        ]),
      ).rejects.toThrow(BadRequestException);
    });

    it('generateHierarchyConsistencyReport reports contradictions, self-links, inactive refs, dept issues & cycles without mutating DB', async () => {
      const db: any = {
        workspaceMembership: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'wm_a', userId: 'u_a', status: 'ACTIVE', memberType: 'EMPLOYEE', departmentId: null, reportingManagerId: 'u_a' },
            { id: 'wm_b', userId: 'u_b', status: 'ACTIVE', memberType: 'EMPLOYEE', departmentId: 'dept_deleted', reportingManagerId: 'u_mgr1' },
            { id: 'wm_mgr1', userId: 'u_mgr1', status: 'ACTIVE', memberType: 'EMPLOYEE', departmentId: null, reportingManagerId: null },
            { id: 'wm_mgr2', userId: 'u_mgr2', status: 'SUSPENDED', memberType: 'EMPLOYEE', departmentId: null, reportingManagerId: null },
          ]),
        },
        employee: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'emp_b',
              userId: 'u_b',
              status: 'ACTIVE',
              departmentId: 'dept_deleted',
              // Contradicts wm_b ('u_mgr1')!
              reportingManagerId: 'u_mgr2',
              primaryManagerEmployeeId: null,
              secondaryManagerEmployeeId: null,
            },
          ]),
        },
        employeeReportingRelationship: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'err_1', userId: 'u_a', managerUserId: 'u_b', type: 'PRIMARY' },
            { id: 'err_2', userId: 'u_b', managerUserId: 'u_a', type: 'TEAM_LEAD' },
          ]),
        },
        department: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'd_1', workspaceId: 'ws_1', parentDepartmentId: 'd_2', managerId: 'u_mgr2', status: 'ACTIVE', deletedAt: null },
            { id: 'd_2', workspaceId: 'ws_1', parentDepartmentId: 'd_1', managerId: null, status: 'ACTIVE', deletedAt: null },
            { id: 'dept_deleted', workspaceId: 'ws_1', parentDepartmentId: null, managerId: null, status: 'ARCHIVED', deletedAt: new Date() },
          ]),
        },
        departmentMember: {
          findMany: jest.fn().mockResolvedValue([
            { departmentId: 'd_1', userId: 'u_a' },
            { departmentId: 'd_2', userId: 'u_a' },
          ]),
        },
      };

      const report = await generateHierarchyConsistencyReport(db, 'ws_1');
      expect(report.healthy).toBe(false);
      expect(report.summary.selfLinks).toBeGreaterThanOrEqual(1);
      expect(report.summary.contradictoryManagers).toBeGreaterThanOrEqual(1);
      expect(report.summary.inactiveOrForeignManagerRefs).toBeGreaterThanOrEqual(1);
      expect(report.summary.invalidDepartmentRefs).toBeGreaterThanOrEqual(1);
      expect(report.summary.duplicateOrAmbiguousEdges).toBeGreaterThanOrEqual(1);
      expect(report.summary.reportingCycles).toBeGreaterThanOrEqual(1);
      expect(report.summary.departmentCycles).toBeGreaterThanOrEqual(1);
    });
  });

  describe('HIER-019: Deep department tree (>5 levels) & parent validation + subtree visibility', () => {
    it('allows 7-level department trees (exceeding legacy depth 5) while blocking archived/foreign parents & cycles', async () => {
      const deptRows: Record<string, any> = {};
      for (let i = 1; i <= 6; i++) {
        deptRows[`d_${i}`] = {
          id: `d_${i}`,
          workspaceId: 'ws_1',
          name: `Dept ${i}`,
          code: `D${i}`,
          parentDepartmentId: i === 1 ? null : `d_${i - 1}`,
          status: 'ACTIVE',
          deletedAt: null,
        };
      }
      deptRows['d_archived'] = {
        id: 'd_archived',
        workspaceId: 'ws_1',
        name: 'Old',
        code: 'OLD',
        parentDepartmentId: null,
        status: 'ARCHIVED',
        deletedAt: null,
      };
      deptRows['d_foreign'] = {
        id: 'd_foreign',
        workspaceId: 'ws_other',
        name: 'Foreign',
        code: 'FOR',
        parentDepartmentId: null,
        status: 'ACTIVE',
        deletedAt: null,
      };

      const prisma: any = {
        $executeRaw: jest.fn().mockResolvedValue(1),
        $transaction: jest.fn(async (cb: any) => cb(prisma)),
        workspace: { findUnique: jest.fn().mockResolvedValue({ id: 'ws_1', organizationId: 'org_1' }) },
        department: {
          findFirst: jest.fn(async ({ where }: any) => {
            if (where?.id && deptRows[where.id]) {
              const row = deptRows[where.id];
              if (where.workspaceId && row.workspaceId !== where.workspaceId) return null;
              if (where.deletedAt === null && row.deletedAt) return null;
              return row;
            }
            return null;
          }),
          findUnique: jest.fn(async ({ where }: any) => deptRows[where.id] || null),
          findMany: jest.fn(async ({ where }: any) =>
            Object.values(deptRows).filter((d: any) => (!where?.workspaceId || d.workspaceId === where.workspaceId) && !d.deletedAt),
          ),
          create: jest.fn(async ({ data }: any) => ({ id: 'd_7', ...data })),
          update: jest.fn(async ({ where, data }: any) => ({ ...deptRows[where.id], ...data })),
        },
        departmentMember: { findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn(), createMany: jest.fn() },
        departmentActivity: { create: jest.fn() },
        workspaceMembership: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]), count: jest.fn() },
      };
      const authz: any = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        invalidateWorkspaceCache: jest.fn(),
        invalidatePermissionCache: jest.fn(),
      };
      const audit: any = { logEvent: jest.fn().mockResolvedValue(undefined) };

      const service = new DepartmentsService(prisma, authz, audit);

      // Level 7 under d_6 succeeds (legacy limit 5 removed in favor of MAX_HIERARCHY_DEPTH = 64)
      const created = await service.createDepartment('u_admin', 'ws_1', {
        name: 'Level 7 Dept',
        parentDepartmentId: 'd_6',
      } as any);
      expect(created.parentDepartmentId).toBe('d_6');

      // Archived parent rejected
      await expect(
        service.createDepartment('u_admin', 'ws_1', { name: 'Bad', parentDepartmentId: 'd_archived' } as any),
      ).rejects.toThrow(BadRequestException);

      // Foreign workspace parent rejected on update
      await expect(
        service.updateDepartment('u_admin', 'd_1', { parentDepartmentId: 'd_foreign' } as any),
      ).rejects.toThrow(BadRequestException);

      // Cycle on update: d_1 -> parent d_6 rejected
      await expect(
        service.updateDepartment('u_admin', 'd_1', { parentDepartmentId: 'd_6' } as any),
      ).rejects.toThrow(BadRequestException);

      // Descendant expansion reaches d_1 .. d_6
      const expanded = await resolveDescendantDepartmentIds(prisma, 'ws_1', ['d_1']);
      expect(expanded.truncated).toBe(false);
      expect(expanded.departmentIds).toEqual(expect.arrayContaining(['d_1', 'd_2', 'd_3', 'd_4', 'd_5', 'd_6']));
    });
  });

  describe('HIER-003: resolveVisibleEmployeeUserIds includes transitive reports and sub-departments cleanly', () => {
    it('expands both A->B->C->D primary subtree and sub-departments for DEPARTMENT scope', async () => {
      const memberships = [
        { userId: 'A', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: null, departmentId: 'd_parent' },
        { userId: 'B', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: 'A', departmentId: null },
        { userId: 'C', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: 'B', departmentId: null },
        { userId: 'D', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: 'C', departmentId: 'd_child' },
        { userId: 'PEER', status: 'ACTIVE', memberType: 'EMPLOYEE', reportingManagerId: null, departmentId: 'd_other' },
      ];
      const employees = [
        { id: 'e_A', userId: 'A', status: 'ACTIVE', reportingManagerId: null, departmentId: 'd_parent', deletedAt: null },
        { id: 'e_B', userId: 'B', status: 'ACTIVE', reportingManagerId: 'A', departmentId: null, deletedAt: null },
        { id: 'e_C', userId: 'C', status: 'ACTIVE', reportingManagerId: 'B', departmentId: null, deletedAt: null },
        { id: 'e_D', userId: 'D', status: 'ACTIVE', reportingManagerId: 'C', departmentId: 'd_child', deletedAt: null },
        { id: 'e_P', userId: 'PEER', status: 'ACTIVE', reportingManagerId: null, departmentId: 'd_other', deletedAt: null },
      ];
      const filterByWhere = (rows: any[], where: any) =>
        rows.filter((r) => {
          if (where?.departmentId?.in && !where.departmentId.in.includes(r.departmentId)) return false;
          return true;
        });

      const db: any = {
        workspaceMembership: {
          findMany: jest.fn(async ({ where }: any) => filterByWhere(memberships, where)),
        },
        employee: {
          findMany: jest.fn(async ({ where }: any) => filterByWhere(employees, where)),
        },
        employeeReportingRelationship: { findMany: jest.fn().mockResolvedValue([]) },
        department: {
          findMany: jest.fn(async ({ where }: any) => {
            const depts = [
              { id: 'd_parent', workspaceId: 'ws_1', parentDepartmentId: null, managerId: 'A', status: 'ACTIVE', deletedAt: null },
              { id: 'd_child', workspaceId: 'ws_1', parentDepartmentId: 'd_parent', managerId: null, status: 'ACTIVE', deletedAt: null },
              { id: 'd_other', workspaceId: 'ws_1', parentDepartmentId: null, managerId: 'PEER', status: 'ACTIVE', deletedAt: null },
            ];
            return depts.filter((d) => {
              if (where?.managerId && d.managerId !== where.managerId) return false;
              if (where?.parentDepartmentId?.in && !where.parentDepartmentId.in.includes(d.parentDepartmentId)) return false;
              return true;
            });
          }),
        },
        departmentMember: { findMany: jest.fn().mockResolvedValue([]) },
      };

      const teamScopeIds = await resolveVisibleEmployeeUserIds(db, 'A', 'ws_1', PermissionScope.TEAM);
      expect(teamScopeIds).toEqual(expect.arrayContaining(['A', 'B', 'C', 'D']));
      expect(teamScopeIds).not.toContain('PEER');

      const deptScopeIds = await resolveVisibleEmployeeUserIds(db, 'A', 'ws_1', PermissionScope.DEPARTMENT);
      expect(deptScopeIds).toEqual(expect.arrayContaining(['A', 'B', 'C', 'D']));
      expect(deptScopeIds).not.toContain('PEER');
    });
  });
});
