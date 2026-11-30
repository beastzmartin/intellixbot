import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UseGuards,
  applyDecorators,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBearerAuth } from '@nestjs/swagger';
import type { PlatformAdmin, PlatformRole } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { isLocalDevEnvironment } from '../../auth/auth.constants';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RequireRecentAuth } from '../../auth/guards/recent-auth.guard';
import { MfaService } from '../../auth/services/mfa.service';
import { parseJson } from '../core/catalog';
import { PlatformActor } from '../core/platform-audit.service';
import { PlatformSettingsService } from '../core/platform-settings.service';
import { ALL_PLATFORM_PERMISSIONS, PLATFORM_OWNER_ROLE, PlatformPermission } from './platform-permissions';

export interface AdminContext extends PlatformActor {
  userId: string;
  adminId: string;
  roleKey: string;
  roleName: string;
  isPrimaryOwner: boolean;
  permissions: string[];
}

const PERMISSION = 'platform:permission';

/** Local development only. Staging and production refuse to start with this switch on. */
export const mfaOptional = (): boolean =>
  isLocalDevEnvironment() && process.env.PLATFORM_ADMIN_MFA_OPTIONAL === 'true';

/**
 * Platform privileges are separate from every workspace role. Requires an active administrator
 * record, two-factor authentication proven in this session (see mfaOptional), and the route's permission.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mfa: MfaService,
    private readonly settings: PlatformSettingsService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const admin = await this.prisma.platformAdmin.findUnique({
      where: { userId: req.user.id },
      include: { role: true },
    });
    if (!admin || admin.status !== 'ACTIVE') {
      throw new ForbiddenException({
        code: 'PLATFORM_ACCESS_DENIED',
        message: 'You do not have platform administration access.',
      });
    }
    this.assertNetwork(req.ip);
    const enrolled = await this.mfa.isEnabled(req.user.id);
    if (!enrolled && !mfaOptional()) {
      throw new ForbiddenException({
        code: 'PLATFORM_MFA_REQUIRED',
        message: 'Turn on two-factor authentication for your account to use platform administration.',
      });
    }
    const hours = await this.settings.get('security.adminSessionHours');
    const verified = req.session.mfaVerifiedAt ? new Date(req.session.mfaVerifiedAt).getTime() : 0;
    // An account that has two-factor must always prove it, even where enrolment is optional
    if (enrolled && Date.now() - verified > hours * 3_600_000) {
      // Same step-up dialog the rest of the app uses
      throw new ForbiddenException({
        code: 'REAUTH_REQUIRED',
        message: 'Confirm it is you with your authenticator app to continue.',
        reauthOptions: [{ type: 'TOTP' }],
      });
    }
    const permissions = permissionsOf(admin);
    const needed = this.reflector.getAllAndOverride<PlatformPermission | undefined>(PERMISSION, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (needed && !permissions.includes(needed)) {
      throw new ForbiddenException({
        code: 'PLATFORM_PERMISSION_DENIED',
        message: 'Your administrator role does not allow this.',
      });
    }
    req.platformAdmin = {
      userId: req.user.id,
      adminId: admin.id,
      label: `${req.user.displayName || 'Administrator'} (${admin.role.name})`,
      roleKey: admin.role.key,
      roleName: admin.role.name,
      isPrimaryOwner: admin.isPrimaryOwner,
      permissions,
      ipAddress: req.ip,
      requestId: String(req.headers['x-request-id'] || ''),
    } as AdminContext;
    if (!admin.lastAccessAt || Date.now() - admin.lastAccessAt.getTime() > 60_000) {
      await this.prisma.platformAdmin.update({
        where: { id: admin.id },
        data: { lastAccessAt: new Date() },
      });
    }
    return true;
  }

  /** Optional network restriction: PLATFORM_ADMIN_ALLOWED_IPS=203.0.113.4,198.51.100.7 */
  private assertNetwork(ip: string | undefined): void {
    const allowed = (process.env.PLATFORM_ADMIN_ALLOWED_IPS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (allowed.length && !allowed.includes((ip || '').replace(/^::ffff:/, ''))) {
      throw new ForbiddenException({
        code: 'PLATFORM_NETWORK_DENIED',
        message: 'Platform administration is not available from this network.',
      });
    }
  }
}

export function permissionsOf(admin: PlatformAdmin & { role: PlatformRole }): string[] {
  // The owner cannot be locked out by editing a role row
  return admin.isPrimaryOwner || admin.role.key === PLATFORM_OWNER_ROLE
    ? [...ALL_PLATFORM_PERMISSIONS]
    : parseJson<string[]>(admin.role.permissions, []);
}

/** Controller decorator for /platform routes. */
export const PlatformController = () =>
  applyDecorators(UseGuards(JwtAuthGuard, PlatformAdminGuard), ApiBearerAuth('JWT-Auth'));
export const Can = (permission: PlatformPermission) => SetMetadata(PERMISSION, permission);
/** Sensitive operations additionally need a credential proven in the last few minutes. */
export const Sensitive = () => RequireRecentAuth();

export const Admin = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AdminContext => ctx.switchToHttp().getRequest().platformAdmin,
);
