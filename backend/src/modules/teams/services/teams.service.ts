import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import {
  CreateTeamDto,
  UpdateTeamDto,
  AddTeamMemberDto,
  BackfillTeamsDto,
  RollbackTeamMigrationDto,
  TEAM_MEMBER_ROLES,
  TEAM_VISIBILITIES,
} from '../dto/team.dto';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  acquireHierarchyLock,
  isActiveInternalMembershipRow,
  resolvePrimaryDepartmentId,
  TEAM_AND_DEPARTMENT_SCOPE_MATRIX,
} from '../../hr/hierarchy-graph.helper';

@Injectable()
export class TeamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
  ) {}

  private invalidateTeamCaches(organizationId: string, actorId: string, ...workspaceIds: Array<string | null | undefined>) {
    const uniqueWs = Array.from(new Set(workspaceIds.filter(Boolean) as string[]));
    for (const wsId of uniqueWs) {
      if (typeof (this.authz as any).invalidateWorkspaceCache === 'function') {
        void (this.authz as any).invalidateWorkspaceCache(wsId, undefined, actorId, 'TEAM_HIERARCHY_UPDATED');
      } else {
        this.authz.invalidatePermissionCache?.(wsId);
      }
    }
    if (uniqueWs.length === 0 && typeof (this.authz as any).invalidateOrganizationCache === 'function') {
      void (this.authz as any).invalidateOrganizationCache(organizationId, undefined, actorId, 'TEAM_HIERARCHY_UPDATED');
    }
  }

  private async validateWorkspaceAndDepartmentLink(
    organizationId: string,
    workspaceId?: string | null,
    departmentId?: string | null,
  ): Promise<{ workspaceId: string | null; departmentId: string | null }> {
    if (!workspaceId) {
      if (departmentId) {
        throw new BadRequestException({
          code: 'TEAM_DEPARTMENT_REQUIRES_WORKSPACE',
          message: 'A department-linked team must also belong to that department’s workspace.',
        });
      }
      return { workspaceId: null, departmentId: null };
    }

    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, organizationId: true, status: true, deletedAt: true, type: true },
    });
    if (!ws || ws.deletedAt || ws.status !== 'ACTIVE' || ws.organizationId !== organizationId) {
      throw new BadRequestException({
        code: 'INVALID_TEAM_WORKSPACE',
        message: 'Target workspace is not active or does not belong to this organization.',
      });
    }

    if (!departmentId) {
      return { workspaceId, departmentId: null };
    }

    const dept = await this.prisma.department.findFirst({
      where: { id: departmentId, workspaceId, deletedAt: null },
      select: { id: true, status: true },
    });
    if (!dept || (dept.status && dept.status !== 'ACTIVE')) {
      throw new BadRequestException({
        code: 'INVALID_TEAM_DEPARTMENT',
        message: 'Department is deleted, archived, or does not belong to the team’s workspace.',
      });
    }

    return { workspaceId, departmentId };
  }

  private async assertActiveWorkspaceInternalUser(workspaceId: string, targetUserId: string) {
    const mem = await this.prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
      select: {
        id: true,
        status: true,
        expiresAt: true,
        memberType: true,
        user: { select: { deletedAt: true, status: true, accountType: true } },
      },
    });
    if (!isActiveInternalMembershipRow(mem)) {
      throw new BadRequestException({
        code: 'USER_NOT_ACTIVE_WORKSPACE_MEMBER',
        message: 'User must be an active internal member of the team’s workspace.',
      });
    }
  }

  async getScopePolicySummary(userId: string, organizationId: string) {
    await this.authz.assertPermission(userId, PermissionKey.TEAM_READ, { organizationId });
    return {
      organizationId,
      matrix: TEAM_AND_DEPARTMENT_SCOPE_MATRIX,
      rules: [
        'Org-only teams (workspaceId = null) are excluded from workspace RBAC and notification targeting until unambiguously mapped.',
        'Workspace-linked Team LEADER sees active internal members of led active teams inside that workspace under TEAM scope.',
        'PRIVATE teams are hidden from non-members unless holding organization/workspace team-admin permissions.',
      ],
    };
  }

  async createWorkspaceTeam(userId: string, workspaceId: string, dto: CreateTeamDto) {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, organizationId: true, status: true, deletedAt: true },
    });
    if (!ws || ws.deletedAt || ws.status !== 'ACTIVE' || !ws.organizationId) {
      throw new NotFoundException({
        code: 'WORKSPACE_NOT_FOUND',
        message: 'Active organization workspace not found.',
      });
    }
    return this.createTeam(userId, ws.organizationId, { ...dto, workspaceId });
  }

  async createTeam(userId: string, organizationId: string, dto: CreateTeamDto) {
    const authCtx = dto.workspaceId ? { workspaceId: dto.workspaceId, organizationId } : { organizationId };
    await this.authz.assertPermission(userId, PermissionKey.TEAM_CREATE, authCtx);

    const { workspaceId, departmentId } = await this.validateWorkspaceAndDepartmentLink(
      organizationId,
      dto.workspaceId,
      dto.departmentId,
    );

    if (workspaceId) {
      await this.assertActiveWorkspaceInternalUser(workspaceId, userId);
    }

    const visibility = dto.visibility || (workspaceId ? 'WORKSPACE' : 'ORGANIZATION');
    if (!(TEAM_VISIBILITIES as readonly string[]).includes(visibility)) {
      throw new BadRequestException({
        code: 'INVALID_TEAM_VISIBILITY',
        message: `Visibility must be one of: ${TEAM_VISIBILITIES.join(', ')}.`,
      });
    }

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
          workspaceId,
          departmentId,
          name: dto.name,
          slug,
          description: dto.description,
          icon: dto.icon,
          color: dto.color,
          visibility,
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

    this.invalidateTeamCaches(organizationId, userId, workspaceId);

    await this.audit.logEvent({
      userId,
      organizationId,
      workspaceId: workspaceId || undefined,
      action: 'team.created',
      resourceType: 'team',
      resourceId: team.id,
      metadata: { name: team.name, workspaceId, departmentId, visibility },
    });

    return team;
  }

  async listWorkspaceTeams(userId: string, workspaceId: string) {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, organizationId: true, ownerId: true },
    });
    if (!ws) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });

    await this.authz.assertPermission(userId, PermissionKey.TEAM_READ, {
      workspaceId,
      organizationId: ws.organizationId || undefined,
    });

    const canManage =
      ws.ownerId === userId ||
      (await this.authz.can(userId, PermissionKey.TEAM_UPDATE, {
        workspaceId,
        organizationId: ws.organizationId || undefined,
      }));

    return this.prisma.team.findMany({
      where: {
        workspaceId,
        status: { in: ['ACTIVE', 'ARCHIVED'] },
        ...(canManage
          ? {}
          : {
              OR: [
                { visibility: { not: 'PRIVATE' } },
                { createdBy: userId },
                { members: { some: { userId } } },
              ],
            }),
      },
      include: {
        department: { select: { id: true, name: true } },
        _count: { select: { members: true } },
      },
      orderBy: [{ name: 'asc' }],
    });
  }

  async listTeams(userId: string, organizationId: string, workspaceId?: string) {
    await this.authz.assertPermission(userId, PermissionKey.TEAM_READ, {
      organizationId,
      ...(workspaceId ? { workspaceId } : {}),
    });

    const [org, canManage] = await Promise.all([
      this.prisma.organization.findUnique({ where: { id: organizationId }, select: { ownerId: true } }),
      this.authz.can(userId, PermissionKey.TEAM_UPDATE, {
        organizationId,
        ...(workspaceId ? { workspaceId } : {}),
      }),
    ]);

    const privileged = org?.ownerId === userId || canManage;

    return this.prisma.team.findMany({
      where: {
        organizationId,
        ...(workspaceId ? { workspaceId } : {}),
        status: { in: ['ACTIVE', 'ARCHIVED'] },
        ...(privileged
          ? {}
          : {
              OR: [
                { visibility: { not: 'PRIVATE' } },
                { createdBy: userId },
                { members: { some: { userId } } },
              ],
            }),
      },
      include: {
        workspace: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        _count: { select: { members: true } },
      },
      orderBy: [{ name: 'asc' }],
    });
  }

  async getTeam(userId: string, teamId: string) {
    const team = await this.prisma.team.findUnique({
      where: { id: teamId },
      include: {
        workspace: { select: { id: true, name: true, ownerId: true } },
        department: { select: { id: true, name: true } },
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

    const authCtx = {
      organizationId: team.organizationId,
      ...(team.workspaceId ? { workspaceId: team.workspaceId } : {}),
    };
    await this.authz.assertPermission(userId, PermissionKey.TEAM_READ, authCtx);

    if (team.visibility === 'PRIVATE') {
      const isMember = team.members.some((m) => m.userId === userId);
      const canManage =
        team.createdBy === userId ||
        team.workspace?.ownerId === userId ||
        (await this.authz.can(userId, PermissionKey.TEAM_UPDATE, authCtx));
      if (!isMember && !canManage) {
        throw new ForbiddenException({
          code: 'PRIVATE_TEAM_ACCESS_DENIED',
          message: 'Private team details are only visible to team members or authorized administrators.',
        });
      }
    }

    return team;
  }

  async updateTeam(userId: string, teamId: string, dto: UpdateTeamDto) {
    const team = await this.prisma.team.findUnique({ where: { id: teamId } });
    if (!team) {
      throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: 'Team not found.' });
    }

    const authCtx = {
      organizationId: team.organizationId,
      ...(team.workspaceId ? { workspaceId: team.workspaceId } : {}),
    };
    await this.authz.assertPermission(userId, PermissionKey.TEAM_UPDATE, authCtx);

    if (dto.visibility && !(TEAM_VISIBILITIES as readonly string[]).includes(dto.visibility)) {
      throw new BadRequestException({
        code: 'INVALID_TEAM_VISIBILITY',
        message: `Visibility must be one of: ${TEAM_VISIBILITIES.join(', ')}.`,
      });
    }

    const nextWorkspaceId = dto.workspaceId !== undefined ? dto.workspaceId : team.workspaceId;
    const nextDepartmentId =
      dto.departmentId !== undefined
        ? dto.departmentId
        : nextWorkspaceId !== team.workspaceId
          ? null
          : team.departmentId;

    const validatedLinks = await this.validateWorkspaceAndDepartmentLink(
      team.organizationId,
      nextWorkspaceId,
      nextDepartmentId,
    );

    if (validatedLinks.workspaceId && validatedLinks.workspaceId !== team.workspaceId) {
      const members = await this.prisma.teamMember.findMany({
        where: { teamId },
        select: { userId: true },
      });
      for (const m of members) {
        await this.assertActiveWorkspaceInternalUser(validatedLinks.workspaceId, m.userId);
      }
    }

    const updated = await this.prisma.team.update({
      where: { id: teamId },
      data: {
        name: dto.name,
        description: dto.description,
        icon: dto.icon,
        color: dto.color,
        visibility: dto.visibility,
        workspaceId: validatedLinks.workspaceId,
        departmentId: validatedLinks.departmentId,
      },
    });

    this.invalidateTeamCaches(team.organizationId, userId, team.workspaceId, validatedLinks.workspaceId);

    await this.audit.logEvent({
      userId,
      organizationId: team.organizationId,
      workspaceId: validatedLinks.workspaceId || undefined,
      action: 'team.updated',
      resourceType: 'team',
      resourceId: teamId,
      metadata: {
        workspaceId: validatedLinks.workspaceId,
        departmentId: validatedLinks.departmentId,
        visibility: updated.visibility,
      },
    });

    return updated;
  }

  async archiveTeam(userId: string, teamId: string) {
    const team = await this.prisma.team.findUnique({ where: { id: teamId } });
    if (!team) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: 'Team not found.' });

    await this.authz.assertPermission(userId, PermissionKey.TEAM_ARCHIVE, {
      organizationId: team.organizationId,
      ...(team.workspaceId ? { workspaceId: team.workspaceId } : {}),
    });

    const archived = await this.prisma.team.update({
      where: { id: teamId },
      data: { status: 'ARCHIVED', archivedAt: new Date() },
    });

    this.invalidateTeamCaches(team.organizationId, userId, team.workspaceId);

    await this.audit.logEvent({
      userId,
      organizationId: team.organizationId,
      workspaceId: team.workspaceId || undefined,
      action: 'team.archived',
      resourceType: 'team',
      resourceId: teamId,
    });

    return archived;
  }

  async restoreTeam(userId: string, teamId: string) {
    const team = await this.prisma.team.findUnique({ where: { id: teamId } });
    if (!team) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: 'Team not found.' });

    await this.authz.assertPermission(userId, PermissionKey.TEAM_RESTORE, {
      organizationId: team.organizationId,
      ...(team.workspaceId ? { workspaceId: team.workspaceId } : {}),
    });

    const restored = await this.prisma.team.update({
      where: { id: teamId },
      data: { status: 'ACTIVE', archivedAt: null },
    });

    this.invalidateTeamCaches(team.organizationId, userId, team.workspaceId);

    await this.audit.logEvent({
      userId,
      organizationId: team.organizationId,
      workspaceId: team.workspaceId || undefined,
      action: 'team.restored',
      resourceType: 'team',
      resourceId: teamId,
    });

    return restored;
  }

  async addTeamMember(userId: string, teamId: string, dto: AddTeamMemberDto) {
    const team = await this.prisma.team.findUnique({ where: { id: teamId } });
    if (!team) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: 'Team not found.' });

    if (team.status !== 'ACTIVE') {
      throw new BadRequestException({
        code: 'TEAM_NOT_ACTIVE',
        message: 'Cannot modify members of an archived team.',
      });
    }

    const role = (dto.role || 'MEMBER').toUpperCase();
    if (!(TEAM_MEMBER_ROLES as readonly string[]).includes(role)) {
      throw new BadRequestException({
        code: 'INVALID_TEAM_MEMBER_ROLE',
        message: `Team member role must be one of: ${TEAM_MEMBER_ROLES.join(', ')}.`,
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.TEAM_MEMBERS_MANAGE, {
      organizationId: team.organizationId,
      ...(team.workspaceId ? { workspaceId: team.workspaceId } : {}),
    });

    if (team.workspaceId) {
      await this.assertActiveWorkspaceInternalUser(team.workspaceId, dto.userId);
    } else {
      const [orgMembership, orgWsMembership] = await Promise.all([
        this.prisma.organizationMembership.findUnique({
          where: {
            organizationId_userId: {
              organizationId: team.organizationId,
              userId: dto.userId,
            },
          },
        }),
        this.prisma.workspaceMembership.findFirst({
          where: {
            userId: dto.userId,
            status: 'ACTIVE',
            workspace: { organizationId: team.organizationId, status: 'ACTIVE', deletedAt: null },
          },
          select: {
            id: true,
            status: true,
            expiresAt: true,
            memberType: true,
            user: { select: { deletedAt: true, status: true, accountType: true } },
          },
        }),
      ]);

      const hasActiveOrgMembership = orgMembership && orgMembership.status === 'ACTIVE';
      const hasActiveWsInOrg = isActiveInternalMembershipRow(orgWsMembership);
      if (!hasActiveOrgMembership && !hasActiveWsInOrg) {
        throw new BadRequestException({
          code: 'USER_NOT_ORGANIZATION_MEMBER',
          message:
            'Cannot add a user to a team unless they are an active member of the parent organization.',
        });
      }
    }

    const existingTeamMember = await this.prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId, userId: dto.userId } },
    });

    if (existingTeamMember) {
      throw new BadRequestException({
        code: 'TEAM_MEMBER_EXISTS',
        message: 'User is already a member of this team.',
      });
    }

    const member = await this.prisma.teamMember.create({
      data: {
        teamId,
        userId: dto.userId,
        role,
      },
      include: {
        user: { select: { id: true, displayName: true, phoneNumber: true } },
      },
    });

    this.invalidateTeamCaches(team.organizationId, userId, team.workspaceId);

    await this.audit.logEvent({
      userId,
      organizationId: team.organizationId,
      workspaceId: team.workspaceId || undefined,
      action: 'team.member.added',
      resourceType: 'team_member',
      resourceId: member.id,
      metadata: { teamId, targetUserId: dto.userId, role: member.role },
    });

    return member;
  }

  async removeTeamMember(userId: string, teamId: string, memberId: string) {
    const team = await this.prisma.team.findUnique({ where: { id: teamId } });
    if (!team) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: 'Team not found.' });

    if (team.status !== 'ACTIVE') {
      throw new BadRequestException({
        code: 'TEAM_NOT_ACTIVE',
        message: 'Cannot remove members from an archived team.',
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.TEAM_MEMBERS_MANAGE, {
      organizationId: team.organizationId,
      ...(team.workspaceId ? { workspaceId: team.workspaceId } : {}),
    });

    const member = await this.prisma.teamMember.findUnique({
      where: { id: memberId },
    });

    if (!member || member.teamId !== teamId) {
      throw new NotFoundException('Team member not found.');
    }

    if (member.role === 'LEADER') {
      const [leaderCount, totalCount] = await Promise.all([
        this.prisma.teamMember.count({ where: { teamId, role: 'LEADER' } }),
        this.prisma.teamMember.count({ where: { teamId } }),
      ]);
      if (leaderCount <= 1 && totalCount > 1) {
        throw new BadRequestException({
          code: 'LAST_TEAM_LEADER',
          message: 'Assign another LEADER before removing the last team leader.',
        });
      }
    }

    await this.prisma.teamMember.delete({
      where: { id: memberId },
    });

    this.invalidateTeamCaches(team.organizationId, userId, team.workspaceId);

    await this.audit.logEvent({
      userId,
      organizationId: team.organizationId,
      workspaceId: team.workspaceId || undefined,
      action: 'team.member.removed',
      resourceType: 'team_member',
      resourceId: memberId,
      metadata: { teamId, targetUserId: member.userId },
    });

    return { message: 'Member removed from team.' };
  }

  async updateTeamMemberRole(userId: string, teamId: string, memberId: string, roleRaw: string) {
    const team = await this.prisma.team.findUnique({ where: { id: teamId } });
    if (!team) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: 'Team not found.' });

    if (team.status !== 'ACTIVE') {
      throw new BadRequestException({
        code: 'TEAM_NOT_ACTIVE',
        message: 'Cannot change team roles on an archived team.',
      });
    }

    const role = String(roleRaw || '').trim().toUpperCase();
    if (!(TEAM_MEMBER_ROLES as readonly string[]).includes(role)) {
      throw new BadRequestException({
        code: 'INVALID_TEAM_MEMBER_ROLE',
        message: `Team member role must be one of: ${TEAM_MEMBER_ROLES.join(', ')}.`,
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.TEAM_MEMBERS_MANAGE, {
      organizationId: team.organizationId,
      ...(team.workspaceId ? { workspaceId: team.workspaceId } : {}),
    });

    const member = await this.prisma.teamMember.findUnique({
      where: { id: memberId },
    });

    if (!member || member.teamId !== teamId) {
      throw new NotFoundException('Team member not found.');
    }

    if (member.role === 'LEADER' && role !== 'LEADER') {
      const [leaderCount, totalCount] = await Promise.all([
        this.prisma.teamMember.count({ where: { teamId, role: 'LEADER' } }),
        this.prisma.teamMember.count({ where: { teamId } }),
      ]);
      if (leaderCount <= 1 && totalCount > 1) {
        throw new BadRequestException({
          code: 'LAST_TEAM_LEADER',
          message: 'Promote another LEADER before demoting the last team leader.',
        });
      }
    }

    const updated = await this.prisma.teamMember.update({
      where: { id: memberId },
      data: { role },
    });

    this.invalidateTeamCaches(team.organizationId, userId, team.workspaceId);

    await this.audit.logEvent({
      userId,
      organizationId: team.organizationId,
      workspaceId: team.workspaceId || undefined,
      action: 'team.member.role_updated',
      resourceType: 'team_member',
      resourceId: memberId,
      metadata: { teamId, targetUserId: member.userId, previousRole: member.role, newRole: role },
    });

    return updated;
  }

  /**
   * Read-only preview of legacy org-only teams (`workspaceId = null`) vs unambiguous workspace candidates.
   * Never guesses or modifies data; multi-workspace or empty teams go into `exceptions`.
   */
  async previewLegacyTeamMigration(userId: string, organizationId: string) {
    await this.authz.assertPermission(userId, PermissionKey.TEAM_UPDATE, { organizationId });

    const [teams, workspaces] = await Promise.all([
      this.prisma.team.findMany({
        where: { organizationId },
        include: {
          members: { select: { userId: true, role: true } },
        },
        orderBy: [{ createdAt: 'asc' }],
      }),
      this.prisma.workspace.findMany({
        where: {
          organizationId,
          deletedAt: null,
          status: 'ACTIVE',
          type: { not: 'PERSONAL' },
        },
        include: {
          members: {
            select: {
              userId: true,
              status: true,
              expiresAt: true,
              memberType: true,
              user: { select: { deletedAt: true, status: true, accountType: true } },
            },
          },
        },
      }),
    ]);

    const activeUsersByWs = new Map<string, Set<string>>();
    for (const ws of workspaces) {
      activeUsersByWs.set(
        ws.id,
        new Set(ws.members.filter((m) => isActiveInternalMembershipRow(m)).map((m) => m.userId)),
      );
    }

    const autoMappable: Array<{
      teamId: string;
      name: string;
      targetWorkspaceId: string;
      targetWorkspaceName: string;
      inferredDepartmentId: string | null;
      memberCount: number;
    }> = [];
    const exceptions: Array<{
      teamId: string;
      name: string;
      reason: 'NO_ACTIVE_MEMBERS' | 'NO_MATCHING_WORKSPACE' | 'AMBIGUOUS_MULTIPLE_WORKSPACES';
      candidateWorkspaceIds: string[];
      memberCount: number;
    }> = [];
    const alreadyMapped: Array<{ teamId: string; name: string; workspaceId: string; migrationBatchId: string | null }> = [];

    for (const team of teams) {
      if (team.workspaceId) {
        alreadyMapped.push({
          teamId: team.id,
          name: team.name,
          workspaceId: team.workspaceId,
          migrationBatchId: team.migrationBatchId || null,
        });
        continue;
      }

      const memberIds = team.members.map((m) => m.userId);
      if (memberIds.length === 0) {
        exceptions.push({
          teamId: team.id,
          name: team.name,
          reason: 'NO_ACTIVE_MEMBERS',
          candidateWorkspaceIds: [],
          memberCount: 0,
        });
        continue;
      }

      const matchingWs = workspaces.filter((ws) => {
        const set = activeUsersByWs.get(ws.id)!;
        return memberIds.every((uid) => set.has(uid));
      });

      if (matchingWs.length === 0) {
        exceptions.push({
          teamId: team.id,
          name: team.name,
          reason: 'NO_MATCHING_WORKSPACE',
          candidateWorkspaceIds: [],
          memberCount: memberIds.length,
        });
      } else if (matchingWs.length > 1) {
        exceptions.push({
          teamId: team.id,
          name: team.name,
          reason: 'AMBIGUOUS_MULTIPLE_WORKSPACES',
          candidateWorkspaceIds: matchingWs.map((w) => w.id),
          memberCount: memberIds.length,
        });
      } else {
        const targetWs = matchingWs[0];
        const memberDepts = await Promise.all(
          memberIds.map((uid) => resolvePrimaryDepartmentId(this.prisma, targetWs.id, uid)),
        );
        const uniqueDepts = Array.from(new Set(memberDepts.filter(Boolean) as string[]));
        const allInSameDept =
          uniqueDepts.length === 1 && memberDepts.every((d) => d === uniqueDepts[0]);

        autoMappable.push({
          teamId: team.id,
          name: team.name,
          targetWorkspaceId: targetWs.id,
          targetWorkspaceName: targetWs.name,
          inferredDepartmentId: allInSameDept ? uniqueDepts[0] : null,
          memberCount: memberIds.length,
        });
      }
    }

    return {
      organizationId,
      summary: {
        totalTeams: teams.length,
        alreadyWorkspaceLinked: alreadyMapped.length,
        autoMappableCount: autoMappable.length,
        exceptionCount: exceptions.length,
      },
      autoMappable,
      exceptions,
      alreadyMapped,
    };
  }

  /**
   * Idempotent, resumable backfill linking unambiguous org-only teams (and explicit admin mappings)
   * to target workspaces with batch tracking for clean rollback.
   */
  async backfillLegacyTeams(userId: string, organizationId: string, dto: BackfillTeamsDto = {}) {
    await this.authz.assertPermission(userId, PermissionKey.TEAM_UPDATE, { organizationId });

    const preview = await this.previewLegacyTeamMigration(userId, organizationId);
    const batchId = dto.batchId?.trim() || `team-mig-${randomUUID().slice(0, 12)}`;
    const now = new Date();
    const touchedWorkspaces = new Set<string>();
    const applied: Array<{ teamId: string; workspaceId: string; departmentId: string | null; source: 'EXPLICIT' | 'AUTO' }> = [];

    const explicitMap = new Map((dto.mappings || []).map((m) => [m.teamId, m]));

    // Validate explicit mappings upfront before mutating
    for (const mapping of dto.mappings || []) {
      const team = await this.prisma.team.findFirst({
        where: { id: mapping.teamId, organizationId },
        include: { members: { select: { userId: true } } },
      });
      if (!team) {
        throw new BadRequestException({
          code: 'INVALID_TEAM_MAPPING',
          message: `Team ${mapping.teamId} not found in organization.`,
        });
      }
      await this.validateWorkspaceAndDepartmentLink(organizationId, mapping.workspaceId, mapping.departmentId);
      for (const m of team.members) {
        await this.assertActiveWorkspaceInternalUser(mapping.workspaceId, m.userId);
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await acquireHierarchyLock(tx, organizationId);

      for (const item of preview.autoMappable) {
        if (explicitMap.has(item.teamId)) continue;
        const res = await tx.team.updateMany({
          where: { id: item.teamId, organizationId, workspaceId: null },
          data: {
            workspaceId: item.targetWorkspaceId,
            departmentId: item.inferredDepartmentId,
            migrationBatchId: batchId,
            migratedAt: now,
          },
        });
        if (res.count > 0) {
          touchedWorkspaces.add(item.targetWorkspaceId);
          applied.push({
            teamId: item.teamId,
            workspaceId: item.targetWorkspaceId,
            departmentId: item.inferredDepartmentId,
            source: 'AUTO',
          });
        }
      }

      for (const mapping of dto.mappings || []) {
        const res = await tx.team.updateMany({
          where: { id: mapping.teamId, organizationId, workspaceId: null },
          data: {
            workspaceId: mapping.workspaceId,
            departmentId: mapping.departmentId || null,
            migrationBatchId: batchId,
            migratedAt: now,
          },
        });
        if (res.count > 0) {
          touchedWorkspaces.add(mapping.workspaceId);
          applied.push({
            teamId: mapping.teamId,
            workspaceId: mapping.workspaceId,
            departmentId: mapping.departmentId || null,
            source: 'EXPLICIT',
          });
        }
      }
    });

    this.invalidateTeamCaches(organizationId, userId, ...Array.from(touchedWorkspaces));

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'team.migration.backfilled',
      resourceType: 'team_migration',
      resourceId: batchId,
      metadata: {
        batchId,
        appliedCount: applied.length,
        remainingExceptionCount: preview.exceptions.filter((e) => !explicitMap.has(e.teamId)).length,
      },
    });

    return {
      batchId,
      appliedCount: applied.length,
      applied,
      remainingExceptions: preview.exceptions.filter((e) => !explicitMap.has(e.teamId)),
    };
  }

  /**
   * Reverses a specific `backfillLegacyTeams` batch cleanly, returning those teams to org-only (`workspaceId = null`).
   */
  async rollbackLegacyTeamMigration(userId: string, organizationId: string, dto: RollbackTeamMigrationDto) {
    await this.authz.assertPermission(userId, PermissionKey.TEAM_UPDATE, { organizationId });

    const targets = await this.prisma.team.findMany({
      where: { organizationId, migrationBatchId: dto.batchId },
      select: { id: true, workspaceId: true },
    });

    const res = await this.prisma.team.updateMany({
      where: { organizationId, migrationBatchId: dto.batchId },
      data: {
        workspaceId: null,
        departmentId: null,
        migrationBatchId: null,
        migratedAt: null,
      },
    });

    this.invalidateTeamCaches(
      organizationId,
      userId,
      ...targets.map((t) => t.workspaceId),
    );

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'team.migration.rolled_back',
      resourceType: 'team_migration',
      resourceId: dto.batchId,
      metadata: { batchId: dto.batchId, revertedCount: res.count },
    });

    return {
      batchId: dto.batchId,
      revertedCount: res.count,
    };
  }
}
