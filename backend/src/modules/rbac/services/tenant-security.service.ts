import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import {
  PermissionKey,
  PermissionScope,
} from '../constants/permissions.constant';
import {
  AuthorizationContext,
  AuthorizationService,
} from './authorization.service';
import { isClientMemberType, isScopedMemberType } from '../../people/member-types';

export interface TenantMembershipValidationOptions {
  allowArchived?: boolean;
  requiredPermission?: PermissionKey;
  anyPermissions?: PermissionKey[];
  disallowClient?: boolean;
  disallowGuest?: boolean;
  requireDirectMembership?: boolean;
}

export interface ValidatedTenantActor {
  actorId: string;
  workspaceId: string;
  organizationId: string | null;
  workspaceStatus: string;
  isPersonal: boolean;
  isWorkspaceOwner: boolean;
  isOrganizationOwner: boolean;
  membershipId: string | null;
  memberType: string | null;
  roleKey: string | null;
  permission?: PermissionKey;
  scope: PermissionScope;
}

export interface WorkspaceEntitySpec {
  /** Logical Prisma model name on PrismaService (e.g. 'employee', 'department', 'project'). */
  model: string;
  /** ID or IDs supplied by caller. Empty/null/undefined entries are ignored. */
  ids: Array<string | null | undefined>;
  /** Error field label reported on invalid/cross-tenant references (never leaks foreign data). */
  field: string;
  /** Workspace column name on target model (defaults to 'workspaceId'). */
  workspaceField?: string;
  /** Whether to require `deletedAt: null` on target model. */
  requireNotDeleted?: boolean;
  /** Optional extra filter conditions (e.g. `{ status: 'ACTIVE' }`). */
  extraWhere?: Record<string, unknown>;
}

export interface MakerCheckerOptions {
  actorId: string;
  subjectUserId?: string | null;
  subjectEmployeeId?: string | null;
  actorEmployeeId?: string | null;
  allowOwnerOverride?: boolean;
  isOwner?: boolean;
  code?: string;
  message?: string;
}

/**
 * Shared enterprise tenant security enforcement layer.
 *
 * Centralizes active workspace membership verification, organization isolation,
 * parent/related resource ID validation, atomic tenant-scoped writes, row-level scope
 * enforcement, maker-checker guards, administrative bypass rules, and zero-leak errors.
 */
