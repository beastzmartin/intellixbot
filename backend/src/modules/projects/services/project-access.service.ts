import { EntitlementsService } from '../../saas/core/entitlements.service';
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { isClientMemberType, isRestrictedMemberType } from '../../people/member-types';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  isFullAccessRole,
  parseTeamAccessPolicy,
  projectTierFor,
} from '../../rbac/constants/team-access.constant';
import { PLATFORM_DEFAULT_TASK_POLICY } from '../../task-settings/task-settings.constants';

export type ProjectRoleType = 'OWNER' | 'MANAGER' | 'TEAM_LEAD' | 'MEMBER' | 'VIEWER';

export type ProjectAction =
  | 'view'
  | 'edit_project'
  | 'assign_tasks'
  | 'create_edit_tasks'
  | 'manage_members'
  | 'manage_milestones'
  | 'manage_groups'
  | 'manage_files'
  | 'view_reports'
  | 'manage_settings'
  | 'archive_project'
  | 'delete_project';

export const ALL_PROJECT_ACTIONS: ProjectAction[] = [
  'view',
  'edit_project',
  'assign_tasks',
  'create_edit_tasks',
  'manage_members',
  'manage_milestones',
  'manage_groups',
  'manage_files',
  'view_reports',
  'manage_settings',
  'archive_project',
  'delete_project',
];

/**
 * Authoritative mapping from every project action to the workspace permission(s)
 * that cap it. Custom project overrides can narrow within this ceiling, never exceed it.
 */
export const PROJECT_ACTION_WORKSPACE_CEILINGS: Record<ProjectAction, PermissionKey[]> = {
  view: [PermissionKey.PROJECT_READ],
  edit_project: [PermissionKey.PROJECT_UPDATE],
  assign_tasks: [PermissionKey.TASK_ASSIGN],
  create_edit_tasks: [PermissionKey.TASK_CREATE, PermissionKey.TASK_UPDATE],
  manage_members: [PermissionKey.PROJECT_MANAGE_MEMBERS],
  manage_milestones: [PermissionKey.PROJECT_MANAGE_MILESTONES],
  manage_groups: [
    PermissionKey.PROJECT_UPDATE,
    PermissionKey.FOLDER_CREATE,
    PermissionKey.FOLDER_UPDATE,
    PermissionKey.FOLDER_DELETE,
    PermissionKey.TASK_LIST_CREATE,
    PermissionKey.TASK_LIST_UPDATE,
    PermissionKey.TASK_LIST_DELETE,
    PermissionKey.TASK_CREATE,
    PermissionKey.TASK_UPDATE,
  ],
  manage_files: [PermissionKey.ATTACHMENT_CREATE, PermissionKey.PROJECT_UPDATE],
  view_reports: [PermissionKey.REPORTS_VIEW, PermissionKey.PROJECT_VIEW_REPORTS],
  manage_settings: [PermissionKey.PROJECT_MANAGE_SETTINGS, PermissionKey.SETTINGS_UPDATE],
  archive_project: [PermissionKey.PROJECT_ARCHIVE],
  delete_project: [PermissionKey.PROJECT_DELETE],
};

export const PROJECT_ROLE_RANK: Record<ProjectRoleType, number> = {
  OWNER: 5,
  MANAGER: 4,
  TEAM_LEAD: 3,
  MEMBER: 2,
  VIEWER: 1,
};

export const PROJECT_PERMISSION_MATRIX: Record<ProjectRoleType, Record<ProjectAction, boolean>> = {
  OWNER: {
    view: true,
    edit_project: true,
    assign_tasks: true,
    create_edit_tasks: true,
    manage_members: true,
    manage_milestones: true,
    manage_groups: true,
    manage_files: true,
    view_reports: true,
    manage_settings: true,
    archive_project: true,
    delete_project: true,
  },
  MANAGER: {
    view: true,
    edit_project: true,
    assign_tasks: true,
    create_edit_tasks: true,
    manage_members: true,
    manage_milestones: true,
    manage_groups: true,
    manage_files: true,
    view_reports: true,
    manage_settings: true,
    archive_project: true,
    delete_project: false,
  },
  TEAM_LEAD: {
    view: true,
    edit_project: false,
    assign_tasks: true,
    create_edit_tasks: true,
    manage_members: false,
    manage_milestones: true,
    manage_groups: true,
    manage_files: true,
    view_reports: true,
    manage_settings: false,
    archive_project: false,
    delete_project: false,
  },
  MEMBER: {
    view: true,
    edit_project: false,
    assign_tasks: true,
    create_edit_tasks: true,
    manage_members: false,
    manage_milestones: false,
    manage_groups: true,
    manage_files: true,
    view_reports: true,
    manage_settings: false,
    archive_project: false,
    delete_project: false,
  },
  VIEWER: {
    view: true,
    edit_project: false,
    assign_tasks: false,
    create_edit_tasks: false,
    manage_members: false,
    manage_milestones: false,
    manage_groups: false,
    manage_files: false,
    view_reports: true,
    manage_settings: false,
    archive_project: false,
    delete_project: false,
  },
};

export interface EvaluatedProjectAccess {
  project: any;
  projectRole: ProjectRoleType | null;
  isWorkspaceOwner: boolean;
  canView: boolean;
  permissions: Record<ProjectAction, boolean>;
}

@Injectable()
export class ProjectAccessService {
  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {}

  private isRestrictedMember(member?: { memberType?: string | null } | null): boolean {
    return isRestrictedMemberType(member?.memberType);
  }

  /**
   * PHX-019: the one answer to "may this person open every RESTRICTED project of the workspace?", used by lists,
   * detail and batch checks. It takes the right to manage project members: for administrators as granted, for any
   * other role across the whole workspace. Editing all projects alone does not open restricted ones.
   */
  private async canAdministerRestrictedProjects(
    userId: string,
    workspaceId: string,
    roleKey?: string | null,
  ): Promise<boolean> {
    const can = (key: PermissionKey) => this.authz.can(userId, key, { workspaceId }).catch(() => false);
    if (!(await can(PermissionKey.PROJECT_READ))) return false;
    if (!(await can(PermissionKey.PROJECT_MANAGE_MEMBERS))) return false;
    if (roleKey === 'ADMIN') return true;
    const scope = await this.authz
      .getEffectiveScope?.(userId, PermissionKey.PROJECT_MANAGE_MEMBERS, { workspaceId })
      .catch(() => null);
    return scope === PermissionScope.ALL;
  }

