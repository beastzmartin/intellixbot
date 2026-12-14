import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { WorkspacesService } from '../../src/modules/workspaces/services/workspaces.service';
import { InvitationsService } from '../../src/modules/invitations/services/invitations.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { DevFallbackStore, DEV_ADMIN_USER_ID } from '../../src/core/database/dev-fallback.store';
import {
  PermissionKey,
  resolveDefaultWorkspaceModules,
} from '../../src/modules/rbac/constants/permissions.constant';

describe('Multi-Workspace Isolation, Lifecycle & Unified Invitations Unit Tests', () => {
  describe('AuthorizationService — Personal Workspace & Module/Guest Scoping', () => {
    let authz: AuthorizationService;
    let prisma: any;

    beforeEach(() => {
      prisma = {
        workspace: { findUnique: jest.fn() },
        organization: { findUnique: jest.fn() },
        role: { findUnique: jest.fn(), findFirst: jest.fn() },
        permission: { findMany: jest.fn() },
      };
      authz = new AuthorizationService(prisma as PrismaService);
    });

    it('blocks non-owners from accessing a PERSONAL workspace even if a stray membership exists', async () => {
      prisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_personal_1',
        type: 'PERSONAL',
        ownerId: 'user_owner',
        status: 'ACTIVE',
        enabledModules: JSON.stringify(resolveDefaultWorkspaceModules('PERSONAL')),
        members: [
          {
            id: 'mem_stray',
            userId: 'user_intruder',
            status: 'ACTIVE',
            role: {
              id: 'role_admin',
              key: 'ADMIN',
              name: 'Admin',
              permissions: [
                {
                  granted: true,
                  scope: 'ALL',
                  permission: { key: PermissionKey.TASK_READ },
                },
              ],
            },
            permissionOverrides: [],
          },
        ],
      });

      const intruderAllowed = await authz.can('user_intruder', PermissionKey.TASK_READ, {
        workspaceId: 'ws_personal_1',
      });
      expect(intruderAllowed).toBe(false);

      const ownerAllowed = await authz.can('user_owner', PermissionKey.TASK_READ, {
        workspaceId: 'ws_personal_1',
      });
      expect(ownerAllowed).toBe(true);
    });

    it('denies access when an expired temporary GUEST tries to perform workspace actions', async () => {
      prisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_biz_1',
        type: 'ORGANIZATION',
        ownerId: 'user_owner',
        status: 'ACTIVE',
        enabledModules: JSON.stringify(resolveDefaultWorkspaceModules('BUSINESS')),
        members: [
          {
            id: 'mem_guest',
            userId: 'user_guest',
            status: 'ACTIVE',
            memberType: 'GUEST',
            expiresAt: new Date(Date.now() - 60_000), // expired 1 minute ago
            role: {
              id: 'role_guest',
              key: 'GUEST',
              name: 'Guest',
              permissions: [
                {
                  granted: true,
                  scope: 'ASSIGNED',
                  permission: { key: PermissionKey.TASK_READ },
                },
              ],
            },
            permissionOverrides: [],
          },
        ],
      });

      const allowed = await authz.can('user_guest', PermissionKey.TASK_READ, {
        workspaceId: 'ws_biz_1',
      });
      expect(allowed).toBe(false);
    });

    it('enforces per-member moduleAccess disables even when role grants the underlying permission', async () => {
      prisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_biz_1',
        type: 'ORGANIZATION',
        ownerId: 'user_owner',
        status: 'ACTIVE',
        enabledModules: JSON.stringify(['tasks', 'projects', 'reports']),
        members: [
          {
            id: 'mem_emp',
            userId: 'user_emp',
            status: 'ACTIVE',
            memberType: 'EMPLOYEE',
            moduleAccess: JSON.stringify({ projects: false }),
            role: {
              id: 'role_member',
              key: 'MEMBER',
              name: 'Member',
              permissions: [
                {
                  granted: true,
                  scope: 'ALL',
                  permission: { key: PermissionKey.PROJECT_READ },
                },
              ],
            },
            permissionOverrides: [],
          },
        ],
      });

      const projectAllowed = await authz.can('user_emp', PermissionKey.PROJECT_READ, {
        workspaceId: 'ws_biz_1',
      });
      expect(projectAllowed).toBe(false);
    });
  });

  describe('WorkspacesService — Duplication Isolation, Seat Limits & Guest Conversion', () => {
    let service: WorkspacesService;
    let prisma: any;
    let authz: any;
    let audit: any;

    beforeEach(() => {
      prisma = {
        workspace: { findUnique: jest.fn(), create: jest.fn() },
        workspaceMembership: { count: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
        workspaceSubscription: { findUnique: jest.fn() },
        task: { count: jest.fn() },
        project: { count: jest.fn() },
        department: { count: jest.fn() },
        departmentMember: { count: jest.fn() },
        taskApproval: { count: jest.fn() },
        automationRule: { count: jest.fn() },
        taskTemplate: { findMany: jest.fn().mockResolvedValue([]) },
        projectTemplate: { findMany: jest.fn().mockResolvedValue([]) },
        $transaction: jest.fn(),
      };
      authz = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        getSystemRoleId: jest.fn().mockResolvedValue('role_owner_id'),
        validateDelegationCeiling: jest.fn().mockResolvedValue(undefined),
        invalidatePermissionCache: jest.fn(),
      };
      audit = {
        log: jest.fn().mockResolvedValue(undefined),
        logEvent: jest.fn().mockResolvedValue(undefined),
      };
      service = new WorkspacesService(prisma as PrismaService, authz, audit);
    });

    it('rejects duplicating a PERSONAL workspace to keep personal data private', async () => {
      prisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_personal',
        type: 'PERSONAL',
        ownerId: 'user_1',
        settings: null,
        roles: [],
      });

      await expect(
        service.duplicateWorkspace('user_1', 'ws_personal', { name: 'Clone Personal' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('detects when subscription seat capacity is exhausted', async () => {
      prisma.workspaceSubscription.findUnique.mockResolvedValue({
        workspaceId: 'ws_1',
        planCode: 'STARTER',
        memberLimit: 5,
      });
      prisma.workspaceMembership.count.mockResolvedValue(5);

      const seats = await service.checkSubscriptionSeatAvailability('ws_1');
      expect(seats.allowed).toBe(false);
      expect(seats.availableSeats).toBe(0);
    });

    it('promotes a temporary GUEST into a permanent EMPLOYEE and clears expiresAt', async () => {
      prisma.workspaceMembership.findUnique.mockResolvedValue({
        id: 'mem_guest',
        workspaceId: 'ws_1',
        userId: 'user_guest',
        memberType: 'GUEST',
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 86_400_000),
        user: { id: 'user_guest', displayName: 'Guest User', phoneNumber: '+919999999999' },
        workspace: { id: 'ws_1', type: 'ORGANIZATION' },
      });

      const txMock = {
        memberPermissionOverride: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        workspaceMembership: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          update: jest.fn().mockResolvedValue({
            id: 'mem_guest',
            memberType: 'EMPLOYEE',
            expiresAt: null,
          }),
        },
        employee: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'emp_new' }),
        },
        departmentMember: {
          upsert: jest.fn().mockResolvedValue({}),
        },
      };
      prisma.$transaction.mockImplementation(async (cb: any) => cb(txMock));

      const updated = await service.convertGuestToMember('user_admin', 'ws_1', 'mem_guest', {
        memberType: 'EMPLOYEE',
        roleId: 'role_member',
        designation: 'Full-Time Designer',
      });

      expect(updated.memberType).toBe('EMPLOYEE');
      expect(txMock.workspaceMembership.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            memberType: 'EMPLOYEE',
            expiresAt: null,
            roleId: 'role_member',
          }),
        }),
      );
    });
  });

  describe('InvitationsService — Unified Guardrails, Reusable Ceiling & Client Delegation', () => {
    let service: InvitationsService;
    let prisma: any;
    let authz: any;
    let projectClientsService: any;

    beforeEach(() => {
      prisma = {
        workspace: { findUnique: jest.fn() },
        role: { findUnique: jest.fn(), findFirst: jest.fn() },
        invitation: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
        workspaceMembership: { findUnique: jest.fn(), findFirst: jest.fn(), count: jest.fn().mockResolvedValue(1) },
        workspaceSubscription: { findUnique: jest.fn().mockResolvedValue(null) },
        user: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn() },
      };
      authz = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        validateDelegationCeiling: jest.fn().mockResolvedValue(undefined),
        getSystemRoleId: jest.fn().mockResolvedValue('role_member'),
      };
      projectClientsService = {
        attachExistingClient: jest.fn().mockResolvedValue({ attached: true, inviteUrl: 'https://app/client' }),
        inviteNewClient: jest.fn().mockResolvedValue({ invited: true, clientId: 'cli_1', inviteUrl: 'https://app/client' }),
      };

      service = new InvitationsService(
        prisma as PrismaService,
        { normalizePhone: jest.fn((p: string) => p) } as any,
        authz,
        { log: jest.fn().mockResolvedValue(undefined), logEvent: jest.fn().mockResolvedValue(undefined) } as any,
        undefined,
        undefined,
        undefined,
        { get: jest.fn().mockReturnValue('http://localhost:3000') } as any,
        projectClientsService,
        undefined,
      );
    });

    it('blocks sending invitations into a PERSONAL workspace', async () => {
      prisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_personal',
        name: 'My Personal Workspace',
        type: 'PERSONAL',
        ownerId: 'user_1',
      });

      await expect(
        service.createInvitation('user_1', {
          workspaceId: 'ws_personal',
          invitationType: 'EMPLOYEE',
          recipientEmail: 'friend@example.com',
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it('blocks creating reusable invite links for privileged ADMIN or OWNER roles', async () => {
      prisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_biz',
        name: 'Acme HQ',
        type: 'ORGANIZATION',
        ownerId: 'user_1',
      });
      prisma.role.findUnique.mockResolvedValue({
        id: 'role_admin',
        key: 'ADMIN',
        name: 'Administrator',
      });

      await expect(
        service.createInvitation('user_1', {
          workspaceId: 'ws_biz',
          invitationType: 'ADMIN',
          roleId: 'role_admin',
          isReusableLink: true,
        } as any),
      ).rejects.toThrow(ForbiddenException);
    });

    it('delegates EXTERNAL_CLIENT invitations to ProjectClientsService without creating employee memberships', async () => {
      prisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_biz',
        name: 'Acme HQ',
        type: 'ORGANIZATION',
      });

      const res = await service.createInvitation('user_1', {
        workspaceId: 'ws_biz',
        invitationType: 'EXTERNAL_CLIENT',
        projectIds: ['proj_1'],
        fullName: 'Client Contact',
        recipientEmail: 'client@partner.com',
        companyName: 'Partner Co',
      } as any);

      expect(projectClientsService.inviteNewClient).toHaveBeenCalledTimes(1);
      expect(prisma.invitation.create).not.toHaveBeenCalled();
      expect(res.isClientInvitation).toBe(true);
    });

    it('blocks PERSONAL workspace invitations via DevFallbackStore with BadRequestException when PostgreSQL is offline', async () => {
      const devStore = new DevFallbackStore();
      const offlinePrisma = {
        workspace: {
          findUnique: jest.fn().mockRejectedValue(new Error("Can't reach database server at localhost:5432")),
        },
        role: {
          findFirst: jest.fn().mockRejectedValue(new Error("Can't reach database server at localhost:5432")),
        },
      };
      const offlineService = new InvitationsService(
        offlinePrisma as any,
        { normalizeToE164: jest.fn((p: string) => p), maskPhoneNumber: jest.fn((p: string) => p) } as any,
        authz,
        { log: jest.fn().mockResolvedValue(undefined), logEvent: jest.fn().mockResolvedValue(undefined) } as any,
        undefined,
        undefined,
        undefined,
        { get: jest.fn().mockReturnValue('http://localhost:3000') } as any,
        projectClientsService,
        undefined,
        devStore,
      );

      await expect(
        offlineService.createInvitation(DEV_ADMIN_USER_ID, {
          workspaceId: 'personal_ws_dev_1',
          invitationType: 'EMPLOYEE',
          allowLinkOnly: true,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it('creates a Business workspace invitation via DevFallbackStore when PostgreSQL is offline', async () => {
      const devStore = new DevFallbackStore();
      const dbErr = new Error("Can't reach database server at localhost:5432");
      const offlinePrisma = {
        workspace: { findUnique: jest.fn().mockRejectedValue(dbErr) },
        role: { findUnique: jest.fn().mockRejectedValue(dbErr), findFirst: jest.fn().mockRejectedValue(dbErr) },
        user: { findUnique: jest.fn().mockRejectedValue(dbErr) },
        workspaceMembership: {
          findFirst: jest.fn().mockRejectedValue(dbErr),
          count: jest.fn().mockRejectedValue(dbErr),
        },
        workspaceSubscription: { findUnique: jest.fn().mockRejectedValue(dbErr) },
        invitation: {
          updateMany: jest.fn().mockRejectedValue(dbErr),
          create: jest.fn().mockRejectedValue(dbErr),
          update: jest.fn().mockRejectedValue(dbErr),
        },
      };
      const realAuthz = new AuthorizationService(offlinePrisma as any, devStore);
      const offlineService = new InvitationsService(
        offlinePrisma as any,
        { normalizeToE164: jest.fn((p: string) => p), maskPhoneNumber: jest.fn((p: string) => p) } as any,
        realAuthz,
        { log: jest.fn().mockResolvedValue(undefined), logEvent: jest.fn().mockRejectedValue(dbErr) } as any,
        undefined,
        undefined,
        undefined,
        { get: jest.fn().mockReturnValue('http://localhost:3000') } as any,
        projectClientsService,
        undefined,
        devStore,
      );

      const created = await offlineService.createInvitation(DEV_ADMIN_USER_ID, {
        workspaceId: 'ws_dev_admin_1',
        invitationType: 'EMPLOYEE',
        fullName: 'Dev Invitee',
        recipientEmail: 'dev.invitee@example.com',
        allowLinkOnly: true,
      } as any);

      expect(created.shareToken).toBeTruthy();
      expect(created.inviteUrl).toContain('/invitations/accept?token=');
      expect(created.invitation.workspaceId).toBe('ws_dev_admin_1');
      expect(devStore.invitations.size).toBe(1);
    });
  });
});
