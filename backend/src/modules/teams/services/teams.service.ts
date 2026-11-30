import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { CreateTeamDto, UpdateTeamDto, AddTeamMemberDto } from '../dto/team.dto';
import { PermissionKey } from '../../rbac/constants/permissions.constant';

@Injectable()
export class TeamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
  ) {}

  async createTeam(userId: string, organizationId: string, dto: CreateTeamDto) {
    await this.authz.assertPermission(userId, PermissionKey.TEAM_CREATE, { organizationId });

    const slug =
      dto.slug ||
      `${dto.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${Math.random().toString(36).substring(2, 6)}`;

    const existing = await this.prisma.team.findUnique({
      where: { organizationId_slug: { organizationId, slug } },
    });

    if (existing) {
      throw new BadRequestException('A team with this slug already exists in this organization.');
    }

    const team = await this.prisma.$transaction(async (tx) => {
      const created = await tx.team.create({
        data: {
          organizationId,
          name: dto.name,
          slug,
          description: dto.description,
          icon: dto.icon,
          color: dto.color,
          visibility: dto.visibility || 'ORGANIZATION',
          createdBy: userId,
        },
      });

      // Creator automatically joins team as LEADER
      await tx.teamMember.create({
        data: {
          teamId: created.id,
          userId,
          role: 'LEADER',
        },
      });

      return created;
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'team.created',
      resourceType: 'team',
      resourceId: team.id,
      metadata: { name: team.name },
    });

    return team;
  }

  async listTeams(userId: string, organizationId: string) {
    await this.authz.assertPermission(userId, PermissionKey.TEAM_READ, { organizationId });

    return this.prisma.team.findMany({
      where: {
        organizationId,
        status: { in: ['ACTIVE', 'ARCHIVED'] },
      },
      include: {
        _count: { select: { members: true } },
      },
      orderBy: [{ name: 'asc' }],
    });
  }

  async getTeam(userId: string, teamId: string) {
    const team = await this.prisma.team.findUnique({
      where: { id: teamId },
      include: {
        members: {
          include: {
            user: {
              select: { id: true, displayName: true, phoneNumber: true, avatarUrl: true },
            },
          },
        },
        _count: { select: { members: true } },
      },
    });

    if (!team) {
      throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: 'Team not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TEAM_READ, {
      organizationId: team.organizationId,
    });

    return team;
  }

  async updateTeam(userId: string, teamId: string, dto: UpdateTeamDto) {
    const team = await this.prisma.team.findUnique({ where: { id: teamId } });
    if (!team) {
      throw new NotFoundException('Team not found.');
    }

    await this.authz.assertPermission(userId, PermissionKey.TEAM_UPDATE, {
      organizationId: team.organizationId,
    });

    const updated = await this.prisma.team.update({
      where: { id: teamId },
      data: {
        name: dto.name,
        description: dto.description,
        icon: dto.icon,
        color: dto.color,
        visibility: dto.visibility,
      },
    });

    await this.audit.logEvent({
      userId,
      organizationId: team.organizationId,
      action: 'team.updated',
      resourceType: 'team',
      resourceId: teamId,
    });

    return updated;
  }

  async archiveTeam(userId: string, teamId: string) {
    const team = await this.prisma.team.findUnique({ where: { id: teamId } });
    if (!team) throw new NotFoundException('Team not found.');

    await this.authz.assertPermission(userId, PermissionKey.TEAM_ARCHIVE, {
      organizationId: team.organizationId,
    });

    const archived = await this.prisma.team.update({
      where: { id: teamId },
      data: { status: 'ARCHIVED', archivedAt: new Date() },
    });

    await this.audit.logEvent({
      userId,
      organizationId: team.organizationId,
      action: 'team.archived',
      resourceType: 'team',
      resourceId: teamId,
    });

    return archived;
  }

  async restoreTeam(userId: string, teamId: string) {
    const team = await this.prisma.team.findUnique({ where: { id: teamId } });
    if (!team) throw new NotFoundException('Team not found.');

    await this.authz.assertPermission(userId, PermissionKey.TEAM_RESTORE, {
      organizationId: team.organizationId,
    });

    const restored = await this.prisma.team.update({
      where: { id: teamId },
      data: { status: 'ACTIVE', archivedAt: null },
    });

    await this.audit.logEvent({
      userId,
      organizationId: team.organizationId,
      action: 'team.restored',
      resourceType: 'team',
      resourceId: teamId,
    });

    return restored;
  }

  async addTeamMember(userId: string, teamId: string, dto: AddTeamMemberDto) {
    const team = await this.prisma.team.findUnique({ where: { id: teamId } });
    if (!team) throw new NotFoundException('Team not found.');

    await this.authz.assertPermission(userId, PermissionKey.TEAM_MEMBERS_MANAGE, {
      organizationId: team.organizationId,
    });

    // Ensure target user is an active member of this organization!
    const orgMembership = await this.prisma.organizationMembership.findUnique({
      where: {
        organizationId_userId: {
          organizationId: team.organizationId,
          userId: dto.userId,
        },
      },
    });

    if (!orgMembership || orgMembership.status !== 'ACTIVE') {
      throw new BadRequestException({
        code: 'USER_NOT_ORGANIZATION_MEMBER',
        message:
          'Cannot add a user to a team unless they are an active member of the parent organization.',
      });
    }

    const existingTeamMember = await this.prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId, userId: dto.userId } },
    });

    if (existingTeamMember) {
      throw new BadRequestException('User is already a member of this team.');
    }

    const member = await this.prisma.teamMember.create({
      data: {
        teamId,
        userId: dto.userId,
        role: dto.role || 'MEMBER',
      },
      include: {
        user: { select: { id: true, displayName: true, phoneNumber: true } },
      },
    });

    await this.audit.logEvent({
      userId,
      organizationId: team.organizationId,
      action: 'team.member.added',
      resourceType: 'team_member',
      resourceId: member.id,
      metadata: { teamId, targetUserId: dto.userId, role: member.role },
    });

    return member;
  }

  async removeTeamMember(userId: string, teamId: string, memberId: string) {
    const team = await this.prisma.team.findUnique({ where: { id: teamId } });
    if (!team) throw new NotFoundException('Team not found.');

    await this.authz.assertPermission(userId, PermissionKey.TEAM_MEMBERS_MANAGE, {
      organizationId: team.organizationId,
    });

    const member = await this.prisma.teamMember.findUnique({
      where: { id: memberId },
    });

    if (!member || member.teamId !== teamId) {
      throw new NotFoundException('Team member not found.');
    }

    await this.prisma.teamMember.delete({
      where: { id: memberId },
    });

    await this.audit.logEvent({
      userId,
      organizationId: team.organizationId,
      action: 'team.member.removed',
      resourceType: 'team_member',
      resourceId: memberId,
      metadata: { teamId, targetUserId: member.userId },
    });

    return { message: 'Member removed from team.' };
  }

  async updateTeamMemberRole(userId: string, teamId: string, memberId: string, role: string) {
    const team = await this.prisma.team.findUnique({ where: { id: teamId } });
    if (!team) throw new NotFoundException('Team not found.');

    await this.authz.assertPermission(userId, PermissionKey.TEAM_MEMBERS_MANAGE, {
      organizationId: team.organizationId,
    });

    const member = await this.prisma.teamMember.findUnique({
      where: { id: memberId },
    });

    if (!member || member.teamId !== teamId) {
      throw new NotFoundException('Team member not found.');
    }

    return this.prisma.teamMember.update({
      where: { id: memberId },
      data: { role },
    });
  }
}
