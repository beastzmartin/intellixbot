import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { MfaService } from '../../auth/services/mfa.service';
import { SessionService } from '../../auth/services/session.service';
import { parseJson } from '../core/catalog';
import { PlatformAuditService } from '../core/platform-audit.service';
import { AdminContext, permissionsOf } from './platform-admin.guard';
import { AdminDto, AdminUpdateDto, PlatformRoleDto } from './platform.dto';
import { PLATFORM_OWNER_ROLE, PLATFORM_PERMISSIONS } from './platform-permissions';

@Injectable()
export class PlatformTeamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: PlatformAuditService,
    private readonly mfa: MfaService,
    private readonly sessions: SessionService,
  ) {}

  async list() {
    const rows = await this.prisma.platformAdmin.findMany({
      orderBy: { createdAt: 'asc' },
      include: { role: true, user: { select: { id: true, displayName: true, email: true, phoneNumber: true, status: true } } },
    });
    return Promise.all(
      rows.map(async (a) => ({
        id: a.id,
        user: a.user,
        role: { id: a.role.id, key: a.role.key, name: a.role.name },
        status: a.status,
        isPrimaryOwner: a.isPrimaryOwner,
        mfaEnabled: await this.mfa.isEnabled(a.userId),
        lastAccessAt: a.lastAccessAt,
        createdAt: a.createdAt,
      })),
    );
  }

  async roles() {
    const rows = await this.prisma.platformRole.findMany({ orderBy: [{ isSystem: 'desc' }, { name: 'asc' }], include: { _count: { select: { admins: true } } } });
    return {
      permissions: Object.entries(PLATFORM_PERMISSIONS).map(([key, name]) => ({ key, name })),
      roles: rows.map((r) => ({ ...r, permissions: parseJson<string[]>(r.permissions, []) })),
    };
  }

  /** Nobody can hand out, or keep, more than they hold themselves. */
  private assertWithin(admin: AdminContext, permissions: string[]): void {
    const extra = permissions.filter((p) => !admin.permissions.includes(p));
    if (extra.length) {
      throw new ForbiddenException({ code: 'PERMISSION_ESCALATION', message: 'You can only grant permissions you hold yourself.' });
    }
  }

  private async assignable(admin: AdminContext, roleId: string) {
    const role = await this.prisma.platformRole.findUnique({ where: { id: roleId } });
    if (!role) throw new NotFoundException('Role not found.');
    if (role.key === PLATFORM_OWNER_ROLE) throw new ForbiddenException({ code: 'OWNER_PROTECTED', message: 'The owner role is provisioned only from the server.' });
    this.assertWithin(admin, parseJson<string[]>(role.permissions, []));
    return role;
  }

  async add(admin: AdminContext, dto: AdminDto) {
    const role = await this.assignable(admin, dto.roleId);
    const user = await this.prisma.user.findUnique({ where: { id: dto.userId } });
    if (!user || user.status !== 'ACTIVE') throw new BadRequestException({ code: 'USER_NOT_ACTIVE', message: 'Choose an active, verified account.' });
    const existing = await this.prisma.platformAdmin.findUnique({ where: { userId: dto.userId } });
    if (existing && existing.status !== 'REVOKED') throw new ConflictException({ code: 'ALREADY_ADMIN', message: 'This account is already an administrator.' });
    await this.prisma.$transaction(async (tx) => {
      const data = { roleId: role.id, status: 'ACTIVE', grantedBy: admin.userId };
      const a = existing
        ? await tx.platformAdmin.update({ where: { id: existing.id }, data })
        : await tx.platformAdmin.create({ data: { userId: dto.userId, ...data } });
      await this.audit.log(admin, { action: 'admin.created', targetType: 'platform_admin', targetId: a.id, updated: { userId: dto.userId, role: role.key }, reason: dto.reason }, tx);
    });
    return this.list();
  }

  async update(admin: AdminContext, id: string, dto: AdminUpdateDto) {
    const target = await this.prisma.platformAdmin.findUnique({ where: { id }, include: { role: true } });
    if (!target) throw new NotFoundException('Administrator not found.');
    if (target.userId === admin.userId) throw new ForbiddenException({ code: 'SELF_ACTION', message: 'You cannot change your own administrator access.' });
    if (target.isPrimaryOwner || target.role.key === PLATFORM_OWNER_ROLE) throw new ForbiddenException({ code: 'OWNER_PROTECTED', message: 'The platform owner account is protected.' });
    this.assertWithin(admin, permissionsOf(target));
    const role = dto.roleId ? await this.assignable(admin, dto.roleId) : target.role;
    await this.prisma.$transaction(async (tx) => {
      await tx.platformAdmin.update({ where: { id }, data: { roleId: role.id, ...(dto.status ? { status: dto.status } : {}) } });
      await this.audit.log(admin, { action: 'admin.permissions.changed', targetType: 'platform_admin', targetId: id, previous: { role: target.role.key, status: target.status }, updated: { role: role.key, status: dto.status || target.status }, reason: dto.reason }, tx);
    });
    if (dto.status && dto.status !== 'ACTIVE') await this.sessions.revokeAllUserSessions(target.userId, 'PLATFORM_ADMIN_CHANGED');
    return this.list();
  }

  async saveRole(admin: AdminContext, dto: PlatformRoleDto, id?: string) {
    const unknown = dto.permissions.filter((p) => !(p in PLATFORM_PERMISSIONS));
    if (unknown.length) throw new BadRequestException({ code: 'UNKNOWN_PERMISSION', message: `Unknown permission: ${unknown[0]}` });
    this.assertWithin(admin, dto.permissions);
    const before = id ? await this.prisma.platformRole.findUnique({ where: { id }, include: { admins: true } }) : null;
    if (id && !before) throw new NotFoundException('Role not found.');
    if (before?.isSystem) throw new ForbiddenException({ code: 'SYSTEM_ROLE', message: 'System roles cannot be edited. Create a custom role.' });
    if (before?.admins.some((a) => a.userId === admin.userId)) throw new ForbiddenException({ code: 'SELF_ACTION', message: 'You cannot change the role you hold.' });
    await this.prisma.$transaction(async (tx) => {
      const data = { name: dto.name, description: dto.description, permissions: JSON.stringify(dto.permissions) };
      const r = id
        ? await tx.platformRole.update({ where: { id }, data })
        : await tx.platformRole.create({ data: { ...data, key: `CUSTOM_${Date.now().toString(36).toUpperCase()}` } });
      await this.audit.log(admin, { action: id ? 'role.updated' : 'role.created', targetType: 'platform_role', targetId: r.id, previous: before && { name: before.name, permissions: before.permissions }, updated: { name: dto.name, permissions: dto.permissions }, reason: dto.reason }, tx);
    });
    return this.roles();
  }
}
