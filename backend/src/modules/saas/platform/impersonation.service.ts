import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { RequestMeta, SecurityEventType } from '../../auth/auth.constants';
import { SecurityEventService } from '../../auth/services/security-event.service';
import { SessionService, TokenPair } from '../../auth/services/session.service';
import { EmailService } from '../../invitations/services/email.service';
import { PlatformAuditService } from '../core/platform-audit.service';
import { AdminContext } from './platform-admin.guard';

/** How long the one-time hand-off code from the admin console stays usable. */
const CODE_TTL_MS = 60_000;
export const IMPERSONATION_MIN_MINUTES = 5;
export const IMPERSONATION_MAX_MINUTES = 120;
export const IMPERSONATION_DEFAULT_MINUTES = 30;

export interface ImpersonationView {
  id: string;
  adminName: string;
  targetName: string;
  reason: string;
  status: string;
  startedAt: Date | null;
  expiresAt: Date | null;
  endedAt: Date | null;
  endReason: string | null;
  actionCount: number;
  createdAt: Date;
}

/**
 * "Log in as" for platform administrators.
 *
 * 1. The admin asks for it from the console with a reason (`issue`). That records the request and returns a
 *    one-time code valid for 60 seconds, bound to the same admin.
 * 2. The admin's browser redeems the code (`redeem`), which opens a separate, time-boxed session for the user.
 *    The user is told by email and a security event; the platform audit log records start and end.
 * 3. `end` closes it (admin exit, expiry, or the user signing it out).
 *
 * The session never carries the user's recent-auth or MFA proof, cannot be extended, and the auth guard
 * blocks credential, payment, deletion and admin-console routes while it is active.
 */
@Injectable()
export class ImpersonationService {
  private readonly logger = new Logger(ImpersonationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly audit: PlatformAuditService,
    private readonly events: SecurityEventService,
    private readonly email: EmailService,
  ) {}

  private static hash(code: string): string {
    return crypto.createHash('sha256').update(code).digest('hex');
  }

  private static display(u: { displayName?: string | null; email?: string | null; phoneNumber?: string | null }): string {
    return u.displayName || u.email || u.phoneNumber || 'User';
  }

  async issue(admin: AdminContext, targetUserId: string, dto: { reason: string; minutes?: number }) {
    const reason = String(dto.reason || '').trim();
    if (reason.length < 5) {
      throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Give a reason of at least 5 characters.' });
    }
    const minutes = Math.round(Number(dto.minutes ?? IMPERSONATION_DEFAULT_MINUTES));
    if (!Number.isFinite(minutes) || minutes < IMPERSONATION_MIN_MINUTES || minutes > IMPERSONATION_MAX_MINUTES) {
      throw new BadRequestException({
        code: 'INVALID_DURATION',
        message: `Choose between ${IMPERSONATION_MIN_MINUTES} and ${IMPERSONATION_MAX_MINUTES} minutes.`,
      });
    }
    const target = await this.prisma.user.findUnique({ where: { id: targetUserId }, include: { platformAdmin: true } });
    if (!target) throw new NotFoundException('User not found.');
    if (target.id === admin.userId) {
      throw new ForbiddenException({ code: 'SELF_ACTION', message: 'You are already signed in as yourself.' });
    }
    if (target.platformAdmin && target.platformAdmin.status === 'ACTIVE') {
      throw new ForbiddenException({
        code: 'ADMIN_PROTECTED',
        message: 'Platform administrators cannot be signed in as. Use your own account.',
      });
    }
    if (target.status !== 'ACTIVE') {
      throw new BadRequestException({ code: 'NOT_ACTIVE', message: 'Only active accounts can be signed in as.' });
    }

    const code = crypto.randomBytes(32).toString('base64url');
    const row = await this.prisma.platformImpersonation.create({
      data: {
        adminUserId: admin.userId,
        targetUserId: target.id,
        reason: reason.slice(0, 500),
        minutes,
        codeHash: ImpersonationService.hash(code),
        codeExpiresAt: new Date(Date.now() + CODE_TTL_MS),
        ipAddress: admin.ipAddress || null,
      },
    });
    await this.audit.log(admin, {
      action: 'user.impersonation.requested',
      targetType: 'user',
      targetId: target.id,
      updated: { impersonationId: row.id, minutes },
      reason,
    });
    return { impersonationId: row.id, code, codeExpiresInSeconds: CODE_TTL_MS / 1000, minutes };
  }

