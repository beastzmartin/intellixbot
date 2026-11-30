import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { OrganizationsService } from '../../src/modules/organizations/services/organizations.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

describe('OrganizationsService Integration Tests', () => {
  let service: OrganizationsService;
  let prisma: PrismaService;
  let authz: AuthorizationService;
  let audit: AuditService;

  beforeEach(() => {
    prisma = {
      organization: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      organizationMembership: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn().mockResolvedValue({ id: 'mem_1' }),
        count: jest.fn(),
      },
      workspace: {
        findMany: jest.fn(),
        create: jest.fn(),
      },
      workspaceMembership: {
        create: jest.fn(),
      },
      teamMember: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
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

    service = new OrganizationsService(prisma, authz, audit);
  });

  describe('createOrganization()', () => {
    it('should throw BadRequestException if slug already exists', async () => {
      (prisma.organization.findUnique as jest.Mock).mockResolvedValue({ id: 'org_existing' });

      await expect(
        service.createOrganization('user_1', { name: 'Acme Corp', slug: 'acme' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should atomically create organization, owner membership, and default workspace', async () => {
      (prisma.organization.findUnique as jest.Mock).mockResolvedValue(null);

      const createdOrg = { id: 'org_new', name: 'Acme Corp', slug: 'acme', ownerId: 'user_1' };
      (prisma.organization.create as jest.Mock).mockResolvedValue(createdOrg);
      (prisma.workspace.create as jest.Mock).mockResolvedValue({ id: 'ws_default' });

      const result = await service.createOrganization('user_1', {
        name: 'Acme Corp',
        slug: 'acme',
      });

      expect(result).toEqual(createdOrg);
      expect(prisma.organization.create).toHaveBeenCalled();
      expect(prisma.organizationMembership.create).toHaveBeenCalled();
      expect(prisma.workspace.create).toHaveBeenCalled();
      expect(audit.logEvent).toHaveBeenCalled();
    });
  });

  describe('updateOrganization()', () => {
    it('should assert ORGANIZATION_UPDATE permission and update organization data', async () => {
      (prisma.organization.findUnique as jest.Mock).mockResolvedValue({
        id: 'org_1',
        name: 'Acme Old',
        settings: { defaultLanguage: 'en' },
      });
      (prisma.organization.update as jest.Mock).mockResolvedValue({
        id: 'org_1',
        name: 'Acme New',
        settings: { defaultLanguage: 'es' },
      });

      const updated = await service.updateOrganization('user_admin', 'org_1', {
        name: 'Acme New',
        settings: JSON.stringify({ defaultLanguage: 'es' }),
      });

      expect(authz.assertPermission).toHaveBeenCalledWith(
        'user_admin',
        PermissionKey.ORGANIZATION_UPDATE,
        { organizationId: 'org_1' },
      );
      expect(updated.name).toBe('Acme New');
    });
  });

  describe('transferOwnership()', () => {
    it('should enforce Supreme Owner role, update ownerId and promote new owner role', async () => {
      const org = { id: 'org_1', ownerId: 'user_owner', name: 'Acme' };
      (prisma.organization.findUnique as jest.Mock).mockResolvedValue(org);

      const targetMember = {
        id: 'mem_target',
        userId: 'user_new_owner',
        organizationId: 'org_1',
        status: 'ACTIVE',
      };
      (prisma.organizationMembership.findUnique as jest.Mock).mockResolvedValue(targetMember);

      await service.transferOwnership('user_owner', 'org_1', 'user_new_owner');

      expect(prisma.organization.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'org_1' },
          data: { ownerId: 'user_new_owner' },
        }),
      );
      expect(audit.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'organization.ownership.transferred' }),
      );
    });

    it('should reject if actor is not the current supreme owner', async () => {
      (prisma.organization.findUnique as jest.Mock).mockResolvedValue({
        id: 'org_1',
        ownerId: 'user_actual_owner',
      });

      await expect(
        service.transferOwnership('user_impostor', 'org_1', 'user_new_owner'),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('removeMember()', () => {
    it('should protect the supreme owner from being removed', async () => {
      (prisma.organizationMembership.findUnique as jest.Mock).mockResolvedValue({
        id: 'mem_owner',
        userId: 'user_owner',
        organizationId: 'org_1',
        status: 'ACTIVE',
        organization: { ownerId: 'user_owner' },
      });

      await expect(service.removeMember('user_admin', 'org_1', 'mem_owner')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('should remove non-owner member and log audit event', async () => {
      (prisma.organizationMembership.findUnique as jest.Mock).mockResolvedValue({
        id: 'mem_1',
        userId: 'user_member',
        organizationId: 'org_1',
        status: 'ACTIVE',
        organization: { ownerId: 'user_owner' },
      });

      await service.removeMember('user_admin', 'org_1', 'mem_1');

      expect(prisma.organizationMembership.delete).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'mem_1' },
        }),
      );
      expect(audit.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'membership.removed' }),
      );
    });
  });
});
