import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { RedisService } from '../../../core/cache/redis.service';
import { OutboxService } from '../../events/services/outbox.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  eachDateKey,
  formatDateKeyInTz,
  resolveTimeZone,
} from '../../hrms/domain/workforce-calculator';
import {
  addDaysToDateKey,
  AttendanceCommandCapabilities,
  buildCommandCenterAnalytics,
  buildLiveWorkforceAndMetrics,
  buildOrgUnitBreakdown,
  buildUnifiedExceptionInbox,
  CommandCenterFilterInput,
  CommandCenterMetricsSummary,
  isEmployeeEligibleOnDateKey,
  LiveWorkforceRow,
  NormalizedEmployeeContext,
  parseDateKeyUtc,
  resolveAttendanceExperienceMode,
  resolveScheduleForEmployeeOnDate,
  UnifiedExceptionItem,
} from '../domain/attendance-command-center.domain';
import { AttendanceCommandCenterQueryDto } from '../dto/attendance-command-center.dto';
import { AttendancePoliciesService } from './attendance-policies.service';
import { AttendanceReconciliationService } from './attendance-reconciliation.service';
import { EmployeesService } from './employees.service';

const CACHE_TTL_SECONDS = 15;
const MAX_RANGE_DAYS = 366;

interface MemoryEpochEntry {
  epoch: number;
  cachedPayloads: Map<string, { expiresAt: number; data: unknown }>;
}

export interface ScopedWorkspaceContext {
  actorId: string;
  workspaceId: string;
  capabilities: AttendanceCommandCapabilities;
  viewScope: PermissionScope;
  visibleEmployeeIds: string[] | null;
  visibleUserIds: string[] | null;
  ownEmployee: any | null;
  timezone: string;
  wsSettings: any;
  allowRawCoordinates: boolean;
}

@Injectable()
export class AttendanceCommandCenterService implements OnModuleInit {
  private readonly logger = new Logger(AttendanceCommandCenterService.name);
  private readonly memoryEpochs = new Map<string, MemoryEpochEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly employeesService: EmployeesService,
    private readonly reconciliation: AttendanceReconciliationService,
    @Optional() private readonly policies?: AttendancePoliciesService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  onModuleInit(): void {
    if (!this.outbox) return;
    this.outbox.subscribe('*', async (event) => {
      if (!event?.workspaceId) return;
      if (
        event.eventType.startsWith('attendance.') ||
        event.eventType.startsWith('leave.') ||
        event.eventType.startsWith('hrms.shift') ||
        event.eventType.startsWith('hrms.roster') ||
        event.eventType.startsWith('hrms.workforce') ||
        event.eventType.startsWith('hrms.attendance_period') ||
        event.eventType.startsWith('hrms.payroll') ||
        event.eventType.startsWith('location.')
      ) {
        await this.bumpWorkspaceCacheEpoch(event.workspaceId);
      }
    });
  }

  async bumpWorkspaceCacheEpoch(workspaceId: string): Promise<void> {
    const entry = this.memoryEpochs.get(workspaceId) || { epoch: 1, cachedPayloads: new Map() };
    entry.epoch += 1;
    entry.cachedPayloads.clear();
    if (this.redis) {
      const distributedEpoch = await this.redis
        .incrWithTtl(`att:cc:epoch:${workspaceId}`, 3600)
        .catch(() => null);
      if (distributedEpoch !== null) {
        entry.epoch = Math.max(entry.epoch, distributedEpoch);
      }
    }
    this.memoryEpochs.set(workspaceId, entry);
  }

  private async getWorkspaceEpoch(workspaceId: string): Promise<number> {
    if (this.redis) {
      const raw = await this.redis.get(`att:cc:epoch:${workspaceId}`).catch(() => null);
      if (raw) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
    }
    return this.memoryEpochs.get(workspaceId)?.epoch ?? 1;
  }

  async resolveScopedContextForModule(
    actorId: string,
    workspaceId: string,
    featureKey?: string,
  ): Promise<ScopedWorkspaceContext> {
    return this.resolveScopedContext(actorId, workspaceId, featureKey);
  }

  async computeWithWorkspaceCache<T>(
    workspaceId: string,
    endpointKey: string,
    scopeDigest: string,
    params: unknown,
    fresh: boolean | undefined,
    compute: () => Promise<T>,
  ): Promise<T> {
    return this.getOrComputeCached(workspaceId, endpointKey, scopeDigest, params, fresh, compute);
  }

  async loadEmployeesForFilterContext(
    ctx: ScopedWorkspaceContext,
    query: CommandCenterFilterInput | undefined,
  ) {
    return this.loadNormalizedEmployeesAndValidateFilters(ctx, query);
  }

  async loadScheduleContextRange(workspaceId: string, fromKey: string, toKey: string) {
    return this.loadScheduleContext(workspaceId, fromKey, toKey);
  }

  redactRecordForScopedActor(record: any, ctx: ScopedWorkspaceContext, stamps: any[]) {
    return this.redactRecordForActor(record, ctx, stamps);
  }

  private async getOrComputeCached<T>(
    workspaceId: string,
    endpointKey: string,
    scopeDigest: string,
    params: unknown,
    fresh: boolean | undefined,
    compute: () => Promise<T>,
  ): Promise<T> {
    const epoch = await this.getWorkspaceEpoch(workspaceId);
    const paramHash = createHash('sha256')
      .update(JSON.stringify({ endpointKey, scopeDigest, params }))
      .digest('hex')
      .slice(0, 24);
    const cacheKey = `att:cc:v1:${workspaceId}:e${epoch}:${endpointKey}:${paramHash}`;

    if (!fresh) {
      const mem = this.memoryEpochs.get(workspaceId)?.cachedPayloads.get(cacheKey);
      if (mem && mem.expiresAt > Date.now()) {
        return mem.data as T;
      }
      if (this.redis) {
        const raw = await this.redis.get(cacheKey).catch(() => null);
        if (raw) {
          try {
            return JSON.parse(raw) as T;
          } catch {
            // Fall through to recompute
          }
        }
      }
    }

    const result = await compute();
    const memEntry = this.memoryEpochs.get(workspaceId) || { epoch, cachedPayloads: new Map() };
    if (memEntry.cachedPayloads.size > 200) {
      memEntry.cachedPayloads.clear();
    }
    memEntry.cachedPayloads.set(cacheKey, {
      expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000,
      data: result,
    });
    this.memoryEpochs.set(workspaceId, memEntry);

    if (this.redis) {
      await this.redis.set(cacheKey, JSON.stringify(result), CACHE_TTL_SECONDS).catch(() => false);
    }
    return result;
  }

  /** Cached results hold the actor's own panel and capabilities, so they are never shared, not even between equal scopes. */
  scopeDigest(ctx: ScopedWorkspaceContext): string {
    const ids = ctx.visibleEmployeeIds === null ? 'ALL' : createHash('sha256').update([...ctx.visibleEmployeeIds].sort().join(',')).digest('hex');
    return `${ctx.actorId}:${ctx.viewScope}:${ids}`;
  }

