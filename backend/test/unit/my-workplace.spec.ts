import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  DEFAULT_MY_WORKPLACE_CONFIG,
  MY_WORKPLACE_FEATURE_KEYS,
  parseMyWorkplaceConfig,
  resolveMyWorkplaceFeatures,
} from '../../src/modules/rbac/constants/my-workplace.constant';
import {
  PermissionKey,
  PermissionScope,
  WORKSPACE_ROLE_PERMISSIONS,
  SystemRoleKey,
} from '../../src/modules/rbac/constants/permissions.constant';
import { resolveAuthorizedNavigation } from '../../src/modules/user-context/constants/navigation-registry.constant';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { MyWorkplaceService } from '../../src/modules/hrms/services/my-workplace.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { HrmsAccessService } from '../../src/modules/hrms/services/hrms-access.service';

describe('My Workplace Employee Self-Service Unit Suite', () => {
  describe('1. Feature Registry, Decoupling from HRMS Admin, and Role Template Integrity', () => {
    it('defines all 16 supported employee self-service features', () => {
      expect(MY_WORKPLACE_FEATURE_KEYS).toEqual([
        'profile',
        'attendance',
        'shifts',
        'leave',
        'holidays',
        'payslips',
        'expenses',
        'assets',
        'documents',
        'policies',
        'helpdesk',
        'grievances',
        'onboarding',
        'training',
        'requests',
        'reports',
      ]);
    });

    it('keeps default MEMBER and PROJECT_MANAGER system role templates untouched (owner approval required)', () => {
      const sensitiveSelfServiceKeys = [
        PermissionKey.WORKPLACE_PROFILE_VIEW,
        PermissionKey.WORKPLACE_PROFILE_EDIT,
        PermissionKey.WORKPLACE_SHIFTS_VIEW,
        PermissionKey.WORKPLACE_HOLIDAYS_VIEW,
        PermissionKey.WORKPLACE_ASSETS_VIEW,
        PermissionKey.WORKPLACE_DOCUMENTS_VIEW,
        PermissionKey.WORKPLACE_ONBOARDING_VIEW,
        PermissionKey.WORKPLACE_LEARNING_VIEW,
        PermissionKey.HRMS_PAYSLIPS_SELF_VIEW,
        PermissionKey.HRMS_EXPENSES_APPLY,
        PermissionKey.HRMS_POLICIES_VIEW,
        PermissionKey.HRMS_HELPDESK_SUBMIT,
        PermissionKey.HRMS_GRIEVANCES_SUBMIT,
      ];

      for (const roleKey of [SystemRoleKey.MEMBER, SystemRoleKey.PROJECT_MANAGER]) {
        const grants = WORKSPACE_ROLE_PERMISSIONS[roleKey] || [];
        for (const perm of sensitiveSelfServiceKeys) {
          expect(grants).not.toContain(perm);
        }
      }
    });

    it('unlocks My Workplace for a PROJECT_MANAGER without hrms.view and even when memberModuleAccess.hrms is false', () => {
      const resolved = resolveMyWorkplaceFeatures({
        workspaceType: 'TEAM',
        workspaceStatus: 'ACTIVE',
        subscriptionAccess: 'FULL',
        isOwner: false,
        memberType: 'EMPLOYEE',
        enabledModules: ['tasks', 'projects', 'attendance', 'leave', 'hrms', 'approvals', 'reports'],
        memberModuleAccess: { tasks: true, projects: true, hrms: false, attendance: true, leave: true, approvals: true },
        effectivePermissions: [PermissionKey.TASK_READ, PermissionKey.ATTENDANCE_VIEW, PermissionKey.LEAVE_VIEW],
        workplacePermissions: [
          PermissionKey.WORKPLACE_PROFILE_VIEW,
          PermissionKey.WORKPLACE_PROFILE_EDIT,
          PermissionKey.HRMS_PAYSLIPS_SELF_VIEW,
          PermissionKey.HRMS_DOCUMENTS_VIEW,
          PermissionKey.HRMS_HELPDESK_SUBMIT,
          PermissionKey.ATTENDANCE_VIEW,
          PermissionKey.LEAVE_VIEW,
        ],
        entitledFeatures: [
          'hrms',
          'hrms_directory',
          'hrms_payslips',
          'hrms_documents',
          'hrms_helpdesk',
          'attendance',
          'leave',
          'approvals',
          'reports',
        ],
        config: DEFAULT_MY_WORKPLACE_CONFIG,
      });

      expect(resolved.workplaceAvailable).toBe(true);
      expect(resolved.features.profile).toBe(true);
      expect(resolved.features.payslips).toBe(true);
      expect(resolved.features.documents).toBe(true);
      expect(resolved.features.helpdesk).toBe(true);
      expect(resolved.features.attendance).toBe(true);
      expect(resolved.features.leave).toBe(true);
      expect(resolved.features.requests).toBe(true);
      // Features NOT granted remain closed:
      expect(resolved.features.expenses).toBe(false);
      expect(resolved.features.grievances).toBe(false);
      expect(resolved.features.onboarding).toBe(false);
      expect(resolved.features.reports).toBe(false);
    });

    it('enforces plan entitlements, workspace admin config toggles, and excludes personal/guest/client accounts', () => {
      const disabledPayslipsCfg = parseMyWorkplaceConfig({
        myWorkplace: { enabled: true, features: { payslips: false } },
      });
      const resDisabledFeature = resolveMyWorkplaceFeatures({
        workspaceType: 'TEAM',
        enabledModules: ['tasks', 'hrms'],
        memberModuleAccess: { hrms: false },
        effectivePermissions: [],
        workplacePermissions: [PermissionKey.WORKPLACE_PROFILE_VIEW, PermissionKey.HRMS_PAYSLIPS_SELF_VIEW],
        entitledFeatures: ['hrms', 'hrms_directory', 'hrms_payslips'],
        config: disabledPayslipsCfg,
      });
      expect(resDisabledFeature.features.profile).toBe(true);
      expect(resDisabledFeature.features.payslips).toBe(false);

      const unentitled = resolveMyWorkplaceFeatures({
        workspaceType: 'TEAM',
        enabledModules: ['tasks', 'hrms'],
        effectivePermissions: [],
        workplacePermissions: [PermissionKey.WORKPLACE_PROFILE_VIEW, PermissionKey.HRMS_PAYSLIPS_SELF_VIEW],
        entitledFeatures: ['hrms', 'hrms_directory'], // payslips omitted from plan
      });
      expect(unentitled.features.profile).toBe(true);
      expect(unentitled.features.payslips).toBe(false);

      for (const edge of [
        { workspaceType: 'PERSONAL' as const },
        { memberType: 'GUEST' as const },
        { memberType: 'EXTERNAL_CLIENT' as const },
      ]) {
        const blocked = resolveMyWorkplaceFeatures({
          workspaceType: edge.workspaceType ?? 'TEAM',
          memberType: edge.memberType ?? 'EMPLOYEE',
          enabledModules: ['tasks', 'hrms'],
          effectivePermissions: [PermissionKey.WORKPLACE_PROFILE_VIEW],
          workplacePermissions: [PermissionKey.WORKPLACE_PROFILE_VIEW],
          entitledFeatures: ['hrms', 'hrms_directory'],
        });
        expect(blocked.workplaceAvailable).toBe(false);
      }
    });

    it('exposes /my-workplace in navigation without hrms.view while keeping HR Admin group hidden (DEC-337)', () => {
      const nav = resolveAuthorizedNavigation({
        workspaceType: 'TEAM',
        workspaceStatus: 'ACTIVE',
        subscriptionAccess: 'FULL',
        isOwner: false,
        memberType: 'EMPLOYEE',
        enabledModules: ['tasks', 'hrms'],
        memberModuleAccess: { hrms: false },
        effectivePermissions: [PermissionKey.TASK_READ],
        workplacePermissions: [PermissionKey.WORKPLACE_PROFILE_VIEW, PermissionKey.HRMS_PAYSLIPS_SELF_VIEW],
        entitledFeatures: ['hrms', 'hrms_directory', 'hrms_payslips'],
        myWorkplaceConfig: DEFAULT_MY_WORKPLACE_CONFIG,
      });

      expect(nav.hrmsAvailable).toBe(false);
      expect(nav.workplaceAvailable).toBe(true);
      expect(nav.workplaceFeatures?.profile).toBe(true);
      expect(nav.workplaceFeatures?.payslips).toBe(true);
      expect(nav.items.some((i) => i.id === 'my-workplace' && i.href === '/my-workplace')).toBe(true);
      expect(nav.items.some((i) => i.id === 'hrms')).toBe(false);
    });
  });

  describe('2. AuthorizationService Dual Permission Computation (Admin vs Self-Service)', () => {
    it('strips hrms.* from permissions when memberModuleAccess.hrms=false while retaining selfServicePermissions', async () => {
      const prisma = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws_1',
            ownerId: 'owner_1',
            organizationId: 'org_1',
            type: 'ORGANIZATION',
            status: 'ACTIVE',
            enabledModules: JSON.stringify(['tasks', 'hrms']),
            workspaceSettings: {
              enabledModules: JSON.stringify(['tasks', 'hrms']),
              accessPolicy: null,
            },
            members: [
              {
                id: 'mem_pm',
                userId: 'pm_1',
                status: 'ACTIVE',
                memberType: 'EMPLOYEE',
                moduleAccess: JSON.stringify({ hrms: false, tasks: true }),
                role: {
                  id: 'role_pm',
                  key: SystemRoleKey.PROJECT_MANAGER,
                  name: 'Project Manager',
                  isSystemRole: true,
                  permissions: [
                    { granted: true, scope: PermissionScope.ALL, permission: { key: PermissionKey.TASK_READ } },
                    { granted: true, scope: PermissionScope.OWN, permission: { key: PermissionKey.WORKPLACE_PROFILE_VIEW } },
                    { granted: true, scope: PermissionScope.OWN, permission: { key: PermissionKey.HRMS_PAYSLIPS_SELF_VIEW } },
                  ],
                },
                permissionOverrides: [],
              },
            ],
          }),
        },
        organization: { findUnique: jest.fn().mockResolvedValue({ id: 'org_1', status: 'ACTIVE' }) },
      } as unknown as PrismaService;

      const authz = new AuthorizationService(prisma);
      const matrix = await authz.resolveEffectivePermissionMatrix('pm_1', 'ws_1');

      expect(matrix.permissions[PermissionKey.TASK_READ]?.granted).toBe(true);
      // HRMS sidebar/admin remains blocked
      expect(matrix.permissions[PermissionKey.HRMS_VIEW]?.granted).toBeFalsy();
      expect(matrix.permissions[PermissionKey.HRMS_PAYSLIPS_SELF_VIEW]?.granted).toBe(false);
      // Self-service permissions stay available for My Workplace
      expect(matrix.selfServicePermissions?.[PermissionKey.WORKPLACE_PROFILE_VIEW]?.granted).toBe(true);
      expect(matrix.selfServicePermissions?.[PermissionKey.HRMS_PAYSLIPS_SELF_VIEW]?.granted).toBe(true);
    });
  });

  describe('3. MyWorkplaceService Data & Identity Isolation Guards', () => {
    it('enforces confidential document filtering, helpdesk internal-note redaction, grievance isolation & actor employee resolution', async () => {
      const findManyDocs = jest.fn().mockResolvedValue([]);
      const findManyHelpdesk = jest.fn().mockResolvedValue([
        {
          id: 't1',
          ticketNumber: 'HRD-2026-0001',
          category: 'HR_QUERY',
          subject: 'Address proof',
          description: 'Need letter',
          priority: 'MEDIUM',
          status: 'OPEN',
          slaDueAt: null,
          resolvedAt: null,
          resolutionNotes: null,
          messagesJson: [
            { id: 'm1', body: 'Employee question', isInternalNote: false },
            { id: 'm2', body: 'SECRET HR INTERNAL NOTE', isInternalNote: true },
          ],
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);
      const findManyGrievances = jest.fn().mockResolvedValue([]);

      const prisma = {
        hrmsEmployeeDocument: { findMany: findManyDocs, findFirst: jest.fn().mockResolvedValue(null) },
        hrmsHelpdeskTicket: { findMany: findManyHelpdesk },
        hrmsGrievance: { findMany: findManyGrievances },
      } as unknown as PrismaService;

      const access = {
        assertWorkplaceSelfServiceAccess: jest.fn().mockResolvedValue({
          config: DEFAULT_MY_WORKPLACE_CONFIG,
          isOwner: false,
          permSet: new Set([
            PermissionKey.WORKPLACE_DOCUMENTS_VIEW,
            PermissionKey.HRMS_HELPDESK_SUBMIT,
            PermissionKey.HRMS_GRIEVANCES_SUBMIT,
          ]),
        }),
        resolveActorEmployee: jest.fn().mockResolvedValue({
          id: 'emp_me',
          workspaceId: 'ws_1',
          userId: 'user_me',
          fullName: 'Amina Dev',
        }),
      } as unknown as HrmsAccessService;

      const noop = {} as any;
      const service = new MyWorkplaceService(
        prisma,
        access,
        { log: jest.fn() } as any,
        noop,
        noop,
        noop,
        noop,
        noop,
        noop,
        noop,
        noop,
        noop,
      );

      await service.listMyDocuments('user_me', 'ws_1');
      expect(findManyDocs).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            workspaceId: 'ws_1',
            employeeId: 'emp_me',
            isConfidential: false,
            visibility: 'EMPLOYEE_AND_HR',
          }),
        }),
      );

      const tickets = await service.listMyHelpdeskTickets('user_me', 'ws_1');
      expect(tickets.items).toHaveLength(1);
      expect(tickets.items[0].messages).toEqual([{ id: 'm1', body: 'Employee question', isInternalNote: false }]);

      await service.listMyGrievances('user_me', 'ws_1');
      expect(findManyGrievances).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            workspaceId: 'ws_1',
            complainantEmployeeId: 'emp_me',
            isAnonymous: false,
          }),
          select: expect.not.objectContaining({
            investigationNotesEncrypted: true,
          }),
        }),
      );

      // Unlinked user trying to access employee-bound confidential endpoint gets NotFoundException
      (access.resolveActorEmployee as jest.Mock).mockResolvedValueOnce(null);
      await expect(service.listMyDocuments('unlinked_user', 'ws_1')).rejects.toThrow(NotFoundException);

      // Config gate blocks denied access
      (access.assertWorkplaceSelfServiceAccess as jest.Mock).mockRejectedValueOnce(new ForbiddenException('Blocked'));
      await expect(service.listMyDocuments('user_me', 'ws_1')).rejects.toThrow(ForbiddenException);
    });
  });
});
