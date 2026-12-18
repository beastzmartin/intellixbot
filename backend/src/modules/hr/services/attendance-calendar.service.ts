import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { dec, roundDec } from '../../../common/utils/decimal.util';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { formatDateKeyInTz, resolveTimeZone } from '../../hrms/domain/workforce-calculator';
import {
  addDaysToDateKey,
  NormalizedEmployeeContext,
  parseDateKeyUtc,
  resolveScheduleForEmployeeOnDate,
} from '../domain/attendance-command-center.domain';
import {
  buildDailyTimelineSegments,
  buildEmployeeCalendarCsv,
  buildMatrixCalendarCsv,
  buildYearlyHeatmap,
  CALENDAR_DISPLAY_MODES,
  CalendarDayCell,
  CalendarPeriodSummary,
  CalendarScheduleOverlay,
  deriveCalendarDayCell,
  enumerateDateKeys,
  matchesCalendarCellFilters,
  summarizeEmployeeCalendarPeriod,
} from '../domain/attendance-calendar.domain';
import {
  AttendanceCalendarQueryDto,
  AttendanceDayDetailQueryDto,
  SaveAttendanceCalendarViewDto,
  UpdateAttendanceCalendarPreferencesDto,
} from '../dto/attendance-calendar.dto';
import {
  AttendanceCommandCenterService,
  ScopedWorkspaceContext,
} from './attendance-command-center.service';
import { AttendancePoliciesService } from './attendance-policies.service';

const MAX_CALENDAR_RANGE_DAYS = 367;
const MAX_MATRIX_CELL_FILTER_SCAN = 500;
const MAX_EXPORT_EMPLOYEES = 2000;

