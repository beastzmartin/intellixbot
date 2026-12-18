import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import {
  PermissionKey,
  PermissionScope,
  SystemRoleKey,
  getDefaultRolePermissionScope,
  getModuleForPermissionKey,
  resolveDefaultWorkspaceModules,
} from '../../rbac/constants/permissions.constant';
import {
  TEAM_ACCESS_SECTIONS,
  TeamAccessPolicy,
  TeamAccessTier,
  isFullAccessRole,
  parseTeamAccessPolicy,
  projectTierFor,
  teamAccessDecision,
} from '../../rbac/constants/team-access.constant';
import { AuthorizationService, EffectivePermissionMatrix } from '../../rbac/services/authorization.service';
import { EntitlementsService, WorkspaceEntitlements } from '../../saas/core/entitlements.service';
import { memberTypeForRole } from '../people.constants';
import { PreviewTeamAccessQueryDto, UpdateTeamAccessDto } from '../dto/team-access.dto';

export type AccessDiagnosisCategory =
  | 'GRANTED'
  | 'PLAN'
  | 'MODULE'
  | 'ADMIN_CONFIG'
  | 'ROLE'
  | 'OVERRIDE'
  | 'PROJECT_MEMBERSHIP'
  | 'GUEST_OR_CLIENT';

export interface AccessDiagnosisItem {
  key: string;
  label: string;
  module: string | null;
  allowed: boolean;
  category: AccessDiagnosisCategory;
  reasonCode: string;
  explanation: string;
  scope: string;
}

const LEAD_ROLE_KEYS = new Set<string>([
  SystemRoleKey.MANAGER,
  SystemRoleKey.DEPARTMENT_HEAD,
  SystemRoleKey.PROJECT_MANAGER,
  SystemRoleKey.HR_MANAGER,
  SystemRoleKey.HR_ADMIN,
  SystemRoleKey.HR_EXECUTIVE,
  SystemRoleKey.PAYROLL_MANAGER,
  SystemRoleKey.REPORTING_MANAGER,
]);

const WORKSPACE_CAPABILITY_PROBES: Array<{
  key: string;
  label: string;
  module: string | null;
  permissions: PermissionKey[];
  teamAccessKey?: string;
}> = [
  { key: 'projects', label: 'Projects (view & collaborate)', module: 'projects', permissions: [PermissionKey.PROJECT_READ] },
  { key: 'projects_edit', label: 'Projects (create / edit)', module: 'projects', permissions: [PermissionKey.PROJECT_CREATE, PermissionKey.PROJECT_UPDATE] },
  { key: 'approvals', label: 'Approvals workflow', module: 'approvals', permissions: [PermissionKey.APPROVAL_READ] },
  { key: 'attendance', label: 'Attendance & Check-In', module: 'attendance', permissions: [PermissionKey.ATTENDANCE_VIEW, PermissionKey.ATTENDANCE_CREATE] },
  { key: 'leave', label: 'Leave management', module: 'leave', permissions: [PermissionKey.LEAVE_VIEW, PermissionKey.LEAVE_CREATE] },
  { key: 'hrms', label: 'HRMS administration', module: 'hrms', permissions: [PermissionKey.HRMS_VIEW] },
  { key: 'my_workplace', label: 'My Workplace self-service', module: 'hrms', permissions: [PermissionKey.WORKPLACE_PROFILE_VIEW, PermissionKey.HRMS_PAYSLIPS_SELF_VIEW, PermissionKey.HRMS_LEAVE_APPLY] },
  { key: 'integrations', label: 'Integrations', module: 'integrations', permissions: [PermissionKey.INTEGRATIONS_READ, PermissionKey.INTEGRATIONS_MANAGE] },
  { key: 'billing', label: 'Billing & subscription', module: 'billing', permissions: [PermissionKey.BILLING_VIEW, PermissionKey.BILLING_MANAGE] },
];