  private async canViewRawCoordinates(
    actorId: string,
    workspaceId: string,
    locationPolicy?: { coordinateViewerRoles?: string[] },
  ): Promise<boolean> {
    const [canManageAtt, canLiveLoc] = await Promise.all([
      this.authz.can(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId }).catch(() => false),
      this.authz.can(actorId, PermissionKey.LOCATION_INTEL_LIVE_VIEW, { workspaceId }).catch(() => false),
    ]);
    if (!canManageAtt && !canLiveLoc) return false;
    const allowedRoles = locationPolicy?.coordinateViewerRoles;
    if (!allowedRoles?.length || !this.prisma.workspaceMembership?.findFirst) return true;
    const membership = await this.prisma.workspaceMembership
      .findFirst({
        where: { workspaceId, userId: actorId, status: 'ACTIVE' },
        select: { role: { select: { key: true, name: true } } },
      })
      .catch(() => null);
    if (!membership?.role) return true;
    const normalizedKey = (membership.role.key || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    const normalizedName = (membership.role.name || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    const normalizedAllowed = allowedRoles.map((r) => String(r).toUpperCase().replace(/[^A-Z0-9]+/g, '_'));
    if (normalizedAllowed.includes(normalizedKey) || normalizedAllowed.includes(normalizedName)) return true;
    if (canLiveLoc && normalizedAllowed.includes('LOCATION_VIEWER')) return true;
    return false;
  }

  private async resolveScopedContext(
    actorId: string,
    workspaceId: string,
    featureKey?: string,
  ): Promise<ScopedWorkspaceContext> {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ', featureKey);
    }
    const [secCtx, viewScope, wsSettings, wsMeta, ownEmp] = await Promise.all([
      this.authz.resolveUserSecurityContext(actorId, workspaceId),
      this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId }),
      this.reconciliation.getAttendanceSettings(workspaceId).catch(() => null),
      this.reconciliation.getWorkspaceMeta(workspaceId).catch(() => null),
      this.prisma.employee
        ?.findFirst?.({
          where: { workspaceId, userId: actorId, deletedAt: null },
          include: {
            department: { select: { id: true, name: true } },
            branch: { select: { id: true, name: true, timezone: true } },
            team: { select: { id: true, name: true } },
          },
        })
        .catch(() => null),
    ]);

    const capabilities = resolveAttendanceExperienceMode(secCtx);
    const hasEmpHelper = typeof (this.employeesService as any).getVisibleEmployeeIdsForScope === 'function';
    const [visibleEmployeeIds, visibleUserIds] = await Promise.all([
      hasEmpHelper
        ? (this.employeesService as any).getVisibleEmployeeIdsForScope(actorId, workspaceId, viewScope)
        : Promise.resolve(null),
      this.employeesService.getVisibleUserIdsForScope(actorId, workspaceId, viewScope),
    ]);

    const allowRawCoordinates = await this.canViewRawCoordinates(
      actorId,
      workspaceId,
      wsSettings?.locationPolicy,
    );

    const timezone = resolveTimeZone(
      ownEmp?.branch?.timezone || wsSettings?.timezone || wsMeta?.timezone || 'UTC',
    );

    return {
      actorId,
      workspaceId,
      capabilities,
      viewScope,
      visibleEmployeeIds,
      visibleUserIds,
      ownEmployee: ownEmp || null,
      timezone,
      wsSettings: wsSettings || {},
      allowRawCoordinates,
    };
  }

  private resolveDateRange(
    query: AttendanceCommandCenterQueryDto | undefined,
    timezone: string,
    defaultPreset: string = 'TODAY',
  ): {
    period: string;
    fromKey: string;
    toKey: string;
    operationalDateKey: string;
    todayKey: string;
    isMultiDay: boolean;
  } {
    const now = new Date();
    const todayKey = formatDateKeyInTz(now, timezone);

    if (query?.date && !query?.startDate && !query?.endDate && (!query?.period || query.period === 'CUSTOM')) {
      return {
        period: query.date === todayKey ? 'TODAY' : 'CUSTOM',
        fromKey: query.date,
        toKey: query.date,
        operationalDateKey: query.date,
        todayKey,
        isMultiDay: false,
      };
    }

    const period = (query?.period || (query?.startDate || query?.endDate ? 'CUSTOM' : defaultPreset)).toUpperCase();
    let fromKey = todayKey;
    let toKey = todayKey;

    switch (period) {
      case 'TODAY':
        fromKey = query?.date || todayKey;
        toKey = fromKey;
        break;
      case 'YESTERDAY':
        fromKey = addDaysToDateKey(todayKey, -1);
        toKey = fromKey;
        break;
      case 'LAST_7_DAYS':
        fromKey = addDaysToDateKey(todayKey, -6);
        toKey = todayKey;
        break;
      case 'THIS_WEEK': {
        const dt = parseDateKeyUtc(todayKey);
        const dow = dt.getUTCDay() === 0 ? 7 : dt.getUTCDay();
        fromKey = addDaysToDateKey(todayKey, 1 - dow);
        toKey = todayKey;
        break;
      }
      case 'LAST_WEEK': {
        const dt = parseDateKeyUtc(todayKey);
        const dow = dt.getUTCDay() === 0 ? 7 : dt.getUTCDay();
        const thisMon = addDaysToDateKey(todayKey, 1 - dow);
        fromKey = addDaysToDateKey(thisMon, -7);
        toKey = addDaysToDateKey(thisMon, -1);
        break;
      }
      case 'THIS_MONTH':
        fromKey = `${todayKey.slice(0, 7)}-01`;
        toKey = todayKey;
        break;
      case 'LAST_MONTH': {
        const [yStr, mStr] = todayKey.split('-');
        const year = Number(yStr);
        const month = Number(mStr);
        const prevMonthDate = new Date(Date.UTC(year, month - 2, 1));
        const lastDayDate = new Date(Date.UTC(year, month - 1, 0));
        fromKey = prevMonthDate.toISOString().slice(0, 10);
        toKey = lastDayDate.toISOString().slice(0, 10);
        break;
      }
      case 'THIS_QUARTER': {
        const [yStr, mStr] = todayKey.split('-');
        const qStartMonth = Math.floor((Number(mStr) - 1) / 3) * 3 + 1;
        fromKey = `${yStr}-${String(qStartMonth).padStart(2, '0')}-01`;
        toKey = todayKey;
        break;
      }
      case 'THIS_YEAR':
        fromKey = `${todayKey.slice(0, 4)}-01-01`;
        toKey = todayKey;
        break;
      case 'LAST_30_DAYS':
        fromKey = addDaysToDateKey(todayKey, -29);
        toKey = todayKey;
        break;
      case 'LAST_90_DAYS':
        fromKey = addDaysToDateKey(todayKey, -89);
        toKey = todayKey;
        break;
      case 'CUSTOM':
      default: {
        fromKey = query?.startDate || query?.date || todayKey;
        toKey = query?.endDate || query?.startDate || query?.date || todayKey;
        break;
      }
    }

    if (fromKey > toKey) {
      throw new BadRequestException({
        code: 'INVALID_DATE_RANGE',
        message: 'startDate cannot be after endDate.',
      });
    }
    const days = eachDateKey(fromKey, toKey, MAX_RANGE_DAYS + 2);
    if (days.length > MAX_RANGE_DAYS) {
      throw new BadRequestException({
        code: 'DATE_RANGE_TOO_LARGE',
        message: `Selected date range exceeds the maximum allowed window of ${MAX_RANGE_DAYS} days.`,
      });
    }

    const operationalDateKey = query?.date || (toKey <= todayKey && fromKey === toKey ? toKey : todayKey);
    return {
      period,
      fromKey,
      toKey,
      operationalDateKey,
      todayKey,
      isMultiDay: fromKey !== toKey,
    };
  }

  private async loadNormalizedEmployeesAndValidateFilters(
    ctx: ScopedWorkspaceContext,
    query: CommandCenterFilterInput | undefined,
  ): Promise<{
    scopedEmployees: NormalizedEmployeeContext[];
    filteredEmployees: NormalizedEmployeeContext[];
    employeeMap: Map<string, NormalizedEmployeeContext>;
    policyByEmp: Map<string, { policyId: string | null; policyName: string | null }>;
  }> {
    const { workspaceId, visibleEmployeeIds, visibleUserIds } = ctx;

    // Validate explicit restricted filters against actor visibility
    if (query?.employeeId) {
      const targetEmp = await this.prisma.employee
        ?.findFirst?.({
          where: { id: query.employeeId, workspaceId, deletedAt: null },
          select: { id: true, userId: true },
        })
        .catch(() => null);
      if (targetEmp) {
        if (visibleEmployeeIds !== null && !visibleEmployeeIds.includes(targetEmp.id)) {
          throw new ForbiddenException({
            code: 'FILTER_SCOPE_FORBIDDEN',
            message: 'Requested employee filter is outside your authorized attendance scope.',
          });
        }
        if (visibleUserIds !== null && targetEmp.userId && !visibleUserIds.includes(targetEmp.userId) && (!visibleEmployeeIds || !visibleEmployeeIds.includes(targetEmp.id))) {
          throw new ForbiddenException({
            code: 'FILTER_SCOPE_FORBIDDEN',
            message: 'Requested employee filter is outside your authorized attendance scope.',
          });
        }
      }
    }

    if (visibleEmployeeIds && visibleEmployeeIds.length === 0) {
      if (query?.departmentId || query?.branchId || query?.teamId || query?.managerId) {
        throw new ForbiddenException({
          code: 'FILTER_SCOPE_FORBIDDEN',
          message: 'Requested organizational filter is outside your authorized attendance scope.',
        });
      }
      return {
        scopedEmployees: [],
        filteredEmployees: [],
        employeeMap: new Map(),
        policyByEmp: new Map(),
      };
    }

    const where: any = { workspaceId, deletedAt: null };
    if (visibleEmployeeIds !== null) {
      where.id = { in: visibleEmployeeIds };
    }

    const rawEmployees = await (this.prisma.employee?.findMany?.({
      where,
      include: {
        department: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
        team: { select: { id: true, name: true } },
        primaryManagerEmployee: { select: { id: true, fullName: true } },
      },
      orderBy: { fullName: 'asc' },
    }) ?? Promise.resolve([]));

    const scopedEmployees: NormalizedEmployeeContext[] = (rawEmployees || []).map((e: any) => ({
      id: e.id,
      userId: e.userId ?? null,
      employeeCode: e.employeeCode ?? null,
      fullName: e.fullName || e.email || e.employeeCode || 'Employee',
      firstName: e.firstName ?? null,
      lastName: e.lastName ?? null,
      avatarUrl: e.avatarUrl ?? null,
      designation: e.designation ?? null,
      employmentType: e.employmentType || 'FULL_TIME',
      workMode: e.workMode ?? null,
      workLocation: e.workLocation ?? null,
      status: e.status || 'ACTIVE',
      joiningDate: e.joiningDate ?? null,
      exitDate: e.exitDate ?? null,
      departmentId: e.departmentId ?? null,
      departmentName: e.department?.name ?? null,
      branchId: e.branchId ?? null,
      branchName: e.branch?.name ?? null,
      teamId: e.teamId ?? null,
      teamName: e.team?.name ?? null,
      primaryManagerEmployeeId: e.primaryManagerEmployeeId ?? null,
      reportingManagerId: e.reportingManagerId ?? null,
      managerName: e.primaryManagerEmployee?.fullName ?? null,
    }));

    // Check restricted org unit filters if actor has partial scope
    if (ctx.viewScope !== PermissionScope.ALL && ctx.viewScope !== PermissionScope.SELECTED_PROJECTS) {
      if (query?.departmentId) {
        const hasVisibleDept = scopedEmployees.some((e) => e.departmentId === query.departmentId);
        const managesDept = await this.prisma.department
          ?.findFirst?.({
            where: { id: query.departmentId, workspaceId, managerId: ctx.actorId, deletedAt: null },
            select: { id: true },
          })
          .catch(() => null);
        if (!hasVisibleDept && !managesDept) {
          throw new ForbiddenException({
            code: 'FILTER_SCOPE_FORBIDDEN',
            message: 'Requested department filter is outside your authorized attendance scope.',
          });
        }
      }
      if (query?.branchId) {
        const hasVisibleBranch = scopedEmployees.some((e) => e.branchId === query.branchId);
        if (!hasVisibleBranch) {
          throw new ForbiddenException({
            code: 'FILTER_SCOPE_FORBIDDEN',
            message: 'Requested branch filter is outside your authorized attendance scope.',
          });
        }
      }
      if (query?.teamId) {
        const hasVisibleTeam = scopedEmployees.some((e) => e.teamId === query.teamId);
        if (!hasVisibleTeam) {
          throw new ForbiddenException({
            code: 'FILTER_SCOPE_FORBIDDEN',
            message: 'Requested team filter is outside your authorized attendance scope.',
          });
        }
      }
      if (query?.managerId) {
        const hasManaged = scopedEmployees.some(
          (e) =>
            e.primaryManagerEmployeeId === query.managerId ||
            e.reportingManagerId === query.managerId ||
            e.id === query.managerId ||
            e.userId === query.managerId,
        );
        if (!hasManaged) {
          throw new ForbiddenException({
            code: 'FILTER_SCOPE_FORBIDDEN',
            message: 'Requested manager filter is outside your authorized attendance scope.',
          });
        }
      }
    }

    // Load active policy assignments cleanly in batch (no N+1)
    const [policiesList, policyAssignments] = await Promise.all([
      (this.prisma as any).attendancePolicy?.findMany?.({
        where: { workspaceId, status: 'ACTIVE' },
        select: { id: true, name: true, isDefault: true, isSystemFallback: true },
      }) ?? Promise.resolve([]),
      (this.prisma as any).attendancePolicyAssignment?.findMany?.({
        where: { workspaceId, isActive: true },
        orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
      }) ?? Promise.resolve([]),
    ]);

    const policyNameById = new Map<string, string>();
    let defaultPolicy: { id: string; name: string } | null = null;
    for (const p of policiesList || []) {
      policyNameById.set(p.id, p.name);
      if (p.isDefault) defaultPolicy = { id: p.id, name: p.name };
    }
    if (!defaultPolicy && policiesList?.length) {
      const fallback = policiesList.find((p: any) => p.isSystemFallback) || policiesList[0];
      if (fallback) defaultPolicy = { id: fallback.id, name: fallback.name };
    }

    const SCOPE_WEIGHT: Record<string, number> = {
      EMPLOYEE: 1,
      DESIGNATION: 2,
      CATEGORY: 3,
      WORK_MODE: 4,
      EMPLOYMENT_TYPE: 5,
      TEAM: 6,
      DEPARTMENT: 7,
      LOCATION: 8,
      BRANCH: 9,
      WORKSPACE: 10,
    };

    const sortedAssignments = [...(policyAssignments || [])]
      .filter((a: any) => policyNameById.has(a.policyId))
      .sort((a: any, b: any) => {
        const aw = SCOPE_WEIGHT[a.scopeType] ?? 50;
        const bw = SCOPE_WEIGHT[b.scopeType] ?? 50;
        if (aw !== bw) return aw - bw;
        return (a.priority ?? 500) - (b.priority ?? 500);
      });

    const policyByEmp = new Map<string, { policyId: string | null; policyName: string | null }>();
    for (const emp of scopedEmployees) {
      let matchedId: string | null = null;
      for (const a of sortedAssignments) {
        if (
          (a.scopeType === 'EMPLOYEE' && a.scopeTargetId === emp.id) ||
          (a.scopeType === 'TEAM' && a.scopeTargetId === emp.teamId) ||
          (a.scopeType === 'DEPARTMENT' && a.scopeTargetId === emp.departmentId) ||
          (a.scopeType === 'BRANCH' && a.scopeTargetId === emp.branchId) ||
          (a.scopeType === 'WORK_MODE' && a.scopeTargetId === emp.workMode) ||
          (a.scopeType === 'EMPLOYMENT_TYPE' && a.scopeTargetId === emp.employmentType) ||
          a.scopeType === 'WORKSPACE'
        ) {
          matchedId = a.policyId;
          break;
        }
      }
      const effId = matchedId || defaultPolicy?.id || null;
      policyByEmp.set(emp.id, {
        policyId: effId,
        policyName: effId ? policyNameById.get(effId) ?? defaultPolicy?.name ?? null : null,
      });
    }

    const searchLower = query?.search?.trim().toLowerCase() || '';
    const filteredEmployees = scopedEmployees.filter((emp) => {
      if (query?.employeeId && emp.id !== query.employeeId) return false;
      if (query?.departmentId && emp.departmentId !== query.departmentId) return false;
      if (query?.branchId && emp.branchId !== query.branchId) return false;
      if (query?.teamId && emp.teamId !== query.teamId) return false;
      if (
        query?.managerId &&
        emp.primaryManagerEmployeeId !== query.managerId &&
        emp.reportingManagerId !== query.managerId
      ) {
        return false;
      }
      if (query?.employmentType && emp.employmentType.toUpperCase() !== query.employmentType.toUpperCase()) {
        return false;
      }
      if (query?.workMode && (emp.workMode || 'ON_SITE').toUpperCase() !== query.workMode.toUpperCase()) {
        return false;
      }
      if (query?.policyId && policyByEmp.get(emp.id)?.policyId !== query.policyId) {
        return false;
      }
      if (searchLower) {
        const hay = `${emp.fullName} ${emp.employeeCode || ''} ${emp.designation || ''} ${emp.departmentName || ''}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    const employeeMap = new Map(scopedEmployees.map((e) => [e.id, e]));
    return { scopedEmployees, filteredEmployees, employeeMap, policyByEmp };
  }

  private async loadScheduleContext(workspaceId: string, fromKey: string, toKey: string) {
    const startUtc = parseDateKeyUtc(fromKey);
    const endUtc = parseDateKeyUtc(toKey);
    const [assignments, rosterEntries, shifts, holidays] = await Promise.all([
      (this.prisma as any).hrmsShiftAssignment?.findMany?.({
        where: {
          workspaceId,
          isActive: true,
          effectiveFrom: { lte: endUtc },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: startUtc } }],
        },
        include: { shift: true, rotationPattern: true },
      }) ?? Promise.resolve([]),
      (this.prisma as any).hrmsShiftRosterEntry?.findMany?.({
        where: {
          workspaceId,
          date: { gte: startUtc, lte: endUtc },
          publishState: 'PUBLISHED',
        },
        include: { shift: true },
      }) ?? Promise.resolve([]),
      (this.prisma as any).hrmsShiftDefinition?.findMany?.({
        where: { workspaceId, isActive: true, deletedAt: null, status: { in: ['ACTIVE', 'SCHEDULED'] } },
      }) ?? Promise.resolve([]),
      (this.prisma as any).hrmsHoliday?.findMany?.({
        where: { workspaceId, date: { gte: startUtc, lte: endUtc } },
        include: { calendar: { select: { branchId: true, departmentId: true, scopeType: true } } },
      }) ?? Promise.resolve([]),
    ]);

    const shiftById = new Map<string, any>((shifts || []).map((s: any) => [s.id, s]));
    const defaultShift =
      (shifts || []).find((s: any) => s.isDefault) || (shifts || [])[0] || null;
    const rosterByEmpDate = new Map<string, any>();
    for (const r of rosterEntries || []) {
      const dk = r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10);
      rosterByEmpDate.set(`${r.employeeId}:${dk}`, r);
    }

    const mappedHolidays = (holidays || []).map((h: any) => ({
      dateKey: h.date instanceof Date ? h.date.toISOString().slice(0, 10) : String(h.date).slice(0, 10),
      branchId: h.calendar?.branchId ?? null,
      departmentId: h.calendar?.departmentId ?? null,
      scopeType: h.calendar?.scopeType ?? null,
      isOptional: Boolean(h.isOptional),
      name: h.name,
    }));

    return { assignments, rosterEntries, shifts, shiftById, defaultShift, rosterByEmpDate, holidays: mappedHolidays };
  }

  private async computeLiveSnapshotForDate(
    ctx: ScopedWorkspaceContext,
    dateKey: string,
    filteredEmployees: NormalizedEmployeeContext[],
    policyByEmp: Map<string, { policyId: string | null; policyName: string | null }>,
    query: AttendanceCommandCenterQueryDto | undefined,
  ): Promise<{ rows: LiveWorkforceRow[]; summary: CommandCenterMetricsSummary; scheduleCtx: any }> {
    const empIds = filteredEmployees.map((e) => e.id);
    const dayDate = parseDateKeyUtc(dateKey);
    const lookbackSessionStart = new Date(dayDate.getTime() - 36 * 3600_000);

    const scheduleCtx = await this.loadScheduleContext(ctx.workspaceId, dateKey, dateKey);

    if (empIds.length === 0) {
      const empty = buildLiveWorkforceAndMetrics({
        employees: [],
        records: [],
        openSessions: [],
        approvedLeaves: [],
        pendingReviews: [],
        pendingCorrectionCount: 0,
        offlinePendingByEmp: new Map(),
        assignments: scheduleCtx.assignments,
        rosterByEmpDate: scheduleCtx.rosterByEmpDate,
        shiftById: scheduleCtx.shiftById,
        defaultShift: scheduleCtx.defaultShift,
        holidays: scheduleCtx.holidays,
        wsSettings: ctx.wsSettings,
        policyByEmp,
        dateKey,
        timezone: ctx.timezone,
        filters: query,
      });
      return { ...empty, scheduleCtx };
    }

    const [records, openSessions, approvedLeaves, pendingReviews, pendingCorrections, offlinePunches] =
      await Promise.all([
        this.prisma.attendanceRecord?.findMany?.({
          where: {
            workspaceId: ctx.workspaceId,
            date: dayDate,
            employeeId: { in: empIds },
          },
          include: { sessions: { orderBy: { startedAt: 'asc' } } },
        }) ?? Promise.resolve([]),
        (this.prisma as any).attendanceSession?.findMany?.({
          where: {
            workspaceId: ctx.workspaceId,
            employeeId: { in: empIds },
            endedAt: null,
            startedAt: { gte: lookbackSessionStart },
          },
          orderBy: { startedAt: 'asc' },
        }) ?? Promise.resolve([]),
        this.prisma.leaveRequest?.findMany?.({
          where: {
            workspaceId: ctx.workspaceId,
            status: 'APPROVED',
            employeeId: { in: empIds },
            startDate: { lte: dayDate },
            endDate: { gte: dayDate },
          },
        }) ?? Promise.resolve([]),
        (this.prisma as any).attendanceVerificationReview?.findMany?.({
          where: {
            workspaceId: ctx.workspaceId,
            employeeId: { in: empIds },
            status: { in: ['PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED'] },
            ...(dateKey ? { dateKey } : {}),
          },
        }) ?? Promise.resolve([]),
        this.prisma.hrmsWorkforceRequest?.count?.({
          where: {
            workspaceId: ctx.workspaceId,
            employeeId: { in: empIds },
            requestType: { in: ['ATTENDANCE_REGULARIZATION', 'WORK_FROM_HOME', 'OVERTIME'] },
            status: 'PENDING',
          },
        }) ?? Promise.resolve(0),
        (this.prisma as any).attendancePunchEvent?.findMany?.({
          where: {
            workspaceId: ctx.workspaceId,
            employeeId: { in: empIds },
            isOffline: true,
            conflictStatus: 'CONFLICT',
          },
          select: { employeeId: true },
        }) ?? Promise.resolve([]),
      ]);

    const offlinePendingByEmp = new Map<string, number>();
    for (const p of offlinePunches || []) {
      offlinePendingByEmp.set(p.employeeId, (offlinePendingByEmp.get(p.employeeId) || 0) + 1);
    }

    // Filter out employees whose assigned shift filter mismatches
    let targetEmployees = filteredEmployees;
    if (query?.shiftId) {
      targetEmployees = filteredEmployees.filter((emp) => {
        const sched = resolveScheduleForEmployeeOnDate({
          employee: emp,
          dateKey,
          timezone: ctx.timezone,
          rosterEntry: scheduleCtx.rosterByEmpDate.get(`${emp.id}:${dateKey}`),
          assignments: scheduleCtx.assignments,
          shiftById: scheduleCtx.shiftById,
          defaultShift: scheduleCtx.defaultShift,
          holidays: scheduleCtx.holidays,
          wsSettings: ctx.wsSettings,
        });
        return sched.shift.id === query.shiftId;
      });
    }

    const built = buildLiveWorkforceAndMetrics({
      employees: targetEmployees,
      records: records || [],
      openSessions: openSessions || [],
      approvedLeaves: approvedLeaves || [],
      pendingReviews: pendingReviews || [],
      pendingCorrectionCount: pendingCorrections || 0,
      offlinePendingByEmp,
      assignments: scheduleCtx.assignments,
      rosterByEmpDate: scheduleCtx.rosterByEmpDate,
      shiftById: scheduleCtx.shiftById,
      defaultShift: scheduleCtx.defaultShift,
      holidays: scheduleCtx.holidays,
      wsSettings: ctx.wsSettings,
      policyByEmp,
      dateKey,
      timezone: ctx.timezone,
      filters: query,
    });

    return { ...built, scheduleCtx };
  }

  private async applyRangeAggregationToSummary(
    ctx: ScopedWorkspaceContext,
    baseSummary: CommandCenterMetricsSummary,
    fromKey: string,
    toKey: string,
    filteredEmployees: NormalizedEmployeeContext[],
    query: AttendanceCommandCenterQueryDto | undefined,
  ): Promise<CommandCenterMetricsSummary> {
    if (fromKey === toKey || filteredEmployees.length === 0) return baseSummary;

    const empIds = filteredEmployees.map((e) => e.id);
    const startUtc = parseDateKeyUtc(fromKey);
    const endUtc = parseDateKeyUtc(toKey);
    const [records, scheduleCtx, approvedLeaves] = await Promise.all([
      this.prisma.attendanceRecord?.findMany?.({
        where: {
          workspaceId: ctx.workspaceId,
          employeeId: { in: empIds },
          date: { gte: startUtc, lte: endUtc },
          ...(query?.workMode ? { workMode: query.workMode } : {}),
          ...(query?.status ? { status: query.status } : {}),
          ...(query?.verificationMethod ? { checkInMethod: query.verificationMethod } : {}),
          ...(query?.verificationStatus ? { verificationStatus: query.verificationStatus } : {}),
        },
        select: {
          employeeId: true,
          date: true,
          status: true,
          workMode: true,
          checkInAt: true,
          checkOutAt: true,
          workMinutes: true,
          expectedMinutes: true,
          lateMinutes: true,
          earlyLeaveMinutes: true,
          undertimeMinutes: true,
          overtimeMinutes: true,
          approvedOvertimeMinutes: true,
          discrepancyStatus: true,
          verificationStatus: true,
          offlineSynced: true,
        },
      }) ?? Promise.resolve([]),
      this.loadScheduleContext(ctx.workspaceId, fromKey, toKey),
      this.prisma.leaveRequest?.findMany?.({
        where: {
          workspaceId: ctx.workspaceId,
          status: 'APPROVED',
          employeeId: { in: empIds },
          startDate: { lte: endUtc },
          endDate: { gte: startUtc },
        },
      }) ?? Promise.resolve([]),
    ]);

    const days = eachDateKey(fromKey, toKey, MAX_RANGE_DAYS);
    let scheduledSlots = 0;
    let presentSlots = 0;
    let onTimeSlots = 0;
    let lateSlots = 0;
    let halfDaySlots = 0;
    let absentSlots = 0;
    let leaveSlots = 0;
    let remoteSlots = 0;
    let fieldSlots = 0;
    let onDutySlots = 0;
    let earlyDepartSlots = 0;
    let missingPunchSlots = 0;
    let expectedMins = 0;
    let actualMins = 0;
    let approvedOtMins = 0;
    let rawOtMins = 0;
    let undertimeMins = 0;
    let exceptionSlots = 0;

    const recMap = new Map<string, any>();
    for (const r of records || []) {
      const dk = r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10);
      recMap.set(`${r.employeeId}:${dk}`, r);
    }

    const leaveDateSet = new Set<string>();
    for (const lv of approvedLeaves || []) {
      const sDk = lv.startDate instanceof Date ? lv.startDate.toISOString().slice(0, 10) : String(lv.startDate).slice(0, 10);
      const eDk = lv.endDate instanceof Date ? lv.endDate.toISOString().slice(0, 10) : String(lv.endDate).slice(0, 10);
      for (const dk of eachDateKey(sDk < fromKey ? fromKey : sDk, eDk > toKey ? toKey : eDk, MAX_RANGE_DAYS)) {
        leaveDateSet.add(`${lv.employeeId}:${dk}`);
      }
    }

    const todayKey = formatDateKeyInTz(new Date(), ctx.timezone);
    for (const dk of days) {
      for (const emp of filteredEmployees) {
        if (!isEmployeeEligibleOnDateKey(emp, dk, ctx.timezone)) continue;
        const rosterEntry = scheduleCtx.rosterByEmpDate.get(`${emp.id}:${dk}`);
        const sched = resolveScheduleForEmployeeOnDate({
          employee: emp,
          dateKey: dk,
          timezone: ctx.timezone,
          rosterEntry,
          assignments: scheduleCtx.assignments,
          shiftById: scheduleCtx.shiftById,
          defaultShift: scheduleCtx.defaultShift,
          holidays: scheduleCtx.holidays,
          wsSettings: ctx.wsSettings,
        });
        if (query?.shiftId && sched.shift.id !== query.shiftId) continue;
        const rec = recMap.get(`${emp.id}:${dk}`);
        const hasLeave = leaveDateSet.has(`${emp.id}:${dk}`);

        if (sched.scheduledToWork) {
          scheduledSlots += 1;
          expectedMins += rec?.expectedMinutes ?? sched.shift.expectedMinutes;
        }
        if (hasLeave || rec?.status === 'ON_LEAVE') {
          leaveSlots += 1;
        }
        if (rec) {
          actualMins += rec.workMinutes || 0;
          approvedOtMins += rec.approvedOvertimeMinutes || 0;
          rawOtMins += rec.overtimeMinutes || 0;
          undertimeMins += rec.undertimeMinutes || 0;
          if (rec.lateMinutes > 0 || rec.status === 'LATE') lateSlots += 1;
          if (rec.earlyLeaveMinutes > 0) earlyDepartSlots += 1;
          if (rec.status === 'HALF_DAY') halfDaySlots += 1;
          if (rec.checkInAt && !rec.checkOutAt && dk < todayKey) missingPunchSlots += 1;
          if (rec.workMode === 'REMOTE' || rec.workMode === 'HYBRID') remoteSlots += 1;
          if (rec.workMode === 'FIELD') fieldSlots += 1;
          if (rosterEntry?.status === 'ON_DUTY') onDutySlots += 1;
          if (rec.discrepancyStatus === 'OPEN') exceptionSlots += 1;

          if (['PRESENT', 'LATE', 'HALF_DAY', 'REMOTE'].includes(rec.status) || rec.checkInAt) {
            presentSlots += 1;
            if ((rec.lateMinutes || 0) === 0 && rec.status !== 'LATE' && rec.status !== 'HALF_DAY') {
              onTimeSlots += 1;
            }
          } else if (rec.status === 'ABSENT') {
            absentSlots += 1;
          }
        } else if (sched.scheduledToWork && !hasLeave && dk < todayKey) {
          absentSlots += 1;
        }
      }
    }

    const attDenom = Math.max(0, scheduledSlots - leaveSlots);
    const rate = attDenom > 0 ? Math.round((presentSlots / attDenom) * 1000) / 10 : null;
    const adherence = attDenom > 0 ? Math.round((onTimeSlots / attDenom) * 1000) / 10 : null;

    return {
      ...baseSummary,
      scheduledWorkforce: scheduledSlots,
      presentEmployees: presentSlots,
      presentOnTime: onTimeSlots,
      lateArrivals: lateSlots,
      halfDayAttendance: halfDaySlots,
      absentEmployees: absentSlots,
      approvedLeave: leaveSlots,
      remoteAndWfhEmployees: remoteSlots,
      fieldEmployees: fieldSlots,
      onDutyEmployees: onDutySlots,
      earlyDepartures: earlyDepartSlots,
      missingPunches: missingPunchSlots,
      attendanceExceptions: exceptionSlots + baseSummary.pendingVerification,
      totalExpectedWorkingMinutes: expectedMins,
      totalExpectedWorkingHours: Math.round((expectedMins / 60) * 100) / 100,
      totalActualWorkingMinutes: actualMins,
      totalActualWorkingHours: Math.round((actualMins / 60) * 100) / 100,
      approvedOvertimeMinutes: approvedOtMins,
      approvedOvertimeHours: Math.round((approvedOtMins / 60) * 100) / 100,
      rawOvertimeMinutes: rawOtMins,
      rawOvertimeHours: Math.round((rawOtMins / 60) * 100) / 100,
      undertimeMinutes: undertimeMins,
      undertimeHours: Math.round((undertimeMins / 60) * 100) / 100,
      attendanceRate: rate,
      attendanceRateDenominator: attDenom,
      scheduleAdherence: adherence,
      scheduleAdherenceDenominator: attDenom,
    };
  }

  private async buildSelfServiceBundle(ctx: ScopedWorkspaceContext, todayKey: string) {
    const ownEmp = ctx.ownEmployee;
    const now = new Date();
    const todayDate = parseDateKeyUtc(todayKey);
    const weekStartKey = addDaysToDateKey(todayKey, -6);
    const futureHolidayEnd = parseDateKeyUtc(addDaysToDateKey(todayKey, 30));

    if (!ownEmp) {
      return {
        hasEmployeeProfile: false,
        employee: null,
        liveState: 'NOT_CHECKED_IN',
        todayRecord: null,
        activeSession: null,
        activeBreakSession: null,
        schedule: null,
        tomorrowSchedule: null,
        openExceptionsCount: 0,
        effectivePolicy: null,
        weekSummary: null,
        upcomingHolidays: [],
        pendingMyRequestsCount: 0,
        trustedDevicesCount: 0,
        serverTimestamp: now.toISOString(),
        timezone: ctx.timezone,
      };
    }

    const [
      todayRecord,
      weekRecords,
      scheduleCtx,
      effPolicy,
      myHolidays,
      pendingReqs,
      trustedDevices,
      openSessions,
      openDiscrepanciesCount,
      openVerReviewsCount,
    ] = await Promise.all([
      this.prisma.attendanceRecord?.findFirst?.({
        where: { workspaceId: ctx.workspaceId, employeeId: ownEmp.id, date: todayDate },
        include: { sessions: { orderBy: { startedAt: 'asc' } } },
      }) ?? Promise.resolve(null),
      this.prisma.attendanceRecord?.findMany?.({
        where: {
          workspaceId: ctx.workspaceId,
          employeeId: ownEmp.id,
          date: { gte: parseDateKeyUtc(weekStartKey), lte: todayDate },
        },
        orderBy: { date: 'desc' },
      }) ?? Promise.resolve([]),
      this.loadScheduleContext(ctx.workspaceId, todayKey, addDaysToDateKey(todayKey, 14)),
      this.policies
        ?.inspectEffectivePolicy(ctx.actorId, ctx.workspaceId, ownEmp.id, todayKey)
        .catch(() => null) ?? Promise.resolve(null),
      (this.prisma as any).hrmsHoliday?.findMany?.({
        where: { workspaceId: ctx.workspaceId, date: { gte: todayDate, lte: futureHolidayEnd } },
        orderBy: { date: 'asc' },
        take: 5,
      }) ?? Promise.resolve([]),
      this.prisma.hrmsWorkforceRequest?.count?.({
        where: { workspaceId: ctx.workspaceId, employeeId: ownEmp.id, status: 'PENDING' },
      }) ?? Promise.resolve(0),
      (this.prisma as any).attendanceTrustedDevice?.count?.({
        where: { workspaceId: ctx.workspaceId, employeeId: ownEmp.id, status: 'TRUSTED' },
      }) ?? Promise.resolve(0),
      (this.prisma as any).attendanceSession?.findMany?.({
        where: { workspaceId: ctx.workspaceId, employeeId: ownEmp.id, endedAt: null },
        orderBy: { startedAt: 'desc' },
      }) ?? Promise.resolve([]),
      (this.prisma.attendanceRecord as any)?.count?.({
        where: { workspaceId: ctx.workspaceId, employeeId: ownEmp.id, discrepancyStatus: 'OPEN' },
      }) ?? Promise.resolve(0),
      (this.prisma as any).attendanceVerificationReview
        ?.count?.({
          where: {
            workspaceId: ctx.workspaceId,
            employeeId: ownEmp.id,
            status: { in: ['PENDING', 'MORE_EVIDENCE_REQUESTED'] },
          },
        })
        ?.catch?.(() => 0) ?? Promise.resolve(0),
    ]);

    const normEmp: NormalizedEmployeeContext = {
      id: ownEmp.id,
      userId: ownEmp.userId ?? null,
      employeeCode: ownEmp.employeeCode ?? null,
      fullName: ownEmp.fullName,
      employmentType: ownEmp.employmentType || 'FULL_TIME',
      workMode: ownEmp.workMode ?? null,
      status: ownEmp.status || 'ACTIVE',
      departmentId: ownEmp.departmentId ?? null,
      departmentName: ownEmp.department?.name ?? null,
      branchId: ownEmp.branchId ?? null,
      branchName: ownEmp.branch?.name ?? null,
      teamId: ownEmp.teamId ?? null,
      teamName: ownEmp.team?.name ?? null,
    };

    const schedule = resolveScheduleForEmployeeOnDate({
      employee: normEmp,
      dateKey: todayKey,
      timezone: ctx.timezone,
      rosterEntry: scheduleCtx.rosterByEmpDate.get(`${normEmp.id}:${todayKey}`),
      assignments: scheduleCtx.assignments,
      shiftById: scheduleCtx.shiftById,
      defaultShift: scheduleCtx.defaultShift,
      holidays: scheduleCtx.holidays,
      wsSettings: ctx.wsSettings,
    });

    const tomorrowKey = addDaysToDateKey(todayKey, 1);
    const tomorrowSchedule = resolveScheduleForEmployeeOnDate({
      employee: normEmp,
      dateKey: tomorrowKey,
      timezone: ctx.timezone,
      rosterEntry: scheduleCtx.rosterByEmpDate.get(`${normEmp.id}:${tomorrowKey}`),
      assignments: scheduleCtx.assignments,
      shiftById: scheduleCtx.shiftById,
      defaultShift: scheduleCtx.defaultShift,
      holidays: scheduleCtx.holidays,
      wsSettings: ctx.wsSettings,
    });

    const activeBreakSession = (openSessions || []).find((s: any) => s.sessionType === 'BREAK') || null;
    const activeWorkSession = (openSessions || []).find((s: any) => s.sessionType !== 'BREAK') || null;
    const liveState = activeBreakSession
      ? 'ON_BREAK'
      : activeWorkSession
        ? 'WORKING'
        : todayRecord?.checkOutAt
          ? 'CHECKED_OUT'
          : 'NOT_CHECKED_IN';

    const weekWorkMins = (weekRecords || []).reduce((acc: number, r: any) => acc + (r.workMinutes || 0), 0);
    const weekOtMins = (weekRecords || []).reduce(
      (acc: number, r: any) => acc + (r.approvedOvertimeMinutes || 0),
      0,
    );
    const weekPresentDays = (weekRecords || []).filter((r: any) =>
      ['PRESENT', 'LATE', 'HALF_DAY', 'REMOTE'].includes(r.status) || Boolean(r.checkInAt),
    ).length;

    return {
      hasEmployeeProfile: true,
      employee: normEmp,
      liveState,
      todayRecord,
      activeSession: activeWorkSession,
      activeBreakSession,
      schedule,
      tomorrowSchedule: { dateKey: tomorrowKey, ...tomorrowSchedule },
      openExceptionsCount: Number(openDiscrepanciesCount || 0) + Number(openVerReviewsCount || 0),
      effectivePolicy: effPolicy
        ? {
            policyId: (effPolicy as any).policy?.id ?? null,
            policyName: (effPolicy as any).policy?.name ?? 'Default Policy',
            graceMinutes: (effPolicy as any).effectiveRules?.graceMinutes ?? schedule.shift.graceMinutes,
            verification: (effPolicy as any).effectiveRules?.verification ?? null,
            breakRules: (effPolicy as any).effectiveRules?.breaks ?? null,
          }
        : null,
      weekSummary: {
        presentDays: weekPresentDays,
        workMinutes: weekWorkMins,
        workHours: Math.round((weekWorkMins / 60) * 100) / 100,
        approvedOvertimeMinutes: weekOtMins,
        lateDays: (weekRecords || []).filter((r: any) => (r.lateMinutes || 0) > 0 || r.status === 'LATE').length,
      },
      upcomingHolidays: (myHolidays || []).map((h: any) => ({
        id: h.id,
        name: h.name,
        dateKey: h.date instanceof Date ? h.date.toISOString().slice(0, 10) : String(h.date).slice(0, 10),
        isOptional: Boolean(h.isOptional),
      })),
      pendingMyRequestsCount: pendingReqs || 0,
      trustedDevicesCount: trustedDevices || 0,
      serverTimestamp: now.toISOString(),
      timezone: ctx.timezone,
    };
  }

  private async buildDeviceAndPayrollHealth(ctx: ScopedWorkspaceContext) {
    // These totals cover the whole workspace, so the actor's attendance scope has to as well
    if (!ctx.capabilities.hasWorkspaceScope) return null;
    const canSeeHealth =
      ctx.capabilities.canManageDevices || ctx.capabilities.canViewPayrollReadiness || ctx.capabilities.canManageSettings;
    if (!canSeeHealth) return null;

    const since24h = new Date(Date.now() - 24 * 3600_000);
    const [qrTerminals, adapters, failedSyncLogs24h, offlinePendingCount, openPeriod, pendingVerifCount, openDiscCount] =
      await Promise.all([
        (this.prisma as any).attendanceQrTerminal?.findMany?.({
          where: { workspaceId: ctx.workspaceId, isActive: true },
          select: { id: true, name: true, code: true, lastIssuedAt: true },
          take: 25,
        }) ?? Promise.resolve([]),
        (this.prisma as any).attendanceDeviceAdapter?.findMany?.({
          where: { workspaceId: ctx.workspaceId },
          select: { id: true, name: true, providerType: true, isActive: true, lastSyncAt: true, lastSyncStatus: true },
          take: 25,
        }) ?? Promise.resolve([]),
        (this.prisma as any).attendanceDeviceSyncLog?.count?.({
          where: { workspaceId: ctx.workspaceId, status: { in: ['FAILED', 'PARTIAL'] }, createdAt: { gte: since24h } },
        }) ?? Promise.resolve(0),
        (this.prisma as any).attendancePunchEvent?.count?.({
          where: { workspaceId: ctx.workspaceId, isOffline: true, conflictStatus: 'CONFLICT' },
        }) ?? Promise.resolve(0),
        (this.prisma as any).hrmsAttendancePeriod?.findFirst?.({
          where: { workspaceId: ctx.workspaceId },
          orderBy: { periodEnd: 'desc' },
          select: {
            id: true,
            periodKey: true,
            status: true,
            openDiscrepancyCount: true,
            pendingLeaveCount: true,
            pendingWorkforceRequestCount: true,
            periodStart: true,
            periodEnd: true,
          },
        }) ?? Promise.resolve(null),
        (this.prisma as any).attendanceVerificationReview?.count?.({
          where: { workspaceId: ctx.workspaceId, status: { in: ['PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED'] } },
        }) ?? Promise.resolve(0),
        this.prisma.attendanceRecord?.count?.({
          where: { workspaceId: ctx.workspaceId, discrepancyStatus: 'OPEN' },
        }) ?? Promise.resolve(0),
      ]);

    const activeAdapters = (adapters || []).filter((a: any) => a.isActive);
    const failedAdapters = activeAdapters.filter((a: any) => a.lastSyncStatus === 'FAILED');

    return {
      devices: {
        activeQrTerminalsCount: (qrTerminals || []).length,
        activeAdaptersCount: activeAdapters.length,
        failedAdaptersCount: failedAdapters.length,
        failedSyncLogs24h: failedSyncLogs24h || 0,
        offlineConflictsCount: offlinePendingCount || 0,
        status:
          (adapters || []).length === 0 && (qrTerminals || []).length === 0
            ? 'INTEGRATION_NOT_CONFIGURED'
            : failedAdapters.length > 0 || (failedSyncLogs24h || 0) > 0
              ? 'ATTENTION_REQUIRED'
              : 'HEALTHY',
        adapters: activeAdapters,
        qrTerminals: qrTerminals || [],
      },
      payrollReadiness: ctx.capabilities.canViewPayrollReadiness
        ? {
            currentPeriod: openPeriod || null,
            openDiscrepanciesCount: openDiscCount || 0,
            pendingVerificationsCount: pendingVerifCount || 0,
            isReadyToLock: (openDiscCount || 0) === 0 && (pendingVerifCount || 0) === 0,
          }
        : null,
    };
  }

  async getOverview(actorId: string, workspaceId: string, query?: AttendanceCommandCenterQueryDto) {
    const ctx = await this.resolveScopedContext(actorId, workspaceId);
    const range = this.resolveDateRange(query, ctx.timezone, 'TODAY');
    const scopeDigest = this.scopeDigest(ctx);

    return this.getOrComputeCached(workspaceId, 'overview', scopeDigest, { query, range }, query?.fresh, async () => {
      const [{ filteredEmployees, policyByEmp }, selfService, health] = await Promise.all([
        this.loadNormalizedEmployeesAndValidateFilters(ctx, query),
        this.buildSelfServiceBundle(ctx, range.todayKey),
        this.buildDeviceAndPayrollHealth(ctx),
      ]);

      const { rows, summary: daySummary } = await this.computeLiveSnapshotForDate(
        ctx,
        range.operationalDateKey,
        filteredEmployees,
        policyByEmp,
        query,
      );

      const summary = range.isMultiDay
        ? await this.applyRangeAggregationToSummary(ctx, daySummary, range.fromKey, range.toKey, filteredEmployees, query)
        : daySummary;

      const wsGovernance =
        typeof (this.entitlements as any)?.getWorkspaceAttendanceGovernance === 'function'
          ? await (this.entitlements as any).getWorkspaceAttendanceGovernance(workspaceId).catch(() => null)
          : null;

      return {
        capabilities: ctx.capabilities,
        governance: wsGovernance,
        appliedFilters: {
          ...range,
          branchId: query?.branchId ?? null,
          departmentId: query?.departmentId ?? null,
          teamId: query?.teamId ?? null,
          employeeId: query?.employeeId ?? null,
          managerId: query?.managerId ?? null,
          shiftId: query?.shiftId ?? null,
          policyId: query?.policyId ?? null,
          workMode: query?.workMode ?? null,
          status: query?.status ?? null,
          employmentType: query?.employmentType ?? null,
          search: query?.search ?? null,
        },
        summary,
        liveBoardSummary: {
          currentlyWorking: daySummary.currentlyWorking,
          employeesOnBreak: daySummary.employeesOnBreak,
          checkedOutEmployees: daySummary.checkedOutEmployees,
          notYetCheckedIn: daySummary.notYetCheckedIn,
          awaitingShiftStart: daySummary.awaitingShiftStart,
          absentEmployees: daySummary.absentEmployees,
          approvedLeave: daySummary.approvedLeave,
          remoteAndWfhEmployees: daySummary.remoteAndWfhEmployees,
          fieldEmployees: daySummary.fieldEmployees,
          onDutyEmployees: daySummary.onDutyEmployees,
          totalRows: rows.length,
        },
        selfService,
        deviceAndPayrollHealth: health,
        serverTimestamp: new Date().toISOString(),
      };
    });
  }

  async getLiveWorkforceBoard(actorId: string, workspaceId: string, query?: AttendanceCommandCenterQueryDto) {
    const ctx = await this.resolveScopedContext(actorId, workspaceId);
    const range = this.resolveDateRange(query, ctx.timezone, 'TODAY');
    const { filteredEmployees, policyByEmp } = await this.loadNormalizedEmployeesAndValidateFilters(ctx, query);
    const { rows, summary } = await this.computeLiveSnapshotForDate(
      ctx,
      range.operationalDateKey,
      filteredEmployees,
      policyByEmp,
      query,
    );

    const liveFilter = (query?.liveStatus || query?.status || '').toUpperCase();
    const isRemoteWfhRow = (r: LiveWorkforceRow) =>
      r.workMode === 'REMOTE' || r.workMode === 'HYBRID' || r.dailyStatus === 'REMOTE';
    const isPendingVerRow = (r: LiveWorkforceRow) =>
      r.liveState === 'PENDING_VERIFICATION' || r.verificationStatus === 'REVIEW_REQUIRED' || r.verificationStatus === 'FLAGGED';
    const hasExceptionRow = (r: LiveWorkforceRow) =>
      r.openExceptionCount > 0 || r.offlinePendingCount > 0 || r.lateMinutes > 0 || r.liveState === 'MISSING_PUNCH' || isPendingVerRow(r);

    const filtered = rows.filter((r) => {
      if (!liveFilter || liveFilter === 'ALL') return true;
      switch (liveFilter) {
        case 'WORKING':
        case 'CURRENTLY_WORKING':
          return r.liveState === 'WORKING';
        case 'ON_BREAK':
          return r.liveState === 'ON_BREAK';
        case 'CHECKED_OUT':
          return r.liveState === 'CHECKED_OUT';
        case 'NOT_CHECKED_IN':
        case 'NOT_YET_CHECKED_IN':
          return r.liveState === 'NOT_CHECKED_IN' || r.liveState === 'AWAITING_SHIFT';
        case 'AWAITING_SHIFT':
        case 'AWAITING_SHIFT_START':
          return r.liveState === 'AWAITING_SHIFT';
        case 'LATE':
          return r.lateMinutes > 0 || r.mutuallyExclusiveStatus === 'LATE_PRESENT';
        case 'EARLY_DEPARTURE':
          return r.earlyLeaveMinutes > 0;
        case 'ABSENT':
          return r.dailyStatus === 'ABSENT' || r.mutuallyExclusiveStatus === 'ABSENT';
        case 'HALF_DAY':
          return r.dailyStatus === 'HALF_DAY';
        case 'ON_LEAVE':
          return r.dailyStatus === 'ON_LEAVE' || r.mutuallyExclusiveStatus === 'APPROVED_LEAVE';
        case 'PRESENT':
          return ['PRESENT_ON_TIME', 'LATE_PRESENT', 'HALF_DAY'].includes(r.mutuallyExclusiveStatus);
        case 'REMOTE':
        case 'WFH':
          return isRemoteWfhRow(r);
        case 'FIELD':
          return r.workMode === 'FIELD';
        case 'ON_DUTY':
          return r.isOnDuty;
        case 'MISSING_PUNCH':
          return r.liveState === 'MISSING_PUNCH';
        case 'OFFLINE_PENDING':
          return r.offlinePendingCount > 0;
        case 'PENDING_VERIFICATION':
          return isPendingVerRow(r);
        case 'EXCEPTION':
        case 'EXCEPTIONS':
          return hasExceptionRow(r);
        case 'SCHEDULED':
          return r.scheduledToWork;
        default:
          return r.dailyStatus === liveFilter || r.liveState === liveFilter;
      }
    });

    const page = Math.max(1, Number(query?.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(query?.pageSize || query?.limit) || 25));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);

    return {
      dateKey: range.operationalDateKey,
      timezone: ctx.timezone,
      serverTimestamp: new Date().toISOString(),
      summary: {
        totalRows: rows.length,
        workingCount: rows.filter((r) => r.liveState === 'WORKING').length,
        onBreakCount: rows.filter((r) => r.liveState === 'ON_BREAK').length,
        checkedOutCount: rows.filter((r) => r.liveState === 'CHECKED_OUT').length,
        awaitingShiftCount: rows.filter((r) => r.liveState === 'AWAITING_SHIFT').length,
        notCheckedInCount: rows.filter((r) => r.liveState === 'NOT_CHECKED_IN' || r.liveState === 'AWAITING_SHIFT').length,
        lateCount: rows.filter((r) => r.lateMinutes > 0 || r.mutuallyExclusiveStatus === 'LATE_PRESENT').length,
        absentCount: rows.filter((r) => r.dailyStatus === 'ABSENT' || r.mutuallyExclusiveStatus === 'ABSENT').length,
        onLeaveCount: rows.filter((r) => r.dailyStatus === 'ON_LEAVE' || r.mutuallyExclusiveStatus === 'APPROVED_LEAVE').length,
        remoteCount: rows.filter((r) => isRemoteWfhRow(r)).length,
        fieldCount: rows.filter((r) => r.workMode === 'FIELD').length,
        exceptionCount: rows.filter((r) => hasExceptionRow(r)).length,
      },
      metricsSummary: summary,
      items,
      pagination: {
        page,
        pageSize,
        total,
        totalPages,
        hasMore: page < totalPages,
      },
    };
  }

  async getActivityFeed(actorId: string, workspaceId: string, query?: AttendanceCommandCenterQueryDto) {
    const ctx = await this.resolveScopedContext(actorId, workspaceId);
    const { filteredEmployees } = await this.loadNormalizedEmployeesAndValidateFilters(ctx, query);
    const limit = Math.min(100, Math.max(1, Number(query?.limit || query?.pageSize) || 30));

    if (filteredEmployees.length === 0) {
      return { items: [], nextCursor: null, serverTimestamp: new Date().toISOString() };
    }

    const empIds = filteredEmployees.map((e) => e.id);
    const range = this.resolveDateRange(query, ctx.timezone, 'TODAY');
    const startUtc = parseDateKeyUtc(range.fromKey);
    const endUtc = new Date(parseDateKeyUtc(range.toKey).getTime() + 48 * 3600_000);

    let cursorDate: Date | null = null;
    if (query?.cursor) {
      const parsed = new Date(query.cursor);
      if (!Number.isNaN(parsed.getTime())) cursorDate = parsed;
    }

    const events = await ((this.prisma as any).attendancePunchEvent?.findMany?.({
      where: {
        workspaceId,
        employeeId: { in: empIds },
        occurredAt: {
          gte: startUtc,
          lte: cursorDate && cursorDate < endUtc ? cursorDate : endUtc,
        },
        ...(query?.workMode ? { workMode: query.workMode } : {}),
        ...(query?.verificationMethod ? { method: query.verificationMethod } : {}),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            avatarUrl: true,
            userId: true,
            department: { select: { id: true, name: true } },
            branch: { select: { id: true, name: true } },
          },
        },
        qrTerminal: { select: { id: true, name: true, code: true } },
        deviceAdapter: { select: { id: true, name: true, providerType: true } },
      },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    }) ?? Promise.resolve([]));

    const hasMore = (events || []).length > limit;
    const sliced = (events || []).slice(0, limit);

    const items = sliced.map((p: any) => {
      const canSeeRaw = ctx.allowRawCoordinates || p.userId === actorId;
      const locObj = p.locationData && typeof p.locationData === 'object' ? p.locationData : null;
      return {
        id: p.id,
        eventType: p.eventType,
        method: p.method,
        workMode: p.workMode,
        occurredAt: p.occurredAt,
        receivedAt: p.receivedAt,
        dateKey: p.dateKey,
        isOffline: Boolean(p.isOffline),
        conflictStatus: p.conflictStatus,
        geofenceStatus: p.geofenceStatus,
        distanceMeters: p.distanceMeters,
        riskLevel: p.riskLevel,
        riskScore: p.riskScore,
        deviceTrustStatus: p.deviceTrustStatus,
        networkStatus: p.networkStatus,
        hasSelfie: Boolean(p.selfieAssetId && !p.selfiePurgedAt),
        locationLabel: locObj?.placeName || null,
        coordinatesMasked: !canSeeRaw && Boolean(locObj),
        employeeId: p.employeeId,
        employeeName: p.employee?.fullName || 'Employee',
        employeeCode: p.employee?.employeeCode || null,
        departmentName: p.employee?.department?.name || null,
        branchName: p.employee?.branch?.name || null,
        terminalName: p.qrTerminal?.name || p.deviceAdapter?.name || null,
        attendanceRecordId: p.attendanceRecordId,
      };
    });

    const nextCursor =
      hasMore && sliced.length > 0
        ? new Date(new Date(sliced[sliced.length - 1].occurredAt).getTime() - 1).toISOString()
        : null;

    return {
      items,
      nextCursor,
      hasMore,
      serverTimestamp: new Date().toISOString(),
    };
  }

  async getOrgBreakdown(actorId: string, workspaceId: string, query?: AttendanceCommandCenterQueryDto) {
    const ctx = await this.resolveScopedContext(actorId, workspaceId);
    const range = this.resolveDateRange(query, ctx.timezone, 'TODAY');
    const scopeDigest = this.scopeDigest(ctx);

    return this.getOrComputeCached(workspaceId, 'org-breakdown', scopeDigest, { query, range }, query?.fresh, async () => {
      const { filteredEmployees, policyByEmp } = await this.loadNormalizedEmployeesAndValidateFilters(ctx, query);
      const { rows, scheduleCtx } = await this.computeLiveSnapshotForDate(
        ctx,
        range.operationalDateKey,
        filteredEmployees,
        policyByEmp,
        query,
      );

      const groupBy = (query?.groupBy || 'DEPARTMENT') as 'DEPARTMENT' | 'BRANCH' | 'TEAM';
      const [depts, branches, teams, staffingReqs] = await Promise.all([
        groupBy === 'DEPARTMENT'
          ? (this.prisma.department?.findMany?.({
              where: { workspaceId, deletedAt: null },
              select: { id: true, name: true },
            }) ?? Promise.resolve([]))
          : Promise.resolve([]),
        groupBy === 'BRANCH'
          ? ((this.prisma as any).hrmsBranch?.findMany?.({
              where: { workspaceId, deletedAt: null },
              select: { id: true, name: true },
            }) ?? Promise.resolve([]))
          : Promise.resolve([]),
        groupBy === 'TEAM'
          ? Promise.all([
              (this.prisma as any).hrmsTeam?.findMany?.({
                where: { workspaceId, deletedAt: null },
                select: { id: true, name: true },
              }) ?? Promise.resolve([]),
              this.prisma.team?.findMany?.({
                where: { workspaceId, status: 'ACTIVE' },
                select: { id: true, name: true },
              }) ?? Promise.resolve([]),
            ]).then(([hTeams, wTeams]) => [...(hTeams || []), ...(wTeams || [])])
          : Promise.resolve([]),
        (this.prisma as any).hrmsStaffingRequirement?.findMany?.({
          where: { workspaceId, isActive: true },
        }) ?? Promise.resolve([]),
      ]);

      const rawUnits = groupBy === 'DEPARTMENT' ? depts : groupBy === 'BRANCH' ? branches : teams;
      const visibleUnitIds = new Set(
        rows
          .map((r) => (groupBy === 'DEPARTMENT' ? r.departmentId : groupBy === 'BRANCH' ? r.branchId : r.teamId))
          .filter(Boolean) as string[],
      );
      const scopedUnits =
        ctx.viewScope === PermissionScope.ALL || ctx.viewScope === PermissionScope.SELECTED_PROJECTS
          ? rawUnits
          : (rawUnits || []).filter((u: any) => visibleUnitIds.has(u.id));

      const items = buildOrgUnitBreakdown({
        groupBy,
        liveRows: rows,
        units: scopedUnits || [],
        staffingRequirements: staffingReqs || [],
        rosterEntries: scheduleCtx.rosterEntries || [],
        dateKey: range.operationalDateKey,
      });

      return {
        groupBy,
        dateKey: range.operationalDateKey,
        items,
        serverTimestamp: new Date().toISOString(),
      };
    });
  }

  async getAnalytics(actorId: string, workspaceId: string, query?: AttendanceCommandCenterQueryDto) {
    const ctx = await this.resolveScopedContext(actorId, workspaceId);
    const range = this.resolveDateRange(query, ctx.timezone, 'LAST_7_DAYS');
    const scopeDigest = this.scopeDigest(ctx);

    return this.getOrComputeCached(workspaceId, 'analytics', scopeDigest, { query, range }, query?.fresh, async () => {
      const { scopedEmployees, filteredEmployees, policyByEmp } =
        await this.loadNormalizedEmployeesAndValidateFilters(ctx, query);
      const empIds = filteredEmployees.map((e) => e.id);

      const startUtc = parseDateKeyUtc(range.fromKey);
      const endUtc = parseDateKeyUtc(range.toKey);
      const punchEndUtc = new Date(endUtc.getTime() + 36 * 3600_000);

      const [{ rows: liveRows }, records, sessions, punchEvents, reviews, depts, branches, staffingReqs, scheduleCtx] =
        await Promise.all([
          this.computeLiveSnapshotForDate(ctx, range.operationalDateKey, filteredEmployees, policyByEmp, query),
          empIds.length
            ? (this.prisma.attendanceRecord?.findMany?.({
                where: {
                  workspaceId,
                  employeeId: { in: empIds },
                  date: { gte: startUtc, lte: endUtc },
                  ...(query?.workMode ? { workMode: query.workMode } : {}),
                  ...(query?.status ? { status: query.status } : {}),
                  ...(query?.verificationMethod ? { checkInMethod: query.verificationMethod } : {}),
                  ...(query?.verificationStatus ? { verificationStatus: query.verificationStatus } : {}),
                },
                orderBy: { date: 'asc' },
              }) ?? Promise.resolve([]))
            : Promise.resolve([]),
          empIds.length
            ? ((this.prisma as any).attendanceSession?.findMany?.({
                where: {
                  workspaceId,
                  employeeId: { in: empIds },
                  startedAt: { gte: startUtc, lte: punchEndUtc },
                },
              }) ?? Promise.resolve([]))
            : Promise.resolve([]),
          empIds.length
            ? ((this.prisma as any).attendancePunchEvent?.findMany?.({
                where: {
                  workspaceId,
                  employeeId: { in: empIds },
                  occurredAt: { gte: startUtc, lte: punchEndUtc },
                },
              }) ?? Promise.resolve([]))
            : Promise.resolve([]),
          empIds.length
            ? ((this.prisma as any).attendanceVerificationReview?.findMany?.({
                where: {
                  workspaceId,
                  employeeId: { in: empIds },
                  dateKey: { gte: range.fromKey, lte: range.toKey },
                },
              }) ?? Promise.resolve([]))
            : Promise.resolve([]),
          this.prisma.department?.findMany?.({
            where: { workspaceId, deletedAt: null },
            select: { id: true, name: true },
          }) ?? Promise.resolve([]),
          (this.prisma as any).hrmsBranch?.findMany?.({
            where: { workspaceId, deletedAt: null },
            select: { id: true, name: true },
          }) ?? Promise.resolve([]),
          (this.prisma as any).hrmsStaffingRequirement?.findMany?.({
            where: { workspaceId, isActive: true },
          }) ?? Promise.resolve([]),
          this.loadScheduleContext(workspaceId, range.operationalDateKey, range.operationalDateKey),
        ]);

      const deptBreakdown = buildOrgUnitBreakdown({
        groupBy: 'DEPARTMENT',
        liveRows,
        units: depts || [],
        staffingRequirements: staffingReqs || [],
        rosterEntries: scheduleCtx.rosterEntries || [],
        dateKey: range.operationalDateKey,
      });

      const branchBreakdown = buildOrgUnitBreakdown({
        groupBy: 'BRANCH',
        liveRows,
        units: branches || [],
        staffingRequirements: staffingReqs || [],
        rosterEntries: scheduleCtx.rosterEntries || [],
        dateKey: range.operationalDateKey,
      });

      const analytics = buildCommandCenterAnalytics({
        fromKey: range.fromKey,
        toKey: range.toKey,
        timezone: ctx.timezone,
        records: records || [],
        sessions: sessions || [],
        punchEvents: punchEvents || [],
        verificationReviews: reviews || [],
        liveRows,
        employees: filteredEmployees.length ? filteredEmployees : scopedEmployees,
        departmentBreakdown: deptBreakdown,
        branchBreakdown,
      });

      return {
        ...analytics,
        capabilities: ctx.capabilities,
        serverTimestamp: new Date().toISOString(),
      };
    });
  }

  async getExceptionInbox(actorId: string, workspaceId: string, query?: AttendanceCommandCenterQueryDto) {
    const ctx = await this.resolveScopedContext(actorId, workspaceId);
    const range = this.resolveDateRange(query, ctx.timezone, 'LAST_30_DAYS');
    const { filteredEmployees, employeeMap } = await this.loadNormalizedEmployeesAndValidateFilters(ctx, query);
    const empIds = filteredEmployees.map((e) => e.id);

    if (empIds.length === 0) {
      return {
        items: [],
        countsByCategory: {},
        countsBySeverity: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 },
        total: 0,
        serverTimestamp: new Date().toISOString(),
      };
    }

    const startUtc = parseDateKeyUtc(range.fromKey);
    const endUtc = parseDateKeyUtc(range.toKey);

    const [records, reviews, offlineConflicts, workforceRequests] = await Promise.all([
      this.prisma.attendanceRecord?.findMany?.({
        where: {
          workspaceId,
          employeeId: { in: empIds },
          date: { gte: startUtc, lte: endUtc },
          OR: [
            { discrepancyStatus: 'OPEN' },
            { status: 'ABSENT' },
            { lateMinutes: { gt: 0 } },
            { earlyLeaveMinutes: { gt: 0 } },
            { overtimeMinutes: { gt: 0 } },
            { breakMinutes: { gt: 0 } },
            { checkInAt: { not: null }, checkOutAt: null },
          ],
        },
        include: { sessions: { select: { id: true, sessionType: true, endedAt: true } } },
        take: 1000,
      }) ?? Promise.resolve([]),
      (this.prisma as any).attendanceVerificationReview?.findMany?.({
        where: {
          workspaceId,
          employeeId: { in: empIds },
          status: { in: ['PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED'] },
        },
        take: 400,
      }) ?? Promise.resolve([]),
      (this.prisma as any).attendancePunchEvent?.findMany?.({
        where: {
          workspaceId,
          employeeId: { in: empIds },
          isOffline: true,
          conflictStatus: 'CONFLICT',
        },
        take: 250,
      }) ?? Promise.resolve([]),
      this.prisma.hrmsWorkforceRequest?.findMany?.({
        where: {
          workspaceId,
          employeeId: { in: empIds },
          status: 'PENDING',
          requestType: { in: ['ATTENDANCE_REGULARIZATION', 'OVERTIME', 'WORK_FROM_HOME', 'SHIFT_CHANGE'] },
        },
        take: 400,
      }) ?? Promise.resolve([]),
    ]);

    const allItems = buildUnifiedExceptionInbox({
      records: records || [],
      verificationReviews: reviews || [],
      offlineConflicts: offlineConflicts || [],
      workforceRequests: workforceRequests || [],
      employeeMap,
      timezone: ctx.timezone,
      capabilities: ctx.capabilities,
    });

    const catFilter = query?.category?.toUpperCase();
    const sevFilter = query?.severity?.toUpperCase();
    const searchLower = query?.search?.trim().toLowerCase() || '';

    const filtered: UnifiedExceptionItem[] = allItems.filter((item) => {
      if (catFilter && catFilter !== 'ALL' && item.category !== catFilter) return false;
      if (sevFilter && sevFilter !== 'ALL' && item.severity !== sevFilter) return false;
      if (searchLower) {
        const hay = `${item.employeeName} ${item.employeeCode || ''} ${item.reason} ${item.category}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    const countsByCategory: Record<string, number> = {};
    const countsBySeverity = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
    for (const item of allItems) {
      countsByCategory[item.category] = (countsByCategory[item.category] || 0) + 1;
      countsBySeverity[item.severity] = (countsBySeverity[item.severity] || 0) + 1;
    }

    const page = Math.max(1, Number(query?.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(query?.pageSize || query?.limit) || 50));
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);

    return {
      items,
      countsByCategory,
      countsBySeverity,
      total: filtered.length,
      totalUnfiltered: allItems.length,
      pagination: {
        page,
        pageSize,
        total: filtered.length,
        totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)),
      },
      serverTimestamp: new Date().toISOString(),
    };
  }

  private buildRecordsWhere(
    ctx: ScopedWorkspaceContext,
    filteredEmployees: NormalizedEmployeeContext[],
    fromKey: string,
    toKey: string,
    query?: AttendanceCommandCenterQueryDto,
  ) {
    const empIds = filteredEmployees.map((e) => e.id);
    const startUtc = parseDateKeyUtc(fromKey);
    const endUtc = parseDateKeyUtc(toKey);

    return {
      workspaceId: ctx.workspaceId,
      employeeId: { in: empIds },
      date: { gte: startUtc, lte: endUtc },
      ...(query?.workMode ? { workMode: query.workMode } : {}),
      ...(query?.status ? { status: query.status } : {}),
      ...(query?.verificationStatus ? { verificationStatus: query.verificationStatus } : {}),
      ...(query?.verificationMethod ? { checkInMethod: query.verificationMethod } : {}),
      ...(query?.captureSource ? { rawSource: query.captureSource } : {}),
    };
  }

  private buildRecordsOrderBy(query?: AttendanceCommandCenterQueryDto): any[] {
    const dir = query?.sortOrder === 'asc' ? 'asc' : 'desc';
    switch (query?.sortBy) {
      case 'employeeName':
        return [{ employee: { fullName: dir } }, { date: 'desc' }];
      case 'status':
        return [{ status: dir }, { date: 'desc' }];
      case 'checkInAt':
        return [{ checkInAt: dir }, { date: 'desc' }];
      case 'checkOutAt':
        return [{ checkOutAt: dir }, { date: 'desc' }];
      case 'workMinutes':
        return [{ workMinutes: dir }, { date: 'desc' }];
      case 'lateMinutes':
        return [{ lateMinutes: dir }, { date: 'desc' }];
      case 'overtimeMinutes':
        return [{ overtimeMinutes: dir }, { date: 'desc' }];
      case 'verificationStatus':
        return [{ verificationStatus: dir }, { date: 'desc' }];
      case 'riskScore':
        return [{ riskScore: dir }, { date: 'desc' }];
      case 'date':
      default:
        return [{ date: dir }, { checkInAt: dir }];
    }
  }

  private redactRecordForActor(record: any, ctx: ScopedWorkspaceContext, stamps: any[]) {
    const isOwnOrRawAllowed = ctx.allowRawCoordinates || record.userId === ctx.actorId;
    const sanitizedStamps = (stamps || []).map((s: any) =>
      isOwnOrRawAllowed
        ? s
        : {
            ...s,
            latitude: null,
            longitude: null,
            accuracyMeters: null,
            coordinatesMasked: s.latitude != null || s.longitude != null,
          },
    );
    const base = isOwnOrRawAllowed
      ? { ...record, hasSelfie: Boolean(record.selfieAssetId) }
      : {
          ...record,
          selfieAssetId: null,
          hasSelfie: Boolean(record.selfieAssetId),
          rawEvidence: null,
        };
    return {
      ...base,
      locationStamps: sanitizedStamps,
    };
  }

  async listRecordsPaginated(actorId: string, workspaceId: string, query?: AttendanceCommandCenterQueryDto) {
    const ctx = await this.resolveScopedContext(actorId, workspaceId);
    const range = this.resolveDateRange(query, ctx.timezone, 'LAST_7_DAYS');
    const { filteredEmployees, policyByEmp } = await this.loadNormalizedEmployeesAndValidateFilters(ctx, query);

    const page = Math.max(1, Number(query?.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(query?.pageSize || query?.limit) || 25));

    if (filteredEmployees.length === 0) {
      return {
        items: [],
        range,
        pagination: { page, pageSize, total: 0, totalPages: 1, hasMore: false },
        serverTimestamp: new Date().toISOString(),
      };
    }

    const where = this.buildRecordsWhere(ctx, filteredEmployees, range.fromKey, range.toKey, query);
    const orderBy = this.buildRecordsOrderBy(query);

    const [total, records] = await Promise.all([
      this.prisma.attendanceRecord.count({ where }),
      this.prisma.attendanceRecord.findMany({
        where,
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              designation: true,
              avatarUrl: true,
              workMode: true,
              department: { select: { id: true, name: true } },
              branch: { select: { id: true, name: true } },
              team: { select: { id: true, name: true } },
            },
          },
          sessions: { orderBy: { startedAt: 'asc' } },
        },
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const recordIds = records.map((r: any) => r.id);
    const stamps =
      recordIds.length > 0 && this.prisma.locationAttendanceStamp?.findMany
        ? await this.prisma.locationAttendanceStamp
            .findMany({
              where: { workspaceId, attendanceRecordId: { in: recordIds } },
              orderBy: { recordedAt: 'asc' },
            })
            .catch(() => [])
        : [];

    const stampMap = new Map<string, any[]>();
    for (const s of stamps || []) {
      const list = stampMap.get(s.attendanceRecordId) || [];
      list.push(s);
      stampMap.set(s.attendanceRecordId, list);
    }

    const items = records.map((r: any) => {
      const redacted = this.redactRecordForActor(r, ctx, stampMap.get(r.id) || []);
      const pol = policyByEmp.get(r.employeeId);
      const breakSessionCount = (r.sessions || []).filter((s: any) => s.sessionType === 'BREAK').length;
      return {
        ...redacted,
        dateKey: r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10),
        policyId: r.policyId || pol?.policyId || null,
        policyName: pol?.policyName || null,
        breakSessionCount,
      };
    });

    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    return {
      items,
      range,
      pagination: {
        page,
        pageSize,
        total,
        totalPages,
        hasMore: page < totalPages,
      },
      serverTimestamp: new Date().toISOString(),
    };
  }

  async exportRecords(
    actorId: string,
    workspaceId: string,
    query: AttendanceCommandCenterQueryDto | undefined,
    format: 'json' | 'csv' = 'json',
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_EXPORT, { workspaceId });
    const ctx = await this.resolveScopedContext(actorId, workspaceId);
    const range = this.resolveDateRange(query, ctx.timezone, 'THIS_MONTH');
    const { filteredEmployees, policyByEmp } = await this.loadNormalizedEmployeesAndValidateFilters(ctx, query);

    if (filteredEmployees.length === 0) {
      return format === 'csv'
        ? { filename: `attendance-${range.fromKey}-to-${range.toKey}.csv`, csv: 'Employee Code,Employee Name,Department,Branch,Date,Status,Work Mode,Check In,Check Out,Work Minutes,Late Minutes,Overtime Minutes,Policy,Verification Status\n', count: 0 }
        : { items: [], count: 0, range };
    }

    const where = this.buildRecordsWhere(ctx, filteredEmployees, range.fromKey, range.toKey, query);
    const orderBy = this.buildRecordsOrderBy(query);
    const records = await this.prisma.attendanceRecord.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            department: { select: { name: true } },
            branch: { select: { name: true } },
          },
        },
      },
      orderBy,
      take: 5000,
    });

    if (format === 'json') {
      return {
        items: records.map((r: any) => ({
          ...this.redactRecordForActor(r, ctx, []),
          policyName: policyByEmp.get(r.employeeId)?.policyName || null,
        })),
        count: records.length,
        range,
      };
    }

    const escapeCsv = (val: unknown) => {
      const s = val === null || val === undefined ? '' : String(val);
      // Guard against spreadsheet formula injection
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };

    const header = [
      'Employee Code',
      'Employee Name',
      'Department',
      'Branch',
      'Date',
      'Status',
      'Work Mode',
      'Check In',
      'Check Out',
      'Work Minutes',
      'Late Minutes',
      'Overtime Minutes',
      'Policy',
      'Verification Status',
    ].join(',');

    const lines = records.map((r: any) =>
      [
        escapeCsv(r.employee?.employeeCode),
        escapeCsv(r.employee?.fullName),
        escapeCsv(r.employee?.department?.name),
        escapeCsv(r.employee?.branch?.name),
        escapeCsv(r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10)),
        escapeCsv(r.status),
        escapeCsv(r.workMode),
        escapeCsv(r.checkInAt ? new Date(r.checkInAt).toISOString() : ''),
        escapeCsv(r.checkOutAt ? new Date(r.checkOutAt).toISOString() : ''),
        r.workMinutes || 0,
        r.lateMinutes || 0,
        r.approvedOvertimeMinutes || 0,
        escapeCsv(policyByEmp.get(r.employeeId)?.policyName || ''),
        escapeCsv(r.verificationStatus),
      ].join(','),
    );

    return {
      filename: `attendance-${range.fromKey}-to-${range.toKey}.csv`,
      csv: [header, ...lines].join('\n'),
      count: records.length,
    };
  }

  async getEmployeeDetail(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    query?: AttendanceCommandCenterQueryDto,
  ) {
    const ctx = await this.resolveScopedContext(actorId, workspaceId);
    const employee: any = await this.prisma.employee
      ?.findFirst?.({
        where: { id: employeeId, workspaceId, deletedAt: null },
        include: {
          department: { select: { id: true, name: true } },
          branch: { select: { id: true, name: true, timezone: true } },
          team: { select: { id: true, name: true } },
          primaryManagerEmployee: { select: { id: true, fullName: true, employeeCode: true } },
        },
      })
      .catch(() => null);

    if (!employee) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found in workspace.' });
    }

    if (ctx.visibleEmployeeIds !== null && !ctx.visibleEmployeeIds.includes(employee.id)) {
      throw new ForbiddenException({
        code: 'ATTENDANCE_SCOPE_FORBIDDEN',
        message: 'You are not authorized to inspect this employee attendance detail.',
      });
    }
    if (
      ctx.visibleUserIds !== null &&
      (!employee.userId || !ctx.visibleUserIds.includes(employee.userId)) &&
      (!ctx.visibleEmployeeIds || !ctx.visibleEmployeeIds.includes(employee.id))
    ) {
      throw new ForbiddenException({
        code: 'ATTENDANCE_SCOPE_FORBIDDEN',
        message: 'You are not authorized to inspect this employee attendance detail.',
      });
    }

    const empTz = resolveTimeZone(employee.branch?.timezone || ctx.timezone);
    const range = this.resolveDateRange(query, empTz, 'TODAY');
    const dateKey = range.operationalDateKey;
    const dayDate = parseDateKeyUtc(dateKey);
    const historyFromDate = parseDateKeyUtc(addDaysToDateKey(dateKey, -13));
    const canSeeRaw = ctx.allowRawCoordinates || employee.userId === actorId;

    const [record, punchEvents, reviews, requests, recentRecords, scheduleCtx, effPolicy, trustedDevices] =
      await Promise.all([
        this.prisma.attendanceRecord?.findFirst?.({
          where: { workspaceId, employeeId: employee.id, date: dayDate },
          include: { sessions: { orderBy: { startedAt: 'asc' } } },
        }) ?? Promise.resolve(null),
        (this.prisma as any).attendancePunchEvent?.findMany?.({
          where: { workspaceId, employeeId: employee.id, dateKey },
          include: {
            qrTerminal: { select: { id: true, name: true, code: true } },
            deviceAdapter: { select: { id: true, name: true, providerType: true } },
          },
          orderBy: { occurredAt: 'asc' },
        }) ?? Promise.resolve([]),
        (this.prisma as any).attendanceVerificationReview?.findMany?.({
          where: { workspaceId, employeeId: employee.id, dateKey },
          orderBy: { createdAt: 'desc' },
        }) ?? Promise.resolve([]),
        this.prisma.hrmsWorkforceRequest?.findMany?.({
          where: { workspaceId, employeeId: employee.id },
          orderBy: { createdAt: 'desc' },
          take: 15,
        }) ?? Promise.resolve([]),
        this.prisma.attendanceRecord?.findMany?.({
          where: { workspaceId, employeeId: employee.id, date: { gte: historyFromDate, lte: dayDate } },
          orderBy: { date: 'desc' },
          take: 14,
        }) ?? Promise.resolve([]),
        this.loadScheduleContext(workspaceId, dateKey, dateKey),
        this.policies?.inspectEffectivePolicy(actorId, workspaceId, employee.id, dateKey).catch(() => null) ??
          Promise.resolve(null),
        (this.prisma as any).attendanceTrustedDevice?.findMany?.({
          where: { workspaceId, employeeId: employee.id },
          select: {
            id: true,
            deviceLabel: true,
            platform: true,
            status: true,
            attestationStatus: true,
            lastSeenAt: true,
          },
          orderBy: { lastSeenAt: 'desc' },
          take: 5,
        }) ?? Promise.resolve([]),
      ]);

    const stamps =
      record?.id && this.prisma.locationAttendanceStamp?.findMany
        ? await this.prisma.locationAttendanceStamp
            .findMany({
              where: { workspaceId, attendanceRecordId: record.id },
              orderBy: { recordedAt: 'asc' },
            })
            .catch(() => [])
        : [];

    const sanitizedRecord = record ? this.redactRecordForActor(record, ctx, stamps) : null;
    const sanitizedPunches = (punchEvents || []).map((p: any) =>
      canSeeRaw
        ? { ...p, hasSelfie: Boolean(p.selfieAssetId && !p.selfiePurgedAt) }
        : {
            ...p,
            selfieAssetId: null,
            hasSelfie: Boolean(p.selfieAssetId && !p.selfiePurgedAt),
            ipHash: null,
            locationData: p.locationData ? { redacted: true, coordinatesMasked: true, placeName: p.locationData?.placeName || null } : null,
          },
    );

    const normEmp: NormalizedEmployeeContext = {
      id: employee.id,
      userId: employee.userId ?? null,
      employeeCode: employee.employeeCode ?? null,
      fullName: employee.fullName,
      employmentType: employee.employmentType || 'FULL_TIME',
      workMode: employee.workMode ?? null,
      status: employee.status || 'ACTIVE',
      departmentId: employee.departmentId ?? null,
      departmentName: employee.department?.name ?? null,
      branchId: employee.branchId ?? null,
      branchName: employee.branch?.name ?? null,
      teamId: employee.teamId ?? null,
      teamName: employee.team?.name ?? null,
    };

    const schedule = resolveScheduleForEmployeeOnDate({
      employee: normEmp,
      dateKey,
      timezone: empTz,
      rosterEntry: scheduleCtx.rosterByEmpDate.get(`${normEmp.id}:${dateKey}`),
      assignments: scheduleCtx.assignments,
      shiftById: scheduleCtx.shiftById,
      defaultShift: scheduleCtx.defaultShift,
      holidays: scheduleCtx.holidays,
      wsSettings: ctx.wsSettings,
    });

    const openDiscrepancy =
      sanitizedRecord && sanitizedRecord.discrepancyStatus === 'OPEN'
        ? { code: sanitizedRecord.discrepancyCode, note: sanitizedRecord.discrepancyNote }
        : null;

    return {
      dateKey,
      timezone: empTz,
      canViewRawCoordinates: canSeeRaw,
      capabilities: ctx.capabilities,
      employee: {
        ...normEmp,
        designation: employee.designation ?? null,
        avatarUrl: employee.avatarUrl ?? null,
        primaryManager: employee.primaryManagerEmployee ?? null,
      },
      schedule,
      effectivePolicy: effPolicy
        ? {
            policyId: (effPolicy as any).policy?.id ?? null,
            policyName: (effPolicy as any).policy?.name ?? 'Default Policy',
            effectiveRules: (effPolicy as any).effectiveRules ?? null,
          }
        : null,
      record: sanitizedRecord,
      punchEvents: sanitizedPunches,
      verificationReviews: reviews || [],
      workforceRequests: requests || [],
      trustedDevices: trustedDevices || [],
      openDiscrepancy,
      recentHistory: (recentRecords || []).map((r: any) => ({
        id: r.id,
        dateKey: r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10),
        status: r.status,
        workMode: r.workMode,
        checkInAt: r.checkInAt,
        checkOutAt: r.checkOutAt,
        workMinutes: r.workMinutes,
        lateMinutes: r.lateMinutes,
        approvedOvertimeMinutes: r.approvedOvertimeMinutes,
        verificationStatus: r.verificationStatus,
      })),
      serverTimestamp: new Date().toISOString(),
    };
  }

  async getFilterOptions(actorId: string, workspaceId: string) {
    const ctx = await this.resolveScopedContext(actorId, workspaceId);
    const { scopedEmployees } = await this.loadNormalizedEmployeesAndValidateFilters(ctx, undefined);

    const visibleDeptIds = new Set(scopedEmployees.map((e) => e.departmentId).filter(Boolean) as string[]);
    const visibleBranchIds = new Set(scopedEmployees.map((e) => e.branchId).filter(Boolean) as string[]);
    const visibleTeamIds = new Set(scopedEmployees.map((e) => e.teamId).filter(Boolean) as string[]);
    const visibleManagerIds = new Set(
      scopedEmployees.flatMap((e) => [e.primaryManagerEmployeeId, e.reportingManagerId].filter(Boolean)) as string[],
    );

    const isUnrestricted = ctx.viewScope === PermissionScope.ALL || ctx.viewScope === PermissionScope.SELECTED_PROJECTS;

    const [departments, branches, locations, hrmsTeams, wsTeams, shifts, policies] = await Promise.all([
      this.prisma.department?.findMany?.({
        where: {
          workspaceId,
          deletedAt: null,
          ...(!isUnrestricted ? { id: { in: Array.from(visibleDeptIds) } } : {}),
        },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }) ?? Promise.resolve([]),
      (this.prisma as any).hrmsBranch?.findMany?.({
        where: {
          workspaceId,
          deletedAt: null,
          ...(!isUnrestricted ? { id: { in: Array.from(visibleBranchIds) } } : {}),
        },
        select: { id: true, name: true, timezone: true },
        orderBy: { name: 'asc' },
      }) ?? Promise.resolve([]),
      this.prisma.workspaceLocation?.findMany?.({
        where: { workspaceId, archivedAt: null },
        select: { id: true, name: true, kind: true },
        orderBy: { name: 'asc' },
      }) ?? Promise.resolve([]),
      (this.prisma as any).hrmsTeam?.findMany?.({
        where: {
          workspaceId,
          deletedAt: null,
          ...(!isUnrestricted ? { id: { in: Array.from(visibleTeamIds) } } : {}),
        },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }) ?? Promise.resolve([]),
      this.prisma.team?.findMany?.({
        where: {
          workspaceId,
          status: 'ACTIVE',
          ...(!isUnrestricted ? { id: { in: Array.from(visibleTeamIds) } } : {}),
        },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }) ?? Promise.resolve([]),
      (this.prisma as any).hrmsShiftDefinition?.findMany?.({
        where: { workspaceId, status: { in: ['ACTIVE', 'SCHEDULED'] } },
        select: { id: true, name: true, code: true, shiftType: true },
        orderBy: { name: 'asc' },
      }) ?? Promise.resolve([]),
      (this.prisma as any).attendancePolicy?.findMany?.({
        where: { workspaceId, status: { in: ['ACTIVE', 'SCHEDULED'] } },
        select: { id: true, name: true, code: true, isDefault: true },
        orderBy: { name: 'asc' },
      }) ?? Promise.resolve([]),
    ]);

    const managersMap = new Map<string, { id: string; name: string }>();
    for (const e of scopedEmployees) {
      if (e.primaryManagerEmployeeId && e.managerName) {
        managersMap.set(e.primaryManagerEmployeeId, { id: e.primaryManagerEmployeeId, name: e.managerName });
      } else if (visibleManagerIds.has(e.id)) {
        managersMap.set(e.id, { id: e.id, name: e.fullName });
      }
    }

    const teamsMap = new Map<string, { id: string; name: string }>();
    for (const t of [...(hrmsTeams || []), ...(wsTeams || [])]) {
      teamsMap.set(t.id, { id: t.id, name: t.name });
    }

    const employmentTypes = Array.from(
      new Set(scopedEmployees.map((e) => e.employmentType).filter(Boolean)),
    ).sort();

    return {
      capabilities: ctx.capabilities,
      timezone: ctx.timezone,
      branches: branches || [],
      locations: locations || [],
      departments: departments || [],
      teams: Array.from(teamsMap.values()),
      shifts: shifts || [],
      policies: policies || [],
      managers: Array.from(managersMap.values()),
      employees: scopedEmployees.slice(0, 500).map((e) => ({
        id: e.id,
        employeeCode: e.employeeCode,
        fullName: e.fullName,
        departmentId: e.departmentId,
        branchId: e.branchId,
      })),
      employmentTypes: employmentTypes.length ? employmentTypes : ['FULL_TIME', 'PART_TIME', 'CONTRACT'],
      workModes: ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD', 'ON_DUTY'],
      verificationMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'BIOMETRIC_WEBHOOK', 'OFFLINE_SYNC', 'MANUAL'],
      verificationStatuses: ['VERIFIED', 'REVIEW_REQUIRED', 'FLAGGED', 'FAILED', 'PENDING', 'BYPASSED', 'NONE'],
      captureSources: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'BIOMETRIC_WEBHOOK', 'OFFLINE_SYNC', 'MANUAL', 'REGULARIZATION'],
      datePresets: [
        'TODAY',
        'YESTERDAY',
        'LAST_7_DAYS',
        'THIS_WEEK',
        'LAST_WEEK',
        'THIS_MONTH',
        'LAST_MONTH',
        'THIS_QUARTER',
        'THIS_YEAR',
        'CUSTOM',
      ],
    };
  }
}