  /** Opens the user's session for the admin that issued the code. The code works once. */
  async redeem(
    code: string,
    adminUserId: string,
    meta: RequestMeta,
  ): Promise<{ tokens: TokenPair; impersonationId: string; expiresAt: Date; targetUserId: string }> {
    if (!code || typeof code !== 'string') throw new BadRequestException('Missing code.');
    const row = await this.prisma.platformImpersonation.findUnique({ where: { codeHash: ImpersonationService.hash(code) } });
    if (!row || row.adminUserId !== adminUserId) throw new UnauthorizedException('This sign-in link is not valid.');
    // Claim the code atomically so a second request cannot reuse it.
    const claimed = await this.prisma.platformImpersonation.updateMany({
      where: { id: row.id, status: 'ISSUED', codeExpiresAt: { gt: new Date() } },
      data: { status: 'ACTIVE' },
    });
    if (claimed.count !== 1) throw new UnauthorizedException('This sign-in link has expired. Start again from the admin console.');

    const admin = await this.prisma.platformAdmin.findFirst({ where: { userId: adminUserId, status: 'ACTIVE' } });
    const target = await this.prisma.user.findUnique({ where: { id: row.targetUserId } });
    if (!admin || !target || target.status !== 'ACTIVE') {
      await this.prisma.platformImpersonation.update({
        where: { id: row.id },
        data: { status: 'ENDED', endedAt: new Date(), endReason: 'NOT_ALLOWED' },
      });
      throw new ForbiddenException('This sign-in is no longer allowed.');
    }

    const startedAt = new Date();
    const expiresAt = new Date(startedAt.getTime() + row.minutes * 60_000);
    const { session, tokens } = await this.sessions.createSession(target, {
      deviceId: meta.deviceToken,
      clientPlatform: 'WEB',
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
      impersonation: { impersonatorId: adminUserId, impersonationId: row.id, expiresAt },
    });
    await this.prisma.platformImpersonation.update({
      where: { id: row.id },
      data: { sessionId: session.id, startedAt, expiresAt, userAgent: meta.userAgent || null, ipAddress: meta.ipAddress || null },
    });

    const adminUser = await this.prisma.user.findUnique({ where: { id: adminUserId } });
    const adminName = adminUser ? ImpersonationService.display(adminUser) : 'Support';
    await this.audit.log(
      { userId: adminUserId, label: adminName, ipAddress: meta.ipAddress, requestId: meta.requestId },
      {
        action: 'user.impersonation.started',
        targetType: 'user',
        targetId: target.id,
        updated: { impersonationId: row.id, sessionId: session.id, expiresAt: expiresAt.toISOString() },
        reason: row.reason,
      },
    );
    await this.events
      .record(target.id, SecurityEventType.SUPPORT_SIGN_IN, {
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        sessionId: session.id,
        metadata: { impersonationId: row.id, by: adminName, minutes: row.minutes },
      } as never)
      .catch(() => undefined);
    await this.notifyUser(target, adminName, row.minutes, row.reason);
    return { tokens, impersonationId: row.id, expiresAt, targetUserId: target.id };
  }

