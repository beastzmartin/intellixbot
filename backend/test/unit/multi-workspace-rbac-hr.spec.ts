import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { RolesService } from '../../src/modules/rbac/services/roles.service';
import { WorkspacesService } from '../../src/modules/workspaces/services/workspaces.service';
import { UserContextService } from '../../src/modules/user-context/services/user-context.service';
import { InvitationsService } from '../../src/modules/invitations/services/invitations.service';
import { EmployeesService } from '../../src/modules/hr/services/employees.service';
import { LeaveService } from '../../src/modules/hr/services/leave.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { IntellixService } from '../../src/modules/auth/providers/intellix/intellix.service';
import { PhoneService } from '../../src/modules/auth/services/phone.service';
import {
  PermissionKey,
  PermissionScope,
  SystemRoleKey,
} from '../../src/modules/rbac/constants/permissions.constant';
import { PrismaService } from '../../src/core/database/prisma.service';
import { ConfigService } from '@nestjs/config';

describe('Multi-Workspace, Members, Invitations, Granular RBAC & HR Suite', () => {
  describe('1. Granular RBAC Scopes, Explicit DENY Overrides & Delegation Ceiling', () => {
    let authz: AuthorizationService;
    let prisma: any;

    beforeEach(() => {
      prisma = {
        workspace: { findUnique: jest.fn() },
        organization: { findUnique: jest.fn() },
        role: { findUnique: jest.fn(), findFirst: jest.fn() },
        permission: { findMany: jest.fn() },
      };
      authz = new AuthorizationService(prisma as unknown as PrismaService);
    });

    it('should enforce explicit DENY override precedence over role ALLOW grants', async () => {
      prisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_1',
        ownerId: 'owner_1',
        status: 'ACTIVE',
        organizationId: null,
        members: [
          {
            id: 'mem_1',
            userId: 'admin_1',
            status: 'ACTIVE',
            role: {
              id: 'role_admin',
              key: SystemRoleKey.ADMIN,
              name: 'Workspace Admin',
              isSystemRole: true,
              permissions: [
                {
                  granted: true,
                  scope: PermissionScope.ALL,
                  permission: { key: PermissionKey.TASK_DELETE },
                },
                {
                  granted: true,
                  scope: PermissionScope.TEAM,
                  permission: { key: PermissionKey.ATTENDANCE_VIEW },
                },
              ],
            },
            permissionOverrides: [
              {
                effect: 'DENY',
                scope: PermissionScope.NO_ACCESS,
                permission: { key: PermissionKey.TASK_DELETE },
              },
            ],
          },
        ],
      });

      const canDelete = await authz.can('admin_1', PermissionKey.TASK_DELETE, {
        workspaceId: 'ws_1',
      });
      expect(canDelete).toBe(false);

      const attScope = await authz.getEffectiveScope('admin_1', PermissionKey.ATTENDANCE_VIEW, {
        workspaceId: 'ws_1',
      });
      expect(attScope).toBe(PermissionScope.TEAM);
    });

    it('should block delegating a scope or owner-only permission beyond actor authority', async () => {
      prisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_1',
        ownerId: 'owner_1',
        status: 'ACTIVE',
        organizationId: null,
        members: [
          {
            id: 'mem_mgr',
            userId: 'mgr_1',
            status: 'ACTIVE',
            role: {
              id: 'role_mgr',
              key: SystemRoleKey.MANAGER,
              name: 'Manager',
              isSystemRole: true,
              permissions: [
                {
                  granted: true,
                  scope: PermissionScope.TEAM,
                  permission: { key: PermissionKey.EMPLOYEES_VIEW },
                },
              ],
            },
            permissionOverrides: [],
          },
        ],
      });

      // Manager has TEAM scope on EMPLOYEES_VIEW -> cannot grant ALL scope
      await expect(
        authz.assertCanDelegatePermissions('mgr_1', 'ws_1', [
          { key: PermissionKey.EMPLOYEES_VIEW, scope: PermissionScope.ALL, granted: true },
        ]),
      ).rejects.toThrow(ForbiddenException);

      // Cannot grant OWNER-only permission
      await expect(
        authz.assertCanDelegatePermissions('mgr_1', 'ws_1', [
          { key: PermissionKey.WORKSPACE_DELETE, scope: PermissionScope.ALL, granted: true },
        ]),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should immediately reflect cache invalidation on permission updates', async () => {
      prisma.workspace.findUnique
        .mockResolvedValueOnce({
          id: 'ws_1',
          ownerId: 'owner_1',
          status: 'ACTIVE',
          members: [
            {
              userId: 'user_2',
              status: 'ACTIVE',
              role: {
                id: 'r1',
                key: 'MEMBER',
                name: 'Member',
                isSystemRole: true,
                permissions: [
                  { granted: true, scope: PermissionScope.OWN, permission: { key: PermissionKey.TASK_READ } },
                ],
              },
              permissionOverrides: [],
            },
          ],
        })
        .mockResolvedValueOnce({
          id: 'ws_1',
          ownerId: 'owner_1',
          status: 'ACTIVE',
          members: [
            {
              userId: 'user_2',
              status: 'ACTIVE',
              role: {
                id: 'r1',
                key: 'MEMBER',
                name: 'Member',
                isSystemRole: true,
                permissions: [],
              },
              permissionOverrides: [],
            },
          ],
        });

      const first = await authz.resolveEffectivePermissionMatrix('user_2', 'ws_1');
      expect(first.permissions[PermissionKey.TASK_READ]?.granted).toBe(true);

      authz.invalidatePermissionCache('ws_1', 'user_2');
      const second = await authz.resolveEffectivePermissionMatrix('user_2', 'ws_1');
      expect(second.permissions[PermissionKey.TASK_READ]).toBeUndefined();
    });
  });

  describe('2. Multi-Workspace Switching & Lifecycle Safeguards', () => {
    it('should switch workspace cleanly and reject unauthorized workspace switching', async () => {
      const prisma: any = {
        workspace: {
          findUnique: jest.fn(),
        },
        userWorkspacePreference: {
          upsert: jest.fn().mockResolvedValue({}),
        },
        workspaceMembership: {
          update: jest.fn().mockResolvedValue({}),
        },
        user: {
          update: jest.fn().mockResolvedValue({}),
        },
        userWorkspaceState: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
      };
      const authz: any = {
        getUserEffectivePermissions: jest.fn().mockResolvedValue([PermissionKey.WORKSPACE_READ]),
        resolveEffectivePermissionMatrix: jest.fn().mockResolvedValue({
          isOwner: false,
          workspaceStatus: 'ACTIVE',
          role: { id: 'r_mgr', key: 'MANAGER', name: 'Manager', isSystemRole: true },
          permissions: {},
        }),
        resolveUserSecurityContext: jest.fn().mockResolvedValue({
          userId: 'user_multi',
          workspaceId: 'ws_c',
          workspaceName: 'Workspace C',
          workspaceType: 'TEAM',
          workspaceStatus: 'ACTIVE',
          isOwner: false,
          membershipStatus: 'ACTIVE',
          memberType: 'EMPLOYEE',
          role: { id: 'r_mgr', key: 'MANAGER', name: 'Manager', isSystemRole: true },
          enabledModules: ['tasks', 'projects', 'reports'],
          memberModuleAccess: {},
          effectivePermissions: [PermissionKey.WORKSPACE_READ],
          permissionScopes: {},
          departmentIds: [],
          managedDepartmentIds: [],
          managedTeamScope: [],
          projectAccess: [],
          clientAccess: [],
          guestAccess: { isGuest: false, scopedProjectIds: [], scopedTaskIds: [], expiresAt: null },
          permissionRevision: 1,
        }),
      };

      const ctxService = new UserContextService(
        prisma,
        {} as any,
        {} as any,
        authz,
      );

      prisma.workspace.findUnique.mockResolvedValueOnce({
        id: 'ws_c',
        name: 'Workspace C',
        slug: 'ws-c',
        ownerId: 'other_owner',
        organizationId: null,
        status: 'ACTIVE',
        type: 'TEAM',
        members: [{ id: 'm_c', userId: 'user_multi', status: 'ACTIVE', role: { id: 'r_mgr', name: 'Manager', key: 'MANAGER' } }],
      });

      const res = await ctxService.switchWorkspace('user_multi', 'ws_c');
      expect(res.activeWorkspaceId).toBe('ws_c');
      expect(res.workspace.role?.key).toBe('MANAGER');
      expect(prisma.userWorkspacePreference.upsert).toHaveBeenCalled();

      // Unauthorized workspace switch rejected
      prisma.workspace.findUnique.mockResolvedValueOnce({
        id: 'ws_secret',
        ownerId: 'someone_else',
        status: 'ACTIVE',
        members: [],
      });
      await expect(ctxService.switchWorkspace('user_multi', 'ws_secret')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('should require owner and exact confirmation for permanent workspace deletion', async () => {
      const prisma: any = {
        workspace: { findUnique: jest.fn(), update: jest.fn() },
      };
      const service = new WorkspacesService(
        prisma,
        { invalidatePermissionCache: jest.fn() } as any,
        { logEvent: jest.fn() } as any,
      );

      prisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_team',
        name: 'Acme Core',
        type: 'TEAM',
        ownerId: 'owner_1',
        status: 'ACTIVE',
      });

      await expect(
        service.permanentDeleteWorkspace('non_owner', 'ws_team', { confirmationText: 'Acme Core' }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.permanentDeleteWorkspace('owner_1', 'ws_team', { confirmationText: 'WRONG' }),
      ).rejects.toThrow(BadRequestException);

      await service.permanentDeleteWorkspace('owner_1', 'ws_team', { confirmationText: 'Acme Core' });
      expect(prisma.workspace.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'ws_team' },
          data: expect.objectContaining({ status: 'DELETED' }),
        }),
      );
    });
  });

  describe('3. Invitations: WhatsApp Template Safety, Employee Creation & Concurrency Protection', () => {
    it('should report meaningful configuration error when INTELLIX_INVITATION_TEMPLATE is not configured', async () => {
      const config = new ConfigService({
        intellix: {
          apiUrl: 'https://crmapi.intellixapi.com/api/meta',
          apiVersion: 'v19.0',
          phoneNumberId: '123',
          accessToken: '',
          authTemplate: 'authentication_template',
          invitationTemplate: '',
        },
      });
      const intellix = new IntellixService(config);
      const res = await intellix.sendWorkspaceInvitation({
        recipientPhoneNumber: '+919876543210',
        workspaceName: 'Acme',
        inviterName: 'Admin',
        roleName: 'Member',
        acceptUrl: 'http://localhost:3000/invitations/accept?token=abc',
      });

      expect(res.success).toBe(false);
      expect(res.status).toBe('CONFIGURATION_ERROR');
      expect(res.errorCode).toBe('INVITATION_TEMPLATE_NOT_CONFIGURED');
    });

    it('should prevent concurrent double-acceptance and provision membership + employee atomically', async () => {
      const prisma: any = {
        invitation: {
          findUnique: jest.fn(),
          update: jest.fn(),
        },
        workspaceMembership: {
          upsert: jest.fn().mockResolvedValue({ id: 'mem_new' }),
          update: jest.fn().mockResolvedValue({}),
        },
        employee: {
          count: jest.fn().mockResolvedValue(0),
          findUnique: jest.fn().mockResolvedValue(null),
          upsert: jest.fn().mockResolvedValue({ id: 'emp_1', employeeCode: 'EMP-0001' }),
        },
        user: {
          findUnique: jest.fn().mockResolvedValue({
            displayName: 'Jane Doe',
            email: 'jane@acme.com',
            phoneNumber: '+919876543211',
            avatarUrl: null,
          }),
        },
        departmentMember: { upsert: jest.fn().mockResolvedValue({}) },
        userWorkspacePreference: { upsert: jest.fn().mockResolvedValue({}) },
        notification: { create: jest.fn().mockResolvedValue({}) },
        $transaction: jest.fn((cb) => cb(prisma)),
      };

      const invService = new InvitationsService(
        prisma,
        new PhoneService(),
        { invalidatePermissionCache: jest.fn() } as any,
        { logEvent: jest.fn() } as any,
      );

      // Simulate invitation already accepted inside serializable tx
      prisma.invitation.findUnique
        .mockResolvedValueOnce({
          id: 'inv_1',
          workspaceId: 'ws_1',
          recipientPhoneNumber: '+919876543211',
          roleId: 'role_member',
          departmentId: 'dept_eng',
          invitedBy: 'admin_1',
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 86400000),
        })
        .mockResolvedValueOnce({ id: 'inv_1', status: 'ACCEPTED' });

      await expect(
        invService.acceptInvitation('user_jane', '+919876543211', 'inv_1'),
      ).rejects.toThrow(ConflictException);

      // Fresh pending invitation succeeds and creates Employee + DepartmentMember + Notification
      prisma.invitation.findUnique
        .mockResolvedValueOnce({
          id: 'inv_2',
          workspaceId: 'ws_1',
          recipientPhoneNumber: '+919876543211',
          roleId: 'role_member',
          departmentId: 'dept_eng',
          designation: 'Engineer',
          invitedBy: 'admin_1',
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 86400000),
        })
        .mockResolvedValueOnce({ id: 'inv_2', status: 'PENDING' });
      prisma.invitation.update.mockResolvedValueOnce({ id: 'inv_2', status: 'ACCEPTED' });

      const accepted = await invService.acceptInvitation('user_jane', '+919876543211', 'inv_2');
      expect(accepted.membershipId).toBe('mem_new');
      expect(accepted.employeeId).toBe('emp_1');
      expect(prisma.employee.upsert).toHaveBeenCalled();
      expect(prisma.departmentMember.upsert).toHaveBeenCalled();
      expect(prisma.notification.create).toHaveBeenCalled();
    });
  });

  describe('4. HR Scope Isolation & Audit Log Secret Redaction', () => {
    it('should block a manager from approving leave requests outside their authorized department/team scope', async () => {
      const prisma: any = {
        employee: {
          findMany: jest.fn().mockResolvedValue([{ id: 'emp_id_in_team', userId: 'emp_in_team' }]),
        },
        department: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        leaveRequest: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'leave_other',
            workspaceId: 'ws_1',
            userId: 'emp_other_dept',
            employeeId: 'emp_id_other_dept',
            status: 'PENDING',
          }),
          update: jest.fn(),
        },
      };
      const authz: any = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.TEAM),
      };
      const empService = new EmployeesService(prisma, authz, { logEvent: jest.fn() } as any);
      const leaveService = new LeaveService(
        prisma,
        authz,
        empService,
        { logEvent: jest.fn() } as any,
        {} as any,
      );

      await expect(
        leaveService.approveLeaveRequest('mgr_1', 'ws_1', 'leave_other'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should redact passwords, OTPs, and tokens from audit log payloads', async () => {
      const prisma: any = {
        auditLog: {
          create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
        },
      };
      const audit = new AuditService(prisma);

      await audit.logEvent({
        userId: 'user_1',
        workspaceId: 'ws_1',
        action: 'auth.verify',
        resourceType: 'session',
        newValues: {
          otp: '123456',
          accessToken: 'secret-jwt-token',
          nested: { password: 'p@ss', safeField: 'visible' },
        },
      });

      const callArg = prisma.auditLog.create.mock.calls[0][0].data;
      const parsed = JSON.parse(callArg.newValues);
      expect(parsed.otp).toBe('[REDACTED]');
      expect(parsed.accessToken).toBe('[REDACTED]');
      expect(parsed.nested.password).toBe('[REDACTED]');
      expect(parsed.nested.safeField).toBe('visible');
    });
  });
});
