import { BadRequestException } from '@nestjs/common';
import { WorkspacesService } from '../../src/modules/workspaces/services/workspaces.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

describe('WorkspacesService Integration Tests', () => {
  let service: WorkspacesService;
  let prisma: PrismaService;
  let authz: AuthorizationService;
  let audit: AuditService;

  beforeEach(() => {
    prisma = {
      workspace: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      workspaceMembership: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        count: jest.fn(),
      },
      role: {
        findFirst: jest.fn(),
      },
      $transaction: jest.fn((callback) => callback(prisma)),
    } as unknown as PrismaService;

    authz = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
      can: jest.fn().mockResolvedValue(true),
      getSystemRoleId: jest.fn().mockResolvedValue('sys_role_owner'),
      validateDelegationCeiling: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuthorizationService;

    audit = {
      logEvent: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    service = new WorkspacesService(prisma, authz, audit);
  });

  describe('createWorkspace()', () => {
    it('should assert WORKSPACE_CREATE in organization when organizationId is supplied', async () => {
      (prisma.workspace.create as jest.Mock).mockResolvedValue({ id: 'ws_org_1' });

      await service.createWorkspace('user_1', {
        name: 'Engineering',
        organizationId: 'org_1',
      });

      expect(authz.assertPermission).toHaveBeenCalledWith(
        'user_1',
        PermissionKey.WORKSPACE_CREATE,
        {
          organizationId: 'org_1',
        },
      );
      expect(prisma.workspace.create).toHaveBeenCalled();
      expect(prisma.workspaceMembership.create).toHaveBeenCalled();
    });

    it('should create standalone workspace without organization assertion', async () => {
      (prisma.workspace.create as jest.Mock).mockResolvedValue({ id: 'ws_standalone' });

      await service.createWorkspace('user_1', {
        name: 'My Team',
      });

      expect(authz.assertPermission).not.toHaveBeenCalled();
      expect(prisma.workspace.create).toHaveBeenCalled();
    });
  });

  describe('leaveWorkspace()', () => {
    it('should prevent sole supreme owner from leaving without transferring ownership', async () => {
      (prisma.workspace.findUnique as jest.Mock).mockResolvedValue({
        id: 'ws_1',
        ownerId: 'user_owner',
      });

      await expect(service.leaveWorkspace('user_owner', 'ws_1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should allow regular active member to leave successfully', async () => {
      (prisma.workspace.findUnique as jest.Mock).mockResolvedValue({
        id: 'ws_1',
        ownerId: 'user_other_owner',
      });
      (prisma.workspaceMembership.findUnique as jest.Mock).mockResolvedValue({
        id: 'mem_reg',
        userId: 'user_member',
        workspaceId: 'ws_1',
        status: 'ACTIVE',
      });

      await service.leaveWorkspace('user_member', 'ws_1');

      // The membership is kept as a REMOVED anchor, the same as an administrator removal
      expect(prisma.workspaceMembership.delete).not.toHaveBeenCalled();
      expect(prisma.workspaceMembership.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'mem_reg' },
          data: expect.objectContaining({ status: 'REMOVED' }),
        }),
      );
      expect(audit.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'membership.removed' }),
      );
    });
  });

  describe('archiveWorkspace() & restoreWorkspace()', () => {
    it('should prevent archiving a personal workspace', async () => {
      (prisma.workspace.findUnique as jest.Mock).mockResolvedValue({
        id: 'ws_pers',
        type: 'PERSONAL',
        ownerId: 'user_1',
      });

      await expect(service.archiveWorkspace('user_1', 'ws_pers')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should archive and restore workspace and log audit events', async () => {
      (prisma.workspace.findUnique as jest.Mock).mockResolvedValue({
        id: 'ws_team',
        type: 'TEAM',
        ownerId: 'user_1',
      });

      await service.archiveWorkspace('user_1', 'ws_team');
      expect(prisma.workspace.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'ws_team' },
          data: expect.objectContaining({ status: 'ARCHIVED' }),
        }),
      );

      await service.restoreWorkspace('user_1', 'ws_team');
      expect(prisma.workspace.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'ws_team' },
          data: expect.objectContaining({ status: 'ACTIVE' }),
        }),
      );
    });
  });
});
