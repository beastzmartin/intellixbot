import { RESTRICTED_MEMBER_TYPES as RESTRICTED_TYPES } from '../../people/member-types';
import { forwardRef, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { assertTaskReadable } from '../../tasks/services/task-read-policy.helper';
import { canViewIdea, loadIdeaViewer } from '../../ideas/idea-visibility';
import { NotificationRecipientType } from '../constants/notification.types';
import { normalizeNotificationEventKey } from '../constants/notification-event-registry';
import {
  AUDIENCE_LIMITS,
  AudienceSpec,
  exclusionReason,
  expandDepartmentSubtree,
  isClientFacingEvent,
  managersAbove,
  reportsBelow,
} from '../constants/notification-audience';

export interface ResolvedRecipient {
  userId: string;
  email: string | null;
  phoneNumber: string | null;
  displayName: string;
  timezone: string;
  locale: string;
  accountType: string;
  sourceTypes: NotificationRecipientType[];
  isPrivateResource?: boolean;
}

export interface RecipientResolutionParams {
  workspaceId?: string | null;
  actorId?: string | null;
  recipientTypes: NotificationRecipientType[];
  specificUserIds?: string[];
  specificRoleKeys?: string[];
  explicitUserIds?: string[];
  mentionedUserIds?: string[];
  targetUserId?: string | null;
  resourceType: string;
  resourceId: string;
  departmentId?: string | null;
  projectId?: string | null;
  eventKey?: string;
  suppressSelf?: boolean;
  allowExternalBypass?: boolean;
  /** Engine V2: selector parameters (teams, departments, permissions, clients) and exclusions. */
  audience?: AudienceSpec | null;
  /**
   * Person whose reporting line / teams anchor hierarchy audiences, without
   * making them a recipient (used by previews). Defaults to targetUserId,
   * then task assignees, then the actor.
   */
  subjectUserId?: string | null;
}

export interface ExcludedRecipient {
  userId: string;
  displayName: string;
  sourceTypes: NotificationRecipientType[];
  reason: string;
}

export interface RecipientResolutionResult {
  recipients: ResolvedRecipient[];
  excluded: ExcludedRecipient[];
  /** True when the audience hit AUDIENCE_LIMITS.maxResolvedRecipients and was cut. */
  truncated: boolean;
}

const RESTRICTED_MEMBER_TYPES = new Set<string>(RESTRICTED_TYPES);

const PERSONAL_ACCOUNT_EVENT_KEYS = new Set([
  'account.security_alert',
  'account.new_login',
  'workspace.membership.changed',
  'workspace.invitation',
  'system.critical_announcement',
]);

/**
 * Parses `scopedProjectIds` / `scopedTaskIds`:
 * - Explicitly empty `"[]"` (or malformed JSON) -> `[]` (ZERO access, never treated as unrestricted).
 * - Unset (`null`/`undefined`) -> `[]` for GUEST/PROJECT_COLLABORATOR, or `null` for unconstrained internal members.
 */
export function parseScopedAllowlist(
  raw: string | null | undefined,
  treatUnsetAsEmpty = false,
): string[] | null {
  if (raw === null || raw === undefined) {
    return treatUnsetAsEmpty ? [] : null;
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return treatUnsetAsEmpty ? [] : null;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((v) => String(v)).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Modules an event belongs to for the HR module gate. `leave.*` is shared by legacy attendance leave and
 * HRMS leave, so either module being available is enough. Returns null for events outside HR.
 */
export function hrModulesForEvent(eventKey: string | null | undefined): string[] | null {
  const key = String(eventKey || '');
  if (key.startsWith('hrms.')) return ['hrms'];
  if (key.startsWith('attendance.')) return ['attendance'];
  if (key.startsWith('leave.')) return ['hrms', 'attendance'];
  return null;
}

const HR_BLOCKED_MEMBER_TYPES = new Set(['GUEST', 'PROJECT_COLLABORATOR', 'EXTERNAL_CLIENT', 'CLIENT']);

@Injectable()
export class NotificationRecipientService {
  private readonly logger = new Logger(NotificationRecipientService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly authz?: AuthorizationService,
    @Optional() @Inject(forwardRef(() => ProjectAccessService)) private readonly projectAccess?: ProjectAccessService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  private getProjectAccess(): ProjectAccessService | undefined {
    if (this.projectAccess) return this.projectAccess;
    try {
      return this.moduleRef?.get(ProjectAccessService, { strict: false });
    } catch {
      return undefined;
    }
  }

  /**
   * Resolves active workspace administrators from owner + ADMIN/OWNER roles + custom roles
   * carrying workspace administration permissions (`settings.update` / `workspace.members.manage_roles`).
   */
  async resolveWorkspaceAdminUserIds(workspaceId: string, ownerId?: string | null): Promise<string[]> {
    const ids = new Set<string>();
    if (ownerId) ids.add(ownerId);
    const now = new Date();
    let rows: Array<{ userId: string }> = [];
    try {
      rows = await this.prisma.workspaceMembership.findMany({
        where: {
          workspaceId,
          status: 'ACTIVE',
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          AND: [
            {
              OR: [
                { memberType: { in: ['OWNER', 'ADMIN'] } },
                { role: { key: { in: ['OWNER', 'ADMIN'] } } },
                {
                  role: {
                    permissions: {
                      some: {
                        granted: true,
                        permission: {
                          key: {
                            in: [
                              PermissionKey.SETTINGS_UPDATE,
                              PermissionKey.WORKSPACE_MEMBERS_MANAGE_ROLES,
                            ],
                          },
                        },
                      },
                    },
                  },
                },
              ],
            },
          ],
        },
        select: { userId: true },
      });
    } catch {
      rows = await this.prisma.workspaceMembership
        .findMany({
          where: {
            workspaceId,
            status: 'ACTIVE',
            memberType: { in: ['OWNER', 'ADMIN'] },
          },
          select: { userId: true },
        })
        .catch(() => []);
    }
    for (const r of rows || []) if (r?.userId) ids.add(r.userId);
    return Array.from(ids);
  }

  /**
   * Canonical check determining whether `userId` may currently access a notification's workspace & target resource.
   * Used consistently during candidate filtering, deferred/retried delivery execution, digest assembly,
   * inbox previews/counts, and opening deep links.
   */
  async canUserAccessNotificationTarget(params: {
    userId: string | null | undefined;
    workspaceId?: string | null;
    resourceType?: string | null;
    resourceId?: string | null;
    projectId?: string | null;
    eventKey?: string | null;
    allowExternalBypass?: boolean;
    forInboxRead?: boolean;
    preloaded?: {
      user?: any;
      workspace?: any;
      membership?: any;
      taskRow?: any;
      projectRow?: any;
      ideaRow?: any;
      approvalRow?: any;
      deptRow?: any;
    };
  }): Promise<{ allowed: boolean; isPrivateResource: boolean; reason?: string }> {
    const userId = params.userId;
    if (!userId) return { allowed: false, isPrivateResource: false, reason: 'MISSING_USER' };

    const canonicalEventKey = params.eventKey ? normalizeNotificationEventKey(params.eventKey) : '';
    const isPersonalNotice = canonicalEventKey ? PERSONAL_ACCOUNT_EVENT_KEYS.has(canonicalEventKey) : false;

    const now = new Date();
    const user =
      params.preloaded?.user !== undefined
        ? params.preloaded.user
        : await this.prisma.user
            .findUnique({
              where: { id: userId },
              select: { id: true, status: true, deletedAt: true },
            })
            .catch(() => null);

    if (!user || user.deletedAt || user.status !== 'ACTIVE') {
      return { allowed: false, isPrivateResource: false, reason: 'USER_INACTIVE' };
    }

    // Personal global security/system announcements without workspace scope
    if (!params.workspaceId) {
      return { allowed: true, isPrivateResource: false };
    }

    const ws =
      params.preloaded?.workspace !== undefined
        ? params.preloaded.workspace
        : await this.prisma.workspace
            .findUnique({
              where: { id: params.workspaceId },
              select: {
                id: true,
                ownerId: true,
                status: true,
                deletedAt: true,
                organizationId: true,
                organization: { select: { id: true, status: true, deletedAt: true } },
              },
            })
            .catch(() => null);

    if (
      ws &&
      (ws.deletedAt ||
        (ws.status && ws.status !== 'ACTIVE') ||
        (ws.organization && (ws.organization.deletedAt || ws.organization.status !== 'ACTIVE')))
    ) {
      return { allowed: false, isPrivateResource: false, reason: 'WORKSPACE_OR_ORG_INACTIVE' };
    }

    // Platform/external bypass applies only on initial delivery when explicitly requested (never on inbox reads for revoked workspaces)
    if (params.allowExternalBypass && !params.forInboxRead) {
      return { allowed: true, isPrivateResource: false };
    }

    // Mandatory personal revocation notices: for delivery they must still reach the target when workspace exists;
    // for inbox reads after workspace/org suspension or removal, suspended workspace notices stay hidden unless explicit self-notice
    if (isPersonalNotice && !params.forInboxRead) {
      return { allowed: true, isPrivateResource: false };
    }

    const mem =
      params.preloaded?.membership !== undefined
        ? params.preloaded.membership
        : await this.prisma.workspaceMembership
            .findFirst({
              where: {
                workspaceId: params.workspaceId,
                userId,
                status: 'ACTIVE',
              },
              select: {
                userId: true,
                memberType: true,
                roleId: true,
                scopedProjectIds: true,
                scopedTaskIds: true,
                expiresAt: true,
                role: { select: { key: true } },
              },
            })
            .catch(() => null);

    if (!mem) {
      // Allow platform mandatory security alert only on personal inbox read if user has no workspace membership? No — workspace badge requires active membership.
      return { allowed: false, isPrivateResource: false, reason: 'NO_ACTIVE_MEMBERSHIP' };
    }
    if (mem.expiresAt && mem.expiresAt <= now) {
      return { allowed: false, isPrivateResource: false, reason: 'MEMBERSHIP_EXPIRED' };
    }

    // Verify organization-level sign-in policy / org membership suspension when RBAC service is available
    if (this.authz?.assertSignInPolicy) {
      try {
        await this.authz.assertSignInPolicy(userId, params.workspaceId);
      } catch {
        return { allowed: false, isPrivateResource: false, reason: 'SIGNIN_POLICY_BLOCKED' };
      }
    }

    const resType = String(params.resourceType || 'SYSTEM').toUpperCase();
    const resourceId = params.resourceId || '';

    // Fast path for personal security notice when active membership is intact
    if (isPersonalNotice) {
      return { allowed: true, isPrivateResource: false };
    }

    // HR / HRMS / attendance notices follow the same module gate as the HRMS screens: the module must be
    // on for this (non-personal) workspace, and guests or members whose module access was revoked never
    // receive or read them.
    const hrModules = hrModulesForEvent(canonicalEventKey);
    if (hrModules) {
      const gate = await this.checkHrModuleAccess(userId, params.workspaceId, hrModules, ws, mem);
      if (!gate.allowed) return { allowed: false, isPrivateResource: false, reason: gate.reason };
    }

    let taskRow = params.preloaded?.taskRow ?? null;
    let projectRow = params.preloaded?.projectRow ?? null;
    let ideaRow = params.preloaded?.ideaRow ?? null;
    let approvalRow = params.preloaded?.approvalRow ?? null;
    let deptRow = params.preloaded?.deptRow ?? null;

    if (resType === 'TASK' && resourceId && !taskRow) {
      taskRow = await this.prisma.task
        .findUnique({
          where: { id: resourceId },
          include: {
            assignments: { select: { userId: true } },
            watchers: { select: { userId: true } },
            departments: { select: { departmentId: true } },
            parentTask: {
              select: {
                id: true,
                projectId: true,
                createdBy: true,
                ownerId: true,
                departmentId: true,
                assignments: { select: { userId: true } },
                watchers: { select: { userId: true } },
                departments: { select: { departmentId: true } },
              },
            },
          },
        })
        .catch(() => null);
    } else if (resType === 'APPROVAL' && resourceId && !approvalRow) {
      approvalRow = await this.prisma.approvalRequest
        .findUnique({
          where: { id: resourceId },
          select: {
            id: true,
            workspaceId: true,
            taskId: true,
            projectId: true,
            departmentId: true,
            requestedById: true,
            performerIds: true,
            delegatedToUserId: true,
            stages: {
              select: {
                approvers: { select: { userId: true, originalUserId: true } },
              },
            },
            decisions: { select: { approverId: true } },
          },
        })
        .catch(() => null);
      if (approvalRow?.taskId && !taskRow) {
        taskRow = await this.prisma.task
          .findUnique({
            where: { id: approvalRow.taskId },
            include: {
              assignments: { select: { userId: true } },
              watchers: { select: { userId: true } },
              departments: { select: { departmentId: true } },
              parentTask: { select: { id: true, projectId: true } },
            },
          })
          .catch(() => null);
      }
    } else if ((resType === 'IDEA' || resType === 'WORKSPACE_IDEA') && resourceId && !ideaRow) {
      ideaRow = await this.prisma.workspaceIdea
        .findUnique({
          where: { id: resourceId },
          include: {
            followers: { select: { userId: true } },
            sharedDepartments: { select: { departmentId: true } },
          },
        })
        .catch(() => null);
    } else if (resType === 'DEPARTMENT' && resourceId && !deptRow) {
      deptRow = await this.prisma.department
        .findUnique({
          where: { id: resourceId },
          select: { id: true, workspaceId: true, deletedAt: true },
        })
        .catch(() => null);
    }

    const effectiveProjId =
      params.projectId ||
      taskRow?.projectId ||
      taskRow?.parentTask?.projectId ||
      approvalRow?.projectId ||
      ideaRow?.projectId ||
      (resType === 'PROJECT' ? resourceId : null) ||
      null;

    if (effectiveProjId && !projectRow) {
      projectRow = await this.prisma.project
        .findUnique({
          where: { id: effectiveProjId },
          include: {
            members: { select: { userId: true, role: true } },
            accessRoles: { select: { roleId: true } },
          },
        })
        .catch(() => null);
    }

    const isPrivateProject =
      Boolean(projectRow) && (projectRow.visibility === 'PRIVATE' || projectRow.visibility === 'RESTRICTED');
    const isPrivateIdea = Boolean(ideaRow) && ideaRow.visibility === 'PRIVATE';
    const isPrivateResource = isPrivateProject || isPrivateIdea;

    // 1. Explicit restricted-member allowlist checks (`scopedProjectIds` / `scopedTaskIds`).
    // Explicit empty `"[]"` strictly yields ZERO access!
    const isRestrictedMember = RESTRICTED_MEMBER_TYPES.has(mem.memberType || '');
    const hasExplicitScopedProjects = mem.scopedProjectIds !== null && mem.scopedProjectIds !== undefined;
    const hasExplicitScopedTasks = mem.scopedTaskIds !== null && mem.scopedTaskIds !== undefined;
    const scopedProjects = parseScopedAllowlist(mem.scopedProjectIds, isRestrictedMember);
    const scopedTasks = parseScopedAllowlist(mem.scopedTaskIds, false);

    if (hasExplicitScopedProjects && scopedProjects !== null) {
      if (effectiveProjId) {
        if (!scopedProjects.includes(effectiveProjId)) {
          return { allowed: false, isPrivateResource, reason: 'OUTSIDE_SCOPED_PROJECTS' };
        }
      } else if (resType === 'TASK' && resourceId) {
        const allowedExplicitTask = hasExplicitScopedTasks && scopedTasks !== null && scopedTasks.includes(resourceId);
        if (!allowedExplicitTask) {
          return { allowed: false, isPrivateResource, reason: 'EMPTY_OR_EXCLUDED_SCOPED_PROJECTS' };
        }
      }
    }

    if (hasExplicitScopedTasks && scopedTasks !== null && resType === 'TASK' && resourceId) {
      if (!scopedTasks.includes(resourceId)) {
        return { allowed: false, isPrivateResource, reason: 'OUTSIDE_SCOPED_TASKS' };
      }
    }

    // 2. Canonical IDEA visibility (PRIVATE is strictly author-only — excludes followers, reviewers, admins)
    if (resType === 'IDEA' || resType === 'WORKSPACE_IDEA') {
      if (!ideaRow || ideaRow.deletedAt) {
        return { allowed: false, isPrivateResource, reason: 'IDEA_NOT_FOUND' };
      }
      if (ideaRow.visibility === 'PRIVATE') {
        if (ideaRow.authorId !== userId) {
          return { allowed: false, isPrivateResource: true, reason: 'PRIVATE_IDEA_AUTHOR_ONLY' };
        }
        if (this.authz?.can && !(await this.authz.can(userId, PermissionKey.IDEA_READ, { workspaceId: ideaRow.workspaceId }))) {
          return { allowed: false, isPrivateResource: true, reason: 'IDEA_READ_DENIED' };
        }
        return { allowed: true, isPrivateResource: true };
      }
      if (this.authz?.can && !(await this.authz.can(userId, PermissionKey.IDEA_READ, { workspaceId: ideaRow.workspaceId }))) {
        return { allowed: false, isPrivateResource, reason: 'IDEA_READ_DENIED' };
      }
      const viewer = await loadIdeaViewer(this.prisma, userId, ideaRow.workspaceId);
      const visible = canViewIdea(viewer, ideaRow);
      return { allowed: visible, isPrivateResource, reason: visible ? undefined : 'IDEA_VISIBILITY_DENIED' };
    }

    const pa = this.getProjectAccess();

    // 3. Canonical PROJECT visibility (uses ProjectAccessService when available; fail-closed fallback for PRIVATE)
    if (effectiveProjId) {
      if (!projectRow || projectRow.deletedAt) {
        return { allowed: false, isPrivateResource, reason: 'PROJECT_NOT_FOUND' };
      }
      if (pa) {
        try {
          const evalRes = await pa.evaluateProjectAccess(userId, effectiveProjId);
          if (!evalRes?.canView) {
            return { allowed: false, isPrivateResource, reason: 'PROJECT_ACCESS_DENIED' };
          }
        } catch {
          return { allowed: false, isPrivateResource, reason: 'PROJECT_ACCESS_DENIED' };
        }
      } else {
        // Fallback when ProjectAccessService is absent in lightweight unit tests
        if (projectRow.visibility === 'PRIVATE') {
          const isExplicitProjMember =
            projectRow.ownerId === userId ||
            projectRow.createdBy === userId ||
            (projectRow.members || []).some((m: any) => m.userId === userId);
          if (!isExplicitProjMember) {
            return { allowed: false, isPrivateResource: true, reason: 'PRIVATE_PROJECT_NON_MEMBER' };
          }
        } else if (projectRow.visibility === 'RESTRICTED') {
          const isAdminOrOwner =
            ws?.ownerId === userId ||
            mem.memberType === 'OWNER' ||
            mem.memberType === 'ADMIN' ||
            mem.role?.key === 'OWNER' ||
            mem.role?.key === 'ADMIN';
          const isMember =
            projectRow.ownerId === userId ||
            (projectRow.members || []).some((m: any) => m.userId === userId);
          const hasRoleAccess =
            mem.roleId && (projectRow.accessRoles || []).some((ar: any) => ar.roleId === mem.roleId);
          if (!isAdminOrOwner && !isMember && !hasRoleAccess) {
            return { allowed: false, isPrivateResource: true, reason: 'RESTRICTED_PROJECT_DENIED' };
          }
        }
        if (isRestrictedMember) {
          const explicitMember = (projectRow.members || []).some((m: any) => m.userId === userId);
          if (!explicitMember && !(scopedProjects || []).includes(effectiveProjId)) {
            return { allowed: false, isPrivateResource, reason: 'RESTRICTED_MEMBER_PROJECT_DENIED' };
          }
        }
      }
    }

    // 4. Canonical TASK readability
    if (resType === 'TASK' && resourceId) {
      if (!taskRow || taskRow.deletedAt) {
        return { allowed: false, isPrivateResource, reason: 'TASK_NOT_FOUND' };
      }
      if (this.authz) {
        try {
          await assertTaskReadable(
            { prisma: this.prisma, authz: this.authz, projectAccess: pa },
            userId,
            taskRow,
            { allowDeleted: false },
          );
        } catch {
          return { allowed: false, isPrivateResource, reason: 'TASK_READ_DENIED' };
        }
      }
      return { allowed: true, isPrivateResource };
    }

    // 5. Canonical APPROVAL readability (mirrors ApprovalQueryService.visible + project isolation)
    if (resType === 'APPROVAL' && resourceId) {
      if (!approvalRow) {
        return { allowed: false, isPrivateResource, reason: 'APPROVAL_NOT_FOUND' };
      }
      if (taskRow?.deletedAt) {
        return { allowed: false, isPrivateResource, reason: 'TASK_DELETED' };
      }
      const approvalWsId = approvalRow.workspaceId || params.workspaceId;
      if (this.authz?.can) {
        const canReadApproval = await this.authz.can(userId, PermissionKey.APPROVAL_READ, {
          workspaceId: approvalWsId,
        });
        if (!canReadApproval) {
          return { allowed: false, isPrivateResource, reason: 'APPROVAL_READ_DENIED' };
        }
      }
      const isApprovalConcern =
        approvalRow.requestedById === userId ||
        approvalRow.delegatedToUserId === userId ||
        (approvalRow.performerIds || []).includes(userId) ||
        (approvalRow.stages || []).some((s: any) =>
          (s.approvers || []).some((a: any) => a.userId === userId || a.originalUserId === userId),
        ) ||
        (approvalRow.decisions || []).some((d: any) => d.approverId === userId);

      if (!isApprovalConcern && this.authz) {
        const canViewAll =
          (await this.authz.can?.(userId, PermissionKey.APPROVAL_VIEW_ALL, { workspaceId: approvalWsId })) ||
          (await this.authz.can?.(userId, PermissionKey.APPROVAL_MANAGE, { workspaceId: approvalWsId }));
        if (!canViewAll) {
          if (!taskRow) {
            return { allowed: false, isPrivateResource, reason: 'APPROVAL_SCOPE_DENIED' };
          }
          try {
            await assertTaskReadable(
              { prisma: this.prisma, authz: this.authz, projectAccess: pa },
              userId,
              taskRow,
              { allowDeleted: false },
            );
          } catch {
            return { allowed: false, isPrivateResource, reason: 'APPROVAL_TASK_READ_DENIED' };
          }
        }
      }
      return { allowed: true, isPrivateResource };
    }

    // 6. DEPARTMENT visibility
    if (resType === 'DEPARTMENT' && resourceId) {
      if (!deptRow || deptRow.deletedAt) {
        return { allowed: false, isPrivateResource, reason: 'DEPARTMENT_NOT_FOUND' };
      }
      if (isRestrictedMember) {
        return { allowed: false, isPrivateResource, reason: 'GUEST_DEPARTMENT_DENIED' };
      }
      if (this.authz?.can) {
        const canDept = await this.authz.can(userId, PermissionKey.DEPARTMENT_VIEW, {
          workspaceId: params.workspaceId,
        });
        if (!canDept) {
          return { allowed: false, isPrivateResource, reason: 'DEPARTMENT_VIEW_DENIED' };
        }
      }
    }

    return { allowed: true, isPrivateResource };
  }

  /**
   * HR module gate shared by delivery and inbox reads. `anyOf` lists acceptable modules; the user passes
   * when at least one is enabled for the workspace and not revoked for them.
   */
  private async checkHrModuleAccess(
    userId: string,
    workspaceId: string,
    anyOf: string[],
    ws: any,
    mem: any,
  ): Promise<{ allowed: boolean; reason?: string }> {
    const wsRow =
      ws && ws.type !== undefined && ws.enabledModules !== undefined
        ? ws
        : await this.prisma.workspace
            .findUnique({
              where: { id: workspaceId },
              select: { ownerId: true, type: true, enabledModules: true, workspaceSettings: { select: { enabledModules: true } } },
            })
            .catch(() => null);
    if (!wsRow) return { allowed: false, reason: 'WORKSPACE_NOT_FOUND' };
    if (String(wsRow.type || '').toUpperCase() === 'PERSONAL') return { allowed: false, reason: 'HR_PERSONAL_WORKSPACE' };

    const parseList = (raw: unknown): Set<string> | null => {
      if (!raw || typeof raw !== 'string') return null;
      try {
        const v = JSON.parse(raw);
        return Array.isArray(v) ? new Set(v.map((x) => String(x).toLowerCase())) : null;
      } catch {
        return null;
      }
    };
    const enabled = parseList(wsRow.enabledModules ?? wsRow.workspaceSettings?.enabledModules);
    const onForWorkspace = anyOf.filter((m) => !enabled || enabled.has(m));
    if (!onForWorkspace.length) return { allowed: false, reason: 'HR_MODULE_DISABLED' };

    if (wsRow.ownerId === userId) return { allowed: true };

    const memRow =
      mem && mem.moduleAccess !== undefined
        ? mem
        : await this.prisma.workspaceMembership
            .findFirst({
              where: { workspaceId, userId, status: 'ACTIVE' },
              select: { memberType: true, moduleAccess: true, role: { select: { key: true } } },
            })
            .catch(() => null);
    if (!memRow) return { allowed: false, reason: 'NO_ACTIVE_MEMBERSHIP' };
    if (HR_BLOCKED_MEMBER_TYPES.has(String(memRow.memberType || '').toUpperCase()) || String(memRow.role?.key || '').toUpperCase() === 'GUEST') {
      return { allowed: false, reason: 'HR_GUEST_DENIED' };
    }
    let access: Record<string, unknown> = {};
    try {
      access = memRow.moduleAccess ? JSON.parse(String(memRow.moduleAccess)) || {} : {};
    } catch {
      access = {};
    }
    if (onForWorkspace.every((m) => access[m] === false)) return { allowed: false, reason: 'HR_MODULE_REVOKED' };

    // DEC-337: HRMS-only notices go to people who can open HRMS (hrms.view). Plain members never see HRMS,
    // so they do not receive notices that link into it. leave.* / attendance.* keep the module gate only.
    if (anyOf.length === 1 && anyOf[0] === 'hrms' && this.authz) {
      const ctx = await this.authz.resolveUserSecurityContext(userId, workspaceId).catch(() => null);
      if (!ctx || (!ctx.isOwner && !(ctx.effectivePermissions || []).includes(PermissionKey.HRMS_VIEW))) {
        return { allowed: false, reason: 'HR_HRMS_NOT_GRANTED' };
      }
    }
    return { allowed: true };
  }

  /**
   * Batch-filters persistent in-app notifications at read/badge time so revoked memberships,
   * removed private-project members, and revoked resource permissions immediately hide items.
   */
  async filterAuthorizedNotifications<T extends Record<string, any>>(
    userId: string,
    notifications: T[],
  ): Promise<T[]> {
    if (!notifications.length) return [];
    const user = await this.prisma.user
      .findUnique({
        where: { id: userId },
        select: { id: true, status: true, deletedAt: true },
      })
      .catch(() => null);
    if (!user || user.deletedAt || user.status !== 'ACTIVE') return [];

    const checkCache = new Map<string, boolean>();
    const wsCache = new Map<string, any>();
    const memCache = new Map<string, any>();

    const out: T[] = [];
    for (const n of notifications) {
      const wsId = n.workspaceId || null;
      const resType = String(n.resourceType || 'SYSTEM').toUpperCase();
      const resId = String(n.resourceId || '');
      const eventKey = String(n.eventKey || n.type || '');
      const cacheKey = `${wsId || 'GLOBAL'}:${resType}:${resId}:${eventKey}`;

      let allowed = checkCache.get(cacheKey);
      if (allowed === undefined) {
        let preWorkspace = wsId ? wsCache.get(wsId) : undefined;
        if (wsId && preWorkspace === undefined) {
          preWorkspace = await this.prisma.workspace
            .findUnique({
              where: { id: wsId },
              select: {
                id: true,
                ownerId: true,
                status: true,
                deletedAt: true,
                organizationId: true,
                organization: { select: { id: true, status: true, deletedAt: true } },
              },
            })
            .catch(() => null);
          wsCache.set(wsId, preWorkspace);
        }

        let preMembership = wsId ? memCache.get(wsId) : undefined;
        if (wsId && preMembership === undefined) {
          preMembership = await this.prisma.workspaceMembership
            .findFirst({
              where: { workspaceId: wsId, userId, status: 'ACTIVE' },
              select: {
                userId: true,
                memberType: true,
                roleId: true,
                scopedProjectIds: true,
                scopedTaskIds: true,
                expiresAt: true,
                role: { select: { key: true } },
              },
            })
            .catch(() => null);
          memCache.set(wsId, preMembership);
        }

        const res = await this.canUserAccessNotificationTarget({
          userId,
          workspaceId: wsId,
          resourceType: resType,
          resourceId: resId,
          eventKey,
          forInboxRead: true,
          preloaded: {
            user,
            workspace: preWorkspace,
            membership: preMembership,
          },
        });
        allowed = res.allowed;
        checkCache.set(cacheKey, allowed);
      }
      if (allowed) out.push(n);
    }
    return out;
  }

  /**
   * Resolves recipient types against real workspace/task/project/approval/department/idea ownership,
   * validates active workspace membership, enforces private resource isolation, and applies deduplication.
   */
  async resolveRecipients(params: RecipientResolutionParams): Promise<ResolvedRecipient[]> {
    return (await this.resolveRecipientsDetailed(params)).recipients;
  }

  /**
   * Same resolution as `resolveRecipients`, but also reports every candidate
   * that was dropped and why (self-suppression, exclusions, inactive account,
   * no access to the related item). Used by audience previews.
   */
  async resolveRecipientsDetailed(params: RecipientResolutionParams): Promise<RecipientResolutionResult> {
    const excluded: ExcludedRecipient[] = [];
    let truncated = false;
    const candidateSources = new Map<string, Set<NotificationRecipientType>>();
    const addCandidate = (uid: string | null | undefined, source: NotificationRecipientType) => {
      if (!uid) return;
      let set = candidateSources.get(uid);
      if (!set) {
        set = new Set();
        candidateSources.set(uid, set);
      }
      set.add(source);
    };

    for (const uid of params.explicitUserIds || []) addCandidate(uid, 'TARGET_USER');
    for (const uid of params.specificUserIds || []) addCandidate(uid, 'SELECTED_EMPLOYEES');
    for (const uid of params.mentionedUserIds || []) addCandidate(uid, 'MENTIONED_USERS');
    if (params.targetUserId) addCandidate(params.targetUserId, 'TARGET_USER');

    const types = new Set<NotificationRecipientType>(params.recipientTypes || []);
    if (types.has('ACTOR') && params.actorId) {
      addCandidate(params.actorId, 'ACTOR');
    }

    let taskRow: any = null;
    let projectRow: any = null;
    let ideaRow: any = null;
    let approvalRow: any = null;
    let deptRow: any = null;
    let effectiveDeptId = params.departmentId || null;
    let effectiveProjId = params.projectId || null;

    if (params.resourceType === 'TASK' && params.resourceId) {
      taskRow = await this.prisma.task
        .findUnique({
          where: { id: params.resourceId },
          include: {
            assignments: { select: { userId: true } },
            watchers: { select: { userId: true } },
            departments: { select: { departmentId: true } },
            parentTask: {
              select: {
                id: true,
                projectId: true,
                createdBy: true,
                ownerId: true,
                departmentId: true,
                assignments: { select: { userId: true } },
                watchers: { select: { userId: true } },
                departments: { select: { departmentId: true } },
              },
            },
          },
        })
        .catch(() => null);
      if (taskRow) {
        effectiveDeptId = effectiveDeptId || taskRow.departmentId || null;
        effectiveProjId = effectiveProjId || taskRow.projectId || taskRow.parentTask?.projectId || null;
        if (types.has('TASK_ASSIGNEE')) {
          if (taskRow.primaryAssigneeId) addCandidate(taskRow.primaryAssigneeId, 'TASK_ASSIGNEE');
          for (const a of taskRow.assignments || []) addCandidate(a.userId, 'TASK_ASSIGNEE');
        }
        if (types.has('TASK_CREATOR')) addCandidate(taskRow.createdBy, 'TASK_CREATOR');
        if (types.has('TASK_OWNER')) addCandidate(taskRow.ownerId, 'TASK_OWNER');
        if (types.has('TASK_WATCHERS')) {
          for (const w of taskRow.watchers || []) addCandidate(w.userId, 'TASK_WATCHERS');
        }
      }
    }

    if (params.resourceType === 'APPROVAL' && params.resourceId) {
      approvalRow = await this.prisma.approvalRequest
        .findUnique({
          where: { id: params.resourceId },
          include: {
            workflow: { select: { stages: true } },
            stages: { select: { approvers: { select: { userId: true, originalUserId: true } } } },
            decisions: { select: { approverId: true } },
          },
        })
        .catch(() => null);
      if (approvalRow) {
        effectiveDeptId = effectiveDeptId || approvalRow.departmentId || null;
        effectiveProjId = effectiveProjId || approvalRow.projectId || null;
        if (approvalRow.taskId && !taskRow) {
          taskRow = await this.prisma.task
            .findUnique({
              where: { id: approvalRow.taskId },
              include: {
                assignments: { select: { userId: true } },
                watchers: { select: { userId: true } },
                departments: { select: { departmentId: true } },
                parentTask: { select: { id: true, projectId: true } },
              },
            })
            .catch(() => null);
          effectiveProjId = effectiveProjId || taskRow?.projectId || taskRow?.parentTask?.projectId || null;
        }
      }
    }

    if (types.has('ASSIGNED_APPROVER') || types.has('TASK_VERIFIER')) {
      const approvalReq =
        approvalRow ||
        (params.resourceType === 'TASK'
          ? await this.prisma.approvalRequest
              .findFirst({
                where: { taskId: params.resourceId, status: { in: ['PENDING', 'IN_REVIEW'] } },
                orderBy: { requestedAt: 'desc' },
                include: { workflow: { select: { stages: true } }, decisions: { select: { approverId: true } } },
              })
              .catch(() => null)
          : null);

      if (approvalReq && approvalReq.engineVersion >= 2) {
        effectiveDeptId = effectiveDeptId || approvalReq.departmentId || null;
        effectiveProjId = effectiveProjId || approvalReq.projectId || null;
        const seats = await this.prisma.approvalStageApprover.findMany({
          where: { status: 'PENDING', stage: { requestId: approvalReq.id, status: 'ACTIVE' } },
          select: { userId: true },
        });
        for (const s of seats) addCandidate(s.userId, types.has('TASK_VERIFIER') ? 'TASK_VERIFIER' : 'ASSIGNED_APPROVER');
      } else if (approvalReq) {
        effectiveDeptId = effectiveDeptId || approvalReq.departmentId || null;
        effectiveProjId = effectiveProjId || approvalReq.projectId || null;
        if (approvalReq.delegatedToUserId) {
          addCandidate(approvalReq.delegatedToUserId, 'ASSIGNED_APPROVER');
        }
        if (approvalReq.workflow?.stages) {
          try {
            const stages = JSON.parse(approvalReq.workflow.stages) as any[];
            const current = stages[(approvalReq.currentStage || 1) - 1] || stages[0];
            for (const uid of current?.approverUserIds || []) {
              addCandidate(uid, types.has('TASK_VERIFIER') ? 'TASK_VERIFIER' : 'ASSIGNED_APPROVER');
            }
            if (current?.approverId) {
              addCandidate(current.approverId, types.has('TASK_VERIFIER') ? 'TASK_VERIFIER' : 'ASSIGNED_APPROVER');
            }
          } catch {
            // ignore malformed JSON
          }
        }
        for (const d of approvalReq.decisions || []) {
          addCandidate(d.approverId, 'ASSIGNED_APPROVER');
        }
      }

      if (types.has('TASK_VERIFIER') && taskRow?.completionProofReviewedById) {
        addCandidate(taskRow.completionProofReviewedById, 'TASK_VERIFIER');
      }
    }

    if ((params.resourceType === 'IDEA' || params.resourceType === 'WORKSPACE_IDEA') && params.resourceId) {
      ideaRow = await this.prisma.workspaceIdea
        .findUnique({
          where: { id: params.resourceId },
          include: {
            followers: { select: { userId: true } },
            sharedDepartments: { select: { departmentId: true } },
          },
        })
        .catch(() => null);
      if (ideaRow) {
        effectiveDeptId = effectiveDeptId || ideaRow.departmentId || null;
        effectiveProjId = effectiveProjId || ideaRow.projectId || null;
        if (types.has('TASK_CREATOR')) addCandidate(ideaRow.authorId, 'TASK_CREATOR');
        if (types.has('TASK_ASSIGNEE') && ideaRow.assigneeId) addCandidate(ideaRow.assigneeId, 'TASK_ASSIGNEE');
        if (types.has('ASSIGNED_APPROVER') && ideaRow.reviewerId) addCandidate(ideaRow.reviewerId, 'ASSIGNED_APPROVER');
        if (types.has('TASK_WATCHERS')) {
          for (const f of ideaRow.followers || []) addCandidate(f.userId, 'TASK_WATCHERS');
        }
      }
    }

    if (effectiveProjId || params.resourceType === 'PROJECT') {
      const pid = effectiveProjId || params.resourceId;
      projectRow = await this.prisma.project
        .findUnique({
          where: { id: pid },
          include: {
            members: { select: { userId: true, role: true } },
            accessRoles: { select: { roleId: true } },
          },
        })
        .catch(() => null);
      if (projectRow) {
        if (types.has('PROJECT_OWNER')) addCandidate(projectRow.ownerId, 'PROJECT_OWNER');
        if (types.has('PROJECT_MANAGER')) {
          for (const m of projectRow.members || []) {
            if (m.role === 'MANAGER' || m.role === 'OWNER' || m.role === 'TEAM_LEAD') {
              addCandidate(m.userId, 'PROJECT_MANAGER');
            }
          }
        }
        if (types.has('PROJECT_MEMBERS')) {
          addCandidate(projectRow.ownerId, 'PROJECT_MEMBERS');
          for (const m of projectRow.members || []) addCandidate(m.userId, 'PROJECT_MEMBERS');
        }
      }
    }

    if (effectiveDeptId || params.resourceType === 'DEPARTMENT') {
      const did = effectiveDeptId || params.resourceId;
      deptRow = await this.prisma.department
        .findUnique({
          where: { id: did },
          include: { members: { select: { userId: true, departmentRole: true } } },
        })
        .catch(() => null);
      if (deptRow) {
        if (types.has('DEPARTMENT_MANAGER')) {
          if (deptRow.managerId) addCandidate(deptRow.managerId, 'DEPARTMENT_MANAGER');
          for (const m of deptRow.members || []) {
            if (m.departmentRole === 'HEAD' || m.departmentRole === 'MANAGER') {
              addCandidate(m.userId, 'DEPARTMENT_MANAGER');
            }
          }
        }
        if (types.has('DEPARTMENT_MEMBERS')) {
          for (const m of deptRow.members || []) addCandidate(m.userId, 'DEPARTMENT_MEMBERS');
        }
      }
    }

    if (types.has('REPORTING_MANAGER') && params.workspaceId) {
      const subjectIds = new Set<string>([
        ...(params.targetUserId ? [params.targetUserId] : []),
        ...(taskRow?.primaryAssigneeId ? [taskRow.primaryAssigneeId] : []),
        ...(taskRow?.assignments || []).map((a: any) => a.userId),
      ]);
      if (subjectIds.size > 0) {
        const [employees, memberships] = await Promise.all([
          this.prisma.employee.findMany({
            where: { workspaceId: params.workspaceId, userId: { in: Array.from(subjectIds) } },
            select: { reportingManagerId: true },
          }),
          this.prisma.workspaceMembership.findMany({
            where: { workspaceId: params.workspaceId, userId: { in: Array.from(subjectIds) } },
            select: { reportingManagerId: true },
          }),
        ]);
        for (const e of employees) if (e.reportingManagerId) addCandidate(e.reportingManagerId, 'REPORTING_MANAGER');
        for (const m of memberships) if (m.reportingManagerId) addCandidate(m.reportingManagerId, 'REPORTING_MANAGER');
      }
    }

    const ws = params.workspaceId
      ? await this.prisma.workspace
          .findUnique({
            where: { id: params.workspaceId },
            select: {
              id: true,
              ownerId: true,
              status: true,
              deletedAt: true,
              organizationId: true,
              organization: { select: { id: true, status: true, deletedAt: true } },
            },
          })
          .catch(() => null)
      : null;

    if ((types.has('WORKSPACE_OWNER') || types.has('WORKSPACE_ADMINS') || types.has('SPECIFIC_ROLES')) && params.workspaceId) {
      if (types.has('WORKSPACE_OWNER') && ws?.ownerId) {
        addCandidate(ws.ownerId, 'WORKSPACE_OWNER');
      }
      if (types.has('WORKSPACE_ADMINS')) {
        const adminIds = await this.resolveWorkspaceAdminUserIds(params.workspaceId, ws?.ownerId);
        for (const uid of adminIds) addCandidate(uid, 'WORKSPACE_ADMINS');
      }
      if (types.has('SPECIFIC_ROLES') && params.specificRoleKeys?.length) {
        const roleMembers = await this.prisma.workspaceMembership.findMany({
          where: {
            workspaceId: params.workspaceId,
            status: 'ACTIVE',
            OR: [
              { memberType: { in: params.specificRoleKeys } },
              { role: { key: { in: params.specificRoleKeys } } },
            ],
          },
          select: { userId: true },
        });
        for (const rm of roleMembers) addCandidate(rm.userId, 'SPECIFIC_ROLES');
      }
    }

    // ---- Engine V2 audience selectors -------------------------------------------------
    const audience = params.audience || {};
    const wsId = params.workspaceId || null;
    let managerOfCache: Map<string, string | null> | null = null;
    const loadManagerGraph = async (): Promise<Map<string, string | null>> => {
      if (managerOfCache) return managerOfCache;
      const map = new Map<string, string | null>();
      if (wsId) {
        const [emps, mems] = await Promise.all([
          this.prisma.employee
            .findMany({ where: { workspaceId: wsId, deletedAt: null }, select: { userId: true, reportingManagerId: true } })
            .catch(() => [] as Array<{ userId: string | null; reportingManagerId: string | null }>),
          this.prisma.workspaceMembership
            .findMany({ where: { workspaceId: wsId, status: 'ACTIVE' }, select: { userId: true, reportingManagerId: true } })
            .catch(() => [] as Array<{ userId: string; reportingManagerId: string | null }>),
        ]);
        for (const m of mems) map.set(m.userId, m.reportingManagerId || null);
        // The HR employee record is authoritative when it names a manager.
        // Employee records without a linked account have no place in the reporting graph.
        for (const e of emps) if (e.userId && e.reportingManagerId) map.set(e.userId, e.reportingManagerId);
      }
      managerOfCache = map;
      return map;
    };
    const hierarchySubjects = (): string[] => {
      const ids = new Set<string>();
      if (params.subjectUserId) return [params.subjectUserId];
      if (params.targetUserId) ids.add(params.targetUserId);
      if (taskRow?.primaryAssigneeId) ids.add(taskRow.primaryAssigneeId);
      for (const a of taskRow?.assignments || []) ids.add(a.userId);
      if (ids.size === 0 && params.actorId) ids.add(params.actorId);
      return Array.from(ids);
    };

    if (wsId && types.has('SKIP_LEVEL_MANAGER')) {
      const graph = await loadManagerGraph();
      for (const subject of hierarchySubjects()) {
        const chain = managersAbove(subject, graph, 2);
        if (chain[1]) addCandidate(chain[1], 'SKIP_LEVEL_MANAGER');
      }
    }

    if (wsId && (types.has('DIRECT_REPORTS') || types.has('INDIRECT_REPORTS'))) {
      const graph = await loadManagerGraph();
      for (const subject of hierarchySubjects()) {
        const { direct, indirect } = reportsBelow(subject, graph, types.has('INDIRECT_REPORTS'));
        if (types.has('DIRECT_REPORTS')) for (const r of direct) addCandidate(r, 'DIRECT_REPORTS');
        if (types.has('INDIRECT_REPORTS')) for (const r of indirect) addCandidate(r, 'INDIRECT_REPORTS');
      }
    }

    if (wsId && types.has('ALL_WORKSPACE_MEMBERS')) {
      const rows = await this.prisma.workspaceMembership
        .findMany({
          where: { workspaceId: wsId, status: 'ACTIVE', memberType: { notIn: Array.from(RESTRICTED_MEMBER_TYPES) } },
          select: { userId: true },
          take: AUDIENCE_LIMITS.maxResolvedRecipients + 1,
        })
        .catch(() => [] as Array<{ userId: string }>);
      if (rows.length > AUDIENCE_LIMITS.maxResolvedRecipients) truncated = true;
      for (const r of rows.slice(0, AUDIENCE_LIMITS.maxResolvedRecipients)) addCandidate(r.userId, 'ALL_WORKSPACE_MEMBERS');
    }

    if (wsId && (types.has('SELECTED_TEAMS') || types.has('TEAM_LEADERS')) && ws?.organizationId) {
      // Teams linked to this workspace count, and so do the organization's shared teams
      // (workspaceId = null, not PRIVATE). Teams owned by sibling workspaces never count, and
      // members of a shared team are only reached when they belong to this workspace.
      const teamScope = {
        organizationId: ws.organizationId,
        status: 'ACTIVE',
        OR: [{ workspaceId: wsId }, { workspaceId: null, visibility: { not: 'PRIVATE' } }],
      };
      const wsMemberFilter = {
        user: { workspaceMemberships: { some: { workspaceId: wsId, status: 'ACTIVE' } } },
      };
      let teamIds = audience.teamIds || [];
      if (types.has('TEAM_LEADERS') && teamIds.length === 0) {
        const subjectTeams = await this.prisma.teamMember
          .findMany({
            where: {
              userId: { in: hierarchySubjects() },
              team: teamScope,
            },
            select: { teamId: true },
          })
          .catch(() => [] as Array<{ teamId: string }>);
        teamIds = Array.from(new Set(subjectTeams.map((t) => t.teamId)));
      }
      if (teamIds.length) {
        const members = await this.prisma.teamMember
          .findMany({
            where: {
              teamId: { in: teamIds },
              team: teamScope,
              ...wsMemberFilter,
            },
            select: { userId: true, role: true, teamId: true },
          })
          .catch(() => [] as Array<{ userId: string; role: string; teamId: string }>);
        const selected = new Set(audience.teamIds || []);
        for (const m of members) {
          if (types.has('SELECTED_TEAMS') && selected.has(m.teamId)) addCandidate(m.userId, 'SELECTED_TEAMS');
          if (types.has('TEAM_LEADERS') && m.role === 'LEADER') addCandidate(m.userId, 'TEAM_LEADERS');
        }
      }
    }

    if (wsId && (types.has('SELECTED_DEPARTMENTS') || types.has('DEPARTMENT_HEADS'))) {
      let deptIds = audience.departmentIds || [];
      if (types.has('DEPARTMENT_HEADS') && deptIds.length === 0 && effectiveDeptId) deptIds = [effectiveDeptId];
      if (deptIds.length) {
        const allDepts = await this.prisma.department
          .findMany({
            where: { workspaceId: wsId, deletedAt: null, status: 'ACTIVE' },
            select: { id: true, parentDepartmentId: true, managerId: true },
          })
          .catch(() => [] as Array<{ id: string; parentDepartmentId: string | null; managerId: string | null }>);
        const inWorkspace = new Set(allDepts.map((d) => d.id));
        const roots = deptIds.filter((d) => inWorkspace.has(d));
        const scope = audience.includeSubDepartments ? expandDepartmentSubtree(roots, allDepts) : roots;
        if (scope.length) {
          const members = await this.prisma.departmentMember
            .findMany({ where: { departmentId: { in: scope } }, select: { userId: true, departmentRole: true } })
            .catch(() => [] as Array<{ userId: string; departmentRole: string }>);
          const selectedScope = new Set(
            audience.departmentIds?.length
              ? audience.includeSubDepartments
                ? expandDepartmentSubtree(audience.departmentIds.filter((d) => inWorkspace.has(d)), allDepts)
                : audience.departmentIds
              : [],
          );
          if (types.has('SELECTED_DEPARTMENTS') && selectedScope.size) {
            const selMembers = await this.prisma.departmentMember
              .findMany({ where: { departmentId: { in: Array.from(selectedScope) } }, select: { userId: true } })
              .catch(() => [] as Array<{ userId: string }>);
            for (const m of selMembers) addCandidate(m.userId, 'SELECTED_DEPARTMENTS');
          }
          if (types.has('DEPARTMENT_HEADS')) {
            for (const d of allDepts) if (scope.includes(d.id) && d.managerId) addCandidate(d.managerId, 'DEPARTMENT_HEADS');
            for (const m of members) {
              if (m.departmentRole === 'HEAD' || m.departmentRole === 'MANAGER') addCandidate(m.userId, 'DEPARTMENT_HEADS');
            }
          }
        }
      }
    }

    if (wsId && types.has('PERMISSION_GROUP') && audience.permissionKeys?.length && this.authz) {
      const members = await this.prisma.workspaceMembership
        .findMany({
          where: { workspaceId: wsId, status: 'ACTIVE' },
          select: { userId: true },
          take: AUDIENCE_LIMITS.maxPermissionScanMembers,
        })
        .catch(() => [] as Array<{ userId: string }>);
      for (const m of members) {
        for (const key of audience.permissionKeys) {
          const ok = await this.authz.can(m.userId, key, { workspaceId: wsId }).catch(() => false);
          if (ok) {
            addCandidate(m.userId, 'PERMISSION_GROUP');
            break;
          }
        }
      }
    }

    if (wsId && types.has('CLIENT_CONTACTS')) {
      // Clients only ever receive explicitly client-facing events, and only for
      // projects their client is linked to with an active, user-linked access row.
      if (isClientFacingEvent(params.eventKey ? normalizeNotificationEventKey(params.eventKey) : null) && effectiveProjId) {
        const links = await this.prisma.projectClient
          .findMany({
            where: {
              workspaceId: wsId,
              projectId: effectiveProjId,
              status: 'ACTIVE',
              userId: { not: null },
              ...(audience.clientIds?.length ? { clientId: { in: audience.clientIds } } : {}),
            },
            select: { userId: true },
          })
          .catch(() => [] as Array<{ userId: string | null }>);
        for (const l of links) addCandidate(l.userId, 'CLIENT_CONTACTS');
      }
    }

    if (candidateSources.size > AUDIENCE_LIMITS.maxResolvedRecipients) {
      truncated = true;
      for (const k of Array.from(candidateSources.keys()).slice(AUDIENCE_LIMITS.maxResolvedRecipients)) {
        candidateSources.delete(k);
      }
    }

    if (candidateSources.size === 0) return { recipients: [], excluded, truncated };

    // Apply self-suppression
    if (params.suppressSelf !== false && params.actorId) {
      const actorSources = candidateSources.get(params.actorId);
      if (actorSources && !actorSources.has('ACTOR')) {
        excluded.push({
          userId: params.actorId,
          displayName: '',
          sourceTypes: Array.from(actorSources),
          reason: 'SELF_SUPPRESSED',
        });
        candidateSources.delete(params.actorId);
      }
    }
    if (candidateSources.size === 0) return { recipients: [], excluded, truncated };

    const ids = Array.from(candidateSources.keys());
    const [users, memberships] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: ids }, deletedAt: null, status: 'ACTIVE' },
        select: {
          id: true,
          email: true,
          phoneNumber: true,
          displayName: true,
          timezone: true,
          locale: true,
          accountType: true,
          status: true,
          deletedAt: true,
        },
      }),
      params.workspaceId
        ? this.prisma.workspaceMembership.findMany({
            where: { workspaceId: params.workspaceId, userId: { in: ids }, status: 'ACTIVE' },
            select: {
              userId: true,
              memberType: true,
              roleId: true,
              scopedProjectIds: true,
              scopedTaskIds: true,
              expiresAt: true,
              role: { select: { key: true } },
            },
          })
        : Promise.resolve([]),
    ]);

    const memMap = new Map(memberships.map((m) => [m.userId, m]));
    const results: ResolvedRecipient[] = [];

    const foundIds = new Set(users.map((u) => u.id));
    for (const id of ids) {
      if (!foundIds.has(id)) {
        excluded.push({ userId: id, displayName: '', sourceTypes: Array.from(candidateSources.get(id) || []), reason: 'USER_INACTIVE' });
      }
    }

    // Exclusion facts are only loaded when an exclusion needs them.
    const exclude = audience.exclude;
    const deptIdsByUser = new Map<string, string[]>();
    const teamIdsByUser = new Map<string, string[]>();
    if (exclude?.departmentIds?.length && wsId) {
      const rows = await this.prisma.departmentMember
        .findMany({ where: { userId: { in: ids }, department: { workspaceId: wsId } }, select: { userId: true, departmentId: true } })
        .catch(() => [] as Array<{ userId: string; departmentId: string }>);
      for (const r of rows) deptIdsByUser.set(r.userId, [...(deptIdsByUser.get(r.userId) || []), r.departmentId]);
    }
    if (exclude?.teamIds?.length && ws?.organizationId) {
      const rows = await this.prisma.teamMember
        .findMany({ where: { userId: { in: ids }, team: { organizationId: ws.organizationId } }, select: { userId: true, teamId: true } })
        .catch(() => [] as Array<{ userId: string; teamId: string }>);
      for (const r of rows) teamIdsByUser.set(r.userId, [...(teamIdsByUser.get(r.userId) || []), r.teamId]);
    }

    for (const u of users) {
      const mem = memMap.get(u.id) || null;
      const sources = Array.from(candidateSources.get(u.id) || []);
      const displayName = u.displayName || u.email || u.phoneNumber || 'User';
      const exReason = exclusionReason(
        {
          userId: u.id,
          sourceTypes: sources,
          roleKey: (mem as any)?.role?.key || null,
          memberType: (mem as any)?.memberType || null,
          departmentIds: deptIdsByUser.get(u.id) || [],
          teamIds: teamIdsByUser.get(u.id) || [],
          isExternal:
            RESTRICTED_MEMBER_TYPES.has(String((mem as any)?.memberType || '')) ||
            String(u.accountType || '').toUpperCase().includes('CLIENT'),
        },
        exclude,
      );
      if (exReason) {
        excluded.push({ userId: u.id, displayName, sourceTypes: sources, reason: exReason });
        continue;
      }
      const access = await this.canUserAccessNotificationTarget({
        userId: u.id,
        workspaceId: params.workspaceId || null,
        resourceType: params.resourceType,
        resourceId: params.resourceId,
        projectId: effectiveProjId,
        eventKey: params.eventKey,
        allowExternalBypass: params.allowExternalBypass,
        preloaded: {
          user: u,
          workspace: ws,
          membership: mem,
          taskRow,
          projectRow,
          ideaRow,
          approvalRow,
          deptRow,
        },
      });
      if (!access.allowed) {
        excluded.push({ userId: u.id, displayName, sourceTypes: sources, reason: access.reason || 'ACCESS_DENIED' });
        continue;
      }

      results.push({
        userId: u.id,
        email: u.email,
        phoneNumber: u.phoneNumber,
        displayName: u.displayName || u.email || u.phoneNumber || 'User',
        timezone: u.timezone || 'UTC',
        locale: u.locale || 'en',
        accountType: u.accountType || 'INTERNAL',
        sourceTypes: Array.from(candidateSources.get(u.id) || []),
        isPrivateResource: access.isPrivateResource,
      });
    }

    return { recipients: results, excluded, truncated };
  }
}
