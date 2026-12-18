import { ALWAYS_ALLOWED_MODULES } from '../../saas/core/catalog';
import { EntitlementsService, WorkspaceEntitlements } from '../../saas/core/entitlements.service';
import { ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../../core/database/prisma.service';
import { DEV_ADMIN_USER_ID, DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { PersonalWorkspaceService } from '../../workspaces/services/personal-workspace.service';
import { InvitationsService } from '../../invitations/services/invitations.service';
import { AuthorizationService, UserWorkspaceSecurityContext } from '../../rbac/services/authorization.service';
import {
  resolveDefaultWorkspaceModules,
  DEFAULT_ACTIVE_WORKSPACE_MODULES,
} from '../../rbac/constants/permissions.constant';
import { resolveDashboardsForContext, ResolvedDashboardContext } from '../../dashboards/constants/dashboard-registry.constant';
import { resolveAuthorizedNavigation } from '../constants/navigation-registry.constant';
import { MY_WORKPLACE_FEATURE_KEYS } from '../../rbac/constants/my-workplace.constant';
import { AuthService } from '../../auth/services/auth.service';
import { isDatabaseConnectionError, isLocalDevEnvironment } from '../../auth/auth.constants';
import { PolicyRequirement } from '../../auth/services/workspace-auth-policy.service';
import { CLIENT_MEMBER_TYPES, isClientMemberType } from '../../people/member-types';

@Injectable()
export class UserContextService {
  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly personalWorkspaceService: PersonalWorkspaceService,
    private readonly invitationsService: InvitationsService,
    @Optional() private readonly authz?: AuthorizationService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly audit?: AuditService,
  ) { }

  private parseModules(raw?: string | null, wsType?: string | null): string[] {
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === 'string');
      } catch { }
    }
    return (wsType || '').toUpperCase() === 'PERSONAL'
      ? resolveDefaultWorkspaceModules('PERSONAL')
      : [...DEFAULT_ACTIVE_WORKSPACE_MODULES];
  }

  private parseModuleAccess(raw?: string | null): Record<string, boolean> {
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  private parseNavigationPrefs(raw?: string | null): Record<string, any> {
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private resolveValidActiveModule(
    requested: string | null | undefined,
    navigation?: { attendanceAvailable?: boolean; hrmsAvailable?: boolean } | null,
    workspaceType?: string | null,
  ): 'tasks' | 'attendance' | 'hrms' {
    if ((workspaceType || '').toUpperCase() === 'PERSONAL') return 'tasks';
    const mod = (requested || '').toLowerCase();
    if (mod === 'hrms' && navigation?.hrmsAvailable) return 'hrms';
    if (mod === 'attendance' && navigation?.attendanceAvailable) return 'attendance';
    return 'tasks';
  }

  private filterEntitledWorkspaceModules(
    modules: string[],
    entitlement: WorkspaceEntitlements | null | undefined,
    userId: string,
  ): string[] {
    if (!entitlement) return modules;
    return modules.filter(
      (m) =>
        ALWAYS_ALLOWED_MODULES.includes(m) ||
        (entitlement.modules.has(m) &&
          (this.entitlements ? this.entitlements.hasSeatFor(entitlement, m, userId) : true)),
    );
  }

  private async computeExternalClientOnly(
    userId: string,
    accountTypeHint?: string | null,
  ): Promise<boolean> {
    let accountType = accountTypeHint;
    if (accountType === undefined) {
      const user = await (this.prisma.user as any)
        ?.findUnique?.({ where: { id: userId }, select: { accountType: true } })
        ?.catch?.(() => null);
      accountType = user?.accountType ?? null;
    }
    if (!isClientMemberType(accountType)) {
      return false;
    }

    const now = new Date();
    if (typeof (this.prisma as any).workspace?.count === 'function') {
      const ownedCount = await (this.prisma as any).workspace
        .count({
          where: {
            ownerId: userId,
            type: { not: 'PERSONAL' },
            deletedAt: null,
            status: 'ACTIVE',
          },
        })
        .catch(() => 0);
      if (ownedCount > 0) return false;
    }

    if (typeof (this.prisma as any).workspaceMembership?.findMany === 'function') {
      const memberships = await (this.prisma as any).workspaceMembership
        .findMany({
          where: {
            userId,
            status: 'ACTIVE',
            memberType: { notIn: [...CLIENT_MEMBER_TYPES] },
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            workspace: {
              type: { not: 'PERSONAL' },
              deletedAt: null,
              status: 'ACTIVE',
            },
          },
          select: {
            workspace: {
              select: {
                organizationId: true,
                ownerId: true,
                organization: { select: { ownerId: true, status: true, deletedAt: true } },
              },
            },
          },
        })
        .catch(() => []);

      if (memberships.length === 0) return true;

      const orgIds = Array.from(
        new Set(
          memberships
            .map((m: any) => m.workspace?.organizationId)
            .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0),
        ),
      );
      const orgStatusMap = new Map<string, string>();
      if (
        orgIds.length > 0 &&
        typeof (this.prisma as any).organizationMembership?.findMany === 'function'
      ) {
        const orgMems = await (this.prisma as any).organizationMembership
          .findMany({
            where: { userId, organizationId: { in: orgIds } },
            select: { organizationId: true, status: true },
          })
          .catch(() => []);
        for (const om of orgMems) {
          orgStatusMap.set(om.organizationId, om.status);
        }
      }

      const hasAnyActiveInternal = memberships.some((m: any) => {
        const ws = m.workspace;
        if (!ws) return true;
        if (ws.organization?.deletedAt || (ws.organization?.status && ws.organization.status !== 'ACTIVE')) {
          return false;
        }
        if (ws.organizationId && ws.ownerId !== userId && ws.organization?.ownerId !== userId) {
          const orgStatus = orgStatusMap.get(ws.organizationId);
          if (orgStatus && orgStatus !== 'ACTIVE') return false;
        }
        return true;
      });
      return !hasAnyActiveInternal;
    }

    if (typeof (this.prisma as any).workspaceMembership?.count === 'function') {
      const count = await (this.prisma as any).workspaceMembership
        .count({
          where: {
            userId,
            status: 'ACTIVE',
            memberType: { notIn: [...CLIENT_MEMBER_TYPES] },
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            workspace: {
              type: { not: 'PERSONAL' },
              deletedAt: null,
              status: 'ACTIVE',
            },
          },
        })
        .catch(() => 0);
      return count === 0;
    }

    return true;
  }

  private async buildResolvedWorkspaceBundle(
    userId: string,
    workspaceId: string | null,
    isExternalClientOnly: boolean,
    savedPreferredDashboard?: string | null,
  ): Promise<{
    securityContext: UserWorkspaceSecurityContext | null;
    dashboardContext: ResolvedDashboardContext | null;
    navigation: ReturnType<typeof resolveAuthorizedNavigation> | null;
  }> {
    if (isExternalClientOnly) {
      const dc = resolveDashboardsForContext(
        {
          workspaceId: workspaceId || 'client-portal',
          workspaceType: 'EXTERNAL_CLIENT',
          isOwner: false,
          isExternalClientOnly: true,
          membershipStatus: 'ACTIVE',
          enabledModules: [],
          effectivePermissions: [],
        },
        savedPreferredDashboard,
      );
      const nav = resolveAuthorizedNavigation({
        workspaceType: 'EXTERNAL_CLIENT',
        isOwner: false,
        isExternalClientOnly: true,
        enabledModules: [],
        effectivePermissions: [],
      });
      return { securityContext: null, dashboardContext: dc, navigation: nav };
    }

    if (!workspaceId || !this.authz) {
      return { securityContext: null, dashboardContext: null, navigation: null };
    }

    const secCtx = await this.authz.resolveUserSecurityContext(userId, workspaceId);
    const workspaceClientOnly =
      isExternalClientOnly ||
      (!secCtx.isOwner &&
        (isClientMemberType(secCtx.memberType) ||
          (!secCtx.membershipId && (secCtx.clientAccess || []).length > 0)));
    const dashboardContext = resolveDashboardsForContext(
      {
        workspaceId: secCtx.workspaceId,
        workspaceType: secCtx.workspaceType,
        isOwner: secCtx.isOwner,
        isExternalClientOnly: workspaceClientOnly,
        membershipStatus: secCtx.membershipStatus,
        memberType: secCtx.memberType,
        roleKey: secCtx.role?.key || null,
        enabledModules: secCtx.enabledModules,
        memberModuleAccess: secCtx.memberModuleAccess,
        effectivePermissions: secCtx.effectivePermissions,
        permissionScopes: secCtx.permissionScopes,
        departmentIds: secCtx.departmentIds,
        managedDepartmentIds: secCtx.managedDepartmentIds,
        managedTeamScope: secCtx.managedTeamScope,
        projectAccess: secCtx.projectAccess,
        clientAccess: secCtx.clientAccess,
      },
      savedPreferredDashboard,
    );

    const navigation = resolveAuthorizedNavigation({
      workspaceType: secCtx.workspaceType,
      workspaceStatus: secCtx.workspaceStatus,
      subscriptionAccess: secCtx.featureEntitlements?.access || 'FULL',
      isOwner: secCtx.isOwner,
      isExternalClientOnly: workspaceClientOnly,
      memberType: secCtx.memberType,
      roleKey: secCtx.role?.key || null,
      enabledModules: secCtx.enabledModules,
      memberModuleAccess: secCtx.memberModuleAccess,
      effectivePermissions: secCtx.effectivePermissions,
      workplacePermissions: secCtx.workplacePermissions,
      entitledFeatures: secCtx.featureEntitlements?.features || null,
      myWorkplaceConfig: secCtx.myWorkplaceConfig || null,
      hrmsWorkspaceToggles: secCtx.myWorkplace?.hrmsWorkspaceToggles || null,
    });

    return { securityContext: secCtx, dashboardContext, navigation };
  }

  private buildAccessContract(resolvedBundle: { securityContext: any; navigation: any }) {
    const sc = resolvedBundle.securityContext;
    if (!sc) return null;
    return {
      permissionRevision: sc.permissionRevision,
      effectivePermissions: sc.effectivePermissions,
      workplacePermissions: sc.workplacePermissions || sc.effectivePermissions,
      permissionScopes: sc.permissionScopes,
      moduleAvailability: sc.moduleAvailability || {},
      featureEntitlements: sc.featureEntitlements || null,
      accessRestrictions: sc.accessRestrictions || null,
      capabilityDenialReasons: sc.capabilityDenialReasons || {},
      myWorkplace: sc.myWorkplace || {
        available: Boolean(resolvedBundle.navigation?.workplaceAvailable),
        features:
          resolvedBundle.navigation?.workplaceFeatures ||
          Object.fromEntries(MY_WORKPLACE_FEATURE_KEYS.map((k) => [k, false])),
      },
      myWorkplaceConfig: sc.myWorkplaceConfig || null,
      role: sc.role,
      isOwner: sc.isOwner,
      memberType: sc.memberType,
      navigation: resolvedBundle.navigation,
    };
  }

  /**
   * Builds the comprehensive context snapshot for the authenticated client.
   * Remembers last active authorized workspace across sessions and supports multi-workspace switching.
   */
  async getContext(userId: string, userPhoneNumber: string | null) {
    try {
      // 1. Fetch user profile
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          displayName: true,
          phoneNumber: true,
          email: true,
          emailVerifiedAt: true,
          phoneVerifiedAt: true,
          avatarUrl: true,
          accountType: true,
          locale: true,
          timezone: true,
          timeFormat: true,
          status: true,
          onboardingCompletedAt: true,
        },
      });

      // 2. Client Portal access & pending client invitations
      const clientPortalAccess =
        typeof (this.prisma as any).projectClient?.findMany === 'function'
          ? await (this.prisma as any).projectClient.findMany({
            where: {
              userId,
              status: 'ACTIVE',
              client: { status: 'ACTIVE', deletedAt: null },
              project: { deletedAt: null, status: { not: 'ARCHIVED' }, clientPortalEnabled: true },
            },
            include: {
              project: { select: { id: true, name: true, color: true, icon: true, status: true } },
              client: { select: { id: true, name: true, companyName: true } },
            },
          })
          : [];

      const isExternalClientOnly = await this.computeExternalClientOnly(
        userId,
        (user as any)?.accountType ?? null,
      );

      // Only provision a personal workspace for internal / hybrid users, not pure external clients
      const workspaceSystem =
        !isExternalClientOnly && ((await this.authz?.canUseWorkspaceSystem?.(userId)) ?? true);
      const personalWorkspace = isExternalClientOnly || !workspaceSystem
        ? null
        : await this.personalWorkspaceService.getOrCreatePersonalWorkspace(userId);

      // 3. Accessible organizations
      const organizations = await this.prisma.organization.findMany({
        where: {
          OR: [{ ownerId: userId }, { members: { some: { userId, status: 'ACTIVE' } } }],
          status: 'ACTIVE',
        },
        include: {
          members: {
            where: { userId },
            include: { role: { select: { id: true, name: true, key: true } } },
          },
        },
        orderBy: [{ name: 'asc' }],
      });

      // 4. Accessible workspaces (enforce private Personal isolation, org suspension isolation, and expired temporary guests)
      const now = new Date();
      const rawWorkspacesAll = await this.prisma.workspace.findMany({
        where: {
          OR: [
            { ownerId: userId, ...(workspaceSystem ? {} : { type: { not: 'PERSONAL' } }) },
            {
              type: { not: 'PERSONAL' },
              members: {
                some: {
                  userId,
                  status: 'ACTIVE',
                  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
                },
              },
            },
          ],
          AND: [
            {
              OR: [
                { organizationId: null },
                { organization: { status: { in: ['ACTIVE', 'ARCHIVED'] }, deletedAt: null } },
              ],
            },
          ],
          status: { in: ['ACTIVE', 'ARCHIVED', 'SUSPENDED'] },
          deletedAt: null,
        },
        include: {
          organization: { select: { id: true, name: true, slug: true, ownerId: true, status: true } },
          workspaceSettings: { select: { enabledModules: true } },
          subscription: { select: { planCode: true, planName: true, status: true, memberLimit: true } },
          members: {
            where: { userId },
            include: { role: { select: { id: true, name: true, key: true } } },
          },
          _count: { select: { members: { where: { status: 'ACTIVE' } } } },
        },
        orderBy: [{ updatedAt: 'desc' }],
      });

      const wsOrgIds = Array.from(
        new Set(rawWorkspacesAll.map((w: any) => w.organizationId).filter(Boolean) as string[]),
      );
      const inactiveOrgSet = new Set<string>();
      if (wsOrgIds.length > 0 && typeof (this.prisma as any).organizationMembership?.findMany === 'function') {
        const orgMems: Array<{ organizationId: string; status: string }> = await (
          this.prisma as any
        ).organizationMembership
          .findMany({
            where: { organizationId: { in: wsOrgIds }, userId },
            select: { organizationId: true, status: true },
          })
          .catch(() => []);
        for (const om of orgMems || []) {
          if (om.status !== 'ACTIVE') inactiveOrgSet.add(om.organizationId);
        }
      }
      const rawWorkspaces = rawWorkspacesAll.filter(
        (w: any) =>
          !w.organizationId ||
          w.ownerId === userId ||
          w.organization?.ownerId === userId ||
          !inactiveOrgSet.has(w.organizationId),
      );

      const userStates: any[] =
        typeof (this.prisma as any).userWorkspaceState?.findMany === 'function'
          ? await (this.prisma as any).userWorkspaceState.findMany({ where: { userId } })
          : [];
      const stateByWsId = new Map<string, any>(userStates.map((s) => [s.workspaceId, s]));

      const workspaces = [...rawWorkspaces].sort((a, b) => {
        const sa = stateByWsId.get(a.id);
        const sb = stateByWsId.get(b.id);
        if (Boolean(sa?.isPinned) !== Boolean(sb?.isPinned)) return sa?.isPinned ? -1 : 1;
        if ((sa?.sortOrder ?? 9999) !== (sb?.sortOrder ?? 9999)) {
          return (sa?.sortOrder ?? 9999) - (sb?.sortOrder ?? 9999);
        }
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      });

      // 5. Pending invitations for verified phone number or email
      const pendingInvitations =
        await this.invitationsService.getPendingInvitationsForUser(
          user?.phoneVerifiedAt ? user.phoneNumber : userPhoneNumber,
          (user?.emailVerifiedAt && user.email) || undefined,
        );

      // 6. Resolve last active authorized workspace from persisted preference
      let lastActiveWorkspaceId: string | null = null;
      let lastActiveModule: string | null = null;
      if ((this.prisma as any).userWorkspacePreference?.findUnique) {
        const pref = await this.prisma.userWorkspacePreference.findUnique({
          where: { userId },
        });
        if ((pref as any)?.lastActiveModule) {
          lastActiveModule = (pref as any).lastActiveModule;
        }
        if (pref?.lastActiveWorkspaceId) {
          const stillAuthorized = workspaces.find(
            (w) => w.id === pref.lastActiveWorkspaceId && w.status === 'ACTIVE',
          );
          if (stillAuthorized) {
            lastActiveWorkspaceId = stillAuthorized.id;
          }
        }
      }

      // Workspaces whose sign-in policy this session does not meet stay listed but locked
      const unmetByWsId = new Map<string, PolicyRequirement[]>();
      if (this.authz?.getUnmetSignInRequirements) {
        for (const ws of workspaces as any[]) {
          const unmet = await this.authz.getUnmetSignInRequirements(
            userId,
            ws.id,
            ws.ownerId === userId,
            ws.members?.[0]?.role?.key,
            ws.members?.[0]?.allowedLoginMethods,
          );
          if (unmet?.length) unmetByWsId.set(ws.id, unmet);
        }
      }
      if (lastActiveWorkspaceId && unmetByWsId.has(lastActiveWorkspaceId)) {
        lastActiveWorkspaceId = null;
      }
      const entitlements = new Map<string, WorkspaceEntitlements | null>();
      for (const ws of workspaces) {
        entitlements.set(ws.id, (await this.entitlements?.forWorkspace(ws.id)) || null);
      }
      const lastActiveRestored = Boolean(lastActiveWorkspaceId);

      const activeWorkspaces = workspaces.filter(
        (w) => w.status === 'ACTIVE' && !unmetByWsId.has(w.id),
      );
      const fallbackWorkspace =
        activeWorkspaces.find((w) => w.type !== 'PERSONAL') ||
        (personalWorkspace ? activeWorkspaces.find((w) => w.id === personalWorkspace.id) : null) ||
        activeWorkspaces[0] ||
        personalWorkspace;

      const resolvedActiveWorkspaceId = lastActiveWorkspaceId || fallbackWorkspace?.id || null;

      let activePermissions: string[] = [];
      let activePermissionMatrix: unknown = null;
      if (this.authz && resolvedActiveWorkspaceId) {
        activePermissions = await this.authz.getUserEffectivePermissions(userId, {
          workspaceId: resolvedActiveWorkspaceId,
        });
        activePermissionMatrix = await this.authz.resolveEffectivePermissionMatrix(
          userId,
          resolvedActiveWorkspaceId,
        );
      }

      const activeWsState = resolvedActiveWorkspaceId ? stateByWsId.get(resolvedActiveWorkspaceId) : null;
      const resolvedBundle = await this.buildResolvedWorkspaceBundle(
        userId,
        resolvedActiveWorkspaceId,
        isExternalClientOnly,
        activeWsState?.preferredDashboard || null,
      );

      const activeWsObj = resolvedActiveWorkspaceId
        ? workspaces.find((w: any) => w.id === resolvedActiveWorkspaceId) || null
        : null;
      const resolvedLastActiveModule = this.resolveValidActiveModule(
        activeWsState?.lastModule || lastActiveModule,
        resolvedBundle.navigation,
        (activeWsObj as any)?.type || resolvedBundle.securityContext?.workspaceType,
      );

      return {
        user,
        accountType: (user as any)?.accountType || 'INTERNAL',
        isExternalClientOnly,
        workspaceSystem,
        clientPortalAccess: clientPortalAccess.map((pc: any) => ({
          projectClientId: pc.id,
          projectId: pc.projectId,
          projectName: pc.project?.name,
          projectColor: pc.project?.color,
          projectIcon: pc.project?.icon,
          clientId: pc.clientId,
          clientName: pc.client?.companyName || pc.client?.name,
          projectRole: pc.projectRole,
        })),
        activeContext: {
          activeWorkspaceId: resolvedActiveWorkspaceId,
          /** False when several workspaces are available and none was remembered: ask the user. */
          lastActiveRestored,
          personalWorkspaceId: personalWorkspace?.id || null,
          defaultWorkspaceId: resolvedActiveWorkspaceId,
          lastActiveModule: resolvedLastActiveModule,
          preferredDashboard: resolvedBundle.dashboardContext?.preferredDashboard || null,
          activeDashboard: resolvedBundle.dashboardContext?.activeDashboard || 'MY_WORK',
          permissionRevision: resolvedBundle.securityContext?.permissionRevision || 1,
        },
        activePermissions,
        activePermissionMatrix,
        securityContext: resolvedBundle.securityContext,
        accessContract: this.buildAccessContract(resolvedBundle),
        dashboardContext: resolvedBundle.dashboardContext,
        navigation: resolvedBundle.navigation,
        organizations: organizations.map((org) => ({
          id: org.id,
          name: org.name,
          slug: org.slug,
          logoUrl: org.logoUrl,
          isOwner: org.ownerId === userId,
          role: org.members[0]?.role || null,
        })),
        workspaces: workspaces.map((ws: any) => {
          const state = stateByWsId.get(ws.id);
          const myMembership = ws.members?.[0];
          const isWsOwner = ws.ownerId === userId;
          return {
            id: ws.id,
            name: ws.name,
            slug: ws.slug,
            description: ws.description,
            logoUrl: ws.logoUrl,
            brandName: ws.brandName,
            brandColor: ws.brandColor,
            businessName: ws.businessName,
            industryType: ws.industryType,
            country: ws.country,
            workspaceSize: ws.workspaceSize,
            type: ws.type,
            visibility: ws.visibility,
            status: ws.status,
            icon: ws.icon,
            color: ws.color,
            timezone: ws.timezone,
            language: ws.language,
            currency: ws.currency,
            dateFormat: ws.dateFormat,
            timeFormat: ws.timeFormat,
            createdAt: ws.createdAt,
            updatedAt: ws.updatedAt,
            enabledModules: this.filterEntitledWorkspaceModules(
              this.parseModules(
                ws.enabledModules || ws.workspaceSettings?.enabledModules,
                ws.type,
              ),
              entitlements.get(ws.id),
              userId,
            ),
            access: entitlements.get(ws.id)?.access || 'FULL',
            subscriptionStatus: entitlements.get(ws.id)?.status || null,
            isOwner: isWsOwner,
            isPersonal: ws.type === 'PERSONAL',
            signInRequirements: unmetByWsId.get(ws.id) || [],
            memberCount: isExternalClientOnly ? undefined : (ws._count?.members ?? 1),
            memberType: isWsOwner ? 'OWNER' : myMembership?.memberType || 'EMPLOYEE',
            memberModuleAccess: isWsOwner ? {} : this.parseModuleAccess(myMembership?.moduleAccess),
            expiresAt: myMembership?.expiresAt || null,
            isFavorite: Boolean(state?.isFavorite),
            isPinned: Boolean(state?.isPinned),
            sortOrder: state?.sortOrder ?? 0,
            lastVisitedAt: state?.lastVisitedAt || null,
            lastModule: state?.lastModule || 'tasks',
            preferredDashboard: state?.preferredDashboard || null,
            navigationPrefs: this.parseNavigationPrefs(state?.navigationPrefs),
            subscription: isExternalClientOnly ? null : ws.subscription || null,
            organization: ws.organization,
            role:
              ws.members[0]?.role ||
              (ws.ownerId === userId ? { id: 'owner', name: 'Workspace Owner', key: 'OWNER' } : null),
          };
        }),
        pendingInvitationsCount: pendingInvitations.length,
        pendingInvitations,
      };
    } catch (err) {
      if (isLocalDevEnvironment() && isDatabaseConnectionError(err)) {
        if (userId !== DEV_ADMIN_USER_ID) return this.offlineContextFor(userId);
        const devUser = AuthService.getDevUser(userId) || {
          id: userId,
          displayName: 'System Administrator',
          phoneNumber: userPhoneNumber,
          avatarUrl: null,
          locale: 'en',
          timezone: 'UTC',
          status: 'ACTIVE',
          onboardingCompletedAt: new Date(),
        };

        const devCreated = this.devStore
          ? Array.from(this.devStore.workspaces.values())
            .filter((w) => w.ownerId === userId && !w.deletedAt && w.id !== 'ws_dev_admin_1' && w.id !== 'personal_ws_dev_1')
            .map((w) => ({
              id: w.id,
              name: w.name,
              slug: w.slug,
              type: w.type || w.workspaceType || 'TEAM',
              visibility: w.visibility || 'PRIVATE',
              status: w.status || 'ACTIVE',
              icon: w.icon || null,
              color: w.color || '#4f46e5',
              brandColor: w.brandColor || w.color || '#4f46e5',
              country: w.country || null,
              workspaceSize: w.workspaceSize || null,
              timezone: w.timezone || 'UTC',
              currency: w.currency || 'USD',
              enabledModules: this.parseModules(w.enabledModules, w.type || w.workspaceType),
              isOwner: true,
              isPersonal: (w.type || w.workspaceType) === 'PERSONAL',
              memberCount: 1,
              memberType: 'OWNER',
              memberModuleAccess: {},
              isFavorite: Boolean(this.devStore?.workspaceStates.get(`${userId}:${w.id}`)?.isFavorite),
              isPinned: Boolean(this.devStore?.workspaceStates.get(`${userId}:${w.id}`)?.isPinned),
              preferredDashboard: this.devStore?.workspaceStates.get(`${userId}:${w.id}`)?.preferredDashboard || null,
              navigationPrefs: this.devStore?.workspaceStates.get(`${userId}:${w.id}`)?.navigationPrefs || {},
              organization: null,
              role: { id: 'role_owner', name: 'Workspace Owner', key: 'OWNER' },
            }))
          : [];

        const devWsId = 'ws_dev_admin_1';
        const devWsState = this.devStore?.workspaceStates.get(`${userId}:${devWsId}`);
        const devBundle = await this.buildResolvedWorkspaceBundle(
          userId,
          devWsId,
          false,
          devWsState?.preferredDashboard || null,
        ).catch(() => ({ securityContext: null, dashboardContext: null, navigation: null }));

        return {
          user: devUser,
          activeContext: {
            activeWorkspaceId: devWsId,
            personalWorkspaceId: 'personal_ws_dev_1',
            defaultWorkspaceId: devWsId,
            lastActiveModule: 'tasks',
            preferredDashboard: devBundle.dashboardContext?.preferredDashboard || null,
            activeDashboard: devBundle.dashboardContext?.activeDashboard || 'OWNER_OVERVIEW',
            permissionRevision: devBundle.securityContext?.permissionRevision || 1,
          },
          activePermissions: devBundle.securityContext?.effectivePermissions || [],
          activePermissionMatrix: devBundle.securityContext?.permissionMatrix || null,
          securityContext: devBundle.securityContext,
          dashboardContext: devBundle.dashboardContext,
          navigation: devBundle.navigation,
          organizations: [
            {
              id: 'org_dev_admin_1',
              name: 'ATMP Admin Organization',
              slug: 'atmp-admin',
              logoUrl: null,
              isOwner: true,
              role: { id: 'role_owner', name: 'Organization Owner', key: 'OWNER' },
            },
          ],
          workspaces: [
            {
              id: 'ws_dev_admin_1',
              name: 'Main Administrative Workspace',
              slug: 'admin-workspace',
              type: 'ORGANIZATION',
              visibility: 'ORGANIZATION',
              status: 'ACTIVE',
              icon: null,
              color: '#4f46e5',
              brandColor: '#4f46e5',
              enabledModules: [...DEFAULT_ACTIVE_WORKSPACE_MODULES],
              isOwner: true,
              isPersonal: false,
              memberCount: 1,
              memberType: 'OWNER',
              memberModuleAccess: {},
              isFavorite: false,
              isPinned: false,
              organization: {
                id: 'org_dev_admin_1',
                name: 'ATMP Admin Organization',
                slug: 'atmp-admin',
              },
              role: { id: 'role_owner', name: 'Workspace Owner', key: 'OWNER' },
            },
            {
              id: 'personal_ws_dev_1',
              name: 'Personal Workspace',
              slug: 'personal-workspace',
              type: 'PERSONAL',
              visibility: 'PRIVATE',
              status: 'ACTIVE',
              icon: '👤',
              color: '#4f46e5',
              brandColor: '#4f46e5',
              enabledModules: resolveDefaultWorkspaceModules('PERSONAL'),
              isOwner: true,
              isPersonal: true,
              memberCount: 1,
              memberType: 'OWNER',
              memberModuleAccess: {},
              isFavorite: false,
              isPinned: false,
              organization: null,
              role: { id: 'role_owner', name: 'Workspace Owner', key: 'OWNER' },
            },
            ...devCreated,
          ],
          pendingInvitationsCount: 0,
          pendingInvitations: [],
        };
      }
      throw err;
    }
  }

  private offlineMembership(devWs: any, userId: string): any[] {
    if (devWs.ownerId === userId || userId === DEV_ADMIN_USER_ID) {
      return [
        {
          id: `mem_${devWs.id}_${userId}`,
          userId,
          status: 'ACTIVE',
          role: { id: 'role_owner_dev', name: 'Workspace Owner', key: 'OWNER' },
        },
      ];
    }
    return (
      this.devStore?.getWorkspaceMembers(devWs.id).filter((m: any) => m.userId === userId) || []
    );
  }

  /** Offline development context for any account other than the seeded admin: only what it owns. */
  private async offlineContextFor(userId: string) {
    const devUser = AuthService.getDevUser(userId);
    if (!devUser || !this.devStore) {
      throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found.' });
    }
    const personalId = `personal_ws_dev_${userId}`;
    if (!this.devStore.workspaces.has(personalId)) {
      this.devStore.workspaces.set(personalId, {
        id: personalId,
        name: 'My Personal Workspace',
        slug: `personal-${userId.slice(-8)}`,
        ownerId: userId,
        timezone: devUser.timezone,
        timeFormat: '12H',
        status: 'ACTIVE',
        type: 'PERSONAL',
        workspaceType: 'PERSONAL',
        organizationId: null,
        deletedAt: null,
      });
      this.devStore.ensureStatuses(personalId);
      this.devStore.ensureInbox(personalId, userId);
      this.devStore.ensurePolicy(personalId);
    }
    const memberOf = new Set(
      [...this.devStore.memberships.values()]
        .filter((m) => m.userId === userId && m.status === 'ACTIVE')
        .map((m) => m.workspaceId),
    );
    const workspaces = [...this.devStore.workspaces.values()]
      .filter((w) => !w.deletedAt && (w.ownerId === userId || memberOf.has(w.id)))
      .map((w) => {
        const type = w.type || w.workspaceType || 'TEAM';
        const isOwner = w.ownerId === userId;
        return {
          id: w.id,
          name: w.name,
          slug: w.slug,
          type,
          visibility: w.visibility || 'PRIVATE',
          status: w.status || 'ACTIVE',
          color: w.color || '#4f46e5',
          brandColor: w.brandColor || w.color || '#4f46e5',
          timezone: w.timezone || 'UTC',
          enabledModules: this.parseModules(w.enabledModules, type),
          isOwner,
          isPersonal: type === 'PERSONAL',
          signInRequirements: [],
          memberCount: 1,
          memberType: isOwner ? 'OWNER' : 'EMPLOYEE',
          memberModuleAccess: {},
          isFavorite: false,
          isPinned: false,
          organization: null,
          role: isOwner ? { id: 'role_owner', name: 'Workspace Owner', key: 'OWNER' } : null,
        };
      });
    const bundle = await this.buildResolvedWorkspaceBundle(userId, personalId, false, null).catch(
      () => ({ securityContext: null, dashboardContext: null, navigation: null }),
    );
    return {
      user: devUser,
      accountType: devUser.accountType,
      isExternalClientOnly: false,
      clientPortalAccess: [],
      activeContext: {
        activeWorkspaceId: personalId,
        lastActiveRestored: workspaces.length === 1,
        personalWorkspaceId: personalId,
        defaultWorkspaceId: personalId,
        lastActiveModule: 'tasks',
        preferredDashboard: bundle.dashboardContext?.preferredDashboard || null,
        activeDashboard: bundle.dashboardContext?.activeDashboard || 'MY_WORK',
        permissionRevision: bundle.securityContext?.permissionRevision || 1,
      },
      activePermissions: bundle.securityContext?.effectivePermissions || [],
      activePermissionMatrix: bundle.securityContext?.permissionMatrix || null,
      securityContext: bundle.securityContext,
      dashboardContext: bundle.dashboardContext,
      navigation: bundle.navigation,
      organizations: [],
      workspaces,
      pendingInvitationsCount: 0,
      pendingInvitations: [],
    };
  }

  /**
   * Validates membership (including private Personal & non-expired Guest rules) and switches the active workspace.
   */
  async switchWorkspace(userId: string, workspaceId: string, lastModule?: string) {
    let workspace: any = null;
    try {
      workspace = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        include: {
          organization: { select: { id: true, name: true, slug: true, ownerId: true, status: true, deletedAt: true } },
          workspaceSettings: { select: { enabledModules: true } },
          members: {
            where: { userId },
            include: { role: { select: { id: true, name: true, key: true } } },
          },
        },
      });
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const devWs = this.devStore.workspaces.get(workspaceId);
        if (devWs) {
          workspace = {
            ...devWs,
            type: devWs.type || devWs.workspaceType || 'ORGANIZATION',
            members: this.offlineMembership(devWs, userId),
          };
        }
      } else {
        throw err;
      }
    }

    if (!workspace || workspace.status === 'DELETED') {
      const devWs = this.devStore?.workspaces.get(workspaceId);
      if (devWs && devWs.status !== 'DELETED') {
        workspace = {
          ...devWs,
          type: devWs.type || devWs.workspaceType || 'ORGANIZATION',
          members: this.offlineMembership(devWs, userId),
        };
      }
    }

    if (!workspace || workspace.status === 'DELETED') {
      throw new NotFoundException({
        code: 'WORKSPACE_NOT_FOUND',
        message: 'Target workspace not found.',
      });
    }

    if (workspace.status === 'SUSPENDED') {
      throw new ForbiddenException({
        code: 'WORKSPACE_SUSPENDED',
        message: 'This workspace is suspended. Contact support to restore access. Your data is kept.',
      });
    }

    if (
      workspace.organization &&
      (workspace.organization.deletedAt || ['SUSPENDED', 'DELETED'].includes(workspace.organization.status))
    ) {
      throw new ForbiddenException({
        code: 'ORGANIZATION_SUSPENDED',
        message: 'This organization is suspended. Access to its workspaces is unavailable.',
      });
    }

    if (
      workspace.organizationId &&
      workspace.ownerId !== userId &&
      workspace.organization?.ownerId !== userId &&
      typeof (this.prisma as any).organizationMembership?.findUnique === 'function'
    ) {
      const orgMem = await (this.prisma as any).organizationMembership
        .findUnique({
          where: { organizationId_userId: { organizationId: workspace.organizationId, userId } },
          select: { status: true },
        })
        .catch(() => null);
      if (orgMem && orgMem.status !== 'ACTIVE') {
        throw new ForbiddenException({
          code: 'ORG_MEMBERSHIP_INACTIVE',
          message: 'Your organization membership is suspended or removed.',
        });
      }
    }

    if (workspace.type === 'PERSONAL' && workspace.ownerId !== userId) {
      throw new ForbiddenException({
        code: 'PERSONAL_WORKSPACE_PRIVATE',
        message: 'Personal workspaces are strictly private to their owner.',
      });
    }

    if (workspace.type === 'PERSONAL') await this.authz?.assertWorkspaceSystem?.(userId);

    const activeMembership = workspace.members.find((m: any) => m.status === 'ACTIVE');
    if (activeMembership?.expiresAt && new Date(activeMembership.expiresAt) <= new Date()) {
      await (this.prisma.workspaceMembership as any)
        ?.update?.({ where: { id: activeMembership.id }, data: { status: 'EXPIRED' } })
        ?.catch?.(() => null);
      throw new ForbiddenException({
        code: 'GUEST_ACCESS_EXPIRED',
        message: 'Your temporary guest access to this workspace has expired.',
      });
    }

    if (workspace.ownerId !== userId && !activeMembership) {
      throw new ForbiddenException({
        code: 'WORKSPACE_ACCESS_DENIED',
        message: 'You do not have an active membership in this workspace.',
      });
    }

    await this.authz?.assertSignInPolicy?.(userId, workspace.id);

    this.authz?.invalidatePermissionCache?.(workspace.id, userId, false);

    let savedPrefDashboard: string | null = null;
    let savedWsModule: string | null = null;
    if (typeof (this.prisma as any).userWorkspaceState?.findUnique === 'function') {
      const wsState = await (this.prisma as any).userWorkspaceState
        .findUnique({ where: { userId_workspaceId: { userId, workspaceId: workspace.id } } })
        .catch(() => null);
      savedPrefDashboard = wsState?.preferredDashboard || null;
      savedWsModule = wsState?.lastModule || null;
    }
    if (this.devStore?.workspaceStates.get(`${userId}:${workspace.id}`)) {
      const devState = this.devStore.workspaceStates.get(`${userId}:${workspace.id}`);
      if (!savedPrefDashboard) savedPrefDashboard = devState?.preferredDashboard || null;
      if (!savedWsModule) savedWsModule = devState?.lastModule || null;
    }

    const effectivePermissions = this.authz
      ? await this.authz.getUserEffectivePermissions(userId, { workspaceId: workspace.id })
      : [];
    const permissionMatrix = this.authz
      ? await this.authz.resolveEffectivePermissionMatrix(userId, workspace.id)
      : null;

    const isSwitchClientOnly =
      workspace.ownerId !== userId && isClientMemberType(activeMembership?.memberType);
    const resolvedBundle = await this.buildResolvedWorkspaceBundle(
      userId,
      workspace.id,
      isSwitchClientOnly,
      savedPrefDashboard,
    );

    const resolvedModule = this.resolveValidActiveModule(
      lastModule || savedWsModule,
      resolvedBundle.navigation,
      workspace.type,
    );

    if ((this.prisma as any).userWorkspacePreference?.upsert) {
      await this.prisma.userWorkspacePreference
        .upsert({
          where: { userId },
          create: {
            userId,
            lastActiveWorkspaceId: workspace.id,
            lastActiveOrganizationId: workspace.organizationId,
            lastActiveModule: resolvedModule,
          } as any,
          update: {
            lastActiveWorkspaceId: workspace.id,
            lastActiveOrganizationId: workspace.organizationId,
            lastActiveModule: resolvedModule,
          } as any,
        })
        .catch(() => null);
    }

    if ((this.prisma as any).userWorkspaceState?.upsert) {
      await (this.prisma as any).userWorkspaceState
        .upsert({
          where: { userId_workspaceId: { userId, workspaceId: workspace.id } },
          create: {
            userId,
            workspaceId: workspace.id,
            lastVisitedAt: new Date(),
            lastModule: resolvedModule,
          },
          update: {
            lastVisitedAt: new Date(),
            ...(lastModule || (savedWsModule && savedWsModule !== resolvedModule)
              ? { lastModule: resolvedModule }
              : {}),
          },
        })
        .catch(() => null);
    }

    // Update lastActiveAt on membership & user
    if (activeMembership && typeof this.prisma.workspaceMembership?.update === 'function') {
      await this.prisma.workspaceMembership
        .update({
          where: { id: activeMembership.id },
          data: { lastActiveAt: new Date() },
        })
        .catch(() => { });
    }
    await this.prisma.user
      ?.update?.({
        where: { id: userId },
        data: { lastActiveAt: new Date() },
      })
      ?.catch?.(() => { });

    await this.audit?.logEvent({
      userId,
      workspaceId: workspace.id,
      action: 'workspace.accessed',
      resourceType: 'workspace',
      resourceId: workspace.id,
    });

    const entitlement = this.entitlements
      ? await this.entitlements.forWorkspace(workspace.id).catch(() => null)
      : null;
    const isWsOwner = workspace.ownerId === userId;
    const entitledModules =
      resolvedBundle.securityContext?.enabledModules ||
      this.filterEntitledWorkspaceModules(
        this.parseModules(
          workspace.enabledModules || workspace.workspaceSettings?.enabledModules,
          workspace.type,
        ),
        entitlement,
        userId,
      );

    return {
      success: true,
      activeWorkspaceId: workspace.id,
      activeModule: resolvedModule,
      workspace: {
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        logoUrl: workspace.logoUrl,
        brandName: workspace.brandName,
        brandColor: workspace.brandColor,
        icon: workspace.icon,
        color: workspace.color,
        type: workspace.type,
        status: workspace.status,
        timezone: workspace.timezone,
        enabledModules: entitledModules,
        isOwner: isWsOwner,
        isPersonal: workspace.type === 'PERSONAL',
        memberType: isWsOwner ? 'OWNER' : activeMembership?.memberType || 'EMPLOYEE',
        memberModuleAccess: isWsOwner ? {} : this.parseModuleAccess(activeMembership?.moduleAccess),
        preferredDashboard: resolvedBundle.dashboardContext?.preferredDashboard || null,
        role:
          activeMembership?.role ||
          (isWsOwner ? { id: 'owner', name: 'Workspace Owner', key: 'OWNER' } : null),
        organization: workspace.organization,
      },
      effectivePermissions,
      permissionMatrix,
      securityContext: resolvedBundle.securityContext,
      accessContract: this.buildAccessContract(resolvedBundle),
      dashboardContext: resolvedBundle.dashboardContext,
      navigation: resolvedBundle.navigation,
    };
  }

  async resolveDashboards(
    userId: string,
    workspaceId: string,
    requestedView?: string,
  ): Promise<ResolvedDashboardContext & { authorized: boolean; requestedView?: string }> {
    const canRead = this.authz ? await this.authz.can(userId, 'workspace.read', { workspaceId }) : true;
    if (!canRead) {
      throw new ForbiddenException({
        code: 'WORKSPACE_ACCESS_DENIED',
        message: 'You do not have access to this workspace.',
      });
    }

    let savedPreferred: string | null = null;
    if (typeof (this.prisma as any).userWorkspaceState?.findUnique === 'function') {
      const wsState = await (this.prisma as any).userWorkspaceState
        .findUnique({ where: { userId_workspaceId: { userId, workspaceId } } })
        .catch(() => null);
      savedPreferred = wsState?.preferredDashboard || null;
    }
    if (!savedPreferred && this.devStore?.workspaceStates.get(`${userId}:${workspaceId}`)) {
      savedPreferred =
        this.devStore.workspaceStates.get(`${userId}:${workspaceId}`)?.preferredDashboard || null;
    }

    const isExternalClientOnly = await this.computeExternalClientOnly(userId);
    const bundle = await this.buildResolvedWorkspaceBundle(
      userId,
      workspaceId,
      isExternalClientOnly,
      requestedView || savedPreferred,
    );

    const dc = bundle.dashboardContext || resolveDashboardsForContext(
      {
        workspaceId,
        workspaceType: 'TEAM',
        isOwner: false,
        membershipStatus: 'ACTIVE',
        enabledModules: ['tasks'],
        effectivePermissions: [],
      },
      null,
    );

    const reqUpper = requestedView ? requestedView.toUpperCase() : null;
    const authorized = reqUpper
      ? dc.eligibleDashboards.some((d) => d.key === reqUpper)
      : true;

    return {
      ...dc,
      authorized,
      requestedView: reqUpper || undefined,
    };
  }

  async updateWorkspaceUserState(
    userId: string,
    workspaceId: string,
    dto: {
      isFavorite?: boolean;
      isPinned?: boolean;
      sortOrder?: number;
      lastModule?: string;
      preferredDashboard?: string | null;
      navigationPrefs?: Record<string, any>;
    },
  ) {
    const canRead = this.authz ? await this.authz.can(userId, 'workspace.read', { workspaceId }) : true;
    if (!canRead) {
      throw new ForbiddenException('You do not have access to this workspace.');
    }

    let validatedPreferredDashboard: string | null | undefined = undefined;
    const isExternalClientOnly = await this.computeExternalClientOnly(userId);
    if (dto.preferredDashboard !== undefined) {
      if (dto.preferredDashboard === null || String(dto.preferredDashboard).trim() === '') {
        validatedPreferredDashboard = null;
      } else {
        const requested = String(dto.preferredDashboard).trim().toUpperCase();
        const bundle = await this.buildResolvedWorkspaceBundle(
          userId,
          workspaceId,
          isExternalClientOnly,
          null,
        );
        const isEligible = bundle.dashboardContext?.eligibleDashboards.some(
          (d) => d.key === requested,
        );
        if (!isEligible) {
          throw new ForbiddenException({
            code: 'DASHBOARD_PERSPECTIVE_FORBIDDEN',
            message: `You are not authorized to set '${requested}' as your preferred dashboard in this workspace.`,
          });
        }
        validatedPreferredDashboard = requested;
      }
    }

    let validatedLastModule: 'tasks' | 'attendance' | 'hrms' | undefined = undefined;
    if (dto.lastModule !== undefined) {
      const requestedMod = String(dto.lastModule || '').trim().toLowerCase();
      if (!['tasks', 'attendance', 'hrms'].includes(requestedMod)) {
        throw new ForbiddenException({
          code: 'INVALID_MODULE',
          message: `Module '${dto.lastModule}' is not recognized.`,
        });
      }
      const bundle = await this.buildResolvedWorkspaceBundle(
        userId,
        workspaceId,
        isExternalClientOnly,
        null,
      );
      const nav = bundle.navigation;
      const wsType = bundle.securityContext?.workspaceType;
      if (
        (requestedMod === 'hrms' && ((wsType || '').toUpperCase() === 'PERSONAL' || !nav?.hrmsAvailable)) ||
        (requestedMod === 'attendance' && ((wsType || '').toUpperCase() === 'PERSONAL' || !nav?.attendanceAvailable))
      ) {
        throw new ForbiddenException({
          code: 'MODULE_ACCESS_DENIED',
          message: `Module '${requestedMod}' is not available for your role or workspace.`,
        });
      }
      validatedLastModule = requestedMod as 'tasks' | 'attendance' | 'hrms';
    }

    if (this.devStore?.isDevModeActive()) {
      const key = `${userId}:${workspaceId}`;
      const existing = this.devStore.workspaceStates.get(key) || {};
      this.devStore.workspaceStates.set(key, {
        ...existing,
        ...(dto.isFavorite !== undefined ? { isFavorite: dto.isFavorite } : {}),
        ...(dto.isPinned !== undefined ? { isPinned: dto.isPinned } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        ...(validatedLastModule !== undefined ? { lastModule: validatedLastModule } : {}),
        ...(validatedPreferredDashboard !== undefined
          ? { preferredDashboard: validatedPreferredDashboard }
          : {}),
        ...(dto.navigationPrefs !== undefined ? { navigationPrefs: dto.navigationPrefs } : {}),
      });
    }

    if (typeof (this.prisma as any).userWorkspaceState?.upsert === 'function') {
      try {
        if (validatedLastModule && (this.prisma as any).userWorkspacePreference?.updateMany) {
          await (this.prisma as any).userWorkspacePreference
            .updateMany({
              where: { userId, lastActiveWorkspaceId: workspaceId },
              data: { lastActiveModule: validatedLastModule },
            })
            .catch(() => null);
        }
        return await (this.prisma as any).userWorkspaceState.upsert({
          where: { userId_workspaceId: { userId, workspaceId } },
          create: {
            userId,
            workspaceId,
            isFavorite: dto.isFavorite ?? false,
            isPinned: dto.isPinned ?? false,
            sortOrder: dto.sortOrder ?? 0,
            lastModule: validatedLastModule || null,
            preferredDashboard: validatedPreferredDashboard || null,
            navigationPrefs: dto.navigationPrefs ? JSON.stringify(dto.navigationPrefs) : null,
          },
          update: {
            ...(dto.isFavorite !== undefined ? { isFavorite: dto.isFavorite } : {}),
            ...(dto.isPinned !== undefined ? { isPinned: dto.isPinned } : {}),
            ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
            ...(validatedLastModule !== undefined ? { lastModule: validatedLastModule } : {}),
            ...(validatedPreferredDashboard !== undefined
              ? { preferredDashboard: validatedPreferredDashboard }
              : {}),
            ...(dto.navigationPrefs !== undefined
              ? { navigationPrefs: JSON.stringify(dto.navigationPrefs) }
              : {}),
          },
        });
      } catch {
        // Offline resilience
      }
    }
    return {
      userId,
      workspaceId,
      ...dto,
      ...(validatedLastModule ? { lastModule: validatedLastModule } : {}),
      ...(validatedPreferredDashboard ? { preferredDashboard: validatedPreferredDashboard } : {}),
    };
  }

  async reorderWorkspaces(userId: string, orderedWorkspaceIds: string[]) {
    if (typeof (this.prisma as any).userWorkspaceState?.upsert === 'function') {
      for (let i = 0; i < orderedWorkspaceIds.length; i++) {
        const workspaceId = orderedWorkspaceIds[i];
        await (this.prisma as any).userWorkspaceState
          .upsert({
            where: { userId_workspaceId: { userId, workspaceId } },
            create: { userId, workspaceId, sortOrder: i },
            update: { sortOrder: i },
          })
          .catch(() => null);
      }
    }
    return { success: true, orderedWorkspaceIds };
  }

  /**
   * Returns only tasks explicitly assigned to the current user inside authorized workspaces,
   * strictly labeled by source workspace name without leaking cross-workspace records.
   */
  async getGlobalMyWork(userId: string, filterWorkspaceIds?: string[]) {
    const now = new Date();
    const workspaces = await this.prisma.workspace
      .findMany({
        where: {
          ...(filterWorkspaceIds?.length ? { id: { in: filterWorkspaceIds } } : {}),
          status: 'ACTIVE',
          deletedAt: null,
          OR: [
            { ownerId: userId },
            {
              type: { not: 'PERSONAL' },
              members: {
                some: {
                  userId,
                  status: 'ACTIVE',
                  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
                },
              },
            },
          ],
        },
        include: {
          workspaceSettings: { select: { enabledModules: true } },
          members: { where: { userId, status: 'ACTIVE' } },
        },
      })
      .catch(() => []);

    const allowedWorkspaces = workspaces.filter((ws: any) => {
      const enabled = this.parseModules(
        ws.enabledModules || ws.workspaceSettings?.enabledModules,
        ws.type,
      );
      if (!enabled.includes('tasks')) return false;
      const mem = ws.members?.[0];
      if (ws.ownerId !== userId && mem?.moduleAccess) {
        const modMap = this.parseModuleAccess(mem.moduleAccess);
        if (modMap.tasks === false) return false;
      }
      return true;
    });

    const allowedIds = allowedWorkspaces.map((w: any) => w.id);
    if (allowedIds.length === 0) return { items: [], workspaces: [] };

    const wsById = new Map(
      allowedWorkspaces.map((w: any) => [
        w.id,
        { id: w.id, name: w.name, type: w.type, color: w.brandColor || w.color, icon: w.icon },
      ]),
    );

    const tasks = await this.prisma.task
      .findMany({
        where: {
          workspaceId: { in: allowedIds },
          deletedAt: null,
          isArchived: false,
          assignments: { some: { userId } },
        },
        include: {
          status: { select: { id: true, name: true, category: true, color: true } },
          project: { select: { id: true, name: true, color: true } },
        },
        orderBy: [{ dueDate: 'asc' }, { updatedAt: 'desc' }],
        take: 100,
      })
      .catch(() => []);

    return {
      workspaces: Array.from(wsById.values()),
      items: tasks.map((t: any) => ({
        id: t.id,
        taskKey: t.taskKey,
        title: t.title,
        priority: t.priority,
        dueDate: t.dueDate,
        status: t.status,
        project: t.project,
        workspace: wsById.get(t.workspaceId),
      })),
    };
  }

  async getOrganizations(userId: string) {
    return this.prisma.organization.findMany({
      where: {
        OR: [{ ownerId: userId }, { members: { some: { userId, status: 'ACTIVE' } } }],
        status: 'ACTIVE',
      },
      include: {
        members: {
          where: { userId },
          include: { role: true },
        },
      },
      orderBy: [{ name: 'asc' }],
    });
  }

  async getWorkspaces(userId: string) {
    const full = (await this.authz?.canUseWorkspaceSystem?.(userId)) ?? true;
    return this.prisma.workspace.findMany({
      where: {
        OR: [{ ownerId: userId }, { members: { some: { userId, status: 'ACTIVE' } } }],
        status: { in: ['ACTIVE', 'ARCHIVED'] },
        deletedAt: null,
        ...(full ? {} : { type: { not: 'PERSONAL' } }),
      },
      include: {
        organization: { select: { id: true, name: true, slug: true } },
        members: {
          where: { userId },
          include: { role: true },
        },
      },
      orderBy: [{ updatedAt: 'desc' }],
    });
  }
}
