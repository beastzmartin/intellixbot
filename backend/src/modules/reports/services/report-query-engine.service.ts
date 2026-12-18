import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { matchesFilter } from '../../custom-fields/custom-field-types';
import { fieldViewer, mayView } from '../../custom-fields/custom-field-visibility';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { TaskConfigurationService } from '../../task-settings/services/task-configuration.service';
import {
  PLATFORM_DEFAULT_TASK_POLICY,
  classifyWorkloadTier,
  zonedLocalDateTimeToUtc,
} from '../../task-settings/task-settings.constants';
import { getZonedParts } from '../../../common/utils/timezone-date.util';
import { ReportFilterQueryDto } from '../dto/report.dto';
import { ReportColumnHeader } from './report-export.helper';
import { ReportScopeService } from '../center/report-scope.service';
import {
  resolveLedWorkspaceTeamMemberIds,
  resolveManagedAndMemberDepartmentIds,
  resolvePrimaryReportSubtreeUserIds,
} from '../../hr/hierarchy-graph.helper';
import { limits as reportLimits } from '../center/report-limits';
import { resolvePeriod } from '../center/report-period';
import { sumTime } from '../center/report-time';
import type { PeriodPreset } from '../center/report-config';

export interface ResolvedDateWindow {
  preset: string;
  startDate: Date | null;
  endDate: Date | null;
  previousStartDate: Date | null;
  previousEndDate: Date | null;
  label: string;
  timezone: string;
}

export interface ReportUserScope {
  scope: PermissionScope;
  workspaceTimezone: string;
  workspaceName: string;
  userDepartmentIds: string[];
  teamUserIds: string[];
  userProjectIds: string[];
  isUnscopedAll: boolean;
  /** Projects within reach and other people's private tasks. Absent only without a database. */
  boundary?: { projectIds: Set<string>; hiddenTaskIds: Set<string> };
  /** Custom fields this person may not see: never offered, and never a way to filter. */
  hiddenFieldIds?: Set<string>;
}

@Injectable()
export class ReportQueryEngineService {
  private readonly logger = new Logger(ReportQueryEngineService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly configService?: TaskConfigurationService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly reportScope?: ReportScopeService,
  ) { }

  private within<T extends { id?: string; projectId?: string | null }>(scopeInfo: ReportUserScope, tasks: T[]): T[] {
    const b = scopeInfo.boundary;
    return b
      ? tasks.filter((t) => (!t.projectId || b.projectIds.has(t.projectId)) && !(t.id && b.hiddenTaskIds.has(t.id)))
      : tasks;
  }

  /**
   * Resolves tenant membership, excludes external client accounts from internal workspace reporting,
   * and captures the actor's effective RBAC visibility scope.
   */
  async resolveUserReportScope(
    workspaceId: string,
    userId: string,
    requiredPermission: PermissionKey = PermissionKey.REPORT_READ,
  ): Promise<ReportUserScope> {
    // Check primary permission or legacy alias
    const hasPrimary = await this.authz
      .can(userId, requiredPermission, { workspaceId })
      .catch(() => false);
    const hasFallback =
      requiredPermission === PermissionKey.REPORT_READ
        ? await this.authz.can(userId, PermissionKey.REPORTS_VIEW, { workspaceId }).catch(() => false)
        : requiredPermission === PermissionKey.REPORT_MANAGE
          ? await this.authz
            .can(userId, PermissionKey.REPORTS_CREATE, { workspaceId })
            .catch(() => false)
          : false;

    if (!hasPrimary && !hasFallback) {
      throw new ForbiddenException({
        code: 'REPORT_ACCESS_DENIED',
        message: 'You do not have permission to access workspace reports.',
      });
    }

    let workspace: any = null;
    try {
      workspace = await this.db.workspace?.findUnique?.({
        where: { id: workspaceId },
        select: { id: true, name: true, timezone: true, ownerId: true },
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        workspace = this.devStore.workspaces.get(workspaceId) || {
          id: workspaceId,
          name: 'Workspace',
          timezone: 'UTC',
        };
      } else {
        throw err;
      }
    }

    const user = await this.db.user
      ?.findUnique?.({
        where: { id: userId },
        select: { id: true, accountType: true },
      })
      .catch(() => null);

    if (user?.accountType === 'EXTERNAL_CLIENT') {
      throw new ForbiddenException({
        code: 'EXTERNAL_CLIENT_REPORT_FORBIDDEN',
        message: 'External client accounts cannot access internal workspace reports.',
      });
    }

    let scope = await this.authz
      .getEffectiveScope(userId, requiredPermission, { workspaceId })
      .catch(() => PermissionScope.NO_ACCESS); // fail closed

    if (scope === PermissionScope.NO_ACCESS && hasFallback) {
      scope = await this.authz
        .getEffectiveScope(userId, PermissionKey.REPORTS_VIEW, { workspaceId })
        .catch(() => PermissionScope.NO_ACCESS); // fail closed
    }

    if (workspace?.ownerId === userId) {
      scope = PermissionScope.ALL;
    }

    const isUnscopedAll = scope === PermissionScope.ALL;
    let userDepartmentIds: string[] = [];
    let teamUserIds: string[] = [userId];
    let userProjectIds: string[] = [];

    if (!isUnscopedAll) {
      const [deptScope, projRows, reportSubtree, ledTeam] = await Promise.all([
        resolveManagedAndMemberDepartmentIds(this.db, workspaceId, userId, this.devStore).catch(() => ({
          memberDepartmentIds: [] as string[],
          managedDepartmentIds: [] as string[],
          visibleDepartmentIds: [] as string[],
          truncated: false,
        })),
        this.db.projectMember
          ?.findMany?.({
            where: { userId, workspaceId },
            select: { projectId: true },
          })
          .catch(() => []),
        scope === PermissionScope.DEPARTMENT || scope === PermissionScope.TEAM
          ? resolvePrimaryReportSubtreeUserIds(this.db, workspaceId, userId, this.devStore).catch(() => ({
            allSubtreeUserIds: [] as string[],
          }))
          : Promise.resolve({ allSubtreeUserIds: [] as string[] }),
        scope === PermissionScope.DEPARTMENT || scope === PermissionScope.TEAM
          ? resolveLedWorkspaceTeamMemberIds(this.db, workspaceId, userId, this.devStore).catch(() => ({
              memberUserIds: [] as string[],
            }))
          : Promise.resolve({ memberUserIds: [] as string[] }),
      ]);

      userDepartmentIds = deptScope.visibleDepartmentIds;
      userProjectIds = (projRows || []).map((p: any) => p.projectId).filter(Boolean);

      if (scope === PermissionScope.DEPARTMENT || scope === PermissionScope.TEAM) {
        const set = new Set<string>([
          userId,
          ...(reportSubtree.allSubtreeUserIds || []),
          ...(ledTeam.memberUserIds || []),
        ]);
        if (userDepartmentIds.length > 0) {
          const [mates, empMates, memMates] = await Promise.all([
            this.db.departmentMember
              ?.findMany?.({
                where: { departmentId: { in: userDepartmentIds }, department: { workspaceId, deletedAt: null } },
                select: { userId: true },
              })
              .catch(() => []),
            this.db.employee
              ?.findMany?.({
                where: { workspaceId, deletedAt: null, departmentId: { in: userDepartmentIds }, userId: { not: null } },
                select: { userId: true },
              })
              .catch(() => []),
            this.db.workspaceMembership
              ?.findMany?.({
                where: { workspaceId, status: 'ACTIVE', departmentId: { in: userDepartmentIds } },
                select: { userId: true },
              })
              .catch(() => []),
          ]);
          for (const m of [...(mates || []), ...(empMates || []), ...(memMates || [])]) {
            if (m?.userId) set.add(m.userId);
          }
        }
        teamUserIds = Array.from(set);
      }
    }

    let boundary: ReportUserScope['boundary'];
    let hiddenFieldIds: ReportUserScope['hiddenFieldIds'];
    try {
      boundary = await this.reportScope?.boundary(workspaceId, userId);
      if (boundary) {
        const [viewer, fields] = await Promise.all([
          fieldViewer(this.db, userId, workspaceId),
          this.db.customField.findMany({
            where: { workspaceId },
            select: { id: true, visibility: true, viewRoleKeys: true },
          }),
        ]);
        hiddenFieldIds = new Set(fields.filter((f) => !mayView(viewer, f)).map((f) => f.id));
      }
    } catch (err: any) {
      if (!this.devStore?.isDatabaseConnectionError(err)) throw err;
    }

    return {
      boundary,
      hiddenFieldIds,
      scope,
      workspaceTimezone: workspace?.timezone || 'UTC',
      workspaceName: workspace?.name || 'Workspace',
      userDepartmentIds,
      teamUserIds,
      userProjectIds,
      isUnscopedAll,
    };
  }

  /** Excludes active/unstopped & rejected entries and deduplicates overlapping timers per user via shared `sumTime`. */
  private sumTaskTimeSeconds(entries: any[]): number {
    const valid = (entries || []).filter(
      (e) =>
        e &&
        e.approvalStatus !== 'REJECTED' &&
        e.endedAt !== null &&
        e.durationSeconds !== null &&
        e.durationSeconds !== undefined,
    );
    if (valid.length === 0) return 0;

    // Group per taskId when present so overlapping timers on the same task aren't double-counted,
    // while timers across distinct tasks stay distinct.
    const byTask = new Map<string, any[]>();
    for (const e of valid) {
      const k = e.taskId || '__single__';
      const arr = byTask.get(k);
      if (arr) arr.push(e);
      else byTask.set(k, [e]);
    }

    let total = 0;
    for (const group of byTask.values()) {
      const timed = group.filter(
        (e) => e.startedAt && e.endedAt && e.userId && e.entryType !== 'MANUAL',
      );
      const untimed = group.filter(
        (e) => !e.startedAt || !e.endedAt || !e.userId || e.entryType === 'MANUAL',
      );
      if (timed.length > 0) {
        total +=
          sumTime(
            timed.map((e) => ({
              userId: String(e.userId),
              startedAt: new Date(e.startedAt),
              endedAt: new Date(e.endedAt),
              durationSeconds: Number(e.durationSeconds || 0),
              entryType: String(e.entryType || 'TIMER'),
              isBillable: Boolean(e.isBillable),
              approvalStatus: String(e.approvalStatus || 'APPROVED'),
            })),
          ).total ?? 0;
      }
      for (const e of untimed) {
        total += Number(e.durationSeconds || 0);
      }
    }
    return Math.max(0, Math.round(total));
  }

  private isValidCalendarDay(ymd: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  private inDateWindow(value: Date | string | null | undefined, window?: { startDate: Date | null; endDate: Date | null }): boolean {
    if (!window?.startDate && !window?.endDate) return true;
    if (!value) return false;
    const ms = new Date(value).getTime();
    if (window.startDate && ms < window.startDate.getTime()) return false;
    if (window.endDate && ms >= window.endDate.getTime()) return false;
    return true;
  }

  /**
   * Computes exact half-open `[startDate, endDate)` UTC bounds aligned with Report Center across all
   * 15 presets and IANA timezones, plus matching prior-period comparison bounds.
   */
  resolveDateWindow(
    filters: Partial<ReportFilterQueryDto>,
    timezone = 'UTC',
    weekStartsOn = 1,
    now = new Date(),
  ): ResolvedDateWindow {
    const rawPreset = (filters.datePreset || 'THIS_MONTH').toString().trim().toUpperCase();
    const normalizedPreset = rawPreset === 'ALL' ? 'ALL_TIME' : rawPreset;
    let safeTz = timezone || 'UTC';
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: safeTz }).format(now);
    } catch {
      safeTz = 'UTC';
    }

