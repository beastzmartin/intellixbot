import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import {
  PermissionKey,
  SystemRoleKey,
} from '../../src/modules/rbac/constants/permissions.constant';

describe('AuthorizationService Unit Tests', () => {
  let service: AuthorizationService;
  let prisma: PrismaService;

  beforeEach(() => {
    prisma = {
      workspace: {
        findUnique: jest.fn(),
      },
      organization: {
        findUnique: jest.fn(),
      },
      role: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
      },
      permission: {
        findMany: jest.fn(),
      },
    } as unknown as PrismaService;

    service = new AuthorizationService(prisma);
  });

  describe('can()', () => {
    it('should deny by default when context has neither organizationId nor workspaceId', async () => {
      const allowed = await service.can('user_1', PermissionKey.ORGANIZATION_UPDATE, {});
      expect(allowed).toBe(false);
    });

    it('should allow workspace owner unconditionally for workspace-scoped actions', async () => {
      (prisma.workspace.findUnique as jest.Mock).mockResolvedValue({
        id: 'ws_1',
        ownerId: 'user_owner',
        status: 'ACTIVE',
        members: [],
      });

      const allowed = await service.can('user_owner', PermissionKey.WORKSPACE_UPDATE, {
        workspaceId: 'ws_1',
      });
      expect(allowed).toBe(true);
    });

    it('should deny if workspace is archived unless restoring', async () => {
      (prisma.workspace.findUnique as jest.Mock).mockResolvedValue({
        id: 'ws_1',
        ownerId: 'user_owner',
        status: 'ARCHIVED',
        members: [],
      });

      const cannotUpdate = await service.can('user_owner', PermissionKey.WORKSPACE_UPDATE, {
        workspaceId: 'ws_1',
      });
      expect(cannotUpdate).toBe(false);

      const canRestore = await service.can('user_owner', PermissionKey.WORKSPACE_RESTORE, {
        workspaceId: 'ws_1',
      });
      expect(canRestore).toBe(true);
    });

    it('should allow member with matching permission in workspace', async () => {
      (prisma.workspace.findUnique as jest.Mock).mockResolvedValue({
        id: 'ws_1',
        ownerId: 'user_owner',
        status: 'ACTIVE',
        members: [
          {
            userId: 'user_member',
            status: 'ACTIVE',
            role: {
              permissions: [
                { permission: { key: PermissionKey.WORKSPACE_MEMBERS_INVITE } },
                { permission: { key: PermissionKey.WORKSPACE_READ } },
              ],
            },
          },
        ],
      });

      const allowed = await service.can('user_member', PermissionKey.WORKSPACE_MEMBERS_INVITE, {
        workspaceId: 'ws_1',
      });
      expect(allowed).toBe(true);

      const denied = await service.can('user_member', PermissionKey.WORKSPACE_DELETE, {
        workspaceId: 'ws_1',
      });
      expect(denied).toBe(false);
    });

    it('should allow organization owner for org-linked workspace', async () => {
      (prisma.workspace.findUnique as jest.Mock).mockResolvedValue({
        id: 'ws_org_1',
        ownerId: 'someone_else',
        organizationId: 'org_1',
        status: 'ACTIVE',
        members: [],
      });

      (prisma.organization.findUnique as jest.Mock).mockResolvedValue({
        id: 'org_1',
        ownerId: 'org_owner',
        status: 'ACTIVE',
        members: [],
      });

      const allowed = await service.can('org_owner', PermissionKey.WORKSPACE_UPDATE, {
        workspaceId: 'ws_org_1',
      });
      expect(allowed).toBe(true);
    });

    it('should evaluate organization-scoped permissions', async () => {
      (prisma.organization.findUnique as jest.Mock).mockResolvedValue({
        id: 'org_1',
        ownerId: 'org_owner',
        status: 'ACTIVE',
        members: [
          {
            userId: 'org_admin',
            status: 'ACTIVE',
            role: {
              permissions: [
                { permission: { key: PermissionKey.ORGANIZATION_UPDATE } },
                { permission: { key: PermissionKey.ORGANIZATION_MEMBERS_INVITE } },
              ],
            },
          },
        ],
      });

      const ownerAllowed = await service.can('org_owner', PermissionKey.ORGANIZATION_DELETE, {
        organizationId: 'org_1',
      });
      expect(ownerAllowed).toBe(true);

      const adminAllowed = await service.can('org_admin', PermissionKey.ORGANIZATION_UPDATE, {
        organizationId: 'org_1',
      });
      expect(adminAllowed).toBe(true);

      const adminDenied = await service.can('org_admin', PermissionKey.ORGANIZATION_DELETE, {
        organizationId: 'org_1',
      });
      expect(adminDenied).toBe(false);
    });
  });

  describe('assertPermission()', () => {
    it('should throw ForbiddenException if permission is denied', async () => {
      (prisma.organization.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(
        service.assertPermission('user_1', PermissionKey.ORGANIZATION_UPDATE, {
          organizationId: 'org_1',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should not throw if permission is granted', async () => {
      (prisma.organization.findUnique as jest.Mock).mockResolvedValue({
        id: 'org_1',
        ownerId: 'user_1',
        status: 'ACTIVE',
        members: [],
      });

      await expect(
        service.assertPermission('user_1', PermissionKey.ORGANIZATION_UPDATE, {
          organizationId: 'org_1',
        }),
      ).resolves.not.toThrow();
    });
  });

  describe('validateDelegationCeiling()', () => {
    it('should prevent assigning permissions the actor does not possess', async () => {
      (prisma.workspace.findUnique as jest.Mock).mockResolvedValue({
        id: 'ws_1',
        ownerId: 'other_owner',
      });

      (prisma.role.findUnique as jest.Mock).mockResolvedValue({
        id: 'role_target',
        scope: 'WORKSPACE',
        key: 'CUSTOM_ROLE',
        permissions: [
          { permission: { key: PermissionKey.WORKSPACE_READ } },
          { permission: { key: PermissionKey.WORKSPACE_DELETE } },
        ],
      });

      jest
        .spyOn(service, 'getUserEffectivePermissions')
        .mockResolvedValue([PermissionKey.WORKSPACE_READ]);

      await expect(
        service.validateDelegationCeiling('actor_1', 'role_target', {
          workspaceId: 'ws_1',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should allow assigning permissions when they are a strict subset of actor permissions', async () => {
      (prisma.workspace.findUnique as jest.Mock).mockResolvedValue({
        id: 'ws_1',
        ownerId: 'other_owner',
      });

      (prisma.role.findUnique as jest.Mock).mockResolvedValue({
        id: 'role_target',
        scope: 'WORKSPACE',
        key: 'CUSTOM_ROLE',
        permissions: [{ permission: { key: PermissionKey.WORKSPACE_READ } }],
      });

      const entry = (scope: string) => ({ granted: true, scope, source: 'ROLE' });
      jest.spyOn(service, 'resolveEffectivePermissionMatrix').mockResolvedValue({
        permissions: {
          [PermissionKey.WORKSPACE_READ]: entry('ALL'),
          [PermissionKey.WORKSPACE_UPDATE]: entry('ALL'),
        },
      } as any);

      await expect(
        service.validateDelegationCeiling('actor_1', 'role_target', {
          workspaceId: 'ws_1',
        }),
      ).resolves.not.toThrow();
    });
  });

  describe('getSystemRoleId()', () => {
    it('should resolve system role ID or throw NotFoundException if not seeded', async () => {
      (prisma.role.findFirst as jest.Mock).mockResolvedValueOnce({ id: 'role_sys_owner' });

      const roleId = await service.getSystemRoleId(SystemRoleKey.OWNER, 'WORKSPACE');
      expect(roleId).toBe('role_sys_owner');

      (prisma.role.findFirst as jest.Mock).mockResolvedValueOnce(null);
      await expect(service.getSystemRoleId(SystemRoleKey.ADMIN, 'ORGANIZATION')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
