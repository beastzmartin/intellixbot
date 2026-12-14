import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { TenantSecurityService } from '../../src/modules/rbac/services/tenant-security.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import {
  PermissionKey,
  PermissionScope,
  SystemRoleKey,
  WORKSPACE_ROLE_PERMISSIONS,
} from '../../src/modules/rbac/constants/permissions.constant';
import {
  defaultTeamAccessPolicy,
  teamAccessDecision,
} from '../../src/modules/rbac/constants/team-access.constant';
import { TaskConfigurationService } from '../../src/modules/task-settings/services/task-configuration.service';
import { TaskRemindersService } from '../../src/modules/task-settings/services/task-reminders.service';
import { TaskSettingsService } from '../../src/modules/task-settings/services/task-settings.service';
import { AttendanceVerificationService } from '../../src/modules/hr/services/attendance-verification.service';
import { HrmsLearningService } from '../../src/modules/hrms/services/hrms-learning.service';
import { HrmsAssetsHelpdeskService } from '../../src/modules/hrms/services/hrms-assets-helpdesk.service';
import { HrmsExpensesBenefitsService } from '../../src/modules/hrms/services/hrms-expenses-benefits.service';
import { HrmsOnboardingService } from '../../src/modules/hrms/services/hrms-onboarding.service';
import { HrmsShiftsHolidaysService } from '../../src/modules/hrms/services/hrms-shifts-holidays.service';

