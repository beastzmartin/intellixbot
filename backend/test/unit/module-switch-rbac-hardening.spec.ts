import { ForbiddenException } from '@nestjs/common';
import {
  PermissionKey,
  PermissionScope,
  SystemRoleKey,
  canDelegatePermissionScope,
} from '../../src/modules/rbac/constants/permissions.constant';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { resolveAuthorizedNavigation } from '../../src/modules/user-context/constants/navigation-registry.constant';
import { HrmsAccessService } from '../../src/modules/hrms/services/hrms-access.service';
import { ProductivityViewsService } from '../../src/modules/productivity-views/services/productivity-views.service';
import { ProjectAccessService } from '../../src/modules/projects/services/project-access.service';
import { AttendanceOperationsService } from '../../src/modules/hr/services/attendance-operations.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { AuditService } from '../../src/modules/audit/audit.service';

describe('Module Switch & RBAC Hardening Unit Regressions', () => {
  describe('1. Scope Delegation Partial Order & Ceiling', () => {
    it('prevents SELECTED_PROJECTS from delegating TEAM, DEPARTMENT, or ASSIGNED scopes', () => {
      expect(
        canDelegatePermissionScope(PermissionScope.SELECTED_PROJECTS, PermissionScope.DEPARTMENT),
      ).toBe(false);
      expect(
        canDelegatePermissionScope(PermissionScope.SELECTED_PROJECTS, PermissionScope.TEAM),
      ).toBe(false);
      expect(
        canDelegatePermissionScope(PermissionScope.SELECTED_PROJECTS, PermissionScope.ASSIGNED),
      ).toBe(false);
      expect(
        canDelegatePermissionScope(
          PermissionScope.SELECTED_PROJECTS,
          PermissionScope.SELECTED_PROJECTS,
        ),
      ).toBe(true);
      expect(
        canDelegatePermissionScope(PermissionScope.SELECTED_PROJECTS, PermissionScope.OWN),
      ).toBe(true);
      expect(
        canDelegatePermissionScope(PermissionScope.SELECTED_PROJECTS, PermissionScope.NO_ACCESS),
      ).toBe(true);
      expect(canDelegatePermissionScope(PermissionScope.NO_ACCESS, PermissionScope.OWN)).toBe(false);
    });

    it('rejects delegating DEPARTMENT scope when actor only holds SELECTED_PROJECTS', async () => {
      const prisma = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws_1',
            ownerId: 'owner_1',
            status: 'ACTIVE',
            members: [
              {
                id: 'mem_actor',
                userId: 'actor_1',
                status: 'ACTIVE',
                memberType: 'EMPLOYEE',
                role: {
                  id: 'role_actor',
                  key: 'CUSTOM_LEAD',
                  name: 'Custom Lead',
                  isSystemRole: false,
                  permissions: [
                    {
                      granted: true,
                      scope: PermissionScope.SELECTED_PROJECTS,
                      permission: { key: PermissionKey.TASK_READ },
                    },
                  ],
                },
                permissionOverrides: [],
              },
            ],
          }),
        },
        organization: { findUnique: jest.fn() },
        role: { findUnique: jest.fn(), findFirst: jest.fn() },
        permission: { findMany: jest.fn() },
      } as unknown as PrismaService;

      const authz = new AuthorizationService(prisma);

      await expect(
        authz.assertCanDelegatePermissions('actor_1', 'ws_1', [
          { key: PermissionKey.TASK_READ, scope: PermissionScope.DEPARTMENT, granted: true },
        ]),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        authz.assertCanDelegatePermissions('actor_1', 'ws_1', [
          { key: PermissionKey.TASK_READ, scope: PermissionScope.SELECTED_PROJECTS, granted: true },
        ]),
      ).resolves.not.toThrow();
    });
  });

  describe('2. Server Navigation Switcher Eligibility', () => {
    it('does not mark attendanceAvailable true when only employees module is enabled', () => {
      const nav = resolveAuthorizedNavigation({
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        memberType: 'EMPLOYEE',
        enabledModules: ['tasks', 'employees'],
        effectivePermissions: [
          PermissionKey.TASK_READ,
          PermissionKey.EMPLOYEES_VIEW,
          PermissionKey.WORKSPACE_MEMBERS_READ,
        ],
      });

      expect(nav.attendanceAvailable).toBe(false);
      expect(nav.hrmsAvailable).toBe(false);
    });

    it('strictly disables attendanceAvailable and hrmsAvailable for GUEST and PERSONAL', () => {
      const guestNav = resolveAuthorizedNavigation({
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        memberType: 'GUEST',
        enabledModules: ['tasks', 'attendance', 'leave', 'hrms'],
        effectivePermissions: [
          PermissionKey.TASK_READ,
          PermissionKey.ATTENDANCE_VIEW,
          PermissionKey.LEAVE_VIEW,
          PermissionKey.HRMS_VIEW,
        ],
      });
      expect(guestNav.attendanceAvailable).toBe(false);
      expect(guestNav.hrmsAvailable).toBe(false);

      const personalNav = resolveAuthorizedNavigation({
        workspaceType: 'PERSONAL',
        isOwner: true,
        enabledModules: ['tasks', 'attendance', 'leave', 'hrms'],
        effectivePermissions: [
          PermissionKey.TASK_READ,
          PermissionKey.ATTENDANCE_VIEW,
          PermissionKey.HRMS_VIEW,
        ],
      });
      expect(personalNav.attendanceAvailable).toBe(false);
      expect(personalNav.hrmsAvailable).toBe(false);
    });
  });

  describe('3. HrmsAccessService 4-Layer Enforcement & Custom Roles', () => {
    const buildHrmsAccess = (opts: {
      enabledModules: string[];
      memberModuleAccess?: Record<string, boolean>;
      memberType?: string;
      isOwner?: boolean;
      grants?: PermissionKey[];
    }) => {
      const grants = opts.grants ?? [PermissionKey.HRMS_VIEW];
      const prisma = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws_1',
            type: 'ORGANIZATION',
            ownerId: opts.isOwner ? 'actor_1' : 'owner_1',
            enabledModules: JSON.stringify(opts.enabledModules),
            workspaceSettings: {
              enabledModules: JSON.stringify(opts.enabledModules),
            },
          }),
        },
        workspaceSubscription: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'sub_1',
            workspaceId: 'ws_1',
            status: 'ACTIVE',
            billingMode: 'MODULAR',
            features: '[]',
            overrides: null,
          }),
        },
        subscriptionItem: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'item_1',
            workspaceId: 'ws_1',
            moduleCode: 'HRMS',
            status: 'ACTIVE',
            seats: 50,
            terms: '{}',
          }),
        },
        employee: {
          count: jest.fn().mockResolvedValue(2),
        },
        moduleSeatAssignment: {
          count: jest.fn().mockResolvedValue(1),
        },
        hrmsWorkspaceSettings: {
          findUnique: jest.fn().mockResolvedValue({
            workspaceId: 'ws_1',
            workspaceFeatureToggles: '{}',
            fieldPermissions: '{}',
          }),
        },
      } as unknown as PrismaService;

      const authz = {
        resolveUserSecurityContext: jest.fn().mockResolvedValue({
          userId: 'actor_1',
          workspaceId: 'ws_1',
          isOwner: Boolean(opts.isOwner),
          memberType: opts.memberType ?? 'EMPLOYEE',
          role: { id: 'r1', key: 'CUSTOM_HR', name: 'Custom HR' },
          memberModuleAccess: opts.memberModuleAccess ?? {},
        }),
        can: jest.fn().mockImplementation(async (_u, k) => grants.includes(k)),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.ALL),
      } as unknown as AuthorizationService;

      const resolvedEntitlements = {
        status: 'ACTIVE',
        modules: new Set(['hrms']),
        features: new Set(),
        limits: { hrms_employees_max: 50, seats: 50 },
        seatHolders: new Map([['HRMS', new Set(['actor_1'])]]),
      };
      const entitlements = {
        resolve: jest.fn().mockResolvedValue(resolvedEntitlements),
        forWorkspace: jest.fn().mockResolvedValue(resolvedEntitlements),
      } as any;

      return { service: new HrmsAccessService(prisma, authz, entitlements), authz };
    };

    it('blocks access with HRMS_MODULE_DISABLED when hrms is disabled on workspace', async () => {
      const { service } = buildHrmsAccess({
        enabledModules: ['tasks', 'attendance'],
        grants: [PermissionKey.HRMS_VIEW],
      });
      await expect(service.assertAccess('actor_1', 'ws_1', PermissionKey.HRMS_VIEW)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.hasPermission('actor_1', 'ws_1', PermissionKey.HRMS_VIEW)).resolves.toBe(
        false,
      );
    });

    it('blocks access with HRMS_MODULE_ACCESS_REVOKED when memberModuleAccess.hrms === false for non-owner', async () => {
      const { service } = buildHrmsAccess({
        enabledModules: ['tasks', 'hrms'],
        memberModuleAccess: { hrms: false },
        grants: [PermissionKey.HRMS_VIEW],
      });
      await expect(service.assertAccess('actor_1', 'ws_1', PermissionKey.HRMS_VIEW)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.hasPermission('actor_1', 'ws_1', PermissionKey.HRMS_VIEW)).resolves.toBe(
        false,
      );
    });

    it('blocks GUEST actors even when hrms is enabled', async () => {
      const { service } = buildHrmsAccess({
        enabledModules: ['tasks', 'hrms'],
        memberType: 'GUEST',
        grants: [PermissionKey.HRMS_VIEW],
      });
      await expect(service.assertAccess('actor_1', 'ws_1', PermissionKey.HRMS_VIEW)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('grants document & field access dynamically for custom roles via canonical permissions', async () => {
      const { service } = buildHrmsAccess({
        enabledModules: ['tasks', 'hrms'],
        grants: [PermissionKey.HRMS_CONFIDENTIAL_VIEW, PermissionKey.HRMS_EMPLOYEES_EDIT],
      });
      const fields = await service.getFieldAccess('actor_1', 'ws_1', 'CUSTOM_HR', false, false);
      expect(fields.confidential.view).toBe(true);
      expect(fields.employment.edit).toBe(true);
    });
  });

  describe('4. Search PII Redaction, Project Access & SLA Sweep Auth', () => {
    it('omits employee query when EMPLOYEES_VIEW is missing and uses minimal select when granted', async () => {
      const employeeFindMany = jest.fn().mockResolvedValue([
        {
          id: 'emp_1',
          userId: 'u_2',
          fullName: 'Sara Lee',
          email: 'sara@example.com',
          designation: 'Engineer',
          employeeCode: 'E01',
          department: { id: 'd1', name: 'Eng' },
        },
      ]);
      const prisma = {
        task: { findMany: jest.fn().mockResolvedValue([]) },
        project: { findMany: jest.fn().mockResolvedValue([]) },
        taskList: { findMany: jest.fn().mockResolvedValue([]) },
        employee: { findMany: employeeFindMany },
        department: { findMany: jest.fn().mockResolvedValue([]) },
        taskAttachment: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as PrismaService;

      const grants = new Set<PermissionKey>([PermissionKey.WORKSPACE_READ]);
      const authz = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        can: jest.fn().mockImplementation(async (_u, k) => grants.has(k)),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.ALL),
        getVisibleUserIdsForScope: jest.fn().mockResolvedValue(['u_1']),
      } as unknown as AuthorizationService;
      const audit = { log: jest.fn() } as unknown as AuditService;

      const views = new ProductivityViewsService(prisma, authz, audit);

      const resNoEmp = await views.searchWorkspace('u_1', 'ws_1', 'Sara');
      expect(resNoEmp.employees).toEqual([]);
      // Reading one's own department for the task scope is not a directory search
      const directorySearches = () => employeeFindMany.mock.calls.filter(([q]) => q.select?.fullName || q.where?.OR);
      expect(directorySearches()).toHaveLength(0);

      grants.add(PermissionKey.EMPLOYEES_VIEW);
      const resWithEmp = await views.searchWorkspace('u_1', 'ws_1', 'Sara');
      expect(resWithEmp.employees).toHaveLength(1);
      const selectArg = directorySearches()[0][0].select;
      expect(selectArg.baseSalary).toBeUndefined();
      expect(selectArg.bankAccountNumber).toBeUndefined();
      expect(selectArg.taxIdentifier).toBeUndefined();
      expect(selectArg.fullName).toBe(true);
    });

    it('does not elevate ADMIN role key to project access without explicit PROJECT permissions', async () => {
      const workspaceRecord = {
        id: 'ws_1',
        ownerId: 'other_owner',
        type: 'ORGANIZATION',
        workspaceSettings: { accessPolicy: null },
        members: [
          {
            userId: 'admin_no_perms',
            memberType: 'EMPLOYEE',
            scopedProjectIds: null,
            role: { key: SystemRoleKey.ADMIN },
          },
        ],
      };
      const prisma = {
        project: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'proj_1',
            workspaceId: 'ws_1',
            ownerId: 'other_owner',
            visibility: 'PRIVATE',
            status: 'ACTIVE',
            departmentId: null,
            deletedAt: null,
            members: [],
            workspace: workspaceRecord,
          }),
        },
        workspace: {
          findUnique: jest.fn().mockResolvedValue(workspaceRecord),
        },
        workspaceMembership: {
          findFirst: jest.fn().mockResolvedValue({
            userId: 'admin_no_perms',
            memberType: 'EMPLOYEE',
            scopedProjectIds: null,
            role: { key: SystemRoleKey.ADMIN },
          }),
        },
      } as unknown as PrismaService;

      const authz = {
        assertSignInPolicy: jest.fn().mockResolvedValue(undefined),
        assertPermission: jest.fn().mockResolvedValue(undefined),
        can: jest.fn().mockResolvedValue(false),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.NO_ACCESS),
      } as unknown as AuthorizationService;

      const accessSvc = new ProjectAccessService(prisma, authz);
      const result = await accessSvc.evaluateProjectAccess('admin_no_perms', 'proj_1');
      expect(result.canView).toBe(false);
      expect(result.permissions.edit_project).toBe(false);
      expect(result.permissions.manage_members).toBe(false);
    });

    it('blocks unauthorized SLA sweep invocation without systemSweep flag', async () => {
      const prisma = {} as unknown as PrismaService;
      const authz = {
        can: jest.fn().mockResolvedValue(false),
        assertPermission: jest
          .fn()
          .mockRejectedValue(new ForbiddenException('ATTENDANCE_APPROVE_REQUIRED')),
        assertAttendanceAccess: jest
          .fn()
          .mockRejectedValue(new ForbiddenException('ATTENDANCE_ACCESS_DENIED')),
      } as unknown as AuthorizationService;
      const audit = { log: jest.fn() } as unknown as AuditService;

      const ops = new AttendanceOperationsService(
        prisma,
        authz,
        {} as any,
        {} as any,
        audit,
      );

      await expect(ops.runApprovalSlaSweep('ws_1', null, { systemSweep: false })).rejects.toThrow(
        ForbiddenException,
      );
      await expect(ops.runApprovalSlaSweep('ws_1', 'user_1', { systemSweep: false })).rejects.toThrow(
        ForbiddenException,
      );
    });
  });
});
