import { BadRequestException, ConflictException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  PRIVILEGED_ROLES,
  isPrivilegedRoleKey,
  LoginMethod,
} from '../../src/modules/auth/auth.constants';
import { JwtAuthGuard } from '../../src/modules/auth/guards/jwt-auth.guard';
import { AuthRepository } from '../../src/modules/auth/services/auth-repository.service';
import { RecoveryService } from '../../src/modules/auth/services/recovery.service';
import { RestrictedScopeService } from '../../src/modules/auth/services/restricted-scope.service';
import { WorkspaceAuthPolicyAdminService } from '../../src/modules/auth/services/workspace-auth-policy-admin.service';
import { WorkspaceAuthPolicyService } from '../../src/modules/auth/services/workspace-auth-policy.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { requestAuthContext } from '../../src/modules/auth/request-auth-context';

describe('Part 5 Auth, Activation & Session Security Unit Regressions (SEC-14..17)', () => {
  describe('SEC-14 — Privileged Role Recognition & Recovery Assurance', () => {
    it('classifies HR_ADMIN, HR_EXECUTIVE, PAYROLL_MANAGER, REPORTING_MANAGER, sensitive custom roles, and active ORG_INHERITED admins as privileged', () => {
      for (const roleKey of ['HR_ADMIN', 'HR_EXECUTIVE', 'PAYROLL_MANAGER', 'REPORTING_MANAGER']) {
        expect(PRIVILEGED_ROLES.has(roleKey)).toBe(true);
        expect(isPrivilegedRoleKey(false, roleKey)).toBe(true);
      }
      expect(isPrivilegedRoleKey(false, 'MEMBER')).toBe(false);
      expect(
        isPrivilegedRoleKey(false, 'CUSTOM_PAYROLL_AUDITOR', {
          grantedPermissionKeys: [PermissionKey.HRMS_PAYROLL_APPROVE],
        }),
      ).toBe(true);
      expect(isPrivilegedRoleKey(false, null, { isOrgOwner: true })).toBe(true);
      expect(isPrivilegedRoleKey(false, null, { orgRoleKey: 'ADMIN' })).toBe(true);
    });

    it('detects privileged status across non-personal workspaces, custom role permissions, and active org memberships in AuthRepository.isPrivilegedAnywhere', async () => {
      const prisma: any = {
        platformAdmin: { count: jest.fn().mockResolvedValue(0) },
        workspace: { count: jest.fn().mockResolvedValue(0) },
        organization: { count: jest.fn().mockResolvedValue(0) },
        workspaceMembership: {
          count: jest.fn().mockResolvedValue(0),
          findMany: jest.fn().mockResolvedValue([
            {
              role: {
                key: 'CUSTOM_HR',
                permissions: [{ permission: { key: PermissionKey.HRMS_SETTINGS_MANAGE } }],
              },
              permissionOverrides: [],
            },
          ]),
        },
        organizationMembership: { count: jest.fn().mockResolvedValue(0) },
      };
      const repo = new AuthRepository(prisma);
      await expect(repo.isPrivilegedAnywhere('u-custom-hr')).resolves.toBe(true);
      expect(prisma.workspace.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ type: { not: 'PERSONAL' } }),
        }),
      );
    });

    it('binds RecoveryService second verification channel to the issued challenge channel', async () => {
      const repo: any = {
        findTicket: jest.fn().mockResolvedValue({
          id: 'tk-1',
          userId: 'u-priv',
          payload: JSON.stringify({ requirement: 'SECOND_CHANNEL', secondChannel: 'WHATSAPP' }),
        }),
        findUserById: jest.fn().mockResolvedValue({
          id: 'u-priv',
          status: 'ACTIVE',
          deletedAt: null,
          phoneNumber: '+14155550101',
          email: 'priv@example.com',
        }),
        spendTicketAttempt: jest.fn().mockResolvedValue(true),
      };
      const challenges: any = {
        verify: jest.fn().mockResolvedValue({
          challengeId: 'c-email',
          channel: 'EMAIL',
          identifier: 'priv@example.com',
        }),
      };
      const recovery = new RecoveryService(
        repo,
        challenges,
        {} as any,
        { assertAcceptable: jest.fn(), hash: jest.fn().mockResolvedValue('hash') } as any,
        { assertAccountActive: jest.fn() } as any,
        { isEnabled: jest.fn().mockResolvedValue(false) } as any,
        {} as any,
        {} as any,
        {} as any,
      );

      await expect(
        recovery.reset(
          { resetToken: 'rt', newPassword: 'StrongPassword123!', secondOtp: '123456', secondChallengeId: 'c-email' },
          { ipAddress: '127.0.0.1', userAgent: 'jest' },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('SEC-15 — WorkspaceAuthPolicyAdminService Member Methods & ORG_INHERITED Access', () => {
    it('evaluates status with memberMethods, accurate privileged status, and ORG_INHERITED admin access', async () => {
      const prisma: any = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            ownerId: 'owner-1',
            organizationId: 'org-1',
            visibility: 'PUBLIC',
            type: 'TEAM',
            status: 'ACTIVE',
            deletedAt: null,
            members: [
              {
                status: 'ACTIVE',
                expiresAt: null,
                allowedLoginMethods: JSON.stringify([LoginMethod.EMAIL_OTP]),
                role: { key: 'HR_ADMIN', permissions: [] },
                permissionOverrides: [],
              },
            ],
          }),
        },
        organization: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
      };
      const repo: any = {
        getWorkspacePolicy: jest.fn().mockResolvedValue({
          allowedMethods: JSON.stringify([LoginMethod.EMAIL_OTP, LoginMethod.PASSWORD]),
          privilegedAllowedMethods: JSON.stringify([LoginMethod.EMAIL_OTP, LoginMethod.WHATSAPP_OTP]),
          requireVerifiedEmail: false,
          requireVerifiedPhone: false,
          requireMfa: false,
          requireMfaForPrivileged: true,
          sessionMaxAgeMinutes: null,
          invitationExpiryDays: null,
          guestAccessDays: null,
        }),
      };
      const policies = new WorkspaceAuthPolicyService(repo, prisma);
      const authz: any = {
        getUserWorkspaceSecurityContext: jest.fn(),
        assertPermission: jest.fn(),
      };
      const admin = new WorkspaceAuthPolicyAdminService(repo, policies, authz, { logEvent: jest.fn() } as any);

      const status = await admin.status(
        { id: 'u-hr', emailVerifiedAt: new Date(), phoneVerifiedAt: new Date() } as any,
        { authMethods: JSON.stringify([LoginMethod.PASSWORD]), mfaVerifiedAt: null, lastAuthenticatedAt: new Date() } as any,
        'ws-1',
      );

      expect(status.satisfied).toBe(false);
      expect(status.requirements.map((r) => r.code)).toContain('MFA_REQUIRED');
      expect(status.requirements.map((r) => r.code)).toContain('LOGIN_METHOD_NOT_ALLOWED');
    });
  });

  describe('SEC-16 — Pending Account Activation & Conflict Protection', () => {
    it('atomically activates PENDING_ACTIVATION accounts and refuses conflicting or suspended accounts', async () => {
      const txUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
      const prisma: any = {
        user: {
          findFirst: jest
            .fn()
            .mockResolvedValueOnce({ id: 'u-pending-1' }) // byPhone
            .mockResolvedValueOnce(null) // byEmail
            .mockResolvedValueOnce(null) // tx phoneOther
            .mockResolvedValueOnce(null), // tx verifiedOther
          findMany: jest.fn().mockResolvedValue([{ id: 'u-pending-1' }]),
          updateMany: txUpdateMany,
        },
        invitation: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        $transaction: jest.fn(async (fn: any) => fn(prisma)),
      };
      // Populate inside tx mocks
      prisma.user.findUnique = jest
        .fn()
        .mockResolvedValueOnce({
          id: 'u-pending-1',
          status: 'PENDING_ACTIVATION',
          deletedAt: null,
          accountType: 'PROJECT_COLLABORATOR',
        })
        .mockResolvedValueOnce({
          id: 'u-pending-1',
          status: 'ACTIVE',
          phoneNumber: '+14155550199',
          email: 'colab@example.com',
          accountType: 'PROJECT_COLLABORATOR',
        });
      prisma.authMethod = { upsert: jest.fn().mockResolvedValue({}) };
      prisma.oAuthAccount = { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() };
      prisma.passwordCredential = { upsert: jest.fn() };

      const repo = new AuthRepository(prisma);
      const activated = await repo.claimOrActivatePendingAccount({
        verifiedPhone: '+14155550199',
        verifiedEmail: 'colab@example.com',
        profile: { displayName: 'Collaborator User', accountType: 'INTERNAL' },
      });

      expect(activated?.status).toBe('ACTIVE');
      expect(txUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'u-pending-1', status: 'PENDING_ACTIVATION', deletedAt: null },
          data: expect.objectContaining({
            status: 'ACTIVE',
            email: 'colab@example.com',
            phoneNumber: '+14155550199',
          }),
        }),
      );
      // Preserves PROJECT_COLLABORATOR rather than silently promoting to INTERNAL
      const updateData = txUpdateMany.mock.calls[0][0].data;
      expect(updateData.accountType).toBeUndefined();

      // Conflicting multiple pending invitations must fail with ConflictException
      prisma.user.findFirst
        .mockResolvedValueOnce({ id: 'u-a' })
        .mockResolvedValueOnce({ id: 'u-b' });
      prisma.user.findMany.mockResolvedValueOnce([{ id: 'u-a' }, { id: 'u-b' }]);
      await expect(
        repo.claimOrActivatePendingAccount({
          verifiedPhone: '+14155550199',
          verifiedEmail: 'other@example.com',
          profile: {},
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('SEC-17 — JwtAuthGuard Context, RestrictedScopeService & Permission Cache Expiry', () => {
    it('extracts body.workspaceId, rejects conflicting workspace identifiers, exempts PROJECT_COLLABORATOR phone gate, and rejects expired memberships', async () => {
      const secret = 'unit-test-jwt-secret-at-least-32-chars-long';
      const jwt = new JwtService({ secret });
      const accessToken = jwt.sign({ sub: 'u-1', sessionId: 's-1', status: 'ACTIVE' });

      const prisma: any = {
        session: {
          findUnique: jest.fn().mockResolvedValue({
            id: 's-1',
            userId: 'u-1',
            revokedAt: null,
            expiresAt: new Date(Date.now() + 60_000),
            lastActivityAt: new Date(),
            user: {
              id: 'u-1',
              status: 'ACTIVE',
              deletedAt: null,
              phoneVerifiedAt: null,
              accountType: 'PROJECT_COLLABORATOR',
            },
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        workspaceMembership: {
          findUnique: jest.fn().mockResolvedValue({
            status: 'ACTIVE',
            expiresAt: new Date(Date.now() - 1000), // expired temporary access
            workspace: { ownerId: 'owner-1', deletedAt: null },
          }),
          update: jest.fn().mockResolvedValue({}),
        },
      };
      const entitlements: any = {
        workspaceOf: jest.fn().mockResolvedValue('ws-task'),
        assertRequest: jest.fn().mockResolvedValue(undefined),
      };
      const guard = new JwtAuthGuard(
        jwt,
        { get: (k: string, d?: any) => (k === 'auth.jwtSecret' ? secret : d) } as any,
        prisma,
        undefined,
        undefined,
        entitlements,
      );

      // 1. Conflicting x-workspace-id vs body.workspaceId -> 400 WORKSPACE_CONTEXT_CONFLICT
      const conflictReq = {
        headers: { authorization: `Bearer ${accessToken}`, 'x-workspace-id': 'ws-a' },
        params: {},
        query: {},
        body: { workspaceId: 'ws-b' },
        method: 'POST',
        path: '/api/v1/tasks',
      };
      await expect(
        requestAuthContext.run({}, async () =>
          guard.canActivate({ switchToHttp: () => ({ getRequest: () => conflictReq }) } as any),
        ),
      ).rejects.toThrow(BadRequestException);

      // 2. Expired membership via body.workspaceId -> 403 MEMBERSHIP_INACTIVE (even with PROJECT_COLLABORATOR null phone)
      const expiredReq = {
        headers: { authorization: `Bearer ${accessToken}` },
        params: {},
        query: {},
        body: { workspaceId: 'ws-1' },
        method: 'POST',
        path: '/api/v1/tasks',
      };
      await expect(
        requestAuthContext.run({}, async () =>
          guard.canActivate({ switchToHttp: () => ({ getRequest: () => expiredReq }) } as any),
        ),
      ).rejects.toThrow(ForbiddenException);

      // 3. Mismatched workspace hint vs taskId owning workspace -> 403 WORKSPACE_CONTEXT_MISMATCH
      prisma.workspaceMembership.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        expiresAt: null,
        workspace: { ownerId: 'owner-1', deletedAt: null },
      });
      const mismatchReq = {
        headers: { authorization: `Bearer ${accessToken}`, 'x-workspace-id': 'ws-wrong' },
        params: { taskId: 't-1' },
        query: {},
        body: {},
        method: 'GET',
        path: '/api/v1/tasks/t-1',
      };
      await expect(
        requestAuthContext.run({}, async () =>
          guard.canActivate({ switchToHttp: () => ({ getRequest: () => mismatchReq }) } as any),
        ),
      ).rejects.toThrow(ForbiddenException);

      // 4. Legitimate PROJECT_COLLABORATOR without phoneVerifiedAt passes with matching workspaceId in body
      const okReq = {
        headers: { authorization: `Bearer ${accessToken}` },
        params: {},
        query: {},
        body: { workspaceId: 'ws-1' },
        method: 'POST',
        path: '/api/v1/tasks',
      };
      await expect(
        requestAuthContext.run({}, async () =>
          guard.canActivate({ switchToHttp: () => ({ getRequest: () => okReq }) } as any),
        ),
      ).resolves.toBe(true);
    });

    it('enforces expired/inactive membership denial in RestrictedScopeService and evicts expired secCtxCache entries in AuthorizationService', async () => {
      const restrictedPrisma: any = {
        workspaceMembership: {
          findFirst: jest.fn().mockResolvedValue({ id: 'mem-1' }),
          findUnique: jest.fn().mockResolvedValue({
            status: 'ACTIVE',
            expiresAt: new Date(Date.now() - 5000),
            memberType: 'GUEST',
            scopedProjectIds: JSON.stringify(['p-1']),
            scopedTaskIds: '[]',
            workspace: { ownerId: 'owner-1', deletedAt: null },
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        task: {
          findUnique: jest.fn().mockResolvedValue({
            workspaceId: 'ws-1',
            projectId: 'p-1',
            assignments: [{ id: 'a-1' }],
          }),
        },
      };
      const restricted = new RestrictedScopeService(restrictedPrisma);
      await expect(restricted.assertTask('u-guest', 't-1')).rejects.toThrow(ForbiddenException);

      const authz = new AuthorizationService({} as any);
      (authz as any).secCtxCache.set('ws-1:u-guest', {
        expiresAt: Date.now() + 60_000,
        data: {
          userId: 'u-guest',
          workspaceId: 'ws-1',
          guestAccess: {
            isGuest: true,
            scopedProjectIds: ['p-1'],
            scopedTaskIds: [],
            expiresAt: new Date(Date.now() - 2000).toISOString(),
          },
          permissionMatrix: {
            guestExpiresAt: new Date(Date.now() - 2000).toISOString(),
          },
        },
      });
      const computeSpy = jest
        .spyOn(authz as any, 'computePermissionMatrix')
        .mockResolvedValue({ workspaceStatus: 'FORBIDDEN', workspaceType: 'TEAM', permissions: {} });

      await (authz as any).computeUserSecurityContext('u-guest', 'ws-1');
      expect(computeSpy).toHaveBeenCalledWith('u-guest', 'ws-1');
      expect((authz as any).secCtxCache.has('ws-1:u-guest')).toBe(false);
    });
  });
});