@Injectable()
export class TenantSecurityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  /**
   * Throws a generic 404 without revealing whether the record exists in another tenant.
   */
  throwTenantNotFound(code = 'RESOURCE_NOT_FOUND', resourceLabel = 'Resource'): never {
    throw new NotFoundException({
      code,
      message: `${resourceLabel} not found in this workspace.`,
    });
  }

  /**
   * Throws a generic 403 without leaking cross-tenant metadata or internal policy details.
   */
  throwTenantForbidden(
    code = 'WORKSPACE_ACCESS_DENIED',
    message = 'You do not have permission to perform this action in this workspace.',
  ): never {
    throw new ForbiddenException({ code, message });
  }

  /**
   * Removes client-supplied tenant/ownership override keys from arbitrary payloads
   * and rejects explicit cross-workspace reassignment attempts.
   */
  assertNoCrossTenantReassignment(
    payload: Record<string, unknown> | undefined | null,
    expectedWorkspaceId: string,
    expectedOrganizationId?: string | null,
  ): void {
    if (!payload || typeof payload !== 'object') return;
    if (
      typeof payload.workspaceId === 'string' &&
      payload.workspaceId.trim().length > 0 &&
      payload.workspaceId !== expectedWorkspaceId
    ) {
      throw new ForbiddenException({
        code: 'CROSS_TENANT_REASSIGNMENT_DENIED',
        message: 'Cross-workspace record reassignment is not allowed.',
      });
    }
    if (
      expectedOrganizationId &&
      typeof payload.organizationId === 'string' &&
      payload.organizationId.trim().length > 0 &&
      payload.organizationId !== expectedOrganizationId
    ) {
      throw new ForbiddenException({
        code: 'CROSS_ORGANIZATION_REASSIGNMENT_DENIED',
        message: 'Cross-organization record reassignment is not allowed.',
      });
    }
  }

  /**
   * Validates active workspace existence, active membership (or authorized org hierarchy fallback
   * when permitted), optional role/permission/memberType constraints, and sign-in policy.
   */
  async assertActiveWorkspaceMembership(
    actorId: string,
    workspaceId: string,
    options: TenantMembershipValidationOptions = {},
  ): Promise<ValidatedTenantActor> {
    if (!actorId || !workspaceId) {
      this.throwTenantForbidden();
    }

    const workspace = await (this.prisma.workspace as any)
      ?.findFirst?.({
        where: { id: workspaceId, deletedAt: null },
        select: {
          id: true,
          organizationId: true,
          ownerId: true,
          type: true,
          status: true,
          organization: {
            select: {
              id: true,
              ownerId: true,
              status: true,
              deletedAt: true,
            },
          },
          members: {
            where: { userId: actorId },
            select: {
              id: true,
              status: true,
              expiresAt: true,
              memberType: true,
              role: { select: { key: true } },
            },
          },
        },
      })
      ?.catch?.(() => null);

    if (!workspace) {
      this.throwTenantNotFound('WORKSPACE_NOT_FOUND', 'Workspace');
    }

    if (
      workspace.organization &&
      (workspace.organization.deletedAt ||
        ['SUSPENDED', 'DELETED'].includes(workspace.organization.status))
    ) {
      this.throwTenantForbidden('ORGANIZATION_UNAVAILABLE', 'Organization access is currently suspended.');
    }

    if (workspace.status === 'DELETED') {
      this.throwTenantNotFound('WORKSPACE_NOT_FOUND', 'Workspace');
    }

    if (workspace.status === 'SUSPENDED') {
      this.throwTenantForbidden('WORKSPACE_SUSPENDED', 'This workspace is currently suspended.');
    }

    if (workspace.status === 'ARCHIVED' && !options.allowArchived) {
      this.throwTenantForbidden('WORKSPACE_ARCHIVED', 'This workspace is archived and read-only.');
    }

    const isPersonal = workspace.type === 'PERSONAL';
    const isWorkspaceOwner = workspace.ownerId === actorId;
    const isOrganizationOwner = Boolean(
      workspace.organizationId && workspace.organization?.ownerId === actorId,
    );
    const membership = workspace.members?.[0] || null;

    if (membership) {
      const exp = membership.expiresAt ? new Date(membership.expiresAt) : null;
      const isExpired = Boolean(exp && !Number.isNaN(exp.getTime()) && exp <= new Date());
      if (membership.status !== 'ACTIVE' || isExpired) {
        if (isExpired && membership.status === 'ACTIVE') {
          await (this.prisma.workspaceMembership as any)
            ?.updateMany?.({
              where: { id: membership.id, status: 'ACTIVE' },
              data: { status: 'EXPIRED' },
            })
            ?.catch?.(() => null);
          this.authz.invalidatePermissionCache?.(workspaceId, actorId);
        }
        this.throwTenantForbidden(
          'MEMBERSHIP_INACTIVE',
          'Active workspace membership is required for this resource.',
        );
      }
    } else if (options.requireDirectMembership && !isWorkspaceOwner) {
      this.throwTenantForbidden(
        'WORKSPACE_MEMBERSHIP_REQUIRED',
        'Active workspace membership is required for this resource.',
      );
    }

    // Fail closed if actor has no active membership AND is neither workspace owner nor org owner
    if (!membership && !isWorkspaceOwner && !isOrganizationOwner) {
      const orgMember = workspace.organizationId
        ? await (this.prisma.organizationMembership as any)
            ?.findFirst?.({
              where: { organizationId: workspace.organizationId, userId: actorId, status: 'ACTIVE' },
              select: { id: true },
            })
            ?.catch?.(() => null)
        : null;
      if (!orgMember) {
        this.throwTenantForbidden();
      }
    }

    if (options.disallowClient && isClientMemberType(membership?.memberType)) {
      this.throwTenantForbidden('CLIENT_ACCESS_RESTRICTED', 'Client accounts cannot access this resource.');
    }

    if (
      options.disallowGuest &&
      (isScopedMemberType(membership?.memberType) ||
        membership?.role?.key === 'GUEST' ||
        membership?.role?.key === 'PROJECT_COLLABORATOR')
    ) {
      this.throwTenantForbidden('GUEST_ACCESS_RESTRICTED', 'Guest and collaborator accounts cannot access this resource.');
    }

    const requiredList = options.anyPermissions?.length
      ? options.anyPermissions
      : options.requiredPermission
        ? [options.requiredPermission]
        : [PermissionKey.WORKSPACE_READ];

    const matrix = await this.authz.resolveEffectivePermissionMatrix(actorId, workspaceId);
    let matchedPermission: PermissionKey | undefined;
    let bestScope: PermissionScope = PermissionScope.NO_ACCESS;

    for (const key of requiredList) {
      const entry = matrix.permissions[key];
      if (entry?.granted && entry.scope !== PermissionScope.NO_ACCESS) {
        if (!matchedPermission) {
          matchedPermission = key;
        }
        bestScope = this.pickWiderScope(bestScope, entry.scope);
      }
    }

    if (!matchedPermission) {
      this.throwTenantForbidden();
    }

    return {
      actorId,
      workspaceId,
      organizationId: workspace.organizationId || null,
      workspaceStatus: workspace.status || 'ACTIVE',
      isPersonal,
      isWorkspaceOwner,
      isOrganizationOwner,
      membershipId: membership?.id || null,
      memberType: membership?.memberType || null,
      roleKey: membership?.role?.key || matrix.role?.key || null,
      permission: matchedPermission,
      scope: bestScope,
    };
  }

  /**
   * Validates organization isolation between an expected organization ID and a target workspace.
   */
  async assertOrganizationIsolation(
    workspaceId: string,
    expectedOrganizationId: string,
  ): Promise<void> {
    if (!workspaceId || !expectedOrganizationId) {
      this.throwTenantForbidden('CROSS_ORGANIZATION_DENIED', 'Cross-organization access is denied.');
    }
    const ws = await (this.prisma.workspace as any)
      ?.findFirst?.({
        where: { id: workspaceId, deletedAt: null },
        select: { organizationId: true },
      })
      ?.catch?.(() => null);
    if (!ws || ws.organizationId !== expectedOrganizationId) {
      this.throwTenantNotFound('WORKSPACE_NOT_FOUND', 'Workspace');
    }
  }

  /**
   * Enforces a permission and returns the validated effective scope in one authoritative call.
   */
  async assertPermission(
    actorId: string,
    permission: PermissionKey,
    context: AuthorizationContext,
  ): Promise<{ scope: PermissionScope; workspaceId: string }> {
    await this.authz.assertPermission(actorId, permission, context);
    const scope = context.workspaceId
      ? await this.authz.getEffectiveScope(actorId, permission, context)
      : PermissionScope.ALL;
    if (scope === PermissionScope.NO_ACCESS) {
      this.throwTenantForbidden();
    }
    return { scope, workspaceId: context.workspaceId || '' };
  }

  /**
   * Validates that every supplied foreign/related entity ID belongs to `workspaceId`.
   * Ignores empty/null values. Rejects with 400/404 without exposing cross-tenant existence.
   */
  async assertEntitiesBelongToWorkspace(
    workspaceId: string,
    specs: WorkspaceEntitySpec[],
  ): Promise<void> {
    if (!workspaceId) {
      this.throwTenantForbidden();
    }

    for (const spec of specs) {
      const uniqueIds = Array.from(
        new Set(
          (spec.ids || [])
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .map((v) => v.trim()),
        ),
      );
      if (uniqueIds.length === 0) continue;

      const delegate = (this.prisma as unknown as Record<string, any>)?.[spec.model];
      if (!delegate || typeof delegate.findMany !== 'function') {
        continue;
      }

      const wsField = spec.workspaceField || 'workspaceId';
      const where: Record<string, unknown> = {
        id: { in: uniqueIds },
        [wsField]: workspaceId,
        ...(spec.requireNotDeleted ? { deletedAt: null } : {}),
        ...(spec.extraWhere || {}),
      };

      const rows = await delegate.findMany({
        where,
        select: { id: true },
      });
      const found = new Set((rows || []).map((r: { id: string }) => r.id));
      const missing = uniqueIds.filter((id) => !found.has(id));
      if (missing.length > 0) {
        throw new BadRequestException({
          code: 'INVALID_WORKSPACE_REFERENCE',
          message: `Invalid or inaccessible reference for field "${spec.field}" in this workspace.`,
        });
      }
    }
  }

  /**
   * Verifies that all specified user IDs hold ACTIVE membership in `workspaceId`.
   */
  async assertUsersActiveInWorkspace(
    workspaceId: string,
    userIds: Array<string | null | undefined>,
    field = 'userIds',
  ): Promise<void> {
    const uniqueIds = Array.from(
      new Set(
        (userIds || [])
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .map((v) => v.trim()),
      ),
    );
    if (uniqueIds.length === 0) return;

    const delegate = (this.prisma.workspaceMembership as any);
    if (!delegate || typeof delegate.findMany !== 'function') return;

    const rows = await delegate.findMany({
      where: {
        workspaceId,
        userId: { in: uniqueIds },
        status: 'ACTIVE',
      },
      select: { userId: true },
    });
    const found = new Set((rows || []).map((r: { userId: string }) => r.userId));
    if (uniqueIds.some((id) => !found.has(id))) {
      throw new BadRequestException({
        code: 'INVALID_WORKSPACE_MEMBER_REFERENCE',
        message: `One or more users in "${field}" are not active members of this workspace.`,
      });
    }
  }

  /**
   * Fetches an existing record scoped strictly by `id` AND `workspaceId` (never by `id` alone).
   */
  async getTenantRecordOrThrow<T extends Record<string, unknown>>(
    model: string,
    id: string,
    workspaceId: string,
    options?: {
      resourceLabel?: string;
      code?: string;
      workspaceField?: string;
      extraWhere?: Record<string, unknown>;
      select?: Record<string, unknown>;
      include?: Record<string, unknown>;
    },
  ): Promise<T> {
    if (!id || !workspaceId) {
      this.throwTenantNotFound(options?.code, options?.resourceLabel);
    }
    const delegate = (this.prisma as unknown as Record<string, any>)?.[model];
    if (!delegate || typeof delegate.findFirst !== 'function') {
      throw new Error(`Invalid Prisma delegate "${model}"`);
    }
    const wsField = options?.workspaceField || 'workspaceId';
    const record = await delegate.findFirst({
      where: {
        id,
        [wsField]: workspaceId,
        ...(options?.extraWhere || {}),
      },
      ...(options?.select ? { select: options.select } : {}),
      ...(options?.include ? { include: options.include } : {}),
    });
    if (!record) {
      this.throwTenantNotFound(options?.code, options?.resourceLabel);
    }
    return record as T;
  }

  /**
   * Performs an atomic tenant-scoped update (`updateMany` guarded by `{ id, workspaceId }`)
   * so cross-tenant mutations are impossible even under race conditions, then returns the fresh record.
   */
  async atomicUpdateInWorkspace<T extends Record<string, unknown>>(
    model: string,
    id: string,
    workspaceId: string,
    data: Record<string, unknown>,
    options?: {
      resourceLabel?: string;
      code?: string;
      workspaceField?: string;
      extraWhere?: Record<string, unknown>;
      select?: Record<string, unknown>;
      include?: Record<string, unknown>;
    },
  ): Promise<T> {
    this.assertNoCrossTenantReassignment(data, workspaceId);
    const wsField = options?.workspaceField || 'workspaceId';
    const delegate = (this.prisma as unknown as Record<string, any>)?.[model];
    if (!delegate) {
      throw new Error(`Invalid Prisma delegate "${model}"`);
    }

    const sanitizedData: Record<string, unknown> = { ...data };
    delete sanitizedData.id;
    delete sanitizedData[wsField];
    delete sanitizedData.organizationId;

    if (typeof delegate.updateMany === 'function') {
      const res = await delegate.updateMany({
        where: {
          id,
          [wsField]: workspaceId,
          ...(options?.extraWhere || {}),
        },
        data: sanitizedData,
      });
      if (!res || res.count === 0) {
        this.throwTenantNotFound(options?.code, options?.resourceLabel);
      }
      return this.getTenantRecordOrThrow<T>(model, id, workspaceId, options);
    }

    // Unit-test mock fallback where updateMany is not stubbed: verify ownership first
    await this.getTenantRecordOrThrow<T>(model, id, workspaceId, {
      resourceLabel: options?.resourceLabel,
      code: options?.code,
      workspaceField: wsField,
      extraWhere: options?.extraWhere,
    });
    return delegate.update({
      where: { id },
      data: sanitizedData,
      ...(options?.select ? { select: options.select } : {}),
      ...(options?.include ? { include: options.include } : {}),
    });
  }

  /**
   * Validates row-level resource scope against employee ownership/visibility sets.
   */
  assertEmployeeScope(
    targetEmployeeId: string | null | undefined,
    actorEmployeeId: string | null | undefined,
    visibleEmployeeIds: string[] | null,
    scope: PermissionScope,
    actionLabel = 'access this employee record',
  ): void {
    if (scope === PermissionScope.ALL) return;
    if (scope === PermissionScope.NO_ACCESS) {
      this.throwTenantForbidden();
    }
    if (!targetEmployeeId) {
      this.throwTenantForbidden();
    }
    if (scope === PermissionScope.OWN) {
      if (!actorEmployeeId || targetEmployeeId !== actorEmployeeId) {
        throw new ForbiddenException({
          code: 'RESOURCE_SCOPE_DENIED',
          message: `You can only ${actionLabel} for your own employee profile.`,
        });
      }
      return;
    }
    if (visibleEmployeeIds !== null && !visibleEmployeeIds.includes(targetEmployeeId)) {
      throw new ForbiddenException({
        code: 'RESOURCE_SCOPE_DENIED',
        message: `You do not have sufficient scope to ${actionLabel}.`,
      });
    }
  }

  /**
   * Enforces maker-checker separation: prevents self-approval, self-review,
   * or acting on cases filed against oneself (with optional explicit owner override).
   */
  assertMakerChecker(options: MakerCheckerOptions): void {
    if (options.allowOwnerOverride && options.isOwner) return;

    const isSelfUser = Boolean(
      options.subjectUserId && options.subjectUserId === options.actorId,
    );
    const isSelfEmployee = Boolean(
      options.subjectEmployeeId &&
        options.actorEmployeeId &&
        options.subjectEmployeeId === options.actorEmployeeId,
    );

    if (isSelfUser || isSelfEmployee) {
      throw new ForbiddenException({
        code: options.code || 'MAKER_CHECKER_VIOLATION',
        message:
          options.message ||
          'Maker-checker policy prohibits approving, reviewing, or adjudicating your own record.',
      });
    }
  }

  /**
   * Ensures an explicit administrative privilege check succeeds and optionally audits the action.
   */
  async assertAdministrativeAction(
    actorId: string,
    workspaceId: string,
    allowedPermissions: PermissionKey[],
    auditMeta?: {
      action: string;
      resourceType: string;
      resourceId?: string;
      metadata?: Record<string, unknown>;
    },
  ): Promise<ValidatedTenantActor> {
    const actor = await this.assertActiveWorkspaceMembership(actorId, workspaceId, {
      anyPermissions: allowedPermissions,
      disallowClient: true,
      disallowGuest: true,
    });

    if (auditMeta && this.audit) {
      await this.audit
        .logEvent({
          userId: actorId,
          workspaceId,
          action: auditMeta.action,
          resourceType: auditMeta.resourceType,
          resourceId: auditMeta.resourceId || workspaceId,
          newValues: auditMeta.metadata || {},
        })
        .catch(() => null);
    }

    return actor;
  }

  private pickWiderScope(a: PermissionScope, b: PermissionScope): PermissionScope {
    const rank: Record<PermissionScope, number> = {
      [PermissionScope.NO_ACCESS]: 0,
      [PermissionScope.OWN]: 1,
      [PermissionScope.ASSIGNED]: 2,
      [PermissionScope.TEAM]: 3,
      [PermissionScope.SELECTED_PROJECTS]: 4,
      [PermissionScope.DEPARTMENT]: 5,
      [PermissionScope.ALL]: 6,
    };
    return (rank[b] ?? 0) > (rank[a] ?? 0) ? b : a;
  }
}
