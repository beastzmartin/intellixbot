import { isLocalRuntime } from '../../../config/runtime-mode';
import {
  SECTION_PERMISSIONS,
  isFullAccessRole,
  parseTeamAccessPolicy,
  teamAccessDecision,
} from '../constants/team-access.constant';
import {
  BadRequestException,
  Injectable,
  ForbiddenException,
  NotFoundException,
  Logger,
  Optional,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import type Redis from 'ioredis';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { RedisService } from '../../../core/cache/redis.service';
import { isClientMemberType, isScopedMemberType } from '../../people/member-types';
import { OutboxService } from '../../events/services/outbox.service';
import {
  resolveLedWorkspaceTeamMemberIds,
  resolveManagedAndMemberDepartmentIds,
  resolvePrimaryReportSubtreeUserIds,
} from '../../hr/hierarchy-graph.helper';
import { EntitlementsService, WorkspaceEntitlements } from '../../saas/core/entitlements.service';
import {
  PolicyRequirement,
  WorkspaceAuthPolicyService,
} from '../../auth/services/workspace-auth-policy.service';
import { ALWAYS_ALLOWED_MODULES } from '../../saas/core/catalog';
import {
  PermissionKey,
  PermissionScope,
  canDelegatePermissionScope,
  OWNER_ONLY_PERMISSIONS,
  ORG_INHERITED_WORKSPACE_CAPABILITIES,
  ORG_INHERITED_WORKSPACE_CAPABILITY_SET,
  SystemRoleKey,
  getDefaultRolePermissionScope,
  getModuleForPermissionKey,
  resolveDefaultWorkspaceModules,
  ORGANIZATIONAL_ONLY_MODULES,
  OPT_IN_WORKSPACE_MODULES,
  DEFAULT_ACTIVE_WORKSPACE_MODULES,
  ALL_WORKSPACE_MODULES,
} from '../constants/permissions.constant';
import {
  DEFAULT_MY_WORKPLACE_CONFIG,
  HRMS_SELF_SERVICE_PERMISSION_KEYS,
  MyWorkplaceFeatureKey,
  MyWorkplaceWorkspaceConfig,
  parseMyWorkplaceConfig,
  resolveMyWorkplaceFeatures,
} from '../constants/my-workplace.constant';

export interface AuthorizationContext {
  organizationId?: string;
  workspaceId?: string;
}

export interface EffectivePermissionEntry {
  granted: boolean;
  scope: PermissionScope;
  source: 'OWNER' | 'ROLE' | 'ORG_INHERITED' | 'OVERRIDE_ALLOW' | 'OVERRIDE_DENY' | 'MODULE_DISABLED';
}

export interface EffectivePermissionMatrix {
  isOwner: boolean;
  workspaceStatus: string;
  workspaceType?: string;
  enabledModules?: string[];
  memberType?: string;
  allowedLoginMethods?: string | null;
  memberModuleAccess?: Record<string, boolean>;
  scopedProjectIds?: string[];
  scopedTaskIds?: string[];
  guestExpiresAt?: string | null;
  permissionRevision?: number;
  role: { id: string; key: string; name: string; isSystemRole: boolean } | null;
  permissions: Record<string, EffectivePermissionEntry>;
  selfServicePermissions?: Record<string, EffectivePermissionEntry>;
  myWorkplaceConfig?: MyWorkplaceWorkspaceConfig;
}

export interface ModuleAvailabilityEntry {
  available: boolean;
  workspaceEnabled: boolean;
  planEntitled: boolean;
  seatAssigned: boolean;
  memberAllowed: boolean;
  reasonCode: string | null;
}

export interface UserWorkspaceSecurityContext {
  userId: string;
  workspaceId: string;
  workspaceName: string;
  workspaceType: string;
  workspaceStatus: string;
  workspaceLogoUrl: string | null;
  timezone: string;
  membershipId: string | null;
  membershipStatus: string;
  isOwner: boolean;
  memberType: string;
  role: { id: string; key: string; name: string; isSystemRole: boolean } | null;
  workspaceRoles: Array<{ id: string; key: string; name: string; isSystemRole: boolean }>;
  employeeId: string | null;
  designation: string | null;
  departmentIds: string[];
  managedDepartmentIds: string[];
  managedTeamScope: string[];
  projectAccess: Array<{ projectId: string; projectName?: string; role: string }>;
  clientAccess: Array<{ projectId: string; clientId: string; projectRole: string }>;
  guestAccess: {
    isGuest: boolean;
    scopedProjectIds: string[];
    scopedTaskIds: string[];
    expiresAt: string | null;
  };
  enabledModules: string[];
  memberModuleAccess: Record<string, boolean>;
  moduleAvailability?: Record<string, ModuleAvailabilityEntry>;
  featureEntitlements?: {
    planCode: string | null;
    status: string | null;
    access: string;
    features: string[];
    deniedFeatures: Record<string, string>;
  };
  accessRestrictions?: {
    workspaceStatus: string;
    subscriptionAccess: string;
    isPersonal: boolean;
    isGuest: boolean;
    isClient: boolean;
    isArchived: boolean;
    scopedProjectIds: string[];
    scopedTaskIds: string[];
    unmetSignInRequirements: string[];
    reasonCodes: string[];
  };
  capabilityDenialReasons?: Record<string, string>;
  effectivePermissions: string[];
  workplacePermissions?: string[];
  permissionScopes: Record<string, string>;
  myWorkplaceConfig?: MyWorkplaceWorkspaceConfig;
  myWorkplace?: {
    available: boolean;
    features: Record<MyWorkplaceFeatureKey, boolean>;
    hrmsWorkspaceToggles?: Record<string, boolean> | null;
  };
  permissionRevision: number;
  permissionMatrix: EffectivePermissionMatrix;
}

@Injectable()
export class AuthorizationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuthorizationService.name);
  private readonly instanceId = randomUUID();
  private static readonly AUTHZ_INVALIDATE_CHANNEL = 'atmp:authz:invalidate';
  private redisSub: Redis | null = null;
  private readonly matrixCache = new Map<
    string,
    { expiresAt: number; wsVer?: string; userVer?: string; data: EffectivePermissionMatrix }
  >();
  private readonly secCtxCache = new Map<
    string,
    { expiresAt: number; wsVer?: string; userVer?: string; data: UserWorkspaceSecurityContext }
  >();
  private readonly SEC_CTX_TTL_MS = 15_000;
  private readonly revisionCounterMap = new Map<string, number>();
  /** Counts invalidations, so that a read started before one never puts outdated permissions back into the cache. */
  private readonly invalidations = new Map<string, number>();
  private globalInvalidations = 0;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional() private readonly signInPolicy?: WorkspaceAuthPolicyService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly redis?: RedisService,
  ) {
    this.entitlements?.onInvalidate?.((workspaceId) => {
      if (workspaceId) {
        this.invalidatePermissionCache(workspaceId, undefined, true);
      } else {
        this.globalInvalidations++;
        this.matrixCache.clear();
        this.secCtxCache.clear();
      }
    });
  }

  onModuleInit() {
    const client = this.redis?.getClient?.();
    if (!client) return;
    const attachSubscriber = () => {
      if (this.redisSub || typeof client.duplicate !== 'function') return;
      try {
        const sub = client.duplicate();
        const subscribeChannel = () => {
          sub.subscribe?.(AuthorizationService.AUTHZ_INVALIDATE_CHANNEL)?.catch?.(() => undefined);
        };
        sub.on?.('error', () => undefined);
        sub.on?.('ready', subscribeChannel);
        if (!sub.status || sub.status === 'ready') {
          subscribeChannel();
        }
        sub.on?.('message', (_ch: string, payload: string) => {
          try {
            const parsed = JSON.parse(payload);
            if (!parsed || parsed.instanceId === this.instanceId) return;
            if (parsed.workspaceId) {
              this.applyLocalInvalidation(parsed.workspaceId, parsed.userId);
            }
          } catch {
            // Ignore malformed invalidation message
          }
        });
        this.redisSub = sub;
      } catch {
        // Ignore if Redis unavailable
      }
    };
    if (client.status === 'ready') {
      attachSubscriber();
    } else {
      client.once?.('ready', attachSubscriber);
    }
  }

  async onModuleDestroy() {
    if (this.redisSub) {
      const sub = this.redisSub;
      this.redisSub = null;
      await sub.quit?.().catch?.(() => undefined);
      sub.disconnect?.();
    }
  }

  /**
   * Version of the access data behind a cached entry. Redis is the fast path. When Redis is configured but down,
   * the revisions stored in PostgreSQL are read instead, so another instance still notices a committed change
   * (PHX-016). The prefix keeps the two sources from ever comparing equal.
   */
  private async readCacheVersions(
    workspaceId: string,
    userId: string,
  ): Promise<{ wsVer: string; userVer: string } | null> {
    if (!this.redis) return null;
    if (this.redis.isReady?.()) {
      try {
        const raw = await this.redis
          .getClient()
          .mget(`authz:wsver:${workspaceId}`, `authz:uver:${workspaceId}:${userId}`);
        return { wsVer: `redis:${raw?.[0] || 0}`, userVer: `redis:${raw?.[1] || 0}` };
      } catch {
        // Fall through to the database revisions
      }
    }
    try {
      const row = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: {
          permissionRevision: true,
          members: { where: { userId }, select: { permissionRevision: true } },
        },
      });
      return {
        wsVer: `db:${row?.permissionRevision ?? 0}`,
        userVer: `db:${row?.members?.[0]?.permissionRevision ?? 0}`,
      };
    } catch {
      return null;
    }
  }

  private async bumpRedisAuthzVersion(workspaceId: string, userId?: string): Promise<void> {
    if (!this.redis?.isReady?.()) return;
    try {
      const client = this.redis.getClient();
      if (userId) {
        await client.incr(`authz:uver:${workspaceId}:${userId}`);
      } else {
        await client.incr(`authz:wsver:${workspaceId}`);
      }
      await client.publish(
        AuthorizationService.AUTHZ_INVALIDATE_CHANNEL,
        JSON.stringify({
          instanceId: this.instanceId,
          workspaceId,
          userId: userId || null,
          at: Date.now(),
        }),
      );
    } catch {
      // Non-blocking when Redis is down; local caches already evicted
    }
  }

  /** Platform availability and subscription entitlement for one permission. */
  private async planAllows(workspaceId: string, permission: string, actorId?: string): Promise<boolean> {
    const e = await this.entitlements?.forWorkspace(workspaceId);
    return !e || this.entitlements!.allowsPermission(e, permission, actorId);
  }

  /** Never cached with the matrix, so plan, flag, and suspension changes apply immediately. */
  private withinPlan(matrix: EffectivePermissionMatrix, e: WorkspaceEntitlements, actorId?: string): EffectivePermissionMatrix {
    const permissions = { ...matrix.permissions };
    for (const [key, entry] of Object.entries(permissions)) {
      if (entry.granted && !this.entitlements!.allowsPermission(e, key, actorId)) {
        permissions[key] = { granted: false, scope: PermissionScope.NO_ACCESS, source: 'MODULE_DISABLED' };
      }
    }
    const selfServicePermissions = matrix.selfServicePermissions ? { ...matrix.selfServicePermissions } : undefined;
    if (selfServicePermissions) {
      for (const [key, entry] of Object.entries(selfServicePermissions)) {
        const planHrmsRequired =
          HRMS_SELF_SERVICE_PERMISSION_KEYS.has(key) && key !== PermissionKey.WORKPLACE_HOLIDAYS_VIEW;
        const allowed =
          entry.granted &&
          this.entitlements!.allowsPermission(e, key, actorId) &&
          (!planHrmsRequired || e.modules.has('hrms'));
        if (!allowed) {
          selfServicePermissions[key] = { granted: false, scope: PermissionScope.NO_ACCESS, source: 'MODULE_DISABLED' };
        }
      }
    }
    return {
      ...matrix,
      permissions,
      ...(selfServicePermissions ? { selfServicePermissions } : {}),
      enabledModules: matrix.enabledModules?.filter(
        (m) =>
          ALWAYS_ALLOWED_MODULES.includes(m) ||
          (e.modules.has(m) && (!actorId || this.entitlements!.hasSeatFor(e, m, actorId))),
      ),
    };
  }

  /** Workspace sign-in requirements the actor's current session does not meet yet. */
  async getUnmetSignInRequirements(
    actorId: string,
    workspaceId: string,
    isOwner: boolean,
    roleKey?: string | null,
    allowedLoginMethods?: string | null,
    grantedPermissionKeys?: Iterable<string> | null,
  ): Promise<PolicyRequirement[]> {
    return (
      (await this.signInPolicy?.unmetForActor(
        actorId,
        workspaceId,
        WorkspaceAuthPolicyService.isPrivilegedRole(isOwner, roleKey, { grantedPermissionKeys }),
        allowedLoginMethods,
      )) || []
    );
  }

  /** Throws an actionable 403 when the workspace's sign-in policy is not met by this session. */
  async assertSignInPolicy(actorId: string, workspaceId: string): Promise<void> {
    await this.signInPolicy?.assertSatisfied(actorId, workspaceId);
  }

  private parseJsonArray(raw?: string | null): string[] | null {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : null;
    } catch {
      return null;
    }
  }

  private parseJsonRecord(raw?: string | null): Record<string, boolean> {
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  public resolveWorkspaceEnabledModules(workspace: any): string[] {
    const raw = workspace?.enabledModules || workspace?.workspaceSettings?.enabledModules || null;
    const explicit = this.parseJsonArray(raw);
    if (explicit) return explicit;
    if ((workspace?.type || '').toUpperCase() === 'PERSONAL') {
      return resolveDefaultWorkspaceModules('PERSONAL');
    }
    return [...DEFAULT_ACTIVE_WORKSPACE_MODULES];
  }

  private isModuleAllowedForActor(
    permission: string,
    workspace: any,
    membership: any,
    isOwner: boolean,
  ): boolean {
    const isPersonal = (workspace?.type || '').toUpperCase() === 'PERSONAL';
    if (permission === PermissionKey.PERSONAL_BILLING_MANAGE) {
      return isPersonal && isOwner;
    }

    const moduleKey = getModuleForPermissionKey(permission);
    if (!moduleKey) return true;

    if (isPersonal && ORGANIZATIONAL_ONLY_MODULES.includes(moduleKey)) {
      return false;
    }

    const explicitEnabled = this.parseJsonArray(
      workspace?.enabledModules || workspace?.workspaceSettings?.enabledModules || null,
    );
    const effectiveEnabled =
      explicitEnabled ||
      (isPersonal
        ? resolveDefaultWorkspaceModules('PERSONAL')
        : OPT_IN_WORKSPACE_MODULES.includes(moduleKey)
          ? [...DEFAULT_ACTIVE_WORKSPACE_MODULES]
          : null);

    if (
      effectiveEnabled &&
      !ALWAYS_ALLOWED_MODULES.includes(moduleKey) &&
      !effectiveEnabled.includes(moduleKey)
    ) {
      return false;
    }

    if (!isOwner && membership?.moduleAccess) {
      const memberAccess = this.parseJsonRecord(membership.moduleAccess);
      if (memberAccess[moduleKey] === false) {
        return false;
      }
    }

    return true;
  }

  private isMembershipExpired(membership: any): boolean {
    if (!membership?.expiresAt) return false;
    const exp = new Date(membership.expiresAt);
    return !Number.isNaN(exp.getTime()) && exp <= new Date();
  }

  private cacheGeneration(workspaceId: string): string {
    return `${this.globalInvalidations}:${this.invalidations.get(workspaceId) || 0}`;
  }

  private applyLocalInvalidation(workspaceId: string, userId?: string): void {
    this.invalidations.set(workspaceId, (this.invalidations.get(workspaceId) || 0) + 1);
    if (userId) {
      this.matrixCache.delete(`${workspaceId}:${userId}`);
      this.secCtxCache.delete(`${workspaceId}:${userId}`);
      const k = `${workspaceId}:${userId}`;
      this.revisionCounterMap.set(k, (this.revisionCounterMap.get(k) || 1) + 1);
    } else {
      this.revisionCounterMap.set(workspaceId, (this.revisionCounterMap.get(workspaceId) || 1) + 1);
      const prefix = `${workspaceId}:`;
      for (const key of this.matrixCache.keys()) {
        if (key.startsWith(prefix)) {
          this.matrixCache.delete(key);
          this.secCtxCache.delete(key);
          this.revisionCounterMap.set(key, (this.revisionCounterMap.get(key) || 1) + 1);
        }
      }
      for (const key of this.secCtxCache.keys()) {
        if (key.startsWith(prefix)) {
          this.secCtxCache.delete(key);
        }
      }
    }
  }

  /**
   * Invalidates cached permission matrices for a workspace (or specific user in workspace).
   * Ensures role and override updates take effect immediately across caches without logout/re-login.
   */
  invalidatePermissionCache(workspaceId: string, userId?: string, emitRealtime = true): void {
    this.applyLocalInvalidation(workspaceId, userId);
    void this.bumpRedisAuthzVersion(workspaceId, userId);

    if (emitRealtime && this.outboxService) {
      void this.invalidateAndNotify(workspaceId, userId, undefined, 'PERMISSIONS_UPDATED', false);
    }
  }

  /**
   * PHX-013 (C05): keeps the actor's authority fixed until the caller's transaction ends.
   *
   * Locks the rows that decide it (the workspace and organization, the actor's memberships there, and their roles)
   * and drops this instance's cached copy of the actor's rights, so a re-check made next reads committed data.
   * A demotion, suspension, removal, ownership change or role edit of the actor then commits either wholly before
   * the grant (the re-check refuses it) or waits until the grant has committed. It never lands in between.
   */
  async lockActorAuthority(
    tx: { $queryRaw: (query: Prisma.Sql) => Promise<unknown> },
    actorId: string,
    context: AuthorizationContext,
  ): Promise<void> {
    const rows = async <T>(q: Prisma.Sql) => ((await tx.$queryRaw(q)) as T[]) || [];
    let organizationId = context.organizationId || null;
    const roleIds: string[] = [];
    if (context.workspaceId) {
      const ws = await rows<{ organization_id: string | null }>(
        Prisma.sql`SELECT organization_id FROM workspaces WHERE id = ${context.workspaceId} FOR SHARE`,
      );
      organizationId = organizationId || ws[0]?.organization_id || null;
      const m = await rows<{ role_id: string }>(
        Prisma.sql`SELECT role_id FROM workspace_memberships
                   WHERE workspace_id = ${context.workspaceId} AND user_id = ${actorId} FOR SHARE`,
      );
      roleIds.push(...m.map((r) => r.role_id));
      this.matrixCache.delete(`${context.workspaceId}:${actorId}`);
      this.secCtxCache.delete(`${context.workspaceId}:${actorId}`);
    }
    if (organizationId) {
      await rows(Prisma.sql`SELECT id FROM organizations WHERE id = ${organizationId} FOR SHARE`);
      const m = await rows<{ role_id: string }>(
        Prisma.sql`SELECT role_id FROM organization_memberships
                   WHERE organization_id = ${organizationId} AND user_id = ${actorId} FOR SHARE`,
      );
      roleIds.push(...m.map((r) => r.role_id));
    }
    if (roleIds.length) {
      await rows(Prisma.sql`SELECT id FROM roles WHERE id IN (${Prisma.join(roleIds)}) FOR SHARE`);
    }
  }

  /**
   * Invalidates cached permissions for all non-deleted workspaces belonging to an organization.
   */
  async invalidateOrganizationCache(
    organizationId: string,
    userId?: string,
    actorId?: string,
    reason = 'ORG_MEMBERSHIP_CHANGED',
    emitRealtime = true,
  ): Promise<void> {
    const workspaces = await (this.prisma.workspace as any)
      ?.findMany?.({
        where: { organizationId, deletedAt: null },
        select: { id: true },
      })
      ?.catch?.(() => []);
    for (const ws of workspaces || []) {
      if (emitRealtime) {
        await this.invalidateAndNotify(ws.id, userId, actorId, reason, true);
      } else {
        this.applyLocalInvalidation(ws.id, userId);
        await this.bumpRedisAuthzVersion(ws.id, userId);
      }
    }
  }

  /**
   * Invalidates cached permissions, increments DB & distributed revisions, and broadcasts
   * a realtime permission invalidation event so active sessions refresh seamlessly.
   */
  async invalidateAndNotify(
    workspaceId: string,
    userId?: string,
    actorId?: string,
    reason = 'PERMISSIONS_UPDATED',
    clearCache = true,
  ): Promise<number> {
    if (clearCache) {
      this.applyLocalInvalidation(workspaceId, userId);
      await this.bumpRedisAuthzVersion(workspaceId, userId);
    }

    const revKey = userId ? `${workspaceId}:${userId}` : workspaceId;
    const nextRev = this.revisionCounterMap.get(revKey) || 2;

    try {
      let revised = 0;
      if (userId && typeof (this.prisma.workspaceMembership as any)?.updateMany === 'function') {
        const res = await this.prisma.workspaceMembership
          .updateMany({
            where: { workspaceId, userId },
            data: { permissionRevision: { increment: 1 } } as any,
          })
          .catch(() => null);
        revised = res?.count ?? 1;
      }
      // Organization members can have inherited access without a membership row: revise the workspace instead
      if (!revised && typeof (this.prisma.workspace as any)?.update === 'function') {
        await this.prisma.workspace
          .update({
            where: { id: workspaceId },
            data: { permissionRevision: { increment: 1 } } as any,
          })
          .catch(() => null);
      }
    } catch {
      // Safe fallback if offline
    }

    await this.outboxService
      ?.recordEvent?.({
        eventType: 'permissions.changed',
        workspaceId,
        actorId: actorId || userId || 'system',
        resourceType: 'permissions',
        resourceId: userId || workspaceId,
        resourceVersion: nextRev,
        data: {
          workspaceId,
          recipientUserId: userId || null,
          affectedUserId: userId || null,
          reason,
          permissionRevision: nextRev,
        },
      })
      ?.catch?.(() => null);

    return nextRev;
  }

  /**
   * Evaluates if the actor possesses the specified permission within the tenant context.
   * Deny-by-default logic with explicit DENY override precedence and organization hierarchy inheritance.
   */
  /**
   * Known dev-fallback IDs — when PostgreSQL is offline and we're in development mode,
   * these IDs get auto-granted all permissions so the app remains functional.
   */
  private isDevFallbackGranted(actorId: string, workspaceId?: string): boolean {
    if (!isLocalRuntime()) return false;
    const DEV_USER_IDS = new Set(['admin_dev_id_001']);
    const DEV_WORKSPACE_IDS = new Set(['ws_dev_admin_1', 'personal_ws_dev_1']);
    if (!DEV_USER_IDS.has(actorId)) return false;
    if (workspaceId && !DEV_WORKSPACE_IDS.has(workspaceId)) return false;
    return true;
  }

  /**
   * Team members work inside the workspaces they were added to. Creating, duplicating and the private personal
   * workspace are for owners, administrators, people with the Workspaces section, and people in no company yet.
   */
  async canUseWorkspaceSystem(actorId: string): Promise<boolean> {
    const p = this.prisma as any;
    if (typeof p.workspaceMembership?.findMany !== 'function' || typeof p.workspace?.count !== 'function') return true;
    if (this.devStore?.isDevModeActive()) return true;
    const owned = await p.workspace.count({
      where: { ownerId: actorId, type: { not: 'PERSONAL' }, deletedAt: null, status: { not: 'DELETED' } },
    });
    if (owned > 0) return true;
    const memberships: Array<{ workspaceId: string }> = await p.workspaceMembership.findMany({
      where: {
        userId: actorId,
        status: 'ACTIVE',
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        workspace: { type: { not: 'PERSONAL' }, deletedAt: null, status: { not: 'DELETED' } },
      },
      select: { workspaceId: true },
    });
    if (!memberships?.length) return true;
    for (const m of memberships) {
      const matrix = await this.computePermissionMatrix(actorId, m.workspaceId);
      if (matrix.permissions[PermissionKey.WORKSPACES_VIEW]?.granted) return true;
    }
    return false;
  }

  async assertWorkspaceSystem(actorId: string): Promise<void> {
    if (await this.canUseWorkspaceSystem(actorId)) return;
    throw new ForbiddenException({
      code: 'WORKSPACE_SYSTEM_RESTRICTED',
      message: 'Your company manages workspaces for you. Ask an owner or administrator.',
    });
  }

  private teamDecision(workspace: any, membership: any, permission: string): boolean | undefined {
    if (!membership) return undefined;
    return teamAccessDecision(
      parseTeamAccessPolicy(workspace.workspaceSettings?.accessPolicy),
      membership.role,
      membership.memberType,
      permission,
    );
  }

  async can(
    actorId: string,
    permission: PermissionKey | string,
    context: AuthorizationContext,
  ): Promise<boolean> {
    const { organizationId, workspaceId } = context;

    if (!organizationId && !workspaceId) {
      return false; // Standalone operations without tenant scope are denied by default
    }

    // 1. Workspace-scoped evaluation: unified authoritative pipeline via resolveEffectivePermissionMatrix()
    if (workspaceId) {
      try {
        const matrix = await this.resolveEffectivePermissionMatrix(actorId, workspaceId);
        // Only yes or no: many callers use this to show or hide something. assertPermission() explains a denial.
        return Boolean(matrix.permissions[permission]?.granted);
      } catch (dbError: any) {
        if (this.isDevFallbackGranted(actorId, workspaceId)) {
          this.logger.warn(
            `[DEV-FALLBACK] Database unreachable — auto-granting permission '${permission}' to dev actor ${actorId}`,
          );
          return true;
        }
        const devWs = this.devStore?.workspaces.get(workspaceId);
        if (devWs && this.devStore?.isDevModeActive()) {
          if (devWs.ownerId === actorId) return true;
          if ((devWs.type || devWs.workspaceType) === 'PERSONAL') return false;
          return this.devStore
            .getWorkspaceMembers(workspaceId)
            .some((m: any) => m.userId === actorId && m.status === 'ACTIVE');
        }
        throw dbError;
      }
    }

    // 2. Organization-scoped evaluation
    if (organizationId) {
      const organization = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        include: {
          members: {
            where: { userId: actorId, status: 'ACTIVE' },
            include: {
              role: {
                include: {
                  permissions: {
                    include: { permission: true },
                  },
                },
              },
            },
          },
        },
      });

      if (
        !organization ||
        organization.deletedAt ||
        ['DELETED', 'SUSPENDED'].includes(organization.status) ||
        (organization.status === 'ARCHIVED' &&
          permission !== PermissionKey.ORGANIZATION_RESTORE &&
          permission !== PermissionKey.ORGANIZATION_DELETE)
      ) {
        return false;
      }

      // Supreme organization ownership
      if (organization.ownerId === actorId) {
        return true;
      }

      if (OWNER_ONLY_PERMISSIONS.includes(permission as PermissionKey)) {
        return false;
      }

      // Check active organization membership
      const orgMember = organization.members?.[0];
      if (orgMember) {
        return orgMember.role.permissions.some(
          (rp: any) =>
            rp.permission.key === permission &&
            rp.granted !== false &&
            rp.scope !== PermissionScope.NO_ACCESS,
        );
      }

      return false;
    }

    return false;
  }

  /**
   * Asserts permission and throws ForbiddenException if check fails.
   */
  async assertPermission(
    actorId: string,
    permission: PermissionKey | string,
    context: AuthorizationContext,
  ): Promise<void> {
    const isAllowed = await this.can(actorId, permission, context);
    if (!isAllowed) {
      if (context.workspaceId) {
        // Prefer an actionable error when only the sign-in policy stands in the way
        await this.signInPolicy?.assertSatisfied(actorId, context.workspaceId);
        await this.explainPlanDenial(actorId, context.workspaceId, permission);
      }
      this.logger.warn(
        `Access denied for actor ${actorId} requesting ${permission} with context ${JSON.stringify(context)}`,
      );
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: `You do not have the required permission (${permission}) to perform this action.`,
        requiredPermission: permission,
        context,
      });
    }
  }

  /**
   * Asserts that the actor holds at least one of the listed permissions.
   */
  async assertAnyPermission(
    actorId: string,
    permissions: Array<PermissionKey | string>,
    context: AuthorizationContext,
  ): Promise<void> {
    for (const permission of permissions) {
      if (await this.can(actorId, permission, context)) {
        return;
      }
    }
    const primary = permissions[0] || '';
    if (context.workspaceId && primary) {
      await this.signInPolicy?.assertSatisfied(actorId, context.workspaceId);
      await this.explainPlanDenial(actorId, context.workspaceId, primary);
    }
    throw new ForbiddenException({
      code: 'PERMISSION_DENIED',
      message: `You do not have any of the required permissions (${permissions.join(', ')}) to perform this action.`,
      requiredPermissions: permissions,
      context,
    });
  }

  /**
   * Resolves the effective data visibility scope for a permission in a workspace.
   */
  async getEffectiveScope(
    actorId: string,
    permission: PermissionKey | string,
    context: AuthorizationContext,
  ): Promise<PermissionScope> {
    if (!context.workspaceId) {
      const allowed = await this.can(actorId, permission, context);
      return allowed ? PermissionScope.ALL : PermissionScope.NO_ACCESS;
    }

    const matrix = await this.resolveEffectivePermissionMatrix(actorId, context.workspaceId);
    const entry = matrix.permissions[permission];
    if (!entry || !entry.granted) {
      return PermissionScope.NO_ACCESS;
    }
    return entry.scope;
  }

  /**
   * Resolves full effective permission matrix (granted + scope + source) for a user in a workspace.
   */
  async resolveEffectivePermissionMatrix(
    actorId: string,
    workspaceId: string,
  ): Promise<EffectivePermissionMatrix> {
    const matrix = await this.computePermissionMatrix(actorId, workspaceId);
    if (await this.isLockedBySignInPolicy(actorId, workspaceId, matrix)) {
      return { ...matrix, permissions: {} };
    }
    const e = await this.entitlements?.forWorkspace(workspaceId);
    return e ? this.withinPlan(matrix, e, actorId) : matrix;
  }

  /** Tells people who belong to the workspace why a plan-based denial happened. Outsiders learn nothing. */
  private async explainPlanDenial(actorId: string, workspaceId: string, permission: string): Promise<void> {
    if (!this.entitlements) return;
    const matrix = await this.computePermissionMatrix(actorId, workspaceId);
    if (matrix.isOwner || matrix.permissions[permission]?.granted) {
      await this.entitlements.explain(workspaceId, permission, actorId);
    }
  }

  /** Session-specific, so it is evaluated after (never inside) the per-user caches. */
  private async isLockedBySignInPolicy(
    actorId: string,
    workspaceId: string,
    matrix: EffectivePermissionMatrix,
  ): Promise<boolean> {
    const grantedKeys = Object.entries(matrix.permissions || {})
      .filter(([, entry]) => entry?.granted)
      .map(([k]) => k);
    const unmet = await this.getUnmetSignInRequirements(
      actorId,
      workspaceId,
      matrix.isOwner,
      matrix.role?.key,
      matrix.allowedLoginMethods,
      grantedKeys,
    );
    return unmet.length > 0;
  }

  private async computePermissionMatrix(
    actorId: string,
    workspaceId: string,
  ): Promise<EffectivePermissionMatrix> {
    const cacheKey = `${workspaceId}:${actorId}`;
    const generation = this.cacheGeneration(workspaceId);
    const redisVers = await this.readCacheVersions(workspaceId, actorId);
    const cached = this.matrixCache.get(cacheKey);
    const cachedExpired = Boolean(
      cached?.data?.guestExpiresAt && new Date(cached.data.guestExpiresAt).getTime() <= Date.now(),
    );
    if (
      cached &&
      !cachedExpired &&
      cached.expiresAt > Date.now() &&
      (!redisVers || (cached.wsVer === redisVers.wsVer && cached.userVer === redisVers.userVer))
    ) {
      return cached.data;
    }
    if (cached && cachedExpired) {
      this.matrixCache.delete(cacheKey);
    }

    let workspace: any = null;
    try {
      workspace = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        include: {
          workspaceSettings: { select: { enabledModules: true, accessPolicy: true } },
          members: {
            where: { userId: actorId },
            include: {
              role: {
                include: {
                  permissions: {
                    include: { permission: true },
                  },
                },
              },
              permissionOverrides: {
                include: { permission: true },
              },
            },
          },
        },
      });
    } catch (err) {
      const devWs = this.devStore?.workspaces.get(workspaceId);
      if (devWs && (devWs.ownerId === actorId || this.devFallbackOrMember(devWs, actorId))) {
        workspace = { ...devWs, type: devWs.type || devWs.workspaceType || 'ORGANIZATION', members: [] };
      } else if (this.isDevFallbackGranted(actorId, workspaceId)) {
        workspace = {
          id: workspaceId,
          ownerId: actorId,
          type: workspaceId.startsWith('personal_') ? 'PERSONAL' : 'ORGANIZATION',
          status: 'ACTIVE',
          members: [],
        };
      } else if (this.devStore?.isDevModeActive() && this.devStore.isDatabaseConnectionError(err)) {
        return {
          isOwner: false,
          workspaceStatus: devWs ? 'FORBIDDEN' : 'NOT_FOUND',
          workspaceType: devWs?.type || 'ORGANIZATION',
          role: null,
          permissions: {},
        };
      } else {
        throw err;
      }
    }

    if (!workspace && this.devStore?.workspaces.get(workspaceId)) {
      const devWs = this.devStore.workspaces.get(workspaceId);
      if (devWs && devWs.ownerId === actorId) {
        workspace = { ...devWs, type: devWs.type || devWs.workspaceType || 'ORGANIZATION', members: [] };
      }
    }

    if (!workspace && this.isDevFallbackGranted(actorId, workspaceId)) {
      workspace = {
        id: workspaceId,
        ownerId: actorId,
        type: workspaceId.startsWith('personal_') ? 'PERSONAL' : 'ORGANIZATION',
        status: 'ACTIVE',
        members: [],
      };
    }

    if (!workspace || workspace.status === 'DELETED') {
      return { isOwner: false, workspaceStatus: 'NOT_FOUND', role: null, permissions: {} };
    }

    // Strict privacy for Personal Workspaces
    if ((workspace.type || '').toUpperCase() === 'PERSONAL' && workspace.ownerId !== actorId) {
      return { isOwner: false, workspaceStatus: 'FORBIDDEN', workspaceType: 'PERSONAL', role: null, permissions: {} };
    }

    const org =
      workspace.organizationId && typeof (this.prisma.organization as any)?.findUnique === 'function'
        ? await this.prisma.organization
          .findUnique({
            where: { id: workspace.organizationId },
            include: {
              members: {
                where: { userId: actorId },
                include: {
                  role: {
                    include: {
                      permissions: { include: { permission: true } },
                    },
                  },
                },
              },
            },
          })
          .catch(() => null)
        : null;

    if (org && (org.deletedAt || ['SUSPENDED', 'DELETED'].includes(org.status))) {
      return {
        isOwner: false,
        workspaceStatus: 'SUSPENDED',
        workspaceType: workspace.type || 'TEAM',
        role: null,
        permissions: {},
      };
    }

    const enabledModules = this.resolveWorkspaceEnabledModules(workspace);
    const permissions: Record<string, EffectivePermissionEntry> = {};
    const archivedOnly = new Set<string>([
      PermissionKey.WORKSPACE_RESTORE,
      PermissionKey.WORKSPACE_DELETE,
    ]);
    const membership = workspace.members?.[0];
    const computedRevision = Math.max(
      ((workspace as any).permissionRevision || 1) +
      Math.max(0, ((membership as any)?.permissionRevision || 1) - 1),
      this.revisionCounterMap.get(cacheKey) || 1,
    );

    if (workspace.status === 'SUSPENDED') {
      // The owner keeps exactly what EntitlementsService BLOCKED_ALLOWED permits (see billing, pay, read, security),
      // so a platform-suspended workspace can still settle its bill. Everyone else gets nothing.
      const suspendedOwnerKeys = [
        PermissionKey.BILLING_VIEW,
        PermissionKey.BILLING_MANAGE,
        PermissionKey.WORKSPACE_READ,
        PermissionKey.SETTINGS_SECURITY,
      ];
      if (workspace.ownerId === actorId) {
        for (const key of suspendedOwnerKeys) {
          permissions[key] = { granted: true, scope: PermissionScope.ALL, source: 'OWNER' };
        }
      }
      return {
        isOwner: false,
        workspaceStatus: 'SUSPENDED',
        workspaceType: workspace.type || 'TEAM',
        enabledModules,
        memberType: workspace.ownerId === actorId ? 'OWNER' : (membership as any)?.memberType || 'EMPLOYEE',
        memberModuleAccess: {},
        permissionRevision: computedRevision,
        role: null,
        permissions,
      };
    }

    if (workspace.status === 'ARCHIVED') {
      if (workspace.ownerId === actorId) {
        for (const key of Object.values(PermissionKey)) {
          const allowed = archivedOnly.has(key);
          permissions[key] = {
            granted: allowed,
            scope: allowed ? PermissionScope.ALL : PermissionScope.NO_ACCESS,
            source: allowed ? 'OWNER' : 'MODULE_DISABLED',
          };
        }
      }
      return {
        isOwner: workspace.ownerId === actorId,
        workspaceStatus: 'ARCHIVED',
        workspaceType: workspace.type || 'TEAM',
        enabledModules,
        memberType: workspace.ownerId === actorId ? 'OWNER' : (membership as any)?.memberType || 'EMPLOYEE',
        memberModuleAccess: {},
        permissionRevision: computedRevision,
        role: membership?.role
          ? {
            id: membership.role.id,
            key: membership.role.key,
            name: membership.role.name,
            isSystemRole: membership.role.isSystemRole,
          }
          : workspace.ownerId === actorId
            ? { id: 'system_owner', key: SystemRoleKey.OWNER, name: 'Workspace Owner', isSystemRole: true }
            : null,
        permissions,
        myWorkplaceConfig: parseMyWorkplaceConfig(workspace.workspaceSettings?.accessPolicy),
      };
    }

    if (workspace.ownerId === actorId) {
      for (const key of Object.values(PermissionKey)) {
        const modAllowed = this.isModuleAllowedForActor(key, workspace, null, true);
        permissions[key] = {
          granted: modAllowed,
          scope: modAllowed ? PermissionScope.ALL : PermissionScope.NO_ACCESS,
          source: modAllowed ? 'OWNER' : 'MODULE_DISABLED',
        };
      }
      const ownerMatrix: EffectivePermissionMatrix = {
        isOwner: true,
        workspaceStatus: workspace.status,
        workspaceType: workspace.type || 'TEAM',
        enabledModules,
        memberType: 'OWNER',
        memberModuleAccess: {},
        permissionRevision: computedRevision,
        role: membership?.role
          ? {
            id: membership.role.id,
            key: membership.role.key,
            name: membership.role.name,
            isSystemRole: membership.role.isSystemRole,
          }
          : { id: 'system_owner', key: SystemRoleKey.OWNER, name: 'Workspace Owner', isSystemRole: true },
        permissions,
        myWorkplaceConfig: parseMyWorkplaceConfig(workspace.workspaceSettings?.accessPolicy),
      };
      if (generation === this.cacheGeneration(workspaceId)) {
        this.matrixCache.set(cacheKey, {
          expiresAt: Date.now() + 15_000,
          wsVer: redisVers?.wsVer,
          userVer: redisVers?.userVer,
          data: ownerMatrix,
        });
      }
      return ownerMatrix;
    }

    if (membership) {
      const expired = this.isMembershipExpired(membership);
      if (expired && membership.status === 'ACTIVE') {
        (this.prisma.workspaceMembership as any)
          ?.update?.({ where: { id: membership.id }, data: { status: 'EXPIRED' } })
          ?.catch?.(() => null);
        this.invalidatePermissionCache(workspaceId, actorId);
      }
      if ((membership.status && membership.status !== 'ACTIVE') || expired) {
        return {
          isOwner: false,
          workspaceStatus: workspace.status,
          workspaceType: workspace.type || 'TEAM',
          enabledModules,
          memberType: (membership as any).memberType || 'GUEST',
          guestExpiresAt: (membership as any).expiresAt?.toISOString?.() || null,
          permissionRevision: computedRevision,
          role: null,
          permissions: {},
        };
      }
    }
    const orgMemberRaw = org?.members?.[0];
    if (org && org.ownerId !== actorId && orgMemberRaw && orgMemberRaw.status !== 'ACTIVE') {
      return {
        isOwner: false,
        workspaceStatus: workspace.status,
        workspaceType: workspace.type || 'TEAM',
        enabledModules,
        role: null,
        permissions: {},
      };
    }

    if (membership?.role) {
      for (const rp of membership.role.permissions as any[]) {
        const key = rp.permission?.key;
        if (!key || OWNER_ONLY_PERMISSIONS.includes(key as PermissionKey)) continue;
        const granted = rp.granted !== false && rp.scope !== PermissionScope.NO_ACCESS;
        const scope =
          (rp.scope as PermissionScope) ||
          getDefaultRolePermissionScope(membership.role.key, key);
        if (granted) {
          permissions[key] = {
            granted: true,
            scope,
            source: 'ROLE',
          };
        }
      }
    }

    // Team access policy: sections an administrator opened or closed for this role
    for (const key of SECTION_PERMISSIONS) {
      const decision = this.teamDecision(workspace, membership, key);
      if (decision === false) delete permissions[key];
      else if (decision === true && !permissions[key]) {
        permissions[key] = {
          granted: true,
          scope: getDefaultRolePermissionScope(membership!.role.key, key),
          source: 'ROLE',
        };
      }
    }

    // Organization inheritance for active org-linked non-PRIVATE workspaces (explicit capability set only)
    if (
      org &&
      !org.deletedAt &&
      org.status === 'ACTIVE' &&
      (workspace.type || '').toUpperCase() !== 'PERSONAL' &&
      (Boolean(membership) || workspace.visibility !== 'PRIVATE')
    ) {
      if (org.ownerId === actorId) {
        for (const key of ORG_INHERITED_WORKSPACE_CAPABILITIES) {
          if (!permissions[key]) {
            permissions[key] = {
              granted: true,
              scope: PermissionScope.ALL,
              source: 'ORG_INHERITED',
            };
          }
        }
      } else if (orgMemberRaw?.status === 'ACTIVE' && orgMemberRaw.role) {
        const fullOrgRole = isFullAccessRole(orgMemberRaw.role.key);
        for (const rp of orgMemberRaw.role.permissions as any[]) {
          const key = rp.permission?.key;
          if (!key || !ORG_INHERITED_WORKSPACE_CAPABILITY_SET.has(key) || OWNER_ONLY_PERMISSIONS.includes(key as PermissionKey)) {
            continue;
          }
          if (!fullOrgRole && this.teamDecision(workspace, membership, key) === false) continue;
          const granted = rp.granted !== false && rp.scope !== PermissionScope.NO_ACCESS;
          if (granted && !permissions[key]) {
            permissions[key] = {
              granted: true,
              scope:
                (rp.scope as PermissionScope) ||
                getDefaultRolePermissionScope(orgMemberRaw.role.key, key),
              source: 'ORG_INHERITED',
            };
          }
        }
      }
    }

    // Apply explicit member permission overrides (DENY takes precedence)
    const overrides = (membership as any)?.permissionOverrides as
      | Array<{ effect: string; scope: string; permission: { key: string } }>
      | undefined;

    if (overrides) {
      for (const ov of overrides) {
        const key = ov.permission?.key;
        if (!key) continue;
        if (ov.effect === 'DENY') {
          permissions[key] = {
            granted: false,
            scope: PermissionScope.NO_ACCESS,
            source: 'OVERRIDE_DENY',
          };
        } else if (
          ov.effect === 'ALLOW' &&
          !OWNER_ONLY_PERMISSIONS.includes(key as PermissionKey)
        ) {
          const scope = (ov.scope as PermissionScope) || PermissionScope.ALL;
          permissions[key] = {
            granted: scope !== PermissionScope.NO_ACCESS,
            scope,
            source: 'OVERRIDE_ALLOW',
          };
        }
      }
    }

    // Enforce workspace enabled modules, per-member moduleAccess & external/client portal isolation
    const isClientMember = isClientMemberType((membership as any)?.memberType);
    const CLIENT_PORTAL_SAFE_KEYS = new Set<string>([
      PermissionKey.WORKSPACE_READ,
      PermissionKey.DASHBOARD_VIEW,
      PermissionKey.PROJECT_READ,
      PermissionKey.FOLDER_READ,
      PermissionKey.TASK_LIST_READ,
      PermissionKey.TASK_READ,
      PermissionKey.COMMENT_READ,
      PermissionKey.COMMENT_CREATE,
      PermissionKey.ATTACHMENT_READ,
      PermissionKey.ATTACHMENT_CREATE,
      PermissionKey.APPROVAL_READ,
      PermissionKey.APPROVAL_DECIDE,
      PermissionKey.NOTIFICATIONS_VIEW,
    ]);

    const isGuestMember =
      isScopedMemberType((membership as any)?.memberType) ||
      ['GUEST', 'PROJECT_COLLABORATOR'].includes(String(membership?.role?.key || '').toUpperCase());
    const selfServicePermissions: Record<string, EffectivePermissionEntry> = {};

    for (const key of Object.keys(permissions)) {
      if (key === PermissionKey.PERSONAL_BILLING_MANAGE) {
        permissions[key] = {
          granted: false,
          scope: PermissionScope.NO_ACCESS,
          source: 'OVERRIDE_DENY',
        };
        continue;
      }
      if (isClientMember && !CLIENT_PORTAL_SAFE_KEYS.has(key)) {
        permissions[key] = {
          granted: false,
          scope: PermissionScope.NO_ACCESS,
          source: 'OVERRIDE_DENY',
        };
        continue;
      }
      // A client never sees internal records through a wide role scope; shared work comes from the client portal
      if (
        isClientMember &&
        permissions[key].granted &&
        /^(task|project|task_list|folder|comment|attachment|approval)\./.test(key) &&
        permissions[key].scope !== PermissionScope.OWN
      ) {
        permissions[key] = { ...permissions[key], scope: PermissionScope.ASSIGNED };
      }
      if (isGuestMember && key.startsWith('workplace.')) {
        permissions[key] = {
          granted: false,
          scope: PermissionScope.NO_ACCESS,
          source: 'OVERRIDE_DENY',
        };
        continue;
      }
      if (
        permissions[key].granted &&
        !isGuestMember &&
        HRMS_SELF_SERVICE_PERMISSION_KEYS.has(key) &&
        this.isModuleAllowedForActor(key, workspace, null, true)
      ) {
        selfServicePermissions[key] = { ...permissions[key] };
      }
      if (permissions[key].granted && !this.isModuleAllowedForActor(key, workspace, membership, false)) {
        permissions[key] = {
          granted: false,
          scope: PermissionScope.NO_ACCESS,
          source: 'MODULE_DISABLED',
        };
      }
    }

    const result: EffectivePermissionMatrix = {
      isOwner: false,
      workspaceStatus: workspace.status,
      workspaceType: workspace.type || 'TEAM',
      enabledModules,
      memberType: (membership as any)?.memberType || 'EMPLOYEE',
      allowedLoginMethods: (membership as any)?.allowedLoginMethods || null,
      memberModuleAccess: this.parseJsonRecord((membership as any)?.moduleAccess),
      scopedProjectIds: this.parseJsonArray((membership as any)?.scopedProjectIds) || [],
      scopedTaskIds: this.parseJsonArray((membership as any)?.scopedTaskIds) || [],
      guestExpiresAt: (membership as any)?.expiresAt?.toISOString?.() || null,
      permissionRevision: computedRevision,
      role: membership?.role
        ? {
          id: membership.role.id,
          key: membership.role.key,
          name: membership.role.name,
          isSystemRole: membership.role.isSystemRole,
        }
        : null,
      permissions,
      selfServicePermissions,
      myWorkplaceConfig: parseMyWorkplaceConfig(workspace.workspaceSettings?.accessPolicy),
    };

    if (generation === this.cacheGeneration(workspaceId)) {
      const accessEnds = (membership as any)?.expiresAt ? new Date((membership as any).expiresAt).getTime() : Infinity;
      this.matrixCache.set(cacheKey, {
        expiresAt: Math.min(Date.now() + 15_000, accessEnds),
        wsVer: redisVers?.wsVer,
        userVer: redisVers?.userVer,
        data: result,
      });
    }
    return result;
  }

  private devFallbackOrMember(devWs: any, actorId: string): boolean {
    if (!devWs || devWs.type === 'PERSONAL' && devWs.ownerId !== actorId) return false;
    return this.isDevFallbackGranted(actorId, devWs.id);
  }

  /**
   * Retrieves all effective permissions for an actor in a given context.
   */
  async getUserEffectivePermissions(
    actorId: string,
    context: AuthorizationContext,
  ): Promise<string[]> {
    const { organizationId, workspaceId } = context;

    if (workspaceId) {
      const matrix = await this.resolveEffectivePermissionMatrix(actorId, workspaceId);
      return Object.entries(matrix.permissions)
        .filter(([, entry]) => entry.granted)
        .map(([key]) => key);
    }

    const permissions = new Set<string>();
    if (organizationId) {
      const org = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        include: {
          members: {
            where: { userId: actorId, status: 'ACTIVE' },
            include: {
              role: {
                include: {
                  permissions: { include: { permission: true } },
                },
              },
            },
          },
        },
      });

      if (org && !org.deletedAt && !['DELETED', 'SUSPENDED'].includes(org.status)) {
        if (org.ownerId === actorId) {
          return Object.values(PermissionKey);
        }
        org.members[0]?.role.permissions.forEach((rp: any) => {
          if (
            rp.granted !== false &&
            rp.scope !== PermissionScope.NO_ACCESS &&
            !OWNER_ONLY_PERMISSIONS.includes(rp.permission.key as PermissionKey)
          ) {
            permissions.add(rp.permission.key);
          }
        });
      }
    }

    return Array.from(permissions);
  }

  /**
   * Validates delegation ceiling: ensures an administrator cannot assign or create a role
   * granting permissions or scopes that the administrator themselves does not possess.
   */
  async validateDelegationCeiling(
    actorId: string,
    targetRoleId: string,
    context: AuthorizationContext,
  ): Promise<void> {
    let targetRole: any = null;
    try {
      targetRole = await this.prisma.role.findUnique({
        where: { id: targetRoleId },
        include: {
          permissions: {
            include: { permission: true },
          },
        },
      });
    } catch (err) {
      if (!this.devStore?.isDatabaseConnectionError(err) || !this.devStore?.isDevModeActive()) {
        throw err;
      }
    }

    if (!targetRole && targetRoleId.startsWith('dev_role_') && this.devStore?.isDevModeActive()) {
      targetRole = {
        id: targetRoleId,
        key: targetRoleId.replace(/^dev_role_/, '').toUpperCase(),
        scope: context.workspaceId ? 'WORKSPACE' : 'ORGANIZATION',
        permissions: [],
      };
    }

    if (!targetRole) {
      throw new NotFoundException({
        code: 'ROLE_NOT_FOUND',
        message: 'The requested role does not exist.',
      });
    }

    if (context.workspaceId && targetRole.scope !== 'WORKSPACE') {
      throw new ForbiddenException({
        code: 'ROLE_SCOPE_MISMATCH',
        message: 'Cannot assign an organization-scoped role to a workspace member.',
      });
    }

    if (context.organizationId && targetRole.scope !== 'ORGANIZATION') {
      throw new ForbiddenException({
        code: 'ROLE_SCOPE_MISMATCH',
        message: 'Cannot assign a workspace-scoped role to an organization member.',
      });
    }

    if (
      (context.workspaceId && targetRole.workspaceId && targetRole.workspaceId !== context.workspaceId) ||
      (context.organizationId &&
        targetRole.organizationId &&
        targetRole.organizationId !== context.organizationId)
    ) {
      throw new BadRequestException({
        code: context.workspaceId ? 'INVALID_WORKSPACE_REFERENCE' : 'INVALID_ORGANIZATION_REFERENCE',
        message: 'The selected role belongs to another workspace or organization.',
      });
    }

    if (targetRole.key === SystemRoleKey.OWNER) {
      throw new ForbiddenException({
        code: 'OWNER_ROLE_PROTECTED',
        message: 'The Owner role cannot be directly assigned. Use ownership transfer instead.',
      });
    }

    const items = (targetRole.permissions as any[]).map((rp) => ({
      key: rp.permission.key as string,
      scope: (rp.scope as PermissionScope) || PermissionScope.ALL,
      granted: rp.granted !== false,
    }));
    if (context.workspaceId) {
      await this.assertCanDelegatePermissions(actorId, context.workspaceId, items);
    } else if (context.organizationId) {
      await this.assertCanDelegateOrganizationPermissions(actorId, context.organizationId, items);
    } else {
      throw new ForbiddenException({
        code: 'PERMISSION_DELEGATION_DENIED',
        message: 'A workspace or organization is required to assign a role.',
      });
    }
  }

  /**
   * The one delegation rule (PHX-013): a person can pass on only what they hold, at most as widely as they hold
   * it. Denied items grant nothing and are always allowed. A scope that is left out means ALL. `held` returns
   * the actor's own scope, or null when they do not hold the permission.
   */
  private assertWithinCeiling(
    items: Array<{ key: string; scope?: PermissionScope; granted?: boolean }>,
    held: (key: string) => PermissionScope | null,
  ): void {
    for (const item of items) {
      const scope = item.scope || PermissionScope.ALL;
      if (item.granted === false || scope === PermissionScope.NO_ACCESS) continue;
      if (OWNER_ONLY_PERMISSIONS.includes(item.key as PermissionKey)) {
        throw new ForbiddenException({
          code: 'OWNER_ONLY_PERMISSION_PROTECTED',
          message: `Only the owner can hold or grant '${item.key}'.`,
        });
      }
      const own = held(item.key);
      if (!own || own === PermissionScope.NO_ACCESS) {
        throw new ForbiddenException({
          code: 'PERMISSION_DELEGATION_DENIED',
          message: `You cannot grant permission '${item.key}' because you do not hold it yourself.`,
        });
      }
      if (!canDelegatePermissionScope(own, scope)) {
        throw new ForbiddenException({
          code: 'SCOPE_DELEGATION_DENIED',
          message: `You cannot grant scope '${scope}' for '${item.key}' beyond your own scope '${own}'.`,
        });
      }
    }
  }

  /** Delegation ceiling for organization roles. */
  async assertCanDelegateOrganizationPermissions(
    actorId: string,
    organizationId: string,
    items: Array<{ key: string; scope?: PermissionScope; granted?: boolean }>,
  ): Promise<void> {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      include: {
        members: {
          where: { userId: actorId, status: 'ACTIVE' },
          include: { role: { include: { permissions: { include: { permission: true } } } } },
        },
      },
    });
    const active = org && !org.deletedAt && !['DELETED', 'SUSPENDED'].includes(org.status);
    if (active && org.ownerId === actorId) return;
    const own = new Map<string, PermissionScope>();
    for (const rp of (active ? org.members?.[0]?.role?.permissions : []) || []) {
      if (rp.granted !== false) {
        own.set(rp.permission.key, (rp.scope as PermissionScope) || PermissionScope.ALL);
      }
    }
    this.assertWithinCeiling(items, (key) => own.get(key) || null);
  }

  /**
   * Validates delegation ceiling for arbitrary permission + scope grants (custom roles / overrides).
   */
  async assertCanDelegatePermissions(
    actorId: string,
    workspaceId: string,
    items: Array<{ key: string; scope?: PermissionScope; granted?: boolean }>,
  ): Promise<void> {
    let ws: any = null;
    try {
      ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId } });
    } catch (err) {
      if (!this.devStore?.isDatabaseConnectionError(err) || !this.devStore?.isDevModeActive()) {
        throw err;
      }
    }
    if (!ws && this.devStore?.isDevModeActive()) {
      ws = this.devStore.workspaces.get(workspaceId) || null;
    }
    if (ws?.ownerId === actorId) return;

    const matrix = await this.resolveEffectivePermissionMatrix(actorId, workspaceId);
    this.assertWithinCeiling(items, (key) => {
      const entry = matrix.permissions[key];
      return entry?.granted ? entry.scope : null;
    });
  }

  /**
   * Resolves system role ID by key and scope.
   */
  async getSystemRoleId(
    key: SystemRoleKey | string,
    scope: 'ORGANIZATION' | 'WORKSPACE',
  ): Promise<string> {
    let role: any = null;
    try {
      role = await this.prisma.role.findFirst({
        where: {
          key,
          scope,
          isSystemRole: true,
          organizationId: null,
          workspaceId: null,
        },
      });
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err) && this.devStore?.isDevModeActive()) {
        return `dev_role_${String(key).toLowerCase()}`;
      }
      throw err;
    }

    if (!role) {
      if (this.devStore?.isDevModeActive() && !this.prisma) {
        return `dev_role_${String(key).toLowerCase()}`;
      }
      throw new NotFoundException({
        code: 'SYSTEM_ROLE_NOT_FOUND',
        message: `System role ${key} for scope ${scope} not found. Please verify seeding.`,
      });
    }

    return role.id;
  }

  /**
   * Resolves the authoritative security, responsibility, module, and scope context
   * for an authenticated actor inside a specific workspace.
   */
  async getSecurityContext(actorId: string, workspaceId: string): Promise<UserWorkspaceSecurityContext> {
    return this.resolveUserSecurityContext(actorId, workspaceId);
  }

  async resolveUserSecurityContext(
    actorId: string,
    workspaceId: string,
  ): Promise<UserWorkspaceSecurityContext> {
    const ctx = await this.computeUserSecurityContext(actorId, workspaceId);
    if (!(await this.isLockedBySignInPolicy(actorId, workspaceId, ctx.permissionMatrix))) return ctx;
    const emptyFeatures = Object.fromEntries(
      Object.keys(DEFAULT_MY_WORKPLACE_CONFIG.features).map((k) => [k, false]),
    ) as Record<MyWorkplaceFeatureKey, boolean>;
    return {
      ...ctx,
      effectivePermissions: [],
      workplacePermissions: [],
      permissionScopes: {},
      myWorkplace: { available: false, features: emptyFeatures },
      permissionMatrix: { ...ctx.permissionMatrix, permissions: {}, selfServicePermissions: {} },
    };
  }

  private async computeUserSecurityContext(
    actorId: string,
    workspaceId: string,
  ): Promise<UserWorkspaceSecurityContext> {
    const revKey = `${workspaceId}:${actorId}`;
    const generation = this.cacheGeneration(workspaceId);
    const redisVers = await this.readCacheVersions(workspaceId, actorId);
    const cachedCtx = this.secCtxCache.get(revKey);
    const cachedCtxExpired = Boolean(
      (cachedCtx?.data?.guestAccess?.expiresAt &&
        new Date(cachedCtx.data.guestAccess.expiresAt).getTime() <= Date.now()) ||
        (cachedCtx?.data?.permissionMatrix?.guestExpiresAt &&
          new Date(cachedCtx.data.permissionMatrix.guestExpiresAt).getTime() <= Date.now()),
    );
    if (
      cachedCtx &&
      !cachedCtxExpired &&
      cachedCtx.expiresAt > Date.now() &&
      (!redisVers || (cachedCtx.wsVer === redisVers.wsVer && cachedCtx.userVer === redisVers.userVer))
    ) {
      return cachedCtx.data;
    }
    if (cachedCtx && cachedCtxExpired) {
      this.secCtxCache.delete(revKey);
    }

    const raw = await this.computePermissionMatrix(actorId, workspaceId);
    const plan = await this.entitlements?.forWorkspace(workspaceId);
    // Dashboards, search, and navigation are built from this context
    const matrix = plan ? this.withinPlan(raw, plan, actorId) : raw;
    const memRev = this.revisionCounterMap.get(revKey) || this.revisionCounterMap.get(workspaceId) || 1;

    if (matrix.workspaceStatus === 'NOT_FOUND' || matrix.workspaceStatus === 'FORBIDDEN') {
      return {
        userId: actorId,
        workspaceId,
        workspaceName: '',
        workspaceType: matrix.workspaceType || 'UNKNOWN',
        workspaceStatus: matrix.workspaceStatus,
        workspaceLogoUrl: null,
        timezone: 'UTC',
        membershipId: null,
        membershipStatus: matrix.workspaceStatus === 'FORBIDDEN' ? 'FORBIDDEN' : 'NONE',
        isOwner: false,
        memberType: 'NONE',
        role: null,
        workspaceRoles: [],
        employeeId: null,
        designation: null,
        departmentIds: [],
        managedDepartmentIds: [],
        managedTeamScope: [],
        projectAccess: [],
        clientAccess: [],
        guestAccess: {
          isGuest: false,
          scopedProjectIds: [],
          scopedTaskIds: [],
          expiresAt: null,
        },
        enabledModules: [],
        memberModuleAccess: {},
        effectivePermissions: [],
        permissionScopes: {},
        permissionRevision: memRev,
        permissionMatrix: matrix,
      };
    }

    let workspaceRow: any = null;
    let membershipRow: any = null;
    let employeeRow: any = null;
    let deptMemberships: any[] = [];
    let managedDepts: any[] = [];
    let directReports: any[] = [];
    let projectMemberships: any[] = [];
    let clientAccessRows: any[] = [];

    try {
      const p = this.prisma as any;
      [
        workspaceRow,
        membershipRow,
        employeeRow,
        deptMemberships,
        managedDepts,
        directReports,
        projectMemberships,
        clientAccessRows,
      ] = await Promise.all([
        typeof p.workspace?.findUnique === 'function'
          ? p.workspace
            .findUnique({
              where: { id: workspaceId },
              select: {
                id: true,
                name: true,
                type: true,
                status: true,
                logoUrl: true,
                timezone: true,
                permissionRevision: true,
              },
            })
            .catch(() => null)
          : null,
        typeof p.workspaceMembership?.findFirst === 'function'
          ? p.workspaceMembership
            .findFirst({
              where: { workspaceId, userId: actorId },
              select: {
                id: true,
                status: true,
                memberType: true,
                departmentId: true,
                designation: true,
                permissionRevision: true,
                expiresAt: true,
                scopedProjectIds: true,
                scopedTaskIds: true,
                role: { select: { id: true, key: true, name: true, isSystemRole: true } },
              },
            })
            .catch(() => null)
          : null,
        typeof p.employee?.findFirst === 'function'
          ? p.employee
            .findFirst({
              where: { workspaceId, userId: actorId, deletedAt: null },
              select: { id: true, designation: true, departmentId: true },
            })
            .catch(() => null)
          : null,
        typeof p.departmentMember?.findMany === 'function'
          ? p.departmentMember
            .findMany({
              where: { userId: actorId, department: { workspaceId, deletedAt: null } },
              select: { departmentId: true, departmentRole: true },
            })
            .catch(() => [])
          : [],
        typeof p.department?.findMany === 'function'
          ? p.department
            .findMany({
              where: { workspaceId, managerId: actorId, deletedAt: null },
              select: { id: true },
            })
            .catch(() => [])
          : [],
        typeof p.employee?.findMany === 'function'
          ? p.employee
            .findMany({
              where: { workspaceId, reportingManagerId: actorId, deletedAt: null },
              select: { userId: true },
            })
            .catch(() => [])
          : [],
        typeof p.projectMember?.findMany === 'function'
          ? p.projectMember
            .findMany({
              where: { workspaceId, userId: actorId, project: { deletedAt: null } },
              select: { projectId: true, role: true, project: { select: { name: true } } },
            })
            .catch(() => [])
          : [],
        typeof p.projectClient?.findMany === 'function'
          ? p.projectClient
            .findMany({
              where: { workspaceId, userId: actorId, status: 'ACTIVE' },
              select: { projectId: true, clientId: true, projectRole: true },
            })
            .catch(() => [])
          : [],
      ]);
    } catch {
      // Fall back below
    }

    if (!workspaceRow && this.devStore?.isDevModeActive()) {
      const devWs = this.devStore.workspaces.get(workspaceId);
      if (devWs) {
        workspaceRow = devWs;
      }
      const devMem = this.devStore
        .getWorkspaceMembers(workspaceId)
        .find((m: any) => m.userId === actorId);
      if (devMem && !membershipRow) {
        membershipRow = devMem;
      }
      for (const [deptId, list] of this.devStore.departmentMembers.entries()) {
        const dept = this.devStore.departments.get(deptId);
        if (dept && dept.workspaceId === workspaceId && !dept.deletedAt) {
          const hit = (list || []).find((m: any) => m.userId === actorId);
          if (hit) deptMemberships.push({ departmentId: deptId, departmentRole: hit.departmentRole || hit.role });
          if (dept.managerId === actorId) managedDepts.push({ id: deptId });
        }
      }
      for (const [projId, list] of this.devStore.projectMembers.entries()) {
        const proj = this.devStore.projects.get(projId);
        if (proj && proj.workspaceId === workspaceId && !proj.deletedAt) {
          const hit = (list || []).find((m: any) => m.userId === actorId);
          if (hit) {
            projectMemberships.push({
              projectId: projId,
              role: hit.role || 'MEMBER',
              project: { name: proj.name },
            });
          }
        }
      }
    }

    const [deptHierarchy, reportSubtree, ledTeam] = await Promise.all([
      resolveManagedAndMemberDepartmentIds(this.prisma, workspaceId, actorId, this.devStore).catch(() => null),
      resolvePrimaryReportSubtreeUserIds(this.prisma, workspaceId, actorId, this.devStore).catch(() => null),
      resolveLedWorkspaceTeamMemberIds(this.prisma, workspaceId, actorId, this.devStore).catch(() => null),
    ]);

    const departmentSet = new Set<string>(deptHierarchy?.memberDepartmentIds || []);
    if (employeeRow?.departmentId) departmentSet.add(employeeRow.departmentId);
    if (membershipRow?.departmentId) departmentSet.add(membershipRow.departmentId);
    for (const dm of deptMemberships || []) {
      if (dm?.departmentId) departmentSet.add(dm.departmentId);
    }

    const managedDeptSet = new Set<string>(deptHierarchy?.managedDepartmentIds || []);
    for (const d of managedDepts || []) {
      if (d?.id) managedDeptSet.add(d.id);
    }
    for (const dm of deptMemberships || []) {
      const dr = String(dm?.departmentRole || '').toUpperCase();
      if (dm?.departmentId && ['HEAD', 'MANAGER', 'LEAD'].includes(dr)) {
        managedDeptSet.add(dm.departmentId);
      }
    }

    const teamScopeSet = new Set<string>([
      ...(reportSubtree?.allSubtreeUserIds || []),
      ...(ledTeam?.memberUserIds || []),
    ]);
    for (const r of directReports || []) {
      if (r?.userId) teamScopeSet.add(r.userId);
    }

    const effectivePermissions: string[] = [];
    const permissionScopes: Record<string, string> = {};
    for (const [key, entry] of Object.entries(matrix.permissions || {})) {
      if (entry?.granted) {
        effectivePermissions.push(key);
        permissionScopes[key] = entry.scope;
      }
    }

    const roleSummary = matrix.role || membershipRow?.role || null;
    const wsRev = Number(workspaceRow?.permissionRevision || 1);
    const memDbRev = Number(membershipRow?.permissionRevision || 1);
    const dbRev = Math.max(wsRev, wsRev + Math.max(0, memDbRev - 1));
    const permissionRevision = Math.max(memRev, dbRev, Number(matrix.permissionRevision || 1));

    const memberType = matrix.memberType || membershipRow?.memberType || (matrix.isOwner ? 'OWNER' : 'EMPLOYEE');
    const isGuest =
      isScopedMemberType(memberType) ||
      ['GUEST', 'PROJECT_COLLABORATOR'].includes((roleSummary?.key || '').toUpperCase());
    const isClient = ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(memberType.toUpperCase());
    const wsType = (matrix.workspaceType || workspaceRow?.type || workspaceRow?.workspaceType || 'TEAM').toUpperCase();
    const wsStatus = (matrix.workspaceStatus || workspaceRow?.status || 'ACTIVE').toUpperCase();
    const isPersonal = wsType === 'PERSONAL';
    const isArchived = wsStatus === 'ARCHIVED';
    const memberModuleAccess = matrix.memberModuleAccess || {};
    const enabledModulesList = matrix.enabledModules || [];

    const entitlementState = this.entitlements
      ? await this.entitlements.forWorkspace(workspaceId).catch(() => null)
      : null;
    const unmetReqs = await this.getUnmetSignInRequirements(
      actorId,
      workspaceId,
      Boolean(matrix.isOwner),
      roleSummary?.key,
      matrix.allowedLoginMethods,
    ).catch(() => [] as PolicyRequirement[]);

    const ORGANIZATIONAL_MODULES = new Set([
      'employees',
      'departments',
      'clients',
      'approvals',
      'automation',
      'attendance',
      'leave',
      'hrms',
      'integrations',
      'billing',
    ]);
    const GUEST_RESTRICTED_MODULES = new Set([
      'employees',
      'departments',
      'clients',
      'approvals',
      'automation',
      'attendance',
      'leave',
      'hrms',
      'integrations',
      'billing',
    ]);
    const CLIENT_ALLOWED_MODULES = new Set(['tasks', 'projects', 'approvals']);

    const moduleAvailability: Record<string, ModuleAvailabilityEntry> = {};
    const capabilityDenialReasons: Record<string, string> = {};
    const restrictionReasonSet = new Set<string>();
    if (isPersonal) restrictionReasonSet.add('PERSONAL_WORKSPACE');
    if (isArchived) restrictionReasonSet.add('ARCHIVED_WORKSPACE');
    if (isGuest) restrictionReasonSet.add('GUEST_SCOPED');
    if (isClient) restrictionReasonSet.add('CLIENT_ISOLATED');
    if (unmetReqs.length > 0) restrictionReasonSet.add('SIGN_IN_POLICY_UNMET');
    if (entitlementState?.access === 'READ_ONLY') restrictionReasonSet.add('SUBSCRIPTION_READ_ONLY');
    if (entitlementState?.access === 'BLOCKED') restrictionReasonSet.add('SUBSCRIPTION_BLOCKED');

    for (const mod of ALL_WORKSPACE_MODULES) {
      const workspaceEnabled = enabledModulesList.includes(mod) || ALWAYS_ALLOWED_MODULES.includes(mod);
      const memberAllowed = Boolean(matrix.isOwner) || memberModuleAccess[mod] !== false;
      const planEntitled = !entitlementState || ALWAYS_ALLOWED_MODULES.includes(mod) || entitlementState.modules.has(mod);
      const seatAssigned =
        !entitlementState ||
        ALWAYS_ALLOWED_MODULES.includes(mod) ||
        this.entitlements!.hasSeatFor(entitlementState, mod, actorId);

      let reasonCode: string | null = null;
      if (isArchived) {
        reasonCode = 'ARCHIVED_WORKSPACE';
      } else if (isPersonal && ORGANIZATIONAL_MODULES.has(mod)) {
        reasonCode = 'PERSONAL_EXCLUDED';
      } else if (isClient && !CLIENT_ALLOWED_MODULES.has(mod)) {
        reasonCode = 'CLIENT_RESTRICTED';
      } else if (isGuest && GUEST_RESTRICTED_MODULES.has(mod)) {
        reasonCode = 'GUEST_RESTRICTED';
      } else if (entitlementState?.access === 'BLOCKED') {
        reasonCode = 'SUBSCRIPTION_SUSPENDED';
      } else if (!planEntitled) {
        reasonCode = entitlementState?.denied?.[mod] || 'NOT_IN_PLAN';
      } else if (!seatAssigned) {
        reasonCode = 'SEAT_REQUIRED';
      } else if (!workspaceEnabled) {
        reasonCode = 'MODULE_DISABLED';
      } else if (!memberAllowed) {
        reasonCode = 'MEMBER_MODULE_REVOKED';
      }

      const available = reasonCode === null;
      moduleAvailability[mod] = {
        available,
        workspaceEnabled,
        planEntitled,
        seatAssigned,
        memberAllowed,
        reasonCode,
      };
      if (!available && reasonCode) {
        capabilityDenialReasons[`module.${mod}`] = reasonCode;
      }
    }

    if (unmetReqs.length > 0) {
      capabilityDenialReasons.workspace = 'SIGN_IN_POLICY_UNMET';
    } else if (isArchived) {
      capabilityDenialReasons.workspace = 'ARCHIVED_WORKSPACE';
    }
    if (!matrix.permissions[PermissionKey.HRMS_VIEW]?.granted) {
      capabilityDenialReasons.hrms = moduleAvailability.hrms?.reasonCode || 'PERMISSION_DENIED';
    }
    if (!matrix.permissions[PermissionKey.ATTENDANCE_VIEW]?.granted) {
      capabilityDenialReasons.attendance = moduleAvailability.attendance?.reasonCode || 'PERMISSION_DENIED';
    }

    const resolved: UserWorkspaceSecurityContext = {
      userId: actorId,
      workspaceId,
      workspaceName: workspaceRow?.name || '',
      workspaceType: matrix.workspaceType || workspaceRow?.type || workspaceRow?.workspaceType || 'TEAM',
      workspaceStatus: matrix.workspaceStatus || workspaceRow?.status || 'ACTIVE',
      workspaceLogoUrl: workspaceRow?.logoUrl || null,
      timezone: workspaceRow?.timezone || 'UTC',
      membershipId: membershipRow?.id || null,
      membershipStatus: membershipRow?.status || (matrix.isOwner ? 'ACTIVE' : 'NONE'),
      isOwner: Boolean(matrix.isOwner),
      memberType,
      role: roleSummary,
      workspaceRoles: roleSummary ? [roleSummary] : [],
      employeeId: employeeRow?.id || null,
      designation: employeeRow?.designation || membershipRow?.designation || null,
      departmentIds: Array.from(departmentSet),
      managedDepartmentIds: Array.from(managedDeptSet),
      managedTeamScope: Array.from(teamScopeSet),
      projectAccess: (projectMemberships || []).map((pm: any) => ({
        projectId: pm.projectId,
        projectName: pm.project?.name,
        role: pm.role || 'MEMBER',
      })),
      clientAccess: (clientAccessRows || []).map((ca: any) => ({
        projectId: ca.projectId,
        clientId: ca.clientId,
        projectRole: ca.projectRole || 'EXTERNAL_CLIENT',
      })),
      guestAccess: {
        isGuest,
        scopedProjectIds: matrix.scopedProjectIds || [],
        scopedTaskIds: matrix.scopedTaskIds || [],
        expiresAt: matrix.guestExpiresAt || null,
      },
      enabledModules: matrix.enabledModules || [],
      memberModuleAccess,
      moduleAvailability,
      featureEntitlements: {
        planCode: entitlementState?.planCode || null,
        status: entitlementState?.status || null,
        access: entitlementState?.access || 'FULL',
        features: entitlementState ? Array.from(entitlementState.modules) : enabledModulesList,
        deniedFeatures: entitlementState?.denied || {},
      },
      accessRestrictions: {
        workspaceStatus: wsStatus,
        subscriptionAccess: entitlementState?.access || 'FULL',
        isPersonal,
        isGuest,
        isClient,
        isArchived,
        scopedProjectIds: matrix.scopedProjectIds || [],
        scopedTaskIds: matrix.scopedTaskIds || [],
        unmetSignInRequirements: unmetReqs.map((r) => String(r)),
        reasonCodes: Array.from(restrictionReasonSet),
      },
      capabilityDenialReasons,
      effectivePermissions,
      workplacePermissions: Array.from(
        new Set([
          ...effectivePermissions,
          ...Object.entries(matrix.selfServicePermissions || {})
            .filter(([, entry]) => entry?.granted)
            .map(([k]) => k),
        ]),
      ),
      permissionScopes,
      myWorkplaceConfig: matrix.myWorkplaceConfig || DEFAULT_MY_WORKPLACE_CONFIG,
      myWorkplace: await (async () => {
        const workplacePerms = Array.from(
          new Set([
            ...effectivePermissions,
            ...Object.entries(matrix.selfServicePermissions || {})
              .filter(([, entry]) => entry?.granted)
              .map(([k]) => k),
          ]),
        );
        const hrmsToggleRow =
          typeof (this.prisma as any).hrmsWorkspaceSettings?.findUnique === 'function'
            ? await (this.prisma as any).hrmsWorkspaceSettings
              .findUnique({
                where: { workspaceId },
                select: { workspaceFeatureToggles: true },
              })
              .catch(() => null)
            : null;
        const hrmsWorkspaceToggles = (hrmsToggleRow?.workspaceFeatureToggles as Record<string, boolean> | null) || null;
        const cfg = matrix.myWorkplaceConfig || DEFAULT_MY_WORKPLACE_CONFIG;
        const res = resolveMyWorkplaceFeatures({
          workspaceType: matrix.workspaceType || workspaceRow?.type || workspaceRow?.workspaceType || 'TEAM',
          workspaceStatus: wsStatus,
          subscriptionAccess: entitlementState?.access || 'FULL',
          isOwner: Boolean(matrix.isOwner),
          memberType,
          enabledModules: matrix.enabledModules || [],
          memberModuleAccess,
          effectivePermissions,
          workplacePermissions: workplacePerms,
          entitledFeatures: entitlementState ? Array.from(entitlementState.modules) : enabledModulesList,
          config: cfg,
          hrmsWorkspaceToggles,
        });
        return {
          available: res.workplaceAvailable,
          features: res.features,
          hrmsWorkspaceToggles,
        };
      })(),
      permissionRevision,
      permissionMatrix: {
        ...matrix,
        permissionRevision,
      },
    };
    // Changed while it was being built: give this answer once, but do not keep it
    if (generation !== this.cacheGeneration(workspaceId)) return resolved;
    const accessEnds = matrix.guestExpiresAt
      ? new Date(matrix.guestExpiresAt).getTime()
      : Infinity;
    this.secCtxCache.set(revKey, {
      expiresAt: Math.min(Date.now() + this.SEC_CTX_TTL_MS, accessEnds),
      wsVer: redisVers?.wsVer,
      userVer: redisVers?.userVer,
      data: resolved,
    });
    if (this.secCtxCache.size > 1000) {
      const oldest = this.secCtxCache.keys().next().value;
      if (oldest) this.secCtxCache.delete(oldest);
    }
    return resolved;
  }
}
