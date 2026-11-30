import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { InvitationsService } from '../../src/modules/invitations/services/invitations.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { PhoneService } from '../../src/modules/auth/services/phone.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';

describe('InvitationsService Integration Tests', () => {
  let service: InvitationsService;
  let prisma: PrismaService;
  let phoneService: PhoneService;
  let authz: AuthorizationService;
  let audit: AuditService;

  beforeEach(() => {
    prisma = {
      invitation: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      role: {
        findUnique: jest.fn(),
      },
      organizationMembership: {
        findUnique: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({ id: 'mem_org_1' }),
      },
      workspaceMembership: {
        findUnique: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({ id: 'mem_ws_1' }),
      },
      user: {
        findUnique: jest.fn(),
      },
      $transaction: jest.fn((callback) => callback(prisma)),
    } as unknown as PrismaService;

    phoneService = new PhoneService();

    authz = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
      validateDelegationCeiling: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuthorizationService;

    audit = {
      logEvent: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    service = new InvitationsService(prisma, phoneService, authz, audit);
  });

  describe('createInvitation()', () => {
    it('should reject invitation if neither or both org and workspace are provided', async () => {
      await expect(
        service.createInvitation('user_inviter', {
          recipientPhoneNumber: '+919876543210',
          roleId: 'role_1',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createInvitation('user_inviter', {
          recipientPhoneNumber: '+919876543210',
          roleId: 'role_1',
          organizationId: 'org_1',
          workspaceId: 'ws_1',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should normalize phone, check existing active invitation, and create with token hash', async () => {
      (prisma.invitation.findFirst as jest.Mock).mockResolvedValue(null);
      (prisma.role.findUnique as jest.Mock).mockResolvedValue({
        id: 'role_1',
        scope: 'ORGANIZATION',
        permissions: [],
      });
      (prisma.organizationMembership.findUnique as jest.Mock).mockResolvedValue(null);
      (prisma.invitation.create as jest.Mock).mockResolvedValue({
        id: 'inv_1',
        recipientPhoneNumber: '+919876543210',
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 7 * 86400000),
      });

      const result = await service.createInvitation('user_inviter', {
        recipientPhoneNumber: '9876543210', // Raw phone
        organizationId: 'org_1',
        roleId: 'role_1',
      });

      expect(result.invitation.id).toBe('inv_1');
      expect(result.shareToken).toBeDefined();
      expect(result.shareToken).toHaveLength(64); // 32 hex bytes = 64 chars
      expect(result.automatedDeliveryStatus).toBe('BLOCKED');
      expect(prisma.invitation.create).toHaveBeenCalled();
    });
  });

  describe('acceptInvitation()', () => {
    it('should reject if accepting user phone number does not match recipient phone', async () => {
      (prisma.invitation.findUnique as jest.Mock).mockResolvedValue({
        id: 'inv_1',
        tokenHash: 'some_hash',
        recipientPhoneNumber: '+919876543210',
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 100000),
      });

      await expect(
        service.acceptInvitation('user_impostor', '+919999999999', 'inv_1'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should reject if invitation is expired', async () => {
      (prisma.invitation.findUnique as jest.Mock).mockResolvedValue({
        id: 'inv_1',
        tokenHash: 'some_hash',
        recipientPhoneNumber: '+919876543210',
        status: 'PENDING',
        expiresAt: new Date(Date.now() - 1000), // Expired
      });

      await expect(
        service.acceptInvitation('user_legit', '+919876543210', 'inv_1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should atomically accept invitation and create membership when phone matches', async () => {
      (prisma.invitation.findUnique as jest.Mock).mockResolvedValue({
        id: 'inv_1',
        tokenHash: 'hash_123',
        recipientPhoneNumber: '+919876543210',
        organizationId: 'org_1',
        roleId: 'role_member',
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 100000),
      });

      (prisma.invitation.update as jest.Mock).mockResolvedValue({
        id: 'inv_1',
        status: 'ACCEPTED',
      });

      const res = await service.acceptInvitation('user_legit', '+919876543210', 'inv_1');
      expect(res.membershipId).toBe('mem_org_1');
      expect(prisma.invitation.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'inv_1' },
          data: expect.objectContaining({ status: 'ACCEPTED' }),
        }),
      );
      expect(prisma.organizationMembership.upsert).toHaveBeenCalled();
      expect(audit.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'invitation.accepted' }),
      );
    });
  });
});