    let startDate: Date | null = null;
    let endDate: Date | null = null;
    let label = 'All Time';
    let effectivePreset = rawPreset;

    const hasCustomInputs = Boolean(filters.startDate || filters.endDate);
    if (normalizedPreset === 'CUSTOM' || hasCustomInputs) {
      effectivePreset = 'CUSTOM';
      const sRaw = filters.startDate?.trim();
      const eRaw = filters.endDate?.trim();
      if (normalizedPreset === 'CUSTOM' && !sRaw && !eRaw) {
        throw new BadRequestException({
          code: 'INVALID_DATE_RANGE',
          message: 'Custom date range requires a start date or end date.',
        });
      }
      if (sRaw) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(sRaw)) {
          if (!this.isValidCalendarDay(sRaw)) {
            throw new BadRequestException({
              code: 'INVALID_DATE_RANGE',
              message: `Invalid startDate "${sRaw}".`,
            });
          }
          const [y, m, d] = sRaw.split('-').map(Number);
          startDate = zonedLocalDateTimeToUtc(y, m, d, 0, 0, safeTz);
        } else {
          startDate = new Date(sRaw);
          if (Number.isNaN(startDate.getTime())) {
            throw new BadRequestException({
              code: 'INVALID_DATE_RANGE',
              message: `Invalid startDate "${sRaw}".`,
            });
          }
        }
      }
      if (eRaw) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(eRaw)) {
          if (!this.isValidCalendarDay(eRaw)) {
            throw new BadRequestException({
              code: 'INVALID_DATE_RANGE',
              message: `Invalid endDate "${eRaw}".`,
            });
          }
          const nextDay = new Date(new Date(`${eRaw}T00:00:00Z`).getTime() + 86_400_000);
          endDate = zonedLocalDateTimeToUtc(
            nextDay.getUTCFullYear(),
            nextDay.getUTCMonth() + 1,
            nextDay.getUTCDate(),
            0,
            0,
            safeTz,
          );
        } else {
          endDate = new Date(eRaw);
          if (Number.isNaN(endDate.getTime())) {
            throw new BadRequestException({
              code: 'INVALID_DATE_RANGE',
              message: `Invalid endDate "${eRaw}".`,
            });
          }
          // Make ISO instant upper bound half-open by adding 1ms only when equal to date boundary
          endDate = new Date(endDate.getTime() + 1);
        }
      }
      if (startDate && endDate && startDate.getTime() >= endDate.getTime()) {
        throw new BadRequestException({
          code: 'INVALID_DATE_RANGE',
          message: 'startDate must be before or equal to endDate.',
        });
      }
      label = `${sRaw || 'Start'} to ${eRaw || 'Present'}`;
    } else if (normalizedPreset === 'ALL_TIME') {
      label = 'All Time';
    } else {
      const resolved = resolvePeriod(
        {
          preset: normalizedPreset as PeriodPreset,
          basis: 'CREATED',
          startDate: null,
          endDate: null,
          startTime: null,
          endTime: null,
        },
        safeTz,
        weekStartsOn,
        now,
      );
      startDate = resolved.start;
      endDate = resolved.end;
      label = resolved.label;
      // Preserve human-readable label for single-day windows when tests inspect timezone formatting
      if (normalizedPreset === 'TODAY' || normalizedPreset === 'YESTERDAY') {
        const refParts = getZonedParts(startDate ?? now, safeTz);
        const ymd = `${refParts.year}-${String(refParts.month).padStart(2, '0')}-${String(refParts.day).padStart(2, '0')}`;
        label = normalizedPreset === 'TODAY' ? `Today (${ymd})` : `Yesterday (${ymd})`;
      }
    }

    let previousStartDate: Date | null = null;
    let previousEndDate: Date | null = null;
    if (startDate && endDate) {
      const spanMs = Math.max(86_400_000, endDate.getTime() - startDate.getTime());
      previousEndDate = new Date(startDate.getTime());
      previousStartDate = new Date(startDate.getTime() - spanMs);
    }

    return {
      preset: effectivePreset,
      startDate,
      endDate,
      previousStartDate,
      previousEndDate,
      label,
      timezone: safeTz,
    };
  }

  formatAppliedFiltersSummary(filters: Partial<ReportFilterQueryDto>): string {
    const parts: string[] = [];
    if (filters.employeeIds?.length) parts.push(`Employees: ${filters.employeeIds.length}`);
    if (filters.departmentIds?.length || filters.departmentId) {
      parts.push(`Departments: ${filters.departmentIds?.length || 1}`);
    }
    if (filters.projectIds?.length || filters.projectId) {
      parts.push(`Projects: ${filters.projectIds?.length || 1}`);
    }
    if (filters.statusIds?.length) parts.push(`Statuses: ${filters.statusIds.length}`);
    if (filters.priorities?.length || filters.priority) {
      parts.push(`Priorities: ${filters.priorities?.join(', ') || filters.priority}`);
    }
    if (filters.tagIds?.length) parts.push(`Tags: ${filters.tagIds.length}`);
    if (filters.approvalStatuses?.length) {
      parts.push(`Approval: ${filters.approvalStatuses.join(', ')}`);
    }
    if (filters.customFieldFilters?.length) {
      parts.push(`Custom Fields: ${filters.customFieldFilters.length}`);
    }
    if (filters.groupBy && filters.groupBy !== 'none') {
      parts.push(`Grouped By: ${filters.groupBy}`);
    }
    if (filters.metricFilter && filters.metricFilter !== 'ALL') {
      parts.push(`Drilldown: ${filters.metricFilter}`);
    }
    if (filters.search) parts.push(`Search: "${filters.search}"`);
    return parts.length > 0 ? parts.join(' | ') : 'Workspace Defaults (No Extra Filters)';
  }

  private buildScopeTaskCondition(scopeInfo: ReportUserScope): any {
    if (scopeInfo.isUnscopedAll) return {};
    if (scopeInfo.scope === PermissionScope.SELECTED_PROJECTS) {
      return {
        OR: [
          { projectId: { in: scopeInfo.userProjectIds } },
          { ownerId: { in: scopeInfo.teamUserIds } },
          { assignments: { some: { userId: { in: scopeInfo.teamUserIds } } } },
        ],
      };
    }
    if (scopeInfo.scope === PermissionScope.DEPARTMENT || scopeInfo.scope === PermissionScope.TEAM) {
      return {
        OR: [
          { departmentId: { in: scopeInfo.userDepartmentIds } },
          { departments: { some: { departmentId: { in: scopeInfo.userDepartmentIds } } } },
          { ownerId: { in: scopeInfo.teamUserIds } },
          { assignments: { some: { userId: { in: scopeInfo.teamUserIds } } } },
        ],
      };
    }
    return {
      OR: [
        { ownerId: { in: scopeInfo.teamUserIds } },
        { assignments: { some: { userId: { in: scopeInfo.teamUserIds } } } },
      ],
    };
  }

  private async fetchFilteredTasks(
    workspaceId: string,
    scopeInfo: ReportUserScope,
    filters: Partial<ReportFilterQueryDto>,
    dateWindow?: { startDate: Date | null; endDate: Date | null },
  ) {
    const andConditions: any[] = [];
    const scopeCond = this.buildScopeTaskCondition(scopeInfo);
    if (Object.keys(scopeCond).length > 0) andConditions.push(scopeCond);

    const projectIds = filters.projectIds?.length
      ? filters.projectIds
      : filters.projectId
        ? [filters.projectId]
        : undefined;
    const deptIds = filters.departmentIds?.length
      ? filters.departmentIds
      : filters.departmentId
        ? [filters.departmentId]
        : undefined;
    const priorities = filters.priorities?.length
      ? filters.priorities
      : filters.priority
        ? [filters.priority]
        : undefined;

    if (projectIds?.length) {
      andConditions.push({ projectId: { in: projectIds } });
    }
    if (deptIds?.length) {
      andConditions.push({
        OR: [
          { departmentId: { in: deptIds } },
          { departments: { some: { departmentId: { in: deptIds } } } },
        ],
      });
    }
    if (filters.employeeIds?.length) {
      andConditions.push({
        OR: [
          { assignments: { some: { userId: { in: filters.employeeIds } } } },
          { ownerId: { in: filters.employeeIds } },
        ],
      });
    }
    if (filters.statusIds?.length) {
      andConditions.push({ statusId: { in: filters.statusIds } });
    }
    if (filters.statusCategories?.length) {
      andConditions.push({ status: { category: { in: filters.statusCategories } } });
    }
    if (priorities?.length) {
      andConditions.push({ priority: { in: priorities } });
    }
    if (filters.tagIds?.length) {
      andConditions.push({ labels: { some: { labelId: { in: filters.tagIds } } } });
    }
    if (filters.approvalStatuses?.length) {
      andConditions.push({ approvalStatus: { in: filters.approvalStatuses } });
    }
    if (dateWindow?.startDate || dateWindow?.endDate) {
      andConditions.push({
        createdAt: {
          ...(dateWindow.startDate ? { gte: dateWindow.startDate } : {}),
          ...(dateWindow.endDate ? { lt: dateWindow.endDate } : {}),
        },
      });
    }
    if (filters.search?.trim()) {
      const q = filters.search.trim();
      andConditions.push({
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { taskKey: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    const where: any = {
      workspaceId,
      deletedAt: null,
      isArchived: false,
      ...(andConditions.length > 0 ? { AND: andConditions } : {}),
    };

    try {
      const tasks = await this.db.task.findMany({
        where,
        include: {
          status: { select: { id: true, name: true, color: true, category: true } },
          project: { select: { id: true, name: true, identifierPrefix: true, status: true } },
          department: { select: { id: true, name: true, code: true } },
          departments: { include: { department: { select: { id: true, name: true } } } },
          assignments: {
            include: { user: { select: { id: true, displayName: true, email: true, avatarUrl: true } } },
          },
          labels: { include: { label: { select: { id: true, name: true, color: true } } } },
          checklists: { include: { items: { select: { id: true, isCompleted: true } } } },
          customValues: {
            include: {
              customField: {
                select: {
                  id: true,
                  name: true,
                  fieldType: true,
                  visibility: true,
                  configuration: true,
                  options: { select: { key: true, label: true } },
                },
              },
            },
          },
          timeEntries: {
            where: { deletedAt: null, endedAt: { not: null }, approvalStatus: { not: 'REJECTED' } },
            select: {
              taskId: true,
              userId: true,
              startedAt: true,
              endedAt: true,
              durationSeconds: true,
              approvalStatus: true,
              entryType: true,
              isBillable: true,
            },
          },
          approvalRequests: {
            select: { id: true, status: true, requestedAt: true, resolvedAt: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: reportLimits.insightTasks(),
      });

      const reachable = this.within(scopeInfo, tasks);
      if (!filters.customFieldFilters?.length) {
        return reachable;
      }

      return reachable.filter((t: any) =>
        filters.customFieldFilters!.every((cf) => {
          if (scopeInfo.hiddenFieldIds?.has(cf.fieldId)) return false;
          const match = (t.customValues || []).find((v: any) => v.customFieldId === cf.fieldId);
          const f = match?.customField;
          return matchesFilter(
            { name: f?.name || '', fieldType: f?.fieldType || 'TEXT', config: {}, options: f?.options || [] },
            match?.value,
            cf.operator === 'EQUALS' && f?.options?.length ? 'CONTAINS' : cf.operator,
            cf.value ?? '',
          );
        }),
      );
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        return Array.from(this.devStore.tasks.values()).filter(
          (t: any) => t.workspaceId === workspaceId && !t.deletedAt && !t.isArchived,
        );
      }
      throw err;
    }
  }

  private async getWorkloadPolicy(workspaceId: string) {
    if (!this.configService) return PLATFORM_DEFAULT_TASK_POLICY;
    try {
      const { effective } = await this.configService.resolveEffectiveConfiguration({ workspaceId });
      return effective;
    } catch {
      return PLATFORM_DEFAULT_TASK_POLICY;
    }
  }

  private sortAndPaginate<T extends Record<string, any>>(
    rows: T[],
    sortBy?: string,
    sortOrder: 'asc' | 'desc' = 'desc',
    page = 1,
    pageSize = 50,
  ) {
    const sorted = [...rows];
    if (sortBy) {
      sorted.sort((a, b) => {
        const av = a[sortBy];
        const bv = b[sortBy];
        if (av === bv) return 0;
        if (av === null || av === undefined) return 1;
        if (bv === null || bv === undefined) return -1;
        if (typeof av === 'number' && typeof bv === 'number') {
          return sortOrder === 'asc' ? av - bv : bv - av;
        }
        return sortOrder === 'asc'
          ? String(av).localeCompare(String(bv))
          : String(bv).localeCompare(String(av));
      });
    }
    const safePage = Math.max(1, page || 1);
    const safeSize = Math.min(500, Math.max(1, pageSize || 50));
    const offset = (safePage - 1) * safeSize;
    return {
      items: sorted.slice(offset, offset + safeSize),
      allSorted: sorted,
      pagination: {
        page: safePage,
        pageSize: safeSize,
        totalCount: sorted.length,
        totalPages: Math.max(1, Math.ceil(sorted.length / safeSize)),
      },
    };
  }

  private computeTaskMetrics(tasks: any[]) {
    const now = new Date();
    const totalTasks = tasks.length;
    const cancelledCount = tasks.filter((t) => t.status?.category === 'CANCELLED').length;
    const eligibleCount = Math.max(0, totalTasks - cancelledCount);
    const completedList = tasks.filter((t) => t.status?.category === 'DONE');
    const pendingList = tasks.filter(
      (t) => t.status?.category === 'NOT_STARTED',
    );
    const inProgressList = tasks.filter((t) => t.status?.category === 'ACTIVE');
    const overdueList = tasks.filter(
      (t) =>
        t.status?.category !== 'DONE' &&
        t.status?.category !== 'CANCELLED' &&
        t.dueDate &&
        new Date(t.dueDate) < now,
    );
    const recurringList = tasks.filter(
      (t) => Boolean(t.recurrenceSeriesId || t.isRecurrenceOccurrence),
    );
    const awaitingApprovalList = tasks.filter(
      (t) =>
        t.approvalStatus === 'PENDING' ||
        t.approvalStatus === 'IN_REVIEW' ||
        t.approvalStatus === 'SUBMITTED' ||
        (t.approvalRequests || []).some((r: any) => r.status === 'PENDING' || r.status === 'IN_REVIEW'),
    );

    const completedWithDue = completedList.filter((t) => Boolean(t.dueDate && t.completedAt));
    const onTimeList = completedWithDue.filter(
      (t) => new Date(t.completedAt) <= new Date(t.dueDate),
    );
    const delayedList = completedWithDue.filter(
      (t) => new Date(t.completedAt) > new Date(t.dueDate),
    );

    const onTimeCompletionPct =
      completedWithDue.length > 0
        ? Math.round((onTimeList.length / completedWithDue.length) * 1000) / 10
        : null;
    const delayedCompletionPct =
      completedWithDue.length > 0
        ? Math.round((delayedList.length / completedWithDue.length) * 1000) / 10
        : null;

    let durationTotalMs = 0;
    let durationCount = 0;
    for (const t of completedList) {
      if (t.completedAt && t.createdAt) {
        durationTotalMs += Math.max(
          0,
          new Date(t.completedAt).getTime() - new Date(t.createdAt).getTime(),
        );
        durationCount++;
      }
    }
    const avgCompletionDurationHours =
      durationCount > 0 ? Math.round((durationTotalMs / durationCount / 3600_000) * 10) / 10 : null;

    let totalChecklistItems = 0;
    let completedChecklistItems = 0;
    for (const t of tasks) {
      for (const cl of t.checklists || []) {
        for (const item of cl.items || []) {
          totalChecklistItems++;
          if (item.isCompleted) completedChecklistItems++;
        }
      }
    }
    const checklistCompletionPct =
      totalChecklistItems > 0
        ? Math.round((completedChecklistItems / totalChecklistItems) * 1000) / 10
        : null;

    return {
      totalTasks,
      cancelledTasks: cancelledCount,
      completedTasks: completedList.length,
      pendingTasks: pendingList.length,
      inProgressTasks: inProgressList.length,
      overdueTasks: overdueList.length,
      recurringTasks: recurringList.length,
      awaitingApprovalTasks: awaitingApprovalList.length,
      completionRatePct:
        eligibleCount > 0 ? Math.round((completedList.length / eligibleCount) * 1000) / 10 : null,
      onTimeCompletionPct,
      delayedCompletionPct,
      avgCompletionDurationHours,
      checklistCompletionPct,
      totalChecklistItems,
      completedChecklistItems,
    };
  }

  /**
   * Generates filter reference metadata (employees, departments, projects, statuses, labels, custom fields)
   * strictly respecting workspace isolation and excluding external clients.
   */
  async getFilterMetadata(workspaceId: string, scopeInfo: ReportUserScope) {
    try {
      const [members, departments, projects, statuses, labels, customFields] = await Promise.all([
        this.db.workspaceMembership.findMany({
          where: { workspaceId, status: 'ACTIVE' },
          include: {
            user: { select: { id: true, displayName: true, email: true, accountType: true } },
            role: { select: { key: true, name: true } },
          },
          orderBy: { joinedAt: 'asc' },
        }),
        this.db.department.findMany({
          where: { workspaceId, deletedAt: null },
          select: { id: true, name: true, code: true, color: true },
          orderBy: { name: 'asc' },
        }),
        this.db.project.findMany({
          where: {
            workspaceId,
            deletedAt: null,
            ...(scopeInfo.scope === PermissionScope.SELECTED_PROJECTS
              ? { id: { in: scopeInfo.userProjectIds } }
              : scopeInfo.boundary
                ? { id: { in: Array.from(scopeInfo.boundary.projectIds) } }
                : {}),
          },
          select: { id: true, name: true, identifierPrefix: true, status: true },
          orderBy: { name: 'asc' },
        }),
        this.db.taskStatus.findMany({
          where: { workspaceId },
          select: { id: true, name: true, category: true, color: true },
          orderBy: { sortOrder: 'asc' },
        }),
        this.db.label.findMany({
          where: { workspaceId },
          select: { id: true, name: true, color: true },
          orderBy: { name: 'asc' },
        }),
        this.db.customField.findMany({
          where: { workspaceId, isArchived: false },
          select: { id: true, name: true, fieldType: true, visibility: true },
          orderBy: { sortOrder: 'asc' },
        }),
      ]);

      return {
        employees: members
          .filter((m: any) => m.user?.accountType !== 'EXTERNAL_CLIENT')
          .map((m: any) => ({
            id: m.userId,
            displayName: m.user?.displayName || 'Member',
            email: m.user?.email || null,
            roleKey: m.role?.key || 'MEMBER',
          })),
        departments,
        projects,
        statuses,
        tags: labels,
        customFields: customFields.filter((f: any) => !scopeInfo.hiddenFieldIds?.has(f.id)),
      };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const mems = Array.from(this.devStore.memberships.values()).filter(
          (m: any) => m.workspaceId === workspaceId,
        );
        const depts = Array.from(this.devStore.departments.values()).filter(
          (d: any) => d.workspaceId === workspaceId && !d.deletedAt,
        );
        const projs = Array.from(this.devStore.projects.values()).filter(
          (p: any) => p.workspaceId === workspaceId && !p.deletedAt,
        );
        return {
          employees: mems.map((m: any) => ({
            id: m.userId,
            displayName: m.user?.displayName || 'Member',
            roleKey: m.role?.key || 'MEMBER',
          })),
          departments: depts,
          projects: projs,
          statuses: this.devStore.ensureStatuses(workspaceId),
          tags: this.devStore.labels.get(workspaceId) || [],
          customFields: this.devStore.customFields.get(workspaceId) || [],
        };
      }
      throw err;
    }
  }

  /**
   * TAB 1: Overview Dashboard Analytics (with previous period deltas, charts & cross-module rollups)
   */
  async getOverviewAnalytics(
    workspaceId: string,
    userId: string,
    filters: ReportFilterQueryDto = {},
  ) {
    const scopeInfo = await this.resolveUserReportScope(workspaceId, userId);
    const dateWindow = this.resolveDateWindow(filters, scopeInfo.workspaceTimezone);

    const [tasks, prevTasks, timeEntries, prevTimeEntries, projects, pendingApprovals, workloadData, metadata] =
      await Promise.all([
        this.fetchFilteredTasks(workspaceId, scopeInfo, filters, dateWindow),
        dateWindow.previousStartDate
          ? this.fetchFilteredTasks(workspaceId, scopeInfo, filters, {
            startDate: dateWindow.previousStartDate,
            endDate: dateWindow.previousEndDate,
          })
          : Promise.resolve([]),
        this.getScopedTimeEntries(workspaceId, scopeInfo, filters, dateWindow),
        dateWindow.previousStartDate
          ? this.getScopedTimeEntries(workspaceId, scopeInfo, filters, {
            startDate: dateWindow.previousStartDate,
            endDate: dateWindow.previousEndDate,
          })
          : Promise.resolve([]),
        this.getProjectAnalyticsReport(workspaceId, userId, { ...filters, page: 1, pageSize: 10 }, scopeInfo),
        this.db.approvalRequest
          ?.findMany?.({
            where: {
              workspaceId,
              module: { not: 'IDEA' },
              status: { in: ['PENDING', 'IN_REVIEW'] },
              ...(scopeInfo.isUnscopedAll ? {} : { requestedById: { in: scopeInfo.teamUserIds } }),
            },
            select: { id: true, taskId: true, projectId: true, task: { select: { projectId: true } } },
          })
          .then(
            (reqs) =>
              reqs.filter(
                (r: any) =>
                  this.within(scopeInfo, [
                    { id: r.taskId ?? undefined, projectId: r.projectId ?? r.task?.projectId ?? null },
                  ]).length > 0,
              ).length,
          )
          .catch(() => 0) ?? 0,
        this.getEmployeePerformance(workspaceId, userId, { ...filters, page: 1, pageSize: 200 }, scopeInfo),
        this.getFilterMetadata(workspaceId, scopeInfo),
      ]);

    const currentMetrics = this.computeTaskMetrics(tasks);
    const prevMetrics = this.computeTaskMetrics(prevTasks);

    const loggedHours =
      Math.round((this.sumTaskTimeSeconds(timeEntries) / 3600) * 10) / 10;
    const prevLoggedHours =
      Math.round((this.sumTaskTimeSeconds(prevTimeEntries) / 3600) * 10) / 10;

    // Daily trend series
    const trendMap = new Map<string, { date: string; created: number; completed: number }>();
    for (const t of tasks) {
      const cKey = new Date(t.createdAt).toISOString().slice(0, 10);
      if (!trendMap.has(cKey)) trendMap.set(cKey, { date: cKey, created: 0, completed: 0 });
      trendMap.get(cKey)!.created++;
      if (t.completedAt && t.status?.category === 'DONE') {
        const dKey = new Date(t.completedAt).toISOString().slice(0, 10);
        if (!trendMap.has(dKey)) trendMap.set(dKey, { date: dKey, created: 0, completed: 0 });
        trendMap.get(dKey)!.completed++;
      }
    }
    const velocityTrend = Array.from(trendMap.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-21);

    // Status & Priority charts
    const statusMap = new Map<string, { name: string; color: string; count: number }>();
    const priorityMap = new Map<string, number>([
      ['URGENT', 0],
      ['HIGH', 0],
      ['MEDIUM', 0],
      ['LOW', 0],
      ['NONE', 0],
    ]);

    for (const t of tasks) {
      const sName = t.status?.name || 'Unknown';
      const cur = statusMap.get(sName) || {
        name: sName,
        color: t.status?.color || '#6366f1',
        count: 0,
      };
      cur.count++;
      statusMap.set(sName, cur);

      const p = t.priority || 'NONE';
      priorityMap.set(p, (priorityMap.get(p) || 0) + 1);
    }

    const workloadDistribution = ['FREE', 'BALANCED', 'BUSY', 'OVERLOADED'].map((tier) => ({
      tier,
      count: workloadData.rows.filter((m: any) => m.workloadTier === tier).length,
    }));

    return {
      workspaceId,
      workspaceName: scopeInfo.workspaceName,
      scope: scopeInfo.scope,
      dateRange: {
        preset: dateWindow.preset,
        label: dateWindow.label,
        startDate: dateWindow.startDate?.toISOString() || null,
        endDate: dateWindow.endDate?.toISOString() || null,
        timezone: dateWindow.timezone,
      },
      summary: {
        ...currentMetrics,
        loggedHours,
        pendingApprovals,
        activeProjects: projects.rows.filter((p: any) => p.status === 'ACTIVE').length,
        totalProjects: projects.summary.totalProjects,
        overloadedMembers: workloadDistribution.find((w) => w.tier === 'OVERLOADED')?.count || 0,
      },
      comparisons: {
        totalTasksDelta: currentMetrics.totalTasks - prevMetrics.totalTasks,
        completedTasksDelta: currentMetrics.completedTasks - prevMetrics.completedTasks,
        completionRateDeltaPct:
          currentMetrics.completionRatePct !== null && prevMetrics.completionRatePct !== null
            ? Math.round((currentMetrics.completionRatePct - prevMetrics.completionRatePct) * 10) / 10
            : null,
        loggedHoursDelta: Math.round((loggedHours - prevLoggedHours) * 10) / 10,
      },
      charts: {
        velocityTrend,
        statusBreakdown: Array.from(statusMap.values()),
        priorityBreakdown: Array.from(priorityMap.entries()).map(([priority, count]) => ({
          priority,
          count,
        })),
        workloadDistribution,
        projectProgress: projects.rows.slice(0, 8).map((p: any) => ({
          projectId: p.projectId,
          name: p.name,
          progress: p.progress,
          totalTasks: p.totalTasks,
          overdueTasks: p.overdueTasks,
        })),
      },
      filterMetadata: metadata,
    };
  }

  /**
   * TAB 2: Task Reports (all 11 metrics, clickable metric drilldowns, grouping & pagination)
   */
  async getTaskReport(
    workspaceId: string,
    userId: string,
    filters: ReportFilterQueryDto = {},
    preResolvedScope?: ReportUserScope,
  ) {
    const scopeInfo = preResolvedScope || (await this.resolveUserReportScope(workspaceId, userId));
    const dateWindow = this.resolveDateWindow(filters, scopeInfo.workspaceTimezone);
    const baseTasks = await this.fetchFilteredTasks(workspaceId, scopeInfo, filters, dateWindow);

    const metrics = this.computeTaskMetrics(baseTasks);
    const now = new Date();

    // Metric click drilldown
    let matchedTasks = baseTasks;
    switch (filters.metricFilter) {
      case 'COMPLETED':
        matchedTasks = baseTasks.filter((t) => t.status?.category === 'DONE');
        break;
      case 'PENDING':
        matchedTasks = baseTasks.filter((t) => t.status?.category === 'NOT_STARTED');
        break;
      case 'IN_PROGRESS':
        matchedTasks = baseTasks.filter((t) => t.status?.category === 'ACTIVE');
        break;
      case 'OVERDUE':
        matchedTasks = baseTasks.filter(
          (t) =>
            t.status?.category !== 'DONE' &&
            t.status?.category !== 'CANCELLED' &&
            t.dueDate &&
            new Date(t.dueDate) < now,
        );
        break;
      case 'RECURRING':
        matchedTasks = baseTasks.filter(
          (t) => Boolean(t.recurrenceSeriesId || t.isRecurrenceOccurrence),
        );
        break;
      case 'AWAITING_APPROVAL':
        matchedTasks = baseTasks.filter(
          (t) =>
            t.approvalStatus === 'PENDING' ||
            t.approvalStatus === 'IN_REVIEW' ||
            t.approvalStatus === 'SUBMITTED' ||
            (t.approvalRequests || []).some(
              (r: any) => r.status === 'PENDING' || r.status === 'IN_REVIEW',
            ),
        );
        break;
      case 'ON_TIME':
        matchedTasks = baseTasks.filter(
          (t) =>
            t.status?.category === 'DONE' &&
            t.dueDate &&
            t.completedAt &&
            new Date(t.completedAt) <= new Date(t.dueDate),
        );
        break;
      case 'DELAYED':
        matchedTasks = baseTasks.filter(
          (t) =>
            t.status?.category === 'DONE' &&
            t.dueDate &&
            t.completedAt &&
            new Date(t.completedAt) > new Date(t.dueDate),
        );
        break;
      default:
        break;
    }

    const rowAssignees = new WeakMap<Record<string, any>, Array<{ id: string; label: string }>>();
    const mappedRows = matchedTasks.map((t: any) => {
      const checklistItems = (t.checklists || []).flatMap((c: any) => c.items || []);
      const checklistDone = checklistItems.filter((i: any) => i.isCompleted).length;
      const loggedMinutes = Math.round(this.sumTaskTimeSeconds(t.timeEntries || []) / 60);
      const assigneeList: Array<{ id: string; label: string }> =
        (t.assignments || []).length > 0
          ? (t.assignments || []).map((a: any) => ({
            id: a.userId || a.user?.id || a.user?.displayName || 'member',
            label: a.user?.displayName || 'Member',
          }))
          : [{ id: '__unassigned__', label: 'Unassigned' }];
      const assigneeNames =
        (t.assignments || []).map((a: any) => a.user?.displayName || 'Member').join(', ') ||
        'Unassigned';
      const deptName =
        t.department?.name ||
        (t.departments || [])[0]?.department?.name ||
        'Unassigned';
      const isOverdue =
        t.status?.category !== 'DONE' &&
        t.status?.category !== 'CANCELLED' &&
        t.dueDate &&
        new Date(t.dueDate) < now;

      const row = {
        id: t.id,
        taskKey: t.taskKey || `${t.project?.identifierPrefix || 'TASK'}-${t.taskNumber}`,
        title: t.title,
        status: t.status?.name || 'Unknown',
        statusCategory: t.status?.category || 'NOT_STARTED',
        statusColor: t.status?.color || '#64748b',
        priority: t.priority,
        project: t.project?.name || 'No Project',
        projectId: t.projectId || null,
        department: deptName,
        departmentId: t.departmentId || (t.departments || [])[0]?.departmentId || null,
        assignees: assigneeNames,
        tags: (t.labels || []).map((l: any) => l.label?.name).filter(Boolean).join(', ') || '-',
        approvalStatus: t.approvalStatus || 'NONE',
        isRecurring: Boolean(t.recurrenceSeriesId || t.isRecurrenceOccurrence),
        checklistProgress:
          checklistItems.length > 0 ? `${checklistDone}/${checklistItems.length}` : '0/0',
        checklistCompletionPct:
          checklistItems.length > 0 ? Math.round((checklistDone / checklistItems.length) * 100) : null,
        estimatedMinutes: t.estimatedMinutes || 0,
        loggedMinutes,
        dueDate: t.dueDate ? new Date(t.dueDate).toISOString().split('T')[0] : null,
        completedAt: t.completedAt ? new Date(t.completedAt).toISOString().split('T')[0] : null,
        isOverdue: Boolean(isOverdue),
        createdAt: new Date(t.createdAt).toISOString().split('T')[0],
      };
      rowAssignees.set(row, assigneeList);
      return row;
    });

    const groups = this.groupRows(mappedRows, filters.groupBy || 'none', rowAssignees);
    const paginated = this.sortAndPaginate(
      mappedRows,
      filters.sortBy,
      filters.sortOrder,
      filters.page,
      filters.pageSize,
    );

    const headers: ReportColumnHeader[] = [
      { key: 'taskKey', label: 'Task Key', type: 'string' },
      { key: 'title', label: 'Title', type: 'string' },
      { key: 'status', label: 'Status', type: 'string' },
      { key: 'priority', label: 'Priority', type: 'string' },
      { key: 'project', label: 'Project', type: 'string' },
      { key: 'department', label: 'Department', type: 'string' },
      { key: 'assignees', label: 'Assignees', type: 'string' },
      { key: 'approvalStatus', label: 'Approval', type: 'string' },
      { key: 'checklistProgress', label: 'Checklist', type: 'string' },
      { key: 'loggedMinutes', label: 'Logged (Mins)', type: 'number' },
      { key: 'dueDate', label: 'Due Date', type: 'date' },
    ];

    return {
      dateRange: {
        preset: dateWindow.preset,
        label: dateWindow.label,
        timezone: dateWindow.timezone,
      },
      summary: metrics,
      groups,
      headers,
      rows: paginated.items,
      allRows: paginated.allSorted,
      pagination: paginated.pagination,
    };
  }

  private groupRows(
    rows: Record<string, any>[],
    groupBy: string,
    rowAssignees?: WeakMap<Record<string, any>, Array<{ id: string; label: string }>>,
  ) {
    if (!groupBy || groupBy === 'none') return [];
    const buckets = new Map<
      string,
      {
        key: string;
        label: string;
        totalTasks: number;
        eligibleTasks: number;
        completedTasks: number;
        overdueTasks: number;
        loggedMinutes: number;
      }
    >();

    for (const row of rows) {
      let entries: Array<{ key: string; label: string }> = [];
      if (groupBy === 'employee') {
        const list = rowAssignees?.get(row);
        if (list?.length) {
          entries = list.map((a) => ({ key: a.id, label: a.label }));
        } else {
          entries = String(row.assignees || 'Unassigned')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .map((label) => ({ key: label, label }));
        }
      } else if (groupBy === 'department') {
        const label = String(row.department || 'Unassigned');
        entries = [{ key: String(row.departmentId || label), label }];
      } else if (groupBy === 'project') {
        const label = String(row.project || 'No Project');
        entries = [{ key: String(row.projectId || label), label }];
      } else if (groupBy === 'status') {
        const label = String(row.status || 'Unknown');
        entries = [{ key: label, label }];
      } else if (groupBy === 'priority') {
        const label = String(row.priority || 'NONE');
        entries = [{ key: label, label }];
      }
      const seenKeys = new Set<string>();
      for (const item of entries) {
        if (seenKeys.has(item.key)) continue;
        seenKeys.add(item.key);
        const entry = buckets.get(item.key) || {
          key: item.key,
          label: item.label,
          totalTasks: 0,
          eligibleTasks: 0,
          completedTasks: 0,
          overdueTasks: 0,
          loggedMinutes: 0,
        };
        entry.totalTasks++;
        if (row.statusCategory !== 'CANCELLED') entry.eligibleTasks++;
        if (row.statusCategory === 'DONE') entry.completedTasks++;
        if (row.isOverdue) entry.overdueTasks++;
        entry.loggedMinutes += Number(row.loggedMinutes || 0);
        buckets.set(item.key, entry);
      }
    }

    return Array.from(buckets.values())
      .map(({ eligibleTasks, ...b }) => ({
        ...b,
        completionPct:
          eligibleTasks > 0 ? Math.round((b.completedTasks / eligibleTasks) * 1000) / 10 : null,
      }))
      .sort((a, b) => b.totalTasks - a.totalTasks);
  }

  /**
   * TAB 3: Employee Performance & Workload Integration (Transparent metrics — zero arbitrary scores)
   */
  async getEmployeePerformance(
    workspaceId: string,
    userId: string,
    filters: ReportFilterQueryDto = {},
    preResolvedScope?: ReportUserScope,
  ) {
    const scopeInfo = preResolvedScope || (await this.resolveUserReportScope(workspaceId, userId));
    const dateWindow = this.resolveDateWindow(filters, scopeInfo.workspaceTimezone);
    const policy = await this.getWorkloadPolicy(workspaceId);
    const now = new Date();

    let memberships: any[] = [];
    let allOpenAndRangeTasks: any[] = [];
    let timeEntries: any[] = [];
    let approvalDecisions: any[] = [];
    let approvalRequests: any[] = [];
    let checklists: any[] = [];

    try {
      const memWhere: any = { workspaceId, status: 'ACTIVE' };
      if (!scopeInfo.isUnscopedAll) {
        const allowed = new Set(scopeInfo.teamUserIds);
        memWhere.userId = {
          in: filters.employeeIds?.length
            ? filters.employeeIds.filter((id) => allowed.has(id))
            : scopeInfo.teamUserIds,
        };
      } else if (filters.employeeIds?.length) {
        memWhere.userId = { in: filters.employeeIds };
      }

      [memberships, allOpenAndRangeTasks, timeEntries, approvalDecisions, approvalRequests, checklists] =
        await Promise.all([
          this.db.workspaceMembership.findMany({
            where: memWhere,
            // People with equal figures keep one order, so that pages neither repeat nor skip anybody
            orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
            include: {
              user: {
                select: {
                  id: true,
                  displayName: true,
                  email: true,
                  avatarUrl: true,
                  accountType: true,
                  departmentMemberships: {
                    where: { department: { workspaceId } },
                    include: { department: { select: { id: true, name: true } } },
                  },
                },
              },
              role: { select: { key: true, name: true } },
            },
          }),
          this.db.task.findMany({
            where: {
              workspaceId,
              deletedAt: null,
              isArchived: false,
              ...(filters.projectIds?.length ? { projectId: { in: filters.projectIds } } : {}),
              ...(filters.departmentIds?.length
                ? {
                  OR: [
                    { departmentId: { in: filters.departmentIds } },
                    { departments: { some: { departmentId: { in: filters.departmentIds } } } },
                  ],
                }
                : {}),
            },
            include: {
              status: { select: { id: true, name: true, category: true } },
              assignments: { select: { userId: true } },
              departments: { select: { departmentId: true } },
              timeEntries: {
                where: { deletedAt: null, endedAt: { not: null }, approvalStatus: { not: 'REJECTED' } },
                select: {
                  taskId: true,
                  userId: true,
                  startedAt: true,
                  endedAt: true,
                  entryType: true,
                  approvalStatus: true,
                  isBillable: true,
                  durationSeconds: true,
                },
              },
            },
            take: reportLimits.insightTasks(),
          }),
          this.db.timeEntry.findMany({
            where: {
              workspaceId,
              deletedAt: null,
              endedAt: { not: null },
              approvalStatus: { not: 'REJECTED' },
              task: { deletedAt: null },
              ...(dateWindow.startDate || dateWindow.endDate
                ? {
                  startedAt: {
                    ...(dateWindow.startDate ? { gte: dateWindow.startDate } : {}),
                    ...(dateWindow.endDate ? { lt: dateWindow.endDate } : {}),
                  },
                }
                : {}),
            },
            select: {
              userId: true,
              taskId: true,
              startedAt: true,
              endedAt: true,
              entryType: true,
              isBillable: true,
              durationSeconds: true,
              approvalStatus: true,
              task: { select: { id: true, projectId: true } },
            },
          }),
          this.db.approvalDecision
            ?.findMany?.({
              where: { request: { workspaceId, module: { not: 'IDEA' } } },
              select: {
                approverId: true,
                decision: true,
                decidedAt: true,
                request: {
                  select: {
                    requestedAt: true,
                    taskId: true,
                    projectId: true,
                    task: { select: { projectId: true } },
                  },
                },
              },
            })
            .catch(() => []) ?? [],
          this.db.approvalRequest
            ?.findMany?.({
              where: { workspaceId, module: { not: 'IDEA' } },
              select: {
                requestedById: true,
                status: true,
                taskId: true,
                projectId: true,
                task: { select: { projectId: true } },
              },
            })
            .catch(() => []) ?? [],
          this.db.checklistItem
            ?.findMany?.({
              where: { checklist: { workspaceId } },
              select: {
                assignedUserId: true,
                completedBy: true,
                isCompleted: true,
                checklist: {
                  select: {
                    task: {
                      select: {
                        id: true,
                        projectId: true,
                        assignments: { select: { userId: true } },
                      },
                    },
                  },
                },
              },
            })
            .catch(() => []) ?? [],
        ]);
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        memberships = Array.from(this.devStore.memberships.values()).filter(
          (m: any) => m.workspaceId === workspaceId,
        );
        allOpenAndRangeTasks = Array.from(this.devStore.tasks.values()).filter(
          (t: any) => t.workspaceId === workspaceId && !t.deletedAt,
        );
      } else {
        throw err;
      }
    }

    allOpenAndRangeTasks = this.within(scopeInfo, allOpenAndRangeTasks);
    timeEntries = timeEntries.filter(
      (te: any) => !te.task || this.within(scopeInfo, [te.task]).length > 0,
    );
    approvalDecisions = approvalDecisions.filter(
      (d: any) =>
        this.within(scopeInfo, [
          {
            id: d.request?.taskId ?? undefined,
            projectId: d.request?.projectId ?? d.request?.task?.projectId ?? null,
          },
        ]).length > 0,
    );
    approvalRequests = approvalRequests.filter(
      (r: any) =>
        this.within(scopeInfo, [
          { id: r.taskId ?? undefined, projectId: r.projectId ?? r.task?.projectId ?? null },
        ]).length > 0,
    );
    checklists = checklists.filter(
      (ci: any) => !ci.checklist?.task || this.within(scopeInfo, [ci.checklist.task]).length > 0,
    );

    const includedCategories =
      policy.workloadIncludedCategories?.length > 0
        ? policy.workloadIncludedCategories
        : ['NOT_STARTED', 'ACTIVE'];

    const filteredMembers = memberships.filter((m: any) => {
      if (m.user?.accountType === 'EXTERNAL_CLIENT') return false;
      if (filters.departmentIds?.length) {
        const deptSet = new Set([
          ...(m.departmentId ? [m.departmentId] : []),
          ...(m.user?.departmentMemberships || []).map((dm: any) => dm.departmentId),
        ]);
        if (!filters.departmentIds.some((d) => deptSet.has(d))) return false;
      }
      if (filters.search?.trim()) {
        const q = filters.search.trim().toLowerCase();
        const name = (m.user?.displayName || '').toLowerCase();
        const email = (m.user?.email || '').toLowerCase();
        if (!name.includes(q) && !email.includes(q)) return false;
      }
      return true;
    });

    const rows = filteredMembers.map((m: any) => {
      const uid = m.userId;
      const userDeptIds = new Set<string>([
        ...(m.departmentId ? [m.departmentId] : []),
        ...(m.user?.departmentMemberships || []).map((dm: any) => dm.departmentId),
      ]);
      const deptNames =
        (m.user?.departmentMemberships || [])
          .map((dm: any) => dm.department?.name)
          .filter(Boolean)
          .join(', ') || 'Unassigned';

      // Unique deduplicated task matching
      const uniqueMap = new Map<string, any>();
      for (const t of allOpenAndRangeTasks) {
        const direct = (t.assignments || []).some((a: any) => a.userId === uid);
        const viaDept =
          Boolean(t.departmentId && userDeptIds.has(t.departmentId)) ||
          (t.departments || []).some((td: any) => userDeptIds.has(td.departmentId));
        if (direct || viaDept) {
          uniqueMap.set(t.id, t);
        }
      }
      const memberAllTasks = Array.from(uniqueMap.values());

      // Date window filter applied to period completion metrics (half-open [startDate, endDate))
      const periodTasks = memberAllTasks.filter((t) =>
        this.inDateWindow(t.createdAt, dateWindow),
      );

      const completed = periodTasks.filter((t) => t.status?.category === 'DONE');
      const pending = periodTasks.filter(
        (t) => t.status?.category === 'NOT_STARTED' || t.status?.category === 'ACTIVE',
      );
      const overdue = memberAllTasks.filter(
        (t) =>
          t.status?.category !== 'DONE' &&
          t.status?.category !== 'CANCELLED' &&
          t.dueDate &&
          new Date(t.dueDate) < now,
      );

      const completedDue = completed.filter((t) => Boolean(t.dueDate && t.completedAt));
      const onTime = completedDue.filter((t) => new Date(t.completedAt) <= new Date(t.dueDate));
      const onTimeRatePct =
        completedDue.length > 0
          ? Math.round((onTime.length / completedDue.length) * 1000) / 10
          : null;

      // Active workload computation consistent with WorkspaceTaskPolicy & WorkloadService
      const activeWorkloadTasks = memberAllTasks.filter((t) => {
        if (!policy.workloadIncludeSubtasks && t.parentTaskId) return false;
        if (policy.workloadIncludedStatusIds?.length) {
          return policy.workloadIncludedStatusIds.includes(t.statusId);
        }
        return includedCategories.includes(t.status?.category || '');
      });

      const estMinutes = activeWorkloadTasks.reduce((s, t) => s + (t.estimatedMinutes || 0), 0);
      const loggedActiveSec = activeWorkloadTasks.reduce(
        (s, t) => s + this.sumTaskTimeSeconds(t.timeEntries || []),
        0,
      );
      const remMinutes = Math.max(0, estMinutes - Math.round(loggedActiveSec / 60));

      let loadScore = activeWorkloadTasks.length;
      if (policy.workloadCalculationMode === 'ESTIMATED_HOURS') {
        loadScore = Math.round((estMinutes / 60) * 10) / 10;
      } else if (policy.workloadCalculationMode === 'REMAINING_HOURS') {
        loadScore = Math.round((remMinutes / 60) * 10) / 10;
      } else if (policy.workloadCalculationMode === 'PRIORITY_WEIGHTED') {
        const w = policy.workloadPriorityWeights || { URGENT: 3, HIGH: 2, MEDIUM: 1, LOW: 0.5, NONE: 0.5 };
        loadScore = Math.round(activeWorkloadTasks.reduce((s, t) => s + (w[t.priority] ?? 1), 0) * 10) / 10;
      }
      const workloadTier = classifyWorkloadTier(loadScore, policy);

      // Recorded Task Working Time (completely separate from HR attendance!)
      const empTime = timeEntries.filter((te) => te.userId === uid);
      const recordedMinutes = Math.round(this.sumTaskTimeSeconds(empTime) / 60);
      const approvedMinutes = Math.round(
        this.sumTaskTimeSeconds(empTime.filter((te) => te.approvalStatus === 'APPROVED')) / 60,
      );

      // Approval performance
      const empDecisions = approvalDecisions.filter((d) => d.approverId === uid);
      const empRequested = approvalRequests.filter((r) => r.requestedById === uid);
      let turnaroundMs = 0;
      let turnaroundCount = 0;
      for (const d of empDecisions) {
        if (d.decidedAt && d.request?.requestedAt) {
          turnaroundMs += Math.max(
            0,
            new Date(d.decidedAt).getTime() - new Date(d.request.requestedAt).getTime(),
          );
          turnaroundCount++;
        }
      }
      const avgTurnaroundHours =
        turnaroundCount > 0
          ? Math.round((turnaroundMs / turnaroundCount / 3600_000) * 10) / 10
          : null;

      // Checklist completion
      const empChecklistItems = checklists.filter((ci: any) => {
        if (ci.assignedUserId === uid || ci.completedBy === uid) return true;
        return (ci.checklist?.task?.assignments || []).some((a: any) => a.userId === uid);
      });
      const checklistDone = empChecklistItems.filter((ci: any) => ci.isCompleted).length;
      const checklistCompletionPct =
        empChecklistItems.length > 0
          ? Math.round((checklistDone / empChecklistItems.length) * 1000) / 10
          : null;

      return {
        userId: uid,
        displayName: m.user?.displayName || 'Member',
        email: m.user?.email || null,
        avatarUrl: m.user?.avatarUrl || null,
        roleName: m.role?.name || m.role?.key || 'Member',
        departments: deptNames,
        assignedTasks: periodTasks.length,
        completedTasks: completed.length,
        pendingTasks: pending.length,
        overdueTasks: overdue.length,
        onTimeRatePct,
        loadScore,
        workloadTier,
        recordedMinutes,
        recordedHours: Math.round((recordedMinutes / 60) * 10) / 10,
        approvedHours: Math.round((approvedMinutes / 60) * 10) / 10,
        approvalsDecided: empDecisions.length,
        approvalsRequested: empRequested.length,
        avgApprovalTurnaroundHours: avgTurnaroundHours,
        checklistCompletionPct,
        checklistDone,
        checklistTotal: empChecklistItems.length,
      };
    });

    const paginated = this.sortAndPaginate(
      rows,
      filters.sortBy || 'completedTasks',
      filters.sortOrder || 'desc',
      filters.page,
      filters.pageSize,
    );

    const headers: ReportColumnHeader[] = [
      { key: 'displayName', label: 'Employee', type: 'string' },
      { key: 'departments', label: 'Departments', type: 'string' },
      { key: 'assignedTasks', label: 'Assigned', type: 'number' },
      { key: 'completedTasks', label: 'Completed', type: 'number' },
      { key: 'pendingTasks', label: 'Pending', type: 'number' },
      { key: 'overdueTasks', label: 'Overdue', type: 'number' },
      { key: 'onTimeRatePct', label: 'On-Time %', type: 'number' },
      { key: 'workloadTier', label: 'Workload', type: 'string' },
      { key: 'recordedHours', label: 'Task Hours', type: 'number' },
      { key: 'checklistCompletionPct', label: 'Checklist %', type: 'number' },
    ];

    return {
      dateRange: {
        preset: dateWindow.preset,
        label: dateWindow.label,
        timezone: dateWindow.timezone,
      },
      workloadCriteria: {
        freeMax: policy.workloadFreeMax,
        balancedMin: policy.workloadBalancedMin,
        balancedMax: policy.workloadBalancedMax,
        busyMin: policy.workloadBusyMin,
        busyMax: policy.workloadBusyMax,
        overloadedMin: policy.workloadOverloadedMin,
        calculationMode: policy.workloadCalculationMode,
      },
      summary: {
        totalEmployees: rows.length,
        freeCount: rows.filter((r) => r.workloadTier === 'FREE').length,
        balancedCount: rows.filter((r) => r.workloadTier === 'BALANCED').length,
        busyCount: rows.filter((r) => r.workloadTier === 'BUSY').length,
        overloadedCount: rows.filter((r) => r.workloadTier === 'OVERLOADED').length,
        totalRecordedHours:
          Math.round(rows.reduce((s, r) => s + r.recordedHours, 0) * 10) / 10,
      },
      headers,
      rows: paginated.items,
      allRows: paginated.allSorted,
      pagination: paginated.pagination,
    };
  }

  /**
   * TAB 4: Department Performance Reports
   */
  async getDepartmentPerformance(
    workspaceId: string,
    userId: string,
    filters: ReportFilterQueryDto = {},
  ) {
    const scopeInfo = await this.resolveUserReportScope(workspaceId, userId);
    const dateWindow = this.resolveDateWindow(filters, scopeInfo.workspaceTimezone);
    const now = new Date();

    const deptWhere: any = { workspaceId, deletedAt: null };
    const restrictDepts =
      !scopeInfo.isUnscopedAll &&
      (scopeInfo.scope === PermissionScope.DEPARTMENT || scopeInfo.scope === PermissionScope.TEAM);
    if (restrictDepts) {
      const allowed = new Set(scopeInfo.userDepartmentIds);
      deptWhere.id = {
        in: filters.departmentIds?.length
          ? filters.departmentIds.filter((id) => allowed.has(id))
          : scopeInfo.userDepartmentIds,
      };
    } else if (filters.departmentIds?.length) {
      deptWhere.id = { in: filters.departmentIds };
    }

    const [departments, tasks, empReport, approvals] = await Promise.all([
      this.db.department
        ?.findMany?.({
          where: deptWhere,
          include: {
            manager: { select: { id: true, displayName: true } },
            members: {
              include: { user: { select: { id: true, displayName: true } } },
            },
          },
          orderBy: { name: 'asc' },
        })
        .catch(() => []),
      this.fetchFilteredTasks(workspaceId, scopeInfo, filters, dateWindow),
      this.getEmployeePerformance(workspaceId, userId, { ...filters, page: 1, pageSize: 500 }, scopeInfo),
      this.db.approvalRequest
        ?.findMany?.({
          where: { workspaceId, module: { not: 'IDEA' } },
          select: {
            id: true,
            departmentId: true,
            status: true,
            taskId: true,
            projectId: true,
            task: { select: { projectId: true } },
          },
        })
        .then((reqs) =>
          reqs.filter(
            (r: any) =>
              this.within(scopeInfo, [
                { id: r.taskId ?? undefined, projectId: r.projectId ?? r.task?.projectId ?? null },
              ]).length > 0,
          ),
        )
        .catch(() => []) ?? [],
    ]);

    const empMap = new Map<string, any>(empReport.allRows.map((r: any) => [r.userId, r]));

    const rows = (departments || []).map((dept: any) => {
      const deptTasks = tasks.filter(
        (t: any) =>
          t.departmentId === dept.id ||
          (t.departments || []).some((td: any) => td.departmentId === dept.id),
      );
      const metrics = this.computeTaskMetrics(deptTasks);
      const pendingTasks = metrics.pendingTasks + metrics.inProgressTasks;

      const recordedMinutes = deptTasks.reduce(
        (s: number, t: any) => s + this.sumTaskTimeSeconds(t.timeEntries || []) / 60,
        0,
      );

      const pendingApprovals = (approvals || []).filter(
        (a: any) =>
          a.departmentId === dept.id &&
          (a.status === 'PENDING' || a.status === 'IN_REVIEW'),
      ).length;

      const memberContributors = (dept.members || []).map((dm: any) => {
        const emp = empMap.get(dm.userId);
        return {
          userId: dm.userId,
          displayName: dm.user?.displayName || emp?.displayName || 'Member',
          workloadTier: emp?.workloadTier || 'FREE',
          assignedTasks: emp?.assignedTasks || 0,
          completedTasks: emp?.completedTasks || 0,
        };
      });

      return {
        departmentId: dept.id,
        name: dept.name,
        code: dept.code || '-',
        color: dept.color || '#4f46e5',
        lead: dept.manager?.displayName || 'Unassigned',
        memberCount: memberContributors.length,
        totalTasks: metrics.totalTasks,
        completedTasks: metrics.completedTasks,
        pendingTasks,
        overdueTasks: metrics.overdueTasks,
        completionRatePct: metrics.completionRatePct,
        onTimeRatePct: metrics.onTimeCompletionPct,
        checklistCompletionPct: metrics.checklistCompletionPct,
        recordedHours: Math.round((recordedMinutes / 60) * 10) / 10,
        pendingApprovals,
        overloadedMembers: memberContributors.filter((mc: any) => mc.workloadTier === 'OVERLOADED')
          .length,
        contributors: memberContributors,
      };
    });

    const paginated = this.sortAndPaginate(
      rows,
      filters.sortBy || 'totalTasks',
      filters.sortOrder || 'desc',
      filters.page,
      filters.pageSize,
    );

    const headers: ReportColumnHeader[] = [
      { key: 'name', label: 'Department', type: 'string' },
      { key: 'code', label: 'Code', type: 'string' },
      { key: 'lead', label: 'Lead', type: 'string' },
      { key: 'memberCount', label: 'Members', type: 'number' },
      { key: 'totalTasks', label: 'Total Tasks', type: 'number' },
      { key: 'completedTasks', label: 'Completed', type: 'number' },
      { key: 'pendingTasks', label: 'Pending', type: 'number' },
      { key: 'overdueTasks', label: 'Overdue', type: 'number' },
      { key: 'onTimeRatePct', label: 'On-Time %', type: 'number' },
      { key: 'recordedHours', label: 'Task Hours', type: 'number' },
      { key: 'pendingApprovals', label: 'Pending Approvals', type: 'number' },
    ];

    return {
      dateRange: {
        preset: dateWindow.preset,
        label: dateWindow.label,
        timezone: dateWindow.timezone,
      },
      summary: {
        totalDepartments: rows.length,
        totalMembers: rows.reduce((s, r) => s + r.memberCount, 0),
        totalTasks: rows.reduce((s, r) => s + r.totalTasks, 0),
        totalRecordedHours: Math.round(rows.reduce((s, r) => s + r.recordedHours, 0) * 10) / 10,
      },
      headers,
      rows: paginated.items,
      allRows: paginated.allSorted,
      pagination: paginated.pagination,
    };
  }

  /**
   * TAB 5: Project Reports (Progress, tasks, milestones, team/department contributions, est vs actual, client approval)
   */
  async getProjectAnalyticsReport(
    workspaceId: string,
    userId: string,
    filters: ReportFilterQueryDto = {},
    preResolvedScope?: ReportUserScope,
  ) {
    const scopeInfo = preResolvedScope || (await this.resolveUserReportScope(workspaceId, userId));
    const dateWindow = this.resolveDateWindow(filters, scopeInfo.workspaceTimezone);
    const now = new Date();
    const in14Days = new Date(now.getTime() + 14 * 86400_000);

    const projWhere: any = { workspaceId, deletedAt: null };
    if (!scopeInfo.isUnscopedAll && scopeInfo.userProjectIds.length > 0) {
      const allowed = new Set(scopeInfo.userProjectIds);
      projWhere.id = {
        in: filters.projectIds?.length
          ? filters.projectIds.filter((id) => allowed.has(id))
          : scopeInfo.userProjectIds,
      };
    } else if (filters.projectIds?.length) {
      projWhere.id = { in: filters.projectIds };
    }

    if (scopeInfo.boundary) {
      const reach = scopeInfo.boundary.projectIds;
      const wanted: string[] = projWhere.id?.in ?? Array.from(reach);
      projWhere.id = { in: wanted.filter((id) => reach.has(id)) };
    }

    let projects: any[] = [];
    try {
      projects = await this.db.project.findMany({
        where: projWhere,
        include: {
          owner: { select: { id: true, displayName: true } },
          members: {
            include: { user: { select: { id: true, displayName: true } } },
          },
          departments: {
            include: { department: { select: { id: true, name: true } } },
          },
          milestones: {
            select: { id: true, title: true, status: true, targetDate: true, progress: true },
          },
          clientApprovals: {
            select: { id: true, status: true, title: true },
          },
          projectClients: {
            where: { status: { in: ['ACTIVE', 'INVITED'] } },
            select: { id: true, status: true },
          },
          tasks: {
            where: { deletedAt: null, isArchived: false },
            include: {
              status: { select: { category: true } },
              assignments: { include: { user: { select: { id: true, displayName: true } } } },
              timeEntries: {
                where: { deletedAt: null, endedAt: { not: null }, approvalStatus: { not: 'REJECTED' } },
                select: {
                  taskId: true,
                  userId: true,
                  startedAt: true,
                  endedAt: true,
                  entryType: true,
                  approvalStatus: true,
                  isBillable: true,
                  durationSeconds: true,
                },
              },
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        projects = Array.from(this.devStore.projects.values()).filter(
          (p: any) => p.workspaceId === workspaceId && !p.deletedAt,
        );
      } else {
        throw err;
      }
    }

    const filtered = projects.filter((p) => {
      if (filters.search?.trim()) {
        const q = filters.search.trim().toLowerCase();
        if (
          !p.name.toLowerCase().includes(q) &&
          !(p.identifierPrefix || '').toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    const rows = filtered.map((p: any) => {
      const visibleTasks: any[] = this.within(scopeInfo, p.tasks || []);
      const projTasks = visibleTasks.filter((t: any) =>
        this.inDateWindow(t.createdAt, dateWindow),
      );
      const eligibleTasks = projTasks.filter((t: any) => t.status?.category !== 'CANCELLED');
      const completedTasks = eligibleTasks.filter((t: any) => t.status?.category === 'DONE');
      const pendingTasks = eligibleTasks.filter((t: any) => t.status?.category !== 'DONE');
      const overdueTasks = pendingTasks.filter(
        (t: any) => t.dueDate && new Date(t.dueDate) < now,
      );

      const milestones = p.milestones || [];
      const milestoneCompleted = milestones.filter(
        (m: any) => m.status === 'COMPLETED' || m.status === 'ACHIEVED',
      ).length;
      const milestoneProgressPct =
        milestones.length > 0 ? Math.round((milestoneCompleted / milestones.length) * 100) : null;

      const taskEstHours =
        Math.round(
          (projTasks.reduce((s: number, t: any) => s + (t.estimatedMinutes || 0), 0) / 60) * 10,
        ) / 10;
      const estimatedHours = p.estimatedHours ?? taskEstHours;
      const actualSeconds = projTasks.reduce(
        (s: number, t: any) => s + this.sumTaskTimeSeconds(t.timeEntries || []),
        0,
      );
      const actualHours = Math.round((actualSeconds / 3600) * 10) / 10;

      const upcomingDeadlines = pendingTasks
        .filter(
          (t: any) =>
            t.dueDate && new Date(t.dueDate) >= now && new Date(t.dueDate) <= in14Days,
        )
        .map((t: any) => ({
          taskId: t.id,
          taskKey: t.taskKey,
          title: t.title,
          dueDate: t.dueDate,
        }));

      // Member contributions
      const memberContrib = new Map<string, { name: string; total: number; completed: number }>();
      for (const t of eligibleTasks) {
        for (const a of t.assignments || []) {
          const entry = memberContrib.get(a.userId) || {
            name: a.user?.displayName || 'Member',
            total: 0,
            completed: 0,
          };
          entry.total++;
          if (t.status?.category === 'DONE') entry.completed++;
          memberContrib.set(a.userId, entry);
        }
      }

      const clientApprovals = p.clientApprovals || [];
      const awaitingClient = clientApprovals.filter(
        (c: any) => c.status === 'AWAITING_CLIENT_APPROVAL',
      ).length;
      const approvedClient = clientApprovals.filter((c: any) => c.status === 'APPROVED').length;
      const changesRequestedClient = clientApprovals.filter(
        (c: any) => c.status === 'CHANGES_REQUESTED' || c.status === 'REJECTED',
      ).length;
      const clientApprovalSummary =
        clientApprovals.length === 0
          ? p.projectClients?.length > 0
            ? 'No Requests Yet'
            : 'Internal Only'
          : awaitingClient > 0
            ? `Awaiting (${awaitingClient})`
            : changesRequestedClient > 0
              ? `Revision Requested (${changesRequestedClient})`
              : `Approved (${approvedClient})`;

      return {
        projectId: p.id,
        name: p.name,
        key: p.identifierPrefix,
        status: p.status,
        progressStatus: p.progressStatus || 'NOT_STARTED',
        progressCalculationMode: p.progressCalculationMode || 'AUTOMATIC',
        progress: Math.round(p.progress || 0),
        ownerName: p.owner?.displayName || 'Owner',
        totalTasks: eligibleTasks.length,
        completedTasks: completedTasks.length,
        pendingTasks: pendingTasks.length,
        overdueTasks: overdueTasks.length,
        teamMemberCount: p.members?.length || 0,
        departmentCount: p.departments?.length || 0,
        departments: (p.departments || []).map((pd: any) => pd.department?.name).filter(Boolean),
        milestoneTotal: milestones.length,
        milestoneCompleted,
        milestoneProgressPct,
        estimatedHours,
        actualHours,
        hoursVariance: Math.round((actualHours - estimatedHours) * 10) / 10,
        upcomingDeadlinesCount: upcomingDeadlines.length,
        upcomingDeadlines: upcomingDeadlines.slice(0, 5),
        memberContributions: Array.from(memberContrib.values()).slice(0, 5),
        clientApprovalStatus: clientApprovalSummary,
      };
    });

    const paginated = this.sortAndPaginate(
      rows,
      filters.sortBy || 'progress',
      filters.sortOrder || 'desc',
      filters.page,
      filters.pageSize,
    );

    const headers: ReportColumnHeader[] = [
      { key: 'key', label: 'Key', type: 'string' },
      { key: 'name', label: 'Project Name', type: 'string' },
      { key: 'status', label: 'Lifecycle Status', type: 'string' },
      { key: 'progressStatus', label: 'Health', type: 'string' },
      { key: 'progress', label: 'Progress %', type: 'number' },
      { key: 'totalTasks', label: 'Total Tasks', type: 'number' },
      { key: 'completedTasks', label: 'Completed', type: 'number' },
      { key: 'overdueTasks', label: 'Overdue', type: 'number' },
      { key: 'milestoneProgressPct', label: 'Milestones %', type: 'number' },
      { key: 'estimatedHours', label: 'Est. Hours', type: 'number' },
      { key: 'actualHours', label: 'Actual Hours', type: 'number' },
      { key: 'clientApprovalStatus', label: 'Client Sign-Off', type: 'string' },
    ];

    return {
      dateRange: {
        preset: dateWindow.preset,
        label: dateWindow.label,
        timezone: dateWindow.timezone,
      },
      summary: {
        totalProjects: rows.length,
        activeProjects: rows.filter((r) => r.status === 'ACTIVE').length,
        completedProjects: rows.filter((r) => r.status === 'COMPLETED').length,
        avgProgressPct:
          rows.length > 0
            ? Math.round(rows.reduce((s, r) => s + r.progress, 0) / rows.length)
            : 0,
        totalOverdueTasks: rows.reduce((s, r) => s + r.overdueTasks, 0),
        totalActualHours: Math.round(rows.reduce((s, r) => s + r.actualHours, 0) * 10) / 10,
      },
      headers,
      rows: paginated.items,
      allRows: paginated.allSorted,
      pagination: paginated.pagination,
    };
  }

  private async getScopedTimeEntries(
    workspaceId: string,
    scopeInfo: ReportUserScope,
    filters: Partial<ReportFilterQueryDto>,
    dateWindow?: { startDate: Date | null; endDate: Date | null },
  ) {
    const andConditions: any[] = [];
    const where: any = {
      workspaceId,
      deletedAt: null,
      endedAt: { not: null },
      approvalStatus: { not: 'REJECTED' },
      task: { deletedAt: null },
    };

    if (!scopeInfo.isUnscopedAll) {
      if (scopeInfo.scope === PermissionScope.OWN || scopeInfo.scope === PermissionScope.ASSIGNED) {
        andConditions.push({ userId: { in: scopeInfo.teamUserIds } });
      } else if (
        scopeInfo.scope === PermissionScope.DEPARTMENT ||
        scopeInfo.scope === PermissionScope.TEAM
      ) {
        andConditions.push({
          OR: [
            { userId: { in: scopeInfo.teamUserIds } },
            { task: { departmentId: { in: scopeInfo.userDepartmentIds } } },
          ],
        });
      } else if (scopeInfo.scope === PermissionScope.SELECTED_PROJECTS) {
        andConditions.push({ task: { deletedAt: null, projectId: { in: scopeInfo.userProjectIds } } });
      }
    }

    if (filters.employeeIds?.length) andConditions.push({ userId: { in: filters.employeeIds } });
    if (filters.projectIds?.length) andConditions.push({ task: { projectId: { in: filters.projectIds } } });
    if (filters.departmentIds?.length) {
      andConditions.push({
        task: {
          OR: [
            { departmentId: { in: filters.departmentIds } },
            { departments: { some: { departmentId: { in: filters.departmentIds } } } },
          ],
        },
      });
    }
    if (filters.billableOnly) where.isBillable = true;
    if (filters.entryType) where.entryType = filters.entryType;
    if (dateWindow?.startDate || dateWindow?.endDate) {
      where.startedAt = {
        ...(dateWindow.startDate ? { gte: dateWindow.startDate } : {}),
        ...(dateWindow.endDate ? { lt: dateWindow.endDate } : {}),
      };
    }
    if (andConditions.length > 0) where.AND = andConditions;

    try {
      const entries = await this.db.timeEntry.findMany({
        where,
        include: {
          user: { select: { id: true, displayName: true, email: true } },
          task: {
            select: {
              id: true,
              taskKey: true,
              title: true,
              estimatedMinutes: true,
              projectId: true,
              departmentId: true,
              project: { select: { id: true, name: true, identifierPrefix: true } },
              department: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: { startedAt: 'desc' },
        take: reportLimits.insightTasks(),
      });
      return entries.filter((e) => !e.task || this.within(scopeInfo, [e.task]).length > 0);
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) return [];
      throw err;
    }
  }

  /**
   * TAB 6: Time Log Reports (Strictly separate from HR Attendance hours!)
   */
  async getTimeLogAnalyticsReport(
    workspaceId: string,
    userId: string,
    filters: ReportFilterQueryDto = {},
  ) {
    const scopeInfo = await this.resolveUserReportScope(workspaceId, userId);
    const dateWindow = this.resolveDateWindow(filters, scopeInfo.workspaceTimezone);
    const entries = await this.getScopedTimeEntries(workspaceId, scopeInfo, filters, dateWindow);

    // Compute deduplicated cumulative duration per task using sumTaskTimeSeconds
    const entriesByTask = new Map<string, any[]>();
    for (const e of entries) {
      const list = entriesByTask.get(e.taskId);
      if (list) list.push(e);
      else entriesByTask.set(e.taskId, [e]);
    }
    const taskTotals = new Map<string, number>();
    for (const [taskId, list] of entriesByTask.entries()) {
      taskTotals.set(taskId, this.sumTaskTimeSeconds(list));
    }

    let mappedRows = entries.map((e: any) => {
      const recordedMinutes = Math.round((e.durationSeconds || 0) / 60);
      const approvedMinutes = e.approvalStatus === 'APPROVED' ? recordedMinutes : 0;
      const estimatedMinutes = e.task?.estimatedMinutes || 0;
      const cumulativeTaskMins = Math.round((taskTotals.get(e.taskId) || 0) / 60);
      const exceedsEstimate = estimatedMinutes > 0 && cumulativeTaskMins > estimatedMinutes;

      return {
        entryId: e.id,
        employeeId: e.userId,
        employeeName: e.user?.displayName || 'Member',
        taskId: e.taskId,
        taskKey: e.task?.taskKey || 'TASK',
        taskTitle: e.task?.title || 'Task',
        project: e.task?.project?.name || 'No Project',
        department: e.task?.department?.name || 'Unassigned',
        estimatedMinutes,
        recordedMinutes,
        recordedHours: Math.round((recordedMinutes / 60) * 100) / 100,
        approvedMinutes,
        entryType: e.entryType || 'MANUAL',
        approvalStatus: e.approvalStatus || 'APPROVED',
        isBillable: Boolean(e.isBillable),
        startedAt: e.startedAt ? new Date(e.startedAt).toISOString() : null,
        endedAt: e.endedAt ? new Date(e.endedAt).toISOString() : null,
        exceedsEstimate,
        overageMinutes: exceedsEstimate ? cumulativeTaskMins - estimatedMinutes : 0,
        description: e.description || '',
      };
    });

    if (filters.exceedsEstimateOnly) {
      mappedRows = mappedRows.filter((r) => r.exceedsEstimate);
    }
    if (filters.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      mappedRows = mappedRows.filter(
        (r) =>
          r.employeeName.toLowerCase().includes(q) ||
          r.taskTitle.toLowerCase().includes(q) ||
          r.taskKey.toLowerCase().includes(q) ||
          r.project.toLowerCase().includes(q),
      );
    }

    const visibleEntryIds = new Set(mappedRows.map((r) => r.entryId));
    const filteredEntries = entries.filter((e: any) => visibleEntryIds.has(e.id));
    const totalRecordedSeconds = this.sumTaskTimeSeconds(filteredEntries);
    const totalApprovedSeconds = this.sumTaskTimeSeconds(
      filteredEntries.filter((e: any) => e.approvalStatus === 'APPROVED'),
    );
    const pendingApprovalSeconds = this.sumTaskTimeSeconds(
      filteredEntries.filter((e: any) => e.approvalStatus === 'PENDING_APPROVAL'),
    );
    const autoSeconds = this.sumTaskTimeSeconds(
      filteredEntries.filter((e: any) => (e.entryType || 'MANUAL') === 'AUTO'),
    );
    const timerSeconds = this.sumTaskTimeSeconds(
      filteredEntries.filter((e: any) => (e.entryType || 'MANUAL') === 'TIMER'),
    );
    const manualSeconds = this.sumTaskTimeSeconds(
      filteredEntries.filter((e: any) => (e.entryType || 'MANUAL') === 'MANUAL'),
    );

    const paginated = this.sortAndPaginate(
      mappedRows,
      filters.sortBy || 'startedAt',
      filters.sortOrder || 'desc',
      filters.page,
      filters.pageSize,
    );

    const headers: ReportColumnHeader[] = [
      { key: 'employeeName', label: 'Employee', type: 'string' },
      { key: 'taskKey', label: 'Task Key', type: 'string' },
      { key: 'taskTitle', label: 'Task', type: 'string' },
      { key: 'project', label: 'Project', type: 'string' },
      { key: 'department', label: 'Department', type: 'string' },
      { key: 'entryType', label: 'Type', type: 'string' },
      { key: 'estimatedMinutes', label: 'Est. Mins', type: 'number' },
      { key: 'recordedMinutes', label: 'Recorded Mins', type: 'number' },
      { key: 'approvedMinutes', label: 'Approved Mins', type: 'number' },
      { key: 'approvalStatus', label: 'Approval', type: 'string' },
      { key: 'exceedsEstimate', label: 'Over Estimate', type: 'boolean' },
      { key: 'startedAt', label: 'Started At', type: 'date' },
    ];

    return {
      attendanceIsolated: true,
      note: 'Includes strictly task time tracking entries (AUTO, TIMER, MANUAL). Separated from HR attendance & shift hours.',
      dateRange: {
        preset: dateWindow.preset,
        label: dateWindow.label,
        timezone: dateWindow.timezone,
      },
      summary: {
        totalEntries: mappedRows.length,
        totalRecordedHours: Math.round((totalRecordedSeconds / 3600) * 10) / 10,
        totalApprovedHours: Math.round((totalApprovedSeconds / 3600) * 10) / 10,
        pendingApprovalHours: Math.round((pendingApprovalSeconds / 3600) * 10) / 10,
        autoHours: Math.round((autoSeconds / 3600) * 10) / 10,
        timerHours: Math.round((timerSeconds / 3600) * 10) / 10,
        manualHours: Math.round((manualSeconds / 3600) * 10) / 10,
        entriesExceedingEstimate: mappedRows.filter((r) => r.exceedsEstimate).length,
      },
      headers,
      rows: paginated.items,
      allRows: paginated.allSorted,
      pagination: paginated.pagination,
    };
  }

  /**
   * TAB 7: Approval Reports
   */
  async getApprovalAnalyticsReport(
    workspaceId: string,
    userId: string,
    filters: ReportFilterQueryDto = {},
  ) {
    const scopeInfo = await this.resolveUserReportScope(workspaceId, userId);
    const dateWindow = this.resolveDateWindow(filters, scopeInfo.workspaceTimezone);
    const now = new Date();

    // Idea reviews are reported inside the Ideas module, which applies idea visibility
    const andConditions: any[] = [];
    const where: any = { workspaceId, module: { not: 'IDEA' } };
    if (!scopeInfo.isUnscopedAll) {
      andConditions.push({
        OR: [
          { requestedById: { in: scopeInfo.teamUserIds } },
          { decisions: { some: { approverId: { in: scopeInfo.teamUserIds } } } },
        ],
      });
    }
    if (filters.approvalStatuses?.length) where.status = { in: filters.approvalStatuses };
    if (filters.module && filters.module !== 'IDEA') where.module = filters.module;
    if (filters.projectIds?.length) where.projectId = { in: filters.projectIds };
    if (filters.departmentIds?.length) where.departmentId = { in: filters.departmentIds };
    if (filters.employeeIds?.length) andConditions.push({ requestedById: { in: filters.employeeIds } });
    if (dateWindow.startDate || dateWindow.endDate) {
      where.requestedAt = {
        ...(dateWindow.startDate ? { gte: dateWindow.startDate } : {}),
        ...(dateWindow.endDate ? { lt: dateWindow.endDate } : {}),
      };
    }
    if (andConditions.length > 0) where.AND = andConditions;

    let requests: any[] = [];
    try {
      requests = await this.db.approvalRequest.findMany({
        where,
        include: {
          requester: { select: { id: true, displayName: true } },
          workflow: { select: { id: true, name: true } },
          task: {
            select: {
              id: true,
              projectId: true,
              taskKey: true,
              title: true,
              project: { select: { name: true } },
              department: { select: { name: true } },
            },
          },
          decisions: {
            include: { approver: { select: { id: true, displayName: true } } },
            orderBy: { decidedAt: 'desc' },
          },
        },
        orderBy: { requestedAt: 'desc' },
        take: reportLimits.insightTasks(),
      });
      requests = requests.filter(
        (r) => this.within(scopeInfo, [{ id: r.taskId ?? undefined, projectId: r.projectId ?? r.task?.projectId ?? null }]).length > 0,
      );
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        requests = [];
      } else {
        throw err;
      }
    }

    const mappedRows = requests
      .map((req: any) => {
        const lastDecision = req.decisions?.[0];
        const turnaroundHours =
          req.resolvedAt && req.requestedAt
            ? Math.round(
              ((new Date(req.resolvedAt).getTime() - new Date(req.requestedAt).getTime()) /
                3600_000) *
              10,
            ) / 10
            : null;
        const isOverdue =
          (req.status === 'PENDING' || req.status === 'IN_REVIEW') &&
          ((req.dueAt && new Date(req.dueAt) < now) || Boolean(req.isOverdue));

        return {
          requestId: req.id,
          shortId: req.id.slice(0, 8),
          title: req.title || req.task?.title || 'Approval Request',
          taskKey: req.task?.taskKey || '-',
          module: req.module || 'TASK',
          workflowName: req.workflow?.name || 'Default Rule',
          project: req.task?.project?.name || '-',
          department: req.task?.department?.name || '-',
          requester: req.requester?.displayName || 'Requester',
          status: req.status,
          stage: `${req.currentStage}/${req.totalStages}`,
          priority: req.priority,
          decisionsCount: (req.decisions || []).length,
          lastApprover: lastDecision?.approver?.displayName || '-',
          turnaroundHours,
          isOverdue,
          requestedAt: new Date(req.requestedAt).toISOString().split('T')[0],
          resolvedAt: req.resolvedAt ? new Date(req.resolvedAt).toISOString().split('T')[0] : '-',
        };
      })
      .filter((r) => {
        if (!filters.search?.trim()) return true;
        const q = filters.search.trim().toLowerCase();
        return (
          r.title.toLowerCase().includes(q) ||
          r.taskKey.toLowerCase().includes(q) ||
          r.requester.toLowerCase().includes(q)
        );
      });

    const resolvedRows = mappedRows.filter((r) => r.turnaroundHours !== null);
    const approvedCount = mappedRows.filter((r) => r.status === 'APPROVED').length;
    const avgTurnaroundHours =
      resolvedRows.length > 0
        ? Math.round(
          (resolvedRows.reduce((s, r) => s + (r.turnaroundHours ?? 0), 0) / resolvedRows.length) * 10,
        ) / 10
        : null;

    const paginated = this.sortAndPaginate(
      mappedRows,
      filters.sortBy || 'requestedAt',
      filters.sortOrder || 'desc',
      filters.page,
      filters.pageSize,
    );

    const headers: ReportColumnHeader[] = [
      { key: 'shortId', label: 'ID', type: 'string' },
      { key: 'title', label: 'Title', type: 'string' },
      { key: 'module', label: 'Module', type: 'string' },
      { key: 'workflowName', label: 'Workflow', type: 'string' },
      { key: 'requester', label: 'Requester', type: 'string' },
      { key: 'status', label: 'Status', type: 'string' },
      { key: 'stage', label: 'Stage', type: 'string' },
      { key: 'lastApprover', label: 'Last Reviewer', type: 'string' },
      { key: 'turnaroundHours', label: 'Turnaround (Hrs)', type: 'number' },
      { key: 'requestedAt', label: 'Requested Date', type: 'date' },
    ];

    return {
      dateRange: {
        preset: dateWindow.preset,
        label: dateWindow.label,
        timezone: dateWindow.timezone,
      },
      summary: {
        totalRequests: mappedRows.length,
        pendingCount: mappedRows.filter(
          (r) => r.status === 'PENDING' || r.status === 'IN_REVIEW',
        ).length,
        approvedCount,
        changesRequestedCount: mappedRows.filter((r) => r.status === 'CHANGES_REQUESTED').length,
        rejectedCount: mappedRows.filter((r) => r.status === 'REJECTED').length,
        overdueCount: mappedRows.filter((r) => r.isOverdue).length,
        approvalRatePct:
          resolvedRows.length > 0 ? Math.round((approvedCount / resolvedRows.length) * 1000) / 10 : null,
        avgTurnaroundHours,
      },
      headers,
      rows: paginated.items,
      allRows: paginated.allSorted,
      pagination: paginated.pagination,
    };
  }
}