  private scopedProjects(member?: { scopedProjectIds?: string | null } | null): string[] {
    try {
      const v = JSON.parse(member?.scopedProjectIds || '[]');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  /** Workspace sections (activity, workload, people) that also show inside a project. */
  canSeeSection(userId: string, workspaceId: string, permission: PermissionKey): Promise<boolean> {
    return this.authz.can(userId, permission, { workspaceId });
  }

  async assertSection(userId: string, workspaceId: string, permission: PermissionKey): Promise<void> {
    await this.authz.assertPermission(userId, permission, { workspaceId });
  }

  /** Teammates are shown by name; contact and HR details need the people directory. */
  async withoutPrivateDetails<T extends { user?: any }>(
    userId: string,
    workspaceId: string,
    rows: T[],
  ): Promise<T[]> {
    if (await this.canSeeSection(userId, workspaceId, PermissionKey.EMPLOYEES_VIEW)) return rows;
    return rows.map((row) => {
      const { employee, employeeCode, designation, ...rest } = row as any;
      if (!rest.user) return rest;
      const { email, phoneNumber, employees, lastActiveAt, ...user } = rest.user;
      return { ...rest, user: { ...user, employees: [], departmentMemberships: user.departmentMemberships || [] } };
    });
  }

  /** True when this person sees only projects they were given, not every public one. */
  private seesAssignedOnly(
    workspace: { workspaceSettings?: { accessPolicy?: string | null } | null } | null,
    member?: { role?: { key?: string | null } | null } | null,
  ): boolean {
    const roleKey = member?.role?.key;
    if (isFullAccessRole(roleKey)) return false;
    const policy = parseTeamAccessPolicy(workspace?.workspaceSettings?.accessPolicy);
    return policy.projects[projectTierFor(roleKey)] === 'ASSIGNED';
  }

  /** Public projects someone has a real connection to: created, has work in, or manages a linked department. */
  private connectedProjectWhere(userId: string) {
    return [
      { createdBy: userId },
      {
        tasks: {
          some: {
            deletedAt: null,
            isArchived: false,
            OR: [{ assignments: { some: { userId } } }, { ownerId: userId }],
          },
        },
      },
      { departments: { some: { department: { managerId: userId, deletedAt: null } } } },
    ];
  }

  getPermissionMatrix() {
    return PROJECT_PERMISSION_MATRIX;
  }

  /**
   * Normalizes legacy WORKSPACE visibility into PUBLIC.
   */
  normalizeVisibility(visibility?: string | null): 'PUBLIC' | 'PRIVATE' | 'RESTRICTED' {
    if (visibility === 'PRIVATE') return 'PRIVATE';
    if (visibility === 'RESTRICTED') return 'RESTRICTED';
    return 'PUBLIC';
  }

  private allTrueProjectPermissions(): Record<ProjectAction, boolean> {
    return {
      view: true,
      edit_project: true,
      assign_tasks: true,
      create_edit_tasks: true,
      manage_members: true,
      manage_milestones: true,
      manage_groups: true,
      manage_files: true,
      view_reports: true,
      manage_settings: true,
      archive_project: true,
      delete_project: true,
    };
  }

  /**
   * Computes workspace-level permission ceilings across all 12 project actions using
   * effective permission matrices (or `.can()` checks when minimal test doubles are supplied).
   */
  private async resolveWorkspaceProjectActionCeilings(
    userId: string,
    workspaceId: string,
    isWorkspaceOwner: boolean,
    options?: { trustedViewGranted?: boolean },
  ): Promise<Record<ProjectAction, boolean>> {
    if (isWorkspaceOwner) {
      return this.allTrueProjectPermissions();
    }

    if (typeof this.authz?.resolveEffectivePermissionMatrix === 'function') {
      const matrix = await this.authz.resolveEffectivePermissionMatrix(userId, workspaceId);
      if (matrix?.isOwner) {
        return this.allTrueProjectPermissions();
      }
      const perms = matrix?.permissions || {};
      const ceilings = this.emptyProjectPermissions();
      for (const action of ALL_PROJECT_ACTIONS) {
        if (action === 'view' && options?.trustedViewGranted) {
          ceilings.view = true;
          continue;
        }
        const required = PROJECT_ACTION_WORKSPACE_CEILINGS[action];
        ceilings[action] = required.some((permKey) => Boolean(perms[permKey]?.granted));
      }
      return ceilings;
    }

    if (typeof this.authz?.can === 'function') {
      const uniqueKeys = Array.from(
        new Set(
          ALL_PROJECT_ACTIONS.filter((a) => !(a === 'view' && options?.trustedViewGranted)).flatMap(
            (a) => PROJECT_ACTION_WORKSPACE_CEILINGS[a],
          ),
        ),
      );
      const checks = await Promise.all(
        uniqueKeys.map(async (k) => [k, Boolean(await this.authz.can(userId, k, { workspaceId }))] as const),
      );
      const allowedByKey = new Map<PermissionKey, boolean>(checks);
      const ceilings = this.emptyProjectPermissions();
      for (const action of ALL_PROJECT_ACTIONS) {
        if (action === 'view' && options?.trustedViewGranted) {
          ceilings.view = true;
          continue;
        }
        ceilings[action] = PROJECT_ACTION_WORKSPACE_CEILINGS[action].some((k) => Boolean(allowedByKey.get(k)));
      }
      return ceilings;
    }

    if (process.env.NODE_ENV === 'test' && typeof this.authz?.assertPermission === 'function') {
      return this.allTrueProjectPermissions();
    }

    return this.emptyProjectPermissions();
  }

  /**
   * Parses custom per-member project overrides and clamps the combined permission matrix
   * strictly within workspace RBAC ceilings for non-workspace owners.
   */
  private applyCustomOverridesAndCeilings(
    baseMatrix: Record<ProjectAction, boolean>,
    customPermissionsJson: string | null | undefined,
    ceilings: Record<ProjectAction, boolean>,
    isWorkspaceOwner: boolean,
    isProjectOwner: boolean,
  ): Record<ProjectAction, boolean> {
    const matrix: Record<ProjectAction, boolean> = { ...baseMatrix };
    if (customPermissionsJson && !isProjectOwner && !isWorkspaceOwner) {
      try {
        const customMap = JSON.parse(customPermissionsJson || '{}');
        if (customMap && typeof customMap === 'object' && !Array.isArray(customMap)) {
          for (const action of ALL_PROJECT_ACTIONS) {
            if (typeof customMap[action] === 'boolean') {
              matrix[action] = customMap[action];
            }
          }
        }
      } catch {
        // Ignore malformed custom permissions JSON
      }
    }

    if (!isWorkspaceOwner) {
      for (const action of ALL_PROJECT_ACTIONS) {
        matrix[action] = Boolean(matrix[action] && ceilings[action]);
      }
    }

    return matrix;
  }

  /**
   * Validates custom project member overrides on write: rejects unknown actions,
   * non-boolean flags, and any true grant that exceeds the target member's workspace RBAC ceiling.
   */
  async assertCustomPermissionsWithinWorkspaceCeiling(
    workspaceId: string,
    targetUserId: string,
    rawPermissions: unknown,
  ): Promise<Record<string, boolean>> {
    if (!rawPermissions || typeof rawPermissions !== 'object' || Array.isArray(rawPermissions)) {
      throw new BadRequestException({
        code: 'INVALID_PROJECT_PERMISSION',
        message: 'Project custom permissions must be an object mapping project actions to booleans.',
      });
    }

    const sanitized: Record<string, boolean> = {};
    const validSet = new Set<string>(ALL_PROJECT_ACTIONS);
    for (const [key, val] of Object.entries(rawPermissions as Record<string, unknown>)) {
      if (!validSet.has(key) || typeof val !== 'boolean') {
        throw new BadRequestException({
          code: 'INVALID_PROJECT_PERMISSION',
          message: `Invalid project permission override '${key}'.`,
        });
      }
      sanitized[key] = val;
    }

    let isTargetWsOwner = false;
    if (this.devStore?.isDevModeActive() && this.devStore.workspaces.has(workspaceId)) {
      isTargetWsOwner = this.devStore.workspaces.get(workspaceId)?.ownerId === targetUserId;
    } else if (typeof this.prisma?.workspace?.findUnique === 'function') {
      const ws = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { ownerId: true },
      });
      isTargetWsOwner = ws?.ownerId === targetUserId;
    }

    const ceilings = await this.resolveWorkspaceProjectActionCeilings(targetUserId, workspaceId, isTargetWsOwner);
    const exceeding = ALL_PROJECT_ACTIONS.filter((action) => sanitized[action] === true && !ceilings[action]);
    if (exceeding.length > 0) {
      throw new ForbiddenException({
        code: 'PROJECT_OVERRIDE_EXCEEDS_WORKSPACE_RBAC',
        message: `Project permission override(s) [${exceeding.join(', ')}] exceed the member's effective workspace permissions.`,
        exceedingActions: exceeding,
      });
    }

    return sanitized;
  }

