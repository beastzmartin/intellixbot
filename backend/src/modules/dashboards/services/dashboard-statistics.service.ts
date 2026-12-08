import {
  Injectable,
  ForbiddenException,
  BadRequestException,
  Optional,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { maskFieldActivity } from '../../custom-fields/custom-field-visibility';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { RedisService } from '../../../core/cache/redis.service';
import { OutboxService } from '../../events/services/outbox.service';
import {
  AuthorizationService,
  UserWorkspaceSecurityContext,
} from '../../rbac/services/authorization.service';
import {
  DASHBOARD_REGISTRY,
  DASHBOARD_WIDGET_CATALOG,
  DashboardPerspectiveKey,
  resolveDashboardsForContext,
} from '../constants/dashboard-registry.constant';
import {
  PART3_WIDGET_REGISTRY,
  resolveAuthorizedWidgetsForContext,
} from '../constants/dashboard-widget-registry.constant';
import {
  DashboardDateRangePreset,
  applyGlobalFiltersToTasks,
  computeAttendanceSummary,
  computeProjectHealth,
  computeStandardizedTaskMetrics,
  withCurrentDueCounts,
  deduplicateById,
  resolveWorkspaceTimeBoundaries,
  scoreFocusTask,
} from '../helpers/dashboard-metrics.helper';
import { DashboardOverviewQueryDto } from '../dto/dashboard.dto';
import { DashboardTelemetryService } from './dashboard-telemetry.service';
import { SmartActionCenterService } from './smart-action-center.service';
import { AttendanceCommandCenterService } from '../../hr/services/attendance-command-center.service';
import { ideaVisibilityWhere, loadIdeaViewerSafe } from '../../ideas/idea-visibility';

interface CachedDashboardEntry {
  expiresAt: number;
  data: any;
}

/**
 * Centralized, authorization-first Dashboard Statistics & Perspective Provider Service.
 * All aggregations strictly obey workspace boundaries, RBAC permissions, resource scopes,
 * and timezone calendar rules before returning data for any perspective.
 */
@Injectable()
export class DashboardStatisticsService implements OnModuleInit {
  private readonly logger = new Logger(DashboardStatisticsService.name);
  private readonly memoryCache = new Map<string, CachedDashboardEntry>();
  private readonly preferredPrefCache = new Map<string, { expiresAt: number; val: string | null }>();
  private readonly CACHE_TTL_MS = 20_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional() private readonly telemetry?: DashboardTelemetryService,
    @Optional() private readonly actionCenter?: SmartActionCenterService,
    @Optional() private readonly commandCenter?: AttendanceCommandCenterService,
  ) { }

  onModuleInit() {
    this.outboxService?.subscribe('*', async (ev) => {
      if (ev?.workspaceId && ev.workspaceId !== 'global') {
        this.invalidateWorkspaceDashboardCache(ev.workspaceId);
      } else if (ev?.data?.workspaceId) {
        this.invalidateWorkspaceDashboardCache(ev.data.workspaceId);
      }
    });
  }

  invalidateWorkspaceDashboardCache(workspaceId: string, userId?: string) {
    for (const key of this.memoryCache.keys()) {
      if (userId) {
        if (key.startsWith(`dash:${workspaceId}:${userId}:`)) {
          this.memoryCache.delete(key);
        }
      } else if (key.startsWith(`dash:${workspaceId}:`)) {
        this.memoryCache.delete(key);
      }
    }
    for (const pKey of this.preferredPrefCache.keys()) {
      if (userId ? pKey === `${userId}:${workspaceId}` : pKey.endsWith(`:${workspaceId}`)) {
        this.preferredPrefCache.delete(pKey);
      }
    }
  }

  getWidgetCatalog() {
    const merged = new Map<string, any>();
    for (const w of Object.values(PART3_WIDGET_REGISTRY)) {
      merged.set(w.id, w);
    }
    for (const w of Object.values(DASHBOARD_WIDGET_CATALOG)) {
      if (!merged.has(w.id)) merged.set(w.id, w);
    }
    return Array.from(merged.values());
  }

  async getAuthorizedFilterOptions(
    userId: string,
    workspaceId: string,
    perspectiveInput?: string,
  ) {
    const secCtx = await this.authz.resolveUserSecurityContext(userId, workspaceId);
    const dashResolved = resolveDashboardsForContext(
      this.toResolutionInput(secCtx),
      null,
    );
    const perspective = (
      perspectiveInput ? perspectiveInput.toUpperCase() : dashResolved.activeDashboard
    ) as DashboardPerspectiveKey;

    if (!dashResolved.eligibleDashboards.some((d) => d.key === perspective)) {
      throw new ForbiddenException({
        code: 'DASHBOARD_PERSPECTIVE_FORBIDDEN',
        message: `You are not authorized for perspective '${perspective}'.`,
      });
    }

    const canAllDepts = secCtx.isOwner || (secCtx.permissionScopes?.['departments.view'] || '') === 'ALL';
    const canAllProjects = secCtx.isOwner || (secCtx.permissionScopes?.['project.read'] || '') === 'ALL';
    const empPermScope = secCtx.permissionScopes?.['employees.view'] || '';
    const memPermScope = secCtx.permissionScopes?.['workspace.members.read'] || '';
    const canViewMembers =
      secCtx.isOwner ||
      ((['MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW', 'PROJECT_MANAGER_OVERVIEW', 'HR_ATTENDANCE_OVERVIEW', 'OWNER_OVERVIEW', 'ADMIN_OVERVIEW'].includes(perspective)) &&
        (Boolean(empPermScope) || Boolean(memPermScope)));

    const scopedPeopleIds = (() => {
      if (secCtx.isOwner) return null;
      const effectivePeopleScope = (() => {
        if (empPermScope && memPermScope) {
          const rank: Record<string, number> = {
            NO_ACCESS: 0,
            OWN: 1,
            ASSIGNED: 2,
            SELECTED_PROJECTS: 2,
            TEAM: 3,
            DEPARTMENT: 4,
            ALL: 5,
          };
          return (rank[empPermScope] ?? 0) <= (rank[memPermScope] ?? 0) ? empPermScope : memPermScope;
        }
        return empPermScope || memPermScope;
      })();
      if (effectivePeopleScope === 'ALL') return null;
      if (!effectivePeopleScope || effectivePeopleScope === 'NO_ACCESS') return [] as string[];
      if (effectivePeopleScope === 'OWN' || effectivePeopleScope === 'ASSIGNED') {
        return [] as string[];
      }
      // TEAM / DEPARTMENT: empty managed scope yields empty dashboard people options (no fallback leak).
      const teamIds = Array.from(new Set(secCtx.managedTeamScope || []));
      return teamIds;
    })();

    let departments: Array<{ id: string; name: string }> = [];
    let projects: Array<{ id: string; name: string; color?: string | null }> = [];
    let employees: Array<{ id: string; name: string }> = [];
    let clients: Array<{ id: string; name: string }> = [];
    let statuses: Array<{ id: string; name: string; category: string; color?: string | null }> = [];

    try {
      const allowedProjIds = canAllProjects
        ? null
        : Array.from(
          new Set([
            ...(secCtx.projectAccess || []).map((p) => p.projectId),
            ...(secCtx.clientAccess || []).map((c) => c.projectId),
            ...(secCtx.guestAccess?.scopedProjectIds || []),
          ]),
        );

      const allowedDeptIds = canAllDepts
        ? null
        : Array.from(new Set([...(secCtx.departmentIds || []), ...(secCtx.managedDepartmentIds || [])]));

      const [deptRows, projRows, memberRows, clientRows, statusRows] = await Promise.all([
        secCtx.workspaceType === 'PERSONAL' || perspective === 'CLIENT_PORTAL' || perspective === 'GUEST_WORKSPACE'
          ? Promise.resolve([])
          : this.prisma.department.findMany({
            where: {
              workspaceId,
              deletedAt: null,
              ...(allowedDeptIds ? { id: { in: allowedDeptIds.length ? allowedDeptIds : ['__none__'] } } : {}),
            },
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
          }),
        this.prisma.project.findMany({
          where: {
            workspaceId,
            deletedAt: null,
            status: { not: 'ARCHIVED' },
            ...(allowedProjIds ? { id: { in: allowedProjIds.length ? allowedProjIds : ['__none__'] } } : {}),
          },
          select: { id: true, name: true, color: true },
          orderBy: { name: 'asc' },
        }),
        canViewMembers &&
        secCtx.workspaceType !== 'PERSONAL' &&
        (scopedPeopleIds === null || scopedPeopleIds.length > 0)
          ? this.prisma.workspaceMembership.findMany({
            where: {
              workspaceId,
              status: 'ACTIVE',
              ...(scopedPeopleIds !== null ? { userId: { in: scopedPeopleIds } } : {}),
            },
            include: { user: { select: { id: true, displayName: true } } },
          })
          : Promise.resolve([]),
        secCtx.isOwner || secCtx.effectivePermissions.includes('clients.read')
          ? this.prisma.client.findMany({
            where: { workspaceId, deletedAt: null, status: 'ACTIVE' },
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
          })
          : Promise.resolve([]),
        this.prisma.taskStatus.findMany({
          where: { workspaceId },
          select: { id: true, name: true, category: true, color: true },
          orderBy: { sortOrder: 'asc' },
        }),
      ]);

      departments = deptRows;
      projects = projRows;
      employees = memberRows.map((m) => ({
        id: m.userId,
        name: m.user?.displayName || 'Member',
      }));
      clients = clientRows;
      statuses = statusRows;
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        departments = Array.from(this.devStore.departments.values())
          .filter((d) => d.workspaceId === workspaceId && !d.deletedAt)
          .map((d) => ({ id: d.id, name: d.name }));
        projects = this.devStore.getWorkspaceProjects(workspaceId).map((p) => ({
          id: p.id,
          name: p.name,
          color: p.color,
        }));
        employees =
          canViewMembers && (scopedPeopleIds === null || scopedPeopleIds.length > 0)
            ? this.devStore
                .getWorkspaceMembers(workspaceId)
                .filter((m) => scopedPeopleIds === null || scopedPeopleIds.includes(m.userId))
                .map((m) => ({
                  id: m.userId,
                  name: m.user?.displayName || 'Member',
                }))
            : [];
        clients = (this.devStore.clients.get(workspaceId) || [])
          .filter((c) => !c.deletedAt)
          .map((c) => ({ id: c.id, name: c.name }));
        statuses = (this.devStore.statuses.get(workspaceId) || []).map((s) => ({
          id: s.id,
          name: s.name,
          category: s.category,
          color: s.color,
        }));
      } else {
        throw err;
      }
    }

    return {
      workspaceId,
      perspective,
      supportedFilters: DASHBOARD_REGISTRY[perspective]?.supportedFilters || [],
      options: {
        departments,
        projects,
        employees,
        clients,
        statuses,
        priorities: ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'],
        approvalStatuses: ['PENDING', 'IN_REVIEW', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED'],
        dateRanges: [
          'TODAY',
          'YESTERDAY',
          'THIS_WEEK',
          'LAST_WEEK',
          'THIS_MONTH',
          'LAST_MONTH',
          'THIS_QUARTER',
          'LAST_QUARTER',
          'THIS_YEAR',
          'LAST_YEAR',
          'ALL',
          'CUSTOM',
        ],
      },
    };
  }

  private toResolutionInput(secCtx: UserWorkspaceSecurityContext) {
    return {
      workspaceId: secCtx.workspaceId,
      workspaceType: secCtx.workspaceType,
      isOwner: secCtx.isOwner,
      isExternalClientOnly:
        secCtx.memberType === 'EXTERNAL_CLIENT' ||
        (!secCtx.membershipId && (secCtx.clientAccess || []).length > 0),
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
    };
  }

  private assertFiltersWithinScope(
    secCtx: UserWorkspaceSecurityContext,
    perspective: DashboardPerspectiveKey,
    query: DashboardOverviewQueryDto,
  ) {
    if (query.period === 'CUSTOM') {
      if (query.startDate && query.endDate) {
        const s = new Date(query.startDate);
        const e = new Date(query.endDate);
        if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || s.getTime() > e.getTime()) {
          throw new BadRequestException({
            code: 'INVALID_DATE_RANGE',
            message: 'Custom startDate must precede endDate and be valid ISO dates.',
          });
        }
        const diffDays = (e.getTime() - s.getTime()) / 86400_000;
        if (diffDays > 731) {
          throw new BadRequestException({
            code: 'DATE_RANGE_TOO_LARGE',
            message: 'Custom date range cannot exceed 731 days per dashboard query.',
          });
        }
      }
    }

    if (query.departmentId) {
      if (secCtx.workspaceType === 'PERSONAL' || perspective === 'CLIENT_PORTAL' || perspective === 'GUEST_WORKSPACE') {
        this.telemetry?.recordAuthDenial('FILTER_SCOPE_FORBIDDEN', secCtx.workspaceId, secCtx.userId);
        throw new ForbiddenException({
          code: 'FILTER_SCOPE_FORBIDDEN',
          message: 'Department filter is not permitted in this perspective.',
        });
      }
      const canAll = secCtx.isOwner || (secCtx.permissionScopes?.['departments.view'] || '') === 'ALL';
      if (!canAll) {
        const allowed = new Set([...(secCtx.departmentIds || []), ...(secCtx.managedDepartmentIds || [])]);
        if (!allowed.has(query.departmentId)) {
          this.telemetry?.recordAuthDenial('FILTER_SCOPE_FORBIDDEN', secCtx.workspaceId, secCtx.userId);
          throw new ForbiddenException({
            code: 'FILTER_SCOPE_FORBIDDEN',
            message: 'Requested department filter is outside your authorized scope.',
          });
        }
      }
    }

    if (query.projectId) {
      const canAllProj = secCtx.isOwner || (secCtx.permissionScopes?.['project.read'] || '') === 'ALL';
      if (!canAllProj) {
        const allowedProj = new Set([
          ...(secCtx.projectAccess || []).map((p) => p.projectId),
          ...(secCtx.clientAccess || []).map((c) => c.projectId),
          ...(secCtx.guestAccess?.scopedProjectIds || []),
        ]);
        if (!allowedProj.has(query.projectId)) {
          this.telemetry?.recordAuthDenial('FILTER_SCOPE_FORBIDDEN', secCtx.workspaceId, secCtx.userId);
          throw new ForbiddenException({
            code: 'FILTER_SCOPE_FORBIDDEN',
            message: 'Requested project filter is outside your authorized scope.',
          });
        }
      }
    }

    if (query.employeeId) {
      if (['MY_WORK', 'PERSONAL_OVERVIEW'].includes(perspective) && query.employeeId !== secCtx.userId) {
        this.telemetry?.recordAuthDenial('FILTER_SCOPE_FORBIDDEN', secCtx.workspaceId, secCtx.userId);
        throw new ForbiddenException({
          code: 'FILTER_SCOPE_FORBIDDEN',
          message: 'You cannot inspect another employee inside your personal work perspective.',
        });
      }
      if (!secCtx.isOwner && !secCtx.effectivePermissions.includes('employees.view')) {
        const team = new Set([secCtx.userId, ...(secCtx.managedTeamScope || [])]);
        if (!team.has(query.employeeId)) {
          this.telemetry?.recordAuthDenial('FILTER_SCOPE_FORBIDDEN', secCtx.workspaceId, secCtx.userId);
          throw new ForbiddenException({
            code: 'FILTER_SCOPE_FORBIDDEN',
            message: 'Requested employee filter is outside your authorized scope.',
          });
        }
      }
    }

    if (query.clientId) {
      if (!secCtx.isOwner && !secCtx.effectivePermissions.includes('clients.read')) {
        const allowedClient = new Set((secCtx.clientAccess || []).map((c) => c.clientId));
        if (!allowedClient.has(query.clientId)) {
          this.telemetry?.recordAuthDenial('FILTER_SCOPE_FORBIDDEN', secCtx.workspaceId, secCtx.userId);
          throw new ForbiddenException({
            code: 'FILTER_SCOPE_FORBIDDEN',
            message: 'Requested client filter is outside your authorized scope.',
          });
        }
      }
    }
  }

  async getPerspectiveOverview(
    userId: string,
    workspaceId: string,
    query: DashboardOverviewQueryDto = {},
  ) {
    const startMs = Date.now();
    const secCtx = await this.authz.resolveUserSecurityContext(userId, workspaceId);

    // Check saved preferred dashboard cleanly (memoized briefly to eliminate warm Postgres connect waits)
    const prefKey = `${userId}:${workspaceId}`;
    let savedPreferred: string | null = null;
    const cachedPref = this.preferredPrefCache.get(prefKey);
    if (cachedPref && cachedPref.expiresAt > Date.now()) {
      savedPreferred = cachedPref.val;
    } else {
      try {
        const st = await this.prisma.userWorkspaceState.findUnique({
          where: { userId_workspaceId: { userId, workspaceId } },
          select: { preferredDashboard: true },
        });
        savedPreferred = st?.preferredDashboard || null;
      } catch (err) {
        if (this.devStore?.isDatabaseConnectionError(err)) {
          savedPreferred = this.devStore.workspaceStates.get(prefKey)?.preferredDashboard || null;
        }
      }
      this.preferredPrefCache.set(prefKey, { expiresAt: Date.now() + 10_000, val: savedPreferred });
    }

    const dashResolved = resolveDashboardsForContext(
      this.toResolutionInput(secCtx),
      savedPreferred,
    );

    const eligibleKeys = dashResolved.eligibleDashboards.map((d) => d.key);
    const requestedPerspective = query.perspective
      ? (query.perspective.toUpperCase() as DashboardPerspectiveKey)
      : dashResolved.activeDashboard;

    if (!eligibleKeys.includes(requestedPerspective)) {
      this.telemetry?.recordAuthDenial('DASHBOARD_PERSPECTIVE_FORBIDDEN', workspaceId, userId);
      throw new ForbiddenException({
        code: 'DASHBOARD_PERSPECTIVE_FORBIDDEN',
        message: `You are not authorized to access dashboard perspective '${requestedPerspective}' in this workspace.`,
      });
    }

    this.assertFiltersWithinScope(secCtx, requestedPerspective, query);

    const period = (query.period || 'THIS_MONTH') as DashboardDateRangePreset;
    const filterSig = [
      period,
      query.startDate || '',
      query.endDate || '',
      query.departmentId || '',
      query.projectId || '',
      query.employeeId || '',
      query.clientId || '',
      query.status || '',
      query.priority || '',
      query.approvalStatus || '',
      query.tag || '',
      query.search || '',
    ].join('|');
    const cacheKey = `dash:${workspaceId}:${userId}:rev${secCtx.permissionRevision}:${requestedPerspective}:${filterSig}`;
    const forceFresh = query.fresh === '1' || query.fresh === 'true';
    const cached = forceFresh ? null : await this.readCache(cacheKey);
    if (cached) {
      const durationMs = Date.now() - startMs;
      this.telemetry?.recordOverviewRequest({
        workspaceId,
        userId,
        perspective: requestedPerspective,
        durationMs,
        cacheHit: true,
      });
      return {
        ...cached,
        meta: {
          ...cached.meta,
          cacheHit: true,
          durationMs,
        },
      };
    }

    const definition = DASHBOARD_REGISTRY[requestedPerspective];
    let payload: any;

    switch (requestedPerspective) {
      case 'PERSONAL_OVERVIEW':
        payload = await this.buildPersonalOverview(userId, secCtx, period, query);
        break;
      case 'CLIENT_PORTAL':
        payload = await this.buildClientPortalOverview(userId, secCtx);
        break;
      case 'GUEST_WORKSPACE':
        payload = await this.buildGuestOverview(userId, secCtx);
        break;
      case 'OWNER_OVERVIEW':
      case 'ADMIN_OVERVIEW':
        payload = await this.buildWorkspaceExecutiveOverview(
          userId,
          secCtx,
          requestedPerspective,
          period,
          query,
        );
        break;
      case 'DEPARTMENT_HEAD_OVERVIEW':
      case 'MANAGER_OVERVIEW':
        payload = await this.buildTeamOrDepartmentOverview(
          userId,
          secCtx,
          requestedPerspective,
          period,
          query,
        );
        break;
      case 'PROJECT_MANAGER_OVERVIEW':
        payload = await this.buildProjectManagerOverview(userId, secCtx, period, query);
        break;
      case 'HR_ATTENDANCE_OVERVIEW':
        payload = await this.buildHrAttendanceOverview(userId, secCtx, query);
        break;
      case 'MY_WORK':
      default:
        payload = await this.buildMyWorkOverview(userId, secCtx, period, query);
        break;
    }

    // Attach scoped Action Center summary so widget ecosystems share authoritative single-fetch data
    const actionCenterSummary = this.actionCenter
      ? await this.actionCenter
        .getActionCenter(userId, workspaceId, {
          perspective: requestedPerspective,
          projectId: query.projectId,
          departmentId: query.departmentId,
        })
        .catch(() => null)
      : null;

    const durationMs = Date.now() - startMs;
    this.telemetry?.recordOverviewRequest({
      workspaceId,
      userId,
      perspective: requestedPerspective,
      durationMs,
      cacheHit: false,
    });

    const authorizedWidgets = resolveAuthorizedWidgetsForContext(secCtx, requestedPerspective);
    const activeFilterEntries: Record<string, any> = {};
    for (const [fk, fv] of Object.entries(query)) {
      if (fv !== undefined && fv !== '' && !['perspective', 'fresh'].includes(fk)) {
        activeFilterEntries[fk] = fv;
      }
    }

    const result = {
      perspective: requestedPerspective,
      definition,
      context: {
        workspaceId: secCtx.workspaceId,
        workspaceName: secCtx.workspaceName,
        workspaceType: secCtx.workspaceType,
        role: secCtx.role,
        isOwner: secCtx.isOwner,
        memberType: secCtx.memberType,
        designation: secCtx.designation,
        permissionRevision: secCtx.permissionRevision,
        enabledModules: secCtx.enabledModules,
        isCustomRole: Boolean(secCtx.role && !secCtx.role.isSystemRole),
      },
      ...payload,
      sections: {
        ...(payload.sections || {}),
        actionCenter: actionCenterSummary,
      },
      authorizedWidgets,
      appliedFilters: activeFilterEntries,
      meta: {
        period,
        computedAt: new Date().toISOString(),
        durationMs,
        cacheHit: false,
      },
    };

    await this.writeCache(cacheKey, result);
    return result;
  }

  // =========================================================================
  // 1. OWNER & ADMINISTRATOR WORKSPACE EXECUTIVE DASHBOARDS
  // =========================================================================

  private async buildWorkspaceExecutiveOverview(
    userId: string,
    secCtx: UserWorkspaceSecurityContext,
    perspective: 'OWNER_OVERVIEW' | 'ADMIN_OVERVIEW',
    period: string,
    query: DashboardOverviewQueryDto,
  ) {
    const isOwnerView = perspective === 'OWNER_OVERVIEW' && secCtx.isOwner;
    const permSet = new Set(secCtx.effectivePermissions || []);
    const modSet = new Set((secCtx.enabledModules || []).map((m) => m.toLowerCase()));
    const hasMod = (m: string) =>
      modSet.has(m.toLowerCase()) && secCtx.memberModuleAccess?.[m] !== false;
    const hasPerm = (p: string) => secCtx.isOwner || permSet.has(p);

    const workspace = await this.safeLoadWorkspaceMeta(secCtx.workspaceId);
    const boundaries = resolveWorkspaceTimeBoundaries(
      workspace.timezone || 'UTC',
      new Date(),
      period as DashboardDateRangePreset,
      query.startDate,
      query.endDate,
    );

    const { tasks: rawTasks, projects, departments, members, employees, clientCount, pendingInvites, approvals, clientApprovals, activeAutomations, failedAutomations, recentActivity, todayAttendance, todayLeaves, unconfiguredAlerts } =
      await this.fetchWorkspaceOperationalDataset(secCtx, boundaries, query, isOwnerView);

    const tasks = applyGlobalFiltersToTasks(rawTasks, query, boundaries);
    const taskMetrics = withCurrentDueCounts(computeStandardizedTaskMetrics(tasks, boundaries), rawTasks, query, boundaries);
    const filteredProjects = query.projectId
      ? projects.filter((p) => p.id === query.projectId)
      : projects;
    const projectCards = this.buildProjectCardSummaries(filteredProjects, tasks);
    const departmentSummaries = hasMod('departments')
      ? this.buildDepartmentSummaries(
          query.departmentId ? departments.filter((d) => d.id === query.departmentId) : departments,
          employees,
          filteredProjects,
          tasks,
          boundaries,
        )
      : [];

    const unavailableModules: Array<{ module: string; reason: string }> = [];
    if (!hasMod('attendance')) unavailableModules.push({ module: 'attendance', reason: 'MODULE_DISABLED' });
    if (!hasMod('clients')) unavailableModules.push({ module: 'clients', reason: 'MODULE_DISABLED' });
    if (!hasMod('automation')) unavailableModules.push({ module: 'automation', reason: 'MODULE_DISABLED' });

    const canViewBilling =
      isOwnerView && (secCtx.isOwner || hasPerm('workspace.billing.view') || hasPerm('billing.manage'));
    const billingSummary = canViewBilling
      ? {
        available: true,
        planCode: workspace.subscription?.planCode || 'FREE',
        planName: workspace.subscription?.planName || 'Free Plan',
        status: workspace.subscription?.status || 'ACTIVE',
        memberLimit: workspace.subscription?.memberLimit ?? 25,
        activeMembers: members.filter((m) => m.status === 'ACTIVE').length,
        storageLimitMb: workspace.subscription?.storageLimitMb ?? 5120,
        walletBalanceCents: workspace.subscription?.walletBalanceCents ?? 0,
        walletCurrency: workspace.subscription?.walletCurrency || 'USD',
      }
      : null;

    const attendanceSummary =
      hasMod('attendance') && hasPerm('attendance.view')
        ? computeAttendanceSummary({
          employees: employees.filter((e) => e.status === 'ACTIVE'),
          todayRecords: todayAttendance,
          approvedLeavesToday: todayLeaves,
          workEndTime: workspace.settings?.workEndTime,
          boundaries,
        })
        : null;

    const alerts: Array<{ id: string; severity: 'INFO' | 'WARNING' | 'ERROR'; title: string; detail: string; href?: string }> = [];
    if (taskMetrics.overdueTasks > 0) {
      alerts.push({
        id: 'overdue_tasks',
        severity: 'WARNING',
        title: `${taskMetrics.overdueTasks} overdue task${taskMetrics.overdueTasks === 1 ? '' : 's'}`,
        detail: 'Tasks have passed their due dates across active workspace scope.',
        href: '/overdue',
      });
    }
    if (taskMetrics.unassignedTasks > 0) {
      alerts.push({
        id: 'unassigned_tasks',
        severity: 'INFO',
        title: `${taskMetrics.unassignedTasks} unassigned task${taskMetrics.unassignedTasks === 1 ? '' : 's'}`,
        detail: 'Unassigned items need owner or member allocation.',
        href: '/my-tasks?filter=unassigned',
      });
    }
    if (failedAutomations > 0) {
      alerts.push({
        id: 'failed_automations',
        severity: 'ERROR',
        title: `${failedAutomations} automation execution failure${failedAutomations === 1 ? '' : 's'}`,
        detail: 'Check workflow automation logs for failed triggers.',
        href: '/automations',
      });
    }
    alerts.push(...unconfiguredAlerts);

    const activeMembersCount = members.filter((m) => m.status === 'ACTIVE').length;
    const suspendedMembersCount = members.filter((m) => m.status === 'SUSPENDED').length;

    return {
      workspaceMeta: {
        name: workspace.name,
        logoUrl: workspace.logoUrl,
        brandName: workspace.brandName,
        brandColor: workspace.brandColor,
        timezone: boundaries.timezone,
      },
      summary: {
        totalEmployees: employees.length,
        activeEmployees: employees.filter((e) => e.status === 'ACTIVE').length,
        activeMembers: activeMembersCount,
        suspendedMembers: suspendedMembersCount,
        totalDepartments: hasMod('departments') ? departments.length : null,
        totalClients: hasMod('clients') && hasPerm('clients.read') ? clientCount : null,
        activeProjects: projects.filter((p) => p.status === 'ACTIVE').length,
        totalProjects: projects.length,
        pendingInvitations: pendingInvites,
        pendingApprovals: approvals.filter((a) => ['PENDING', 'IN_REVIEW'].includes(a.status)).length,
        pendingClientApprovals: hasMod('clients') ? clientApprovals : null,
        ...taskMetrics,
      },
      charts: {
        completionTrend: taskMetrics.completionTrend,
        statusDistribution: taskMetrics.statusDistribution,
        priorityBreakdown: taskMetrics.priorityBreakdown,
        upcomingDeadlines: taskMetrics.upcomingDeadlines,
        departmentPerformance: departmentSummaries.map((d) => ({
          id: d.id,
          name: d.name,
          completed: d.completedTasks,
          pending: d.pendingTasks,
          overdue: d.overdueTasks,
          completionRate: d.completionRate ?? 0,
        })),
        projectCompletionRates: projectCards.slice(0, 8).map((p) => ({
          id: p.id,
          name: p.name,
          progress: p.progress,
          health: p.health,
        })),
        workloadDistribution: this.computeTeamWorkloadRows(members, employees, tasks, boundaries).slice(0, 10),
      },
      sections: {
        departments: departmentSummaries,
        projects: projectCards.slice(0, 8),
        pendingApprovals: approvals.slice(0, 8),
        recentActivity: (await maskFieldActivity(this.prisma, secCtx.userId, secCtx.workspaceId, recentActivity as any[])).slice(0, 12),
        attendanceSummary,
        operationsHealth: {
          automations: hasMod('automation')
            ? { available: true, activeRules: activeAutomations, failedExecutionsRecent: failedAutomations }
            : { available: false, reason: 'MODULE_DISABLED' },
          integrations: workspace.integrationHealth,
        },
        billingSummary,
        restrictions: isOwnerView
          ? { canTransferOwnership: true, canDeleteWorkspace: true, canManageBilling: canViewBilling }
          : { canTransferOwnership: false, canDeleteWorkspace: false, canManageBilling: false },
      },
      alerts,
      unavailableModules,
      periodApplied: period,
    };
  }

  // =========================================================================
  // 2. DEPARTMENT HEAD & MANAGER DASHBOARDS
  // =========================================================================

  private async buildTeamOrDepartmentOverview(
    userId: string,
    secCtx: UserWorkspaceSecurityContext,
    perspective: 'DEPARTMENT_HEAD_OVERVIEW' | 'MANAGER_OVERVIEW',
    period: string,
    query: DashboardOverviewQueryDto,
  ) {
    const workspace = await this.safeLoadWorkspaceMeta(secCtx.workspaceId);
    const boundaries = resolveWorkspaceTimeBoundaries(
      workspace.timezone || 'UTC',
      new Date(),
      period as DashboardDateRangePreset,
      query.startDate,
      query.endDate,
    );
    const permSet = new Set(secCtx.effectivePermissions || []);
    const modSet = new Set((secCtx.enabledModules || []).map((m) => m.toLowerCase()));
    const hasMod = (m: string) =>
      modSet.has(m.toLowerCase()) && secCtx.memberModuleAccess?.[m] !== false;
    const hasPerm = (p: string) => secCtx.isOwner || permSet.has(p);

    const isDeptHead = perspective === 'DEPARTMENT_HEAD_OVERVIEW';
    const data = await this.fetchScopedTeamDataset(secCtx, isDeptHead, query, boundaries);
    const unfilteredTasks = data.tasks;
    data.tasks = applyGlobalFiltersToTasks(data.tasks, query, boundaries);
    const taskMetrics = withCurrentDueCounts(
      computeStandardizedTaskMetrics(data.tasks, boundaries),
      unfilteredTasks,
      query,
      boundaries,
    );

    const assignedByMe = data.tasks
      .filter((t) => t.createdBy === userId && !['DONE', 'CANCELLED'].includes(t.status?.category || ''))
      .slice(0, 10);
    const assignedToTeam = data.tasks
      .filter((t) => !['DONE', 'CANCELLED'].includes(t.status?.category || ''))
      .slice(0, 12);
    const overdueTeam = data.tasks
      .filter(
        (t) =>
          !['DONE', 'CANCELLED'].includes(t.status?.category || '') &&
          t.dueDate &&
          new Date(t.dueDate).getTime() < Date.now(),
      )
      .slice(0, 10);
    const upcomingTeam = data.tasks
      .filter(
        (t) =>
          !['DONE', 'CANCELLED'].includes(t.status?.category || '') &&
          t.dueDate &&
          new Date(t.dueDate).getTime() > boundaries.endOfTodayUtc.getTime(),
      )
      .slice(0, 10);
    const returnedTasks = data.tasks
      .filter((t) => ['CHANGES_REQUESTED', 'REJECTED'].includes((t.approvalStatus || '').toUpperCase()))
      .slice(0, 8);
    const unassignedTasks = data.tasks
      .filter(
        (t) =>
          !['DONE', 'CANCELLED'].includes(t.status?.category || '') &&
          (t.assignments || []).length === 0 &&
          !t.primaryAssigneeId,
      )
      .slice(0, 8);

    const showWorkload = secCtx.isOwner || secCtx.effectivePermissions.includes('workload.read');
    const workloadRows = this.computeTeamWorkloadRows(
      data.teamMembers,
      data.employees,
      data.tasks,
      boundaries,
    );

    const attendanceSummary =
      hasMod('attendance') && hasPerm('attendance.view')
        ? computeAttendanceSummary({
          employees: data.employees,
          todayRecords: data.todayAttendance,
          approvedLeavesToday: data.todayLeaves,
          workEndTime: workspace.settings?.workEndTime,
          boundaries,
        })
        : null;

    const totalTeamTimeSeconds = data.timeEntries.reduce(
      (sum, te) => sum + Number(te.durationSeconds || 0),
      0,
    );

    return {
      workspaceMeta: {
        name: workspace.name,
        logoUrl: workspace.logoUrl,
        timezone: boundaries.timezone,
      },
      summary: {
        teamMemberCount: data.authorizedUserIds.length,
        managedDepartmentsCount: data.departments.length,
        availableMembersCount: attendanceSummary
          ? attendanceSummary.presentToday + attendanceSummary.notCheckedIn
          : null,
        pendingApprovalCount: data.approvals.length,
        checklistProofReviewCount: data.checklistReviewQueue.length,
        recordedTeamSeconds: totalTeamTimeSeconds,
        ...taskMetrics,
      },
      charts: {
        completionTrend: taskMetrics.completionTrend,
        statusDistribution: taskMetrics.statusDistribution,
        upcomingDeadlines: taskMetrics.upcomingDeadlines,
        teamWorkload: showWorkload ? workloadRows : [],
      },
      sections: {
        managedDepartments: this.buildDepartmentSummaries(
          data.departments,
          data.employees,
          data.projects,
          data.tasks,
          boundaries,
        ),
        teamWorkload: showWorkload ? workloadRows : [],
        taskQueues: {
          assignedByMe: assignedByMe.map(this.formatTaskPreview),
          assignedToTeam: assignedToTeam.map(this.formatTaskPreview),
          overdueTeam: overdueTeam.map(this.formatTaskPreview),
          upcomingTeam: upcomingTeam.map(this.formatTaskPreview),
          returnedTasks: returnedTasks.map(this.formatTaskPreview),
          unassignedTasks: unassignedTasks.map(this.formatTaskPreview),
        },
        approvalsQueue: data.approvals.slice(0, 10),
        checklistReviewQueue: data.checklistReviewQueue.slice(0, 10),
        projectSummaries: this.buildProjectCardSummaries(data.projects, data.tasks).slice(0, 6),
        attendanceSummary,
        pendingLeaveRequests: hasMod('leave') && hasPerm('leave.view') ? data.pendingLeaves : null,
      },
      alerts: [],
      unavailableModules: [
        ...(!hasMod('attendance') || !hasPerm('attendance.view')
          ? [{ module: 'attendance', reason: !hasMod('attendance') ? 'MODULE_DISABLED' : 'PERMISSION_DENIED' }]
          : []),
      ],
      periodApplied: period,
    };
  }

  // =========================================================================
  // 3. PROJECT MANAGER DASHBOARD
  // =========================================================================

  private async buildProjectManagerOverview(
    userId: string,
    secCtx: UserWorkspaceSecurityContext,
    period: string,
    query: DashboardOverviewQueryDto,
  ) {
    const workspace = await this.safeLoadWorkspaceMeta(secCtx.workspaceId);
    const boundaries = resolveWorkspaceTimeBoundaries(
      workspace.timezone || 'UTC',
      new Date(),
      period as DashboardDateRangePreset,
      query.startDate,
      query.endDate,
    );

    const managedProjectIds = (secCtx.projectAccess || [])
      .filter((p) => ['OWNER', 'MANAGER', 'PROJECT_MANAGER'].includes((p.role || '').toUpperCase()))
      .map((p) => p.projectId);

    const canManageAll =
      secCtx.isOwner || (secCtx.permissionScopes?.['project.update'] || '') === 'ALL';

    const { projects, tasks: rawTasks, milestones, approvals, clientApprovals, timeEntries, members } =
      await this.fetchProjectManagerDataset(
        secCtx.workspaceId,
        userId,
        canManageAll ? null : managedProjectIds,
        query,
      );

    const tasks = applyGlobalFiltersToTasks(rawTasks, query, boundaries);
    const taskMetrics = withCurrentDueCounts(computeStandardizedTaskMetrics(tasks, boundaries), rawTasks, query, boundaries);
    const projectCards = this.buildProjectCardSummaries(projects, tasks, milestones, approvals, clientApprovals);

    const totalEstimatedMinutes = tasks.reduce(
      (sum, t) => sum + Number(t.estimatedMinutes || 0),
      0,
    );
    const totalRecordedSeconds = timeEntries.reduce(
      (sum, e) => sum + Number(e.durationSeconds || 0),
      0,
    );

    const healthBreakdown = {
      ON_TRACK: projectCards.filter((p) => p.health === 'ON_TRACK').length,
      AT_RISK: projectCards.filter((p) => p.health === 'AT_RISK').length,
      DELAYED: projectCards.filter((p) => p.health === 'DELAYED').length,
      COMPLETED: projectCards.filter((p) => p.health === 'COMPLETED').length,
      ON_HOLD: projectCards.filter((p) => p.health === 'ON_HOLD').length,
    };

    const deptContributionMap = new Map<string, { departmentId: string; name: string; total: number; completed: number }>();
    for (const t of deduplicateById(tasks)) {
      if (t.department) {
        const cur = deptContributionMap.get(t.department.id) || {
          departmentId: t.department.id,
          name: t.department.name,
          total: 0,
          completed: 0,
        };
        cur.total++;
        if (t.status?.category === 'DONE') cur.completed++;
        deptContributionMap.set(t.department.id, cur);
      }
    }

    return {
      workspaceMeta: {
        name: workspace.name,
        logoUrl: workspace.logoUrl,
        timezone: boundaries.timezone,
      },
      summary: {
        managedProjects: projectCards.length,
        activeProjects: projectCards.filter((p) => p.status === 'ACTIVE').length,
        completedProjects: projectCards.filter((p) => p.status === 'COMPLETED').length,
        upcomingMilestones: milestones.filter(
          (m) => m.status !== 'COMPLETED' && m.targetDate && new Date(m.targetDate).getTime() >= boundaries.startOfTodayUtc.getTime(),
        ).length,
        pendingInternalApprovals: approvals.length,
        pendingClientApprovals: clientApprovals.length,
        estimatedHours: Math.round((totalEstimatedMinutes / 60) * 10) / 10,
        recordedHours: Math.round((totalRecordedSeconds / 3600) * 10) / 10,
        healthBreakdown,
        ...taskMetrics,
      },
      charts: {
        completionTrend: taskMetrics.completionTrend,
        statusDistribution: taskMetrics.statusDistribution,
        projectHealthChart: [
          { key: 'ON_TRACK', label: 'On Track', count: healthBreakdown.ON_TRACK, color: '#10b981' },
          { key: 'AT_RISK', label: 'At Risk', count: healthBreakdown.AT_RISK, color: '#f59e0b' },
          { key: 'DELAYED', label: 'Delayed', count: healthBreakdown.DELAYED, color: '#ef4444' },
          { key: 'COMPLETED', label: 'Completed', count: healthBreakdown.COMPLETED, color: '#6366f1' },
          { key: 'ON_HOLD', label: 'On Hold', count: healthBreakdown.ON_HOLD, color: '#64748b' },
        ],
      },
      sections: {
        projects: projectCards,
        upcomingMilestones: milestones
          .filter((m) => m.status !== 'COMPLETED')
          .slice(0, 10),
        pendingDeliverables: clientApprovals.slice(0, 8),
        pendingInternalApprovals: approvals.slice(0, 8),
        departmentContributions: Array.from(deptContributionMap.values()),
        projectTeamWorkload: this.computeTeamWorkloadRows(members, [], tasks, boundaries).slice(0, 10),
      },
      alerts: [],
      unavailableModules: [],
      periodApplied: period,
    };
  }

  // =========================================================================
  // 4. EMPLOYEE / MY WORK DASHBOARD
  // =========================================================================

  private async buildMyWorkOverview(
    userId: string,
    secCtx: UserWorkspaceSecurityContext,
    period: string,
    query: DashboardOverviewQueryDto,
  ) {
    const workspace = await this.safeLoadWorkspaceMeta(secCtx.workspaceId);
    const boundaries = resolveWorkspaceTimeBoundaries(
      workspace.timezone || 'UTC',
      new Date(),
      period as DashboardDateRangePreset,
      query.startDate,
      query.endDate,
    );
    const modSet = new Set((secCtx.enabledModules || []).map((m) => m.toLowerCase()));
    const permSet = new Set(secCtx.effectivePermissions || []);
    const hasMod = (m: string) =>
      modSet.has(m.toLowerCase()) && secCtx.memberModuleAccess?.[m] !== false;
    const hasPerm = (p: string) => secCtx.isOwner || permSet.has(p);

    const data = await this.fetchMyWorkDataset(
      secCtx.workspaceId,
      userId,
      boundaries,
      hasMod('attendance') && hasPerm('attendance.view'),
      hasMod('leave') && hasPerm('leave.view'),
      hasMod('time_tracking'),
      hasMod('checklists'),
      query,
    );

    const unfilteredTasks = data.tasks;
    data.tasks = applyGlobalFiltersToTasks(data.tasks, query, boundaries);
    const taskMetrics = withCurrentDueCounts(
      computeStandardizedTaskMetrics(data.tasks, boundaries),
      unfilteredTasks,
      query,
      boundaries,
    );
    const now = new Date();

    const activeTasks = data.tasks.filter(
      (t) => !['DONE', 'CANCELLED'].includes((t.status?.category || '').toUpperCase()),
    );

    const focusList = activeTasks
      .map((t) => ({
        ...this.formatTaskPreview(t),
        ...scoreFocusTask(t, boundaries, now),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);

    const dueToday = activeTasks.filter(
      (t) =>
        t.dueDate &&
        new Date(t.dueDate).getTime() >= boundaries.startOfTodayUtc.getTime() &&
        new Date(t.dueDate).getTime() <= boundaries.endOfTodayUtc.getTime(),
    );
    const overdue = activeTasks.filter(
      (t) => t.dueDate && new Date(t.dueDate).getTime() < now.getTime(),
    );
    const upcoming = activeTasks.filter(
      (t) => t.dueDate && new Date(t.dueDate).getTime() > boundaries.endOfTodayUtc.getTime(),
    );
    const inProgress = activeTasks.filter((t) => (t.status?.category || '').toUpperCase() === 'ACTIVE');
    const completed = data.tasks.filter((t) => (t.status?.category || '').toUpperCase() === 'DONE');
    const recurring = activeTasks.filter((t) => Boolean(t.recurrenceSeriesId || t.isRecurrenceOccurrence));
    const awaitingApproval = data.tasks.filter((t) =>
      ['PENDING', 'IN_REVIEW', 'SUBMITTED'].includes((t.approvalStatus || '').toUpperCase()),
    );
    const returned = data.tasks.filter((t) =>
      ['CHANGES_REQUESTED', 'REJECTED'].includes((t.approvalStatus || '').toUpperCase()),
    );
    const highPriority = activeTasks.filter((t) => ['URGENT', 'HIGH'].includes((t.priority || '').toUpperCase()));

    // My Projects: compute ONLY counts from tasks assigned to the user — never expose hidden project tasks
    const projectMap = new Map<string, any>();
    for (const p of data.projects) {
      projectMap.set(p.id, {
        id: p.id,
        name: p.name,
        color: p.color,
        status: p.status,
        dueDate: p.dueDate,
        progress: p.progress || 0,
        myTaskCount: 0,
        myOverdueCount: 0,
      });
    }
    for (const t of data.tasks) {
      if (t.projectId && projectMap.has(t.projectId)) {
        const entry = projectMap.get(t.projectId);
        entry.myTaskCount++;
        if (
          !['DONE', 'CANCELLED'].includes(t.status?.category || '') &&
          t.dueDate &&
          new Date(t.dueDate).getTime() < now.getTime()
        ) {
          entry.myOverdueCount++;
        }
      }
    }

    const totalEstimatedMinutes = activeTasks.reduce((s, t) => s + Number(t.estimatedMinutes || 0), 0);

    return {
      workspaceMeta: {
        name: workspace.name,
        logoUrl: workspace.logoUrl,
        timezone: boundaries.timezone,
      },
      summary: {
        ...taskMetrics,
        estimatedActiveHours: Math.round((totalEstimatedMinutes / 60) * 10) / 10,
        checklistPendingCount: data.checklists.filter((c) => !c.isCompleted).length,
        checklistReturnedCount: data.checklists.filter((c) => c.approvalStatus === 'CHANGES_REQUESTED').length,
        unreadNotifications: data.notifications.filter((n) => !n.readAt).length,
      },
      charts: {
        completionTrend: taskMetrics.completionTrend,
        statusDistribution: taskMetrics.statusDistribution,
      },
      sections: {
        todaysFocus: focusList,
        workQueues: {
          assigned: activeTasks.slice(0, 15).map(this.formatTaskPreview),
          dueToday: dueToday.map(this.formatTaskPreview),
          overdue: overdue.map(this.formatTaskPreview),
          upcoming: upcoming.slice(0, 12).map(this.formatTaskPreview),
          inProgress: inProgress.map(this.formatTaskPreview),
          completed: completed.slice(0, 10).map(this.formatTaskPreview),
          recurring: recurring.map(this.formatTaskPreview),
          awaitingApproval: awaitingApproval.map(this.formatTaskPreview),
          returnedForCorrection: returned.map(this.formatTaskPreview),
          highPriority: highPriority.map(this.formatTaskPreview),
        },
        myProjects: Array.from(projectMap.values()),
        myChecklists: data.checklists.slice(0, 15),
        myTime: hasMod('time_tracking')
          ? data.timeSummary
          : { available: false, reason: 'MODULE_DISABLED' },
        myAttendance:
          hasMod('attendance') && hasPerm('attendance.view')
            ? data.attendanceSummary
            : { available: false, reason: !hasMod('attendance') ? 'MODULE_DISABLED' : 'PERMISSION_DENIED' },
        myInbox: data.notifications.slice(0, 12),
      },
      alerts: [],
      unavailableModules: [
        ...(!hasMod('time_tracking') ? [{ module: 'time_tracking', reason: 'MODULE_DISABLED' }] : []),
        ...(!hasMod('attendance') ? [{ module: 'attendance', reason: 'MODULE_DISABLED' }] : []),
      ],
      periodApplied: period,
    };
  }

  // =========================================================================
  // 5. HR & ATTENDANCE MANAGER DASHBOARD
  // =========================================================================

  private async buildHrAttendanceOverview(
    actorId: string,
    secCtx: UserWorkspaceSecurityContext,
    query: DashboardOverviewQueryDto,
  ) {
    const workspace = await this.safeLoadWorkspaceMeta(secCtx.workspaceId);
    const boundaries = resolveWorkspaceTimeBoundaries(workspace.timezone || 'UTC');

    const { employees, todayRecords, historicalRecords, approvedLeavesToday, pendingLeaves, upcomingApprovedLeaves, departments } =
      await this.fetchHrDataset(secCtx.workspaceId, boundaries, query);

    const summary = computeAttendanceSummary({
      employees,
      todayRecords,
      approvedLeavesToday,
      workEndTime: workspace.settings?.workEndTime,
      boundaries,
    });

    const activeAdapters =
      typeof (this.prisma as any).attendanceDeviceAdapter?.findMany === 'function'
        ? await (this.prisma as any).attendanceDeviceAdapter
            .findMany({
              where: { workspaceId: secCtx.workspaceId, isActive: true },
              select: {
                id: true,
                name: true,
                providerType: true,
                lastSyncAt: true,
                lastSyncStatus: true,
                _count: { select: { credentials: true } },
              },
              take: 25,
            })
            .catch(() => [])
        : [];
    const biometricAvailable = activeAdapters.length > 0;

    const ccOverview =
      this.commandCenter &&
      (await this.commandCenter
        .getOverview(actorId, secCtx.workspaceId, {
          departmentId: query.departmentId,
        } as any)
        .catch(() => null));

    // Build 7-day trend from real records
    const trendDays: Array<{ date: string; present: number; late: number; onLeave: number; absent: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(boundaries.startOfTodayUtc.getTime() - i * 86400_000);
      const dayKey = d.toISOString().slice(0, 10);
      const recs = historicalRecords.filter((r) => String(r.date).slice(0, 10) === dayKey);
      trendDays.push({
        date: dayKey,
        present: recs.filter((r) => ['PRESENT', 'HALF_DAY', 'REMOTE'].includes(r.status)).length,
        late: recs.filter((r) => r.status === 'LATE').length,
        onLeave: recs.filter((r) => r.status === 'ON_LEAVE').length,
        absent: recs.filter((r) => r.status === 'ABSENT').length,
      });
    }

    const deptAttMap = new Map<string, { id: string; name: string; employees: number; present: number; late: number }>();
    for (const d of departments) {
      deptAttMap.set(d.id, { id: d.id, name: d.name, employees: 0, present: 0, late: 0 });
    }
    const recByEmpKey = new Map<string, any>();
    for (const r of todayRecords) {
      if (r.employeeId) recByEmpKey.set(r.employeeId, r);
      if (r.userId) recByEmpKey.set(r.userId, r);
    }
    for (const emp of employees) {
      if (emp.departmentId && deptAttMap.has(emp.departmentId)) {
        const entry = deptAttMap.get(emp.departmentId)!;
        entry.employees++;
        const r = recByEmpKey.get(emp.id) || (emp.userId ? recByEmpKey.get(emp.userId) : undefined);
        if (r?.status === 'LATE') entry.late++;
        else if (r?.checkInAt) entry.present++;
      }
    }

    return {
      workspaceMeta: {
        name: workspace.name,
        logoUrl: workspace.logoUrl,
        timezone: boundaries.timezone,
        workStartTime: workspace.settings?.workStartTime || '09:00',
        workEndTime: workspace.settings?.workEndTime || '18:00',
      },
      summary: {
        ...summary,
        pendingLeaveRequests: pendingLeaves.length,
        pendingAttendanceApprovals: todayRecords.filter((r) => !r.approvedAt).length,
        ...(ccOverview?.summary
          ? {
              currentlyWorking: ccOverview.summary.currentlyWorking,
              employeesOnBreak: ccOverview.summary.employeesOnBreak,
              checkedOutEmployees: ccOverview.summary.checkedOutEmployees,
              remoteAndWfhEmployees: ccOverview.summary.remoteAndWfhEmployees,
              fieldEmployees: ccOverview.summary.fieldEmployees,
              onDutyEmployees: ccOverview.summary.onDutyEmployees,
              attendanceRate: ccOverview.summary.attendanceRate,
              scheduleAdherence: ccOverview.summary.scheduleAdherence,
              pendingVerification: ccOverview.summary.pendingVerification,
              approvedOvertimeHours: ccOverview.summary.approvedOvertimeHours,
            }
          : {}),
      },
      commandCenter: ccOverview || null,
      charts: {
        dailyTrend: trendDays,
        departmentAttendance: Array.from(deptAttMap.values()),
      },
      sections: {
        employeeAttendanceToday: summary.rows,
        pendingLeaveRequests: pendingLeaves,
        upcomingApprovedLeaves,
        attendanceExceptions: summary.rows.filter((r) => r.hasException),
        biometricDevices: biometricAvailable
          ? {
              available: true,
              activeAdaptersCount: activeAdapters.length,
              adapters: activeAdapters.map((a: any) => ({
                id: a.id,
                name: a.name,
                providerType: a.providerType,
                lastSyncAt: a.lastSyncAt,
                lastSyncStatus: a.lastSyncStatus,
                enrolledCredentialsCount: a._count?.credentials ?? 0,
              })),
            }
          : {
              available: false,
              reason: 'BIOMETRIC_DEVICE_NOT_CONFIGURED',
              message: 'No biometric or access-control device adapters are configured in this workspace.',
            },
        myOwnAttendance: todayRecords.find((r) => r.userId === actorId) || null,
      },
      alerts: [],
      unavailableModules: biometricAvailable
        ? []
        : [{ module: 'biometric_devices', reason: 'BIOMETRIC_DEVICE_NOT_CONFIGURED' }],
    };
  }

  // =========================================================================
  // 6. DEDICATED EXTERNAL CLIENT PORTAL OVERVIEW
  // =========================================================================

  private async buildClientPortalOverview(
    userId: string,
    secCtx: UserWorkspaceSecurityContext,
  ) {
    try {
      const memberships = await this.prisma.projectClient.findMany({
        where: {
          userId,
          status: 'ACTIVE',
          client: { status: 'ACTIVE', deletedAt: null },
          project: {
            deletedAt: null,
            status: { not: 'ARCHIVED' },
            clientPortalEnabled: true,
          },
        },
        include: {
          client: { select: { id: true, name: true, companyName: true, logoUrl: true } },
          project: {
            select: {
              id: true,
              workspaceId: true,
              name: true,
              description: true,
              status: true,
              progress: true,
              progressStatus: true,
              startDate: true,
              dueDate: true,
              workspace: { select: { id: true, name: true, logoUrl: true, brandColor: true } },
              owner: { select: { id: true, displayName: true, avatarUrl: true } },
            },
          },
        },
      });

      const projectIds = memberships.map((m) => m.projectId);
      const clientIds = memberships.map((m) => m.clientId);

      const [pendingApprovals, sharedMilestones, sharedTasks, notifications] =
        projectIds.length > 0
          ? await Promise.all([
            this.prisma.clientApproval.findMany({
              where: {
                projectId: { in: projectIds },
                status: 'AWAITING_CLIENT_APPROVAL',
                OR: [{ clientId: null }, { clientId: { in: clientIds } }],
              },
              orderBy: { createdAt: 'desc' },
              take: 20,
            }),
            this.prisma.milestone.findMany({
              where: {
                projectId: { in: projectIds },
                visibility: { in: ['CLIENT_VISIBLE', 'SELECTED_CLIENTS'] },
              },
              orderBy: { targetDate: 'asc' },
              take: 20,
            }),
            this.prisma.task.findMany({
              where: {
                projectId: { in: projectIds },
                deletedAt: null,
                isArchived: false,
                visibility: { in: ['CLIENT_VISIBLE', 'SELECTED_CLIENTS'] },
              },
              select: {
                id: true,
                taskKey: true,
                title: true,
                dueDate: true,
                priority: true,
                clientApprovalStatus: true,
                projectId: true,
                status: { select: { name: true, category: true, color: true } },
              },
              take: 30,
            }),
            this.prisma.notification.findMany({
              where: {
                recipientUserId: userId,
                archivedAt: null,
                resourceType: 'project',
                resourceId: { in: projectIds },
              },
              orderBy: { createdAt: 'desc' },
              take: 20,
            }),
          ])
          : [[], [], [], []];

      const completedSharedTasks = sharedTasks.filter((t) => t.status?.category === 'DONE').length;

      return {
        workspaceMeta: {
          name: memberships[0]?.project?.workspace?.name || secCtx.workspaceName,
          logoUrl: memberships[0]?.project?.workspace?.logoUrl || null,
          timezone: 'UTC',
        },
        summary: {
          sharedProjects: memberships.length,
          pendingApprovals: pendingApprovals.length,
          upcomingMilestones: sharedMilestones.filter((m) => m.status !== 'COMPLETED').length,
          completedMilestones: sharedMilestones.filter((m) => m.status === 'COMPLETED').length,
          sharedTasksTotal: sharedTasks.length,
          sharedTasksCompleted: completedSharedTasks,
          unreadNotifications: notifications.filter((n) => !n.readAt).length,
        },
        charts: {
          projectProgressBars: memberships.map((m) => ({
            id: m.project.id,
            name: m.project.name,
            progress: Math.round(m.project.progress || 0),
          })),
        },
        sections: {
          projects: memberships.map((m) => ({
            id: m.project.id,
            name: m.project.name,
            description: m.project.description,
            status: m.project.status,
            progress: m.project.progress,
            dueDate: m.project.dueDate,
            workspaceName: m.project.workspace.name,
            contactPerson: m.project.owner,
            clientName: m.client.name,
          })),
          pendingDeliverables: pendingApprovals,
          sharedMilestones,
          sharedTasks,
          notifications,
        },
        alerts: [],
        unavailableModules: [],
      };
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.warnFallback('buildClientPortalOverview');
        return {
          workspaceMeta: { name: secCtx.workspaceName, logoUrl: null, timezone: 'UTC' },
          summary: {
            sharedProjects: 0,
            pendingApprovals: 0,
            upcomingMilestones: 0,
            completedMilestones: 0,
            sharedTasksTotal: 0,
            sharedTasksCompleted: 0,
            unreadNotifications: 0,
          },
          charts: { projectProgressBars: [] },
          sections: {
            projects: [],
            pendingDeliverables: [],
            sharedMilestones: [],
            sharedTasks: [],
            notifications: [],
          },
          alerts: [],
          unavailableModules: [],
        };
      }
      throw err;
    }
  }

  // =========================================================================
  // 7. GUEST / LIMITED COLLABORATOR DASHBOARD
  // =========================================================================

  private async buildGuestOverview(
    userId: string,
    secCtx: UserWorkspaceSecurityContext,
  ) {
    const expiresAt = secCtx.guestAccess?.expiresAt;
    if (expiresAt && new Date(expiresAt).getTime() < Date.now()) {
      throw new ForbiddenException({
        code: 'GUEST_ACCESS_EXPIRED',
        message: 'Your temporary guest workspace access has expired.',
      });
    }

    const scopedProjectIds = secCtx.guestAccess?.scopedProjectIds || [];
    const scopedTaskIds = secCtx.guestAccess?.scopedTaskIds || [];
    const workspace = await this.safeLoadWorkspaceMeta(secCtx.workspaceId);
    const boundaries = resolveWorkspaceTimeBoundaries(workspace.timezone || 'UTC');

    let projects: any[] = [];
    let tasks: any[] = [];

    try {
      if (scopedProjectIds.length > 0) {
        projects = await this.prisma.project.findMany({
          where: { id: { in: scopedProjectIds }, workspaceId: secCtx.workspaceId, deletedAt: null },
          select: { id: true, name: true, status: true, progress: true, dueDate: true, description: true },
        });
      }
      if (scopedProjectIds.length > 0 || scopedTaskIds.length > 0) {
        tasks = await this.prisma.task.findMany({
          where: {
            workspaceId: secCtx.workspaceId,
            deletedAt: null,
            isArchived: false,
            OR: [
              ...(scopedTaskIds.length > 0 ? [{ id: { in: scopedTaskIds } }] : []),
              ...(scopedProjectIds.length > 0 ? [{ projectId: { in: scopedProjectIds } }] : []),
            ],
          },
          include: {
            status: { select: { id: true, name: true, category: true, color: true } },
            project: { select: { id: true, name: true } },
          },
          orderBy: { updatedAt: 'desc' },
          take: 50,
        });
      }
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        projects = this.devStore
          .getWorkspaceProjects(secCtx.workspaceId)
          .filter((p) => scopedProjectIds.includes(p.id));
        tasks = Array.from(this.devStore.tasks.values()).filter(
          (t) =>
            t.workspaceId === secCtx.workspaceId &&
            !t.deletedAt &&
            (scopedTaskIds.includes(t.id) || (t.projectId && scopedProjectIds.includes(t.projectId))),
        );
      } else {
        throw err;
      }
    }

    const taskMetrics = computeStandardizedTaskMetrics(tasks, boundaries);

    return {
      workspaceMeta: {
        name: workspace.name,
        logoUrl: workspace.logoUrl,
        timezone: boundaries.timezone,
      },
      summary: {
        sharedProjectsCount: projects.length,
        sharedTasksCount: taskMetrics.totalTasks,
        completedSharedTasks: taskMetrics.completedTasks,
        pendingSharedTasks: taskMetrics.pendingTasks,
        expiresAt: expiresAt || null,
        readOnlyViewer: !secCtx.effectivePermissions.includes('task.update'),
      },
      charts: {
        statusDistribution: taskMetrics.statusDistribution,
      },
      sections: {
        sharedProjects: projects,
        sharedTasks: tasks.map(this.formatTaskPreview),
        guestRestrictions: {
          canViewDirectory: false,
          canViewDepartments: false,
          canViewBilling: false,
        },
      },
      alerts: expiresAt
        ? [
          {
            id: 'guest_expiry',
            severity: 'INFO',
            title: 'Temporary Guest Collaboration',
            detail: `Access expires on ${new Date(expiresAt).toLocaleDateString()}.`,
          },
        ]
        : [],
      unavailableModules: [],
    };
  }

  // =========================================================================
  // 8. PERSONAL WORKSPACE DASHBOARD (STRICTLY PRIVATE TO OWNER)
  // =========================================================================

  private async buildPersonalOverview(
    userId: string,
    secCtx: UserWorkspaceSecurityContext,
    period: string,
    query: DashboardOverviewQueryDto,
  ) {
    if (!secCtx.isOwner || secCtx.workspaceType.toUpperCase() !== 'PERSONAL') {
      throw new ForbiddenException('Personal Workspace overview is restricted to its owner.');
    }

    const workspace = await this.safeLoadWorkspaceMeta(secCtx.workspaceId);
    const boundaries = resolveWorkspaceTimeBoundaries(
      workspace.timezone || 'UTC',
      new Date(),
      period as DashboardDateRangePreset,
      query.startDate,
      query.endDate,
    );

    const { tasks: rawTasks, projects, ideas, checklists, timeSummary } =
      await this.fetchPersonalDataset(secCtx.workspaceId, userId, boundaries, query);

    const tasks = applyGlobalFiltersToTasks(rawTasks, query, boundaries);
    const taskMetrics = withCurrentDueCounts(computeStandardizedTaskMetrics(tasks, boundaries), rawTasks, query, boundaries);
    const now = new Date();
    const activeTasks = tasks.filter(
      (t) => !['DONE', 'CANCELLED'].includes((t.status?.category || '').toUpperCase()),
    );

    const focusList = activeTasks
      .map((t) => ({
        ...this.formatTaskPreview(t),
        ...scoreFocusTask(t, boundaries, now),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);

    return {
      workspaceMeta: {
        name: workspace.name,
        logoUrl: workspace.logoUrl,
        timezone: boundaries.timezone,
      },
      summary: {
        ...taskMetrics,
        personalProjectsCount: projects.length,
        ideasCount: ideas.length,
        convertedIdeasCount: ideas.filter((i: any) => Boolean(i.linkedTaskId || i.convertedTaskId)).length,
        checklistPendingCount: checklists.filter((c) => !c.isCompleted).length,
      },
      charts: {
        completionTrend: taskMetrics.completionTrend,
        statusDistribution: taskMetrics.statusDistribution,
        priorityBreakdown: taskMetrics.priorityBreakdown,
      },
      sections: {
        todaysFocus: focusList,
        myTasks: activeTasks.slice(0, 15).map(this.formatTaskPreview),
        dueToday: activeTasks
          .filter(
            (t) =>
              t.dueDate &&
              new Date(t.dueDate).getTime() >= boundaries.startOfTodayUtc.getTime() &&
              new Date(t.dueDate).getTime() <= boundaries.endOfTodayUtc.getTime(),
          )
          .map(this.formatTaskPreview),
        upcoming: activeTasks
          .filter(
            (t) => t.dueDate && new Date(t.dueDate).getTime() > boundaries.endOfTodayUtc.getTime(),
          )
          .slice(0, 10)
          .map(this.formatTaskPreview),
        overdue: activeTasks
          .filter((t) => t.dueDate && new Date(t.dueDate).getTime() < now.getTime())
          .map(this.formatTaskPreview),
        personalProjects: this.buildProjectCardSummaries(projects, tasks),
        personalIdeas: ideas.slice(0, 8),
        personalChecklists: checklists.slice(0, 12),
        personalTime: timeSummary,
      },
      alerts: [],
      unavailableModules: [],
      periodApplied: period,
    };
  }

  // =========================================================================
  // AUTHORIZED DATA FETCHERS (PRISMA + OFFLINE DEV STORE PARITY)
  // =========================================================================

  private async safeLoadWorkspaceMeta(workspaceId: string) {
    try {
      const [ws, wsSettings, subscription] = await Promise.all([
        this.prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: {
            id: true,
            name: true,
            logoUrl: true,
            brandName: true,
            brandColor: true,
            timezone: true,
          },
        }),
        this.prisma.workspaceSettings.findUnique({ where: { workspaceId } }),
        this.prisma.workspaceSubscription.findUnique({ where: { workspaceId } }),
      ]);
      const integrationHealth = this.resolveIntegrationHealth(wsSettings?.integrationConfigs);
      return {
        id: ws?.id || workspaceId,
        name: ws?.name || 'Workspace',
        logoUrl: ws?.logoUrl || null,
        brandName: ws?.brandName || null,
        brandColor: ws?.brandColor || null,
        timezone: ws?.timezone || 'UTC',
        settings: wsSettings || null,
        subscription: subscription || null,
        integrationHealth,
      };
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const ws = this.devStore.workspaces.get(workspaceId);
        return {
          id: workspaceId,
          name: ws?.name || 'Workspace',
          logoUrl: ws?.logoUrl || null,
          brandName: ws?.brandName || null,
          brandColor: ws?.brandColor || null,
          timezone: ws?.timezone || 'UTC',
          settings: null,
          subscription: null,
          integrationHealth: this.resolveIntegrationHealth(ws?.integrationConfigs),
        };
      }
      throw err;
    }
  }

  private resolveIntegrationHealth(integrationConfigsJson?: string | null) {
    let parsed: Record<string, any> = {};
    if (integrationConfigsJson) {
      try {
        parsed = JSON.parse(integrationConfigsJson);
      } catch {
        parsed = {};
      }
    }
    const intellixTokenConfigured = Boolean(process.env.INTELLIX_ACCESS_TOKEN);
    const emailConfigured = Boolean(process.env.EMAIL_API_URL && process.env.EMAIL_API_KEY);
    return {
      whatsappOtp: {
        configured: intellixTokenConfigured,
        status: intellixTokenConfigured ? 'ACTIVE' : 'DEV_FALLBACK_ONLY',
      },
      email: {
        configured: emailConfigured,
        status: emailConfigured ? 'ACTIVE' : 'NOT_CONFIGURED',
      },
      googleCalendar: {
        configured: Boolean(parsed?.googleCalendar?.enabled),
        status: parsed?.googleCalendar?.enabled ? 'ACTIVE' : 'DISABLED',
      },
    };
  }

  private async fetchWorkspaceOperationalDataset(
    secCtx: UserWorkspaceSecurityContext,
    boundaries: ReturnType<typeof resolveWorkspaceTimeBoundaries>,
    query: DashboardOverviewQueryDto,
    isOwnerView: boolean,
  ) {
    const wsId = secCtx.workspaceId;
    const modSet = new Set((secCtx.enabledModules || []).map((m) => m.toLowerCase()));
    const permSet = new Set(secCtx.effectivePermissions || []);
    const hasMod = (m: string) => modSet.has(m) && secCtx.memberModuleAccess?.[m] !== false;
    const hasPerm = (p: string) => secCtx.isOwner || permSet.has(p);

    try {
      const taskWhere: any = {
        workspaceId: wsId,
        deletedAt: null,
        isArchived: false,
        ...(query.departmentId ? { departmentId: query.departmentId } : {}),
        ...(query.projectId ? { projectId: query.projectId } : {}),
      };

      const [
        tasks,
        projects,
        departments,
        members,
        employees,
        clientCount,
        pendingInvites,
        approvals,
        clientApprovals,
        activeAutomations,
        failedAutomations,
        recentActivity,
        todayAttendance,
        todayLeaves,
      ] = await Promise.all([
        this.prisma.task.findMany({
          where: taskWhere,
          include: {
            status: { select: { id: true, name: true, category: true, color: true } },
            project: { select: { id: true, name: true, color: true } },
            department: { select: { id: true, name: true } },
            assignments: { select: { userId: true } },
            checklists: { include: { items: { select: { id: true, isCompleted: true } } } },
          },
          take: 2500,
        }),
        this.prisma.project.findMany({
          where: { workspaceId: wsId, deletedAt: null, status: { not: 'ARCHIVED' } },
          include: {
            owner: { select: { id: true, displayName: true, avatarUrl: true } },
            members: { select: { userId: true, role: true } },
          },
          orderBy: { updatedAt: 'desc' },
        }),
        hasMod('departments')
          ? this.prisma.department.findMany({
            where: { workspaceId: wsId, deletedAt: null },
            include: { members: { select: { userId: true, departmentRole: true } } },
          })
          : Promise.resolve([]),
        this.prisma.workspaceMembership.findMany({
          where: { workspaceId: wsId, status: { not: 'REMOVED' } },
          include: {
            user: { select: { id: true, displayName: true, avatarUrl: true } },
            role: { select: { id: true, name: true, key: true } },
          },
        }),
        this.prisma.employee.findMany({
          where: { workspaceId: wsId, deletedAt: null },
          include: { department: { select: { id: true, name: true } } },
        }),
        hasMod('clients') && hasPerm('clients.read')
          ? this.prisma.client.count({ where: { workspaceId: wsId, deletedAt: null, status: 'ACTIVE' } })
          : Promise.resolve(0),
        this.prisma.invitation.count({ where: { workspaceId: wsId, status: 'PENDING' } }),
        hasMod('approvals')
          ? this.prisma.approvalRequest.findMany({
            where: { workspaceId: wsId, module: { not: 'IDEA' }, status: { in: ['PENDING', 'IN_REVIEW'] } },
            orderBy: { requestedAt: 'desc' },
            take: 20,
          })
          : Promise.resolve([]),
        hasMod('clients')
          ? this.prisma.clientApproval.count({
            where: { workspaceId: wsId, status: 'AWAITING_CLIENT_APPROVAL' },
          })
          : Promise.resolve(0),
        hasMod('automation')
          ? this.prisma.automationRule.count({ where: { workspaceId: wsId, status: 'ACTIVE' } })
          : Promise.resolve(0),
        hasMod('automation')
          ? this.prisma.automationExecution.count({
            where: {
              workspaceId: wsId,
              status: 'FAILED',
              createdAt: { gte: boundaries.startOfWeekUtc },
            },
          })
          : Promise.resolve(0),
        this.prisma.taskActivity.findMany({
          where: { workspaceId: wsId },
          include: { actor: { select: { id: true, displayName: true, avatarUrl: true } } },
          orderBy: { createdAt: 'desc' },
          take: 15,
        }),
        hasMod('attendance') && hasPerm('attendance.view')
          ? this.prisma.attendanceRecord.findMany({
            where: {
              workspaceId: wsId,
              date: { gte: boundaries.startOfTodayUtc, lte: boundaries.endOfTodayUtc },
            },
          })
          : Promise.resolve([]),
        hasMod('attendance') && hasPerm('leave.view')
          ? this.prisma.leaveRequest.findMany({
            where: {
              workspaceId: wsId,
              status: 'APPROVED',
              startDate: { lte: boundaries.endOfTodayUtc },
              endDate: { gte: boundaries.startOfTodayUtc },
            },
          })
          : Promise.resolve([]),
      ]);

      return {
        tasks,
        projects,
        departments,
        members,
        employees,
        clientCount,
        pendingInvites,
        approvals,
        clientApprovals,
        activeAutomations,
        failedAutomations,
        recentActivity,
        todayAttendance,
        todayLeaves,
        unconfiguredAlerts: [] as any[],
      };
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.warnFallback('fetchWorkspaceOperationalDataset');
        const tasks = Array.from(this.devStore.tasks.values()).filter(
          (t) =>
            t.workspaceId === wsId &&
            !t.deletedAt &&
            !t.isArchived &&
            (!query.departmentId || t.departmentId === query.departmentId) &&
            (!query.projectId || t.projectId === query.projectId),
        );
        const projects = this.devStore.getWorkspaceProjects(wsId);
        const departments = hasMod('departments')
          ? Array.from(this.devStore.departments.values())
            .filter((d) => d.workspaceId === wsId && !d.deletedAt)
            .map((d) => ({ ...d, members: this.devStore!.departmentMembers.get(d.id) || [] }))
          : [];
        const members = this.devStore.getWorkspaceMembers(wsId);
        const employees = Array.from(this.devStore.employees.values()).filter(
          (e) => e.workspaceId === wsId && !e.deletedAt,
        );
        const clientCount = hasMod('clients')
          ? (this.devStore.clients.get(wsId) || []).filter((c) => !c.deletedAt && c.status !== 'ARCHIVED').length
          : 0;
        const pendingInvites = Array.from(this.devStore.invitations.values()).filter(
          (i) => i.workspaceId === wsId && i.status === 'PENDING',
        ).length;
        const todayAttendance = hasMod('attendance') && hasPerm('attendance.view')
          ? Array.from(this.devStore.attendanceRecords.values()).filter(
            (r) => r.workspaceId === wsId && String(r.date).slice(0, 10) === boundaries.todayKey,
          )
          : [];
        const todayLeaves = hasMod('attendance') && hasPerm('leave.view')
          ? Array.from(this.devStore.leaveRequests.values()).filter(
            (l) =>
              l.workspaceId === wsId &&
              l.status === 'APPROVED' &&
              String(l.startDate).slice(0, 10) <= boundaries.todayKey &&
              String(l.endDate).slice(0, 10) >= boundaries.todayKey,
          )
          : [];

        return {
          tasks,
          projects,
          departments,
          members,
          employees,
          clientCount,
          pendingInvites,
          approvals: [],
          clientApprovals: 0,
          activeAutomations: 0,
          failedAutomations: 0,
          recentActivity: [],
          todayAttendance,
          todayLeaves,
          unconfiguredAlerts: isOwnerView && !process.env.INTELLIX_ACCESS_TOKEN
            ? [
              {
                id: 'intellix_dev_mode',
                severity: 'INFO' as const,
                title: 'WhatsApp Messaging in Dev Mode',
                detail: 'Configure INTELLIX_ACCESS_TOKEN for production WhatsApp alerts and invitations.',
              },
            ]
            : [],
        };
      }
      throw err;
    }
  }

  private async fetchScopedTeamDataset(
    secCtx: UserWorkspaceSecurityContext,
    isDeptHead: boolean,
    query: DashboardOverviewQueryDto,
    boundaries: ReturnType<typeof resolveWorkspaceTimeBoundaries>,
  ) {
    const wsId = secCtx.workspaceId;
    const deptIds = query.departmentId
      ? (secCtx.isOwner || secCtx.managedDepartmentIds.includes(query.departmentId)
        ? [query.departmentId]
        : [])
      : isDeptHead && secCtx.managedDepartmentIds.length > 0
        ? secCtx.managedDepartmentIds
        : secCtx.departmentIds;

    const authorizedSet = new Set<string>([secCtx.userId, ...(secCtx.managedTeamScope || [])]);

    try {
      let departments: any[] = [];
      if (deptIds.length > 0) {
        departments = await this.prisma.department.findMany({
          where: { workspaceId: wsId, deletedAt: null, id: { in: deptIds } },
          include: { members: { select: { userId: true, departmentRole: true } } },
        });
        departments.forEach((d) => d.members.forEach((m: any) => authorizedSet.add(m.userId)));
      } else if (secCtx.isOwner || (secCtx.permissionScopes?.['task.read'] || '') === 'ALL') {
        departments = await this.prisma.department.findMany({
          where: { workspaceId: wsId, deletedAt: null },
          include: { members: { select: { userId: true, departmentRole: true } } },
        });
        const allMems = await this.prisma.workspaceMembership.findMany({
          where: { workspaceId: wsId, status: 'ACTIVE' },
          select: { userId: true },
        });
        allMems.forEach((m) => authorizedSet.add(m.userId));
      }

      const authorizedUserIds = Array.from(authorizedSet);
      const taskOrScope: any[] = [
        { assignments: { some: { userId: { in: authorizedUserIds } } } },
        { primaryAssigneeId: { in: authorizedUserIds } },
        { ownerId: { in: authorizedUserIds } },
      ];
      if (deptIds.length > 0) {
        taskOrScope.push({ departmentId: { in: deptIds } });
      }

      const [tasks, teamMembers, employees, projects, approvals, checklistReviewQueue, timeEntries, todayAttendance, todayLeaves, pendingLeaves] =
        await Promise.all([
          this.prisma.task.findMany({
            where: {
              workspaceId: wsId,
              deletedAt: null,
              isArchived: false,
              OR: taskOrScope,
              ...(query.projectId ? { projectId: query.projectId } : {}),
            },
            include: {
              status: { select: { id: true, name: true, category: true, color: true } },
              project: { select: { id: true, name: true, color: true } },
              department: { select: { id: true, name: true } },
              assignments: { select: { userId: true } },
              checklists: { include: { items: { select: { id: true, isCompleted: true } } } },
            },
            take: 1500,
          }),
          this.prisma.workspaceMembership.findMany({
            where: { workspaceId: wsId, status: 'ACTIVE', userId: { in: authorizedUserIds } },
            include: {
              user: { select: { id: true, displayName: true, avatarUrl: true } },
              role: { select: { id: true, name: true, key: true } },
            },
          }),
          this.prisma.employee.findMany({
            where: {
              workspaceId: wsId,
              deletedAt: null,
              OR: [
                { userId: { in: authorizedUserIds } },
                ...(deptIds.length > 0 ? [{ departmentId: { in: deptIds } }] : []),
              ],
            },
            include: { department: { select: { id: true, name: true } } },
          }),
          this.prisma.project.findMany({
            where: {
              workspaceId: wsId,
              deletedAt: null,
              status: { not: 'ARCHIVED' },
              OR: [
                { members: { some: { userId: { in: authorizedUserIds } } } },
                ...(deptIds.length > 0 ? [{ departments: { some: { departmentId: { in: deptIds } } } }] : []),
              ],
            },
            include: { owner: { select: { id: true, displayName: true, avatarUrl: true } } },
          }),
          this.prisma.approvalRequest.findMany({
            where: {
              workspaceId: wsId,
              module: { not: 'IDEA' },
              status: { in: ['PENDING', 'IN_REVIEW'] },
              OR: [
                { requestedById: { in: authorizedUserIds } },
                ...(deptIds.length > 0 ? [{ departmentId: { in: deptIds } }] : []),
              ],
            },
            orderBy: { requestedAt: 'desc' },
            take: 15,
          }),
          this.prisma.checklistItemSubmission.findMany({
            where: {
              workspaceId: wsId,
              status: { in: ['SUBMITTED_FOR_REVIEW', 'PENDING'] },
              submittedById: { in: authorizedUserIds },
            },
            include: {
              checklistItem: { select: { id: true, title: true } },
              task: { select: { id: true, title: true, taskKey: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 15,
          }),
          this.prisma.timeEntry.findMany({
            where: {
              workspaceId: wsId,
              userId: { in: authorizedUserIds },
              startedAt: { gte: boundaries.startOfMonthUtc },
            },
            select: { durationSeconds: true, userId: true },
          }),
          this.prisma.attendanceRecord.findMany({
            where: {
              workspaceId: wsId,
              userId: { in: authorizedUserIds },
              date: { gte: boundaries.startOfTodayUtc, lte: boundaries.endOfTodayUtc },
            },
          }),
          this.prisma.leaveRequest.findMany({
            where: {
              workspaceId: wsId,
              userId: { in: authorizedUserIds },
              status: 'APPROVED',
              startDate: { lte: boundaries.endOfTodayUtc },
              endDate: { gte: boundaries.startOfTodayUtc },
            },
          }),
          this.prisma.leaveRequest.findMany({
            where: {
              workspaceId: wsId,
              userId: { in: authorizedUserIds },
              status: 'PENDING',
            },
            include: { employee: { select: { id: true, fullName: true } } },
            take: 10,
          }),
        ]);

      return {
        authorizedUserIds,
        departments,
        tasks,
        teamMembers,
        employees,
        projects,
        approvals,
        checklistReviewQueue,
        timeEntries,
        todayAttendance,
        todayLeaves,
        pendingLeaves,
      };
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const departments = Array.from(this.devStore.departments.values())
          .filter((d) => d.workspaceId === wsId && !d.deletedAt && (deptIds.length === 0 || deptIds.includes(d.id)))
          .map((d) => ({ ...d, members: this.devStore!.departmentMembers.get(d.id) || [] }));
        departments.forEach((d) => d.members.forEach((m: any) => authorizedSet.add(m.userId)));
        const authorizedUserIds = Array.from(authorizedSet);
        const tasks = Array.from(this.devStore.tasks.values()).filter(
          (t) =>
            t.workspaceId === wsId &&
            !t.deletedAt &&
            !t.isArchived &&
            (authorizedUserIds.includes(t.ownerId) ||
              (t.assignments || []).some((a: any) => authorizedUserIds.includes(a.userId)) ||
              (t.departmentId && deptIds.includes(t.departmentId))),
        );
        const teamMembers = this.devStore
          .getWorkspaceMembers(wsId)
          .filter((m) => authorizedUserIds.includes(m.userId));
        const employees = Array.from(this.devStore.employees.values()).filter(
          (e) => e.workspaceId === wsId && !e.deletedAt && authorizedUserIds.includes(e.userId),
        );
        const todayAttendance = Array.from(this.devStore.attendanceRecords.values()).filter(
          (r) =>
            r.workspaceId === wsId &&
            authorizedUserIds.includes(r.userId) &&
            String(r.date).slice(0, 10) === boundaries.todayKey,
        );
        const pendingLeaves = Array.from(this.devStore.leaveRequests.values()).filter(
          (l) => l.workspaceId === wsId && l.status === 'PENDING' && authorizedUserIds.includes(l.userId),
        );
        return {
          authorizedUserIds,
          departments,
          tasks,
          teamMembers,
          employees,
          projects: this.devStore.getWorkspaceProjects(wsId),
          approvals: [],
          checklistReviewQueue: [],
          timeEntries: [],
          todayAttendance,
          todayLeaves: [],
          pendingLeaves,
        };
      }
      throw err;
    }
  }

  private async fetchProjectManagerDataset(
    wsId: string,
    userId: string,
    explicitManagedProjectIds: string[] | null,
    query: DashboardOverviewQueryDto,
  ) {
    try {
      const projWhere: any = {
        workspaceId: wsId,
        deletedAt: null,
        status: { not: 'ARCHIVED' },
        ...(query.projectId ? { id: query.projectId } : {}),
      };
      if (explicitManagedProjectIds !== null) {
        projWhere.id = query.projectId
          ? explicitManagedProjectIds.includes(query.projectId)
            ? query.projectId
            : '__none__'
          : { in: explicitManagedProjectIds.length > 0 ? explicitManagedProjectIds : ['__none__'] };
      }

      const projects = await this.prisma.project.findMany({
        where: projWhere,
        include: {
          owner: { select: { id: true, displayName: true, avatarUrl: true } },
          members: { select: { userId: true, role: true } },
        },
        orderBy: { updatedAt: 'desc' },
      });

      const projectIds = projects.map((p) => p.id);
      if (projectIds.length === 0) {
        return { projects: [], tasks: [], milestones: [], approvals: [], clientApprovals: [], timeEntries: [], members: [] };
      }

      const [tasks, milestones, approvals, clientApprovals, timeEntries, members] = await Promise.all([
        this.prisma.task.findMany({
          where: { workspaceId: wsId, projectId: { in: projectIds }, deletedAt: null, isArchived: false },
          include: {
            status: { select: { id: true, name: true, category: true, color: true } },
            project: { select: { id: true, name: true, color: true } },
            department: { select: { id: true, name: true } },
            assignments: { select: { userId: true } },
          },
          take: 2000,
        }),
        this.prisma.milestone.findMany({
          where: { projectId: { in: projectIds } },
          orderBy: { targetDate: 'asc' },
          take: 30,
        }),
        this.prisma.approvalRequest.findMany({
          where: { workspaceId: wsId, projectId: { in: projectIds }, status: { in: ['PENDING', 'IN_REVIEW'] } },
          orderBy: { requestedAt: 'desc' },
          take: 20,
        }),
        this.prisma.clientApproval.findMany({
          where: { projectId: { in: projectIds }, status: 'AWAITING_CLIENT_APPROVAL' },
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
        this.prisma.timeEntry.findMany({
          where: { workspaceId: wsId, task: { projectId: { in: projectIds } } },
          select: { durationSeconds: true, userId: true },
        }),
        this.prisma.workspaceMembership.findMany({
          where: { workspaceId: wsId, status: 'ACTIVE' },
          include: {
            user: { select: { id: true, displayName: true, avatarUrl: true } },
            role: { select: { id: true, name: true, key: true } },
          },
        }),
      ]);

      return { projects, tasks, milestones, approvals, clientApprovals, timeEntries, members };
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const projects = this.devStore
          .getWorkspaceProjects(wsId)
          .filter(
            (p) =>
              (explicitManagedProjectIds === null || explicitManagedProjectIds.includes(p.id) || p.ownerId === userId) &&
              (!query.projectId || p.id === query.projectId),
          );
        const projectIds = projects.map((p) => p.id);
        const tasks = Array.from(this.devStore.tasks.values()).filter(
          (t) => t.workspaceId === wsId && !t.deletedAt && !t.isArchived && t.projectId && projectIds.includes(t.projectId),
        );
        return {
          projects,
          tasks,
          milestones: projectIds.flatMap((pid) => this.devStore!.milestones.get(pid) || []),
          approvals: [],
          clientApprovals: [],
          timeEntries: [],
          members: this.devStore.getWorkspaceMembers(wsId),
        };
      }
      throw err;
    }
  }

  private async fetchMyWorkDataset(
    wsId: string,
    userId: string,
    boundaries: ReturnType<typeof resolveWorkspaceTimeBoundaries>,
    canViewAttendance: boolean,
    canViewLeave: boolean,
    timeTrackingEnabled: boolean,
    checklistsEnabled: boolean,
    query: DashboardOverviewQueryDto,
  ) {
    try {
      const [tasks, checklists, activeTimer, timeLogs, todayAtt, myLeaves, notifications] =
        await Promise.all([
          this.prisma.task.findMany({
            where: {
              workspaceId: wsId,
              deletedAt: null,
              isArchived: false,
              OR: [
                { assignments: { some: { userId } } },
                { primaryAssigneeId: userId },
                { ownerId: userId },
              ],
              ...(query.projectId ? { projectId: query.projectId } : {}),
            },
            include: {
              status: { select: { id: true, name: true, category: true, color: true } },
              project: { select: { id: true, name: true, color: true, status: true, progress: true, dueDate: true } },
              checklists: { include: { items: { select: { id: true, isCompleted: true } } } },
            },
            orderBy: { updatedAt: 'desc' },
            take: 500,
          }),
          checklistsEnabled
            ? this.prisma.checklistItem.findMany({
              where: {
                checklist: {
                  task: {
                    workspaceId: wsId,
                    deletedAt: null,
                    OR: [{ assignments: { some: { userId } } }, { ownerId: userId }],
                  },
                },
              },
              include: {
                checklist: { select: { title: true, task: { select: { id: true, title: true, taskKey: true } } } },
              },
              orderBy: { createdAt: 'desc' },
              take: 30,
            })
            : Promise.resolve([]),
          timeTrackingEnabled
            ? this.prisma.timeEntry.findFirst({
              where: { workspaceId: wsId, userId, endedAt: null, entryType: 'TIMER' },
              include: { task: { select: { id: true, title: true, taskKey: true } } },
            })
            : Promise.resolve(null),
          timeTrackingEnabled
            ? this.prisma.timeEntry.findMany({
              where: { workspaceId: wsId, userId, startedAt: { gte: boundaries.startOfWeekUtc } },
              include: { task: { select: { id: true, title: true, taskKey: true } } },
              orderBy: { startedAt: 'desc' },
              take: 25,
            })
            : Promise.resolve([]),
          canViewAttendance
            ? this.prisma.attendanceRecord.findUnique({
              where: { workspaceId_userId_date: { workspaceId: wsId, userId, date: new Date(Date.UTC(parseInt(boundaries.todayKey.slice(0, 4), 10), parseInt(boundaries.todayKey.slice(5, 7), 10) - 1, parseInt(boundaries.todayKey.slice(8, 10), 10))) } },
            })
            : Promise.resolve(null),
          canViewLeave
            ? this.prisma.leaveRequest.findMany({
              where: { workspaceId: wsId, userId, status: { in: ['PENDING', 'APPROVED'] } },
              orderBy: { createdAt: 'desc' },
              take: 5,
            })
            : Promise.resolve([]),
          this.prisma.notification.findMany({
            where: {
              recipientUserId: userId,
              archivedAt: null,
              workspaceId: wsId,
            },
            orderBy: { createdAt: 'desc' },
            take: 20,
          }),
        ]);

      const projById = new Map<string, any>();
      for (const t of tasks) {
        if (t.project && !projById.has(t.project.id)) projById.set(t.project.id, t.project);
      }

      const todaySeconds = timeLogs
        .filter((l) => new Date(l.startedAt).getTime() >= boundaries.startOfTodayUtc.getTime())
        .reduce((s, l) => s + Number(l.durationSeconds || 0), 0);
      const weekSeconds = timeLogs.reduce((s, l) => s + Number(l.durationSeconds || 0), 0);

      return {
        tasks,
        projects: Array.from(projById.values()),
        checklists,
        notifications,
        timeSummary: {
          available: true,
          activeTimer,
          todaySeconds,
          weekSeconds,
          recentLogs: timeLogs.slice(0, 8),
        },
        attendanceSummary: {
          available: true,
          todayRecord: todayAtt,
          checkedIn: Boolean(todayAtt?.checkInAt),
          checkedOut: Boolean(todayAtt?.checkOutAt),
          workMinutes: Number(todayAtt?.workMinutes || 0),
          status: todayAtt?.status || 'NOT_CHECKED_IN',
          pendingLeaveCount: myLeaves.filter((l) => l.status === 'PENDING').length,
        },
      };
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const tasks = Array.from(this.devStore.tasks.values()).filter(
          (t) =>
            t.workspaceId === wsId &&
            !t.deletedAt &&
            !t.isArchived &&
            (t.ownerId === userId ||
              t.primaryAssigneeId === userId ||
              (t.assignments || []).some((a: any) => a.userId === userId)),
        );
        const todayAtt = canViewAttendance
          ? this.devStore.attendanceRecords.get(`${wsId}:${userId}:${boundaries.todayKey}`) || null
          : null;
        const myLeaves = canViewLeave
          ? Array.from(this.devStore.leaveRequests.values()).filter(
            (l) => l.workspaceId === wsId && l.userId === userId && l.status === 'PENDING',
          )
          : [];
        const projIds = new Set(tasks.map((t) => t.projectId).filter(Boolean));
        const projects = this.devStore.getWorkspaceProjects(wsId).filter((p) => projIds.has(p.id));
        return {
          tasks,
          projects,
          checklists: [],
          notifications: [],
          timeSummary: {
            available: timeTrackingEnabled,
            activeTimer: null,
            todaySeconds: 0,
            weekSeconds: 0,
            recentLogs: [],
          },
          attendanceSummary: {
            available: canViewAttendance,
            todayRecord: todayAtt,
            checkedIn: Boolean(todayAtt?.checkInAt),
            checkedOut: Boolean(todayAtt?.checkOutAt),
            workMinutes: Number(todayAtt?.workMinutes || 0),
            status: todayAtt?.status || 'NOT_CHECKED_IN',
            pendingLeaveCount: myLeaves.length,
          },
        };
      }
      throw err;
    }
  }

  private async fetchHrDataset(
    wsId: string,
    boundaries: ReturnType<typeof resolveWorkspaceTimeBoundaries>,
    query: DashboardOverviewQueryDto,
  ) {
    try {
      const weekAgo = new Date(boundaries.startOfTodayUtc.getTime() - 6 * 86400_000);
      const [employees, todayRecords, historicalRecords, approvedLeavesToday, pendingLeaves, upcomingApprovedLeaves, departments] =
        await Promise.all([
          this.prisma.employee.findMany({
            where: {
              workspaceId: wsId,
              deletedAt: null,
              status: 'ACTIVE',
              ...(query.departmentId ? { departmentId: query.departmentId } : {}),
            },
            include: { department: { select: { id: true, name: true } } },
          }),
          this.prisma.attendanceRecord.findMany({
            where: {
              workspaceId: wsId,
              date: { gte: boundaries.startOfTodayUtc, lte: boundaries.endOfTodayUtc },
            },
          }),
          this.prisma.attendanceRecord.findMany({
            where: { workspaceId: wsId, date: { gte: weekAgo, lte: boundaries.endOfTodayUtc } },
          }),
          this.prisma.leaveRequest.findMany({
            where: {
              workspaceId: wsId,
              status: 'APPROVED',
              startDate: { lte: boundaries.endOfTodayUtc },
              endDate: { gte: boundaries.startOfTodayUtc },
            },
          }),
          this.prisma.leaveRequest.findMany({
            where: { workspaceId: wsId, status: 'PENDING' },
            include: { employee: { select: { id: true, fullName: true, department: { select: { name: true } } } } },
            orderBy: { createdAt: 'desc' },
            take: 15,
          }),
          this.prisma.leaveRequest.findMany({
            where: { workspaceId: wsId, status: 'APPROVED', startDate: { gte: boundaries.startOfTodayUtc } },
            include: { employee: { select: { id: true, fullName: true } } },
            orderBy: { startDate: 'asc' },
            take: 10,
          }),
          this.prisma.department.findMany({ where: { workspaceId: wsId, deletedAt: null } }),
        ]);
      return { employees, todayRecords, historicalRecords, approvedLeavesToday, pendingLeaves, upcomingApprovedLeaves, departments };
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const employees = Array.from(this.devStore.employees.values()).filter(
          (e) => e.workspaceId === wsId && !e.deletedAt && e.status === 'ACTIVE',
        );
        const allAtt = Array.from(this.devStore.attendanceRecords.values()).filter(
          (r) => r.workspaceId === wsId,
        );
        const todayRecords = allAtt.filter((r) => String(r.date).slice(0, 10) === boundaries.todayKey);
        const allLeaves = Array.from(this.devStore.leaveRequests.values()).filter((l) => l.workspaceId === wsId);
        return {
          employees,
          todayRecords,
          historicalRecords: allAtt,
          approvedLeavesToday: allLeaves.filter(
            (l) =>
              l.status === 'APPROVED' &&
              String(l.startDate).slice(0, 10) <= boundaries.todayKey &&
              String(l.endDate).slice(0, 10) >= boundaries.todayKey,
          ),
          pendingLeaves: allLeaves.filter((l) => l.status === 'PENDING'),
          upcomingApprovedLeaves: allLeaves.filter((l) => l.status === 'APPROVED'),
          departments: Array.from(this.devStore.departments.values()).filter((d) => d.workspaceId === wsId && !d.deletedAt),
        };
      }
      throw err;
    }
  }

  private async fetchPersonalDataset(
    wsId: string,
    userId: string,
    boundaries: ReturnType<typeof resolveWorkspaceTimeBoundaries>,
    query: DashboardOverviewQueryDto,
  ) {
    try {
      const [tasks, projects, ideas, checklists, activeTimer, timeLogs] = await Promise.all([
        this.prisma.task.findMany({
          where: {
            workspaceId: wsId,
            deletedAt: null,
            isArchived: false,
            ...(query.projectId ? { projectId: query.projectId } : {}),
          },
          include: {
            status: { select: { id: true, name: true, category: true, color: true } },
            project: { select: { id: true, name: true, color: true } },
            checklists: { include: { items: { select: { id: true, isCompleted: true } } } },
          },
          take: 1000,
        }),
        this.prisma.project.findMany({
          where: { workspaceId: wsId, deletedAt: null, status: { not: 'ARCHIVED' } },
          orderBy: { updatedAt: 'desc' },
        }),
        loadIdeaViewerSafe(this.prisma, userId, wsId).then((viewer) =>
          this.prisma.workspaceIdea.findMany({
            where: { AND: [ideaVisibilityWhere(viewer), { archivedAt: null }] },
            orderBy: { createdAt: 'desc' },
            take: 25,
          }),
        ),
        this.prisma.checklistItem.findMany({
          where: { checklist: { task: { workspaceId: wsId, deletedAt: null } } },
          include: { checklist: { select: { title: true, task: { select: { id: true, title: true, taskKey: true } } } } },
          take: 25,
        }),
        this.prisma.timeEntry.findFirst({
          where: { workspaceId: wsId, userId, endedAt: null, entryType: 'TIMER' },
          include: { task: { select: { id: true, title: true, taskKey: true } } },
        }),
        this.prisma.timeEntry.findMany({
          where: { workspaceId: wsId, userId, startedAt: { gte: boundaries.startOfWeekUtc } },
          include: { task: { select: { id: true, title: true, taskKey: true } } },
          orderBy: { startedAt: 'desc' },
          take: 20,
        }),
      ]);

      const todaySeconds = timeLogs
        .filter((l) => new Date(l.startedAt).getTime() >= boundaries.startOfTodayUtc.getTime())
        .reduce((s, l) => s + Number(l.durationSeconds || 0), 0);

      return {
        tasks,
        projects,
        ideas,
        checklists,
        timeSummary: {
          available: true,
          activeTimer,
          todaySeconds,
          weekSeconds: timeLogs.reduce((s, l) => s + Number(l.durationSeconds || 0), 0),
          recentLogs: timeLogs.slice(0, 8),
        },
      };
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const tasks = Array.from(this.devStore.tasks.values()).filter(
          (t) => t.workspaceId === wsId && !t.deletedAt && !t.isArchived,
        );
        const projects = this.devStore.getWorkspaceProjects(wsId);
        const ideas = Array.from(this.devStore.ideas.values()).filter(
          (i) => i.workspaceId === wsId && (i.visibility !== 'PRIVATE' || i.authorId === userId),
        );
        return {
          tasks,
          projects,
          ideas,
          checklists: [],
          timeSummary: { available: true, activeTimer: null, todaySeconds: 0, weekSeconds: 0, recentLogs: [] },
        };
      }
      throw err;
    }
  }

  // =========================================================================
  // DETERMINISTIC SUMMARY TRANSFORMERS
  // =========================================================================

  private formatTaskPreview(t: any) {
    return {
      id: t.id,
      taskKey: t.taskKey,
      title: t.title,
      priority: t.priority,
      dueDate: t.dueDate || null,
      approvalStatus: t.approvalStatus || 'NONE',
      project: t.project ? { id: t.project.id, name: t.project.name, color: t.project.color } : null,
      status: t.status || { id: '', name: 'To Do', category: 'NOT_STARTED', color: '#64748b' },
      isRecurring: Boolean(t.recurrenceSeriesId || t.isRecurrenceOccurrence),
    };
  }

  private buildProjectCardSummaries(
    projects: any[],
    tasks: any[],
    milestones: any[] = [],
    approvals: any[] = [],
    clientApprovals: any[] = [],
  ) {
    const dedupedTasks = deduplicateById(tasks);
    return projects.map((p) => {
      const pTasks = dedupedTasks.filter((t) => t.projectId === p.id);
      const completed = pTasks.filter((t) => (t.status?.category || '') === 'DONE').length;
      const overdue = pTasks.filter(
        (t) =>
          !['DONE', 'CANCELLED'].includes(t.status?.category || '') &&
          t.dueDate &&
          new Date(t.dueDate).getTime() < Date.now(),
      ).length;
      const pending = pTasks.filter((t) => !['DONE', 'CANCELLED'].includes(t.status?.category || '')).length;
      const progress = p.progress !== undefined && p.progress !== null
        ? Math.round(Number(p.progress))
        : pTasks.length > 0
          ? Math.round((completed / pTasks.length) * 100)
          : 0;
      const health = computeProjectHealth(p, { overdueTasks: overdue, totalTasks: pTasks.length });
      const nextMilestone = milestones.find((m) => m.projectId === p.id && m.status !== 'COMPLETED') || null;
      const pendingDeliverables = clientApprovals.filter((a) => a.projectId === p.id).length;
      const pendingInternalApprovals = approvals.filter((a) => a.projectId === p.id).length;

      return {
        id: p.id,
        name: p.name,
        description: p.description || null,
        status: p.status,
        priority: p.priority || 'MEDIUM',
        startDate: p.startDate || null,
        dueDate: p.dueDate || null,
        progress,
        health,
        managerName: p.owner?.displayName || null,
        memberCount: (p.members || []).length,
        totalTasks: pTasks.length,
        completedTasks: completed,
        pendingTasks: pending,
        overdueTasks: overdue,
        upcomingMilestone: nextMilestone ? { id: nextMilestone.id, title: nextMilestone.title, targetDate: nextMilestone.targetDate } : null,
        pendingDeliverables,
        pendingInternalApprovals,
      };
    });
  }

  private buildDepartmentSummaries(
    departments: any[],
    employees: any[],
    projects: any[],
    tasks: any[],
    boundaries: ReturnType<typeof resolveWorkspaceTimeBoundaries>,
  ) {
    const dedupedTasks = deduplicateById(tasks);
    return departments.map((d) => {
      const dTasks = dedupedTasks.filter((t) => t.departmentId === d.id);
      const metrics = computeStandardizedTaskMetrics(dTasks, boundaries, new Date(), 7);
      const activeMembersCount = (d.members || []).length || employees.filter((e) => e.departmentId === d.id).length;
      const head = (d.members || []).find((m: any) => m.departmentRole === 'HEAD');
      const headEmp = head ? employees.find((e) => e.userId === head.userId) : null;
      return {
        id: d.id,
        name: d.name,
        code: d.code || null,
        headName: headEmp?.fullName || null,
        activeMembers: activeMembersCount,
        assignedTasks: metrics.totalTasks,
        completedTasks: metrics.completedTasks,
        pendingTasks: metrics.pendingTasks,
        overdueTasks: metrics.overdueTasks,
        activeProjects: projects.filter((p) => p.departmentId === d.id).length,
        completionRate: metrics.completionRate,
      };
    });
  }

  private computeTeamWorkloadRows(
    members: any[],
    employees: any[],
    tasks: any[],
    boundaries: ReturnType<typeof resolveWorkspaceTimeBoundaries>,
  ) {
    const empByUser = new Map<string, any>();
    for (const e of employees || []) empByUser.set(e.userId, e);
    const dedupedTasks = deduplicateById(tasks);

    return (members || []).map((m) => {
      const uid = m.userId;
      const emp = empByUser.get(uid);
      const userTasks = dedupedTasks.filter(
        (t) =>
          t.primaryAssigneeId === uid ||
          (t.assignments || []).some((a: any) => a.userId === uid),
      );
      const active = userTasks.filter((t) => !['DONE', 'CANCELLED'].includes(t.status?.category || ''));
      const completed = userTasks.filter((t) => (t.status?.category || '') === 'DONE').length;
      const overdue = active.filter((t) => t.dueDate && new Date(t.dueDate).getTime() < Date.now()).length;
      const upcoming = active.filter(
        (t) => t.dueDate && new Date(t.dueDate).getTime() > boundaries.endOfTodayUtc.getTime(),
      ).length;
      const estimatedMinutes = active.reduce((s, t) => s + Number(t.estimatedMinutes || 0), 0);

      // Transparent metric-based load band (no arbitrary scores)
      const loadBand =
        active.length === 0
          ? 'FREE'
          : active.length <= 5
            ? 'BALANCED'
            : active.length <= 10
              ? 'BUSY'
              : 'HIGH';

      return {
        userId: uid,
        name: emp?.fullName || m.user?.displayName || 'Member',
        avatarUrl: emp?.avatarUrl || m.user?.avatarUrl || null,
        designation: emp?.designation || m.designation || m.role?.name || 'Member',
        departmentName: emp?.department?.name || null,
        assignedTasks: userTasks.length,
        activeTasks: active.length,
        completedTasks: completed,
        overdueTasks: overdue,
        upcomingDeadlines: upcoming,
        estimatedMinutes,
        loadBand,
      };
    });
  }

  private async readCache(key: string): Promise<any | null> {
    const local = this.memoryCache.get(key);
    if (local && local.expiresAt > Date.now()) {
      return local.data;
    }
    try {
      if (this.redis?.isReady()) {
        const raw = await this.redis.getClient().get(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          this.memoryCache.set(key, { expiresAt: Date.now() + this.CACHE_TTL_MS, data: parsed });
          return parsed;
        }
      }
    } catch {
      // Cache read failures never break live query path
    }
    return null;
  }

  private async writeCache(key: string, data: any): Promise<void> {
    this.memoryCache.set(key, { expiresAt: Date.now() + this.CACHE_TTL_MS, data });
    if (this.memoryCache.size > 250) {
      const oldestKey = this.memoryCache.keys().next().value;
      if (oldestKey) this.memoryCache.delete(oldestKey);
    }
    try {
      if (this.redis?.isReady()) {
        await this.redis.getClient().set(key, JSON.stringify(data), 'PX', this.CACHE_TTL_MS);
      }
    } catch {
      // Cache write failure is non-blocking
    }
  }
}