/** Owner and administrator control over what the rest of the workspace can open. */
@Injectable()
export class TeamAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly projectAccess: ProjectAccessService,
    @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService,
  ) {}

  private async assertManager(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.SETTINGS_SECURITY, { workspaceId });
    if (typeof (this.prisma as any).workspace?.findUnique === 'function') {
      const ws = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { id: true, type: true, organizationId: true },
      });
      if (!ws) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
      if ((ws.type || '').toUpperCase() === 'PERSONAL') {
        throw new ForbiddenException({
          code: 'TEAM_ACCESS_NOT_AVAILABLE_IN_PERSONAL',
          message: 'Team access rules are only available in team or business workspaces.',
        });
      }
      return ws;
    }
    return null;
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

  private parseModules(raw?: string | null): string[] | null {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  private explainEntitlement(mod: string | null, e: WorkspaceEntitlements | null, targetUserId?: string): { blocked: boolean; category: AccessDiagnosisCategory; reasonCode: string; explanation: string } | null {
    if (!mod || !e) return null;
    if (e.access === 'BLOCKED') {
      return {
        blocked: true,
        category: 'PLAN',
        reasonCode: 'SUBSCRIPTION_SUSPENDED',
        explanation: 'Subscription billing or platform status has suspended workspace access.',
      };
    }
    if (!e.modules.has(mod)) {
      const code = e.denied?.[mod] || 'NOT_IN_PLAN';
      return {
        blocked: true,
        category: 'PLAN',
        reasonCode: code,
        explanation:
          code === 'MAINTENANCE'
            ? `The ${mod} module is currently paused for scheduled maintenance.`
            : code === 'PLATFORM_OFF'
              ? `The ${mod} module is disabled globally on the platform.`
              : `The ${mod} module is not included in the workspace subscription plan.`,
      };
    }
    if (targetUserId && !this.entitlements?.hasSeatFor(e, mod, targetUserId)) {
      return {
        blocked: true,
        category: 'PLAN',
        reasonCode: 'SEAT_REQUIRED',
        explanation: `Requires an active paid seat assignment for the ${mod} module.`,
      };
    }
    return null;
  }

  private diagnosePermissionSet(params: {
    key: string;
    label: string;
    module: string | null;
    permissions: PermissionKey[];
    role: { key?: string | null; name?: string | null; isSystemRole?: boolean | null } | null;
    isOwner: boolean;
    memberType: string;
    policy: TeamAccessPolicy;
    enabledModules: string[];
    memberModuleAccess?: Record<string, boolean>;
    entitlements: WorkspaceEntitlements | null;
    matrix?: EffectivePermissionMatrix | null;
    rolePermissionMap?: Map<string, { granted: boolean; scope: PermissionScope }>;
    targetUserId?: string;
    teamAccessKey?: string;
  }): AccessDiagnosisItem {
    const { key, label, module, permissions, role, isOwner, memberType, policy, enabledModules, memberModuleAccess, entitlements, matrix, rolePermissionMap, targetUserId, teamAccessKey } = params;
    const upperMember = (memberType || '').toUpperCase();
    const upperRole = (role?.key || '').toUpperCase();
    const isGuest = upperMember === 'GUEST' || upperRole === 'GUEST';
    const isClient = ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(upperMember);

    if (isOwner) {
      return {
        key,
        label,
        module,
        allowed: true,
        category: 'GRANTED',
        reasonCode: 'OWNER',
        explanation: 'Workspace owner has full access within enabled plan modules.',
        scope: PermissionScope.ALL,
      };
    }

    if (isGuest || isClient) {
      return {
        key,
        label,
        module,
        allowed: false,
        category: 'GUEST_OR_CLIENT',
        reasonCode: isClient ? 'CLIENT_ISOLATED' : 'GUEST_RESTRICTED',
        explanation: isClient
          ? 'External client accounts are isolated to shared Client Portal deliverables.'
          : 'Guest collaborators cannot access internal workspace sections.',
        scope: PermissionScope.NO_ACCESS,
      };
    }

    // 1. Check plan entitlement
    const entFail = this.explainEntitlement(module, entitlements, targetUserId);
    if (entFail && entFail.blocked) {
      return { key, label, module, allowed: false, ...entFail, scope: PermissionScope.NO_ACCESS };
    }

    // 2. Check workspace & member module toggle
    if (module) {
      if (!enabledModules.includes(module)) {
        return {
          key,
          label,
          module,
          allowed: false,
          category: 'MODULE',
          reasonCode: 'MODULE_DISABLED',
          explanation: `The ${module} module is turned off in Workspace Settings → Modules.`,
          scope: PermissionScope.NO_ACCESS,
        };
      }
      if (memberModuleAccess && memberModuleAccess[module] === false) {
        return {
          key,
          label,
          module,
          allowed: false,
          category: 'MODULE',
          reasonCode: 'MEMBER_MODULE_REVOKED',
          explanation: `Module access to ${module} was turned off on this person's membership.`,
          scope: PermissionScope.NO_ACCESS,
        };
      }
    }

    // 3. Evaluate permissions from live matrix (member) OR role simulation (tier/custom role)
    let granted = false;
    let bestScope: string = PermissionScope.NO_ACCESS;
    let overrideDeny = false;
    let overrideAllow = false;

    for (const p of permissions) {
      if (matrix) {
        const entry = matrix.permissions[p];
        if (entry?.source === 'OVERRIDE_DENY') overrideDeny = true;
        if (entry?.granted) {
          granted = true;
          if (entry.source === 'OVERRIDE_ALLOW') overrideAllow = true;
          bestScope = entry.scope || PermissionScope.ALL;
        }
      } else if (rolePermissionMap) {
        const base = rolePermissionMap.get(p);
        const decision = teamAccessDecision(policy, role, memberType, p);
        if (decision === false) {
          granted = granted || false;
        } else if (decision === true) {
          granted = true;
          bestScope = base?.scope || getDefaultRolePermissionScope(role?.key || '', p);
        } else if (base?.granted) {
          granted = true;
          bestScope = base.scope;
        }
      }
    }

    if (granted) {
      if (overrideAllow) {
        return {
          key,
          label,
          module,
          allowed: true,
          category: 'OVERRIDE',
          reasonCode: 'OVERRIDE_ALLOW',
          explanation: 'Granted by an individual member permission override.',
          scope: bestScope,
        };
      }
      const isCustom = role?.isSystemRole === false;
      const tier = projectTierFor(role?.key);
      const viaTeamPolicy =
        !isCustom &&
        !isFullAccessRole(role?.key) &&
        teamAccessKey &&
        policy.sections[teamAccessKey]?.[tier];
      return {
        key,
        label,
        module,
        allowed: true,
        category: isCustom ? 'ROLE' : viaTeamPolicy ? 'ADMIN_CONFIG' : 'ROLE',
        reasonCode: isCustom ? 'ROLE_CUSTOM_GRANTED' : 'ROLE_GRANTED',
        explanation: isCustom
          ? `Granted explicitly by custom role "${role?.name || role?.key}".`
          : viaTeamPolicy
            ? `Allowed for ${tier === 'leads' ? 'Lead roles' : 'Team members'} via role & Team access configuration.`
            : `Granted by workspace role "${role?.name || role?.key || 'Member'}".`,
        scope: bestScope,
      };
    }

    if (overrideDeny) {
      return {
        key,
        label,
        module,
        allowed: false,
        category: 'OVERRIDE',
        reasonCode: 'OVERRIDE_DENY',
        explanation: 'Explicitly denied for this person by a member permission override.',
        scope: PermissionScope.NO_ACCESS,
      };
    }

    // Determine whether Team Access policy blocked a system role or the role itself omits it
    const isCustom = role?.isSystemRole === false;
    if (!isCustom && !isFullAccessRole(role?.key)) {
      const anyBlockedByTeamAccess = permissions.some((p) => teamAccessDecision(policy, role, memberType, p) === false);
      if (anyBlockedByTeamAccess || (teamAccessKey && !policy.sections[teamAccessKey]?.[projectTierFor(role?.key)])) {
        return {
          key,
          label,
          module,
          allowed: false,
          category: 'ADMIN_CONFIG',
          reasonCode: 'TEAM_ACCESS_DISABLED',
          explanation: `Turned off in Team access settings for ${projectTierFor(role?.key) === 'leads' ? 'Lead roles' : 'Team members'}.`,
          scope: PermissionScope.NO_ACCESS,
        };
      }
    }

    return {
      key,
      label,
      module,
      allowed: false,
      category: 'ROLE',
      reasonCode: 'ROLE_PERMISSION_MISSING',
      explanation: isCustom
        ? `Custom role "${role?.name || role?.key}" does not include the required permission (${permissions.join(' or ')}).`
        : `Role "${role?.name || role?.key || 'Member'}" does not include ${permissions.join(' or ')}.`,
      scope: PermissionScope.NO_ACCESS,
    };
  }

  /**
   * Lists inspection targets available to workspace security admins:
   * system tiers (team/leads), lead roles, and custom roles scoped strictly to this workspace/org.
   */
  async roles(actorId: string, workspaceId: string) {
    const ws = await this.assertManager(actorId, workspaceId);
    const roles = await this.prisma.role.findMany({
      where: {
        scope: 'WORKSPACE',
        OR: [
          { workspaceId: null, organizationId: null, isSystemRole: true },
          { workspaceId },
          ...(ws?.organizationId ? [{ organizationId: ws.organizationId }] : []),
        ],
      },
      select: {
        id: true,
        key: true,
        name: true,
        description: true,
        isSystemRole: true,
      },
      orderBy: [{ isSystemRole: 'desc' }, { name: 'asc' }],
    });

    const filteredSystem = roles.filter((r) => r.isSystemRole && !['OWNER', 'ADMIN', 'GUEST', 'PROJECT_COLLABORATOR'].includes(r.key));
    return {
      tiers: [
        { key: 'team' as const, label: 'Team members', description: 'Standard members and viewers governed by team-tier defaults' },
        { key: 'leads' as const, label: 'Lead roles', description: 'Managers, project managers, department heads, and HR leads' },
      ],
      leadRoles: filteredSystem.filter((r) => LEAD_ROLE_KEYS.has(r.key)),
      teamRoles: filteredSystem.filter((r) => !LEAD_ROLE_KEYS.has(r.key)),
      customRoles: roles.filter((r) => !r.isSystemRole),
    };
  }

  /**
   * Read-only non-impersonating permission preview across Team members, Lead roles, Custom roles, or Individual members.
   * Never creates an auth session, exposes confidential HR data, or performs actions on the subject's behalf.
   */
  async preview(actorId: string, workspaceId: string, query: PreviewTeamAccessQueryDto) {
    const mode = query.subjectType || (query.memberId ? 'MEMBER' : query.roleId ? 'ROLE' : 'TIER');
    if (mode === 'MEMBER') {
      if (!query.memberId) {
        throw new BadRequestException({ code: 'MEMBER_ID_REQUIRED', message: 'memberId is required when previewing an individual member.' });
      }
      return this.member(actorId, workspaceId, query.memberId);
    }

    const wsInfo = await this.assertManager(actorId, workspaceId);
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        id: true,
        type: true,
        organizationId: true,
        enabledModules: true,
        workspaceSettings: { select: { accessPolicy: true, enabledModules: true } },
      },
    });
    if (!workspace) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });

    const roleWhere = query.roleId
      ? {
          id: query.roleId,
          scope: 'WORKSPACE',
          OR: [
            { workspaceId: null, organizationId: null, isSystemRole: true },
            { workspaceId },
            ...(workspace.organizationId ? [{ organizationId: workspace.organizationId }] : []),
          ],
        }
      : {
          scope: 'WORKSPACE',
          key: query.tier === 'leads' ? SystemRoleKey.MANAGER : SystemRoleKey.MEMBER,
          isSystemRole: true,
        };

    const role = await this.prisma.role.findFirst({
      where: roleWhere,
      include: { permissions: { include: { permission: true } } },
    });
    if (!role) {
      throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found in this workspace.' });
    }

    const policy = parseTeamAccessPolicy(workspace.workspaceSettings?.accessPolicy);
    const enabledModules =
      this.parseModules(workspace.enabledModules) ||
      this.parseModules(workspace.workspaceSettings?.enabledModules) ||
      resolveDefaultWorkspaceModules(workspace.type);
    const entitlementState = this.entitlements
      ? await this.entitlements.forWorkspace(workspaceId).catch(() => null)
      : null;

    const rolePermMap = new Map<string, { granted: boolean; scope: PermissionScope }>();
    for (const rp of role.permissions) {
      if (!rp.permission?.key) continue;
      rolePermMap.set(rp.permission.key, {
        granted: rp.granted !== false && rp.scope !== PermissionScope.NO_ACCESS,
        scope: (rp.scope as PermissionScope) || getDefaultRolePermissionScope(role.key, rp.permission.key),
      });
    }

    const tier: 'full' | 'leads' | 'team' = isFullAccessRole(role.key) ? 'full' : projectTierFor(role.key);
    const isCustomRole = role.isSystemRole === false;
    const isOwnerRole = role.key === SystemRoleKey.OWNER;
    const memberType = memberTypeForRole(role.key, role.isSystemRole) || 'EMPLOYEE';

    const sections: AccessDiagnosisItem[] = TEAM_ACCESS_SECTIONS.map((s) =>
      this.diagnosePermissionSet({
        key: s.key,
        label: s.label,
        module: s.grants[0] ? getModuleForPermissionKey(s.grants[0]) : null,
        permissions: s.grants,
        role,
        isOwner: isOwnerRole,
        memberType,
        policy,
        enabledModules,
        entitlements: entitlementState,
        rolePermissionMap: rolePermMap,
        teamAccessKey: s.key,
      }),
    );

    const features: AccessDiagnosisItem[] = WORKSPACE_CAPABILITY_PROBES.map((f) =>
      this.diagnosePermissionSet({
        key: f.key,
        label: f.label,
        module: f.module,
        permissions: f.permissions,
        role,
        isOwner: isOwnerRole,
        memberType,
        policy,
        enabledModules,
        entitlements: entitlementState,
        rolePermissionMap: rolePermMap,
        teamAccessKey: f.teamAccessKey,
      }),
    );

    const projects = await this.prisma.project.findMany({
      where: { workspaceId, deletedAt: null, status: { not: 'ARCHIVED' } },
      select: {
        id: true,
        name: true,
        color: true,
        visibility: true,
        accessRoles: { where: { roleId: role.id }, select: { id: true } },
      },
      orderBy: { name: 'asc' },
      take: 250,
    });

    const projectMode = policy.projects[tier === 'leads' ? 'leads' : 'team'];
    const readPerm = rolePermMap.get(PermissionKey.PROJECT_READ)?.granted || isOwnerRole;
    const updateAll = (rolePermMap.get(PermissionKey.PROJECT_UPDATE)?.granted && rolePermMap.get(PermissionKey.PROJECT_UPDATE)?.scope === PermissionScope.ALL) || isOwnerRole;

    return {
      subjectType: isCustomRole ? 'CUSTOM_ROLE' : mode,
      readOnlyPreview: true,
      impersonating: false,
      memberId: null,
      userId: null,
      displayName: role.name,
      role: { id: role.id, key: role.key, name: role.name, isSystemRole: role.isSystemRole },
      tier,
      policyNote: isCustomRole
        ? 'Custom roles evaluate their explicit role permissions against workspace modules and plan entitlements (tier toggles do not override custom roles).'
        : `Tier toggles apply to system role "${role.name}" on top of plan entitlements and enabled modules.`,
      projectPolicy: {
        mode: tier === 'full' ? 'WORKSPACE' : projectMode,
        explanation:
          tier === 'full'
            ? 'Full-access roles can inspect workspace projects.'
            : projectMode === 'WORKSPACE'
              ? 'Public projects are visible in read-only mode unless the user is explicitly added as a project member or holds workspace-wide project edit rights.'
              : 'Public projects stay hidden unless the user created them, has assigned work, manages a linked department, or is explicitly added.',
      },
      sections,
      features,
      projects: projects.map((p) => {
        const vis = (p.visibility === 'WORKSPACE' ? 'PUBLIC' : p.visibility) || 'PUBLIC';
        let allowed = false;
        let reason: string | null = 'Requires explicit project membership or connected task';
        let reasonCode = 'PROJECT_MEMBERSHIP_REQUIRED';
        let category: AccessDiagnosisCategory = 'PROJECT_MEMBERSHIP';
        if (!readPerm) {
          reason = 'Role does not include project.read.';
          reasonCode = 'ROLE_PERMISSION_MISSING';
          category = 'ROLE';
        } else if (isOwnerRole || role.key === SystemRoleKey.ADMIN) {
          allowed = true;
          reason = 'Administrator workspace access';
          reasonCode = 'ROLE_GRANTED';
          category = 'GRANTED';
        } else if (vis === 'PUBLIC') {
          if (projectMode === 'WORKSPACE') {
            allowed = true;
            reason = updateAll
              ? 'Public project · workspace project edit permission'
              : 'Public project · read-only visibility unless added as a member';
            reasonCode = updateAll ? 'ROLE_GRANTED' : 'PUBLIC_READ_ONLY';
            category = 'GRANTED';
          } else {
            allowed = false;
            reason = 'Team access is set to Assigned projects only; requires explicit membership or an assigned task.';
            reasonCode = 'PROJECTS_ASSIGNED_ONLY';
            category = 'ADMIN_CONFIG';
          }
        } else if (vis === 'RESTRICTED') {
          if (p.accessRoles.length > 0) {
            allowed = true;
            reason = 'Granted through Restricted Project role access';
            reasonCode = 'ROLE_ACCESS';
            category = 'GRANTED';
          } else {
            reason = 'Restricted project does not grant access to this role.';
            reasonCode = 'RESTRICTED_NO_ROLE';
            category = 'PROJECT_MEMBERSHIP';
          }
        } else {
          reason = 'Private project requires explicit project invitation or ownership.';
          reasonCode = 'PRIVATE_NOT_INVITED';
          category = 'PROJECT_MEMBERSHIP';
        }
        return {
          id: p.id,
          name: p.name,
          color: p.color,
          visibility: vis,
          allowed,
          reason,
          reasonCode,
          category,
          direct: false,
          projectRole: allowed ? (updateAll ? 'MANAGER' : vis === 'RESTRICTED' && p.accessRoles.length > 0 ? 'MEMBER' : 'VIEWER') : null,
        };
      }),
    };
  }

  /** What one person can open today, and why they can see each section, feature, and project. */
  async member(actorId: string, workspaceId: string, memberId: string) {
    await this.assertManager(actorId, workspaceId);
    const m = await this.prisma.workspaceMembership.findFirst({
      where: { id: memberId, workspaceId },
      select: {
        userId: true,
        status: true,
        memberType: true,
        moduleAccess: true,
        role: { select: { id: true, key: true, name: true, isSystemRole: true } },
        user: { select: { displayName: true } },
        workspace: {
          select: {
            ownerId: true,
            type: true,
            enabledModules: true,
            workspaceSettings: { select: { accessPolicy: true, enabledModules: true } },
          },
        },
      },
    });
    if (!m) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'Member not found.' });

    const [matrix, ids, entitlementState] = await Promise.all([
      this.authz.resolveEffectivePermissionMatrix(m.userId, workspaceId),
      this.projectAccess.getAccessibleProjectIds(m.userId, workspaceId),
      this.entitlements ? this.entitlements.forWorkspace(workspaceId).catch(() => null) : Promise.resolve(null),
    ]);
    const policy = parseTeamAccessPolicy(m.workspace.workspaceSettings?.accessPolicy);
    const enabledModules =
      matrix.enabledModules ||
      this.parseModules(m.workspace.enabledModules) ||
      this.parseModules(m.workspace.workspaceSettings?.enabledModules) ||
      resolveDefaultWorkspaceModules(m.workspace.type);
    const memberModuleAccess = matrix.memberModuleAccess || {};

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
        accessRoles: {
          where: m.role?.id ? { roleId: m.role.id } : undefined,
          select: { roleId: true },
        },
      },
      orderBy: { name: 'asc' },
      take: 500,
    });
    const visible = new Set(ids);
    const isOwner = m.workspace.ownerId === m.userId;
    const tier: 'full' | 'leads' | 'team' =
      isOwner || isFullAccessRole(m.role?.key) ? 'full' : projectTierFor(m.role?.key);
    const projectMode = policy.projects[tier === 'leads' ? 'leads' : 'team'];
    const canEditAllProjects = Boolean(
      isOwner ||
        (matrix.permissions[PermissionKey.PROJECT_UPDATE]?.granted &&
          matrix.permissions[PermissionKey.PROJECT_UPDATE]?.scope === PermissionScope.ALL),
    );

    const projectInfo = (p: (typeof all)[number]): {
      allowed: boolean;
      reason: string | null;
      reasonCode: string;
      category: AccessDiagnosisCategory;
      direct: boolean;
      projectRole: string | null;
    } => {
      const vis = p.visibility === 'WORKSPACE' ? 'PUBLIC' : p.visibility || 'PUBLIC';
      const isAllowed = visible.has(p.id);
      const pm = p.members[0];
      if (!isAllowed) {
        if (!matrix.permissions[PermissionKey.PROJECT_READ]?.granted && !isOwner) {
          return {
            allowed: false,
            reason: 'Role lacks project.read permission.',
            reasonCode: 'ROLE_PERMISSION_MISSING',
            category: 'ROLE',
            direct: false,
            projectRole: null,
          };
        }
        if (vis === 'PUBLIC' && projectMode === 'ASSIGNED') {
          return {
            allowed: false,
            reason: 'Hidden by Team access ("Assigned projects only") until added or assigned a task.',
            reasonCode: 'PROJECTS_ASSIGNED_ONLY',
            category: 'ADMIN_CONFIG',
            direct: false,
            projectRole: null,
          };
        }
        return {
          allowed: false,
          reason:
            vis === 'PRIVATE'
              ? 'Private project requires an explicit project invitation.'
              : 'Restricted project requires explicit membership or role access.',
          reasonCode: vis === 'PRIVATE' ? 'PRIVATE_NOT_INVITED' : 'RESTRICTED_NO_ROLE',
          category: 'PROJECT_MEMBERSHIP',
          direct: false,
          projectRole: null,
        };
      }

      let reason = 'Has assigned work or public read-only visibility';
      let reasonCode = 'CONNECTED_OR_PUBLIC';
      if (isOwner) {
        reason = 'Workspace owner';
        reasonCode = 'OWNER';
      } else if (p.ownerId === m.userId) {
        reason = 'Project owner';
        reasonCode = 'PROJECT_OWNER';
      } else if (pm) {
        reason = pm.isDirect ? `Direct project member (${pm.role})` : `Through linked department (${pm.role})`;
        reasonCode = pm.isDirect ? 'DIRECT_MEMBER' : 'DEPARTMENT_MEMBER';
      } else if (isFullAccessRole(m.role?.key)) {
        reason = 'Workspace administrator';
        reasonCode = 'ADMIN_ACCESS';
      } else if (p.createdBy === m.userId) {
        reason = 'Created this project';
        reasonCode = 'CREATOR';
      } else if (vis === 'RESTRICTED') {
        reason = 'Granted through Restricted Project role access';
        reasonCode = 'ROLE_ACCESS';
      } else if (vis === 'PUBLIC') {
        reason = canEditAllProjects
          ? 'Public project · workspace-wide edit permission'
          : 'Public project · read-only unless added as a member';
        reasonCode = canEditAllProjects ? 'PUBLIC_EDITABLE' : 'PUBLIC_READ_ONLY';
      }

      return {
        allowed: true,
        reason,
        reasonCode,
        category: 'GRANTED',
        direct: Boolean(pm?.isDirect),
        projectRole: p.ownerId === m.userId ? 'OWNER' : pm?.role || (vis === 'PUBLIC' && !canEditAllProjects ? 'VIEWER' : null),
      };
    };

    const sections = TEAM_ACCESS_SECTIONS.map((s) =>
      this.diagnosePermissionSet({
        key: s.key,
        label: s.label,
        module: s.grants[0] ? getModuleForPermissionKey(s.grants[0]) : null,
        permissions: s.grants,
        role: m.role,
        isOwner,
        memberType: m.memberType,
        policy,
        enabledModules,
        memberModuleAccess,
        entitlements: entitlementState,
        matrix,
        targetUserId: m.userId,
        teamAccessKey: s.key,
      }),
    );

    const features = WORKSPACE_CAPABILITY_PROBES.map((f) =>
      this.diagnosePermissionSet({
        key: f.key,
        label: f.label,
        module: f.module,
        permissions: f.permissions,
        role: m.role,
        isOwner,
        memberType: m.memberType,
        policy,
        enabledModules,
        memberModuleAccess,
        entitlements: entitlementState,
        matrix,
        targetUserId: m.userId,
        teamAccessKey: f.teamAccessKey,
      }),
    );

    return {
      subjectType: 'MEMBER' as const,
      readOnlyPreview: true,
      impersonating: false,
      memberId,
      userId: m.userId,
      displayName: m.user.displayName,
      role: m.role,
      tier,
      policyNote:
        m.role?.isSystemRole === false
          ? 'Member holds a custom role plus any individual overrides or module toggles.'
          : 'Evaluated from effective RBAC role, Team access rules, module availability, plan entitlements, and individual overrides.',
      projectPolicy: {
        mode: tier === 'full' ? 'WORKSPACE' : projectMode,
        explanation:
          tier === 'full'
            ? 'Full-access role sees all workspace projects.'
            : projectMode === 'WORKSPACE'
              ? 'Public projects are visible read-only unless explicitly added as a project member or granted workspace-wide project editing.'
              : 'Public projects remain hidden unless assigned work, direct project membership, creator, or department lead.',
      },
      sections,
      features,
      projects: all.map((p) => {
        const info = projectInfo(p);
        return {
          id: p.id,
          name: p.name,
          color: p.color,
          visibility: p.visibility === 'WORKSPACE' ? 'PUBLIC' : p.visibility || 'PUBLIC',
          ...info,
        };
      }),
    };
  }
}