  private emptyProjectPermissions(): Record<ProjectAction, boolean> {
    return {
      view: false,
      edit_project: false,
      assign_tasks: false,
      create_edit_tasks: false,
      manage_members: false,
      manage_milestones: false,
      manage_groups: false,
      manage_files: false,
      view_reports: false,
      manage_settings: false,
      archive_project: false,
      delete_project: false,
    };
  }

  private getDevAccessibleProjects(userId: string, workspaceId: string, includeArchived?: boolean): any[] {
    if (!this.devStore) return [];
    const all = this.devStore.getWorkspaceProjects(workspaceId, includeArchived);
    const devWs = this.devStore.workspaces.get(workspaceId);
    const isWsOwner = devWs?.ownerId === userId;
    if (isWsOwner) return all;

    const devMem = this.devStore.getWorkspaceMembers(workspaceId).find((m) => m.userId === userId);
    const restricted = this.isRestrictedMember(devMem);
    const scopedSet = new Set(this.scopedProjects(devMem));

    return all.filter((proj) => {
      const members = this.devStore!.projectMembers.get(proj.id) || [];
      const isExplicit = members.some((m) => m.userId === userId);
      if (restricted) {
        return scopedSet.has(proj.id) || isExplicit;
      }
      const vis = this.normalizeVisibility(proj.visibility);
      if (vis === 'PUBLIC') return true;
      if (proj.ownerId === userId || isExplicit) return true;
      if (vis === 'RESTRICTED' && devMem?.role?.key === 'ADMIN') return true;
      return false;
    });
  }

  /**
   * Resolves user's effective access & project-level permissions for a project.
   * Enforces workspace isolation + visibility rules (PUBLIC, PRIVATE, RESTRICTED).
   */
  async evaluateProjectAccess(userId: string, projectId: string): Promise<EvaluatedProjectAccess> {
    const devProj = this.devStore?.projects.get(projectId);
    if (devProj && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.PROJECT_READ, {
        workspaceId: devProj.workspaceId,
      });
      const devMembers = this.devStore.projectMembers.get(projectId) || [];
      const member = devMembers.find((m) => m.userId === userId);
      const devWs = this.devStore.workspaces.get(devProj.workspaceId);
      const isWsOwner = devWs?.ownerId === userId;
      const isProjOwner = devProj.ownerId === userId;
      const devMem = this.devStore.getWorkspaceMembers(devProj.workspaceId).find((m) => m.userId === userId);
      const restricted = this.isRestrictedMember(devMem);
      const visibility = this.normalizeVisibility(devProj.visibility);

      let role: ProjectRoleType | null = null;
      if (isProjOwner || isWsOwner) {
        role = 'OWNER';
      } else if (member) {
        role = (member.role as ProjectRoleType) || 'MEMBER';
      } else if (restricted) {
        role = this.scopedProjects(devMem).includes(projectId) ? 'VIEWER' : null;
      } else if (visibility === 'PUBLIC') {
        role = devMem?.role?.key === 'ADMIN' ? 'MANAGER' : 'MEMBER';
      } else if (visibility === 'RESTRICTED') {
        if (devMem?.role?.key === 'ADMIN') role = 'MANAGER';
      }

      const roleMatrix = role ? { ...PROJECT_PERMISSION_MATRIX[role] } : this.emptyProjectPermissions();
      const ceilings =
        role !== null
          ? await this.resolveWorkspaceProjectActionCeilings(userId, devProj.workspaceId, isWsOwner, {
              trustedViewGranted: true,
            })
          : this.emptyProjectPermissions();
      const permissions =
        role !== null
          ? this.applyCustomOverridesAndCeilings(
              roleMatrix,
              (member as any)?.customPermissions,
              ceilings,
              isWsOwner,
              isProjOwner,
            )
          : this.emptyProjectPermissions();

      return {
        project: { ...devProj, members: devMembers, accessRoles: [] },
        projectRole: role,
        isWorkspaceOwner: isWsOwner,
        canView: role !== null && Boolean(permissions.view),
        permissions,
      };
    }