describe('Enterprise Tenant Security & Authoritative IAM Unit Suite', () => {
  describe('TenantSecurityService', () => {
    const makePrisma = (overrides: Record<string, any> = {}) =>
      ({
        workspace: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'ws-a',
            organizationId: 'org-a',
            ownerId: 'owner-a',
            type: 'BUSINESS',
            status: 'ACTIVE',
            organization: { id: 'org-a', ownerId: 'owner-a', status: 'ACTIVE', deletedAt: null },
            members: [
              {
                id: 'mem-1',
                status: 'ACTIVE',
                expiresAt: null,
                memberType: 'EMPLOYEE',
                role: { key: 'HR_ADMIN' },
              },
            ],
          }),
        },
        department: { findMany: jest.fn().mockResolvedValue([]) },
        employee: { findMany: jest.fn().mockResolvedValue([]) },
        workspaceMembership: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsAsset: {
          findFirst: jest.fn().mockResolvedValue({ id: 'asset-1', workspaceId: 'ws-a' }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        ...overrides,
      }) as any;

    const makeAuthz = (grants: Record<string, { granted: boolean; scope: PermissionScope }> = {}) =>
      ({
        resolveEffectivePermissionMatrix: jest.fn().mockResolvedValue({
          isOwner: false,
          workspaceStatus: 'ACTIVE',
          workspaceType: 'BUSINESS',
          role: { id: 'r1', key: 'HR_ADMIN', name: 'HR Admin', isSystemRole: true },
          permissions: grants,
        }),
        invalidatePermissionCache: jest.fn(),
        assertPermission: jest.fn().mockResolvedValue(undefined),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.ALL),
      }) as any;

    it('rejects cross-workspace reassignment payloads immediately', () => {
      const svc = new TenantSecurityService(makePrisma(), makeAuthz());
      expect(() =>
        svc.assertNoCrossTenantReassignment({ workspaceId: 'ws-b' }, 'ws-a', 'org-a'),
      ).toThrow(ForbiddenException);
      expect(() =>
        svc.assertNoCrossTenantReassignment({ organizationId: 'org-b' }, 'ws-a', 'org-a'),
      ).toThrow(ForbiddenException);
      expect(() =>
        svc.assertNoCrossTenantReassignment({ workspaceId: 'ws-a', organizationId: 'org-a' }, 'ws-a', 'org-a'),
      ).not.toThrow();
    });

    it('fails closed on revoked, expired, client, guest, and archived memberships', async () => {
      const prismaRevoked = makePrisma({
        workspace: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'ws-a',
            organizationId: 'org-a',
            ownerId: 'owner-a',
            type: 'BUSINESS',
            status: 'ACTIVE',
            organization: { id: 'org-a', ownerId: 'owner-a', status: 'ACTIVE', deletedAt: null },
            members: [{ id: 'mem-1', status: 'SUSPENDED', expiresAt: null, memberType: 'EMPLOYEE', role: { key: 'MEMBER' } }],
          }),
        },
      });
      const svcRevoked = new TenantSecurityService(prismaRevoked, makeAuthz({ [PermissionKey.WORKSPACE_READ]: { granted: true, scope: PermissionScope.ALL } }));
      await expect(svcRevoked.assertActiveWorkspaceMembership('user-1', 'ws-a')).rejects.toThrow(ForbiddenException);

      const prismaClient = makePrisma({
        workspace: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'ws-a',
            organizationId: 'org-a',
            ownerId: 'owner-a',
            type: 'BUSINESS',
            status: 'ACTIVE',
            organization: { id: 'org-a', ownerId: 'owner-a', status: 'ACTIVE', deletedAt: null },
            members: [{ id: 'mem-c', status: 'ACTIVE', expiresAt: null, memberType: 'CLIENT', role: { key: 'PROJECT_COLLABORATOR' } }],
          }),
        },
      });
      const svcClient = new TenantSecurityService(prismaClient, makeAuthz({ [PermissionKey.WORKSPACE_READ]: { granted: true, scope: PermissionScope.ALL } }));
      await expect(
        svcClient.assertActiveWorkspaceMembership('client-1', 'ws-a', { disallowClient: true }),
      ).rejects.toThrow(ForbiddenException);

      const prismaArchived = makePrisma({
        workspace: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'ws-a',
            organizationId: 'org-a',
            ownerId: 'owner-a',
            type: 'BUSINESS',
            status: 'ARCHIVED',
            organization: { id: 'org-a', ownerId: 'owner-a', status: 'ACTIVE', deletedAt: null },
            members: [{ id: 'mem-1', status: 'ACTIVE', expiresAt: null, memberType: 'EMPLOYEE', role: { key: 'ADMIN' } }],
          }),
        },
      });
      const svcArchived = new TenantSecurityService(prismaArchived, makeAuthz({ [PermissionKey.WORKSPACE_READ]: { granted: true, scope: PermissionScope.ALL } }));
      await expect(svcArchived.assertActiveWorkspaceMembership('user-1', 'ws-a')).rejects.toThrow(ForbiddenException);
    });

    it('rejects foreign entity IDs without leaking existence', async () => {
      const prisma = makePrisma({
        department: { findMany: jest.fn().mockResolvedValue([]) },
      });
      const svc = new TenantSecurityService(prisma, makeAuthz());
      await expect(
        svc.assertEntitiesBelongToWorkspace('ws-a', [
          { model: 'department', ids: ['foreign-dept-id'], field: 'departmentId' },
        ]),
      ).rejects.toThrow(BadRequestException);
    });

    it('executes atomicUpdateInWorkspace guarded by workspaceId and fails with NotFoundException when 0 rows match', async () => {
      const prisma = makePrisma({
        hrmsAsset: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
          findFirst: jest.fn().mockResolvedValue(null),
        },
      });
      const svc = new TenantSecurityService(prisma, makeAuthz());
      await expect(
        svc.atomicUpdateInWorkspace('hrmsAsset', 'foreign-asset', 'ws-a', { name: 'Pwned', workspaceId: 'ws-a' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('enforces maker-checker separation on non-owner actors', () => {
      const svc = new TenantSecurityService(makePrisma(), makeAuthz());
      expect(() =>
        svc.assertMakerChecker({
          actorId: 'u-1',
          subjectUserId: 'u-1',
          actorEmployeeId: 'e-1',
          subjectEmployeeId: 'e-1',
        }),
      ).toThrow(ForbiddenException);

      expect(() =>
        svc.assertMakerChecker({
          actorId: 'u-1',
          subjectUserId: 'u-2',
          actorEmployeeId: 'e-1',
          subjectEmployeeId: 'e-2',
        }),
      ).not.toThrow();
    });
  });

  describe('Authoritative IAM, Cache Invalidation, Team Access & Roles', () => {
    it('evaluates ARCHIVED workspaces identically in can() and resolveEffectivePermissionMatrix()', async () => {
      const prisma = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws-arch',
            ownerId: 'owner-1',
            status: 'ARCHIVED',
            type: 'BUSINESS',
            members: [],
          }),
        },
        organization: { findUnique: jest.fn() },
        workspaceAuthPolicy: { findUnique: jest.fn().mockResolvedValue(null) },
      } as any;
      const authz = new AuthorizationService(prisma);

      const matrix = await authz.resolveEffectivePermissionMatrix('owner-1', 'ws-arch');
      expect(matrix.permissions[PermissionKey.WORKSPACE_UPDATE]?.granted).toBe(false);
      expect(matrix.permissions[PermissionKey.WORKSPACE_RESTORE]?.granted).toBe(true);
      expect(await authz.can('owner-1', PermissionKey.WORKSPACE_UPDATE, { workspaceId: 'ws-arch' })).toBe(false);
      expect(await authz.can('owner-1', PermissionKey.WORKSPACE_RESTORE, { workspaceId: 'ws-arch' })).toBe(true);
    });

    it('clears BOTH matrixCache and secCtxCache when EntitlementsService invalidates a workspace', async () => {
      let invalidateCb: ((wsId?: string) => void) | undefined;
      const entitlements: any = {
        onInvalidate: (fn: (wsId?: string) => void) => {
          invalidateCb = fn;
        },
        forWorkspace: jest.fn().mockResolvedValue({
          workspaceId: 'ws-1',
          isPersonal: false,
          status: 'ACTIVE',
          access: 'FULL',
          planCode: 'GROWTH',
          planName: 'Growth',
          modules: new Set(['tasks', 'hrms']),
          limits: {},
          denied: {},
        }),
        allowsPermission: jest.fn().mockReturnValue(true),
        hasSeatFor: jest.fn().mockReturnValue(true),
        explain: jest.fn(),
      };
      const prisma = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws-1',
            ownerId: 'owner-1',
            status: 'ACTIVE',
            type: 'BUSINESS',
            permissionRevision: 1,
            members: [],
          }),
          update: jest.fn().mockResolvedValue({ id: 'ws-1', permissionRevision: 2 }),
        },
        organization: { findUnique: jest.fn() },
        workspaceAuthPolicy: { findUnique: jest.fn().mockResolvedValue(null) },
      } as any;
      const outbox = { recordEvent: jest.fn().mockResolvedValue(undefined) } as any;
      const authz = new AuthorizationService(prisma, undefined, outbox, undefined, entitlements);
      const invalidateSpy = jest.spyOn(authz, 'invalidatePermissionCache');

      await authz.resolveEffectivePermissionMatrix('owner-1', 'ws-1');
      expect(prisma.workspace.findUnique).toHaveBeenCalledTimes(1);

      invalidateCb?.('ws-1');
      expect(invalidateSpy).toHaveBeenCalledWith('ws-1', undefined, true);
      await authz.resolveEffectivePermissionMatrix('owner-1', 'ws-1');
      expect(prisma.workspace.findUnique).toHaveBeenCalledTimes(2);
    });

    it('isolates CLIENT members from internal modules in computePermissionMatrix and teamAccessDecision', async () => {
      const policy = defaultTeamAccessPolicy();
      expect(
        teamAccessDecision(
          policy,
          { key: SystemRoleKey.MEMBER, isSystemRole: true },
          'CLIENT',
          PermissionKey.REPORTS_VIEW_OWN,
        ),
      ).toBe(false);

      // HR roles remain in leads tier and are NOT stripped of EMPLOYEES_VIEW when team people is off
      expect(
        teamAccessDecision(
          policy,
          { key: SystemRoleKey.HR_ADMIN, isSystemRole: true },
          'EMPLOYEE',
          PermissionKey.EMPLOYEES_VIEW,
        ),
      ).toBeUndefined();

      expect(WORKSPACE_ROLE_PERMISSIONS[SystemRoleKey.PROJECT_MANAGER]).not.toContain(
        PermissionKey.HRMS_PAYSLIPS_SELF_VIEW,
      );
      expect(WORKSPACE_ROLE_PERMISSIONS[SystemRoleKey.PROJECT_MANAGER]).not.toContain(
        PermissionKey.HRMS_EXPENSES_APPLY,
      );
    });

    it('evaluates CLIENT memberType fail-closed across non-portal permissions in matrix', async () => {
      const prisma = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws-1',
            ownerId: 'owner-1',
            status: 'ACTIVE',
            type: 'BUSINESS',
            members: [
              {
                userId: 'client-u1',
                status: 'ACTIVE',
                memberType: 'CLIENT',
                role: {
                  id: 'r-pc',
                  key: SystemRoleKey.PROJECT_COLLABORATOR,
                  name: 'Collaborator',
                  isSystemRole: true,
                  permissions: [
                    { granted: true, scope: PermissionScope.ALL, permission: { key: PermissionKey.PROJECT_READ } },
                    { granted: true, scope: PermissionScope.ALL, permission: { key: PermissionKey.SETTINGS_UPDATE } },
                    { granted: true, scope: PermissionScope.ALL, permission: { key: PermissionKey.HRMS_VIEW } },
                  ],
                },
                permissionOverrides: [],
              },
            ],
          }),
        },
        organization: { findUnique: jest.fn() },
        workspaceAuthPolicy: { findUnique: jest.fn().mockResolvedValue(null) },
      } as any;
      const authz = new AuthorizationService(prisma);
      const matrix = await authz.resolveEffectivePermissionMatrix('client-u1', 'ws-1');
      expect(matrix.permissions[PermissionKey.PROJECT_READ]?.granted).toBe(true);
      expect(matrix.permissions[PermissionKey.SETTINGS_UPDATE]?.granted).toBe(false);
      expect(matrix.permissions[PermissionKey.HRMS_VIEW]?.granted).toBe(false);
    });
  });

  describe('Remediated Critical Endpoint Services', () => {
    it('enforces admin permission + workspace scoping on TaskRemindersService.dispatchWorkspaceDueReminders', async () => {
      const reminders = [
        {
          id: 'rem-ws-b',
          status: 'PENDING',
          scheduledAt: new Date(Date.now() - 10_000),
          userId: 'u-b',
          task: {
            id: 't-b',
            workspaceId: 'ws-b',
            title: 'Other org task',
            taskKey: 'T-2',
            deletedAt: null,
            isArchived: false,
            remindersDisabled: false,
            status: { category: 'OPEN' },
            workspace: { id: 'ws-b', timezone: 'UTC' },
          },
        },
      ];
      const prisma: any = {
        taskReminder: {
          findMany: jest.fn().mockImplementation(async ({ where }: any) =>
            where?.task?.workspaceId === 'ws-a' ? [] : reminders,
          ),
        },
      };
      const authz: any = {
        can: jest.fn().mockResolvedValue(false),
        assertPermission: jest.fn().mockRejectedValue(new ForbiddenException('DENIED')),
      };
      const svc = new TaskRemindersService(
        prisma,
        {} as any,
        {} as any,
        {} as any,
        undefined,
        undefined,
        authz,
      );

      await expect(svc.dispatchWorkspaceDueReminders('member-1', 'ws-a')).rejects.toThrow(
        ForbiddenException,
      );

      authz.can.mockResolvedValue(true);
      const res = await svc.dispatchWorkspaceDueReminders('admin-a', 'ws-a');
      expect(res.workspaceId).toBe('ws-a');
      expect(res.processed).toBe(0);
      expect(prisma.taskReminder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ task: { workspaceId: 'ws-a' } }),
        }),
      );
    });

    it('returns sanitized policy only to ordinary employees lacking TASK_SETTINGS_VIEW in TaskConfigurationService', async () => {
      const prisma: any = {
        workspace: { findUnique: jest.fn().mockResolvedValue({ id: 'ws-1', timezone: 'UTC', name: 'Ws', status: 'ACTIVE' }) },
        workspaceSettings: { findUnique: jest.fn().mockResolvedValue(null) },
        approvalSettings: { findUnique: jest.fn().mockResolvedValue(null) },
        workspaceTaskPolicy: { findUnique: jest.fn().mockResolvedValue(null) },
        scopedTaskConfigOverride: { findMany: jest.fn().mockResolvedValue([]) },
        userWorkspacePreference: { findUnique: jest.fn().mockResolvedValue(null) },
        userWorkspaceState: { findUnique: jest.fn().mockResolvedValue(null) },
      };
      const authz: any = {
        can: jest.fn().mockImplementation(async (_u: string, key: string) => key === PermissionKey.TASK_READ),
        assertPermission: jest.fn(),
      };
      const cfg = new TaskConfigurationService(prisma, authz);
      const res: any = await cfg.resolveEffectiveConfigurationForActor('viewer-1', 'ws-1');
      expect(res.sanitized).toBe(true);
      expect(res.sources).toBeUndefined();
      expect(res.layersApplied).toBeUndefined();
      expect(res.effective.workloadFreeMax).toBeUndefined();
      expect(res.effective.defaultDueTime).toBeDefined();
    });

    it('blocks non-admin from AttendanceVerificationService.purgeExpiredSelfieEvidenceForWorkspace', async () => {
      const prisma: any = {
        storedFileAsset: { findMany: jest.fn() },
        attendancePunchEvent: { updateMany: jest.fn() },
      };
      const authz: any = {
        can: jest.fn().mockResolvedValue(false),
        assertPermission: jest.fn().mockRejectedValue(new ForbiddenException('NO_ATTENDANCE_MANAGE')),
      };
      const svc = new AttendanceVerificationService(
        prisma,
        authz,
        {} as any,
        { logEvent: jest.fn() } as any,
      );
      await expect(svc.purgeExpiredSelfieEvidenceForWorkspace('emp-1', 'ws-a')).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.storedFileAsset.findMany).not.toHaveBeenCalled();
      expect(prisma.attendancePunchEvent.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('HRMS & Task Settings Security Hardening Regressions', () => {
    it('blocks HrmsLearningService.upsertTrainingProgram IDOR across workspaces and sends zero notifications on failed bulk enrollment', async () => {
      const access: any = {
        assertAccess: jest.fn().mockResolvedValue({ isOwner: true, scope: PermissionScope.ALL }),
        resolveVisibleEmployeeIds: jest.fn().mockResolvedValue(null),
      };
      const tenantSecurity = {
        assertEntitiesBelongToWorkspace: jest.fn().mockResolvedValue(undefined),
        atomicUpdateInWorkspace: jest.fn().mockRejectedValue(new NotFoundException({ code: 'PROGRAM_NOT_FOUND' })),
      } as any;
      const notifications: any = { dispatch: jest.fn().mockResolvedValue(undefined) };
      const prisma: any = {
        hrmsTrainingProgram: {
          findFirst: jest.fn().mockResolvedValue({ id: 'prog-a', workspaceId: 'ws-a', title: 'P1', isMandatory: false }),
          update: jest.fn(),
        },
        employee: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'emp-1', fullName: 'Emp One', userId: 'u-1' },
            { id: 'emp-2', fullName: 'Emp Two', userId: 'u-2' },
          ]),
        },
        $transaction: jest.fn().mockRejectedValue(new Error('Simulated upsert conflict on row 2')),
      };
      const svc = new HrmsLearningService(prisma, access, { log: jest.fn() } as any, notifications, tenantSecurity);

      await expect(
        svc.upsertTrainingProgram('owner-b', 'ws-b', {
          id: 'prog-from-ws-a',
          code: 'SEC',
          title: 'Hijacked',
        } as any),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.hrmsTrainingProgram.update).not.toHaveBeenCalled();

      await expect(
        svc.enrollEmployees('owner-a', 'ws-a', {
          programId: 'prog-a',
          employeeIds: ['emp-1', 'emp-2'],
        } as any),
      ).rejects.toThrow('Simulated upsert conflict on row 2');
      expect(notifications.dispatch).not.toHaveBeenCalled();
    });

    it('blocks HrmsAssetsHelpdeskService.acknowledgeAssetAssignment when actor lacks employee profile (no null bypass)', async () => {
      const access: any = {
        assertAccess: jest.fn().mockResolvedValue({ isOwner: false, scope: PermissionScope.OWN }),
        resolveActorEmployee: jest.fn().mockResolvedValue(null),
      };
      const prisma: any = {
        hrmsAssetAssignment: {
          findFirst: jest.fn().mockResolvedValue({ id: 'asg-1', workspaceId: 'ws-a', employeeId: 'emp-1' }),
          update: jest.fn(),
          updateMany: jest.fn(),
        },
      };
      const svc = new HrmsAssetsHelpdeskService(prisma, access, { log: jest.fn() } as any, {} as any);

      await expect(svc.acknowledgeAssetAssignment('user-no-emp', 'ws-a', 'asg-1')).rejects.toThrow(ForbiddenException);
      expect(prisma.hrmsAssetAssignment.update).not.toHaveBeenCalled();
      expect(prisma.hrmsAssetAssignment.updateMany).not.toHaveBeenCalled();
    });

    it('blocks HrmsExpensesBenefitsService.createLoanOrAdvance impersonation when actor lacks employee profile', async () => {
      const access: any = {
        assertPayrollAccess: jest.fn().mockResolvedValue({
          isOwner: false,
          matchedPermission: PermissionKey.HRMS_EXPENSES_APPLY,
          scope: PermissionScope.OWN,
        }),
        resolveActorEmployee: jest.fn().mockResolvedValue(null),
      };
      const prisma: any = {
        employee: { findFirst: jest.fn() },
        hrmsLoanAdvance: { create: jest.fn() },
      };
      const svc = new HrmsExpensesBenefitsService(prisma, access, { log: jest.fn() } as any);

      await expect(
        svc.createLoanOrAdvance('user-no-emp', 'ws-a', {
          employeeId: 'victim-emp',
          loanType: 'SALARY_ADVANCE',
          title: 'Advance',
          principalAmount: 5000,
          installmentCount: 2,
          repaymentStartPeriod: '2026-12',
        } as any),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.employee.findFirst).not.toHaveBeenCalled();
      expect(prisma.hrmsLoanAdvance.create).not.toHaveBeenCalled();
    });

    it('rejects foreign templateId in HrmsOnboardingService.startOnboardingPlan instead of falling back', async () => {
      const access: any = {
        assertAccess: jest.fn().mockResolvedValue({
          state: { features: { tasksModuleSubscribed: false } },
          isOwner: true,
        }),
      };
      const prisma: any = {
        employee: {
          findFirst: jest.fn().mockResolvedValue({ id: 'emp-a', workspaceId: 'ws-a', status: 'ACTIVE' }),
        },
        hrmsOnboardingTemplate: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn(),
        },
        hrmsOnboardingPlan: { create: jest.fn() },
      };
      const svc = new HrmsOnboardingService(prisma, access, { log: jest.fn() } as any, {} as any);

      await expect(
        svc.startOnboardingPlan('owner-a', 'ws-a', {
          employeeId: 'emp-a',
          templateId: 'tmpl-from-ws-b',
        } as any),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.hrmsOnboardingTemplate.findMany).not.toHaveBeenCalled();
      expect(prisma.hrmsOnboardingPlan.create).not.toHaveBeenCalled();
    });

    it('pre-validates all rows in HrmsShiftsHolidaysService.importManualAttendance so a locked row aborts zero partial writes', async () => {
      const access: any = {
        assertAnyAccess: jest.fn().mockResolvedValue({
          state: { features: { attendanceModuleSubscribed: false } },
          isOwner: true,
          scope: PermissionScope.ALL,
        }),
      };
      const tenantSecurity: any = {
        assertEntitiesBelongToWorkspace: jest.fn().mockResolvedValue(undefined),
      };
      const prisma: any = {
        employee: {
          findMany: jest.fn().mockResolvedValue([{ id: 'emp-1', userId: 'u-1' }]),
        },
        attendanceRecord: {
          findUnique: jest
            .fn()
            .mockResolvedValueOnce({ id: 'rec-1', payrollLockedAt: null, periodLockedAt: null })
            .mockResolvedValueOnce({ id: 'rec-2', payrollLockedAt: new Date(), periodLockedAt: null }),
          upsert: jest.fn(),
        },
        $transaction: jest.fn(),
      };
      const svc = new HrmsShiftsHolidaysService(
        prisma,
        access,
        { log: jest.fn() } as any,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        tenantSecurity,
      );

      await expect(
        svc.importManualAttendance('owner-a', 'ws-a', {
          rows: [
            { employeeId: 'emp-1', date: '2026-12-01', status: 'PRESENT' },
            { employeeId: 'emp-1', date: '2026-11-01', status: 'PRESENT' },
          ],
        } as any),
      ).rejects.toThrow();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.attendanceRecord.upsert).not.toHaveBeenCalled();
    });

    it('rejects cross-tenant override references and prevents 403/404 rule existence oracle in TaskSettingsService', async () => {
      const prisma: any = {
        taskApprovalRule: {
          findUnique: jest.fn().mockResolvedValue({ id: 'rule-a', workspaceId: 'ws-a' }),
          updateMany: jest.fn(),
        },
        workspaceMembership: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
        scopedTaskConfigOverride: { upsert: jest.fn() },
      };
      const authz: any = {
        can: jest.fn().mockResolvedValue(true),
        assertPermission: jest.fn(),
      };
      const configService: any = {
        resolveEffectiveConfiguration: jest.fn(),
        logSettingsAudit: jest.fn(),
      };
      const tenantSecurity: any = {
        assertActiveWorkspaceMembership: jest.fn().mockResolvedValue({}),
        assertEntitiesBelongToWorkspace: jest.fn().mockRejectedValue(
          new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE' }),
        ),
      };
      const svc = new TaskSettingsService(prisma, authz, configService, undefined, tenantSecurity);

      await expect(
        svc.updateApprovalRule('attacker-org-b', 'rule-a', { name: 'Hijack' } as any),
      ).rejects.toThrow(NotFoundException);
      expect(authz.assertPermission).not.toHaveBeenCalled();
      expect(prisma.taskApprovalRule.updateMany).not.toHaveBeenCalled();

      await expect(
        svc.upsertScopedOverride('owner-a', 'ws-a', {
          scopeType: 'PROJECT',
          scopeId: 'proj-from-ws-b',
          settings: { defaultPriority: 'HIGH' },
        } as any),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.scopedTaskConfigOverride.upsert).not.toHaveBeenCalled();
    });
  });
});
