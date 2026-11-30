import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  TEAM_ACCESS_SECTIONS,
  isFullAccessRole,
  parseTeamAccessPolicy,
  projectTierFor,
} from '../../rbac/constants/team-access.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { UpdateTeamAccessDto } from '../dto/team-access.dto';

/** Owner and administrator control over what the rest of the workspace can open. */
@Injectable()
export class TeamAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  private assertManager(actorId: string, workspaceId: string) {
    return this.authz.assertPermission(actorId, PermissionKey.SETTINGS_SECURITY, { workspaceId });
  }

  private async stored(workspaceId: string): Promise<string | null> {
    const row = await this.prisma.workspaceSettings.findUnique({
      where: { workspaceId },
      select: { accessPolicy: true },
    });
    return row?.accessPolicy ?? null;
  }

  private present(raw: string | null) {
    const policy = parseTeamAccessPolicy(raw);
    return {
      sections: TEAM_ACCESS_SECTIONS.map((s) => ({
        key: s.key,
        label: s.label,
        description: s.description,
        ...policy.sections[s.key],
      })),
      projects: policy.projects,
    };
  }

  async get(actorId: string, workspaceId: string) {
    await this.assertManager(actorId, workspaceId);
    return this.present(await this.stored(workspaceId));
  }

  async update(actorId: string, workspaceId: string, dto: UpdateTeamAccessDto) {
    await this.assertManager(actorId, workspaceId);
    const { before, next } = await this.prisma.$transaction(
      async (tx) => {
        const row = await tx.workspaceSettings.findUnique({
          where: { workspaceId },
          select: { accessPolicy: true },
        });
        const policy = parseTeamAccessPolicy(row?.accessPolicy);
        const previous = JSON.parse(JSON.stringify(policy));
        for (const s of dto.sections || []) {
          if (s.team !== undefined) policy.sections[s.key].team = s.team;
          if (s.leads !== undefined) policy.sections[s.key].leads = s.leads;
        }
        if (dto.projects?.team) policy.projects.team = dto.projects.team;
        if (dto.projects?.leads) policy.projects.leads = dto.projects.leads;

        let rest: Record<string, unknown> = {};
        try {
          rest = JSON.parse(row?.accessPolicy || '{}') || {};
        } catch {
          rest = {};
        }
        const accessPolicy = JSON.stringify({ ...rest, teamAccess: policy });
        await tx.workspaceSettings.upsert({
          where: { workspaceId },
          create: { workspaceId, accessPolicy },
          update: { accessPolicy },
        });
        return { before: previous, next: accessPolicy };
      },
      { isolationLevel: 'Serializable' },
    );

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'workspace.team_access_updated',
      resourceType: 'workspace',
      resourceId: workspaceId,
      previousValues: before,
      newValues: parseTeamAccessPolicy(next) as any,
    });
    await this.authz.invalidateAndNotify(workspaceId, undefined, actorId, 'TEAM_ACCESS_UPDATED');
    return this.present(next);
  }

  /** What one person can open today, and why they can see each project. */
  async member(actorId: string, workspaceId: string, memberId: string) {
    await this.assertManager(actorId, workspaceId);
    const m = await this.prisma.workspaceMembership.findFirst({
      where: { id: memberId, workspaceId },
      select: {
        userId: true,
        status: true,
        memberType: true,
        role: { select: { key: true, name: true } },
        user: { select: { displayName: true } },
        workspace: { select: { ownerId: true } },
      },
    });
    if (!m) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'Member not found.' });

    const [matrix, ids] = await Promise.all([
      this.authz.resolveEffectivePermissionMatrix(m.userId, workspaceId),
      this.projectAccess.getAccessibleProjectIds(m.userId, workspaceId),
    ]);
    const all = await this.prisma.project.findMany({
      where: { workspaceId, deletedAt: null, status: { not: 'ARCHIVED' } },
      select: {
        id: true,
        name: true,
        color: true,
        visibility: true,
        ownerId: true,
        createdBy: true,
        members: {
          where: { userId: m.userId },
          select: { role: true, isDirect: true },
        },
      },
      orderBy: { name: 'asc' },
      take: 500,
    });
    const visible = new Set(ids);
    const isOwner = m.workspace.ownerId === m.userId;

    const reason = (p: (typeof all)[number]): string => {
      if (isOwner) return 'Workspace owner';
      if (p.ownerId === m.userId) return 'Project owner';
      const pm = p.members[0];
      if (pm) return pm.isDirect ? 'Project member' : 'Through department';
      if (isFullAccessRole(m.role?.key)) return 'Administrator';
      if (p.createdBy === m.userId) return 'Created it';
      return p.visibility === 'RESTRICTED' ? 'Through role' : 'Has work here, or the project is open to them';
    };

    return {
      memberId,
      userId: m.userId,
      displayName: m.user.displayName,
      role: m.role,
      tier: isOwner || isFullAccessRole(m.role?.key) ? 'full' : projectTierFor(m.role?.key),
      sections: TEAM_ACCESS_SECTIONS.map((s) => ({
        key: s.key,
        label: s.label,
        allowed: isOwner || s.grants.some((g) => matrix.permissions[g]?.granted),
      })),
      projects: all.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        allowed: visible.has(p.id),
        reason: visible.has(p.id) ? reason(p) : null,
        direct: Boolean(p.members[0]?.isDirect),
        projectRole: p.ownerId === m.userId ? 'OWNER' : p.members[0]?.role || null,
      })),
    };
  }
}
