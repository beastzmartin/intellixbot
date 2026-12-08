import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtAuthGuard } from '../../src/modules/auth/guards/jwt-auth.guard';
import { ImpersonationService } from '../../src/modules/saas/platform/impersonation.service';

describe('Platform "log in as" (impersonation)', () => {
  const admin: any = { userId: 'admin-1', adminId: 'pa-1', roleKey: 'SUPER_ADMIN', roleName: 'Super Admin', isPrimaryOwner: false, permissions: ['users.impersonate'], label: 'Admin' };

  function service(over: Record<string, any> = {}) {
    const prisma: any = {
      user: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      platformAdmin: { findFirst: jest.fn().mockResolvedValue({ id: 'pa-1', status: 'ACTIVE' }) },
      platformImpersonation: {
        create: jest.fn().mockResolvedValue({ id: 'imp-1' }),
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
      session: { findUnique: jest.fn(), update: jest.fn() },
      ...over,
    };
    const sessions: any = { createSession: jest.fn().mockResolvedValue({ session: { id: 's-1' }, tokens: { accessToken: 'a', refreshToken: 's-1.r', expiresInSeconds: 900 } }) };
    const audit: any = { log: jest.fn().mockResolvedValue(undefined) };
    const events: any = { record: jest.fn().mockResolvedValue(undefined) };
    const email: any = { sendTransactionalEmail: jest.fn().mockResolvedValue({ success: true }) };
    return { svc: new ImpersonationService(prisma, sessions, audit, events, email), prisma, sessions, audit, email };
  }

  describe('issue', () => {
    it('needs a real reason and a sane duration', async () => {
      const { svc } = service();
      await expect(svc.issue(admin, 'u-1', { reason: 'hi' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.issue(admin, 'u-1', { reason: 'Customer asked for help', minutes: 500 })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses administrators, yourself, and inactive accounts', async () => {
      const { svc, prisma } = service();
      prisma.user.findUnique.mockResolvedValueOnce({ id: 'u-2', status: 'ACTIVE', platformAdmin: { status: 'ACTIVE' } });
      await expect(svc.issue(admin, 'u-2', { reason: 'Customer asked for help' })).rejects.toBeInstanceOf(ForbiddenException);
      prisma.user.findUnique.mockResolvedValueOnce({ id: 'admin-1', status: 'ACTIVE', platformAdmin: null });
      await expect(svc.issue(admin, 'admin-1', { reason: 'Customer asked for help' })).rejects.toBeInstanceOf(ForbiddenException);
      prisma.user.findUnique.mockResolvedValueOnce({ id: 'u-3', status: 'SUSPENDED', platformAdmin: null });
      await expect(svc.issue(admin, 'u-3', { reason: 'Customer asked for help' })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('stores only a hash of the one-time code and audits the request', async () => {
      const { svc, prisma, audit } = service();
      prisma.user.findUnique.mockResolvedValueOnce({ id: 'u-1', status: 'ACTIVE', platformAdmin: null });
      const out = await svc.issue(admin, 'u-1', { reason: 'Customer asked for help', minutes: 15 });
      const saved = prisma.platformImpersonation.create.mock.calls[0][0].data;
      expect(out.code.length).toBeGreaterThan(30);
      expect(saved.codeHash).not.toContain(out.code);
      expect(saved.minutes).toBe(15);
      expect(audit.log).toHaveBeenCalledWith(admin, expect.objectContaining({ action: 'user.impersonation.requested' }));
    });
  });

  describe('redeem', () => {
    it('works only for the admin who issued it, and only once', async () => {
      const { svc, prisma, sessions, email } = service();
      prisma.platformImpersonation.findUnique.mockResolvedValue({ id: 'imp-1', adminUserId: 'admin-1', targetUserId: 'u-1', minutes: 30, reason: 'Help' });
      prisma.user.findUnique.mockResolvedValue({ id: 'u-1', status: 'ACTIVE', email: 'u@example.com', emailVerifiedAt: new Date(), displayName: 'U' });

      await expect(svc.redeem('x'.repeat(40), 'someone-else', {} as any)).rejects.toBeInstanceOf(UnauthorizedException);

      const out = await svc.redeem('x'.repeat(40), 'admin-1', { ipAddress: '1.2.3.4' } as any);
      expect(out.impersonationId).toBe('imp-1');
      const params = sessions.createSession.mock.calls[0][1];
      expect(params.impersonation).toEqual(expect.objectContaining({ impersonatorId: 'admin-1', impersonationId: 'imp-1' }));
      expect(email.sendTransactionalEmail).toHaveBeenCalled();

      prisma.platformImpersonation.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(svc.redeem('x'.repeat(40), 'admin-1', {} as any)).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('guard restrictions', () => {
    const guard: any = Object.create(JwtAuthGuard.prototype);
    guard.prisma = { platformImpersonation: { update: jest.fn().mockReturnValue({ catch: () => undefined }) } };
    const imp = { impersonatorId: 'admin-1', impersonationId: 'imp-1' };
    const check = (method: string, path: string, session: any = imp) => () => guard.assertImpersonationAllowed({ method, path }, session);

    it('blocks the admin console, credentials, payments and deletion', () => {
      expect(check('GET', '/api/v1/platform/users')).toThrow(ForbiddenException);
      expect(check('POST', '/api/v1/auth/password/change')).toThrow(ForbiddenException);
      expect(check('PATCH', '/api/v1/account/security/identifiers')).toThrow(ForbiddenException);
      expect(check('POST', '/api/v1/workspaces/w-1/billing/checkout')).toThrow(ForbiddenException);
      expect(check('DELETE', '/api/v1/workspaces/w-1')).toThrow(ForbiddenException);
    });

    it('allows normal work and counts every change', () => {
      expect(check('GET', '/api/v1/workspaces/w-1/tasks')).not.toThrow();
      expect(check('GET', '/api/v1/account/profile')).not.toThrow();
      expect(check('POST', '/api/v1/workspaces/w-1/tasks')).not.toThrow();
      expect(guard.prisma.platformImpersonation.update).toHaveBeenCalledWith({ where: { id: 'imp-1' }, data: { actionCount: { increment: 1 } } });
    });

    it('does nothing for ordinary sessions', () => {
      expect(check('GET', '/api/v1/platform/users', { impersonatorId: null })).not.toThrow();
    });
  });
});