  /** Ends the impersonation tied to a session. Safe to call more than once. */
  async endBySession(sessionId: string, reason: 'ADMIN_EXIT' | 'EXPIRED' | 'REVOKED', meta?: RequestMeta) {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    if (!session?.impersonationId) return null;
    if (!session.revokedAt) {
      await this.prisma.session.update({
        where: { id: session.id },
        data: { revokedAt: new Date(), revocationReason: 'IMPERSONATION_ENDED' },
      });
    }
    const ended = await this.prisma.platformImpersonation.updateMany({
      where: { id: session.impersonationId, status: 'ACTIVE' },
      data: { status: reason === 'EXPIRED' ? 'EXPIRED' : 'ENDED', endedAt: new Date(), endReason: reason },
    });
    if (ended.count === 1) {
      const row = await this.prisma.platformImpersonation.findUnique({ where: { id: session.impersonationId } });
      const adminUser = row ? await this.prisma.user.findUnique({ where: { id: row.adminUserId } }) : null;
      await this.audit
        .log(
          { userId: row?.adminUserId || null, label: adminUser ? ImpersonationService.display(adminUser) : 'System', ipAddress: meta?.ipAddress },
          {
            action: 'user.impersonation.ended',
            targetType: 'user',
            targetId: session.userId,
            updated: { impersonationId: session.impersonationId, endReason: reason, actionCount: row?.actionCount ?? 0 },
          },
        )
        .catch((e) => this.logger.warn(`impersonation end audit failed: ${String(e)}`));
      await this.events
        .record(session.userId, SecurityEventType.SUPPORT_SIGN_IN_ENDED, {
          ipAddress: meta?.ipAddress,
          userAgent: meta?.userAgent,
          sessionId: session.id,
          metadata: { impersonationId: session.impersonationId, endReason: reason },
        } as never)
        .catch(() => undefined);
    }
    return { impersonationId: session.impersonationId, ended: true };
  }

  /** What the signed-in browser shows in its "you are signed in as" banner. */
  async describeSession(session: { impersonationId?: string | null; expiresAt: Date }) {
    if (!session.impersonationId) return null;
    const row = await this.prisma.platformImpersonation.findUnique({ where: { id: session.impersonationId } });
    if (!row) return null;
    const adminUser = await this.prisma.user.findUnique({ where: { id: row.adminUserId } });
    return {
      id: row.id,
      adminName: adminUser ? ImpersonationService.display(adminUser) : 'Support',
      reason: row.reason,
      expiresAt: session.expiresAt,
    };
  }

  async list(q: { userId?: string; limit?: number }): Promise<ImpersonationView[]> {
    const rows = await this.prisma.platformImpersonation.findMany({
      where: q.userId ? { OR: [{ targetUserId: q.userId }, { adminUserId: q.userId }] } : {},
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(Number(q.limit) || 50, 1), 200),
    });
    const ids = [...new Set(rows.flatMap((r) => [r.adminUserId, r.targetUserId]))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, displayName: true, email: true, phoneNumber: true },
    });
    const byId = new Map(users.map((u) => [u.id, ImpersonationService.display(u)]));
    const now = Date.now();
    return rows.map((r) => ({
      id: r.id,
      adminName: byId.get(r.adminUserId) || 'Unknown',
      targetName: byId.get(r.targetUserId) || 'Unknown',
      reason: r.reason,
      status: r.status === 'ACTIVE' && r.expiresAt && r.expiresAt.getTime() < now ? 'EXPIRED' : r.status,
      startedAt: r.startedAt,
      expiresAt: r.expiresAt,
      endedAt: r.endedAt,
      endReason: r.endReason,
      actionCount: r.actionCount,
      createdAt: r.createdAt,
    }));
  }

  /** The user always learns that support signed in, by email when they have a verified address. */
  private async notifyUser(
    user: { email: string | null; emailVerifiedAt: Date | null },
    adminName: string,
    minutes: number,
    reason: string,
  ) {
    if (!user.email || !user.emailVerifiedAt) return;
    const title = 'Support signed in to your account';
    const body =
      `${adminName} from the support team signed in to your account for up to ${minutes} minutes. ` +
      `Reason: ${reason}. They cannot see or change your password, sign-in methods or payments. ` +
      'If you did not expect this, sign out all devices from Account → Security and contact support.';
    await this.email
      .sendTransactionalEmail({ toEmail: user.email, subject: title, title, bodyText: body, category: 'SECURITY' })
      .catch((e) => this.logger.warn(`impersonation notice email failed: ${String(e)}`));
  }
}
