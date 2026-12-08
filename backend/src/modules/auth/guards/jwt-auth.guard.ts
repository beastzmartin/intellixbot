import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../core/database/prisma.service';
import { authDevStore } from '../auth-dev.store';
import { isLocalDevEnvironment } from '../auth.constants';
import { requestAuthContext } from '../request-auth-context';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { RestrictedScopeService } from '../services/restricted-scope.service';
import { SessionService, SessionWithUser } from '../services/session.service';
import { WorkspaceAuthPolicyService } from '../services/workspace-auth-policy.service';

/** Reading what a workspace requires (and leaving it) must stay possible before requirements are met. */
const POLICY_EXEMPT = /\/workspaces\/[^/]+\/(auth-policy\/status|leave|preference)$/;

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly jwtSecret: string;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    @Optional() private readonly workspacePolicy?: WorkspaceAuthPolicyService,
    @Optional() private readonly restrictedScope?: RestrictedScopeService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly platformSettings?: PlatformSettingsService,
  ) {
    this.jwtSecret = this.configService.get<string>(
      'auth.jwtSecret',
      'dev_test_jwt_access_token_secret_strictly_32_chars',
    );
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const token = this.extractToken(request);

    if (!token) {
      throw new UnauthorizedException('Authentication required. Missing access token.');
    }

    let payload: { sub: string; sessionId: string; status: string };
    try {
      payload = this.jwtService.verify(token, {
        secret: this.jwtSecret,
      });
    } catch {
      throw new UnauthorizedException('Access token expired or invalid.');
    }

    // Verify session in database (or the in-memory store during offline local development)
    let session: SessionWithUser | null = null;
    try {
      session = await this.prisma.session.findUnique({
        where: { id: payload.sessionId },
        include: { user: true },
      });
    } catch (err) {
      if (!isLocalDevEnvironment()) throw err;
    }
    if (!session && isLocalDevEnvironment()) {
      session = SessionService.getDevSession(payload.sessionId) || null;
    }

    if (!session || session.revokedAt || new Date() > session.expiresAt) {
      throw new UnauthorizedException('Session is no longer valid or has been revoked.');
    }

    if (session.user.status !== 'ACTIVE') {
      throw new UnauthorizedException(
        `Account is ${session.user.status.toLowerCase()}. Access denied.`,
      );
    }

    await this.assertPhoneVerifiedForRoute(request, session.user);
    this.assertImpersonationAllowed(request, session);

    // Attach verified user and session to request
    request.user = session.user;
    request.session = session;

    // Let authorization checks further down evaluate workspace sign-in policies
    const ctx = requestAuthContext.current();
    if (ctx) {
      ctx.user = session.user;
      ctx.session = session;
    }
    this.touch(session);

    await this.assertNotInMaintenance(request, session.user.id);

    const params = request.params || {};
    if (params.taskId || params.checklistId || params.itemId) {
      await this.restrictedScope?.assertRoute(session.user.id, params);
    }

    const hinted =
      request.params?.workspaceId ||
      request.query?.workspaceId ||
      request.headers?.['x-workspace-id'];
    const workspaceId = typeof hinted === 'string' ? hinted : null;
    if (workspaceId && !POLICY_EXEMPT.test(request.path || '')) {
      await this.workspacePolicy?.assertSatisfied(session.user.id, workspaceId);
    }

    // Suspended and unpaid workspaces are gated here as well as in each permission check
    const tenant =
      workspaceId ||
      (params.taskId ? await this.entitlements?.workspaceOf('task', params.taskId) : null) ||
      (params.projectId ? await this.entitlements?.workspaceOf('project', params.projectId) : null);
    if (tenant && this.entitlements && !this.isPlatformRoute(request)) {
      if (ctx) ctx.workspaceId = tenant;
      await this.entitlements.assertRequest(tenant, request.method || 'GET', request.path || '');
    }

    return true;
  }

  /**
   * A platform administrator signed in as a user ("log in as") can see and work in the user's account,
   * but cannot touch the user's credentials, payments, account deletion, or the admin console. Every
   * change they make is counted on the impersonation record; the audit trail lives in that record,
   * the platform audit log, and the user's security events.
   */
  private assertImpersonationAllowed(
    request: { path?: string; method?: string },
    session: SessionWithUser,
  ): void {
    if (!session.impersonatorId) return;
    const path = request.path || '';
    const method = (request.method || 'GET').toUpperCase();
    const write = !['GET', 'HEAD', 'OPTIONS'].includes(method);
    const blockedAlways = /\/platform(\/|$)/.test(path);
    const blockedWrites =
      /\/account(\/|$)/.test(path) ||
      /\/auth\/(password|mfa|sessions|logout-all|identifiers|reauthenticate|google)(\/|$)/.test(path) ||
      /\/(billing|payments?|checkout|wallets?|subscriptions?|invoices?|coupons?)(\/|$)/.test(path) ||
      (method === 'DELETE' && /\/(workspaces\/[^/]+|users\/me)$/.test(path));
    if (blockedAlways || (write && blockedWrites)) {
      throw new ForbiddenException({
        code: 'IMPERSONATION_RESTRICTED',
        message: 'This is not available while signed in as another user. Exit "log in as" first.',
      });
    }
    if (write && session.impersonationId) {
      try {
        void this.prisma.platformImpersonation
          ?.update({ where: { id: session.impersonationId }, data: { actionCount: { increment: 1 } } })
          ?.catch?.(() => undefined);
      } catch {
        // Counting is best effort; the request itself is still audited by the module that handles it.
      }
    }
  }

  private isPlatformRoute(request: { path?: string }): boolean {
    return /\/platform(\/|$)/.test(request.path || '');
  }

  private async assertPhoneVerifiedForRoute(
    request: { path?: string },
    user: { phoneVerifiedAt: Date | null; accountType?: string | null },
  ): Promise<void> {
    if (user.phoneVerifiedAt || ['EXTERNAL_CLIENT', 'GUEST'].includes(user.accountType || '')) {
      return;
    }
    const path = request.path || '';
    if (
      this.isPlatformRoute(request) ||
      /\/(auth\/(logout|logout-all|me|providers|phone-gate|refresh|sessions)|account)(\/|$)/.test(
        path,
      )
    ) {
      return;
    }
    let requirePhone = true;
    try {
      const setting = await this.platformSettings?.get('auth.security.requirePhoneVerification');
      if (setting === false) requirePhone = false;
    } catch (err) {
      if (!isLocalDevEnvironment()) throw err;
    }
    if (requirePhone) {
      throw new ForbiddenException({
        code: 'PHONE_VERIFICATION_REQUIRED',
        message: 'Verify your mobile number via WhatsApp OTP before accessing workspaces.',
      });
    }
  }

  /** Sign-in, account security, and platform administration stay reachable. Work in flight completes. */
  private async assertNotInMaintenance(
    request: { path?: string; method?: string },
    userId: string,
  ): Promise<void> {
    let settings;
    try {
      settings = await this.platformSettings?.all();
    } catch (err) {
      if (!isLocalDevEnvironment()) throw err;
    }
    const mode = settings?.['maintenance.mode'] || 'OFF';
    if (mode === 'OFF') return;
    const path = request.path || '';
    if (this.isPlatformRoute(request) || /\/(auth|account|me)(\/|$)/.test(path)) return;
    if (mode === 'READ_ONLY' && ['GET', 'HEAD', 'OPTIONS'].includes(request.method || 'GET')) return;
    if (await this.prisma.platformAdmin.findFirst({ where: { userId, status: 'ACTIVE' } })) return;
    throw new ServiceUnavailableException({
      code: 'MAINTENANCE_MODE',
      message:
        settings?.['maintenance.message'] ||
        'The platform is under maintenance. Your data is safe. Please try again shortly.',
    });
  }

  /** Keeps "last active" useful without writing on every request. */
  private touch(session: SessionWithUser): void {
    const last = session.lastActivityAt ? new Date(session.lastActivityAt).getTime() : 0;
    if (Date.now() - last < 60_000) return;
    const now = new Date();
    const dev = authDevStore.sessions.get(session.id);
    if (dev) {
      dev.lastActivityAt = now;
      return;
    }
    try {
      void this.prisma.session
        .update({ where: { id: session.id }, data: { lastActivityAt: now } })
        ?.catch?.(() => undefined);
    } catch {
      // Best effort only
    }
  }

  private extractToken(request: {
    headers: Record<string, string>;
    cookies?: Record<string, string>;
  }): string | null {
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.substring(7).trim();
    }
    if (request.cookies && request.cookies['access_token']) {
      return request.cookies['access_token'];
    }
    return null;
  }
}