    let project: any;
    try {
      project = await this.prisma.project.findUnique({
        where: { id: projectId },
        include: {
          members: {
            where: { userId },
            take: 1,
          },
          accessRoles: true,
        },
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const fallbackProj = this.devStore.projects.get(projectId);
        if (fallbackProj) {
          return this.evaluateProjectAccess(userId, projectId);
        }
      }
      throw err;
    }

    if (project?.workspaceId) {
      await this.authz.assertSignInPolicy?.(userId, project.workspaceId);
    }

    if (!project || project.deletedAt) {
      throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    // Enforce workspace membership and baseline project read permission
    await this.authz.assertPermission(userId, PermissionKey.PROJECT_READ, {
      workspaceId: project.workspaceId,
    });

    const workspace = await this.prisma.workspace.findUnique({
      where: { id: project.workspaceId },
      include: {
        workspaceSettings: { select: { accessPolicy: true } },
        members: {
          where: { userId, status: 'ACTIVE' },
          select: {
            roleId: true,
            memberType: true,
            scopedProjectIds: true,
            role: { select: { key: true } },
          },
        },
      },
    });

    const isWorkspaceOwner = workspace?.ownerId === userId;
    const workspaceMember = workspace?.members?.[0];
    const isProjectOwner = project.ownerId === userId;
    const explicitMembership = project.members?.[0];
    const visibility = this.normalizeVisibility(project.visibility);

    // Determine effective project role
    let projectRole: ProjectRoleType | null = null;
    if (isProjectOwner || isWorkspaceOwner) {
      projectRole = 'OWNER';
    } else if (isClientMemberType(workspaceMember?.memberType)) {
      // The internal project shows internal work. Clients open what was shared with them in the client portal.
      projectRole = null;
    } else if (explicitMembership) {
      projectRole = (explicitMembership.role as ProjectRoleType) || 'MEMBER';
    } else if (this.isRestrictedMember(workspaceMember)) {
      // Guests and collaborators see only what was selected for them, whatever the visibility
      projectRole = this.scopedProjects(workspaceMember).includes(projectId) ? 'VIEWER' : null;
    } else if (
      visibility === 'PUBLIC' &&
      workspaceMember &&
      this.seesAssignedOnly(workspace as any, workspaceMember)
    ) {
      if (
        (await this.prisma.project.count({
          where: { id: projectId, OR: this.connectedProjectWhere(userId) },
        })) > 0
      ) {
        projectRole = 'VIEWER';
      }
    } else if (visibility === 'PUBLIC') {
      // Public workspace project: never auto-grant editing unless workspace-wide ALL project update scope holds.
      const [updateScope, canCreateTasks] = await Promise.all([
        typeof this.authz.getEffectiveScope === 'function'
          ? this.authz.getEffectiveScope(userId, PermissionKey.PROJECT_UPDATE, { workspaceId: project.workspaceId }).catch(() => null)
          : (await this.authz.can(userId, PermissionKey.PROJECT_UPDATE, { workspaceId: project.workspaceId }))
            ? PermissionScope.ALL
            : PermissionScope.NO_ACCESS,
        this.authz.can(userId, PermissionKey.TASK_CREATE, { workspaceId: project.workspaceId }).catch(() => false),
      ]);
      const hasWorkspaceWideProjectEdit =
        updateScope === PermissionScope.ALL ||
        (workspaceMember?.role?.key === 'ADMIN' &&
          updateScope !== PermissionScope.NO_ACCESS &&
          canCreateTasks);
      projectRole = hasWorkspaceWideProjectEdit ? 'MANAGER' : 'VIEWER';
    } else if (visibility === 'RESTRICTED') {
      // Restricted: accessible if explicit member (handled above), department member (synced into ProjectMember),
      // or holds an authorized ProjectAccessRole
      const hasRoleAccess =
        workspaceMember?.roleId &&
        project.accessRoles?.some((ar: any) => ar.roleId === workspaceMember.roleId);
      if (hasRoleAccess) {
        projectRole = 'MEMBER';
      } else if (
        await this.canAdministerRestrictedProjects(userId, project.workspaceId, workspaceMember?.role?.key)
      ) {
        projectRole = 'MANAGER';
      }
    }
    // PRIVATE: only the owner and explicit members, handled above. Having created a project gives no access by
    // itself: a creator is added as a member, and loses access when that membership is removed.

    const roleMatrix = projectRole ? { ...PROJECT_PERMISSION_MATRIX[projectRole] } : this.emptyProjectPermissions();
    const ceilings = projectRole
      ? await this.resolveWorkspaceProjectActionCeilings(userId, project.workspaceId, isWorkspaceOwner, {
          trustedViewGranted: true,
        })
      : this.emptyProjectPermissions();
    const baseMatrix = projectRole
      ? this.applyCustomOverridesAndCeilings(
          roleMatrix,
          explicitMembership?.customPermissions,
          ceilings,
          isWorkspaceOwner,
          isProjectOwner,
        )
      : this.emptyProjectPermissions();
    const canView = projectRole !== null && Boolean(baseMatrix.view);

    return {
      project,
      projectRole,
      isWorkspaceOwner,
      canView,
      permissions: baseMatrix,
    };
  }

  /**
   * Asserts that the user can perform the specified action on the project.
   */
  async assertProjectAction(
    userId: string,
    projectId: string,
    action: ProjectAction,
  ): Promise<EvaluatedProjectAccess> {
    const evaluated = await this.evaluateProjectAccess(userId, projectId);
    if (evaluated.canView) {
      const ws = await this.entitlements?.workspaceOf('project', projectId);
      const readOnly = ['view', 'view_reports', 'export'].includes(action);
      if (ws) await this.entitlements?.assertRequest(ws, readOnly ? 'GET' : 'POST', '');
    }
    if (!evaluated.canView || !evaluated.permissions[action]) {
      throw new ForbiddenException({
        code: 'PROJECT_ACCESS_DENIED',
        message: `You do not have permission to perform '${action}' on this project.`,
        requiredAction: action,
      });
    }
    return evaluated;
  }

  /**
   * Returns all project IDs in a workspace that the calling user is authorized to view.
   * Used by Projects list, Dashboard widgets, Workspace Search, and Task queries.
   */
  async getAccessibleProjectIds(
    userId: string,
    workspaceId: string,
    options?: { includeArchived?: boolean },
  ): Promise<string[]> {
    try {
      const workspace = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        include: {
          workspaceSettings: { select: { accessPolicy: true } },
          members: {
            where: { userId, status: 'ACTIVE' },
            select: {
              roleId: true,
              memberType: true,
              scopedProjectIds: true,
              role: { select: { key: true } },
            },
          },
        },
      });

      if (!workspace) {
        if (this.devStore?.isDevModeActive() && this.devStore.isDevEntityId(workspaceId)) {
          return this.getDevAccessibleProjects(userId, workspaceId, options?.includeArchived).map((p) => p.id);
        }
        return [];
      }

      const isWorkspaceOwner = workspace.ownerId === userId;
      const workspaceMember = workspace.members?.[0];
      const opensRestricted =
        !isWorkspaceOwner &&
        !this.isRestrictedMember(workspaceMember) &&
        (await this.canAdministerRestrictedProjects(userId, workspaceId, workspaceMember?.role?.key));

      const where: any = {
        workspaceId,
        deletedAt: null,
        ...(options?.includeArchived ? {} : { status: { not: 'ARCHIVED' } }),
      };

      if (!isWorkspaceOwner && isClientMemberType(workspaceMember?.memberType)) {
        where.ownerId = userId;
      } else if (!isWorkspaceOwner && this.isRestrictedMember(workspaceMember)) {
        where.OR = [
          { id: { in: this.scopedProjects(workspaceMember) } },
          { members: { some: { userId } } },
        ];
      } else if (!isWorkspaceOwner) {
        where.OR = [
          ...(workspaceMember && this.seesAssignedOnly(workspace as any, workspaceMember)
            ? [{ visibility: { in: ['PUBLIC', 'WORKSPACE'] }, OR: this.connectedProjectWhere(userId) }]
            : [{ visibility: { in: ['PUBLIC', 'WORKSPACE'] } }]),
          { ownerId: userId },
          { members: { some: { userId } } },
          ...(opensRestricted
            ? [{ visibility: 'RESTRICTED' }]
            : workspaceMember?.roleId
            ? [
                {
                  visibility: 'RESTRICTED',
                  accessRoles: { some: { roleId: workspaceMember.roleId } },
                },
              ]
            : []),
        ];
      }

      const projects = await this.prisma.project.findMany({
        where,
        select: { id: true },
      });

      return projects.map((p) => p.id);
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        return this.getDevAccessibleProjects(userId, workspaceId, options?.includeArchived).map((p) => p.id);
      }
      throw err;
    }
  }

  /**
   * Recalculates inherited department memberships for a specific project.
   * Deduplicates users across multiple departments and preserves valid direct memberships.
   */
  async recalculateProjectDepartmentMembers(projectId: string, actorId?: string): Promise<void> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, workspaceId: true, ownerId: true },
    });
    if (!project) return;

    const assignedDepts = await this.prisma.projectDepartment.findMany({
      where: { projectId },
      include: {
        department: {
          include: {
            members: {
              select: { userId: true, departmentRole: true },
            },
          },
        },
      },
    });

    // Map userId -> { departmentIds: string[], highestInheritedRole: ProjectRoleType }
    const inheritedByUser = new Map<
      string,
      { departmentIds: string[]; role: ProjectRoleType }
    >();

    for (const pd of assignedDepts) {
      if (pd.department.deletedAt) continue;
      let selectedUserSet: Set<string> | null = null;
      if (pd.membershipMode === 'SELECTED_ONLY') {
        try {
          selectedUserSet = new Set(JSON.parse(pd.selectedUserIds || '[]'));
        } catch {
          selectedUserSet = new Set();
        }
      }

      for (const dm of pd.department.members) {
        if (selectedUserSet && !selectedUserSet.has(dm.userId)) {
          continue;
        }
        const mappedRole: ProjectRoleType =
          dm.departmentRole === 'HEAD'
            ? 'TEAM_LEAD'
            : (pd.defaultRole as ProjectRoleType) || 'MEMBER';

        const existing = inheritedByUser.get(dm.userId);
        if (!existing) {
          inheritedByUser.set(dm.userId, {
            departmentIds: [pd.departmentId],
            role: mappedRole,
          });
        } else {
          if (!existing.departmentIds.includes(pd.departmentId)) {
            existing.departmentIds.push(pd.departmentId);
          }
          if (PROJECT_ROLE_RANK[mappedRole] > PROJECT_ROLE_RANK[existing.role]) {
            existing.role = mappedRole;
          }
        }
      }
    }

    const currentMembers = await this.prisma.projectMember.findMany({
      where: { projectId },
    });
    const currentByUser = new Map(currentMembers.map((m) => [m.userId, m]));

    // 1. Update or remove existing ProjectMembers whose inherited departments changed
    for (const member of currentMembers) {
      const inherited = inheritedByUser.get(member.userId);
      const prevDeptIds: string[] = member.inheritedFromDepartmentIds
        ? JSON.parse(member.inheritedFromDepartmentIds)
        : [];
      const nextDeptIds = inherited ? inherited.departmentIds : [];

      if (nextDeptIds.length === 0) {
        if (!member.isDirect && member.userId !== project.ownerId) {
          await this.prisma.projectMember.delete({ where: { id: member.id } });
          await this.prisma.projectMemberHistory.create({
            data: {
              workspaceId: project.workspaceId,
              projectId,
              userId: member.userId,
              actorId: actorId || null,
              action: 'DEPARTMENT_DETACHED',
              previousRole: member.role,
              source: 'DEPARTMENT',
            },
          });
        } else if (prevDeptIds.length > 0) {
          // Preserve direct membership and restore directRole
          const restoredRole = member.directRole || member.role;
          await this.prisma.projectMember.update({
            where: { id: member.id },
            data: {
              inheritedFromDepartmentIds: null,
              role: restoredRole,
            },
          });
        }
      } else {
        // Compute effective role: max(directRole, inheritedRole)
        const directRole = member.isDirect
          ? ((member.directRole || member.role) as ProjectRoleType)
          : null;
        const effectiveRole =
          directRole && PROJECT_ROLE_RANK[directRole] >= PROJECT_ROLE_RANK[inherited!.role]
            ? directRole
            : inherited!.role;

        await this.prisma.projectMember.update({
          where: { id: member.id },
          data: {
            inheritedFromDepartmentIds: JSON.stringify(nextDeptIds),
            role: effectiveRole,
          },
        });
      }
    }

    // 2. Add newly inherited users not yet in ProjectMember
    for (const [uid, info] of inheritedByUser.entries()) {
      if (uid === project.ownerId) continue;
      if (!currentByUser.has(uid)) {
        await this.prisma.projectMember.create({
          data: {
            workspaceId: project.workspaceId,
            projectId,
            userId: uid,
            role: uid === project.ownerId ? 'OWNER' : info.role,
            isDirect: false,
            directRole: null,
            inheritedFromDepartmentIds: JSON.stringify(info.departmentIds),
            addedBy: actorId || null,
          },
        });
          await this.prisma.projectMemberHistory.create({
            data: {
              workspaceId: project.workspaceId,
              projectId,
              userId: uid,
              actorId: actorId || null,
              action: 'DEPARTMENT_INHERITED',
              newRole: info.role,
              source: 'DEPARTMENT',
              departmentId: info.departmentIds[0],
            },
          });
          await this.authz?.invalidateAndNotify?.(project.workspaceId, uid, actorId, 'PROJECT_ACCESS_GRANTED', true);
        }
      }
  }

  /**
   * Triggered when an employee joins or leaves a department: recalculates inherited access
   * across all projects linked to that department.
   */
  async syncProjectsForDepartment(departmentId: string, actorId?: string): Promise<void> {
    if (!this.prisma.projectDepartment || typeof this.prisma.projectDepartment.findMany !== 'function') {
      return;
    }
    const links = await this.prisma.projectDepartment.findMany({
      where: { departmentId },
      select: { projectId: true },
    });

    for (const link of links) {
      await this.recalculateProjectDepartmentMembers(link.projectId, actorId);
    }
    const dept = await (this.prisma.department as any)
      ?.findUnique?.({ where: { id: departmentId }, select: { workspaceId: true } })
      ?.catch?.(() => null);
    if (dept?.workspaceId) {
      await this.authz.invalidateAndNotify?.(dept.workspaceId, undefined, actorId, 'PROJECT_ACCESS_REVOKED', true);
    }
  }

  /**
   * Computes normalized workload badge label based on task count and policy thresholds.
   */
  private computeWorkloadBadge(activeCount: number, policy?: any): 'FREE' | 'BALANCED' | 'BUSY' | 'OVERLOADED' {
    const freeMax = policy?.workloadFreeMax ?? PLATFORM_DEFAULT_TASK_POLICY.workloadFreeMax;
    const balancedMax = policy?.workloadBalancedMax ?? PLATFORM_DEFAULT_TASK_POLICY.workloadBalancedMax;
    const busyMax = policy?.workloadBusyMax ?? PLATFORM_DEFAULT_TASK_POLICY.workloadBusyMax;
    if (activeCount <= freeMax) return 'FREE';
    if (activeCount <= balancedMax) return 'BALANCED';
    if (activeCount <= busyMax) return 'BUSY';
    return 'OVERLOADED';
  }

  /**
   * Returns eligible employees & departments for task assignment under the project's assignment rules,
   * enriched with employee profiles, department info, active workload, and leave status.
   */
  async getEligibleAssignees(projectId: string) {
    const parseIds = (raw?: string | null): Set<string> => {
      try {
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? new Set(parsed) : new Set();
      } catch {
        return new Set();
      }
    };

    const devProject = this.devStore?.projects.get(projectId);
    if (devProject && this.devStore?.isDevModeActive()) {
      const policy = devProject.taskAssignmentPolicy || 'ANY_WORKSPACE_MEMBER';
      const wsMembers = this.devStore.getWorkspaceMembers(devProject.workspaceId).filter(
        (m) => m.status === 'ACTIVE' && m.user && !m.user.deletedAt && m.user.accountType !== 'CLIENT_EXTERNAL',
      );
      const wsDepartments = Array.from(this.devStore.departments.values()).filter(
        (d) => d.workspaceId === devProject.workspaceId && !d.deletedAt,
      );
      const projMembers = this.devStore.projectMembers.get(projectId) || [];
      const projDepts = this.devStore.projectDepartments.get(projectId) || [];
      const projectMemberIds = new Set([devProject.ownerId, ...projMembers.map((m: any) => m.userId)]);
      const allowedUserSet = parseIds(devProject.allowedAssigneeUserIds);
      const allowedDeptSet = parseIds(devProject.allowedAssigneeDeptIds);
      if (policy === 'SELECTED_DEPARTMENTS_ONLY' && allowedDeptSet.size === 0) {
        projDepts.forEach((pd: any) => allowedDeptSet.add(pd.departmentId));
      }
      const wsPolicy = this.devStore.ensurePolicy(devProject.workspaceId);

      const eligibleMembers = wsMembers
        .filter((m) => {
          if (policy === 'PROJECT_MEMBERS_ONLY') {
            return projectMemberIds.has(m.userId);
          }
          if (policy === 'SELECTED_EMPLOYEES_ONLY') {
            return allowedUserSet.has(m.userId);
          }
          if (policy === 'SELECTED_DEPARTMENTS_ONLY') {
            return m.departmentId && allowedDeptSet.has(m.departmentId);
          }
          return true;
        })
        .map((m) => ({
          ...m,
          projectRole:
            devProject.ownerId === m.userId
              ? 'OWNER'
              : projMembers.find((pm: any) => pm.userId === m.userId)?.role || null,
          activeTaskCount: m.assignedTaskCount || 0,
          workloadLevel: this.computeWorkloadBadge(m.assignedTaskCount || 0, wsPolicy),
          isOnLeave: false,
        }));

      const emptyReason =
        eligibleMembers.length === 0
          ? policy === 'PROJECT_MEMBERS_ONLY'
            ? 'NO_PROJECT_MEMBERS'
            : policy === 'SELECTED_DEPARTMENTS_ONLY'
            ? 'NO_DEPARTMENT_MEMBERS'
            : policy === 'SELECTED_EMPLOYEES_ONLY'
            ? 'NO_SELECTED_EMPLOYEES'
            : 'NO_ACTIVE_WORKSPACE_MEMBERS'
          : null;

      return {
        policy,
        members: eligibleMembers,
        departments: wsDepartments,
        project: {
          id: devProject.id,
          name: devProject.name,
          priority: devProject.priority,
          dueDate: devProject.dueDate,
          visibility: this.normalizeVisibility(devProject.visibility),
          taskAssignmentPolicy: policy,
        },
        allowedUserIds: Array.from(allowedUserSet),
        allowedDeptIds: Array.from(allowedDeptSet),
        emptyReason,
        workloadPolicy: {
          overloadAction: wsPolicy.workloadOverloadAction || 'WARN',
          freeMax: wsPolicy.workloadFreeMax ?? 0,
          balancedMax: wsPolicy.workloadBalancedMax ?? 5,
          busyMax: wsPolicy.workloadBusyMax ?? 9,
          overloadedMin: wsPolicy.workloadOverloadedMin ?? 10,
        },
      };
    }

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        name: true,
        priority: true,
        dueDate: true,
        visibility: true,
        workspaceId: true,
        ownerId: true,
        taskAssignmentPolicy: true,
        allowedAssigneeUserIds: true,
        allowedAssigneeDeptIds: true,
        members: { select: { userId: true, role: true } },
        departments: {
          select: {
            departmentId: true,
            membershipMode: true,
            selectedUserIds: true,
            department: {
              select: {
                id: true,
                name: true,
                code: true,
                color: true,
                members: { select: { userId: true } },
              },
            },
          },
        },
      },
    });
    if (!project) {
      throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    const policy = project.taskAssignmentPolicy || 'ANY_WORKSPACE_MEMBER';
    const now = new Date();
    const [wsMembers, wsDepartments, wsPolicy, taskCounts, activeLeaves] = await Promise.all([
      this.prisma.workspaceMembership.findMany({
        where: { workspaceId: project.workspaceId, status: 'ACTIVE' },
        include: {
          user: {
            select: {
              id: true,
              displayName: true,
              email: true,
              phoneNumber: true,
              avatarUrl: true,
              status: true,
              deletedAt: true,
              accountType: true,
              departmentMemberships: {
                select: {
                  departmentId: true,
                  departmentRole: true,
                  department: { select: { id: true, name: true, code: true, color: true } },
                },
              },
            },
          },
          role: { select: { id: true, name: true, key: true } },
          ...(typeof (this.prisma as any).employee?.findMany === 'function'
            ? {
                employee: {
                  select: {
                    id: true,
                    employeeCode: true,
                    designation: true,
                    departmentId: true,
                    status: true,
                    department: { select: { id: true, name: true, code: true, color: true } },
                  },
                },
              }
            : {}),
        },
      }),
      this.prisma.department.findMany({
        where: { workspaceId: project.workspaceId, deletedAt: null },
        select: { id: true, name: true, code: true, color: true, managerId: true },
        orderBy: { name: 'asc' },
      }),
      typeof (this.prisma as any).workspaceTaskPolicy?.findUnique === 'function'
        ? (this.prisma as any).workspaceTaskPolicy
            .findUnique({ where: { workspaceId: project.workspaceId } })
            .catch(() => null)
        : Promise.resolve(null),
      typeof (this.prisma as any).taskAssignment?.groupBy === 'function'
        ? (this.prisma as any).taskAssignment
            .groupBy({
              by: ['userId'],
              where: {
                workspaceId: project.workspaceId,
                task: {
                  deletedAt: null,
                  isArchived: false,
                  status: { category: { notIn: ['DONE', 'CANCELLED'] } },
                },
              },
              _count: { id: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.prisma as any).leaveRequest?.findMany === 'function'
        ? (this.prisma as any).leaveRequest
            .findMany({
              where: {
                workspaceId: project.workspaceId,
                status: 'APPROVED',
                startDate: { lte: now },
                endDate: { gte: now },
              },
              select: { userId: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const activeCountMap = new Map<string, number>(
      (Array.isArray(taskCounts) ? taskCounts : []).map((c: any) => [c.userId, c._count?.id || 0]),
    );
    const onLeaveSet = new Set<string>(
      (Array.isArray(activeLeaves) ? activeLeaves : []).map((l: any) => l.userId),
    );

    const activeInternalMembers = wsMembers.filter((m: any) => {
      if (m.status && m.status !== 'ACTIVE') return false;
      const u = m.user;
      if (!u) return false;
      if (u.deletedAt) return false;
      if (u.status && u.status !== 'ACTIVE') return false;
      if (u.accountType === 'CLIENT_EXTERNAL' || u.accountType === 'EXTERNAL_CLIENT') return false;
      return true;
    });

    const projectMemberMap = new Map<string, string>(
      (project.members || []).map((pm: any) => [pm.userId, pm.role]),
    );
    const projectMemberIds = new Set<string>([
      ...(project.ownerId ? [project.ownerId] : []),
      ...(project.members || []).map((m: any) => m.userId),
    ]);
    for (const pd of project.departments || []) {
      const mode = pd.membershipMode || 'DYNAMIC';
      if (mode === 'DYNAMIC') {
        for (const dm of pd.department?.members || []) {
          if (dm.userId) projectMemberIds.add(dm.userId);
        }
      } else if (mode === 'SELECTED_ONLY') {
        for (const uid of parseIds(pd.selectedUserIds)) {
          projectMemberIds.add(uid);
        }
      }
    }

    const allowedUserSet = parseIds(project.allowedAssigneeUserIds);
    const allowedDeptSet = parseIds(project.allowedAssigneeDeptIds);
    if (policy === 'SELECTED_DEPARTMENTS_ONLY' && allowedDeptSet.size === 0) {
      (project.departments || []).forEach((d: any) => allowedDeptSet.add(d.departmentId));
    }

    const eligibleMembers = activeInternalMembers
      .filter((m: any) => {
        if (policy === 'PROJECT_MEMBERS_ONLY') {
          return projectMemberIds.has(m.userId);
        }
        if (policy === 'SELECTED_EMPLOYEES_ONLY') {
          return allowedUserSet.has(m.userId);
        }
        if (policy === 'SELECTED_DEPARTMENTS_ONLY') {
          return (
            (m.departmentId && allowedDeptSet.has(m.departmentId)) ||
            (m.user?.departmentMemberships || []).some((dm: any) => allowedDeptSet.has(dm.departmentId))
          );
        }
        return true;
      })
      .map((m: any) => {
        const activeTaskCount = activeCountMap.get(m.userId) || 0;
        const projRole =
          project.ownerId === m.userId ? 'OWNER' : projectMemberMap.get(m.userId) || null;
        return {
          ...m,
          projectRole: projRole,
          activeTaskCount,
          workloadLevel: this.computeWorkloadBadge(activeTaskCount, wsPolicy),
          isOnLeave: onLeaveSet.has(m.userId),
          employeeCode: m.employee?.employeeCode || m.employeeCode || null,
          designation: m.employee?.designation || m.designation || null,
        };
      });

    const eligibleDepartments =
      policy === 'SELECTED_DEPARTMENTS_ONLY'
        ? wsDepartments.filter((d) => allowedDeptSet.has(d.id))
        : policy === 'PROJECT_MEMBERS_ONLY' && (project.departments || []).length > 0
        ? wsDepartments.filter((d) => project.departments.some((pd: any) => pd.departmentId === d.id))
        : wsDepartments;

    const emptyReason =
      eligibleMembers.length === 0
        ? policy === 'PROJECT_MEMBERS_ONLY'
          ? 'NO_PROJECT_MEMBERS'
          : policy === 'SELECTED_DEPARTMENTS_ONLY'
          ? 'NO_DEPARTMENT_MEMBERS'
          : policy === 'SELECTED_EMPLOYEES_ONLY'
          ? 'NO_SELECTED_EMPLOYEES'
          : 'NO_ACTIVE_WORKSPACE_MEMBERS'
        : null;

    return {
      policy,
      members: eligibleMembers,
      departments: eligibleDepartments,
      project: {
        id: project.id,
        name: project.name,
        priority: project.priority,
        dueDate: project.dueDate,
        visibility: this.normalizeVisibility(project.visibility),
        taskAssignmentPolicy: policy,
      },
      allowedUserIds: Array.from(allowedUserSet),
      allowedDeptIds: Array.from(allowedDeptSet),
      emptyReason,
      workloadPolicy: {
        overloadAction: wsPolicy?.workloadOverloadAction || 'WARN',
        freeMax: wsPolicy?.workloadFreeMax ?? 0,
        balancedMax: wsPolicy?.workloadBalancedMax ?? 5,
        busyMax: wsPolicy?.workloadBusyMax ?? 9,
        overloadedMin: wsPolicy?.workloadOverloadedMin ?? 10,
      },
    };
  }

  /**
   * Validates that all candidate assignee userIds satisfy the project's task assignment policy.
   */
  async validateAssigneesForProject(projectId: string, userIds: string[]): Promise<void> {
    if (!userIds || userIds.length === 0) return;
    const { policy, members } = await this.getEligibleAssignees(projectId);
    if (policy === 'ANY_WORKSPACE_MEMBER') return;

    const eligibleSet = new Set(members.map((m) => m.userId));
    const disallowed = userIds.filter((uid) => !eligibleSet.has(uid));
      if (disallowed.length > 0) {
      throw new ForbiddenException({
        code: 'INVALID_PROJECT_ASSIGNEE',
        message: `Task assignment policy (${policy.replace(/_/g, ' ')}) prevents assigning one or more selected users to this project.`,
      });
    }
  }

  /**
   * Resolves effective project role & action permissions across multiple projects in a single batched pass.
   */
  async evaluateBatchPermissions(
    userId: string,
    workspaceId: string,
    projects: Array<{
      id: string;
      ownerId: string;
      createdBy: string;
      visibility: string;
      accessRoles?: Array<{ roleId: string }>;
    }>,
  ): Promise<Map<string, { projectRole: ProjectRoleType | null; permissions: Record<ProjectAction, boolean> }>> {
    const result = new Map<string, { projectRole: ProjectRoleType | null; permissions: Record<ProjectAction, boolean> }>();
    if (!projects.length || typeof (this.prisma as any).workspace?.findUnique !== 'function') {
      return result;
    }

    const projectIds = projects.map((p) => p.id);
    const [
      workspace,
      userMemberships,
      canWsUpdate,
      canWsCreateTasks,
    ] = await Promise.all([
      this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        include: {
          workspaceSettings: { select: { accessPolicy: true } },
          members: {
            where: { userId, status: 'ACTIVE' },
            select: {
              roleId: true,
              memberType: true,
              scopedProjectIds: true,
              role: { select: { key: true } },
            },
          },
        },
      }),
      typeof this.prisma.projectMember?.findMany === 'function'
        ? this.prisma.projectMember.findMany({
            where: { workspaceId, userId, projectId: { in: projectIds } },
            select: { projectId: true, role: true, customPermissions: true },
          })
        : Promise.resolve([]),
      this.authz.can(userId, PermissionKey.PROJECT_UPDATE, { workspaceId }),
      this.authz.can(userId, PermissionKey.TASK_CREATE, { workspaceId }),
    ]);

    const isWorkspaceOwner = workspace?.ownerId === userId;
    const ceilings = await this.resolveWorkspaceProjectActionCeilings(userId, workspaceId, isWorkspaceOwner, {
      trustedViewGranted: typeof this.authz?.resolveEffectivePermissionMatrix !== 'function',
    });
    const workspaceMember = workspace?.members?.[0];
    const memberByProject = new Map(userMemberships.map((m) => [m.projectId, m]));
    const scopedProjectSet = new Set(this.scopedProjects(workspaceMember));
    const restrictedMember = this.isRestrictedMember(workspaceMember);
    const opensRestricted =
      !isWorkspaceOwner &&
      !restrictedMember &&
      projects.some((p) => this.normalizeVisibility(p.visibility) === 'RESTRICTED') &&
      (await this.canAdministerRestrictedProjects(userId, workspaceId, workspaceMember?.role?.key));
    const assignedOnly = workspaceMember ? this.seesAssignedOnly(workspace as any, workspaceMember) : false;
    const connectedSet =
      assignedOnly && projects.length > 0 && typeof this.prisma.project?.findMany === 'function'
        ? new Set(
            (
              await this.prisma.project
                .findMany({
                  where: { id: { in: projectIds }, OR: this.connectedProjectWhere(userId) },
                  select: { id: true },
                })
                .catch(() => [])
            ).map((p: any) => p.id),
          )
        : new Set<string>();

    for (const project of projects) {
      const isProjectOwner = project.ownerId === userId;
      const explicitMembership = memberByProject.get(project.id);
      const visibility = this.normalizeVisibility(project.visibility);

      let projectRole: ProjectRoleType | null = null;
      if (isProjectOwner || isWorkspaceOwner) {
        projectRole = 'OWNER';
      } else if (isClientMemberType(workspaceMember?.memberType)) {
        projectRole = null;
      } else if (explicitMembership) {
        projectRole = (explicitMembership.role as ProjectRoleType) || 'MEMBER';
      } else if (restrictedMember) {
        projectRole = scopedProjectSet.has(project.id) ? 'VIEWER' : null;
      } else if (visibility === 'PUBLIC' && assignedOnly) {
        if (connectedSet.has(project.id)) {
          projectRole = 'VIEWER';
        }
      } else if (visibility === 'PUBLIC') {
        if (canWsUpdate || (workspaceMember?.role?.key === 'ADMIN' && canWsCreateTasks)) {
          projectRole = 'MANAGER';
        } else if (canWsCreateTasks) {
          projectRole = 'VIEWER';
        } else {
          projectRole = 'VIEWER';
        }
      } else if (visibility === 'RESTRICTED') {
        const hasRoleAccess =
          workspaceMember?.roleId &&
          project.accessRoles?.some((ar) => ar.roleId === workspaceMember.roleId);
        if (hasRoleAccess) {
          projectRole = 'MEMBER';
        } else if (opensRestricted) {
          projectRole = 'MANAGER';
        }
      }

      if (!projectRole) {
        result.set(project.id, { projectRole: null, permissions: this.emptyProjectPermissions() });
        continue;
      }

      const matrix = this.applyCustomOverridesAndCeilings(
        PROJECT_PERMISSION_MATRIX[projectRole],
        explicitMembership?.customPermissions,
        ceilings,
        isWorkspaceOwner,
        isProjectOwner,
      );

      result.set(project.id, { projectRole, permissions: matrix });
    }

    return result;
  }
}