@Injectable()
export class AttendanceCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly commandCenter: AttendanceCommandCenterService,
    @Optional() private readonly policies?: AttendancePoliciesService,
    @Optional() private readonly entitlements?: EntitlementsService,
  ) {}

  private resolveCalendarRange(
    query: AttendanceCalendarQueryDto | undefined,
    timezone: string,
    defaultView: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'CUSTOM' = 'MONTHLY',
  ): {
    view: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'CUSTOM';
    fromKey: string;
    toKey: string;
    anchorDateKey: string;
    todayKey: string;
    year: number;
    month: number;
    dateKeys: string[];
  } {
    const todayKey = formatDateKeyInTz(new Date(), timezone);
    const hasCustomBounds = Boolean(query?.startDate || query?.endDate);
    const view = query?.view || (hasCustomBounds ? 'CUSTOM' : defaultView);

    const anchorYear = query?.year || Number((query?.date || query?.startDate || todayKey).slice(0, 4));
    const anchorMonth = query?.month || Number((query?.date || query?.startDate || todayKey).slice(5, 7));

    let fromKey = todayKey;
    let toKey = todayKey;
    let anchorDateKey = query?.date || todayKey;

    if (query?.year && query?.month && view === 'MONTHLY' && !hasCustomBounds) {
      const mStr = String(anchorMonth).padStart(2, '0');
      const lastDay = new Date(Date.UTC(anchorYear, anchorMonth, 0)).getUTCDate();
      fromKey = `${anchorYear}-${mStr}-01`;
      toKey = `${anchorYear}-${mStr}-${String(lastDay).padStart(2, '0')}`;
      anchorDateKey = fromKey;
    } else if (view === 'DAILY') {
      anchorDateKey = query?.date || query?.startDate || todayKey;
      fromKey = anchorDateKey;
      toKey = anchorDateKey;
    } else if (view === 'WEEKLY') {
      anchorDateKey = query?.date || query?.startDate || todayKey;
      const d = parseDateKeyUtc(anchorDateKey);
      const isoDay = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
      fromKey = addDaysToDateKey(anchorDateKey, -(isoDay - 1));
      toKey = addDaysToDateKey(fromKey, 6);
    } else if (view === 'YEARLY') {
      fromKey = `${anchorYear}-01-01`;
      toKey = `${anchorYear}-12-31`;
      anchorDateKey = `${anchorYear}-${todayKey.slice(5, 10)}`;
    } else if (view === 'CUSTOM' || hasCustomBounds) {
      fromKey = query?.startDate || query?.date || todayKey;
      toKey = query?.endDate || query?.startDate || query?.date || todayKey;
      anchorDateKey = fromKey;
    } else {
      // MONTHLY default
      const targetKey = query?.date || todayKey;
      const y = Number(targetKey.slice(0, 4));
      const m = Number(targetKey.slice(5, 7));
      const mStr = String(m).padStart(2, '0');
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      fromKey = `${y}-${mStr}-01`;
      toKey = `${y}-${mStr}-${String(lastDay).padStart(2, '0')}`;
      anchorDateKey = targetKey;
    }

    if (fromKey > toKey) {
      throw new BadRequestException({
        code: 'INVALID_DATE_RANGE',
        message: 'startDate cannot be after endDate.',
      });
    }

    const dateKeys = enumerateDateKeys(fromKey, toKey, MAX_CALENDAR_RANGE_DAYS + 2);
    if (dateKeys.length > MAX_CALENDAR_RANGE_DAYS) {
      throw new BadRequestException({
        code: 'DATE_RANGE_TOO_LARGE',
        message: `Selected calendar range exceeds maximum window of ${MAX_CALENDAR_RANGE_DAYS} days.`,
      });
    }

    return {
      view,
      fromKey,
      toKey,
      anchorDateKey,
      todayKey,
      year: Number(fromKey.slice(0, 4)),
      month: Number(fromKey.slice(5, 7)),
      dateKeys,
    };
  }

  private async resolveTargetSingleEmployee(
    ctx: ScopedWorkspaceContext,
    requestedEmployeeId?: string,
  ): Promise<{
    employee: NormalizedEmployeeContext;
    policyMeta: { policyId: string | null; policyName: string | null };
    branchTimezone: string;
  }> {
    if (requestedEmployeeId) {
      const targetEmp = await this.prisma.employee
        ?.findFirst?.({
          where: { id: requestedEmployeeId, workspaceId: ctx.workspaceId, deletedAt: null },
          include: {
            department: { select: { id: true, name: true } },
            branch: { select: { id: true, name: true, timezone: true } },
            team: { select: { id: true, name: true } },
            primaryManagerEmployee: { select: { id: true, fullName: true } },
          },
        })
        .catch(() => null);
      if (!targetEmp) {
        throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found in workspace.' });
      }
      if (ctx.visibleEmployeeIds !== null && !ctx.visibleEmployeeIds.includes(targetEmp.id)) {
        throw new ForbiddenException({
          code: 'FILTER_SCOPE_FORBIDDEN',
          message: 'Requested employee calendar is outside your authorized attendance scope.',
        });
      }
      if (
        ctx.visibleUserIds !== null &&
        (!targetEmp.userId || !ctx.visibleUserIds.includes(targetEmp.userId)) &&
        (!ctx.visibleEmployeeIds || !ctx.visibleEmployeeIds.includes(targetEmp.id))
      ) {
        throw new ForbiddenException({
          code: 'FILTER_SCOPE_FORBIDDEN',
          message: 'Requested employee calendar is outside your authorized attendance scope.',
        });
      }

      const { employeeMap, policyByEmp } = await this.commandCenter.loadEmployeesForFilterContext(ctx, {
        employeeId: requestedEmployeeId,
      });
      const norm = employeeMap.get(requestedEmployeeId) || {
        id: targetEmp.id,
        userId: targetEmp.userId ?? null,
        employeeCode: targetEmp.employeeCode ?? null,
        fullName: targetEmp.fullName || targetEmp.employeeCode || 'Employee',
        firstName: targetEmp.firstName ?? null,
        lastName: targetEmp.lastName ?? null,
        avatarUrl: targetEmp.avatarUrl ?? null,
        designation: targetEmp.designation ?? null,
        employmentType: targetEmp.employmentType || 'FULL_TIME',
        workMode: targetEmp.workMode ?? null,
        workLocation: targetEmp.workLocation ?? null,
        status: targetEmp.status || 'ACTIVE',
        joiningDate: targetEmp.joiningDate ?? null,
        exitDate: targetEmp.exitDate ?? null,
        departmentId: targetEmp.departmentId ?? null,
        departmentName: targetEmp.department?.name ?? null,
        branchId: targetEmp.branchId ?? null,
        branchName: targetEmp.branch?.name ?? null,
        teamId: targetEmp.teamId ?? null,
        teamName: targetEmp.team?.name ?? null,
        primaryManagerEmployeeId: targetEmp.primaryManagerEmployeeId ?? null,
        reportingManagerId: targetEmp.reportingManagerId ?? null,
        managerName: targetEmp.primaryManagerEmployee?.fullName ?? null,
      };
      return {
        employee: norm,
        policyMeta: policyByEmp.get(norm.id) || { policyId: null, policyName: null },
        branchTimezone: resolveTimeZone(targetEmp.branch?.timezone || ctx.timezone),
      };
    }

    const { scopedEmployees, policyByEmp } = await this.commandCenter.loadEmployeesForFilterContext(ctx, undefined);
    const chosen =
      (ctx.ownEmployee && scopedEmployees.find((e) => e.id === ctx.ownEmployee.id)) ||
      scopedEmployees[0];
    if (!chosen) {
      throw new NotFoundException({
        code: 'EMPLOYEE_NOT_FOUND',
        message: 'No employee profile found within your authorized workspace scope.',
      });
    }
    const branchTz =
      (ctx.ownEmployee?.id === chosen.id && ctx.ownEmployee?.branch?.timezone) || ctx.timezone;
    return {
      employee: chosen,
      policyMeta: policyByEmp.get(chosen.id) || { policyId: null, policyName: null },
      branchTimezone: resolveTimeZone(branchTz),
    };
  }

  private async loadCalendarDatasetForEmployees(
    ctx: ScopedWorkspaceContext,
    employees: NormalizedEmployeeContext[],
    fromKey: string,
    toKey: string,
    todayKey: string,
  ) {
    const empIds = employees.map((e) => e.id);
    const fromUtc = parseDateKeyUtc(fromKey);
    const toUtc = parseDateKeyUtc(toKey);
    const toEndUtc = new Date(toUtc.getTime() + 86_399_999);

    const periodKeys = Array.from(
      new Set(enumerateDateKeys(fromKey, toKey, MAX_CALENDAR_RANGE_DAYS + 2).map((dk) => dk.slice(0, 7))),
    );

    const scheduleCtx = await this.commandCenter.loadScheduleContextRange(ctx.workspaceId, fromKey, toKey);

    if (empIds.length === 0) {
      return {
        scheduleCtx,
        recordsByEmpDate: new Map<string, any>(),
        openSessionsByEmp: new Map<string, any[]>(),
        leavesByEmpDate: new Map<string, any[]>(),
        requestsByEmpDate: new Map<string, any[]>(),
        reviewsByEmpDate: new Map<string, any[]>(),
        offlineByEmpDate: new Map<string, number>(),
        periodByKey: new Map<string, any>(),
        retroRecordIds: new Set<string>(),
      };
    }

    const includesToday = todayKey >= fromKey && todayKey <= toKey;
    const lookbackSessionStart = new Date(parseDateKeyUtc(todayKey).getTime() - 36 * 3600_000);

    const [
      records,
      openSessions,
      leaves,
      workforceRequests,
      reviews,
      offlinePunches,
      periods,
      retroAdjustments,
    ] = await Promise.all([
      this.prisma.attendanceRecord?.findMany?.({
        where: {
          workspaceId: ctx.workspaceId,
          employeeId: { in: empIds },
          date: { gte: fromUtc, lte: toUtc },
        },
        include: { sessions: { orderBy: { startedAt: 'asc' } } },
      }) ?? Promise.resolve([]),
      includesToday && (this.prisma as any).attendanceSession?.findMany
        ? (this.prisma as any).attendanceSession
            .findMany({
              where: {
                workspaceId: ctx.workspaceId,
                employeeId: { in: empIds },
                endedAt: null,
                startedAt: { gte: lookbackSessionStart },
              },
              orderBy: { startedAt: 'asc' },
            })
            .catch(() => [])
        : Promise.resolve([]),
      this.prisma.leaveRequest?.findMany?.({
        where: {
          workspaceId: ctx.workspaceId,
          employeeId: { in: empIds },
          status: { in: ['APPROVED', 'PENDING'] },
          startDate: { lte: toEndUtc },
          endDate: { gte: fromUtc },
        },
        include: {
          leaveTypeConfig: { select: { id: true, name: true, code: true, isPaid: true } },
        },
      }) ?? Promise.resolve([]),
      this.prisma.hrmsWorkforceRequest?.findMany?.({
        where: {
          workspaceId: ctx.workspaceId,
          employeeId: { in: empIds },
          status: { in: ['APPROVED', 'PENDING'] },
          requestType: {
            in: [
              'ATTENDANCE_REGULARIZATION',
              'WORK_FROM_HOME',
              'ON_DUTY',
              'OVERTIME',
              'COMP_OFF',
              'SHIFT_EXCHANGE',
              'SHIFT_REPLACEMENT',
              'SHIFT_CHANGE',
              'EMERGENCY_SHIFT_CHANGE',
              'POLICY_EXCEPTION',
            ],
          },
          targetDate: { lte: toEndUtc },
          OR: [{ endDate: { gte: fromUtc } }, { endDate: null, targetDate: { gte: fromUtc } }],
        },
        orderBy: { createdAt: 'desc' },
      }) ?? Promise.resolve([]),
      (this.prisma as any).attendanceVerificationReview?.findMany
        ? (this.prisma as any).attendanceVerificationReview
            .findMany({
              where: {
                workspaceId: ctx.workspaceId,
                employeeId: { in: empIds },
                dateKey: { gte: fromKey, lte: toKey },
              },
            })
            .catch(() => [])
        : Promise.resolve([]),
      (this.prisma as any).attendancePunchEvent?.findMany
        ? (this.prisma as any).attendancePunchEvent
            .findMany({
              where: {
                workspaceId: ctx.workspaceId,
                employeeId: { in: empIds },
                dateKey: { gte: fromKey, lte: toKey },
                isOffline: true,
                conflictStatus: 'PENDING_OFFLINE_REVIEW',
              },
              select: { employeeId: true, dateKey: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      (this.prisma as any).hrmsAttendancePeriod?.findMany
        ? (this.prisma as any).hrmsAttendancePeriod
            .findMany({
              where: {
                workspaceId: ctx.workspaceId,
                periodKey: { in: periodKeys },
              },
              select: {
                id: true,
                periodKey: true,
                status: true,
                version: true,
                lockedAt: true,
                approvedAt: true,
                submittedAt: true,
                reopenedAt: true,
                openDiscrepancyCount: true,
                pendingLeaveCount: true,
                pendingWorkforceRequestCount: true,
                snapshotHash: true,
              },
            })
            .catch(() => [])
        : Promise.resolve([]),
      (this.prisma as any).hrmsPayrollRetroAdjustment?.findMany
        ? (this.prisma as any).hrmsPayrollRetroAdjustment
            .findMany({
              where: {
                workspaceId: ctx.workspaceId,
                employeeId: { in: empIds },
                targetPeriodKey: { in: periodKeys },
              },
              select: { id: true, employeeId: true, attendanceRecordId: true, targetPeriodKey: true, status: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const recordsByEmpDate = new Map<string, any>();
    for (const r of records || []) {
      const dk = r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10);
      recordsByEmpDate.set(`${r.employeeId}:${dk}`, r);
    }

    const openSessionsByEmp = new Map<string, any[]>();
    for (const s of openSessions || []) {
      const list = openSessionsByEmp.get(s.employeeId) || [];
      list.push(s);
      openSessionsByEmp.set(s.employeeId, list);
    }

    const leavesByEmpDate = new Map<string, any[]>();
    for (const l of leaves || []) {
      const sKey = l.startDate instanceof Date ? l.startDate.toISOString().slice(0, 10) : String(l.startDate).slice(0, 10);
      const eKey = l.endDate instanceof Date ? l.endDate.toISOString().slice(0, 10) : String(l.endDate).slice(0, 10);
      const boundedStart = sKey < fromKey ? fromKey : sKey;
      const boundedEnd = eKey > toKey ? toKey : eKey;
      for (const dk of enumerateDateKeys(boundedStart, boundedEnd, MAX_CALENDAR_RANGE_DAYS + 2)) {
        const key = `${l.employeeId}:${dk}`;
        const list = leavesByEmpDate.get(key) || [];
        list.push(l);
        leavesByEmpDate.set(key, list);
      }
    }

    const requestsByEmpDate = new Map<string, any[]>();
    for (const req of workforceRequests || []) {
      if (!req.targetDate) continue;
      const sKey = req.targetDate instanceof Date ? req.targetDate.toISOString().slice(0, 10) : String(req.targetDate).slice(0, 10);
      const eKey = req.endDate
        ? req.endDate instanceof Date
          ? req.endDate.toISOString().slice(0, 10)
          : String(req.endDate).slice(0, 10)
        : sKey;
      const boundedStart = sKey < fromKey ? fromKey : sKey;
      const boundedEnd = eKey > toKey ? toKey : eKey;
      for (const dk of enumerateDateKeys(boundedStart, boundedEnd, MAX_CALENDAR_RANGE_DAYS + 2)) {
        const key = `${req.employeeId}:${dk}`;
        const list = requestsByEmpDate.get(key) || [];
        list.push(req);
        requestsByEmpDate.set(key, list);
      }
    }

    const reviewsByEmpDate = new Map<string, any[]>();
    for (const rev of reviews || []) {
      const key = `${rev.employeeId}:${rev.dateKey}`;
      const list = reviewsByEmpDate.get(key) || [];
      list.push(rev);
      reviewsByEmpDate.set(key, list);
    }

    const offlineByEmpDate = new Map<string, number>();
    for (const op of offlinePunches || []) {
      const key = `${op.employeeId}:${op.dateKey}`;
      offlineByEmpDate.set(key, (offlineByEmpDate.get(key) || 0) + 1);
    }

    const periodByKey = new Map<string, any>();
    for (const p of periods || []) {
      periodByKey.set(p.periodKey, p);
    }

    const retroRecordIds = new Set<string>();
    for (const ra of retroAdjustments || []) {
      if (ra.attendanceRecordId) retroRecordIds.add(ra.attendanceRecordId);
    }

    return {
      scheduleCtx,
      recordsByEmpDate,
      openSessionsByEmp,
      leavesByEmpDate,
      requestsByEmpDate,
      reviewsByEmpDate,
      offlineByEmpDate,
      periodByKey,
      retroRecordIds,
    };
  }

  private buildScheduleOverlay(
    emp: NormalizedEmployeeContext,
    dateKey: string,
    timezone: string,
    ctx: ScopedWorkspaceContext,
    scheduleCtx: any,
  ): { overlay: CalendarScheduleOverlay; rawShift: any } {
    const rosterEntry = scheduleCtx.rosterByEmpDate.get(`${emp.id}:${dateKey}`) || null;
    const baseSched = resolveScheduleForEmployeeOnDate({
      employee: emp,
      dateKey,
      timezone,
      wsSettings: ctx.wsSettings,
      rosterEntry,
      assignments: scheduleCtx.assignments,
      defaultShift: scheduleCtx.defaultShift,
      shiftById: scheduleCtx.shiftById,
      holidays: scheduleCtx.holidays,
    });

    const rawShift = baseSched.shift.id ? scheduleCtx.shiftById.get(baseSched.shift.id) || null : null;
    const matchingHoliday = scheduleCtx.holidays.find(
      (h: any) =>
        h.dateKey === dateKey &&
        !h.isOptional &&
        (!h.branchId || h.branchId === emp.branchId) &&
        (!h.departmentId || h.departmentId === emp.departmentId),
    );
    const splitConfigs = Array.isArray(rawShift?.splitSegments) ? rawShift.splitSegments : undefined;

    return {
      rawShift,
      overlay: {
        ...baseSched,
        shift: {
          ...baseSched.shift,
          splitSegments: splitConfigs
            ? splitConfigs.map((seg: any, idx: number) => ({
                index: idx,
                id: seg.id || seg.key || `seg_${idx + 1}`,
                label: seg.label || seg.name || `Segment ${idx + 1}`,
                startTime: seg.startTime,
                endTime: seg.endTime,
                isPaid: seg.isPaid !== false,
                isOptional: seg.isOptional !== undefined ? Boolean(seg.isOptional) : seg.required === false,
              }))
            : undefined,
        },
        shiftVersion: rawShift?.currentVersion ?? null,
        holidayName: matchingHoliday?.name ?? null,
        hasRosterOverride: Boolean(rosterEntry && rosterEntry.publishState !== 'DRAFT'),
        rosterDayType: rosterEntry?.dayType ?? rosterEntry?.status ?? null,
      },
    };
  }

  private assembleCellsForEmployee(
    ctx: ScopedWorkspaceContext,
    emp: NormalizedEmployeeContext,
    empTz: string,
    dateKeys: string[],
    todayKey: string,
    policyMeta: { policyId: string | null; policyName: string | null },
    dataset: Awaited<ReturnType<AttendanceCalendarService['loadCalendarDatasetForEmployees']>>,
  ): CalendarDayCell[] {
    const openSessions = dataset.openSessionsByEmp.get(emp.id) || [];
    const cells: CalendarDayCell[] = [];

    for (const dk of dateKeys) {
      const k = `${emp.id}:${dk}`;
      const record = dataset.recordsByEmpDate.get(k) || null;
      const leaves = dataset.leavesByEmpDate.get(k) || [];
      const workforceRequests = dataset.requestsByEmpDate.get(k) || [];
      const reviews = dataset.reviewsByEmpDate.get(k) || [];
      const offlinePendingCount = dataset.offlineByEmpDate.get(k) || 0;
      const periodInfo = dataset.periodByKey.get(dk.slice(0, 7)) || null;
      const { overlay } = this.buildScheduleOverlay(emp, dk, empTz, ctx, dataset.scheduleCtx);

      cells.push(
        deriveCalendarDayCell({
          employee: emp,
          dateKey: dk,
          todayKey,
          timezone: empTz,
          record,
          openSessions: dk === todayKey ? openSessions : [],
          leaves,
          workforceRequests,
          reviews,
          offlinePendingCount,
          schedule: overlay,
          policyMeta,
          periodInfo,
          hasRetroAdjustment: Boolean(record?.id && dataset.retroRecordIds.has(record.id)),
        }),
      );
    }
    return cells;
  }

  async getEmployeeCalendar(actorId: string, workspaceId: string, query?: AttendanceCalendarQueryDto) {
    const ctx = await this.commandCenter.resolveScopedContextForModule(actorId, workspaceId, 'attendance_calendar');
    const { employee, policyMeta, branchTimezone } = await this.resolveTargetSingleEmployee(ctx, query?.employeeId);
    const range = this.resolveCalendarRange(query, branchTimezone, 'MONTHLY');
    const displayMode = query?.displayMode || 'ATTENDANCE';

    return this.commandCenter.computeWithWorkspaceCache(
      workspaceId,
      'calendar_employee',
      `${ctx.actorId}:${ctx.viewScope}:${employee.id}:${ctx.allowRawCoordinates}`,
      { range: [range.fromKey, range.toKey], view: range.view, displayMode, filters: query },
      query?.fresh,
      async () => {
        const dataset = await this.loadCalendarDatasetForEmployees(
          ctx,
          [employee],
          range.fromKey,
          range.toKey,
          range.todayKey,
        );
        const cells = this.assembleCellsForEmployee(
          ctx,
          employee,
          branchTimezone,
          range.dateKeys,
          range.todayKey,
          policyMeta,
          dataset,
        );
        const summary = summarizeEmployeeCalendarPeriod(cells, range.fromKey, range.toKey);
        const matchingDateKeys = cells
          .filter((c) => matchesCalendarCellFilters(c, query))
          .map((c) => c.dateKey);

        const periodsInRange = Array.from(dataset.periodByKey.values());
        const hrmsAvailable = Boolean(ctx.capabilities.canManageShifts || ctx.capabilities.canViewPayrollReadiness);

        return {
          view: range.view,
          displayMode,
          availableDisplayModes: CALENDAR_DISPLAY_MODES,
          range: {
            fromKey: range.fromKey,
            toKey: range.toKey,
            anchorDateKey: range.anchorDateKey,
            todayKey: range.todayKey,
            year: range.year,
            month: range.month,
            daysCount: range.dateKeys.length,
          },
          timezone: branchTimezone,
          capabilities: ctx.capabilities,
          hrmsAvailable,
          employee,
          cells,
          matchingDateKeys,
          summary,
          periods: periodsInRange,
          serverTimestamp: new Date().toISOString(),
        };
      },
    );
  }

  async getYearlyHeatmap(actorId: string, workspaceId: string, query?: AttendanceCalendarQueryDto) {
    const ctx = await this.commandCenter.resolveScopedContextForModule(actorId, workspaceId, 'attendance_calendar');
    const { employee, policyMeta, branchTimezone } = await this.resolveTargetSingleEmployee(ctx, query?.employeeId);
    const year = query?.year || Number(formatDateKeyInTz(new Date(), branchTimezone).slice(0, 4));
    const metric = query?.heatmapMetric || 'STATUS';
    const todayKey = formatDateKeyInTz(new Date(), branchTimezone);
    const fromKey = `${year}-01-01`;
    const toKey = `${year}-12-31`;
    const dateKeys = enumerateDateKeys(fromKey, toKey, 368);

    return this.commandCenter.computeWithWorkspaceCache(
      workspaceId,
      'calendar_heatmap',
      `${ctx.actorId}:${ctx.viewScope}:${employee.id}`,
      { year, metric },
      query?.fresh,
      async () => {
        const dataset = await this.loadCalendarDatasetForEmployees(
          ctx,
          [employee],
          fromKey,
          toKey,
          todayKey,
        );
        const cells = this.assembleCellsForEmployee(
          ctx,
          employee,
          branchTimezone,
          dateKeys,
          todayKey,
          policyMeta,
          dataset,
        );
        const heatmap = buildYearlyHeatmap(cells, year, metric);
        return {
          employee,
          timezone: branchTimezone,
          todayKey,
          capabilities: ctx.capabilities,
          ...heatmap,
          serverTimestamp: new Date().toISOString(),
        };
      },
    );
  }

  async getMatrix(actorId: string, workspaceId: string, query?: AttendanceCalendarQueryDto) {
    const ctx = await this.commandCenter.resolveScopedContextForModule(actorId, workspaceId, 'attendance_calendar');
    const range = this.resolveCalendarRange(query, ctx.timezone, 'MONTHLY');
    const displayMode = query?.displayMode || 'ATTENDANCE';
    const groupBy = query?.matrixGroupBy || 'NONE';
    const page = Math.max(1, Number(query?.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query?.pageSize || query?.limit) || 25));

    const { scopedEmployees, filteredEmployees, policyByEmp } =
      await this.commandCenter.loadEmployeesForFilterContext(ctx, query);

    // Validate explicit multi-employee selection strictly against scope
    let workingEmployees = filteredEmployees;
    if (query?.selectedEmployeeIds) {
      const requestedIds = query.selectedEmployeeIds
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const scopedIdSet = new Set(scopedEmployees.map((e) => e.id));
      for (const reqId of requestedIds) {
        if (!scopedIdSet.has(reqId)) {
          throw new ForbiddenException({
            code: 'FILTER_SCOPE_FORBIDDEN',
            message: 'One or more selected employees are outside your authorized attendance scope.',
          });
        }
      }
      const reqSet = new Set(requestedIds);
      workingEmployees = workingEmployees.filter((e) => reqSet.has(e.id));
    }

    const hasCellLevelFilter = Boolean(
      query?.status ||
        query?.workMode ||
        query?.verificationMethod ||
        query?.verificationStatus ||
        query?.hasExceptions !== undefined ||
        query?.leaveStatus ||
        query?.payrollPeriodStatus ||
        query?.shiftId ||
        groupBy === 'SHIFT',
    );

    const cacheKeyDigest = `${ctx.actorId}:${ctx.viewScope}:${ctx.visibleEmployeeIds?.length ?? 'ALL'}:${page}:${pageSize}`;

    return this.commandCenter.computeWithWorkspaceCache(
      workspaceId,
      'calendar_matrix',
      cacheKeyDigest,
      { fromKey: range.fromKey, toKey: range.toKey, displayMode, groupBy, page, pageSize, query },
      query?.fresh,
      async () => {
        if (workingEmployees.length === 0) {
          return {
            view: range.view,
            displayMode,
            matrixGroupBy: groupBy,
            density: query?.density || 'STANDARD',
            range: {
              fromKey: range.fromKey,
              toKey: range.toKey,
              dateKeys: range.dateKeys,
              todayKey: range.todayKey,
              year: range.year,
              month: range.month,
            },
            capabilities: ctx.capabilities,
            hrmsAvailable: Boolean(ctx.capabilities.canManageShifts || ctx.capabilities.canViewPayrollReadiness),
            pagination: { page, pageSize, total: 0, totalPages: 1 },
            periods: [],
            rows: [],
            columnTotals: range.dateKeys.map((dk) => ({
              dateKey: dk,
              presentCount: 0,
              lateCount: 0,
              absentCount: 0,
              leaveCount: 0,
              exceptionCount: 0,
            })),
            workforceSummary: {
              totalEmployeesInPage: 0,
              totalPresentDays: 0,
              totalAbsentDays: 0,
              totalLeaveDays: 0,
              totalLateOccurrences: 0,
              totalOpenExceptions: 0,
              totalPayableUnits: 0,
            },
            serverTimestamp: new Date().toISOString(),
          };
        }

        let orderedEmployees = [...workingEmployees];
        if (groupBy === 'DEPARTMENT') {
          orderedEmployees.sort((a, b) =>
            (a.departmentName || 'Z').localeCompare(b.departmentName || 'Z') || a.fullName.localeCompare(b.fullName),
          );
        } else if (groupBy === 'BRANCH') {
          orderedEmployees.sort((a, b) =>
            (a.branchName || 'Z').localeCompare(b.branchName || 'Z') || a.fullName.localeCompare(b.fullName),
          );
        } else if (groupBy === 'TEAM') {
          orderedEmployees.sort((a, b) =>
            (a.teamName || 'Z').localeCompare(b.teamName || 'Z') || a.fullName.localeCompare(b.fullName),
          );
        }

        // Only scan bounded batch when cell-level filters or shift grouping are active; otherwise paginate first!
        const candidatePool = hasCellLevelFilter
          ? orderedEmployees.slice(0, MAX_MATRIX_CELL_FILTER_SCAN)
          : orderedEmployees.slice((page - 1) * pageSize, page * pageSize);

        const dataset = await this.loadCalendarDatasetForEmployees(
          ctx,
          candidatePool,
          range.fromKey,
          range.toKey,
          range.todayKey,
        );

        let builtRows = candidatePool.map((emp) => {
          const policyMeta = policyByEmp.get(emp.id) || { policyId: null, policyName: null };
          const cells = this.assembleCellsForEmployee(
            ctx,
            emp,
            ctx.timezone,
            range.dateKeys,
            range.todayKey,
            policyMeta,
            dataset,
          );
          const summary = summarizeEmployeeCalendarPeriod(cells, range.fromKey, range.toKey);
          const primaryShift = cells.find((c) => c.shift.id)?.shift || cells[0]?.shift || null;
          const groupLabel =
            groupBy === 'DEPARTMENT'
              ? emp.departmentName || 'Unassigned Department'
              : groupBy === 'BRANCH'
                ? emp.branchName || 'Unassigned Branch'
                : groupBy === 'TEAM'
                  ? emp.teamName || 'Unassigned Team'
                  : groupBy === 'SHIFT'
                    ? primaryShift?.name || 'Standard Shift'
                    : null;

          return {
            employee: emp,
            groupLabel,
            primaryShift,
            cells,
            summary,
          };
        });

        if (query?.shiftId) {
          builtRows = builtRows.filter((r) => r.cells.some((c) => c.shift.id === query.shiftId));
        }

        if (
          query?.status ||
          query?.workMode ||
          query?.verificationMethod ||
          query?.verificationStatus ||
          query?.hasExceptions !== undefined ||
          query?.leaveStatus ||
          query?.payrollPeriodStatus
        ) {
          builtRows = builtRows.filter((r) => r.cells.some((c) => matchesCalendarCellFilters(c, query)));
        }

        if (groupBy === 'SHIFT') {
          builtRows.sort((a, b) =>
            (a.groupLabel || '').localeCompare(b.groupLabel || '') ||
            a.employee.fullName.localeCompare(b.employee.fullName),
          );
        }

        const total = hasCellLevelFilter ? builtRows.length : orderedEmployees.length;
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        const pageRows = hasCellLevelFilter
          ? builtRows.slice((page - 1) * pageSize, page * pageSize)
          : builtRows;

        const columnTotals = range.dateKeys.map((dk, colIdx) => {
          let presentCount = 0;
          let lateCount = 0;
          let absentCount = 0;
          let leaveCount = 0;
          let exceptionCount = 0;
          for (const row of pageRows) {
            const c = row.cells[colIdx];
            if (!c) continue;
            if (['PRESENT', 'LATE', 'WFH', 'REMOTE', 'FIELD', 'ON_DUTY', 'HALF_DAY'].includes(c.primaryStatus)) {
              presentCount += 1;
            }
            if (c.primaryStatus === 'LATE' || c.hours.lateMinutes > 0) lateCount += 1;
            if (c.primaryStatus === 'ABSENT') absentCount += 1;
            if (c.primaryStatus === 'ON_LEAVE' || c.leave.hasApprovedLeave) leaveCount += 1;
            if (c.indicators.hasOpenException || c.indicators.hasVerificationIssue || c.indicators.hasPendingCorrection) {
              exceptionCount += 1;
            }
          }
          return { dateKey: dk, presentCount, lateCount, absentCount, leaveCount, exceptionCount };
        });

        const workforceSummary = pageRows.reduce(
          (acc, row) => {
            acc.totalEmployeesInPage += 1;
            acc.totalPresentDays = roundDec(
              dec(acc.totalPresentDays).plus(dec(row.summary.presentDays)).plus(dec(row.summary.halfDays).times('0.5')),
              4,
            ).toNumber();
            acc.totalAbsentDays += row.summary.absentDays;
            acc.totalLeaveDays = roundDec(
              dec(acc.totalLeaveDays).plus(dec(row.summary.paidLeaveDays)).plus(dec(row.summary.unpaidLeaveDays)),
              4,
            ).toNumber();
            acc.totalLateOccurrences += row.summary.lateOccurrences;
            acc.totalOpenExceptions += row.summary.openExceptionsCount;
            acc.totalPayableUnits = roundDec(dec(acc.totalPayableUnits).plus(dec(row.summary.payableUnits)), 4).toNumber();
            return acc;
          },
          {
            totalEmployeesInPage: 0,
            totalPresentDays: 0,
            totalAbsentDays: 0,
            totalLeaveDays: 0,
            totalLateOccurrences: 0,
            totalOpenExceptions: 0,
            totalPayableUnits: 0,
          },
        );

        return {
          view: range.view,
          displayMode,
          matrixGroupBy: groupBy,
          density: query?.density || 'STANDARD',
          range: {
            fromKey: range.fromKey,
            toKey: range.toKey,
            dateKeys: range.dateKeys,
            todayKey: range.todayKey,
            year: range.year,
            month: range.month,
          },
          capabilities: ctx.capabilities,
          hrmsAvailable: Boolean(ctx.capabilities.canManageShifts || ctx.capabilities.canViewPayrollReadiness),
          pagination: { page, pageSize, total, totalPages },
          periods: Array.from(dataset.periodByKey.values()),
          rows: pageRows,
          columnTotals,
          workforceSummary,
          serverTimestamp: new Date().toISOString(),
        };
      },
    );
  }

  async getDayDetail(actorId: string, workspaceId: string, query?: AttendanceDayDetailQueryDto) {
    const ctx = await this.commandCenter.resolveScopedContextForModule(actorId, workspaceId, 'attendance_calendar');
    const { employee, policyMeta, branchTimezone } = await this.resolveTargetSingleEmployee(ctx, query?.employeeId);
    const todayKey = formatDateKeyInTz(new Date(), branchTimezone);
    const dateKey = query?.date || todayKey;

    const [ccDetail, dataset, effPolicy] = await Promise.all([
      this.commandCenter.getEmployeeDetail(actorId, workspaceId, employee.id, { date: dateKey }),
      this.loadCalendarDatasetForEmployees(ctx, [employee], dateKey, dateKey, todayKey),
      this.policies?.inspectEffectivePolicy(actorId, workspaceId, employee.id, dateKey).catch(() => null) ??
        Promise.resolve(null),
    ]);

    const k = `${employee.id}:${dateKey}`;
    const record = dataset.recordsByEmpDate.get(k) || null;
    const leaves = dataset.leavesByEmpDate.get(k) || [];
    const workforceRequests = dataset.requestsByEmpDate.get(k) || [];
    const reviews = dataset.reviewsByEmpDate.get(k) || [];
    const offlinePendingCount = dataset.offlineByEmpDate.get(k) || 0;
    const periodInfo = dataset.periodByKey.get(dateKey.slice(0, 7)) || null;
    const { overlay, rawShift } = this.buildScheduleOverlay(
      employee,
      dateKey,
      branchTimezone,
      ctx,
      dataset.scheduleCtx,
    );

    const calendarCell = deriveCalendarDayCell({
      employee,
      dateKey,
      todayKey,
      timezone: branchTimezone,
      record,
      openSessions: dateKey === todayKey ? dataset.openSessionsByEmp.get(employee.id) || [] : [],
      leaves,
      workforceRequests,
      reviews,
      offlinePendingCount,
      schedule: overlay,
      policyMeta,
      periodInfo,
      hasRetroAdjustment: Boolean(record?.id && dataset.retroRecordIds.has(record.id)),
    });

    const timelineData = buildDailyTimelineSegments({
      operationalDateKey: dateKey,
      timezone: branchTimezone,
      record,
      punchEvents: ccDetail.punchEvents || [],
      reviews,
      schedule: overlay,
      rawShiftConfig: rawShift,
      leaves,
      workforceRequests,
      canViewRawCoordinates: ccDetail.canViewRawCoordinates,
    });

    const effectiveRules = (effPolicy as any)?.effectiveRules || {};
    const monthStart = parseDateKeyUtc(`${dateKey.slice(0, 7)}-01`);
    const usedRegThisMonth =
      (await this.prisma.hrmsWorkforceRequest
        ?.count?.({
          where: {
            workspaceId,
            employeeId: employee.id,
            requestType: 'ATTENDANCE_REGULARIZATION',
            status: { in: ['PENDING', 'APPROVED'] },
            createdAt: { gte: monthStart },
          },
        })
        .catch(() => 0)) || 0;

    const isSelf = employee.userId === actorId;
    const canRequestCorrection =
      !calendarCell.payroll.isLocked &&
      !calendarCell.isFuture &&
      !calendarCell.correction.hasPending &&
      (isSelf || ctx.capabilities.canManualEntry || ctx.capabilities.canBulkCorrect);

    return {
      ...ccDetail,
      calendarCell,
      timeline: timelineData.timeline,
      crossesMidnight: timelineData.crossesMidnight,
      payrollPeriod: periodInfo || {
        id: null,
        periodKey: dateKey.slice(0, 7),
        status: calendarCell.payroll.isLocked ? 'LOCKED' : 'OPEN',
        version: null,
        lockedAt: record?.payrollLockedAt || record?.periodLockedAt || null,
      },
      correctionPolicy: {
        regularizationSubmissionWindowDays: effectiveRules.regularizationSubmissionWindowDays ?? null,
        maxRegularizationRequestsPerMonth: effectiveRules.maxRegularizationRequestsPerMonth ?? null,
        usedThisMonth: usedRegThisMonth,
        regularizationRequireEvidence: Boolean(effectiveRules.regularizationRequireEvidence),
        hasPendingCorrection: calendarCell.correction.hasPending,
      },
      contextualActions: {
        canApproveRecord: Boolean(ctx.capabilities.canApproveAttendance && ccDetail.record && !ccDetail.record.approvedAt && !calendarCell.payroll.isLocked),
        canResolveDiscrepancy: Boolean(ctx.capabilities.canResolveDiscrepancy && ccDetail.openDiscrepancy && !calendarCell.payroll.isLocked),
        canReviewVerification: Boolean(ctx.capabilities.canDecideVerification && reviews.some((r: any) => r.status === 'PENDING') && !calendarCell.payroll.isLocked),
        canRequestCorrection,
        isPeriodLocked: calendarCell.payroll.isLocked,
      },
    };
  }

  async exportCalendar(
    actorId: string,
    workspaceId: string,
    query: AttendanceCalendarQueryDto | undefined,
    format: 'json' | 'csv' = 'csv',
  ) {
    const canAttExport = await this.authz.can(actorId, PermissionKey.ATTENDANCE_EXPORT, { workspaceId }).catch(() => false);
    const canRepExport = await this.authz.can(actorId, PermissionKey.REPORTS_EXPORT, { workspaceId }).catch(() => false);
    if (!canAttExport && !canRepExport) {
      await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_EXPORT, { workspaceId });
    }

    const ctx = await this.commandCenter.resolveScopedContextForModule(actorId, workspaceId, 'attendance_calendar');
    const range = this.resolveCalendarRange(query, ctx.timezone, 'MONTHLY');
    const selectedDateList = query?.selectedDates
      ? query.selectedDates
          .split(',')
          .map((s) => s.trim())
          .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && s >= range.fromKey && s <= range.toKey)
      : null;
    const exportDateKeys = selectedDateList && selectedDateList.length > 0 ? selectedDateList : range.dateKeys;

    if (query?.employeeId && !query?.selectedEmployeeIds) {
      const { employee, policyMeta, branchTimezone } = await this.resolveTargetSingleEmployee(ctx, query.employeeId);
      const dataset = await this.loadCalendarDatasetForEmployees(
        ctx,
        [employee],
        range.fromKey,
        range.toKey,
        range.todayKey,
      );
      const allCells = this.assembleCellsForEmployee(
        ctx,
        employee,
        branchTimezone,
        range.dateKeys,
        range.todayKey,
        policyMeta,
        dataset,
      );
      const filteredCells = selectedDateList?.length
        ? allCells.filter((c) => selectedDateList.includes(c.dateKey))
        : allCells;
      const summary = summarizeEmployeeCalendarPeriod(filteredCells, range.fromKey, range.toKey);

      if (format === 'json') {
        return {
          mode: 'EMPLOYEE',
          employee,
          range: { fromKey: range.fromKey, toKey: range.toKey, dateKeys: exportDateKeys },
          cells: filteredCells,
          summary,
        };
      }
      const csv = buildEmployeeCalendarCsv({
        employee,
        cells: filteredCells,
        summary,
        fromKey: range.fromKey,
        toKey: range.toKey,
      });
      return {
        filename: `attendance-calendar-${employee.employeeCode || employee.id}-${range.fromKey}-to-${range.toKey}.csv`,
        csv,
        count: filteredCells.length,
      };
    }

    // Matrix multi-employee export across ALL scoped employees (up to 2000, never page-limited or capped at 250)
    const { scopedEmployees, filteredEmployees, policyByEmp } =
      await this.commandCenter.loadEmployeesForFilterContext(ctx, query);

    let exportEmployees = filteredEmployees;
    if (query?.selectedEmployeeIds) {
      const requestedIds = query.selectedEmployeeIds
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const scopedSet = new Set(scopedEmployees.map((e) => e.id));
      for (const reqId of requestedIds) {
        if (!scopedSet.has(reqId)) {
          throw new ForbiddenException({
            code: 'FILTER_SCOPE_FORBIDDEN',
            message: 'Requested employee export selection is outside your authorized attendance scope.',
          });
        }
      }
      const reqSet = new Set(requestedIds);
      exportEmployees = exportEmployees.filter((e) => reqSet.has(e.id));
    }

    exportEmployees = exportEmployees.slice(0, MAX_EXPORT_EMPLOYEES);
    const dataset = await this.loadCalendarDatasetForEmployees(
      ctx,
      exportEmployees,
      range.fromKey,
      range.toKey,
      range.todayKey,
    );

    const rows = exportEmployees.map((emp) => {
      const policyMeta = policyByEmp.get(emp.id) || { policyId: null, policyName: null };
      const allCells = this.assembleCellsForEmployee(
        ctx,
        emp,
        ctx.timezone,
        range.dateKeys,
        range.todayKey,
        policyMeta,
        dataset,
      );
      const cells = selectedDateList?.length
        ? allCells.filter((c) => selectedDateList.includes(c.dateKey))
        : allCells;
      const summary = summarizeEmployeeCalendarPeriod(cells, range.fromKey, range.toKey);
      return { employee: emp, cells, summary };
    });

    if (format === 'json') {
      return {
        mode: 'MATRIX',
        range: { fromKey: range.fromKey, toKey: range.toKey, dateKeys: exportDateKeys },
        count: rows.length,
        rows,
      };
    }

    const filterParts: string[] = [];
    if (query?.departmentId) filterParts.push(`departmentId=${query.departmentId}`);
    if (query?.branchId) filterParts.push(`branchId=${query.branchId}`);
    if (query?.status) filterParts.push(`status=${query.status}`);
    if (query?.workMode) filterParts.push(`workMode=${query.workMode}`);

    const csv = buildMatrixCalendarCsv({
      dateKeys: exportDateKeys,
      rows,
      fromKey: range.fromKey,
      toKey: range.toKey,
      appliedFilterSummary: filterParts.join('; ') || 'All Scoped Employees',
    });

    return {
      filename: `attendance-matrix-${range.fromKey}-to-${range.toKey}.csv`,
      csv,
      count: rows.length,
    };
  }

  // --- Saved Calendar Views & Per-User Preferences (Reuses SavedView & UserWorkspacePreference) ---

  async listSavedViews(actorId: string, workspaceId: string) {
    const ctx = await this.commandCenter.resolveScopedContextForModule(actorId, workspaceId);
    const views = await (this.prisma.savedView?.findMany?.({
      where: { workspaceId, viewType: 'ATTENDANCE_CALENDAR' },
      orderBy: [{ isPinned: 'desc' }, { isDefault: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'desc' }],
    }) ?? Promise.resolve([]));

    return (views || [])
      .filter((v: any) => v.ownerId === actorId || v.shareScope === 'WORKSPACE' || v.visibility === 'WORKSPACE')
      .map((v: any) => {
        const safeParse = <T>(raw: string | null | undefined, fb: T): T => {
          if (!raw) return fb;
          try {
            return JSON.parse(raw) as T;
          } catch {
            return fb;
          }
        };
        return {
          id: v.id,
          workspaceId: v.workspaceId,
          ownerId: v.ownerId,
          name: v.name,
          viewType: v.viewType,
          shareScope: v.shareScope,
          isDefault: Boolean(v.isDefault),
          isPinned: Boolean(v.isPinned),
          filters: safeParse<Record<string, unknown>>(v.filters, {}),
          grouping: safeParse<Record<string, unknown>>(v.grouping, {}),
          visibleColumns: safeParse<string[]>(v.visibleColumns, []),
          configuration: safeParse<Record<string, unknown>>(v.configuration, {}),
          canDelete: v.ownerId === actorId || ctx.capabilities.canManageSettings,
          createdAt: v.createdAt,
          updatedAt: v.updatedAt,
        };
      });
  }

  async createSavedView(actorId: string, workspaceId: string, dto: SaveAttendanceCalendarViewDto) {
    await this.commandCenter.resolveScopedContextForModule(actorId, workspaceId);
    const shareScope = dto.shareScope || 'PERSONAL';
    if (shareScope !== 'PERSONAL') {
      const canManageAtt = await this.authz.can(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId }).catch(() => false);
      const canManageViews = await this.authz.can(actorId, PermissionKey.VIEW_MANAGE, { workspaceId }).catch(() => false);
      if (!canManageAtt && !canManageViews) {
        await this.authz.assertPermission(actorId, PermissionKey.VIEW_MANAGE, { workspaceId });
      }
    }

    if (dto.isDefault) {
      await this.prisma.savedView.updateMany({
        where: { workspaceId, ownerId: actorId, viewType: 'ATTENDANCE_CALENDAR', isDefault: true },
        data: { isDefault: false },
      });
    }

    const created = await this.prisma.savedView.create({
      data: {
        workspaceId,
        ownerId: actorId,
        name: dto.name.trim(),
        viewType: 'ATTENDANCE_CALENDAR',
        filters: dto.filters ? JSON.stringify(dto.filters) : null,
        grouping: dto.grouping ? JSON.stringify(dto.grouping) : null,
        visibleColumns: dto.visibleColumns ? JSON.stringify(dto.visibleColumns) : null,
        configuration: dto.configuration ? JSON.stringify(dto.configuration) : null,
        visibility: shareScope === 'PERSONAL' ? 'PRIVATE' : 'WORKSPACE',
        shareScope,
        isDefault: Boolean(dto.isDefault),
        isPinned: Boolean(dto.isPinned),
      },
    });

    return {
      id: created.id,
      workspaceId: created.workspaceId,
      ownerId: created.ownerId,
      name: created.name,
      viewType: created.viewType,
      shareScope: created.shareScope,
      isDefault: created.isDefault,
      isPinned: created.isPinned,
      filters: dto.filters || {},
      grouping: dto.grouping || {},
      visibleColumns: dto.visibleColumns || [],
      configuration: dto.configuration || {},
    };
  }

  async deleteSavedView(actorId: string, workspaceId: string, viewId: string) {
    const ctx = await this.commandCenter.resolveScopedContextForModule(actorId, workspaceId);
    const view = await this.prisma.savedView.findFirst({
      where: { id: viewId, workspaceId, viewType: 'ATTENDANCE_CALENDAR' },
    });
    if (!view) {
      throw new NotFoundException({ code: 'VIEW_NOT_FOUND', message: 'Saved attendance calendar view not found.' });
    }
    if (view.ownerId !== actorId && !ctx.capabilities.canManageSettings) {
      await this.authz.assertPermission(actorId, PermissionKey.VIEW_MANAGE, { workspaceId });
    }
    await this.prisma.savedView.delete({ where: { id: view.id } });
    return { deleted: true, id: view.id };
  }

  async getPreferences(actorId: string, workspaceId: string) {
    await this.commandCenter.resolveScopedContextForModule(actorId, workspaceId);
    const pref = await (this.prisma as any).userWorkspacePreference
      ?.findUnique?.({ where: { userId: actorId } })
      .catch(() => null);
    let parsed: Record<string, any> = {};
    if (pref?.preferences) {
      try {
        parsed = JSON.parse(pref.preferences);
      } catch {
        parsed = {};
      }
    }
    const wsPref = parsed?.attendanceCalendar?.[workspaceId] || {};
    return {
      defaultDisplayMode: wsPref.defaultDisplayMode || 'ATTENDANCE',
      defaultView: wsPref.defaultView || 'MONTHLY',
      density: wsPref.density || 'STANDARD',
      visibleIndicators: Array.isArray(wsPref.visibleIndicators)
        ? wsPref.visibleIndicators
        : ['SHIFT', 'LEAVE', 'EXCEPTION', 'OVERTIME', 'LOCK'],
      lastFilters: wsPref.lastFilters || {},
    };
  }

  async updatePreferences(
    actorId: string,
    workspaceId: string,
    dto: UpdateAttendanceCalendarPreferencesDto,
  ) {
    await this.commandCenter.resolveScopedContextForModule(actorId, workspaceId);
    const existing = await (this.prisma as any).userWorkspacePreference
      ?.findUnique?.({ where: { userId: actorId } })
      .catch(() => null);
    let parsed: Record<string, any> = {};
    if (existing?.preferences) {
      try {
        parsed = JSON.parse(existing.preferences);
      } catch {
        parsed = {};
      }
    }
    const currentWsPref = parsed?.attendanceCalendar?.[workspaceId] || {};
    const nextWsPref = {
      defaultDisplayMode: dto.defaultDisplayMode ?? currentWsPref.defaultDisplayMode ?? 'ATTENDANCE',
      defaultView: dto.defaultView ?? currentWsPref.defaultView ?? 'MONTHLY',
      density: dto.density ?? currentWsPref.density ?? 'STANDARD',
      visibleIndicators: dto.visibleIndicators ?? currentWsPref.visibleIndicators ?? ['SHIFT', 'LEAVE', 'EXCEPTION', 'OVERTIME', 'LOCK'],
      lastFilters: dto.lastFilters ?? currentWsPref.lastFilters ?? {},
    };
    const merged = {
      ...parsed,
      attendanceCalendar: {
        ...(parsed.attendanceCalendar || {}),
        [workspaceId]: nextWsPref,
      },
    };
    if ((this.prisma as any).userWorkspacePreference?.upsert) {
      await (this.prisma as any).userWorkspacePreference.upsert({
        where: { userId: actorId },
        create: {
          userId: actorId,
          lastActiveWorkspaceId: workspaceId,
          preferences: JSON.stringify(merged),
        },
        update: {
          preferences: JSON.stringify(merged),
        },
      });
    }
    return nextWsPref;
  }
}
